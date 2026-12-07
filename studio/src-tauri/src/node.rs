//! This Studio as a node of a Sabiá server: the saved connection and every call to the server.
//!
//! The server only ever receives finished songs and status updates from here. The web view cannot reach
//! the network on its own (its CSP allows only the app), so each call goes through these commands.

use std::fs::File;
use std::path::PathBuf;
use std::time::Duration;

use serde_json::{Value, json};
use tauri::Manager;

const LINK_FILE: &str = "server.json";
/// Longest wait for a server's answer to a small request; song uploads are not limited.
const REPLY_TIMEOUT: Duration = Duration::from_secs(30);

fn link_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_data_dir()
        .map(|dir| dir.join(LINK_FILE))
        .map_err(|error| error.to_string())
}

/// The saved `(server, token)`.
fn read_link(app: &tauri::AppHandle) -> Option<(String, String)> {
    let saved: Value = serde_json::from_slice(&std::fs::read(link_path(app).ok()?).ok()?).ok()?;
    Some((
        saved.get("server")?.as_str()?.to_string(),
        saved.get("token")?.as_str()?.to_string(),
    ))
}

// ponytail: the token sits in plaintext in this owner-only file; move it to the OS keychain if that matters.
fn write_link(app: &tauri::AppHandle, server: &str, token: &str) -> Result<(), String> {
    let bytes = serde_json::to_vec(&json!({ "server": server, "token": token }))
        .map_err(|error| error.to_string())?;
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    let mut file = options
        .open(link_path(app)?)
        .map_err(|error| error.to_string())?;
    std::io::Write::write_all(&mut file, &bytes).map_err(|error| error.to_string())
}

/// A server address cleaned up to `scheme://host[:port]`, so it can be joined with paths and used as the `Origin`.
fn clean_server(server: &str) -> Result<String, String> {
    let server = server.trim().trim_end_matches('/');
    let rest = server
        .strip_prefix("https://")
        .or_else(|| server.strip_prefix("http://"))
        .ok_or("O endereço deve começar com http:// ou https://")?;
    if rest.is_empty() || rest.contains(['/', '?', '#', '@', ' ']) {
        return Err("Use só o endereço do servidor, como http://192.168.0.10:8080".into());
    }
    Ok(server.to_string())
}

fn agent(timeout: Option<Duration>) -> ureq::Agent {
    ureq::Agent::config_builder()
        .http_status_as_error(false)
        .timeout_global(timeout)
        .build()
        .into()
}

/// The answer's text when the server accepted the request, its explanation when it did not.
fn read_answer(mut response: ureq::http::Response<ureq::Body>) -> Result<String, String> {
    let status = response.status();
    let text = response.body_mut().read_to_string().unwrap_or_default();
    if status.is_success() {
        return Ok(text);
    }
    let reason: String = text.chars().take(200).collect();
    Err(if reason.is_empty() {
        format!("O servidor respondeu {status}")
    } else {
        reason
    })
}

fn unreachable_server(_: ureq::Error) -> String {
    "Não foi possível falar com o servidor".to_string()
}

pub(crate) async fn blocking<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|error| error.to_string())?
}

/// Calls a node route of the server with this Studio's token.
fn node_request(
    app: &tauri::AppHandle,
    method: &str,
    path: &str,
    body: &Value,
) -> Result<Value, String> {
    if !path.starts_with("/api/node/") || path.contains("..") {
        return Err("invalid node route".into());
    }
    let (server, token) = read_link(app).ok_or("Este Studio não está conectado a um servidor")?;
    let url = format!("{server}{path}");
    let bearer = format!("Bearer {token}");
    let agent = agent(Some(REPLY_TIMEOUT));
    let response = if method == "GET" {
        agent.get(&url).header("Authorization", &bearer).call()
    } else {
        agent
            .post(&url)
            .header("Authorization", &bearer)
            .send_json(body)
    }
    .map_err(unreachable_server)?;

    Ok(serde_json::from_str(&read_answer(response)?).unwrap_or(Value::Null))
}

/// The server this Studio is connected to, if any.
#[tauri::command]
pub fn server_link(app: tauri::AppHandle) -> Option<String> {
    read_link(&app).map(|(server, _)| server)
}

/// Connects with a token created in the web app, after checking the server accepts it.
#[tauri::command]
pub async fn server_connect(
    app: tauri::AppHandle,
    server: String,
    token: String,
) -> Result<(), String> {
    let server = clean_server(&server)?;
    let token = token.trim().to_string();
    blocking(move || {
        let response = agent(Some(REPLY_TIMEOUT))
            .get(&format!("{server}/api/node/requests"))
            .header("Authorization", &format!("Bearer {token}"))
            .call()
            .map_err(unreachable_server)?;
        read_answer(response).map_err(|_| "O servidor não aceitou este token".to_string())?;
        write_link(&app, &server, &token)
    })
    .await
}

/// Signs in with a Sabiá account and asks the server for a token of its own for this Studio.
#[tauri::command]
pub async fn server_login(
    app: tauri::AppHandle,
    server: String,
    username: String,
    password: String,
) -> Result<(), String> {
    let server = clean_server(&server)?;
    blocking(move || {
        let agent = agent(Some(REPLY_TIMEOUT));
        let response = agent
            .post(&format!("{server}/api/auth/login"))
            .header("Origin", &server)
            .send_json(json!({ "username": username, "password": password }))
            .map_err(unreachable_server)?;
        let cookie = response
            .headers()
            .get_all("set-cookie")
            .iter()
            .filter_map(|value| value.to_str().ok())
            .filter_map(|value| value.split(';').next())
            .find(|pair| pair.starts_with("sabia_session="))
            .map(str::to_string);
        let answer: Value = serde_json::from_str(&read_answer(response)?).unwrap_or(Value::Null);
        if answer.get("status").and_then(Value::as_str) == Some("mfa") {
            return Err(
                "Esta conta usa verificação em duas etapas: crie o acesso na aplicação web e cole o token aqui"
                    .into(),
            );
        }
        let cookie = cookie.ok_or("O servidor não iniciou uma sessão")?;
        let computer = std::env::var("HOSTNAME")
            .or_else(|_| std::env::var("COMPUTERNAME"))
            .unwrap_or_default();
        let created = agent
            .post(&format!("{server}/api/nodes"))
            .header("Origin", &server)
            .header("Cookie", &cookie)
            .send_json(json!({ "name": format!("Studio {computer}").trim() }))
            .map_err(unreachable_server)?;
        let created: Value =
            serde_json::from_str(&read_answer(created)?).map_err(|error| error.to_string())?;
        let token = created
            .get("token")
            .and_then(Value::as_str)
            .ok_or("O servidor não criou o acesso")?;
        write_link(&app, &server, token)
    })
    .await
}

/// Forgets the server. The token stays valid there until an administrator removes this Studio from the list.
#[tauri::command]
pub fn server_disconnect(app: tauri::AppHandle) -> Result<(), String> {
    match std::fs::remove_file(link_path(&app)?) {
        Err(error) if error.kind() != std::io::ErrorKind::NotFound => Err(error.to_string()),
        _ => Ok(()),
    }
}

/// A call to the server's `/api/node/*` routes.
#[tauri::command]
pub async fn node_call(
    app: tauri::AppHandle,
    method: String,
    path: String,
    body: Option<Value>,
) -> Result<Value, String> {
    blocking(move || node_request(&app, &method, &path, &body.unwrap_or(Value::Null))).await
}

/// Copies the audio the operator picked for a request into the library, so it shows up as a song to process.
#[tauri::command]
pub async fn import_request_audio(request_id: String, source: String) -> Result<String, String> {
    blocking(move || {
        let id_ok = request_id.len() == 36
            && request_id
                .chars()
                .all(|c| c.is_ascii_hexdigit() || c == '-');
        if !id_ok {
            return Err("invalid request".into());
        }
        let Some(app_core::LibrarySource::Folder { path: library }) =
            app_core::AppConfig::load().library_source
        else {
            return Err("Escolha uma pasta de músicas na lista antes de processar pedidos".into());
        };
        let source = PathBuf::from(source);
        let name = source.file_name().ok_or("invalid audio file")?;
        let dir = library.join("Pedidos").join(&request_id);
        std::fs::create_dir_all(&dir).map_err(|error| error.to_string())?;
        let target = dir.join(name);
        std::fs::copy(&source, &target).map_err(|error| error.to_string())?;
        app_core::start_scan();
        Ok(target.to_string_lossy().into_owned())
    })
    .await
}

/// Sends a finished song to the server: the answer to a request, or a new song when `request_id` is empty.
#[tauri::command]
pub async fn send_song(
    app: tauri::AppHandle,
    file_hash: String,
    request_id: Option<String>,
    name: String,
) -> Result<(), String> {
    blocking(move || {
        let (server, token) =
            read_link(&app).ok_or("Este Studio não está conectado a um servidor")?;
        let temp = std::env::temp_dir().join(format!("sabia-send-{file_hash}"));
        std::fs::create_dir_all(&temp).map_err(|error| error.to_string())?;
        let sent = upload(
            &server,
            &token,
            &temp,
            &file_hash,
            request_id.as_deref(),
            &name,
        );
        let _ = std::fs::remove_dir_all(&temp);
        sent
    })
    .await
}

fn upload(
    server: &str,
    token: &str,
    temp: &std::path::Path,
    file_hash: &str,
    request_id: Option<&str>,
    name: &str,
) -> Result<(), String> {
    // Without a separated voice the server has nothing to score singing against but the full mix.
    if !app_core::song_has_separated_voice(file_hash).map_err(|error| error.to_string())? {
        return Err(
            "Esta música não tem a voz separada, então não teria pontuação no servidor. Use \"Separar áudio\" antes de enviar".into(),
        );
    }
    let bundle = app_core::export_song_nge(file_hash, temp).map_err(|error| error.to_string())?;
    let mut file = File::open(bundle).map_err(|error| error.to_string())?;
    let url = match request_id {
        Some(id) => format!("{server}/api/node/requests/{id}/complete"),
        None => {
            let name: String = name.chars().filter(|c| c.is_ascii_alphanumeric()).collect();
            format!("{server}/api/node/songs?name={name}")
        }
    };
    let response = agent(None)
        .post(&url)
        .header("Authorization", &format!("Bearer {token}"))
        .send(ureq::SendBody::from_reader(&mut file))
        .map_err(unreachable_server)?;

    read_answer(response).map(|_| ())
}
