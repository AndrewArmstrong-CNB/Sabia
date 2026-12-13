//! SpotDL, which Studio uses to fetch songs nobody has the audio of yet.
//!
//! It is a Python tool, so it lives in the same environment as the other AI components and shares
//! their ffmpeg. The caller says what to look for ("artist - title") and where the file should land.

use std::path::{Path, PathBuf};
use std::time::SystemTime;

use serde::Serialize;
use serde_json::Value;

use crate::vendor::{self, ffmpeg_path, python_path, run_logged, silent_command, uv_path};

fn spotdl_script() -> PathBuf {
    let name = if cfg!(windows) {
        "spotdl.exe"
    } else {
        "spotdl"
    };
    python_path()
        .parent()
        .map_or_else(|| PathBuf::from(name), |dir| dir.join(name))
}

pub fn spotdl_installed() -> bool {
    spotdl_script().is_file()
}

/// Adds SpotDL to the AI components' environment, which must already be installed.
pub fn install_spotdl() -> Result<(), String> {
    if !vendor::is_ready() {
        return Err(
            "Instale os componentes de IA em Configurações antes de instalar o SpotDL".into(),
        );
    }
    let mut install = silent_command(uv_path());
    install
        .args(["pip", "install", "--upgrade", "spotdl", "--python"])
        .arg(python_path());
    run_logged(install, &mut |_| {}).map_err(|error| format!("Falha ao instalar o SpotDL: {error}"))
}

fn newest_audio(dir: &Path, since: SystemTime) -> Option<PathBuf> {
    std::fs::read_dir(dir)
        .ok()?
        .flatten()
        .filter(|entry| {
            let path = entry.path();
            let audio = path.extension().is_some_and(|extension| {
                matches!(
                    extension.to_string_lossy().to_ascii_lowercase().as_str(),
                    "mp3" | "m4a" | "flac" | "ogg" | "opus" | "wav"
                )
            });
            audio
                && entry
                    .metadata()
                    .and_then(|meta| meta.modified())
                    .is_ok_and(|modified| modified >= since)
        })
        .max_by_key(|entry| entry.metadata().and_then(|meta| meta.modified()).ok())
        .map(|entry| entry.path())
}

/// Where SpotDL looks for audio, in order: a video YouTube refuses to serve falls back to the next one.
const AUDIO_PROVIDERS: [&str; 2] = ["youtube", "soundcloud"];

/// Downloads the best match for `query` (a song name and artist) into `dir` as an MP3 and returns the file.
pub fn download_track(query: &str, dir: &Path) -> Result<PathBuf, String> {
    let query = query.trim();
    if query.is_empty() || query.starts_with('-') {
        return Err("Busca inválida".into());
    }
    if !spotdl_installed() {
        return Err("O SpotDL não está instalado".into());
    }
    std::fs::create_dir_all(dir).map_err(|error| error.to_string())?;

    let mut failure = String::new();
    for provider in AUDIO_PROVIDERS {
        let started = SystemTime::now();
        let mut command = silent_command(spotdl_script());
        command
            .arg("download")
            .arg(query)
            .args(["--audio", provider])
            .arg("--output")
            .arg(dir.join("{artists} - {title}.{output-ext}"))
            .args(["--format", "mp3", "--threads", "1", "--ffmpeg"])
            .arg(ffmpeg_path())
            .current_dir(dir);
        let mut log = String::new();
        run_logged(command, &mut |line| {
            log.push_str(line);
            log.push('\n');
        })
        .map_err(|error| format!("O SpotDL falhou: {error}"))?;

        // A song downloaded before is skipped, not fetched again: its file is then older than this run.
        let lowered = log.to_lowercase();
        let skipped = lowered.contains("skipping") || lowered.contains("already exists");
        let since = if skipped {
            SystemTime::UNIX_EPOCH
        } else {
            started
        };
        if let Some(file) = newest_audio(dir, since) {
            return Ok(file);
        }
        let tail: Vec<&str> = log.lines().rev().take(4).collect();
        failure = tail.into_iter().rev().collect::<Vec<_>>().join(" | ");
    }
    Err(format!("O SpotDL não gerou nenhum arquivo ({failure})"))
}

/// A song of a Spotify playlist or album, as SpotDL describes it.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlaylistTrack {
    pub title: String,
    pub artist: String,
    pub album: String,
    pub genre: Option<String>,
    pub year: Option<u16>,
    pub duration_secs: Option<f64>,
    pub cover_url: Option<String>,
    /// The track's own Spotify address, which SpotDL downloads without guessing from a name.
    pub url: Option<String>,
}

const MAX_PLAYLIST_TRACKS: usize = 500;

/// Whether `url` is the address of a Spotify playlist or album.
fn is_spotify_collection(url: &str) -> bool {
    let Some(rest) = url.strip_prefix("https://open.spotify.com/") else {
        return false;
    };
    let rest = match rest.strip_prefix("intl-") {
        Some(intl) => intl.split_once('/').map_or("", |(_, path)| path),
        None => rest,
    };
    (rest.starts_with("playlist/") || rest.starts_with("album/"))
        && !url.contains(char::is_whitespace)
}

fn text(value: &Value, key: &str) -> Option<String> {
    value
        .get(key)
        .and_then(Value::as_str)
        .map(|text| text.trim().to_string())
        .filter(|text| !text.is_empty())
}

fn track_from(value: &Value) -> Option<PlaylistTrack> {
    let title = text(value, "name")?;
    let artist = text(value, "artist").or_else(|| {
        let names: Vec<&str> = value
            .get("artists")?
            .as_array()?
            .iter()
            .filter_map(Value::as_str)
            .collect();
        (!names.is_empty()).then(|| names.join(", "))
    })?;
    Some(PlaylistTrack {
        title,
        artist,
        album: text(value, "album_name").unwrap_or_default(),
        genre: value
            .get("genres")
            .and_then(Value::as_array)
            .and_then(|genres| genres.first())
            .and_then(Value::as_str)
            .map(str::to_string),
        year: value.get("year").and_then(|year| {
            year.as_u64()
                .or_else(|| year.as_str().and_then(|year| year.trim().parse().ok()))
                .and_then(|year| u16::try_from(year).ok())
        }),
        duration_secs: value.get("duration").and_then(Value::as_f64),
        cover_url: text(value, "cover_url"),
        url: text(value, "url").filter(|url| url.starts_with("https://open.spotify.com/")),
    })
}

/// The songs of a Spotify playlist or album, listed by SpotDL without downloading anything.
pub fn playlist_tracks(url: &str) -> Result<Vec<PlaylistTrack>, String> {
    let url = url.trim();
    if !is_spotify_collection(url) {
        return Err("Use o link de uma playlist ou de um álbum do Spotify".into());
    }
    if !spotdl_installed() {
        return Err("O SpotDL não está instalado".into());
    }
    let nanos = SystemTime::now()
        .duration_since(SystemTime::UNIX_EPOCH)
        .map_or(0, |elapsed| elapsed.as_nanos());
    let file = std::env::temp_dir().join(format!("sabia-playlist-{nanos}.spotdl"));

    let mut command = silent_command(spotdl_script());
    command
        .arg("save")
        .arg(url)
        .arg("--save-file")
        .arg(&file)
        .args(["--ffmpeg"])
        .arg(ffmpeg_path());
    let mut log = String::new();
    let ran = run_logged(command, &mut |line| {
        log.push_str(line);
        log.push('\n');
    });
    let saved = std::fs::read(&file);
    let _ = std::fs::remove_file(&file);

    let bytes = match (ran, saved) {
        (Ok(()), Ok(bytes)) => bytes,
        (ran, _) => {
            let tail: Vec<&str> = log.lines().rev().take(3).collect();
            let reason = ran.err().unwrap_or_default();
            return Err(format!(
                "O SpotDL não conseguiu ler a lista ({reason} {})",
                tail.into_iter().rev().collect::<Vec<_>>().join(" | ")
            ));
        }
    };
    let parsed: Value = serde_json::from_slice(&bytes)
        .map_err(|_| "O SpotDL devolveu uma lista que não deu para ler".to_string())?;
    let tracks: Vec<PlaylistTrack> = parsed
        .as_array()
        .map(|songs| {
            songs
                .iter()
                .filter_map(track_from)
                .take(MAX_PLAYLIST_TRACKS)
                .collect()
        })
        .unwrap_or_default();
    if tracks.is_empty() {
        return Err("Nenhuma música encontrada nesta lista (ela precisa ser pública)".into());
    }
    Ok(tracks)
}
