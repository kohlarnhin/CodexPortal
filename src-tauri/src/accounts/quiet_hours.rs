use crate::accounts::{read_accounts, usage::effective_next_refresh_at};
use crate::state::AppState;
use chrono::{DateTime, Duration, Local, NaiveDateTime, NaiveTime, TimeZone, Utc};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use tauri::{Emitter, State};

const QUOTA_QUIET_HOURS_KEY: &str = "quota_quiet_hours";
const QUOTA_QUIET_HOURS_DEFERRED_KEY: &str = "quota_quiet_hours_deferred";

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct QuotaQuietHours {
    enabled: bool,
    start_time: String,
    end_time: String,
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
struct DeferredEntry {
    previous_next_refresh_at: Option<String>,
    deferred_to: String,
}

impl Default for QuotaQuietHours {
    fn default() -> Self {
        Self {
            enabled: true,
            start_time: "19:00".to_string(),
            end_time: "09:00".to_string(),
        }
    }
}

/// 解析本地墙钟时间；若恰逢夏令时向前跳时（不存在的本地时刻），顺延至跳时后的首个有效本地时刻。
fn resolve_local_datetime(naive: NaiveDateTime) -> Result<DateTime<Local>, String> {
    if let Some(resolved) = Local.from_local_datetime(&naive).latest() {
        return Ok(resolved);
    }
    for offset in 1..=180 {
        let candidate = naive + Duration::minutes(offset);
        if let Some(resolved) = Local.from_local_datetime(&candidate).earliest() {
            return Ok(resolved);
        }
    }
    Err("当前时区下的免打扰结束时间无效".to_string())
}

impl QuotaQuietHours {
    fn times(&self) -> Result<(NaiveTime, NaiveTime), String> {
        let parse = |value: &str| {
            NaiveTime::parse_from_str(value, "%H:%M")
                .ok()
                .filter(|time| time.format("%H:%M").to_string() == value)
                .ok_or_else(|| "免打扰时间格式应为 HH:mm".to_string())
        };
        let start = parse(&self.start_time)?;
        let end = parse(&self.end_time)?;
        if start == end {
            return Err("免打扰开始时间和结束时间不能相同".to_string());
        }
        Ok((start, end))
    }

    fn resume_at(&self, now: DateTime<Utc>) -> Result<Option<DateTime<Utc>>, String> {
        if !self.enabled {
            return Ok(None);
        }
        let (start, end) = self.times()?;
        let local_now = now.with_timezone(&Local);
        let time = local_now.time();
        let mut end_date = local_now.date_naive();
        if start < end {
            if time < start || time >= end {
                return Ok(None);
            }
        } else if time >= start {
            end_date = end_date
                .succ_opt()
                .ok_or_else(|| "无法计算免打扰结束日期".to_string())?;
        } else if time >= end {
            return Ok(None);
        }

        let end_at = resolve_local_datetime(end_date.and_time(end))?;
        Ok(Some(end_at.with_timezone(&Utc) + Duration::minutes(1)))
    }
}

fn read_quiet_hours(db: &Connection) -> Result<QuotaQuietHours, String> {
    let content: Option<String> = db
        .query_row(
            "SELECT content FROM configs WHERE key = ?1",
            params![QUOTA_QUIET_HOURS_KEY],
            |row| row.get(0),
        )
        .optional()
        .map_err(|error| error.to_string())?;
    match content {
        Some(content) => serde_json::from_str(&content).map_err(|error| error.to_string()),
        None => Ok(QuotaQuietHours::default()),
    }
}

fn read_deferred_map(db: &Connection) -> HashMap<String, DeferredEntry> {
    let content: Option<String> = db
        .query_row(
            "SELECT content FROM configs WHERE key = ?1",
            params![QUOTA_QUIET_HOURS_DEFERRED_KEY],
            |row| row.get(0),
        )
        .optional()
        .ok()
        .flatten();
    content
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default()
}

fn write_deferred_map(
    db: &Connection,
    deferred: &HashMap<String, DeferredEntry>,
) -> Result<(), String> {
    if deferred.is_empty() {
        db.execute(
            "DELETE FROM configs WHERE key = ?1",
            params![QUOTA_QUIET_HOURS_DEFERRED_KEY],
        )
        .map_err(|error| error.to_string())?;
    } else {
        let json = serde_json::to_string(deferred).map_err(|error| error.to_string())?;
        db.execute(
            "INSERT INTO configs (key, content) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET content = ?2",
            params![QUOTA_QUIET_HOURS_DEFERRED_KEY, json],
        )
        .map_err(|error| error.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub(crate) async fn get_quota_quiet_hours(app: tauri::AppHandle) -> Result<QuotaQuietHours, String> {
    crate::db::with_db(app, read_quiet_hours).await
}

#[tauri::command(async)]
pub(crate) fn set_quota_quiet_hours(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    settings: QuotaQuietHours,
) -> Result<(), String> {
    settings.times()?;
    let now = Utc::now();
    let new_resume_at = settings.resume_at(now)?;
    let content = serde_json::to_string(&settings).map_err(|error| error.to_string())?;
    let changed = {
        let mut db = state.db.lock().map_err(|error| error.to_string())?;
        let tx = db.transaction().map_err(|error| error.to_string())?;
        tx.execute(
            "INSERT INTO configs (key, content) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET content = ?2",
            params![QUOTA_QUIET_HOURS_KEY, content],
        )
        .map_err(|error| error.to_string())?;

        // 仅回退或重算曾由免打扰显式顺延的账号（含当前处于禁用态的账号），不影响正常排期与失败退避。
        let mut deferred = read_deferred_map(&tx);
        let mut next_deferred = HashMap::new();
        let mut updated = 0usize;
        for (account_id, entry) in deferred.drain() {
            let current: Option<Option<String>> = tx
                .query_row(
                    "SELECT next_refresh_at FROM accounts WHERE id = ?1",
                    params![account_id],
                    |row| row.get(0),
                )
                .optional()
                .map_err(|error| error.to_string())?;
            let Some(current_next) = current else {
                continue;
            };
            if current_next.as_deref() != Some(entry.deferred_to.as_str()) {
                continue;
            }
            match new_resume_at {
                Some(resume) => {
                    let resume_iso = resume.to_rfc3339();
                    if resume_iso != entry.deferred_to {
                        updated += tx
                            .execute(
                                "UPDATE accounts SET next_refresh_at = ?1 WHERE id = ?2",
                                params![resume_iso, account_id],
                            )
                            .map_err(|error| error.to_string())?;
                    }
                    next_deferred.insert(
                        account_id,
                        DeferredEntry {
                            previous_next_refresh_at: entry.previous_next_refresh_at,
                            deferred_to: resume_iso,
                        },
                    );
                }
                None => {
                    updated += tx
                        .execute(
                            "UPDATE accounts SET next_refresh_at = ?1 WHERE id = ?2",
                            params![entry.previous_next_refresh_at, account_id],
                        )
                        .map_err(|error| error.to_string())?;
                }
            }
        }
        write_deferred_map(&tx, &next_deferred)?;
        tx.commit().map_err(|error| error.to_string())?;
        updated
    };
    if changed > 0 {
        let _ = app.emit("accounts-updated", ());
    }
    Ok(())
}

/// 仅推迟已到期的启用订阅账号，记录免打扰前的原始排期，避免关闭或调整免打扰时误伤正常排期与失败退避。
pub(crate) fn defer_usage_during_quiet_hours(
    app: &tauri::AppHandle,
    state: &AppState,
    now: DateTime<Utc>,
) -> Result<bool, String> {
    let mut db = state.db.lock().map_err(|error| error.to_string())?;
    let settings = read_quiet_hours(&db)?;
    let Some(resume_at) = settings.resume_at(now)? else {
        return Ok(false);
    };
    let resume_iso = resume_at.to_rfc3339();
    let tx = db.transaction().map_err(|error| error.to_string())?;
    let store = read_accounts(&tx)?;
    let mut deferred = read_deferred_map(&tx);
    let mut changed = 0usize;
    for account in store.accounts.iter().filter(|account| account.enabled && account.can_refresh_usage) {
        let due_at = effective_next_refresh_at(account.usage.as_ref(), account.next_refresh_at.as_deref())
            .unwrap_or(DateTime::<Utc>::MIN_UTC);
        if due_at <= now {
            let previous = deferred
                .get(&account.id)
                .filter(|entry| account.next_refresh_at.as_deref() == Some(entry.deferred_to.as_str()))
                .map(|entry| entry.previous_next_refresh_at.clone())
                .unwrap_or_else(|| account.next_refresh_at.clone());
            changed += tx
                .execute(
                    "UPDATE accounts SET next_refresh_at = ?1 WHERE id = ?2",
                    params![resume_iso, account.id],
                )
                .map_err(|error| error.to_string())?;
            deferred.insert(
                account.id.clone(),
                DeferredEntry {
                    previous_next_refresh_at: previous,
                    deferred_to: resume_iso.clone(),
                },
            );
        }
    }
    if changed > 0 {
        write_deferred_map(&tx, &deferred)?;
    }
    tx.commit().map_err(|error| error.to_string())?;
    drop(db);
    if changed > 0 {
        let _ = app.emit("accounts-updated", ());
    }
    Ok(true)
}
