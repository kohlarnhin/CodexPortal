use crate::state::AppState;
use rusqlite::params;
use tauri::State;

#[cfg(windows)]
mod portable;

/// 预览通道：固定的 GitHub 预发布 `preview`，发布流程每次（预览版和正式版）都会覆盖其中的 latest.json。
/// 正式版 App 只读 tauri.conf.json 里的 releases/latest，永远看不到预览版。
const PREVIEW_ENDPOINT: &str =
    "https://github.com/kohlarnhin/CodexPortal/releases/download/preview/latest.json";

fn is_preview_version(version: &str) -> bool {
    version.contains('-')
}

/// 版本号带预发布后缀（如 0.6.5-beta.1）时，把更新地址换成预览通道；在插件读取配置前调用。
pub(crate) fn apply_update_channel<R: tauri::Runtime>(context: &mut tauri::Context<R>) {
    if !is_preview_version(env!("CARGO_PKG_VERSION")) {
        return;
    }
    if let Some(updater) = context
        .config_mut()
        .plugins
        .0
        .get_mut("updater")
        .and_then(|value| value.as_object_mut())
    {
        updater.insert("endpoints".into(), serde_json::json!([PREVIEW_ENDPOINT]));
    }
}

#[tauri::command]
pub(crate) fn get_update_install_mode() -> &'static str {
    if cfg!(windows) {
        "portable"
    } else {
        "installer"
    }
}

#[tauri::command]
pub(crate) async fn install_portable_update(
    app: tauri::AppHandle,
    expected_version: String,
) -> Result<(), String> {
    #[cfg(windows)]
    return portable::install(app, expected_version).await;
    #[cfg(not(windows))]
    {
        let _ = (app, expected_version);
        Err("当前平台不使用免安装更新".to_string())
    }
}

/// 已提醒过用户的新版本号（用户关闭更新弹窗后记录，用于避免重复打扰）。
#[tauri::command]
pub(crate) async fn get_pending_update(app: tauri::AppHandle) -> Result<Option<String>, String> {
    crate::db::with_db(app, read_pending_update).await
}

fn read_pending_update(db: &rusqlite::Connection) -> Result<Option<String>, String> {
    let version: Option<String> = db
        .query_row(
            "SELECT content FROM configs WHERE key = 'updater_pending_version'",
            [],
            |row| row.get(0),
        )
        .ok();
    Ok(version.filter(|value| !value.trim().is_empty()))
}

/// 清除已提醒过的新版本号，避免版本追上后仍显示旧提示。
#[tauri::command(async)]
pub(crate) fn clear_pending_update(state: State<'_, AppState>) -> Result<(), String> {
    let db = state.db.lock().map_err(|e| e.to_string())?;
    db.execute(
        "DELETE FROM configs WHERE key = 'updater_pending_version'",
        params![],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

/// 记录已提醒过的新版本号（每次检测到新版本时写入，无论弹窗是否被关闭）。
#[tauri::command(async)]
pub(crate) fn set_pending_update(
    state: State<'_, AppState>,
    version: String,
) -> Result<(), String> {
    let version = version.trim().to_string();
    if version.is_empty() {
        return Err("版本号不能为空".to_string());
    }
    let db = state.db.lock().map_err(|e| e.to_string())?;
    db.execute(
        "INSERT INTO configs (key, content) VALUES ('updater_pending_version', ?1) ON CONFLICT(key) DO UPDATE SET content = ?1",
        params![version],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

#[cfg(test)]
mod channel_tests {
    use super::is_preview_version;

    #[test]
    fn only_prerelease_versions_use_preview_channel() {
        assert!(is_preview_version("0.6.5-beta.1"));
        assert!(!is_preview_version("0.6.5"));
    }
}
