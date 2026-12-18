use std::path::{Path, PathBuf};

use crate::cache::CacheDir;
use crate::config::AppConfig;
use crate::error::SabiaError;
use crate::library_db;
use crate::nge_format::{NgeFile, write_nge, write_project};
use crate::song::{NgeSongMeta, Song, build_nge_song, compute_file_hash};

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
    let source = source_hash_of(&song)?;
    let mut metadata = NgeSongMeta::from_song(&song);
    metadata.revision = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |elapsed| elapsed.as_secs());
    metadata.override_key = None;
    metadata.tempo = 1.0;
    metadata.key_offset = 0;
    let metadata = serde_json::to_value(metadata)?;

    std::fs::create_dir_all(dest_dir)?;
    let path = dest_dir.join(format!("{}.nge", slug_name(&song.title, &song.artist)));
    let temporary = path.with_extension("nge.part");
    let result = write_nge(&temporary, &source, metadata, &entries)
        .and_then(|()| std::fs::rename(&temporary, &path).map_err(SabiaError::from));
    if result.is_err() {
        let _ = std::fs::remove_file(temporary);
    }
    result.map(|()| path)
}

/// Every other file the cache holds for the song (separation notes, key variants, ...), named
/// `cache.<what follows the hash>`, so the project keeps all of it.
fn cache_extras(
    hash: &str,
    cache: &CacheDir,
    taken: &[(String, PathBuf)],
) -> Vec<(String, PathBuf)> {
    let prefix = format!("{hash}_");
    let Ok(files) = std::fs::read_dir(&cache.path) else {
        return Vec::new();
    };
    let mut extras: Vec<_> = files
        .flatten()
        .filter(|file| file.path().is_file() && !taken.iter().any(|(_, path)| *path == file.path()))
        .filter_map(|file| {
            let name = file
                .file_name()
                .to_str()?
                .strip_prefix(&prefix)?
                .to_string();
            Some((format!("cache.{name}"), file.path()))
        })
        .collect();
    extras.sort();
    extras
}

/// The whole project of a song for the server: what `export_song_nge` holds, plus the rest of the
/// song's cache and the Studio's own state (key, tempo and locks as they were edited). The state sits
/// under `studio` and the playback fields stay neutral, because the server plays the base song and
/// shifts it itself.
pub fn export_song_project(file_hash: &str, dest_dir: &Path) -> Result<PathBuf, SabiaError> {
    let song = library_db::load_song_by_hash(file_hash)?
        .ok_or_else(|| SabiaError::Other("song not found".into()))?;
    let cache = CacheDir::new();
    let mut entries = nge_entries(&song, &cache)?;
    entries.extend(cache_extras(&song.file_hash, &cache, &entries));
    let source = source_hash_of(&song)?;
    let mut metadata = NgeSongMeta::from_song(&song);
    metadata.revision = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |elapsed| elapsed.as_secs());
    let studio = serde_json::json!({
        "override_key": metadata.override_key,
        "tempo": metadata.tempo,
        "key_offset": metadata.key_offset,
        "metadata_locks": song.metadata_locks,
    });
    metadata.override_key = None;
    metadata.tempo = 1.0;
    metadata.key_offset = 0;
    let mut metadata = serde_json::to_value(metadata)?;
    metadata["studio"] = studio;

    std::fs::create_dir_all(dest_dir)?;
    let path = dest_dir.join(format!("{}.nge", slug_name(&song.title, &song.artist)));
    let temporary = path.with_extension("nge.part");
    let result = write_project(&temporary, &source, metadata, &entries)
        .and_then(|()| std::fs::rename(&temporary, &path).map_err(SabiaError::from));
    if result.is_err() {
        let _ = std::fs::remove_file(temporary);
    }
    result.map(|()| path)
}

fn is_nge(path: &Path) -> bool {
    path.extension()
        .is_some_and(|extension| extension.eq_ignore_ascii_case("nge"))
}

/// Who a song is across exports: the hash of the audio it was made from. Unlike the hash of
/// the exported file, it stays the same when the project is edited and sent again.
fn source_hash_of(song: &Song) -> Result<String, SabiaError> {
    if is_nge(&song.path) {
        return Ok(NgeFile::open(&song.path)?.manifest.file_hash);
    }
    Ok(song.file_hash.clone())
}

/// `source_hash_of` for a song of the library.
pub fn song_source_hash(file_hash: &str) -> Result<String, SabiaError> {
    let song = library_db::load_song_by_hash(file_hash)?
        .ok_or_else(|| SabiaError::Other("song not found".into()))?;
    source_hash_of(&song)
}

/// The source hash and the revision of a `.nge` file; a revision of 0 means it was exported before there were any.
pub fn nge_identity(path: &Path) -> Option<(String, u64)> {
    let nge = NgeFile::open(path).ok()?;
    let revision = nge
        .manifest
        .metadata
        .get("revision")
        .and_then(serde_json::Value::as_u64)
        .unwrap_or(0);
    Some((nge.manifest.file_hash, revision))
}

/// Makes the library's song `old_hash` the bundle at `new_path`, keeping its place in playlists,
/// and removes the old bundle if it was inside the library folder.
pub fn replace_song_file(old_hash: &str, new_path: &Path) -> Result<(), SabiaError> {
    let old = library_db::load_song_by_hash(old_hash)?
        .ok_or_else(|| SabiaError::Other("song not found".into()))?;
    let cache = CacheDir::new();
    let new = build_nge_song(new_path, &cache)?;
    library_db::rekey_song(old_hash, &new.file_hash, &new)?;
    cache.delete_song_cache(old_hash);
    if old.path != new_path && is_nge(&old.path) && in_library(&old.path) {
        let _ = std::fs::remove_file(&old.path);
    }
    Ok(())
}

fn in_library(path: &Path) -> bool {
    let Some(crate::config::LibrarySource::Folder { path: library }) =
        AppConfig::load().library_source
    else {
        return false;
    };
    match (std::fs::canonicalize(library), std::fs::canonicalize(path)) {
        (Ok(library), Ok(file)) => file.starts_with(library),
        _ => false,
    }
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn identity_is_the_source_hash_and_the_revision() {
        let dir = std::env::temp_dir().join(format!("sabia-identity-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let audio = dir.join("audio.bin");
        std::fs::write(&audio, b"sound").unwrap();
        let bundle = dir.join("song.nge");
        let source = "0123456789abcdef0123456789abcdef";
        let metadata = serde_json::json!({ "revision": 42 });
        write_nge(&bundle, source, metadata, &[("audio.flac".into(), audio)]).unwrap();

        assert_eq!(nge_identity(&bundle), Some((source.to_string(), 42)));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    #[allow(clippy::unwrap_used)]
    fn a_project_keeps_the_rest_of_the_cache_and_still_opens() {
        let dir = std::env::temp_dir().join(format!("sabia-project-{}", std::process::id()));
        let cache = dir.join("cache");
        std::fs::create_dir_all(&cache).unwrap();
        let hash = "0123456789abcdef0123456789abcdef";
        let taken = cache.join(format!("{hash}_transcript.json"));
        let variant = cache.join(format!("{hash}_vocals_C#m_1.0.mp3"));
        let other = cache.join("fedcba9876543210fedcba9876543210_transcript.json");
        for file in [&taken, &variant, &other] {
            std::fs::write(file, b"x").unwrap();
        }
        let cache_dir = CacheDir {
            path: cache.clone(),
        };
        let entries = vec![("transcript.json".to_string(), taken)];
        let extras = cache_extras(hash, &cache_dir, &entries);
        assert_eq!(
            extras,
            vec![("cache.vocals_C#m_1.0.mp3".to_string(), variant)]
        );

        let bundle = dir.join("song.nge");
        write_project(
            &bundle,
            hash,
            serde_json::json!({}),
            &[entries, extras].concat(),
        )
        .unwrap();
        let opened = NgeFile::open(&bundle).unwrap();
        opened.validate().unwrap();
        assert_eq!(opened.manifest.version, 2);
        std::fs::remove_dir_all(dir).unwrap();
    }
}
