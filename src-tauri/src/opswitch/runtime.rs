use super::config::{project, Context};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{path::Path, process::Stdio, time::Duration};
use tokio::process::Command;

type Result<T> = std::result::Result<T, String>;

fn command(args: &[&str], directory: Option<&Path>) -> Command {
    #[cfg(windows)]
    let executable = {
        let matches = std::env::var_os("PATH")
            .into_iter()
            .flat_map(|path| std::env::split_paths(&path).collect::<Vec<_>>())
            .filter(|directory| directory.is_absolute())
            .flat_map(|dir| [dir.join("opencode.exe"), dir.join("opencode.cmd")]);
        matches
            .filter(|candidate| candidate.is_file())
            .map(|path| path.into_os_string())
            .next()
            .unwrap_or_else(|| "opencode.exe".into())
    };
    #[cfg(not(windows))]
    let executable = "opencode";
    let mut proc = Command::new(executable);
    #[cfg(windows)]
    proc.creation_flags(0x08000000); // CREATE_NO_WINDOW
    proc.args(args).stdin(Stdio::null()).kill_on_drop(true);
    if let Some(directory) = directory {
        proc.current_dir(directory);
    }
    proc
}

async fn cli(args: &[&str], directory: Option<&Path>) -> Result<String> {
    let output = tokio::time::timeout(Duration::from_secs(15), command(args, directory).output())
        .await
        .map_err(|_| "OpenCode 响应超时")?
        .map_err(|error| {
            if error.kind() == std::io::ErrorKind::NotFound {
                "未找到 OpenCode CLI。请确认已安装，并将其所在目录加入 PATH。".into()
            } else {
                format!("无法启动 OpenCode CLI：{error}")
            }
        })?;
    if !output.status.success() {
        return Err(format!("OpenCode 命令退出（{}）", output.status));
    }
    String::from_utf8(output.stdout).map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn runtime_status(context: Context) -> Result<Value> {
    let directory = project(&context)?;
    let version = cli(&["--version"], directory.as_deref()).await?;
    let version = version.trim();
    if !is_v2(version) {
        return Ok(json!({"version": version, "v2": false}));
    }
    match cli(&["service", "status"], directory.as_deref()).await {
        Ok(status) => Ok(json!({"version": version, "v2": true, "status": status.trim()})),
        Err(error) => Ok(json!({"version": version, "v2": true, "serviceError": error})),
    }
}

fn is_v2(version: &str) -> bool {
    version
        .split_whitespace()
        .any(|word| word.trim_start_matches('v').starts_with("2."))
}

#[tauri::command]
pub async fn runtime_query(context: Context, resource: String) -> Result<Value> {
    let directory = project(&context)?;
    let version = cli(&["--version"], directory.as_deref()).await?;
    if !is_v2(&version) {
        return Err("该操作需要 OpenCode V2".into());
    }
    let (method, route) = match resource.as_str() {
        "info" => ("get", "/api/info"),
        "config" => ("get", "/api/config"),
        "providers" => ("get", "/api/provider"),
        "models" => ("get", "/api/model"),
        "mcp" => ("get", "/api/mcp"),
        "sessions" => ("get", "/api/session"),
        "usage" => ("get", "/api/experimental/usage/limits"),
        "plugins" => ("get", "/api/plugin"),
        "reload" => ("post", "/api/location/reload"),
        _ => return Err("无效的 OpenCode 资源".into()),
    };
    let mut route = route.to_string();
    let query = {
        let mut query = url::form_urlencoded::Serializer::new(String::new());
        if resource == "sessions" {
            query.append_pair("limit", "50");
            if let Some(directory) = &directory {
                query.append_pair("directory", &directory.to_string_lossy());
            }
        } else if matches!(
            resource.as_str(),
            "config" | "providers" | "models" | "mcp" | "plugins" | "usage"
        ) {
            if let Some(directory) = &directory {
                query.append_pair("location[directory]", &directory.to_string_lossy());
            }
        }
        query.finish()
    };
    if !query.is_empty() {
        route.push('?');
        route.push_str(&query);
    }
    let text = cli(&["api", method, &route], directory.as_deref())
        .await
        .map_err(|error| format!("无法查询 OpenCode 服务。请检查服务状态后重试。{error}"))?;
    if text.trim().is_empty() {
        return Ok(Value::Null);
    }
    serde_json::from_str(&text).map_err(|_| "OpenCode 返回的内容不是 JSON".into())
}

fn http_client() -> Result<reqwest::Client> {
    reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(12))
        .build()
        .map_err(|_| "无法初始化 HTTP 客户端".into())
}

#[derive(Deserialize)]
pub struct Endpoint {
    url: String,
    key: String,
}

#[tauri::command]
pub async fn list_endpoint_models(endpoint: Endpoint) -> Result<Vec<String>> {
    let mut url = url::Url::parse(&endpoint.url).map_err(|_| "请输入有效的 API 地址")?;
    if !matches!(url.scheme(), "http" | "https")
        || url.host().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return Err("API 地址须使用 HTTP 或 HTTPS，且不含用户名、密码、查询参数或片段".into());
    }
    url.path_segments_mut()
        .map_err(|_| "无效的 API 地址")?
        .pop_if_empty()
        .push("models");
    let mut request = http_client()?.get(url);
    if !endpoint.key.is_empty() {
        request = request.bearer_auth(endpoint.key);
    }
    let response = request
        .send()
        .await
        .map_err(|_| "无法连接端点，可手动输入模型 ID")?;
    if matches!(response.status().as_u16(), 401 | 403) {
        return Err("端点拒绝访问模型目录。请检查 API Key 和访问权限，也可以手动添加模型。".into());
    }
    if response.status().as_u16() == 404 {
        return Err(
            "端点没有返回模型目录。请检查 API 基础地址（例如以 /v1 结尾），也可以手动添加模型。"
                .into(),
        );
    }
    if !response.status().is_success() {
        return Err(format!(
            "模型目录返回 HTTP {}，可手动输入模型 ID",
            response.status().as_u16()
        ));
    }
    let value = read_catalog(response, 4 * 1024 * 1024).await?;
    let mut models = value["data"]
        .as_array()
        .ok_or("端点未返回 OpenAI 兼容模型目录")?
        .iter()
        .filter_map(|entry| {
            entry["id"]
                .as_str()
                .filter(|id| !id.trim().is_empty() && id.len() <= 512)
                .map(str::to_owned)
        })
        .collect::<Vec<_>>();
    models.sort();
    models.dedup();
    Ok(models)
}

async fn read_catalog(mut response: reqwest::Response, limit: usize) -> Result<Value> {
    let mut content = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| "无法读取模型目录")? {
        if content.len() + chunk.len() > limit {
            return Err("模型目录超出最大大小".into());
        }
        content.extend_from_slice(&chunk);
    }
    serde_json::from_slice(&content).map_err(|_| "模型目录格式无效".into())
}

#[tauri::command]
pub async fn list_public_models() -> Result<Vec<Value>> {
    let response = http_client()?
        .get("https://models.dev/experimental/v2.0/api.json?type=chat")
        .send()
        .await
        .map_err(|_| "无法访问 models.dev")?;
    if !response.status().is_success() {
        return Err("models.dev 目录不可用".into());
    }
    let catalog = read_catalog(response, 24 * 1024 * 1024).await?;
    let providers = catalog.as_object().ok_or("models.dev 目录格式无效")?;
    let mut models = Vec::new();
    for (provider, entry) in providers {
        let Some(provider_models) = entry["models"].as_object() else {
            continue;
        };
        for (id, model) in provider_models {
            let Some(context) = model["limit"]["context"]
                .as_u64()
                .filter(|value| *value > 1)
            else {
                continue;
            };
            let Some(output) = model["limit"]["output"].as_u64().filter(|value| *value > 0) else {
                continue;
            };
            models.push(json!({
                "id": id,
                "provider": provider,
                "canonical": model["canonical_id"].as_str(),
                "name": model["name"].as_str().unwrap_or(id),
                "context": context,
                "output": output,
                "input": model["limit"]["input"].as_u64(),
                "efforts": model["capabilities"]["reasoning"]["effort"].as_array(),
                "apis": model["api"].as_object().map(|apis| apis.keys().collect::<Vec<_>>()),
            }));
        }
    }
    Ok(models)
}
