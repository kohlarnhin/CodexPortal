use super::connection::app_server_restart_command;
use crate::process::status_with_timeout;
use std::time::Duration;
use tauri::Emitter;

// codex 0.172.0 的 restart 先等待同一 CODEX_HOME 的 daemon.lock（最多 375 秒），
// 取锁后旧 daemon 退出宽限最多 300 秒，再有最多 10 秒强制退出检查和 30 秒新实例就绪等待。
// 合计 715 秒，按上限留出余量，避免排队中的重启被提前终止。
const RESTART_TIMEOUT: Duration = Duration::from_secs(720);

fn restart_app_server_daemon() -> Result<(), String> {
    let command = app_server_restart_command()?;
    let status = status_with_timeout(command, RESTART_TIMEOUT)?;
    if status.success() {
        Ok(())
    } else {
        Err(format!("重启命令执行失败（{status}）。"))
    }
}

/// 凭证已经切换成功；重启失败单独提示，不把已完成的切换报告为失败。
pub(crate) async fn restart_after_account_switch(app: &tauri::AppHandle) {
    crate::logging::info("codex-daemon", "执行 codex app-server daemon restart。");
    let result = tauri::async_runtime::spawn_blocking(restart_app_server_daemon)
        .await
        .map_err(|error| format!("Codex 重启任务失败：{error}"))
        .and_then(|result| result);
    match result {
        Ok(()) => crate::logging::info("codex-daemon", "Codex app-server daemon 已重启。"),
        Err(error) => {
            let message = format!(
                "账号已切换，但 Codex app-server 重启失败：{error}\n请手动执行 codex app-server daemon restart。"
            );
            crate::logging::error("codex-daemon", &message);
            let _ = app.emit("account-switch-warning", message);
        }
    }
    super::events::resume_after_account_switch(app);
}
