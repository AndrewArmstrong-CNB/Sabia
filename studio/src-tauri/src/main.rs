#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod alacarte;
mod node;

use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};

use serde_json::Value;
use tauri::{Emitter, Manager, RunEvent};

const RELEASES_URL: &str =
    "https://api.github.com/repos/AndrewArmstrong-CNB/Sabia/releases?per_page=30";

/// Forwards the engine's progress events to the window.
struct WindowEvents(tauri::AppHandle);

impl app_api::CommandRuntime for WindowEvents {
    fn emit(&self, name: &str, payload: Value) {
        let _ = self.0.emit(name, payload);
    }
}

/// Runs an engine command in-process: the same commands the Sabiá server exposes, with no network in between.
#[tauri::command]
async fn cmd(
    state: tauri::State<'_, app_api::CommandState>,
    name: String,
    payload: Value,
) -> Result<Value, String> {
    app_api::dispatch(state.inner().clone(), &name, payload)
        .await
        .map_err(|error| error.to_string())
}

/// Bytes of a song's audio or cover: a bundle entry (`nge://hash/entry`) or a file inside the library and cache folders.
#[tauri::command]
async fn read_media(path: String) -> Result<tauri::ipc::Response, String> {
    tauri::async_runtime::spawn_blocking(move || media_bytes(&path))
        .await
        .map_err(|error| error.to_string())?
        .map(tauri::ipc::Response::new)
}

fn media_bytes(path: &str) -> Result<Vec<u8>, String> {
    if let Some(entry) = path.strip_prefix("nge://") {
        let (hash, name) = entry.split_once('/').ok_or("invalid bundle path")?;
        let region = app_core::nge_format::resolve_entry_region(hash, name)
            .map_err(|error| error.to_string())?
            .ok_or("song not found")?;
        let length = usize::try_from(region.length).map_err(|_| "entry too large")?;
        let mut file = File::open(region.path).map_err(|error| error.to_string())?;
        file.seek(SeekFrom::Start(region.offset))
            .map_err(|error| error.to_string())?;
        let mut bytes = vec![0; length];
        file.read_exact(&mut bytes)
            .map_err(|error| error.to_string())?;
        return Ok(bytes);
    }

    let file = std::fs::canonicalize(path).map_err(|error| error.to_string())?;
    let allowed = app_core::local_media_roots()
        .iter()
        .filter_map(|root| std::fs::canonicalize(root).ok())
        .any(|root| file.starts_with(root));
    if !allowed {
        return Err("path is outside the library".into());
    }
    std::fs::read(file).map_err(|error| error.to_string())
}

/// Writes a finished song as a `.nge` bundle into a folder the user picked.
#[tauri::command]
async fn export_song(file_hash: String, folder: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        app_core::export_song_project(&file_hash, Path::new(&folder))
            .map(|path: PathBuf| path.to_string_lossy().into_owned())
            .map_err(|error| error.to_string())
    })
    .await
    .map_err(|error| error.to_string())?
}

/// The newest releases published for Studio, as GitHub lists them; picking the newest is up to the caller.
#[tauri::command]
async fn fetch_releases() -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(|| {
        ureq::get(RELEASES_URL)
            .header("User-Agent", "SabiaStudio")
            .header("Accept", "application/vnd.github+json")
            .call()
            .and_then(|response| response.into_body().read_json::<Value>())
            .map_err(|_| "Could not reach GitHub".to_string())
    })
    .await
    .map_err(|error| error.to_string())?
}

/// Writes a text file the user chose in the save dialog (lyrics as `.lrc` or `.ttml`).
#[tauri::command]
async fn save_text_file(path: String, content: String) -> Result<(), String> {
    let path = PathBuf::from(path);
    let is_lyrics = path.extension().is_some_and(|extension| {
        extension.eq_ignore_ascii_case("lrc") || extension.eq_ignore_ascii_case("ttml")
    });
    if !is_lyrics {
        return Err("only .lrc and .ttml files can be saved".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        std::fs::write(path, content).map_err(|error| error.to_string())
    })
    .await
    .map_err(|error| error.to_string())?
}

fn main() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            // The studio keeps its own library, cache and models, apart from any Sabiá server on this computer.
            app_core::set_default_data_path(app.path().app_data_dir()?)?;
            app_core::startup()?;
            // Songs that arrived while Studio was closed (a synced folder, a download) become songs now.
            app_core::start_scan();
            let runtime = std::sync::Arc::new(WindowEvents(app.handle().clone()));
            app.manage(app_api::CommandState::new(runtime));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            cmd,
            read_media,
            export_song,
            save_text_file,
            fetch_releases,
            node::server_link,
            node::server_connect,
            node::server_login,
            node::server_disconnect,
            node::node_call,
            node::send_song,
            node::song_source,
            alacarte::alacarte_request,
            alacarte::rescan_library
        ])
        .build(tauri::generate_context!())
        .expect("failed to build Sabiá Studio");

    app.run(|_, event| {
        if let RunEvent::Exit = event {
            app_core::shutdown_server();
        }
    });
}
