use super::connection::{
    connect_app_server, query_app_server_status, AppServerConnection, AppServerStatus,
};
use crate::logging;
use serde::{Deserialize, Serialize};
use std::io::{Read, Write};
use std::net::{Shutdown, TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;
use tauri::{Emitter, Manager, State};
use uuid::Uuid;

const SOURCE: &str = "codex-events";

#[derive(Default)]
pub(crate) struct EventListenerState {
    bridge: Mutex<Option<EventBridge>>,
    epoch: Arc<AtomicU64>,
    switching: Arc<AtomicBool>,
    connection: Arc<Mutex<ListenerConnectionStatus>>,
    // 需要写回的状态查询从采样到合并写回串行执行，并发查询不会以乱序结果覆盖版本。
    probe_lock: tauri::async_runtime::Mutex<()>,
    // 已完成的写回探测次数及最近一次原始探测。排队期间已有探测完成时复用该探测，
    // 避免页面切换产生的重复查询依次等待各自的探测超时。
    completed_probes: AtomicU64,
    last_probe: Mutex<Option<CachedProbe>>,
}

/// 原始探测及其采样上下文。复用时与当前监听快照重新合并，不缓存合并结果。
#[derive(Clone)]
struct CachedProbe {
    epoch: u64,
    before: Option<u64>,
    seq: u64,
    status: AppServerStatus,
}

#[derive(Default)]
struct ListenerConnectionStatus {
    // (账号 epoch, 连接 ID, 状态)。连接 ID 保证迟到的旧连接只能清理自己的快照。
    snapshot: Option<(u64, u64, AppServerStatus)>,
    // 最近一次写入快照版本的探测序号；晚返回的较早探测不能覆盖较新的版本。
    version_probe_seq: u64,
    logged_failure: Option<String>,
}

impl ListenerConnectionStatus {
    fn set_snapshot(&mut self, epoch: u64, connection_id: u64, status: AppServerStatus) {
        self.snapshot = Some((epoch, connection_id, status));
        self.version_probe_seq = 0;
    }

    /// 在一次加锁内合并探测结果。仅当快照来自已成功握手、且与探测开始前是同一连接时，
    /// 才把同一 socket 上较新的探测版本写回快照；握手失败的快照不写回任何状态。
    fn merge_probe(
        &mut self,
        epoch: Option<u64>,
        before: Option<u64>,
        probe_seq: u64,
        probe: AppServerStatus,
    ) -> AppServerStatus {
        let current = self.snapshot.as_mut().filter(|(snapshot_epoch, _, _)| Some(*snapshot_epoch) == epoch);
        match current {
            Some((_, id, status)) if status.running == Some(true) => {
                if Some(*id) == before
                    && probe_seq > self.version_probe_seq
                    && status.adopt_probe_version(&probe)
                {
                    self.version_probe_seq = probe_seq;
                }
                status.clone()
            }
            other => AppServerStatus::merge_listener(other.map(|(_, _, status)| status.clone()), probe),
        }
    }

    fn clear_snapshot_of(&mut self, connection_id: u64) {
        if self.snapshot.as_ref().is_some_and(|(_, id, _)| *id == connection_id) {
            self.snapshot = None;
        }
    }
}

static NEXT_CONNECTION_ID: AtomicU64 = AtomicU64::new(1);
static NEXT_PROBE_SEQ: AtomicU64 = AtomicU64::new(1);

impl EventListenerState {
    /// 当前账号上下文的 epoch；账号切换中返回 None，快照一律不可用。
    /// 切换时先置 switching 再递增 epoch，所以必须先读 epoch 再读 switching：
    /// 读到新 epoch 时一定能看到切换标记（除非切换已结束），不会把切换中的状态当成新账号。
    fn current_epoch(&self) -> Option<u64> {
        let epoch = self.epoch.load(Ordering::Acquire);
        (!self.switching.load(Ordering::Acquire)).then_some(epoch)
    }

    fn snapshot_connection_id(&self) -> Result<Option<u64>, String> {
        let connection = self.connection.lock().map_err(|_| "事件监听状态不可用")?;
        let epoch = self.current_epoch();
        Ok(connection
            .snapshot
            .as_ref()
            .filter(|(snapshot_epoch, _, _)| Some(*snapshot_epoch) == epoch)
            .map(|(_, id, _)| *id))
    }

    /// 在快照锁内读取账号上下文并合并。给出 expected_epoch 时，上下文已变化则返回 None，
    /// 由调用方重新探测，避免切换开始后用旧探测回退。
    fn merge_probe(
        &self,
        expected_epoch: Option<u64>,
        before: Option<u64>,
        probe_seq: u64,
        probe: AppServerStatus,
    ) -> Result<Option<AppServerStatus>, String> {
        let mut connection = self.connection.lock().map_err(|_| "事件监听状态不可用")?;
        let epoch = self.current_epoch();
        if expected_epoch.is_some() && epoch != expected_epoch {
            return Ok(None);
        }
        Ok(Some(connection.merge_probe(epoch, before, probe_seq, probe)))
    }
}

#[tauri::command]
pub(crate) async fn get_codex_app_server_status(
    state: State<'_, EventListenerState>,
    fresh: Option<bool>,
) -> Result<AppServerStatus, String> {
    // 监听刚断开时快照可能尚未清理，页面要求 fresh 时只信独立探测。
    // 已连接时也重新探测，以便发现 daemon 在同一 socket 上自动升级后的版本。
    let probe = || async {
        tauri::async_runtime::spawn_blocking(query_app_server_status)
            .await
            .map_err(|error| format!("服务探测任务失败：{error}"))
    };
    // fresh 不读也不写快照，独立执行，不排在写回探测之后。
    if fresh.unwrap_or(false) {
        return probe().await;
    }
    let completed_at_request = state.completed_probes.load(Ordering::Acquire);
    let _probe_guard = state.probe_lock.lock().await;
    // 排队期间已有探测完成：复用其原始探测，按其采样上下文与当前快照重新合并。
    // 只复用同一账号 epoch 内开始并完成的探测；切换期间或跨 epoch 的结果重新探测。
    if state.completed_probes.load(Ordering::Acquire) != completed_at_request {
        let cached = state.last_probe.lock().map_err(|_| "事件监听状态不可用")?.clone();
        if let Some(cached) = cached {
            if let Some(merged) = state.merge_probe(Some(cached.epoch), cached.before, cached.seq, cached.status)? {
                return Ok(merged);
            }
        }
    }
    let epoch = state.current_epoch();
    let before = state.snapshot_connection_id()?;
    let probe_seq = NEXT_PROBE_SEQ.fetch_add(1, Ordering::Relaxed);
    let probe = probe().await?;
    let cache = match epoch {
        Some(epoch) if state.current_epoch() == Some(epoch) => Some(CachedProbe {
            epoch, before, seq: probe_seq, status: probe.clone(),
        }),
        _ => None,
    };
    // 探测期间监听可能已完成连接，已握手的地址和状态优先。
    let merged = state
        .merge_probe(None, before, probe_seq, probe)?
        .ok_or("事件监听状态不可用")?;
    *state.last_probe.lock().map_err(|_| "事件监听状态不可用")? = cache;
    state.completed_probes.fetch_add(1, Ordering::AcqRel);
    Ok(merged)
}

struct EventBridge {
    url: String,
    stopped: Arc<AtomicBool>,
}

struct ConnectionGuard(Arc<AtomicBool>);

impl Drop for ConnectionGuard {
    fn drop(&mut self) {
        self.0.store(false, Ordering::Release);
    }
}

// 浏览器原生 WebSocket 负责握手和消息帧；本地桥只转发到 Codex 已有的控制入口。
// 每次启动使用随机路径，并限制 Origin，避免向其他本地网页开放 daemon 接口。
#[tauri::command]
pub(crate) fn get_codex_event_url(
    app: tauri::AppHandle,
    state: State<'_, EventListenerState>,
) -> Result<String, String> {
    let mut bridge = state.bridge.lock().map_err(|_| "事件监听状态不可用")?;
    if let Some(existing) = bridge.as_ref() {
        return Ok(existing.url.clone());
    }
    // 本地桥复用到退出；每次重连重新发现 CLI 与 ChatGPT 的已有服务。
    let listener = TcpListener::bind("127.0.0.1:0").map_err(|_| "无法建立本地事件连接")?;
    listener
        .set_nonblocking(true)
        .map_err(|_| "无法配置本地事件连接")?;
    let port = listener
        .local_addr()
        .map_err(|_| "无法获取本地事件端口")?
        .port();
    let route = format!("/{}", Uuid::new_v4());
    let url = format!("ws://127.0.0.1:{port}{route}");
    let stopped = Arc::new(AtomicBool::new(false));
    let worker_stop = stopped.clone();
    let active = Arc::new(AtomicBool::new(false));
    let mut origins = vec![
        "tauri://localhost".to_string(),
        "http://tauri.localhost".to_string(),
        "https://tauri.localhost".to_string(),
        // 兼容将自定义协议视为 opaque origin 的 WebView；随机路径仍必须匹配。
        "null".to_string(),
    ];
    if let Some(dev_url) = &app.config().build.dev_url {
        origins.push(dev_url.origin().ascii_serialization());
    }
    let epoch = state.epoch.clone();
    let switching = state.switching.clone();
    let connection_status = state.connection.clone();

    thread::spawn(move || {
        while !worker_stop.load(Ordering::Acquire) {
            match listener.accept() {
                Ok((stream, _)) => {
                    if active.swap(true, Ordering::AcqRel) {
                        let _ = stream.shutdown(Shutdown::Both);
                        continue;
                    }
                    let guard = ConnectionGuard(active.clone());
                    let stopped = worker_stop.clone();
                    let route = route.clone();
                    let origins = origins.clone();
                    let epoch = epoch.clone();
                    let switching = switching.clone();
                    let connection_status = connection_status.clone();
                    thread::spawn(move || {
                        let _guard = guard;
                        let _ = forward_connection(stream, &route, &origins, stopped, epoch, switching, connection_status);
                    });
                }
                Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
                    thread::sleep(Duration::from_millis(100));
                }
                Err(_) => thread::sleep(Duration::from_secs(1)),
            }
        }
    });
    *bridge = Some(EventBridge {
        url: url.clone(),
        stopped,
    });
    Ok(url)
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct EventContext {
    account_id: Option<String>,
    supports_subscription_usage: bool,
    epoch: u64,
    switching: bool,
}

#[tauri::command(async)]
pub(crate) fn get_codex_event_context(
    app: tauri::AppHandle, state: State<'_, EventListenerState>,
) -> Result<EventContext, String> {
    let accounts = app.state::<crate::state::AppState>();
    let db = accounts.db.lock().map_err(|_| "账号状态不可用")?;
    let active = db.query_row("SELECT id, auth_json_content FROM accounts WHERE is_active = 1 LIMIT 1", [],
        |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))).ok();
    let supports_subscription_usage = active.as_ref().map_or(true,
        |(_, content)| crate::auth::account_type(content) != crate::auth::AccountType::OpenaiApiKey);
    Ok(EventContext { account_id: active.map(|(id, _)| id), supports_subscription_usage,
        epoch: state.epoch.load(Ordering::Acquire), switching: state.switching.load(Ordering::Acquire) })
}

#[tauri::command(async)]
pub(crate) fn save_codex_live_usage(
    app: tauri::AppHandle,
    state: State<'_, EventListenerState>,
    accounts: State<'_, crate::state::AppState>,
    epoch: u64,
    account_id: String,
    mut usage: crate::accounts::usage::AccountUsage,
) -> Result<(), String> {
    let db = accounts.db.lock().map_err(|_| "账号状态不可用")?;
    // 与账号切换共用数据库锁；旧连接的迟到数据不能写入新账号。
    if state.epoch.load(Ordering::Acquire) != epoch || state.switching.load(Ordering::Acquire) { return Ok(()); }
    let content: String = db.query_row(
        "SELECT auth_json_content FROM accounts WHERE id = ?1", [&account_id], |row| row.get(0),
    ).map_err(|_| "账号不可用")?;
    if crate::auth::account_type(&content) == crate::auth::AccountType::OpenaiApiKey { return Ok(()); }
    for window in [&mut usage.primary, &mut usage.secondary].into_iter().flatten() {
        window.used_percent = window.used_percent.filter(|used| used.is_finite() && *used >= 0.0);
        window.window_minutes = window.window_minutes.filter(|minutes| *minutes > 0);
        window.resets_at = window.resets_at.filter(|timestamp| *timestamp > 0);
    }
    // 使用前端接收快照时的时间，避免排队保存的旧推送覆盖较新的会话同步。
    let observed_at = crate::time::rfc3339_timestamp_millis(&usage.synced_at)
        .filter(|time| *time <= chrono::Utc::now().timestamp_millis() + 1000)
        .ok_or("额度快照时间无效")?;
    let (previous, previous_usage, existing_next_refresh_at): (Option<String>, Option<String>, Option<String>) = db.query_row(
        "SELECT usage_updated_at, usage_json, next_refresh_at FROM accounts WHERE id = ?1", [&account_id],
        |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
    ).map_err(|_| "账号额度缓存不可用")?;
    if previous.as_deref().and_then(crate::time::rfc3339_timestamp_millis)
        .is_some_and(|previous| previous >= observed_at) { return Ok(()); }
    usage.request_started_at = None;
    usage.plan_type = None;
    let previous_usage = crate::accounts::usage::parse_cached_usage(previous_usage);
    let next = crate::accounts::usage::reconcile_usage_observation(
        &mut usage, previous_usage.as_ref(), existing_next_refresh_at.as_deref(), chrono::Utc::now(),
        crate::accounts::usage::UsageObservation::Query,
    ).to_rfc3339();
    let json = serde_json::to_string(&usage).map_err(|_| "额度缓存保存失败")?;
    let plan = crate::accounts::usage::derive_plan_type_from_usage(&usage);
    let changed = db.execute(
        "UPDATE accounts SET usage_json = ?1, usage_updated_at = ?2, next_refresh_at = ?4, plan_type = COALESCE(?5, plan_type) WHERE id = ?3 AND is_active = 1",
        rusqlite::params![json, usage.synced_at, account_id, next, plan],
    ).map_err(|_| "额度缓存保存失败")?;
    drop(db);
    if changed > 0 {
        let _ = app.emit("usage-updated", crate::accounts::usage::AccountRefreshEvent { account_id });
    }
    Ok(())
}

// 账号上下文（switching、epoch）在快照锁内更新，与状态查询的校验与合并互斥，
// 查询不会在切换中途以旧 epoch 通过校验。
pub(crate) fn pause_for_account_switch(app: &tauri::AppHandle) {
    if let Some(state) = app.try_state::<EventListenerState>() {
        let _connection = state.connection.lock();
        state.switching.store(true, Ordering::Release);
        state.epoch.fetch_add(1, Ordering::AcqRel);
        if let Ok(mut last_probe) = state.last_probe.lock() {
            *last_probe = None;
        }
    }
}

pub(crate) fn resume_after_account_switch(app: &tauri::AppHandle) {
    if let Some(state) = app.try_state::<EventListenerState>() {
        {
            let _connection = state.connection.lock();
            state.switching.store(false, Ordering::Release);
        }
        if let Ok(context) = get_codex_event_context(app.clone(), state) {
            let _ = app.emit("codex-account-context", context);
        }
    }
}

fn forward_connection(
    mut stream: TcpStream,
    route: &str,
    origins: &[String],
    stopped: Arc<AtomicBool>,
    account_epoch: Arc<AtomicU64>,
    switching: Arc<AtomicBool>,
    connection_status: Arc<Mutex<ListenerConnectionStatus>>,
) -> Result<(), ()> {
    if switching.load(Ordering::Acquire) { return Err(()); }
    let epoch = account_epoch.load(Ordering::Acquire);
    // macOS 与 Windows 的 accept 会继承监听端的非阻塞模式，读写超时随之失效：
    // 握手未到达即被丢弃，转发循环空转占满 CPU，推送稍多就因 WouldBlock 断开。
    stream.set_nonblocking(false).map_err(|_| ())?;
    stream
        .set_read_timeout(Some(Duration::from_secs(3)))
        .map_err(|_| ())?;
    stream
        .set_write_timeout(Some(Duration::from_secs(3)))
        .map_err(|_| ())?;
    let mut request = Vec::new();
    let header_end = loop {
        let mut chunk = [0; 2048];
        let length = stream.read(&mut chunk).map_err(|_| ())?;
        if length == 0 || request.len() + length > 16 * 1024 {
            return Err(());
        }
        request.extend_from_slice(&chunk[..length]);
        if let Some(index) = request.windows(4).position(|bytes| bytes == b"\r\n\r\n") {
            break index + 4;
        }
    };
    let header = std::str::from_utf8(&request[..header_end]).map_err(|_| ())?;
    let mut lines = header.split("\r\n");
    let expected_request = format!("GET {route} HTTP/1.1");
    if lines.next() != Some(expected_request.as_str()) {
        return Err(());
    }
    let fields: Vec<(&str, &str)> = lines
        .filter_map(|line| line.split_once(':'))
        .map(|(name, value)| (name.trim(), value.trim()))
        .collect();
    let origin = fields
        .iter()
        .find(|(name, _)| name.eq_ignore_ascii_case("origin"))
        .map(|(_, value)| *value);
    let upgrade = fields
        .iter()
        .find(|(name, _)| name.eq_ignore_ascii_case("upgrade"))
        .map(|(_, value)| *value);
    let authorized = origin.map(|value| origins.iter().any(|allowed| allowed == value)).unwrap_or(false);
    if !authorized || !upgrade
            .map(|value| value.eq_ignore_ascii_case("websocket"))
            .unwrap_or(false)
    {
        return Err(());
    }
    // 随机路径和网页 Origin 只由桥验证，不传给 Codex。
    let mut forwarded = String::from("GET / HTTP/1.1\r\nHost: localhost\r\n");
    for (name, value) in fields {
        if !name.eq_ignore_ascii_case("host") && !name.eq_ignore_ascii_case("origin")
            && !name.eq_ignore_ascii_case("authorization") && !name.eq_ignore_ascii_case("sec-websocket-extensions") {
            forwarded.push_str(&format!("{name}: {value}\r\n"));
        }
    }
    forwarded.push_str("\r\n");

    let is_current = || !stopped.load(Ordering::Acquire)
        && !switching.load(Ordering::Acquire) && account_epoch.load(Ordering::Acquire) == epoch;
    if !is_current() { return Err(()); }
    let connection_id = NEXT_CONNECTION_ID.fetch_add(1, Ordering::Relaxed);
    if let Ok(mut listener) = connection_status.lock() {
        listener.snapshot = None;
    }
    let mut proxy_request = forwarded.into_bytes();
    proxy_request.extend_from_slice(&request[header_end..]);
    let connection = match connect_app_server(&proxy_request, &is_current) {
        Ok(connection) => connection,
        Err(status) => {
            if is_current() {
                if let Ok(mut listener) = connection_status.lock() {
                    if listener.logged_failure != status.reason {
                        if let Some(reason) = status.reason.as_deref() {
                            logging::info(SOURCE, format!("实时监听未启用：{reason}"));
                        }
                        listener.logged_failure = status.reason.clone();
                    }
                    listener.set_snapshot(epoch, connection_id, status);
                }
            }
            return Err(());
        }
    };
    if !is_current() { return Err(()); }
    stream.write_all(&connection.response).map_err(|_| ())?;
    stream.set_read_timeout(Some(Duration::from_millis(250))).map_err(|_| ())?;
    let mut outgoing = stream.try_clone().map_err(|_| ())?;
    let AppServerConnection { mut input, mut output, guard, source, status, .. } = connection;
    if let Ok(mut listener) = connection_status.lock() {
        listener.logged_failure = None;
        listener.set_snapshot(epoch, connection_id, status);
    }
    logging::info(SOURCE, format!("已通过 {source} 接入已有 app-server 控制入口。"));
    let finished = Arc::new(AtomicBool::new(false));
    let outgoing_finished = finished.clone();
    let worker_status = connection_status.clone();
    let output_worker = thread::spawn(move || {
        let _ = std::io::copy(&mut output, &mut outgoing);
        outgoing_finished.store(true, Ordering::Release);
        // 先清掉握手快照再断开浏览器连接，避免页面收到断线后立刻查询仍读到「运行中」。
        if let Ok(mut listener) = worker_status.lock() {
            listener.clear_snapshot_of(connection_id);
        }
        let _ = outgoing.shutdown(Shutdown::Both);
    });
    let mut buffer = [0; 8192];
    while is_current() && !finished.load(Ordering::Acquire) {
        match stream.read(&mut buffer) {
            Ok(0) => break,
            Ok(length) => { if input.write_all(&buffer[..length]).is_err() { break; } }
            Err(error) if matches!(error.kind(), std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut) => {}
            Err(_) => break,
        }
    }
    if let Ok(mut listener) = connection_status.lock() {
        listener.clear_snapshot_of(connection_id);
    }
    let _ = stream.shutdown(Shutdown::Both);
    drop(input);
    drop(guard);
    drop(output_worker);
    Ok(())
}

pub(crate) fn stop_event_listener(app: &tauri::AppHandle) {
    if let Some(state) = app.try_state::<EventListenerState>() {
        if let Ok(bridge) = state.bridge.lock() {
            if let Some(bridge) = bridge.as_ref() { bridge.stopped.store(true, Ordering::Release); }
        }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct QuotaWindow {
    used_percent: Option<f64>,
    window_duration_mins: Option<i64>,
    resets_at: Option<i64>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum ExhaustionReason {
    UsageLimitExceeded,
    WindowFull,
}

#[derive(Deserialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum QuotaStatus {
    RateLimitReached,
    WorkspaceOwnerCreditsDepleted,
    WorkspaceMemberCreditsDepleted,
    WorkspaceOwnerUsageLimitReached,
    WorkspaceMemberUsageLimitReached,
    Unknown,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum SubscriptionFailureReason {
    Timeout,
    ThreadClosing,
    ThreadUnavailable,
    Rejected,
    InvalidResponse,
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub(crate) enum ListenerReport {
    Connected,
    Disconnected,
    ConnectionFailed,
    InitializationFailed,
    InitialReadFailed,
    QuotaCacheFailed,
    ThreadDiscoveryFailed,
    ThreadSubscriptions {
        active: u32,
        subscribed: u32,
    },
    ThreadIdleReleased {
        count: u32,
    },
    ThreadSubscriptionFailed {
        count: u32,
        reason: SubscriptionFailureReason,
        code: Option<i64>,
    },
    ThreadUnsubscriptionFailed {
        count: u32,
        reason: SubscriptionFailureReason,
        code: Option<i64>,
    },
    RateLimits {
        pushed: bool,
        #[serde(default)]
        manual: bool,
        primary: Option<QuotaWindow>,
        secondary: Option<QuotaWindow>,
    },
    QuotaExhausted {
        reason: ExhaustionReason,
    },
    QuotaStatus {
        status: Option<QuotaStatus>,
        #[serde(rename = "spendControlReached")]
        spend_control_reached: Option<bool>,
    },
}

fn format_window(label: &str, window: Option<QuotaWindow>) -> Option<String> {
    let window = window?;
    let used = window
        .used_percent
        .filter(|used| used.is_finite() && *used >= 0.0)?;
    let remaining = (100.0 - used).clamp(0.0, 100.0);
    let duration = window
        .window_duration_mins
        .filter(|minutes| *minutes > 0)
        .map(|minutes| {
            if minutes % 60 == 0 {
                format!("{} 小时", minutes / 60)
            } else {
                format!("{minutes} 分钟")
            }
        });
    let reset = window
        .resets_at
        .and_then(|timestamp| chrono::DateTime::from_timestamp(timestamp, 0))
        .map(|date| date.with_timezone(&chrono::Local).format("%m-%d %H:%M").to_string());
    let mut message = format!("{label}已用 {used:.1}%，剩余 {remaining:.1}%");
    if let Some(duration) = duration {
        message.push_str(&format!("（{duration}额度）"));
    }
    if let Some(reset) = reset {
        message.push_str(&format!("，{reset} 重置"));
    }
    Some(message)
}

// 只接收结构化状态与额度数字，绝不把完整 RPC、账号信息或错误响应写入日志。
#[tauri::command(async)]
pub(crate) fn report_codex_listener_event(report: ListenerReport) {
    match report {
        ListenerReport::Connected => {
            logging::info(SOURCE, "Codex app-server 监听已连接，正在发现活跃会话并订阅额度事件。")
        }
        ListenerReport::Disconnected => {
            logging::info(SOURCE, "Codex 实时额度连接已断开；检测到独立 Codex CLI 时自动重连，会话同步继续更新额度。")
        }
        ListenerReport::ConnectionFailed => logging::info(
            SOURCE,
            "暂未接入可用的 app-server；会话同步继续更新额度。",
        ),
        ListenerReport::InitializationFailed => {
            logging::info(SOURCE, "Codex 额度事件初始化未完成；检测到独立 Codex CLI 时自动重试，会话同步继续更新额度。")
        }
        ListenerReport::InitialReadFailed => {
            logging::warn(SOURCE, "主动读取 Codex 额度失败；会话额度推送仍可更新展示。")
        }
        ListenerReport::QuotaCacheFailed => {
            logging::warn(SOURCE, "实时额度已更新展示，但账号额度缓存保存失败。")
        }
        ListenerReport::ThreadDiscoveryFailed => {
            logging::warn(SOURCE, "刷新活跃会话信息失败，将自动重试；可在当前账号页面手动刷新。")
        }
        ListenerReport::ThreadSubscriptions { active, subscribed } => {
            logging::info(SOURCE, format!("当前有 {active} 个活跃会话，已订阅 {subscribed} 个会话的额度事件。"));
        }
        ListenerReport::ThreadIdleReleased { count } => {
            logging::info(SOURCE, format!("{count} 个会话已空闲 5 分钟，已暂停额度订阅；有新任务时自动恢复。"));
        }
        ListenerReport::ThreadSubscriptionFailed { count, reason, code } => {
            let reason = match reason {
                SubscriptionFailureReason::Timeout => "订阅请求超时",
                SubscriptionFailureReason::ThreadClosing => "会话正在关闭",
                SubscriptionFailureReason::ThreadUnavailable => "会话已关闭或暂不可用",
                SubscriptionFailureReason::Rejected => "Codex 拒绝了订阅请求",
                SubscriptionFailureReason::InvalidResponse => "未收到有效的订阅响应",
            };
            let code = code.map(|value| format!("（RPC 错误码 {value}）")).unwrap_or_default();
            logging::warn(SOURCE, format!("有 {count} 个会话监听暂未成功：{reason}{code}；仍在使用的会话将自动重试。"));
        }
        ListenerReport::ThreadUnsubscriptionFailed { count, reason, code } => {
            let reason = match reason {
                SubscriptionFailureReason::Timeout => "退订请求超时",
                SubscriptionFailureReason::ThreadClosing => "会话正在关闭",
                SubscriptionFailureReason::ThreadUnavailable => "会话已关闭或暂不可用",
                SubscriptionFailureReason::Rejected => "Codex 拒绝了退订请求",
                SubscriptionFailureReason::InvalidResponse => "未收到有效的退订响应",
            };
            let code = code.map(|value| format!("（RPC 错误码 {value}）")).unwrap_or_default();
            logging::warn(SOURCE, format!("有 {count} 个空闲会话退订暂未完成：{reason}{code}；将自动重试。"));
        }
        ListenerReport::QuotaExhausted { reason } => {
            let message = match reason {
                ExhaustionReason::UsageLimitExceeded => {
                    "额度已用尽：监听到 UsageLimitExceeded，Codex 报告相关对话请求受到用量限制。"
                }
                ExhaustionReason::WindowFull => {
                    "额度上限提示：至少一个额度窗口显示已用 100% 或以上，请查看额度重置时间。"
                }
            };
            logging::warn(SOURCE, message);
        }
        ListenerReport::QuotaStatus { status, spend_control_reached } => {
            let status = match status {
                Some(QuotaStatus::RateLimitReached) => "窗口限额（rate_limit_reached）",
                Some(QuotaStatus::WorkspaceOwnerCreditsDepleted) => "工作区所有者积分耗尽（workspace_owner_credits_depleted）",
                Some(QuotaStatus::WorkspaceMemberCreditsDepleted) => "工作区成员积分耗尽（workspace_member_credits_depleted）",
                Some(QuotaStatus::WorkspaceOwnerUsageLimitReached) => "工作区所有者用量限制（workspace_owner_usage_limit_reached）",
                Some(QuotaStatus::WorkspaceMemberUsageLimitReached) => "工作区成员用量限制（workspace_member_usage_limit_reached）",
                Some(QuotaStatus::Unknown) => "未识别的状态",
                None => "未返回",
            };
            let spend_control = match spend_control_reached {
                Some(true) => "接口标记已达到",
                Some(false) => "接口标记未达到",
                None => "未返回",
            };
            logging::info(SOURCE, format!("额度状态提示：接口类型为 {status}；支出控制：{spend_control}。此标记单独记录，是否耗尽请结合窗口用量和实际请求错误判断。"));
        }
        ListenerReport::RateLimits { pushed, manual, primary, secondary } => {
            let windows: Vec<String> = [
                format_window("短周期", primary),
                format_window("长周期", secondary),
            ]
            .into_iter()
            .flatten()
            .collect();
            let prefix = if pushed { "监听到额度事件" } else if manual { "手动读取额度" } else { "初始读取额度" };
            if windows.is_empty() {
                logging::info(SOURCE, format!("{prefix}：当前未返回可识别的窗口额度。"));
            } else {
                logging::info(SOURCE, format!("{prefix}：{}。", windows.join("；")));
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{AppServerStatus, ListenerConnectionStatus};

    fn running(version: &str) -> AppServerStatus {
        AppServerStatus::running_for_test("/sock", version)
    }

    fn not_running() -> AppServerStatus {
        let mut status = AppServerStatus::default();
        status.running = Some(false);
        status
    }

    #[test]
    fn stale_connection_does_not_clear_newer_snapshot() {
        let mut status = ListenerConnectionStatus::default();
        status.set_snapshot(0, 1, running("0.172.0"));
        // 新连接已握手并写入快照，旧连接的收尾清理迟到。
        status.set_snapshot(0, 2, running("0.172.0"));
        status.clear_snapshot_of(1);
        assert!(status.snapshot.as_ref().is_some_and(|(_, id, _)| *id == 2));
        status.clear_snapshot_of(2);
        assert!(status.snapshot.is_none());
    }

    #[test]
    fn upgraded_version_is_kept_after_a_failed_probe() {
        let mut status = ListenerConnectionStatus::default();
        status.set_snapshot(0, 7, running("0.171.0"));
        let merged = status.merge_probe(Some(0), Some(7), 1, running("0.172.0"));
        assert_eq!(merged.version_for_test(), Some("0.172.0"));
        let merged = status.merge_probe(Some(0), Some(7), 2, AppServerStatus::default());
        assert_eq!(merged.version_for_test(), Some("0.172.0"));
    }

    #[test]
    fn earlier_probe_returning_late_does_not_roll_back_version() {
        let mut status = ListenerConnectionStatus::default();
        status.set_snapshot(0, 7, running("0.171.0"));
        status.merge_probe(Some(0), Some(7), 5, running("0.172.0"));
        let merged = status.merge_probe(Some(0), Some(7), 4, running("0.171.0"));
        assert_eq!(merged.version_for_test(), Some("0.172.0"));
    }

    #[test]
    fn earlier_probe_does_not_override_reconnected_listener() {
        let mut status = ListenerConnectionStatus::default();
        status.set_snapshot(0, 8, running("0.173.0"));
        let merged = status.merge_probe(Some(0), Some(7), 1, running("0.172.0"));
        assert_eq!(merged.version_for_test(), Some("0.173.0"));
    }

    #[test]
    fn failed_handshake_snapshot_is_never_written_as_running() {
        let mut status = ListenerConnectionStatus::default();
        let mut failed = AppServerStatus::default();
        failed.reason = Some("握手失败".into());
        status.set_snapshot(0, 7, failed);
        let merged = status.merge_probe(Some(0), Some(7), 1, running("0.172.0"));
        assert_eq!(merged.running, Some(true));
        // 第一次探测不会把失败快照改写为运行中，之后探测到停止时不再显示运行中。
        let merged = status.merge_probe(Some(0), Some(7), 2, not_running());
        assert_ne!(merged.running, Some(true));
    }

    #[test]
    fn version_is_not_adopted_without_a_confirmed_socket_path() {
        let mut status = ListenerConnectionStatus::default();
        let mut listener = AppServerStatus::default();
        listener.running = Some(true);
        status.set_snapshot(0, 7, listener);
        // 探测运行中且带版本，但双方都没有 socket 地址：不采用版本。
        let mut probe = running("0.172.0");
        probe.clear_socket_path_for_test();
        let merged = status.merge_probe(Some(0), Some(7), 1, probe);
        assert_eq!(merged.version_for_test(), None);
    }

    #[test]
    fn snapshot_is_ignored_during_account_switch() {
        let mut status = ListenerConnectionStatus::default();
        status.set_snapshot(0, 7, running("0.171.0"));
        let merged = status.merge_probe(None, None, 1, not_running());
        assert_eq!(merged.running, Some(false));
    }
}
