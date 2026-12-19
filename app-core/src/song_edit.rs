use base64::{Engine, engine::general_purpose::STANDARD};
use serde::Deserialize;
use ts_rs::TS;

use crate::{cache::CacheDir, library_db, song::Song};

const MAX_TEXT_CHARS: usize = 500;
const MAX_COVER_BYTES: usize = 1024 * 1024;

#[derive(Debug, Deserialize, TS)]
#[serde(tag = "kind", rename_all = "snake_case")]
#[ts(export)]
pub enum CoverEdit {
    Keep,
    Remove,
    /// Base64-encoded JPEG, at most 1 MiB once decoded.
    Set {
        jpeg_base64: String,
    },
}

#[derive(Debug, Clone, Default, Deserialize, TS)]
#[serde(tag = "kind", rename_all = "snake_case")]
#[ts(export)]
pub enum LanguageEdit {
    #[default]
    Keep,
    /// Unlocks the language and finds it again from the file's tag or lyrics.
    Auto,
    /// A language code from the app's list, such as `pt` or `en`.
    Set { code: String },
}

#[derive(Debug, Deserialize, TS)]
#[ts(export)]
pub struct SongMetadataEdit {
    pub title: String,
    pub artist: String,
    pub album: String,
    pub genre: Option<String>,
    #[serde(default)]
    pub year: Option<u16>,
    #[serde(default)]
    pub language: LanguageEdit,
    pub cover: CoverEdit,
}

fn check_text(label: &str, value: &str) -> Result<(), String> {
    if value.chars().count() > MAX_TEXT_CHARS {
        return Err(format!("{label} cannot exceed {MAX_TEXT_CHARS} characters"));
    }
    Ok(())
}

fn decode_cover(jpeg_base64: &str) -> Result<Vec<u8>, String> {
    if jpeg_base64.len() > MAX_COVER_BYTES * 4 / 3 + 4 {
        return Err("cover image exceeds 1 MiB".into());
    }
    let bytes = STANDARD
        .decode(jpeg_base64)
        .map_err(|_| "cover image is not valid base64".to_string())?;
    if bytes.len() > MAX_COVER_BYTES {
        return Err("cover image exceeds 1 MiB".into());
    }
    if !bytes.starts_with(&[0xff, 0xd8, 0xff]) {
        return Err("cover image must be a JPEG".into());
    }
    Ok(bytes)
}

pub(crate) fn check_language(edit: &LanguageEdit) -> Result<(), String> {
    match edit {
        LanguageEdit::Set { code } if crate::language::canonical(code).is_none() => {
            Err("unknown language".into())
        }
        _ => Ok(()),
    }
}

/// A language the user picked is locked, so analysis and refreshes keep it.
pub(crate) fn apply_language(song: &mut Song, edit: &LanguageEdit) -> Result<(), String> {
    check_language(edit)?;
    match edit {
        LanguageEdit::Keep => {}
        LanguageEdit::Auto => {
            song.metadata_locks.language = false;
            song.detect_language_again();
        }
        LanguageEdit::Set { code } => {
            song.language = crate::language::canonical(code).map(str::to_string);
            song.metadata_locks.language = true;
        }
    }
    Ok(())
}

/// Stores user edits in the library database only; the media file and its
/// `file_hash` identity are never touched. Fields whose value actually
/// changed are locked so source refreshes keep them.
pub fn update_song_metadata(file_hash: &str, edit: SongMetadataEdit) -> Result<Song, String> {
    if edit.title.trim().is_empty() {
        return Err("title cannot be empty".into());
    }
    check_text("title", &edit.title)?;
    check_text("artist", &edit.artist)?;
    check_text("album", &edit.album)?;
    let genre = edit.genre.filter(|genre| !genre.trim().is_empty());
    if let Some(genre) = &genre {
        check_text("genre", genre)?;
    }

    let mut song = library_db::load_song_by_hash(file_hash)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "song not found".to_string())?;

    if song.title != edit.title {
        song.title = edit.title;
        song.metadata_locks.title = true;
    }
    if song.artist != edit.artist {
        song.artist = edit.artist;
        song.metadata_locks.artist = true;
    }
    if song.album != edit.album {
        song.album = edit.album;
        song.metadata_locks.album = true;
    }
    if song.genre != genre {
        song.genre = genre;
        song.metadata_locks.genre = true;
    }

    if edit.year.is_some_and(|year| !(1900..=2100).contains(&year)) {
        return Err("year is out of range".into());
    }
    if song.year != edit.year {
        song.year = edit.year;
        song.metadata_locks.year = true;
    }

    apply_language(&mut song, &edit.language)?;

    match edit.cover {
        CoverEdit::Keep => {}
        CoverEdit::Remove => {
            song.album_art_path = None;
            song.metadata_locks.cover = true;
        }
        CoverEdit::Set { jpeg_base64 } => {
            let bytes = decode_cover(&jpeg_base64)?;
            let cover_hash = blake3::hash(&bytes).to_hex()[..32].to_string();
            let cover_path = CacheDir::new().cover_path(&cover_hash);
            if !cover_path.exists() {
                std::fs::write(&cover_path, &bytes).map_err(|e| e.to_string())?;
            }
            song.album_art_path = Some(cover_path);
            song.metadata_locks.cover = true;
        }
    }

    library_db::update_song_fields(file_hash, &song).map_err(|e| e.to_string())?;
    Ok(song)
}
