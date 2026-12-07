use std::path::{Path, PathBuf};

use crate::cache::CacheDir;
use crate::config::AppConfig;
use crate::error::SabiaError;
use crate::library_db;
use crate::nge_format::write_nge;
use crate::song::{NgeSongMeta, Song, compute_file_hash};

fn resolve_stem_files(song: &Song, cache: &CacheDir) -> Option<(PathBuf, PathBuf)> {
    let hash = &song.file_hash;
    if let Some(key) = song.key.as_deref() {
        let instrumental = cache.variant_instrumental_path(hash, key, 1.0);
        let vocals = cache.variant_vocals_path(hash, key, 1.0);
        if instrumental.is_file() && vocals.is_file() {
            return Some((instrumental, vocals));
        }
    }

    for (instrumental, vocals) in [
        (cache.instrumental_path(hash), cache.vocals_path(hash)),
        (
            cache.legacy_instrumental_path(hash),
            cache.legacy_vocals_path(hash),
        ),
    ] {
        if instrumental.is_file() && vocals.is_file() {
            return Some((instrumental, vocals));
        }
    }

    None
}

fn stem_entry_name(base: &str, path: &Path) -> String {
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .unwrap_or_else(|| "mp3".to_string());
    format!("{base}.{ext}")
}

fn nge_entries(song: &Song, cache: &CacheDir) -> Result<Vec<(String, PathBuf)>, SabiaError> {
    let hash = &song.file_hash;
    let mut entries = Vec::new();

    if song.no_stems {
        if compute_file_hash(&song.path)? != song.file_hash {
            return Err(SabiaError::Other(
                "audio file hash does not match the library record".into(),
            ));
        }
        entries.push((stem_entry_name("audio", &song.path), song.path.clone()));
    } else if let Some((inst, voc)) = resolve_stem_files(song, cache) {
        entries.push((stem_entry_name("instrumental", &inst), inst));
        entries.push((stem_entry_name("vocals", &voc), voc));
    } else {
        return Err(SabiaError::Other(
            "original stems are missing; re-analyze before creating a bundle".into(),
        ));
    }

    if let Some(cover) = song.album_art_path.as_ref()
        && cover.is_file()
    {
        entries.push(("cover.jpg".to_string(), cover.clone()));
    }

    for (name, path) in [
        ("transcript.json", cache.transcript_path(hash)),
        ("lyrics.json", cache.lyrics_path(hash)),
        ("video.mp4", cache.playable_video_path(hash)),
    ] {
        if path.is_file() {
            entries.push((name.to_string(), path));
        }
    }
    Ok(entries)
}

/// Whether the song was analysed with its voice separated. Without that, singing is
/// scored against the full mix, which is much less accurate.
pub fn song_has_separated_voice(file_hash: &str) -> Result<bool, SabiaError> {
    let song = library_db::load_song_by_hash(file_hash)?
        .ok_or_else(|| SabiaError::Other("song not found".into()))?;
    Ok(!song.no_stems)
}

/// Where the self-hosted adapter writes `.nge` exports before handing them out.
pub fn exports_dir() -> PathBuf {
    AppConfig::load().effective_data_path().join("exports")
}

pub fn export_song_nge(file_hash: &str, dest_dir: &Path) -> Result<PathBuf, SabiaError> {
    let song = library_db::load_song_by_hash(file_hash)?
        .ok_or_else(|| SabiaError::Other("song not found".into()))?;
    let cache = CacheDir::new();
    let entries = nge_entries(&song, &cache)?;
    let mut metadata = NgeSongMeta::from_song(&song);
    metadata.override_key = None;
    metadata.tempo = 1.0;
    metadata.key_offset = 0;
    let metadata = serde_json::to_value(metadata)?;

    std::fs::create_dir_all(dest_dir)?;
    let path = dest_dir.join(format!("{}.nge", slug_name(&song.title, &song.artist)));
    let temporary = path.with_extension("nge.part");
    let result = write_nge(&temporary, file_hash, metadata, &entries)
        .and_then(|()| std::fs::rename(&temporary, &path).map_err(SabiaError::from));
    if result.is_err() {
        let _ = std::fs::remove_file(temporary);
    }
    result.map(|()| path)
}

fn kebab(field: &str) -> String {
    let mut out = String::new();
    let mut prev_dash = false;
    for ch in field.chars() {
        if ch.is_alphanumeric() {
            out.extend(ch.to_lowercase());
            prev_dash = false;
        } else if !prev_dash {
            out.push('-');
            prev_dash = true;
        }
    }
    out.trim_matches('-').to_string()
}

fn slug_name(title: &str, artist: &str) -> String {
    const ALPHABET: &[u8] = b"abcdefghijklmnopqrstuvwxyz0123456789";
    let suffix: String = (0..6)
        .map(|_| ALPHABET[(rand::random::<u32>() as usize) % ALPHABET.len()] as char)
        .collect();

    let mut parts: Vec<String> = [kebab(artist), kebab(title)]
        .into_iter()
        .filter(|p| !p.is_empty())
        .collect();
    if parts.is_empty() {
        parts.push("song".to_string());
    }
    parts.push(suffix);
    parts.join("_")
}

/// Removes a song from a folder library for good: its file, everything derived from
/// it in the cache, and its record. Only files inside the library folder are touched,
/// and bundles that spread over several files (USDX) are left alone.
pub fn delete_song(file_hash: &str) -> Result<(), SabiaError> {
    let song = library_db::load_song_by_hash(file_hash)?
        .ok_or_else(|| SabiaError::Other("song not found".into()))?;
    let Some(crate::config::LibrarySource::Folder { path: library }) =
        AppConfig::load().library_source
    else {
        return Err(SabiaError::Other(
            "songs can only be deleted from a folder library".into(),
        ));
    };
    if song.usdx.is_some() {
        return Err(SabiaError::Other(
            "USDX songs cannot be deleted from here".into(),
        ));
    }

    let library = std::fs::canonicalize(library)?;
    let file = std::fs::canonicalize(&song.path)?;
    if !file.starts_with(&library) || !file.is_file() {
        return Err(SabiaError::Other(
            "the song file is outside the library".into(),
        ));
    }

    std::fs::remove_file(&file)?;
    CacheDir::new().delete_song_cache(file_hash);
    library_db::delete_song_by_hash(file_hash)
}

/// The library's record of a song, if it has one.
pub fn find_song(file_hash: &str) -> Result<Option<Song>, SabiaError> {
    library_db::load_song_by_hash(file_hash)
}
