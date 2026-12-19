//! Looks a song up in the iTunes Search catalogue to suggest its album, genre,
//! release year and cover. A lookup only suggests: nothing is written until the
//! user applies and saves it. Refreshing metadata also fills what a song lacks
//! from a confident match (`sync_with_catalogue`).

use base64::{Engine as _, engine::general_purpose::STANDARD};
use serde::{Deserialize, Serialize};
use tracing::warn;

use crate::cache::CacheDir;
use crate::library_db;
use crate::lyrics::{LyricsAvailability, lyrics_availability};
use crate::song::Song;

const SEARCH_URL: &str = "https://itunes.apple.com/search";
const MAX_RESULTS: usize = 15;
const MAX_CANDIDATES: usize = 8;
const MAX_COVER_BYTES: u64 = 1024 * 1024;
const COVER_HOST_SUFFIX: &str = ".mzstatic.com";
/// A candidate this close to the song's length, with the same title and artist, is the same recording.
const CONFIDENT_DURATION_DIFF_SECS: f64 = 3.0;
/// Words that mark another version of a song; a candidate with one the song lacks ranks lower.
const VERSION_WORDS: [&str; 7] = [
    "live",
    "remix",
    "karaoke",
    "instrumental",
    "cover",
    "tribute",
    "acoustic",
];

#[derive(Debug, Deserialize)]
struct ItunesResponse {
    #[serde(default)]
    results: Vec<ItunesTrack>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ItunesTrack {
    track_name: Option<String>,
    artist_name: Option<String>,
    collection_name: Option<String>,
    primary_genre_name: Option<String>,
    release_date: Option<String>,
    track_time_millis: Option<u64>,
    artwork_url100: Option<String>,
    preview_url: Option<String>,
}

/// One possible match for a song.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MetadataCandidate {
    pub title: String,
    pub artist: String,
    pub album: String,
    pub genre: Option<String>,
    pub year: Option<u16>,
    pub duration_diff_secs: Option<f64>,
    pub cover_url: Option<String>,
    /// Same title and artist and about the same length: safe to apply without a second look.
    pub confident: bool,
}

fn normalized(text: &str) -> String {
    text.chars()
        .filter(|c| c.is_alphanumeric())
        .flat_map(char::to_lowercase)
        .collect()
}

/// Artist and title to search for. File names often read "Artist - Title", so
/// when the library has no artist the two are taken from the title.
pub(crate) fn identity(song: &Song) -> (String, String) {
    let known = !song.artist.trim().is_empty() && song.artist != "Unknown Artist";
    if known {
        let prefix = format!("{} - ", song.artist);
        let title = song.title.strip_prefix(&prefix).unwrap_or(&song.title);
        return (song.artist.clone(), title.trim().to_string());
    }
    match song.title.split_once(" - ") {
        Some((artist, title)) => (artist.trim().to_string(), title.trim().to_string()),
        None => (String::new(), song.title.trim().to_string()),
    }
}

fn has_word(text: &str, word: &str) -> bool {
    text.to_lowercase()
        .split(|c: char| !c.is_alphanumeric())
        .any(|part| part == word)
}

/// Larger artwork than the 100 px thumbnail the catalogue lists.
fn larger_cover(url: &str) -> String {
    url.replace("100x100bb", "600x600bb")
}

fn candidate_from(
    song: &Song,
    identity: &(String, String),
    track: ItunesTrack,
) -> Option<(i64, MetadataCandidate)> {
    let (wanted_artist, wanted) = identity;
    let title = track.track_name?;
    let artist = track.artist_name?;
    let album = track.collection_name.unwrap_or_default();

    let title_match = normalized(&title) == normalized(wanted);
    let artist_match =
        !wanted_artist.is_empty() && normalized(&artist) == normalized(wanted_artist);
    let diff = track
        .track_time_millis
        .filter(|_| song.duration_secs > 0.0)
        .map(|millis| (millis as f64 / 1000.0 - song.duration_secs).abs());

    let mut penalty = diff.map_or(0, |d| (d * 10.0) as i64);
    // Without a known artist nothing can be penalized for it, but nothing is confident either.
    if !artist_match && !wanted_artist.is_empty() {
        penalty += 5_000;
    }
    if !title_match {
        penalty += 2_000;
    }
    let ours = format!("{} {}", song.title, song.album);
    let theirs = format!("{title} {album}");
    penalty += VERSION_WORDS
        .iter()
        .filter(|word| has_word(&theirs, word) && !has_word(&ours, word))
        .count() as i64
        * 3_000;

    let confident = title_match
        && artist_match
        && diff.is_some_and(|d| d <= CONFIDENT_DURATION_DIFF_SECS)
        && penalty < 3_000;
    let year = track
        .release_date
        .as_deref()
        .and_then(|date| date.get(..4))
        .and_then(|year| year.parse().ok());

    Some((
        penalty,
        MetadataCandidate {
            title,
            artist,
            album,
            genre: track.primary_genre_name.filter(|g| !g.trim().is_empty()),
            year,
            duration_diff_secs: diff,
            cover_url: track.artwork_url100.as_deref().map(larger_cover),
            confident,
        },
    ))
}

/// Likely matches for the song, best first. Empty when the catalogue has nothing or cannot be reached.
pub fn lookup_metadata(file_hash: &str) -> Result<Vec<MetadataCandidate>, String> {
    let song = library_db::load_song_by_hash(file_hash)
        .ok()
        .flatten()
        .ok_or("Song not found")?;
    search(&song)
}

fn search(song: &Song) -> Result<Vec<MetadataCandidate>, String> {
    let who = identity(song);
    if who.1.is_empty() {
        return Ok(Vec::new());
    }

    let term = format!("{} {}", who.0, who.1).trim().to_string();
    let url = format!(
        "{SEARCH_URL}?term={}&entity=song&media=music&limit={MAX_RESULTS}",
        urlencoding::encode(&term)
    );
    let agent = ureq::Agent::new_with_defaults();
    let response = match agent.get(&url).header("User-Agent", "Sabia/1.0").call() {
        Ok(response) => response,
        Err(_) => {
            // The error text can carry the searched title, which stays out of logs.
            warn!("[metadata] Catalogue request failed");
            return Err("The music catalogue could not be reached".to_string());
        }
    };
    let parsed: ItunesResponse = response
        .into_body()
        .read_json()
        .map_err(|_| "Unexpected catalogue answer".to_string())?;

    let mut ranked: Vec<_> = parsed
        .results
        .into_iter()
        .filter_map(|track| candidate_from(song, &who, track))
        .collect();
    ranked.sort_by_key(|(penalty, _)| *penalty);
    Ok(ranked
        .into_iter()
        .take(MAX_CANDIDATES)
        .map(|(_, candidate)| candidate)
        .collect())
}

/// A cover from a lookup result as base64 JPEG, ready for the metadata edit. Only the catalogue's own image host is fetched.
pub fn fetch_cover_jpeg(url: &str) -> Result<String, String> {
    Ok(STANDARD.encode(download_cover(url)?))
}

fn download_cover(url: &str) -> Result<Vec<u8>, String> {
    let parsed = url
        .strip_prefix("https://")
        .ok_or("Cover address must use https")?;
    let host = parsed.split('/').next().unwrap_or_default();
    if !host.ends_with(COVER_HOST_SUFFIX) || host.contains('@') || host.contains(':') {
        return Err("Cover address is not from the catalogue".to_string());
    }

    let agent = ureq::Agent::new_with_defaults();
    let response = agent
        .get(url)
        .header("User-Agent", "Sabia/1.0")
        .call()
        .map_err(|_| "Could not download the cover".to_string())?;
    let bytes = response
        .into_body()
        .with_config()
        .limit(MAX_COVER_BYTES)
        .read_to_vec()
        .map_err(|_| "Could not read the cover".to_string())?;
    if !bytes.starts_with(&[0xff, 0xd8, 0xff]) {
        return Err("The cover is not a JPEG".to_string());
    }
    Ok(bytes)
}

fn artist_unknown(song: &Song) -> bool {
    song.artist.trim().is_empty() || song.artist == "Unknown Artist"
}

fn album_unknown(song: &Song) -> bool {
    song.album.trim().is_empty() || song.album == "Unknown Album"
}

/// A refresh from the file can only empty a field; one the library already had
/// from an earlier sync comes back, so a refresh without a connection loses nothing.
fn restore_previous(song: &mut Song, before: &Song) {
    let locks = song.metadata_locks;
    if artist_unknown(song) && !artist_unknown(before) && !locks.artist {
        song.artist = before.artist.clone();
        if !locks.title {
            song.title = before.title.clone();
        }
    }
    if album_unknown(song) && !album_unknown(before) && !locks.album {
        song.album = before.album.clone();
    }
    if song.genre.is_none() && !locks.genre {
        song.genre = before.genre.clone();
    }
    if song.album_art_path.is_none() && !locks.cover {
        song.album_art_path = before.album_art_path.clone().filter(|path| path.exists());
    }
}

/// Fills what the song still lacks (artist, album, genre, cover) from its
/// catalogue match, when that match is confident. Nothing set is replaced and
/// fields edited by hand stay as they are. The title changes only together with
/// an unknown artist, when it was just the file's "Artist - Title" name.
pub(crate) fn sync_with_catalogue(song: &mut Song, before: &Song) {
    restore_previous(song, before);
    let locks = song.metadata_locks;
    let wants_artist = artist_unknown(song) && !locks.artist;
    let wants_album = album_unknown(song) && !locks.album;
    let wants_genre = song.genre.is_none() && !locks.genre;
    let wants_cover = song.album_art_path.is_none() && !locks.cover;
    let wants_year = song.year.is_none() && !locks.year;
    if !(wants_artist || wants_album || wants_genre || wants_cover || wants_year) {
        return;
    }

    let Ok(candidates) = search(song) else {
        return;
    };
    let Some(found) = candidates.into_iter().next().filter(|c| c.confident) else {
        return;
    };

    if wants_artist {
        song.artist = found.artist;
        if !locks.title {
            song.title = found.title;
        }
    }
    if wants_album && !found.album.is_empty() {
        song.album = found.album;
    }
    if wants_genre {
        song.genre = found.genre;
    }
    if wants_year {
        song.year = found.year;
    }
    if wants_cover
        && let Some(bytes) = found
            .cover_url
            .as_deref()
            .and_then(|url| download_cover(url).ok())
    {
        let cover_hash = blake3::hash(&bytes).to_hex()[..32].to_string();
        let path = CacheDir::new().cover_path(&cover_hash);
        if path.exists() || std::fs::write(&path, &bytes).is_ok() {
            song.album_art_path = Some(path);
        }
    }
}

/// Fills only the release year of a song whose identity the library must not
/// touch (Studio bundles), from a confident catalogue match. Returns whether it changed.
pub(crate) fn sync_year_with_catalogue(song: &mut Song) -> bool {
    if song.year.is_some() || song.metadata_locks.year {
        return false;
    }
    let year = search(song)
        .ok()
        .and_then(|found| found.into_iter().next())
        .filter(|found| found.confident)
        .and_then(|found| found.year);
    song.year = year;
    year.is_some()
}

const MAX_TERM_CHARS: usize = 100;
const CATALOGUE_RESULTS: usize = 15;

/// A song found in the catalogue by what someone typed, for requesting it.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CatalogueResult {
    pub title: String,
    pub artist: String,
    pub album: String,
    pub genre: Option<String>,
    pub year: Option<u16>,
    pub duration_secs: Option<f64>,
    pub cover_url: Option<String>,
    /// A 30 second sample of the song, from the catalogue's own audio hosts.
    pub preview_url: Option<String>,
    /// The timing LRCLIB has for the lyrics; absent when it could not be checked.
    pub lyrics: Option<LyricsAvailability>,
}

/// A sample address is only believed when it is https and from the catalogue's audio hosts.
fn catalogue_preview(url: String) -> Option<String> {
    let host = url
        .strip_prefix("https://")?
        .split(['/', '?', '#'])
        .next()?;
    let known = host == "itunes.apple.com"
        || host.ends_with(".itunes.apple.com")
        || host.ends_with(COVER_HOST_SUFFIX);
    (known && !host.contains(['@', ':'])).then_some(url)
}

/// Songs the catalogue lists for a free-text search.
pub fn search_catalogue(term: &str) -> Result<Vec<CatalogueResult>, String> {
    let term = term.trim();
    if term.chars().count() < 2 || term.chars().count() > MAX_TERM_CHARS {
        return Err("The search needs between 2 and 100 characters".to_string());
    }
    let url = format!(
        "{SEARCH_URL}?term={}&entity=song&media=music&limit={CATALOGUE_RESULTS}",
        urlencoding::encode(term)
    );
    let response = ureq::Agent::new_with_defaults()
        .get(&url)
        .header("User-Agent", "Sabia/1.0")
        .call()
        .map_err(|_| "The music catalogue could not be reached".to_string())?;
    let parsed: ItunesResponse = response
        .into_body()
        .read_json()
        .map_err(|_| "Unexpected catalogue answer".to_string())?;

    let mut songs: Vec<CatalogueResult> = parsed
        .results
        .into_iter()
        .filter_map(|track| {
            Some(CatalogueResult {
                title: track.track_name?,
                artist: track.artist_name?,
                album: track.collection_name.unwrap_or_default(),
                genre: track
                    .primary_genre_name
                    .filter(|genre| !genre.trim().is_empty()),
                year: track
                    .release_date
                    .as_deref()
                    .and_then(|date| date.get(..4))
                    .and_then(|year| year.parse().ok()),
                duration_secs: track.track_time_millis.map(|millis| millis as f64 / 1000.0),
                cover_url: track.artwork_url100.as_deref().map(larger_cover),
                preview_url: track.preview_url.and_then(catalogue_preview),
                lyrics: None,
            })
        })
        .collect();

    std::thread::scope(|scope| {
        for song in &mut songs {
            scope.spawn(move || {
                song.lyrics = lyrics_availability(&song.title, &song.artist, song.duration_secs);
            });
        }
    });
    Ok(songs)
}
