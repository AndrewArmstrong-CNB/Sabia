//! Fetching songs with SpotDL: installing it next to the AI components and downloading into the library.

use crate::node::blocking;

#[tauri::command]
pub async fn spotdl_status() -> bool {
    app_core::spotdl_installed()
}

#[tauri::command]
pub async fn spotdl_install() -> Result<(), String> {
    blocking(app_core::install_spotdl).await
}

/// The songs of a Spotify playlist or album, without downloading any of them.
#[tauri::command]
pub async fn spotdl_playlist(url: String) -> Result<Vec<app_core::PlaylistTrack>, String> {
    blocking(move || app_core::playlist_tracks(&url)).await
}

/// Downloads `query` into the library and starts a scan so the file shows up as a song.
/// With a request id the file goes to that request's folder, like audio the operator picked.
#[tauri::command]
pub async fn spotdl_download(query: String, request_id: Option<String>) -> Result<String, String> {
    blocking(move || {
        let Some(app_core::LibrarySource::Folder { path: library }) =
            app_core::AppConfig::load().library_source
        else {
            return Err("Escolha uma pasta de músicas na lista antes de baixar".into());
        };
        let dir = match request_id {
            Some(id) => {
                let id_ok = id.len() == 36 && id.chars().all(|c| c.is_ascii_hexdigit() || c == '-');
                if !id_ok {
                    return Err("invalid request".into());
                }
                library.join("Pedidos").join(id)
            }
            None => library.join("Baixadas"),
        };
        let file = app_core::download_track(&query, &dir)?;
        app_core::start_scan();
        Ok(file.to_string_lossy().into_owned())
    })
    .await
}
