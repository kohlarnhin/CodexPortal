use super::paths::codex_home;
use super::version::{codex_executable_candidates, CodexExecutable};
use crate::process::output_with_timeout;
use serde::Serialize;
use std::collections::HashSet;
use std::fs::{self, File};
use std::io::{self, ErrorKind, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::mpsc;
use std::thread;
use std::time::{Duration, Instant};

const PROBE_TIMEOUT: Duration = Duration::from_secs(5);
const CONNECTION_BUDGET: Duration = Duration::from_secs(12);
const HANDSHAKE_TIMEOUT: Duration = Duration::from_secs(3);
const DAEMON_NOT_RUNNING: &str = "未找到正在监听的服务 socket";
const SOCKET_PERMISSION_DENIED: &str = "无权访问服务 socket";
const ACCOUNT_CONTEXT_CHANGED: &str = "账号上下文已变化，等待重新连接。";

#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct AppServerStatus {
    pub(super) running: Option<bool>,
    socket_path: Option<String>,
    version: Option<String>,
    socket_confirmed: bool,
    pub(super) reason: Option<String>,
}

impl AppServerStatus {
    fn from_metadata(metadata: &serde_json::Value) -> Self {
        let non_blank = |key: &str| {
            metadata
                .get(key)
                .and_then(serde_json::Value::as_str)
                .filter(|value| !value.trim().is_empty())
                .map(str::to_owned)
        };
        Self {
            running: match metadata.get("status").and_then(serde_json::Value::as_str) {
                Some("running") => Some(true),
                Some("notRunning" | "stopped") => Some(false),
                _ => None,
            },
            socket_path: non_blank("socketPath"),
            version: non_blank("appServerVersion"),
            ..Self::default()
        }
    }

    fn from_connection(socket: Option<&SocketCandidate<'_>>) -> Self {
        Self {
            running: Some(true),
            socket_path: socket.map(|socket| socket.path.to_owned()),
            version: socket.and_then(|socket| socket.version.map(str::to_owned)),
            socket_confirmed: socket.is_some(),
            reason: None,
        }
    }

    fn unreachable(reason: impl Into<String>) -> Self {
        Self {
            reason: Some(reason.into()),
            ..Self::default()
        }
    }

    #[cfg(test)]
    pub(super) fn running_for_test(socket_path: &str, version: &str) -> Self {
        Self {
            running: Some(true),
            socket_path: Some(socket_path.into()),
            version: Some(version.into()),
            socket_confirmed: true,
            reason: None,
        }
    }

    #[cfg(test)]
    pub(super) fn version_for_test(&self) -> Option<&str> {
        self.version.as_deref()
    }

    pub(super) fn with_probe_metadata(mut self, probe: Self) -> Self {
        self.socket_path = self.socket_path.or(probe.socket_path);
        self.version = self.version.or(probe.version);
        self
    }

    /// 合并监听快照与新探测：已握手的监听优先；监听失败但新探测确认服务在运行时，
    /// 旧的连接错误已失效，以新探测为准。
    pub(super) fn merge_listener(listener: Option<Self>, probe: Self) -> Self {
        match listener {
            Some(mut status) if status.running == Some(true) => {
                // daemon 可能在同一 socket 上自动升级；新探测确认同一地址时以其版本为准。
                if probe.running == Some(true) && probe.socket_path == status.socket_path {
                    status.version = probe.version.or(status.version);
                }
                status
            }
            Some(status) if status.running.is_none() && probe.running != Some(true) => {
                status.with_probe_metadata(probe)
            }
            _ => probe,
        }
    }
}

#[cfg(test)]
mod listener_merge_tests {
    use super::AppServerStatus;

    fn running(path: &str) -> AppServerStatus {
        AppServerStatus {
            running: Some(true),
            socket_path: Some(path.into()),
            socket_confirmed: true,
            ..AppServerStatus::default()
        }
    }

    #[test]
    fn handshaken_listener_wins_over_probe() {
        let merged = AppServerStatus::merge_listener(Some(running("/listener")), running("/probe"));
        assert_eq!(merged.socket_path.as_deref(), Some("/listener"));
    }

    #[test]
    fn stale_listener_failure_is_dropped_when_probe_confirms_running() {
        let failed = AppServerStatus::unreachable("无权访问服务 socket");
        let merged = AppServerStatus::merge_listener(Some(failed), running("/probe"));
        assert_eq!(merged.running, Some(true));
        assert_eq!(merged.reason, None);
        assert_eq!(merged.socket_path.as_deref(), Some("/probe"));
    }

    #[test]
    fn listener_failure_is_kept_when_probe_cannot_confirm() {
        let failed = AppServerStatus::unreachable("无权访问服务 socket");
        let probe = AppServerStatus { version: Some("0.172.0".into()), ..AppServerStatus::default() };
        let merged = AppServerStatus::merge_listener(Some(failed), probe);
        assert_eq!(merged.running, None);
        assert_eq!(merged.reason.as_deref(), Some("无权访问服务 socket"));
        assert_eq!(merged.version.as_deref(), Some("0.172.0"));
    }

    #[test]
    fn listener_takes_upgraded_version_from_probe_on_same_socket() {
        let mut listener = running("/sock");
        listener.version = Some("0.171.0".into());
        let mut probe = running("/sock");
        probe.version = Some("0.172.0".into());
        let merged = AppServerStatus::merge_listener(Some(listener.clone()), probe);
        assert_eq!(merged.version.as_deref(), Some("0.172.0"));

        let mut other = running("/other");
        other.version = Some("0.173.0".into());
        let merged = AppServerStatus::merge_listener(Some(listener), other);
        assert_eq!(merged.version.as_deref(), Some("0.171.0"));
    }
}

struct AppServerProbe {
    engine: CodexExecutable,
    status: AppServerStatus,
    managed_engine: Option<CodexExecutable>,
    failure: Option<&'static str>,
}

struct SocketCandidate<'a> {
    path: &'a str,
    version: Option<&'a str>,
    #[cfg(unix)]
    source: &'static str,
}

pub(super) struct AppServerConnection {
    pub(super) input: Box<dyn Write + Send>,
    pub(super) output: Box<dyn Read + Send>,
    pub(super) response: Vec<u8>,
    pub(super) guard: AppServerGuard,
    pub(super) source: &'static str,
    pub(super) status: AppServerStatus,
}

pub(super) enum AppServerGuard {
    #[cfg(unix)]
    Socket(std::os::unix::net::UnixStream),
    Proxy(Child),
}

impl Drop for AppServerGuard {
    fn drop(&mut self) {
        match self {
            #[cfg(unix)]
            Self::Socket(socket) => { let _ = socket.shutdown(std::net::Shutdown::Both); }
            Self::Proxy(child) => {
                // 只结束 Portal 自己创建的原生代理；不控制共享 app-server。
                let deadline = Instant::now() + Duration::from_secs(2);
                while matches!(child.try_wait(), Ok(None)) && Instant::now() < deadline {
                    thread::sleep(Duration::from_millis(50));
                }
                if !matches!(child.try_wait(), Ok(Some(_))) { let _ = child.kill(); }
                let _ = child.wait();
            }
        }
    }
}

fn socket_failure(kind: ErrorKind) -> &'static str {
    match kind {
        ErrorKind::NotFound | ErrorKind::ConnectionRefused => DAEMON_NOT_RUNNING,
        ErrorKind::PermissionDenied => SOCKET_PERMISSION_DENIED,
        ErrorKind::TimedOut => "连接服务 socket 超时",
        ErrorKind::ConnectionReset | ErrorKind::ConnectionAborted => "服务 socket 连接中断",
        ErrorKind::InvalidInput | ErrorKind::AddrNotAvailable => "服务 socket 地址不可用",
        _ => "服务 socket 连接失败",
    }
}

fn classify_daemon_query_error(output: &str) -> (Option<bool>, &'static str) {
    let output = output.to_ascii_lowercase();
    let permission_denied = |text: &str| {
        text.contains("permission denied")
            || text.contains("operation not permitted")
            || text.contains("access is denied")
    };
    let reason = if let Some((_, context)) = output.split_once("failed to connect to ") {
        // 顶层错误包含路径，只有后续的底层错误信息能确认 socket 是否存在。
        let context = context.trim_end();
        let cause = context
            .split_once('\n')
            .or_else(|| context.rsplit_once(": "))
            .map_or("", |(_, cause)| cause);
        let kind = if permission_denied(cause) {
            ErrorKind::PermissionDenied
        } else if cause.contains("no such file or directory") {
            ErrorKind::NotFound
        } else if cause.contains("connection refused") {
            ErrorKind::ConnectionRefused
        } else if cause.contains("timed out") {
            ErrorKind::TimedOut
        } else {
            cause
                .lines()
                .rev()
                .find_map(|line| {
                    let (_, code) = line.trim_end().rsplit_once("(os error ")?;
                    let code = code.strip_suffix(')')?.parse().ok()?;
                    Some(io::Error::from_raw_os_error(code).kind())
                })
                .unwrap_or(ErrorKind::Other)
        };
        socket_failure(kind)
    } else if output.contains("unrecognized subcommand") || output.contains("unexpected argument") {
        "不支持 daemon 查询命令"
    } else if permission_denied(&output) {
        "查询 daemon 的权限不足"
    } else {
        "daemon 查询命令执行失败"
    };
    ((reason == DAEMON_NOT_RUNNING).then_some(false), reason)
}

fn probe_engine(engine: CodexExecutable, home: &Path) -> AppServerProbe {
    let mut probe = AppServerProbe {
        engine,
        status: AppServerStatus::default(),
        managed_engine: None,
        failure: None,
    };
    let mut inspect = probe.engine.command();
    inspect.args(["app-server", "daemon", "version"]).env("CODEX_HOME", home);
    let Some(output) = output_with_timeout(inspect, PROBE_TIMEOUT) else {
        probe.failure = Some("服务探测无法启动或已超时");
        return probe;
    };
    if !output.status.success() {
        // 仅归类固定的 CLI 错误，不记录可能包含账号或目录信息的输出正文。
        let text = format!(
            "{}\n{}",
            String::from_utf8_lossy(&output.stderr),
            String::from_utf8_lossy(&output.stdout),
        );
        let (running, failure) = classify_daemon_query_error(&text);
        probe.status.running = running;
        probe.failure = Some(failure);
        return probe;
    }
    let Ok(metadata) = serde_json::from_slice::<serde_json::Value>(&output.stdout) else {
        probe.failure = Some("服务信息格式异常");
        return probe;
    };
    probe.status = AppServerStatus::from_metadata(&metadata);
    probe.managed_engine = metadata.get("managedCodexPath")
        .and_then(serde_json::Value::as_str)
        .map(PathBuf::from)
        .filter(|path| path.is_absolute() && path.is_file())
        .map(|path| probe.engine.with_path(path));
    probe.failure = match probe.status.running {
        Some(false) => Some(DAEMON_NOT_RUNNING),
        None => Some("服务信息未报告运行状态"),
        Some(true) if probe.status.socket_path.is_none() => Some("服务信息缺少连接地址"),
        Some(true) => None,
    };
    probe
}

fn discover_app_servers() -> Result<(PathBuf, Vec<AppServerProbe>), String> {
    let home = codex_home()?;
    let engines = codex_executable_candidates();
    if engines.is_empty() {
        return Err("未找到 Codex CLI 或 ChatGPT 桌面内置引擎，请检查安装位置。".into());
    }
    // 某个旧版或异常 CLI 不阻塞 ChatGPT 引擎的探测；候选顺序仍保持稳定。
    let probes = thread::scope(|scope| {
        let workers: Vec<_> = engines.into_iter().map(|engine| {
            let home = &home;
            scope.spawn(move || probe_engine(engine, home))
        }).collect();
        workers.into_iter().filter_map(|worker| worker.join().ok()).collect::<Vec<_>>()
    });
    if probes.is_empty() { return Err("Codex CLI 与 ChatGPT 桌面引擎的服务探测均未完成。".into()); }
    Ok((home, probes))
}

fn select_app_server_status(statuses: impl IntoIterator<Item = AppServerStatus>) -> AppServerStatus {
    // 任何候选的查询仍有疑问时，不能仅凭另一个候选缺少 socket 判定未运行。
    statuses
        .into_iter()
        .min_by_key(|status| match status.running {
            Some(true) if status.socket_path.is_some() => 0,
            Some(true) => 1,
            None if status.reason.as_deref() == Some(SOCKET_PERMISSION_DENIED) => 2,
            None => 3,
            Some(false) => 4,
        })
        .unwrap_or_default()
}

pub(super) fn query_app_server_status() -> AppServerStatus {
    match discover_app_servers() {
        Ok((_, probes)) => select_app_server_status(probes.into_iter().map(|probe| {
            let mut status = probe.status;
            status.reason = probe.failure.map(str::to_owned);
            status
        })),
        Err(reason) => AppServerStatus::unreachable(reason),
    }
}

fn native_executable(path: &Path) -> bool {
    let mut magic = [0; 4];
    if File::open(path).and_then(|mut file| file.read_exact(&mut magic)).is_err() { return false; }
    magic.starts_with(b"MZ") || magic == *b"\x7fELF" || matches!(magic,
        [0xfe, 0xed, 0xfa, 0xce] | [0xce, 0xfa, 0xed, 0xfe] |
        [0xfe, 0xed, 0xfa, 0xcf] | [0xcf, 0xfa, 0xed, 0xfe] |
        [0xca, 0xfe, 0xba, 0xbe] | [0xbe, 0xba, 0xfe, 0xca] |
        [0xca, 0xfe, 0xba, 0xbf] | [0xbf, 0xba, 0xfe, 0xca])
}

fn native_proxy_candidates(engine: &CodexExecutable) -> Vec<CodexExecutable> {
    if native_executable(&engine.path) { return vec![engine.clone()]; }
    let (package, target) = match (std::env::consts::OS, std::env::consts::ARCH) {
        ("macos", "x86_64") => ("@openai/codex-darwin-x64", "x86_64-apple-darwin"),
        ("macos", "aarch64") => ("@openai/codex-darwin-arm64", "aarch64-apple-darwin"),
        ("linux" | "android", "x86_64") => ("@openai/codex-linux-x64", "x86_64-unknown-linux-musl"),
        ("linux" | "android", "aarch64") => ("@openai/codex-linux-arm64", "aarch64-unknown-linux-musl"),
        ("windows", "x86_64") => ("@openai/codex-win32-x64", "x86_64-pc-windows-msvc"),
        ("windows", "aarch64") => ("@openai/codex-win32-arm64", "aarch64-pc-windows-msvc"),
        _ => return Vec::new(),
    };
    let Ok(path) = fs::canonicalize(&engine.path) else { return Vec::new() };
    let Some(parent) = path.parent() else { return Vec::new() };
    // npm 的 Unix 入口指向 bin/codex.js；Windows 的 cmd 入口与 node_modules 同级。
    let roots = parent.parent().map(Path::to_path_buf).into_iter()
        .chain(std::iter::once(parent.join("node_modules/@openai/codex")));
    let mut candidates = Vec::new();
    for root in roots {
        let is_codex_package = fs::read(root.join("package.json")).ok()
            .and_then(|bytes| serde_json::from_slice::<serde_json::Value>(&bytes).ok())
            .is_some_and(|metadata| metadata.get("name").and_then(serde_json::Value::as_str) == Some("@openai/codex"));
        if !is_codex_package { continue; }
        // 与官方 npm 启动器一致，优先解析平台依赖，再尝试旧版 vendor 布局。
        let vendors = root.ancestors()
            .map(|directory| directory.join("node_modules").join(package).join("vendor"))
            .chain(std::iter::once(root.join("vendor")));
        for vendor in vendors {
            let executable = vendor.join(target).join("bin")
                .join(if cfg!(windows) { "codex.exe" } else { "codex" });
            if native_executable(&executable) { candidates.push(engine.with_path(executable)); }
        }
    }
    candidates
}

fn read_upgrade_response(mut output: Box<dyn Read + Send>)
    -> Result<(Box<dyn Read + Send>, Vec<u8>), &'static str>
{
    let mut response = Vec::new();
    loop {
        let mut chunk = [0; 2048];
        let length = output.read(&mut chunk).map_err(|_| "读取服务握手失败")?;
        if length == 0 { return Err("服务连接已关闭，连接入口或 proxy 命令可能不兼容"); }
        response.extend_from_slice(&chunk[..length]);
        if let Some(index) = response.windows(4).position(|bytes| bytes == b"\r\n\r\n") {
            if index + 4 > 16 * 1024 { return Err("服务握手格式异常"); }
            let line = response.split(|byte| *byte == b'\n').next().unwrap_or_default();
            let line = std::str::from_utf8(line).map_err(|_| "服务握手格式异常")?;
            let mut fields = line.split_whitespace();
            if !matches!(fields.next(), Some("HTTP/1.1" | "HTTP/1.0")) || fields.next() != Some("101") {
                return Err("服务拒绝 WebSocket 握手");
            }
            return Ok((output, response));
        }
        if response.len() >= 16 * 1024 { return Err("服务握手格式异常"); }
    }
}

fn handshake(
    mut input: Box<dyn Write + Send>, output: Box<dyn Read + Send>,
    guard: AppServerGuard, source: &'static str, socket: Option<&SocketCandidate<'_>>,
    request: &[u8], timeout: Duration,
) -> Result<AppServerConnection, &'static str> {
    if input.write_all(request).and_then(|_| input.flush()).is_err() {
        drop(input);
        drop(output);
        drop(guard);
        return Err("发送服务握手失败");
    }
    let (sender, receiver) = mpsc::sync_channel(1);
    thread::spawn(move || { let _ = sender.send(read_upgrade_response(output)); });
    match receiver.recv_timeout(timeout) {
        Ok(Ok((output, response))) => Ok(AppServerConnection {
            input,
            output,
            response,
            guard,
            source,
            status: AppServerStatus::from_connection(socket),
        }),
        result => {
            let error = match result { Ok(Err(error)) => error, _ => "服务握手超时" };
            drop(input);
            drop(guard);
            Err(error)
        }
    }
}

fn connect_proxy(
    engine: &CodexExecutable, home: &Path, socket: Option<&SocketCandidate<'_>>,
    request: &[u8], timeout: Duration,
) -> Result<AppServerConnection, &'static str> {
    let mut command = engine.command();
    command.args(["app-server", "proxy"]).env("CODEX_HOME", home);
    if let Some(socket) = socket { command.args(["--sock", socket.path]); }
    command.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null());
    let child = command.spawn().map_err(|_| "无法启动服务代理")?;
    let mut guard = AppServerGuard::Proxy(child);
    let (input, output) = match &mut guard {
        AppServerGuard::Proxy(child) => (
            child.stdin.take().ok_or("服务代理输入不可用")?,
            child.stdout.take().ok_or("服务代理输出不可用")?,
        ),
        #[cfg(unix)]
        AppServerGuard::Socket(_) => return Err("服务代理状态异常"),
    };
    // 默认代理没有报告实际地址，因此连接成功也不能提供可复制的 socket。
    handshake(Box::new(input), Box::new(output), guard, engine.label(), socket, request, timeout)
}

type ConnectionFailure = (&'static str, &'static str);

fn add_failure(failures: &mut Vec<ConnectionFailure>, source: &'static str, reason: &'static str) {
    let failure = (source, reason);
    if !failures.contains(&failure) {
        failures.push(failure);
    }
}

fn failed_connection_status(failures: &[ConnectionFailure]) -> AppServerStatus {
    if failures.is_empty() {
        return AppServerStatus::unreachable("没有可用的连接候选");
    }
    let not_running = failures.iter().all(|(_, reason)| *reason == DAEMON_NOT_RUNNING);
    let reason = failures
        .iter()
        .map(|(source, reason)| format!("{source}：{reason}"))
        .collect::<Vec<_>>()
        .join("。");
    AppServerStatus {
        running: not_running.then_some(false),
        reason: Some(reason),
        ..AppServerStatus::default()
    }
}

#[cfg(unix)]
fn connect_control_sockets(
    sockets: &[SocketCandidate<'_>],
    request: &[u8],
    deadline: Instant,
    is_current: &impl Fn() -> bool,
    failures: &mut Vec<ConnectionFailure>,
) -> Result<Option<AppServerConnection>, AppServerStatus> {
    for socket in sockets {
        if !is_current() {
            return Err(AppServerStatus::unreachable(ACCOUNT_CONTEXT_CHANGED));
        }
        let timeout = HANDSHAKE_TIMEOUT.min(deadline.saturating_duration_since(Instant::now()));
        if timeout.is_zero() {
            break;
        }
        let connection = (|| {
            // 已有的 Unix 控制入口可以直接握手。
            let stream = std::os::unix::net::UnixStream::connect(socket.path)
                .map_err(|error| socket_failure(error.kind()))?;
            stream.set_write_timeout(Some(timeout)).map_err(|_| "无法配置服务连接")?;
            let input = stream.try_clone().map_err(|_| "无法建立服务输入通道")?;
            let output = stream.try_clone().map_err(|_| "无法建立服务输出通道")?;
            handshake(
                Box::new(input),
                Box::new(output),
                AppServerGuard::Socket(stream),
                socket.source,
                Some(socket),
                request,
                timeout,
            )
        })();
        match connection {
            Ok(connection) => return Ok(Some(connection)),
            Err(error) => add_failure(failures, socket.source, error),
        }
    }
    Ok(None)
}

/// 接入实际可握手的已有服务；不因第一个 CLI 失败而放弃桌面端。
/// 共享控制地址去重，CLI 与 ChatGPT 共用服务时只维护一个监听。
pub(super) fn connect_app_server(
    request: &[u8], is_current: impl Fn() -> bool,
) -> Result<AppServerConnection, AppServerStatus> {
    let (home, probes) = discover_app_servers().map_err(AppServerStatus::unreachable)?;
    let deadline = Instant::now() + CONNECTION_BUDGET;
    let mut failures = Vec::new();
    let mut sockets = Vec::new();
    let mut seen_sockets = HashSet::new();
    let mut native_engines = Vec::new();
    let mut seen_engines = HashSet::new();
    for (engine, probe) in probes.iter()
        .filter_map(|probe| probe.managed_engine.as_ref().map(|engine| (engine, probe)))
        .chain(probes.iter().map(|probe| (&probe.engine, probe)))
    {
        // daemon 查询失败时也能从 npm 安装解析原生引擎，保留默认 proxy 的回退机会；
        // 已确认控制入口不存在时，默认 proxy 只会连接同一地址，不再启动注定失败的代理。
        let default_proxy = probe.failure != Some(DAEMON_NOT_RUNNING);
        for engine in native_proxy_candidates(engine) {
            let path = fs::canonicalize(&engine.path).unwrap_or_else(|_| engine.path.clone());
            if seen_engines.insert(path) { native_engines.push((engine, default_proxy)); }
        }
    }
    for probe in &probes {
        if !is_current() { return Err(AppServerStatus::unreachable(ACCOUNT_CONTEXT_CHANGED)); }
        if let Some(failure) = probe.failure { add_failure(&mut failures, probe.engine.label(), failure); }
        if let Some(path) = probe.status.socket_path.as_deref() {
            if seen_sockets.insert(path) {
                sockets.push(SocketCandidate {
                    path,
                    version: probe.status.version.as_deref(),
                    #[cfg(unix)]
                    source: probe.engine.label(),
                });
            }
        }
    }
    #[cfg(unix)]
    if let Some(connection) = connect_control_sockets(&sockets, request, deadline, &is_current, &mut failures)? {
        return Ok(connection);
    }
    // 先遍历各控制地址，再尝试不同版本的代理，避免异常 CLI 地址耗尽桌面端的机会。
    for (engine, _) in &native_engines {
        for socket in &sockets {
            if !is_current() { return Err(AppServerStatus::unreachable(ACCOUNT_CONTEXT_CHANGED)); }
            let timeout = HANDSHAKE_TIMEOUT.min(deadline.saturating_duration_since(Instant::now()));
            if timeout.is_zero() { break; }
            match connect_proxy(engine, &home, Some(socket), request, timeout) {
                Ok(connection) => return Ok(connection),
                Err(error) => add_failure(&mut failures, engine.label(), error),
            }
        }
    }
    // daemon 查询不可用的版本仍可能提供连接默认控制入口的 proxy。
    // 只运行原生引擎，避免 npm/批处理启动器留下代理子进程。
    for (engine, _) in native_engines.into_iter().filter(|(_, default_proxy)| *default_proxy) {
        if !is_current() { return Err(AppServerStatus::unreachable(ACCOUNT_CONTEXT_CHANGED)); }
        let timeout = HANDSHAKE_TIMEOUT.min(deadline.saturating_duration_since(Instant::now()));
        if timeout.is_zero() { break; }
        match connect_proxy(&engine, &home, None, request, timeout) {
            Ok(connection) => return Ok(connection),
            Err(error) => add_failure(&mut failures, engine.label(), error),
        }
    }
    if Instant::now() >= deadline {
        add_failure(&mut failures, "实时监听", "连接候选探测已超时");
    }
    Err(failed_connection_status(&failures))
}

/// 先选择运行中服务的引擎，再回退到支持 restart 的 CLI 或 ChatGPT 引擎。
/// 能力探测只执行 --help；实际重启仍由调用者执行一次。
pub(super) fn app_server_restart_command() -> Result<Command, String> {
    let (home, probes) = discover_app_servers()?;
    let mut engines = Vec::new();
    let mut seen = HashSet::new();
    for engine in probes.iter().filter(|probe| probe.status.running == Some(true))
        .filter_map(|probe| probe.managed_engine.as_ref())
        .chain(probes.iter().map(|probe| &probe.engine))
    {
        let path = fs::canonicalize(&engine.path).unwrap_or_else(|_| engine.path.clone());
        if seen.insert(path) { engines.push(engine); }
    }
    let supported = thread::scope(|scope| {
        let workers: Vec<_> = engines.iter().map(|engine| {
            let home = &home;
            scope.spawn(move || {
                let mut help = engine.command();
                help.args(["app-server", "daemon", "restart", "--help"]).env("CODEX_HOME", home);
                output_with_timeout(help, PROBE_TIMEOUT).map(|output| output.status.success()).unwrap_or(false)
            })
        }).collect();
        workers.into_iter().map(|worker| worker.join().unwrap_or(false)).collect::<Vec<_>>()
    });
    for (engine, supported) in engines.into_iter().zip(supported) {
        if supported {
            let mut command = engine.command();
            command.args(["app-server", "daemon", "restart"]).env("CODEX_HOME", &home);
            return Ok(command);
        }
    }
    Err("Codex CLI 与 ChatGPT 桌面内置引擎均不支持共享服务重启命令。".into())
}

#[cfg(test)]
mod tests {
    use super::{
        classify_daemon_query_error, failed_connection_status, select_app_server_status,
        AppServerStatus, DAEMON_NOT_RUNNING, SOCKET_PERMISSION_DENIED,
    };
    use serde_json::{json, to_value};

    #[test]
    fn status_reports_the_running_app_server_version() {
        let status = AppServerStatus::from_metadata(&json!({
            "status": "running",
            "socketPath": "/tmp/Codex Portal/control.sock",
            "appServerVersion": "0.172.0",
            "managedCodexVersion": "0.171.0",
            "cliVersion": "0.170.0"
        }));

        assert_eq!(to_value(status).unwrap(), json!({
            "running": true,
            "socketPath": "/tmp/Codex Portal/control.sock",
            "version": "0.172.0",
            "socketConfirmed": false,
            "reason": null
        }));
    }

    #[test]
    fn status_distinguishes_a_stopped_daemon_from_unavailable_metadata() {
        let stopped = AppServerStatus::from_metadata(&json!({
            "status": "notRunning",
            "socketPath": " ",
            "managedCodexVersion": "0.172.0"
        }));
        let unknown = AppServerStatus::from_metadata(&json!({"status": "unknown"}));

        assert_eq!(to_value(stopped).unwrap(), json!({
            "running": false, "socketPath": null, "version": null, "socketConfirmed": false, "reason": null
        }));
        assert_eq!(to_value(unknown).unwrap(), json!({
            "running": null, "socketPath": null, "version": null, "socketConfirmed": false, "reason": null
        }));
    }

    #[test]
    fn status_prefers_a_running_candidate_with_a_socket() {
        let status = select_app_server_status([
            AppServerStatus::from_metadata(&json!({"status": "stopped"})),
            AppServerStatus::from_metadata(&json!({"status": "running"})),
            AppServerStatus::from_metadata(&json!({
                "status": "running", "socketPath": "/tmp/first.sock"
            })),
            AppServerStatus::from_metadata(&json!({
                "status": "running", "socketPath": "/tmp/second.sock"
            })),
        ]);

        assert_eq!(status.running, Some(true));
        assert_eq!(status.socket_path.as_deref(), Some("/tmp/first.sock"));
        assert!(!status.socket_confirmed);
    }

    #[test]
    fn query_reports_stopped_only_for_missing_or_refused_socket() {
        let missing = "Error: failed to connect to /tmp/control.sock\n\nCaused by:\n    找不到文件 (os error 2)";
        let refused = "Error: failed to connect to /tmp/control.sock: Connection refused\n";
        for output in [missing, refused] {
            assert_eq!(classify_daemon_query_error(output), (Some(false), DAEMON_NOT_RUNNING));
        }
    }

    #[test]
    fn query_preserves_socket_permission_failure() {
        for cause in ["Permission denied (os error 13)", "Operation not permitted", "Access is denied."] {
            let output = format!("Error: failed to connect to /tmp/control.sock\n\nCaused by:\n    {cause}");
            assert_eq!(classify_daemon_query_error(&output), (None, SOCKET_PERMISSION_DENIED));
        }
    }

    #[test]
    fn query_reports_timeout_and_ambiguous_socket_failure_without_claiming_stopped() {
        let timeout = "Error: failed to connect to /tmp/control.sock\n\nCaused by:\n    Connection timed out";
        let missing_cause = "Error: failed to connect to /tmp/(os error 2)/control.sock";
        assert_eq!(classify_daemon_query_error(timeout), (None, "连接服务 socket 超时"));
        assert_eq!(classify_daemon_query_error(missing_cause), (None, "服务 socket 连接失败"));
    }

    #[test]
    fn query_keeps_unsupported_and_generic_errors_unreachable() {
        assert_eq!(
            classify_daemon_query_error("error: unrecognized subcommand 'daemon'"),
            (None, "不支持 daemon 查询命令")
        );
        assert_eq!(
            classify_daemon_query_error("error: failed to read daemon settings"),
            (None, "daemon 查询命令执行失败")
        );
        assert_eq!(
            classify_daemon_query_error("Error: Permission denied (os error 13)"),
            (None, "查询 daemon 的权限不足")
        );
    }

    #[test]
    fn candidate_permission_error_overrides_missing_socket() {
        let selected = select_app_server_status([
            AppServerStatus::from_metadata(&json!({"status": "notRunning"})),
            AppServerStatus::unreachable("不支持 daemon 查询命令"),
            AppServerStatus::unreachable(SOCKET_PERMISSION_DENIED),
        ]);
        assert_eq!(selected.running, None);
        assert_eq!(selected.reason.as_deref(), Some(SOCKET_PERMISSION_DENIED));

        let missing = [("Codex CLI", DAEMON_NOT_RUNNING)];
        assert_eq!(failed_connection_status(&missing).running, Some(false));
        let combined = [missing[0], ("ChatGPT", SOCKET_PERMISSION_DENIED)];
        let failed = failed_connection_status(&combined);
        assert_eq!(failed.running, None);
        assert!(!failed.socket_confirmed);
        assert!(failed.reason.unwrap().contains(SOCKET_PERMISSION_DENIED));
    }

    #[test]
    fn proxy_without_explicit_socket_does_not_confirm_an_address() {
        let status = AppServerStatus::from_connection(None);
        assert_eq!(status.running, Some(true));
        assert_eq!(status.socket_path, None);
        assert!(!status.socket_confirmed);
    }

    #[cfg(unix)]
    #[test]
    fn connection_confirms_the_socket_that_survives_candidate_fallback() {
        use super::{connect_control_sockets, SocketCandidate};
        use std::io::{Read, Write};
        use std::os::unix::net::UnixListener;
        use std::time::{Duration, Instant};

        const REQUEST: &[u8] = b"GET / HTTP/1.1\r\n\r\n";
        let base = format!("/tmp/codex-portal-status-{}", uuid::Uuid::new_v4().simple());
        let missing_path = format!("{base}-missing.sock");
        let live_path = format!("{base}-live.sock");
        let listener = UnixListener::bind(&live_path).unwrap();
        let worker = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            stream.set_read_timeout(Some(Duration::from_secs(3))).unwrap();
            let mut request = [0; REQUEST.len()];
            stream.read_exact(&mut request).unwrap();
            assert_eq!(request.as_slice(), REQUEST);
            stream.write_all(b"HTTP/1.1 101 Switching Protocols\r\n\r\n").unwrap();
        });
        let sockets = [
            SocketCandidate { path: &missing_path, version: Some("0.171.0"), source: "Codex CLI" },
            SocketCandidate { path: &live_path, version: Some("0.172.0"), source: "ChatGPT" },
        ];
        let mut failures = Vec::new();
        let result = connect_control_sockets(
            &sockets,
            REQUEST,
            Instant::now() + Duration::from_secs(3),
            &|| true,
            &mut failures,
        );
        std::fs::remove_file(&live_path).unwrap();
        let connection = result.unwrap().expect("应连接到第二个 socket");
        worker.join().unwrap();

        assert_eq!(failures, [("Codex CLI", DAEMON_NOT_RUNNING)]);
        assert_eq!(connection.status.socket_path.as_deref(), Some(live_path.as_str()));
        assert_eq!(connection.status.version.as_deref(), Some("0.172.0"));
        assert!(connection.status.socket_confirmed);
    }
}
