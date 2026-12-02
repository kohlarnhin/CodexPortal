//! 智能调度开关：开启时由巡检/MCP 自动切换账号；关闭后停止自动切换，改由用户手动切换。两者二选一。

use crate::state::AppState;
use rusqlite::{params, Connection, OptionalExtension};
use std::sync::atomic::{AtomicU8, Ordering};
use tauri::{Emitter, Manager, State};

const SMART_SCHEDULE_KEY: &str = "smart_schedule_enabled";

/// 自动切换提交时发现智能调度已关闭：调用方据此结束本轮，而不是重试候选。
pub(crate) const SCHEDULE_OFF: &str = "智能调度已关闭，已放弃本次自动切换。";

/// 开关的内存副本：0 未加载、1 开启、2 关闭。巡检只读这里，不与会话同步争抢数据库锁。
static CACHED: AtomicU8 = AtomicU8::new(0);

fn cache(enabled: bool) {
    CACHED.store(if enabled { 1 } else { 2 }, Ordering::SeqCst);
}

/// 读取开关；未设置时默认开启，保持旧版本行为。
pub(crate) fn read_enabled(db: &Connection) -> bool {
    db.query_row(
        "SELECT content FROM configs WHERE key = ?1",
        params![SMART_SCHEDULE_KEY],
        |row| row.get::<_, String>(0),
    )
    .optional()
    .ok()
    .flatten()
    .map(|content| content.trim() != "false")
    .unwrap_or(true)
}

/// 供调度派发快速判断：优先读内存副本，仅首次加载时访问数据库。
/// 最终是否切换仍在提交切换的数据库临界区内用 `read_enabled` 复核。
pub(crate) fn is_enabled(app: &tauri::AppHandle) -> bool {
    match CACHED.load(Ordering::SeqCst) {
        1 => return true,
        2 => return false,
        _ => {}
    }
    let state = app.state::<AppState>();
    let Ok(db) = state.db.try_lock() else { return true };
    let enabled = read_enabled(&db);
    cache(enabled); // 仍持有锁，写入方无法在读取与发布之间插入。
    enabled
}

fn write_enabled(db: &Connection, enabled: bool) -> Result<(), String> {
    db.execute(
        "INSERT INTO configs (key, content) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET content = ?2",
        params![SMART_SCHEDULE_KEY, if enabled { "true" } else { "false" }],
    )
    .map(|_| ())
    .map_err(|error| error.to_string())
}

#[tauri::command]
pub(crate) async fn get_smart_schedule_enabled(app: tauri::AppHandle) -> Result<bool, String> {
    // 在数据库锁内同步内存副本，避免与写入交错时用旧值覆盖。
    crate::db::with_db(app, |db| {
        let enabled = read_enabled(db);
        cache(enabled);
        Ok(enabled)
    })
    .await
}

#[tauri::command(async)]
pub(crate) fn set_smart_schedule_enabled(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    enabled: bool,
) -> Result<(), String> {
    {
        let db = state.db.lock().map_err(|error| error.to_string())?;
        write_enabled(&db, enabled)?;
        cache(enabled);
    }
    crate::logging::info(
        "smart-schedule",
        if enabled { "已开启智能调度，账号将按额度自动切换。" } else { "已关闭智能调度，需手动切换账号。" },
    );
    if enabled {
        // 重新开启后让下一次巡检立即复核当前账号。
        super::scheduling::request_lifecycle_evaluation(app.clone());
    }
    let _ = app.emit("smart-schedule-changed", enabled);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn db() -> Connection {
        let db = Connection::open_in_memory().unwrap();
        db.execute("CREATE TABLE configs (key TEXT PRIMARY KEY, content TEXT NOT NULL)", []).unwrap();
        db
    }

    #[test]
    fn defaults_to_enabled_and_round_trips() {
        let db = db();
        assert!(read_enabled(&db));
        write_enabled(&db, false).unwrap();
        assert!(!read_enabled(&db));
        write_enabled(&db, true).unwrap();
        assert!(read_enabled(&db));
    }
}
