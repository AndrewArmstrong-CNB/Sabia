//! Asks an Alacarte server for a song: finds it in the catalogue and has the server download it.
//! The song then reaches the music folder on its own (that folder is synced), where the scanner finds it.
//! The calls go out from here because the web view cannot reach the network, and the server sits behind
//! Cloudflare, which refuses clients that do not name themselves.

use std::time::Duration;

use serde_json::Value;

use crate::node::{blocking, clean_server, read_answer};

const API: &str = "/api/integration/v1";
const USER_AGENT: &str = "SabiaStudio";
const REPLY_TIMEOUT: Duration = Duration::from_secs(60);

/// Letters and digits only, lowercased, with the HTML entities Alacarte puts in names turned back into text.
fn plain(text: &str) -> String {
    text.replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&#x27;", "'")
        .replace("&amp;", "&")
        .to_lowercase()
        .chars()
        .filter(|c| c.is_alphanumeric())
        .collect()
}

/// The result with this title and a matching artist (one name may hold the other: "feat." credits),
/// the one from the same album first.
fn pick<'a>(songs: &'a [Value], title: &str, artist: &str, album: &str) -> Option<&'a Value> {
    let (title, artist, album) = (plain(title), plain(artist), plain(album));
    let field = |song: &Value, name: &str| plain(song[name].as_str().unwrap_or_default());
    songs
        .iter()
        .filter(|song| {
            let found = field(song, "artist");
            field(song, "title") == title
                && !artist.is_empty()
                && !found.is_empty()
                && (found.contains(&artist) || artist.contains(&found))
        })
        .min_by_key(|song| field(song, "album") != album)
}

fn json(response: ureq::http::Response<ureq::Body>) -> Result<Value, String> {
    serde_json::from_str(&read_answer(response)?)
        .map_err(|_| "O Alacarte respondeu algo que o Studio não entende".to_string())
}

/// Has the Alacarte server fetch the song unless its library already has it; returns the server's status.
#[tauri::command]
pub async fn alacarte_request(
    title: String,
    artist: String,
    album: String,
) -> Result<String, String> {
    blocking(move || {
        let config = app_core::AppConfig::load();
        let (Some(url), Some(token)) = (config.alacarte_url, config.alacarte_token) else {
            return Err("O Alacarte não está configurado".into());
        };
        let base = clean_server(&url)?;
        let auth = format!("Bearer {}", token.trim());
        let agent: ureq::Agent = ureq::Agent::config_builder()
            .http_status_as_error(false)
            .timeout_global(Some(REPLY_TIMEOUT))
            .build()
            .into();
        let unreachable = |_: ureq::Error| "Não foi possível falar com o Alacarte".to_string();

        let found = json(
            agent
                .get(format!("{base}{API}/search"))
                .query("q", format!("{title} {artist}"))
                .query("types", "songs")
                .header("Authorization", &auth)
                .header("User-Agent", USER_AGENT)
                .call()
                .map_err(unreachable)?,
        )?;
        let songs = found["songs"].as_array().map_or(&[][..], Vec::as_slice);
        let id = pick(songs, &title, &artist, &album)
            .and_then(|song| song["id"].as_str())
            .filter(|id| id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-'))
            .ok_or_else(|| format!("O Alacarte não achou “{title}” de {artist}"))?;

        let ensured = json(
            agent
                .post(format!("{base}{API}/songs/{id}/ensure"))
                .header("Authorization", &auth)
                .header("User-Agent", USER_AGENT)
                .send_empty()
                .map_err(unreachable)?,
        )?;
        let status = ensured["status"].as_str().unwrap_or("pedido").to_string();
        let lowered = status.to_lowercase();
        if lowered.contains("fail") || lowered.contains("error") {
            return Err(format!(
                "O Alacarte não conseguiu baixar a música ({status})"
            ));
        }
        Ok(status)
    })
    .await
}

/// Looks at the music folder again, so a file that arrived by sync becomes a song.
#[tauri::command]
pub fn rescan_library() {
    app_core::start_scan();
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn picks_the_song_with_the_same_title_and_artist() {
        let songs = vec![
            json!({"id": "1", "title": "Evidências (Ao Vivo)", "artist": "Chitãozinho &amp; Xororó", "album": "Clássico"}),
            json!({"id": "2", "title": "Evidências", "artist": "Chitãozinho &amp; Xororó", "album": "Cowboy Do Asfalto"}),
        ];
        let picked = pick(
            &songs,
            "Evidências",
            "Chitãozinho & Xororó",
            "Cowboy Do Asfalto",
        );
        assert_eq!(picked.and_then(|song| song["id"].as_str()), Some("2"));
        assert!(pick(&songs, "Evidências", "Outro Artista", "").is_none());
    }
}
