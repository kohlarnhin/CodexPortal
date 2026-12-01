use crate::accounts::usage::{
    account_usage_context, at_is_due, begin_account_refresh, effective_next_refresh_at,
    finish_account_activation, persist_rotated_access_token, refresh_account_usage_observation,
    report_account_request_error, schedule_account_usage_retry, ActivationSchedule, UsageObservation,
};
use crate::auth::{
    exchange_rt_for_at, extract_openai_api_key, extract_personal_access_token, PersonalAccessTokenMetadata,
    PERSONAL_ACCESS_TOKEN_METADATA_URL,
};
use crate::codex::version::codex_cli_user_agent;
use crate::http::{append_curl_header, curl_config_quote, curl_get_json};
use crate::state::AppState;
use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::io::BufRead;
use std::io::BufReader;
use std::io::Write;
use std::process::Stdio;
use tauri::Emitter;
use tauri::State;

const CODEX_RESPONSES_URL: &str = "https://chatgpt.com/backend-api/codex/responses";
const OPENAI_RESPONSES_URL: &str = "https://api.openai.com/v1/responses";

const TEST_MESSAGE_CONTENT: &str = "Introduce yourself.";
const DEFAULT_ACTIVATION_MODEL: &str = "gpt-5.6-luna";
const ACTIVATION_MODEL_KEY: &str = "activation_model";

fn read_activation_model(db: &Connection) -> Result<String, String> {
    let model: Option<String> = db
        .query_row(
            "SELECT content FROM configs WHERE key = ?1",
            [ACTIVATION_MODEL_KEY],
            |row| row.get(0),
        )
        .optional()
        .map_err(|error| error.to_string())?;
    Ok(model
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .unwrap_or(DEFAULT_ACTIVATION_MODEL)
        .to_string())
}

#[tauri::command]
pub(crate) async fn get_activation_model(app: tauri::AppHandle) -> Result<String, String> {
    crate::db::with_db(app, read_activation_model).await
}

#[tauri::command]
pub(crate) async fn set_activation_model(
    app: tauri::AppHandle,
    model: String,
) -> Result<String, String> {
    let model = model.trim().to_string();
    if model.is_empty() {
        return Err("请选择激活模型".to_string());
    }
    crate::db::with_db(app, move |db| {
        db.execute(
            "INSERT INTO configs (key, content) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET content = excluded.content",
            params![ACTIVATION_MODEL_KEY, model],
        )
        .map_err(|error| error.to_string())?;
        Ok(model)
    })
    .await
}

/// 向 Codex 后端 POST JSON 并**流式读取** SSE 响应。
///
/// 逐行读取，遇到 `response.output_text.delta` 立即通过 `test-output-delta` 事件推送给前端，
/// 结束时返回完整输出文本。请求头按 Codex CLI 调用 `chatgpt.com/backend-api/codex/responses`
/// 的要求设置（`OpenAI-Beta`、`originator`、`Accept: text/event-stream`）。
fn curl_post_stream(
    app: &tauri::AppHandle,
    url: &str,
    token: &str,
    chatgpt_account_id: Option<&str>,
    event_account_id: &str,
    is_fedramp: bool,
    body: &str,
) -> Result<String, String> {
    if token.chars().any(char::is_control) {
        return Err("Token 格式无效".to_string());
    }

    let mut config = String::from(
        "silent\nshow-error\nno-buffer\nrequest = \"POST\"\nconnect-timeout = 10\nmax-time = 60\nproto = \"=https\"\n",
    );
    config.push_str("url = ");
    config.push_str(&curl_config_quote(url));
    config.push('\n');
    append_curl_header(&mut config, "Accept", "text/event-stream")?;
    append_curl_header(&mut config, "Content-Type", "application/json")?;
    append_curl_header(&mut config, "Authorization", &format!("Bearer {token}"))?;
    append_curl_header(&mut config, "User-Agent", &codex_cli_user_agent())?;
    if let Some(account_id) = chatgpt_account_id {
        append_curl_header(&mut config, "OpenAI-Beta", "responses=experimental")?;
        append_curl_header(&mut config, "originator", "codex_cli_rs")?;
        append_curl_header(&mut config, "ChatGPT-Account-ID", account_id)?;
    }
    if is_fedramp {
        append_curl_header(&mut config, "X-OpenAI-Fedramp", "true")?;
    }
    // data-raw 会原样发送请求体（不会按表单编码）；body 不是 curl 合法配置项（会导致 exit 26）。
    config.push_str("data-raw = ");
    config.push_str(&curl_config_quote(body));
    config.push('\n');
    config.push_str("write-out = \"\\n%{http_code}\"\n");

    let mut command = crate::process::curl_command();
    let mut child = command
        .arg("--config")
        .arg("-")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|_| "无法启动系统网络请求工具".to_string())?;

    {
        let mut stdin = child
            .stdin
            .take()
            .ok_or_else(|| "无法创建安全的请求输入".to_string())?;
        stdin
            .write_all(config.as_bytes())
            .map_err(|_| "无法写入网络请求".to_string())?;
    }

    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| "无法读取接口响应".to_string())?;
    let mut reader = BufReader::new(stdout);
    let mut line = String::new();
    let mut raw_body = String::new();
    let mut status: Option<u16> = None;
    let mut completed = false;
    let mut stream_error: Option<String> = None;

    loop {
        line.clear();
        let bytes = reader
            .read_line(&mut line)
            .map_err(|_| "读取接口响应失败".to_string())?;
        if bytes == 0 {
            break;
        }
        let trimmed = line.trim_end();

        // write-out 追加的状态码行（形如 "200"）。
        if trimmed.len() == 3 && trimmed.chars().all(|c| c.is_ascii_digit()) {
            if let Ok(code) = trimmed.parse::<u16>() {
                status = Some(code);
            }
            continue;
        }
        raw_body.push_str(&line);

        if let Some(data) = trimmed.strip_prefix("data:") {
            if let Ok(event) = serde_json::from_str::<Value>(data.trim()) {
                match event.get("type").and_then(Value::as_str) {
                    Some("response.completed") => completed = true,
                    Some("response.failed" | "response.incomplete" | "error") => {
                        stream_error = Some(
                            event.pointer("/response/error/message")
                                .or_else(|| event.pointer("/error/message"))
                                .or_else(|| event.get("message"))
                                .or_else(|| event.pointer("/response/incomplete_details/reason"))
                                .and_then(Value::as_str)
                                .unwrap_or("模型请求未能完成")
                                .to_string(),
                        );
                    }
                    _ => {}
                }
                if event.get("type").and_then(|value| value.as_str())
                    == Some("response.output_text.delta")
                {
                    if let Some(delta) = event.get("delta").and_then(|value| value.as_str()) {
                        let _ = app.emit(
                            "test-output-delta",
                            TestOutputDelta {
                                account_id: event_account_id.to_string(),
                                delta: delta.to_string(),
                            },
                        );
                    }
                }
            }
        }
    }

    let output = child
        .wait_with_output()
        .map_err(|_| "网络请求未能完成".to_string())?;
    if !output.status.success() {
        let exit_code = output.status.code().unwrap_or(-1);
        let detail = String::from_utf8_lossy(&output.stderr)
            .lines()
            .find(|item| !item.trim().is_empty())
            .map(|item| item.trim().to_string())
            .unwrap_or_else(|| "未知原因".to_string());
        return Err(format!("网络请求失败（exit {exit_code}）：{detail}"));
    }

    let code = status.ok_or_else(|| "未收到完整的请求状态".to_string())?;
    if !(200..300).contains(&code) {
        return Err(build_test_error(code, &raw_body));
    }
    if let Some(error) = stream_error {
        return Err(format!("模型请求失败：{error}"));
    }
    if !completed {
        return Err("模型响应中断，未收到完成事件，请手动检查后再操作。".to_string());
    }

    Ok(extract_responses_output_from_body(&raw_body))
}

/// 构造测试请求失败的友好错误信息。
fn build_test_error(status: u16, body: &str) -> String {
    let api_message = serde_json::from_str::<Value>(body)
        .ok()
        .and_then(|value| {
            value
                .get("error")
                .and_then(|error| error.get("message"))
                .and_then(|message| message.as_str())
                .map(str::to_string)
        })
        .filter(|message| !message.trim().is_empty());

    if let Some(message) = api_message {
        return format!("模型请求失败（HTTP {status}）：{message}");
    }

    let generic = match status {
        401 | 403 => "Token 无效或无权调用".to_string(),
        429 => "请求过于频繁，请稍后再试".to_string(),
        _ => String::new(),
    };
    if !generic.is_empty() {
        return format!("模型请求失败（HTTP {status}）：{generic}");
    }

    let truncated: String = body.chars().take(500).collect();
    if !truncated.trim().is_empty() {
        let suffix = if body.chars().count() > 500 {
            "…"
        } else {
            ""
        };
        return format!("模型请求失败（HTTP {status}）：{truncated}{suffix}");
    }
    format!("模型请求失败（HTTP {status}）")
}

#[derive(Debug, Clone, Serialize)]
pub(crate) struct TestMessageResult {
    pub(crate) model: String,
    pub(crate) input: String,
    pub(crate) output: String,
}

#[derive(Debug, Clone, Serialize)]
struct TestOutputDelta {
    #[serde(rename = "accountId")]
    account_id: String,
    delta: String,
}

/// 从 Responses API 响应中提取助手输出文本。
fn extract_responses_output(response: &Value) -> String {
    let mut parts: Vec<String> = Vec::new();
    if let Some(output) = response.get("output").and_then(|value| value.as_array()) {
        for item in output {
            if let Some(content) = item.get("content").and_then(|value| value.as_array()) {
                for part in content {
                    if let Some(text) = part.get("text").and_then(|value| value.as_str()) {
                        let trimmed = text.trim();
                        if !trimmed.is_empty() {
                            parts.push(trimmed.to_string());
                        }
                    }
                }
            }
        }
    }
    if !parts.is_empty() {
        return parts.join("\n");
    }

    if let Some(text) = response.get("output_text").and_then(|value| value.as_str()) {
        return text.to_string();
    }

    if let Some(message) = response
        .get("error")
        .and_then(|error| error.get("message"))
        .and_then(|value| value.as_str())
    {
        return format!("接口错误：{message}");
    }

    "(空响应)".to_string()
}

/// 从 Codex /responses 响应体中提取助手输出文本。兼容两种形式：
/// - 非流式 JSON（错误响应或未启用流式时）；
/// - 流式 SSE（`stream: true`）：累积 `response.output_text.delta`，
///   并优先用 `response.completed` 中完整的 output（该后端流式时 completed 的 output 可能为空）。
fn extract_responses_output_from_body(body: &str) -> String {
    if let Ok(response) = serde_json::from_str::<Value>(body) {
        let output = extract_responses_output(&response);
        if output != "(空响应)" && output != "接口错误：" {
            return output;
        }
    }

    // SSE 解析
    let mut deltas: Vec<String> = Vec::new();
    let mut done_text: Option<String> = None;
    let mut completed_response: Option<Value> = None;
    for line in body.lines() {
        let Some(data) = line.trim().strip_prefix("data:") else {
            continue;
        };
        let Ok(event) = serde_json::from_str::<Value>(data.trim()) else {
            continue;
        };
        match event.get("type").and_then(|value| value.as_str()) {
            Some("response.output_text.delta") => {
                if let Some(delta) = event.get("delta").and_then(|value| value.as_str()) {
                    deltas.push(delta.to_string());
                }
            }
            Some("response.output_text.done") => {
                if done_text.is_none() {
                    if let Some(text) = event.get("text").and_then(|value| value.as_str()) {
                        done_text = Some(text.to_string());
                    }
                }
            }
            Some("response.completed") => {
                if let Some(response) = event.get("response") {
                    completed_response = Some(response.clone());
                }
            }
            _ => {}
        }
    }

    // 仅当 completed 的 output 非空时才采用（流式时可能为空，此时用 delta）。
    if let Some(response) = completed_response {
        let has_output = response
            .get("output")
            .and_then(|value| value.as_array())
            .map(|items| !items.is_empty())
            .unwrap_or(false);
        if has_output {
            let output = extract_responses_output(&response);
            if output != "(空响应)" && output != "接口错误：" {
                return output;
            }
        }
    }
    if !deltas.is_empty() {
        return deltas.join("");
    }
    if let Some(text) = done_text {
        return text;
    }

    let truncated: String = body.chars().take(500).collect();
    if !truncated.trim().is_empty() {
        let suffix = if body.chars().count() > 500 {
            "…"
        } else {
            ""
        };
        return format!("{truncated}{suffix}");
    }
    "(无返回内容)".to_string()
}

/// 发送一条消息激活额度窗口，成功后读取额度；任一步失败即结束本次流程。
/// API Key 调用官方 Responses API；订阅账号继续使用 PAT 或 OAuth 凭证。
#[tauri::command]
pub(crate) async fn send_test_message(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    id: String,
    model: Option<String>,
) -> Result<TestMessageResult, String> {
    {
        let db = state.db.lock().map_err(|error| error.to_string())?;
        super::ensure_account_enabled(&db, &id)?;
    }
    let _guard = begin_account_refresh(&state, &id, Some(app.clone())).map_err(|error| {
        report_account_request_error(&app, &state, &id, "测试消息未发送", &error);
        error
    })?;
    let (api_key, model) = {
        let db = state.db.lock().map_err(|error| error.to_string())?;
        super::ensure_account_enabled(&db, &id)?;
        let content: String = db.query_row(
            "SELECT auth_json_content FROM accounts WHERE id = ?1", [&id], |row| row.get(0),
        ).map_err(|_| "账号不存在")?;
        let api_key = extract_openai_api_key(&content);
        let model = match model.filter(|value| !value.trim().is_empty()) {
            Some(model) => model,
            None if api_key.is_some() => DEFAULT_ACTIVATION_MODEL.to_string(),
            None => read_activation_model(&db)?,
        };
        (api_key, model)
    };
    if let Some(key) = api_key {
        // API 测试只在用户手动点击时发送，不刷新订阅额度，也不安排自动重试。
        let request_body = serde_json::json!({
            "model": model,
            "input": TEST_MESSAGE_CONTENT,
            "stream": true,
            "store": false,
        }).to_string();
        let output = tauri::async_runtime::spawn_blocking(move || {
            curl_post_stream(&app, OPENAI_RESPONSES_URL, &key, None, &id, false, &request_body)
                .map_err(|error| error.replace(&key, "[已隐藏]"))
        }).await.map_err(|_| "API 测试任务失败")??;
        return Ok(TestMessageResult { model, input: TEST_MESSAGE_CONTENT.to_string(), output });
    }
    send_subscription_message(&app, &state, &id, model).await.map(|(result, _)| result)
}

/// 自动请求拿到账号互斥后复查计划，避免旧候选忽略新的窗口、退避或禁用状态。
pub(crate) async fn activate_due_account(
    app: &tauri::AppHandle,
    state: &AppState,
    id: &str,
) -> Result<bool, String> {
    {
        let db = state.db.lock().map_err(|error| error.to_string())?;
        super::ensure_account_enabled(&db, id)?;
    }
    let _guard = match begin_account_refresh(state, id, Some(app.clone())) {
        Ok(guard) => guard,
        Err(error) if error == "该账号正在刷新，请稍候。" => return Ok(false),
        Err(error) => {
            schedule_account_usage_retry(app, state, id, "自动激活未执行", &error);
            return Err(error);
        }
    };
    let (scheduled_at, model) = {
        let db = state.db.lock().map_err(|error| error.to_string())?;
        let store = super::read_accounts(&db)?;
        let Some(account) = store.accounts.iter()
            .find(|account| account.id == id && account.enabled && account.can_refresh_usage)
        else { return Ok(false) };
        let now = chrono::Utc::now();
        let scheduled_at = effective_next_refresh_at(
            account.usage.as_ref(), account.next_refresh_at.as_deref(),
        ).unwrap_or(now);
        if scheduled_at > now { return Ok(false) }
        (scheduled_at, read_activation_model(&db)?)
    };
    // 仅对 Portal 内部随机账号 ID 做摘要，不记录邮箱、名称或认证内容。
    let tag = format!("{:x}", Sha256::digest(id.as_bytes()));
    crate::logging::info("auto-activation", format!(
        "账号 {} 开始自动激活，计划时间 {}。", &tag[..12], scheduled_at.to_rfc3339(),
    ));
    match send_subscription_message(app, state, id, model).await {
        Ok((_, schedule)) => {
            let outcome = if schedule.window_pending {
                "请求成功，窗口尚未确认，等待重试"
            } else {
                "激活成功，已确认未来窗口"
            };
            crate::logging::info("auto-activation", format!(
                "账号 {} {}，下次计划 {}。", &tag[..12], outcome, schedule.next_refresh_at.to_rfc3339(),
            ));
            Ok(true)
        }
        Err(error) => {
            crate::logging::warn("auto-activation", format!(
                "账号 {} 自动激活流程失败，已请求安排重试，请检查账号或网络。", &tag[..12],
            ));
            Err(error)
        }
    }
}

/// 手动与自动订阅激活共用流程，调用者在请求和后续排期期间持有账号刷新互斥。
async fn send_subscription_message(
    app: &tauri::AppHandle,
    state: &AppState,
    id: &str,
    model: String,
) -> Result<(TestMessageResult, ActivationSchedule), String> {
    let result = send_account_message(app, state, id, model).await;
    if let Err(error) = &result {
        schedule_account_usage_retry(app, state, id, "额度窗口激活失败", error);
    }
    let result = result?;
    refresh_account_usage_observation(app, state, id, UsageObservation::Activation).await?;
    let schedule = finish_account_activation(app, state, id).map_err(|error| {
        schedule_account_usage_retry(app, state, id, "激活后排期失败", &error);
        error
    })?;
    Ok((result, schedule))
}

async fn send_account_message(
    app: &tauri::AppHandle,
    state: &AppState,
    id: &str,
    model: String,
) -> Result<TestMessageResult, String> {
    let (
        auth_json_content,
        access_token,
        refresh_token,
        chatgpt_account_id,
        fedramp,
        at_expires_at,
    ) = {
        let db = state.db.lock().map_err(|e| e.to_string())?;
        db.query_row(
            "SELECT auth_json_content, access_token, refresh_token, chatgpt_account_id, chatgpt_account_is_fedramp, at_expires_at FROM accounts WHERE id = ?1",
            params![id],
            |row| Ok((
                row.get::<_, String>(0)?,
                row.get::<_, Option<String>>(1)?,
                row.get::<_, Option<String>>(2)?,
                row.get::<_, Option<String>>(3)?,
                row.get::<_, i32>(4)? == 1,
                row.get::<_, Option<String>>(5)?,
            )),
        )
        .map_err(|_| "Account not found".to_string())?
    };

    // PAT 优先，其次 at；无 PAT 的 rt 账号且 at 临近过期：先用 rt 兑换新 at。
    let (mut bearer, mut account_id, mut fedramp, needs_whoami) = account_usage_context(
        &auth_json_content,
        access_token.as_deref(),
        refresh_token.as_deref(),
        chatgpt_account_id.as_deref(),
        fedramp,
    );
    if extract_personal_access_token(&auth_json_content).is_none()
        && refresh_token.is_some()
        && at_is_due(&at_expires_at)
    {
        if let Some(rt) = refresh_token {
            let expected_rt = rt.clone();
            let info = tauri::async_runtime::spawn_blocking(move || exchange_rt_for_at(&rt))
                .await
                .map_err(|e| format!("刷新 Access Token 任务失败：{e}"))??;
            {
                let db = state.db.lock().map_err(|e| e.to_string())?;
                persist_rotated_access_token(&db, &id, &expected_rt, &info, true)?;
            }
            bearer = Some(info.access_token);
            let explicit_account_id = (!info.chatgpt_account_id_is_fallback)
                .then(|| info.chatgpt_account_id.clone())
                .flatten();
            account_id = explicit_account_id.or(account_id).or(info.chatgpt_account_id);
            fedramp = info.chatgpt_account_is_fedramp.unwrap_or(fedramp);
        }
    }

    let bearer = bearer.ok_or_else(|| "该账号暂无可用认证，无法激活额度窗口".to_string())?;

    // 按 Codex 后端要求：input 为带 type 的消息列表、store 必须为 false、streaming 必须为 true。
    let request_body = serde_json::json!({
        "model": model,
        "reasoning": { "effort": "low" },
        "input": [
            {
                "type": "message",
                "role": "user",
                "content": [
                    { "type": "input_text", "text": TEST_MESSAGE_CONTENT }
                ]
            }
        ],
        "stream": true,
        "store": false,
    })
    .to_string();

    let app = app.clone();
    let id = id.to_string();
    let output = tauri::async_runtime::spawn_blocking(move || {
        // PAT 账号运行时经 whoami 获取 account_id / fedramp；at 账号用存库值。
        let (account_id, fedramp) = if let Some(id) = account_id {
            (Some(id), fedramp)
        } else if needs_whoami {
            let metadata = curl_get_json::<PersonalAccessTokenMetadata>(
                PERSONAL_ACCESS_TOKEN_METADATA_URL,
                &bearer,
                None,
                false,
            )
            .map_err(|error| format!("Token 校验失败：{error}"))?;
            (
                Some(metadata.chatgpt_account_id),
                metadata.chatgpt_account_is_fedramp,
            )
        } else {
            (None, fedramp)
        };
        curl_post_stream(
            &app,
            CODEX_RESPONSES_URL,
            &bearer,
            Some(account_id.as_deref().unwrap_or("")),
            &id,
            fedramp,
            &request_body,
        )
    })
    .await
    .map_err(|e| format!("额度窗口激活任务失败：{e}"))??;

    Ok(TestMessageResult {
        model,
        input: TEST_MESSAGE_CONTENT.to_string(),
        output,
    })
}
