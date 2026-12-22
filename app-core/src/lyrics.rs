use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use tracing::{info, warn};
use ts_rs::TS;

use crate::analyzer::{
    enqueue_one, is_usdx_song, mark_saved_lyrics, mark_stems_only, prepare_lrc_no_stems,
    update_song_analyzed,
};
use crate::cache::CacheDir;
use crate::library_db;
use crate::lrc::{self, ParsedLrc};
use crate::song::{Song, SongOrigin, TranscriptSource, read_transcript_meta};
use crate::ttml;
use crate::usdx::decode_text;

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct LrclibCandidate {
    #[serde(default, alias = "trackName")]
    pub track_name: String,
    #[serde(default, alias = "artistName")]
    pub artist_name: String,
    #[serde(default, alias = "albumName")]
    pub album_name: String,
    #[serde(default, alias = "duration")]
    pub duration_secs: f64,
    #[serde(skip_deserializing, default)]
    pub lines: Vec<String>,
    /// Raw LRC (line-level synced lyrics) from LRCLIB, when available. Exposed
    /// to the frontend so the editor can offer timed lyrics without alignment.
    /// `alias` (not `rename`) so it deserializes from LRCLIB's `syncedLyrics`
    /// but still serializes as `synced_lyrics` for the frontend type.
    #[serde(default, alias = "syncedLyrics")]
    pub synced_lyrics: Option<String>,
    #[serde(default, rename = "plainLyrics", skip_serializing)]
    #[ts(skip)]
    plain_lyrics: String,
    /// True when LRCLIB has the timing of every word, in its Lyricsfile.
    #[serde(default, alias = "hasWordSync")]
    pub has_word_sync: bool,
    /// Enhanced LRC built from the word-timed Lyricsfile, when there is one.
    #[serde(default, skip_deserializing)]
    pub enhanced_lyrics: Option<String>,
    /// Line-timed LRC built from LRCLIB's Lyricsfile when it has no word timing.
    #[serde(default, skip_deserializing)]
    pub lyricsfile_lyrics: Option<String>,
    /// Language the Lyricsfile declares, when the aligner supports it.
    #[serde(default, skip_deserializing)]
    pub language: Option<String>,
    #[serde(default, skip_serializing)]
    #[ts(skip)]
    lyricsfile: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct LyricsFile {
    pub lines: Vec<String>,
    /// Language of the lyrics when their source says so (LRCLIB's Lyricsfile), so
    /// the analyzer need not detect it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub language: Option<String>,
    /// Per-line time windows from line-timed LRC, parallel to `lines`. When
    /// present, alignment only places each line's words inside its window.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub windows: Option<Vec<LineWindow>>,
}

/// Start and end of a lyric line, in seconds on the original-tempo timeline.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct LineWindow {
    pub start: f64,
    pub end: f64,
    /// Who sings the line when it is not the lead voice, as in `LrcSegment`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub voice: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum SidecarLrcKind {
    Lrc,
    Elrc,
}

impl SidecarLrcKind {
    fn rank(self) -> u8 {
        match self {
            Self::Lrc => 0,
            Self::Elrc => 1,
        }
    }

    fn extension(self) -> &'static str {
        match self {
            Self::Lrc => "lrc",
            Self::Elrc => "elrc",
        }
    }
}

/// An `.lrc` / `.elrc` file found next to a local song's audio. `file_name` is
/// the bare basename so the UI can say which file was picked without ever
/// receiving a directory.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct SidecarLrc {
    pub text: String,
    pub file_name: String,
    pub kind: SidecarLrcKind,
}

const SIDECAR_LRC_MAX_BYTES: u64 = 1024 * 1024;

const LRCLIB_API: &str = "https://lrclib.net/api";
const USER_AGENT: &str = "Sabia/1.0";
/// How many search results get their lyrics fetched, closest to the song first.
const MAX_FETCHED_RESULTS: usize = 8;

/// One result of LRCLIB's v2 search: what it has, not the lyrics themselves.
#[derive(Debug, Deserialize)]
struct SearchHit {
    id: u64,
    #[serde(default, rename = "albumName")]
    album_name: String,
    #[serde(default, rename = "duration")]
    duration_secs: f64,
    #[serde(default, rename = "hasWordSync")]
    has_word_sync: bool,
    #[serde(default, rename = "hasPlainLyrics")]
    has_plain_lyrics: bool,
    #[serde(default, rename = "hasSyncedLyrics")]
    has_synced_lyrics: bool,
    #[serde(default, rename = "hasLyricsfile")]
    has_lyricsfile: bool,
}

impl SearchHit {
    fn has_lyrics(&self) -> bool {
        self.has_plain_lyrics || self.has_synced_lyrics || self.has_lyricsfile
    }
}

/// The lyrics of one LRCLIB entry (`/get/{id}` is where v2 results are read).
fn fetch_lrclib_entry(agent: &ureq::Agent, id: u64) -> Option<LrclibCandidate> {
    let resp = agent
        .get(&format!("{LRCLIB_API}/get/{id}"))
        .header("User-Agent", USER_AGENT)
        .call()
        .map_err(|e| warn!("[lrclib] Fetching entry {id} failed: {e}"))
        .ok()?;
    resp.into_body()
        .read_json()
        .map_err(|e| warn!("[lrclib] Failed to parse entry {id}: {e}"))
        .ok()
}

/// What LRCLIB holds for a song, the most precise timing first.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum LyricsAvailability {
    /// Every word is timed.
    Word,
    /// Every line is timed.
    Line,
    /// Only the text, with no timing.
    Plain,
    /// LRCLIB knows no lyrics for it.
    None,
}

/// Longest wait for LRCLIB when only checking what it has.
const AVAILABILITY_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(5);
/// Entries whose length differs from the song's by more than this are another recording.
const AVAILABILITY_DURATION_SLACK_SECS: f64 = 10.0;

/// Asks LRCLIB which timing it has for a song, without fetching the lyrics.
/// `None` means the answer is unknown: the title or artist is empty, or LRCLIB could not be reached.
pub(crate) fn lyrics_availability(
    title: &str,
    artist: &str,
    duration_secs: Option<f64>,
) -> Option<LyricsAvailability> {
    let (title, artist) = (title.trim(), artist.trim());
    if title.is_empty() || artist.is_empty() {
        return None;
    }
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .timeout_global(Some(AVAILABILITY_TIMEOUT))
        .build()
        .into();
    let url = format!(
        "{LRCLIB_API}/v2/search?track_name={}&artist_name={}",
        urlencoding::encode(title),
        urlencoding::encode(artist),
    );
    let hits: Vec<SearchHit> = agent
        .get(&url)
        .header("User-Agent", USER_AGENT)
        .call()
        .map_err(|e| warn!("[lrclib] Availability check failed: {e}"))
        .ok()?
        .into_body()
        .read_json()
        .map_err(|e| warn!("[lrclib] Failed to parse availability: {e}"))
        .ok()?;

    let best = hits
        .iter()
        .filter(|hit| {
            duration_secs.is_none_or(|duration| {
                hit.duration_secs <= 0.0
                    || (hit.duration_secs - duration).abs() <= AVAILABILITY_DURATION_SLACK_SECS
            })
        })
        .filter_map(|hit| {
            if hit.has_word_sync {
                Some(LyricsAvailability::Word)
            } else if hit.has_synced_lyrics || hit.has_lyricsfile {
                Some(LyricsAvailability::Line)
            } else if hit.has_plain_lyrics {
                Some(LyricsAvailability::Plain)
            } else {
                None
            }
        })
        .min_by_key(|kind| match kind {
            LyricsAvailability::Word => 0,
            LyricsAvailability::Line => 1,
            LyricsAvailability::Plain => 2,
            LyricsAvailability::None => 3,
        });
    Some(best.unwrap_or(LyricsAvailability::None))
}

pub(crate) fn lrclib_candidates(song: &Song) -> Vec<LrclibCandidate> {
    // File names often read "Artist - Title", so a song with no artist in its tags is still searched.
    let (artist, title) = crate::metadata_lookup::identity(song);
    if title.is_empty() || artist.is_empty() {
        return Vec::new();
    }
    search_lrclib(song, &title, &artist)
}

/// LRCLIB's lyrics for a title, the ones closest to the song; an empty artist takes any.
fn search_lrclib(song: &Song, title: &str, artist: &str) -> Vec<LrclibCandidate> {
    let agent = ureq::Agent::new_with_defaults();

    info!(
        "[lrclib] Searching: \"{title}\" by \"{artist}\" ({:.0}s, album=\"{}\")",
        song.duration_secs, song.album
    );

    let url = format!(
        "{LRCLIB_API}/v2/search?track_name={}&artist_name={}",
        urlencoding::encode(title),
        urlencoding::encode(artist),
    );
    let resp = match agent.get(&url).header("User-Agent", USER_AGENT).call() {
        Ok(r) => r,
        Err(e) => {
            warn!("[lrclib] Search request failed: {e}");
            return Vec::new();
        }
    };
    let mut hits: Vec<SearchHit> = match resp.into_body().read_json() {
        Ok(r) => r,
        Err(e) => {
            warn!("[lrclib] Failed to parse search results: {e}");
            return Vec::new();
        }
    };

    // The v2 search only describes each result; the lyrics themselves are fetched
    // below, for the results closest to the song.
    hits.retain(SearchHit::has_lyrics);
    let album_lower = song.album.to_lowercase();
    hits.sort_by_key(|h| {
        // Word-timed results always come first, so they are never cut by the limit.
        let word_sync_penalty: i64 = if h.has_word_sync { 0 } else { 1_000_000 };
        let album_bonus: i64 = if h.album_name.to_lowercase() == album_lower {
            0
        } else {
            5_000
        };
        let duration_penalty = ((h.duration_secs - song.duration_secs).abs() * 10.0) as i64;
        word_sync_penalty + album_bonus + duration_penalty
    });
    hits.truncate(MAX_FETCHED_RESULTS);

    let with_lyrics: Vec<LrclibCandidate> = std::thread::scope(|scope| {
        let fetches: Vec<_> = hits
            .iter()
            .map(|hit| {
                let agent = &agent;
                scope.spawn(move || fetch_lrclib_entry(agent, hit.id))
            })
            .collect();
        fetches
            .into_iter()
            .filter_map(|f| f.join().ok().flatten())
            .filter(|r| {
                !r.plain_lyrics.is_empty()
                    || r.synced_lyrics
                        .as_deref()
                        .is_some_and(|s| !s.trim().is_empty())
                    || r.lyricsfile.is_some()
            })
            .collect()
    });

    info!(
        "[lrclib] Search returned {} results with lyrics",
        with_lyrics.len()
    );

    with_lyrics
        .into_iter()
        .filter_map(|mut r| {
            r.lines = r
                .plain_lyrics
                .lines()
                .map(|l| l.trim().to_string())
                .filter(|l| !l.is_empty())
                .collect();
            // Normalize empty synced payloads to `None` so the frontend can
            // treat "has LRC" as a simple presence check.
            if r.synced_lyrics
                .as_deref()
                .is_some_and(|s| s.trim().is_empty())
            {
                r.synced_lyrics = None;
            }
            if let Some(parsed) = r
                .lyricsfile
                .as_deref()
                .and_then(|yaml| crate::lyricsfile::parse_lyricsfile(yaml).ok())
            {
                r.language = parsed.language.clone();
                if parsed.word_synced {
                    r.enhanced_lyrics = Some(crate::lyricsfile::enhanced_lrc(&parsed.segments));
                } else {
                    r.lyricsfile_lyrics = Some(crate::lyricsfile::line_lrc(&parsed.segments));
                }
            }
            r.lyricsfile = None;
            if r.lines.is_empty()
                && r.synced_lyrics.is_none()
                && r.enhanced_lyrics.is_none()
                && r.lyricsfile_lyrics.is_none()
            {
                None
            } else {
                Some(r)
            }
        })
        .collect()
}

pub fn search_lrclib_for_hash(file_hash: &str) -> Vec<LrclibCandidate> {
    let Some(song) = library_db::load_song_by_hash(file_hash).ok().flatten() else {
        return Vec::new();
    };
    let found = lrclib_candidates(&song);
    let (_, title) = crate::metadata_lookup::identity(&song);
    if !found.is_empty() || title.is_empty() {
        return found;
    }
    // The user picks from these by artist and length, so the same song by other singers is worth showing.
    search_lrclib(&song, &title, "")
}

pub fn load_lyrics_file(file_hash: &str) -> Option<LyricsFile> {
    let cache = CacheDir::new();
    let path = cache.lyrics_path(file_hash);
    if !path.is_file() {
        return None;
    }
    let bytes = std::fs::read(&path).ok()?;
    serde_json::from_slice::<LyricsFile>(&bytes).ok()
}

/// Read-only lookup of a sidecar LRC next to a local song's audio. Nothing is
/// written; the editor decides whether to save the text. Remote origins point
/// `Song.path` at a cache placeholder and USDX songs at their descriptor, so
/// both are skipped. Any failure is treated as "no sidecar".
pub fn load_sidecar_lrc(file_hash: &str) -> Option<SidecarLrc> {
    let song = library_db::load_song_by_hash(file_hash).ok().flatten()?;
    if !matches!(song.origin, SongOrigin::LocalFile) || song.usdx.is_some() {
        return None;
    }
    read_sidecar_lrc(&song.path)
}

/// Reads the sidecar LRC next to the audio file at `audio_path`.
pub(crate) fn read_sidecar_lrc(audio_path: &Path) -> Option<SidecarLrc> {
    let parent = audio_path.parent()?;
    let stem = audio_path.file_stem()?.to_str()?;
    let (path, kind) = find_sidecar(parent, stem)?;

    // A symlinked sidecar must not read outside the song's own directory.
    let canonical_parent = parent.canonicalize().ok()?;
    let canonical_file = path.canonicalize().ok()?;
    if canonical_file.parent()? != canonical_parent.as_path() {
        return None;
    }

    let metadata = std::fs::metadata(&canonical_file).ok()?;
    if !metadata.is_file() || metadata.len() > SIDECAR_LRC_MAX_BYTES {
        return None;
    }

    let bytes = std::fs::read(&canonical_file).ok()?;
    let text = normalize_newlines(&decode_text(&bytes));
    if text.trim().is_empty() {
        return None;
    }

    Some(SidecarLrc {
        text,
        file_name: path.file_name()?.to_str()?.to_string(),
        kind,
    })
}

/// Windows LRC tools commonly write CRLF; the raw text lands in the editor and
/// is sent back on save, so stray returns are normalised here.
fn normalize_newlines(text: &str) -> String {
    text.replace("\r\n", "\n").replace('\r', "\n")
}

fn match_sidecar_name(name: &str, stem: &str) -> Option<(SidecarLrcKind, bool)> {
    let path = Path::new(name);
    let ext = path.extension()?.to_str()?;
    let kind = if ext.eq_ignore_ascii_case("lrc") {
        SidecarLrcKind::Lrc
    } else if ext.eq_ignore_ascii_case("elrc") {
        SidecarLrcKind::Elrc
    } else {
        return None;
    };
    let file_stem = path.file_stem()?.to_str()?;
    if !file_stem.eq_ignore_ascii_case(stem) {
        return None;
    }
    let exact = file_stem == stem && ext == kind.extension();
    Some((kind, exact))
}

/// Case-insensitive sibling lookup so `Song.LRC` still matches on
/// case-sensitive filesystems. Exact-case names win, then `.lrc` over `.elrc`,
/// then name order so `read_dir` ordering never changes the result.
fn find_sidecar(parent: &Path, stem: &str) -> Option<(PathBuf, SidecarLrcKind)> {
    let mut best: Option<((bool, u8, String), PathBuf, SidecarLrcKind)> = None;
    for entry in std::fs::read_dir(parent).ok()?.flatten() {
        let name_os = entry.file_name();
        let Some(name) = name_os.to_str() else {
            continue;
        };
        let Some((kind, exact)) = match_sidecar_name(name, stem) else {
            continue;
        };
        // `metadata` follows symlinks; the caller's canonicalize check keeps
        // the target inside the song's directory.
        let path = entry.path();
        if !std::fs::metadata(&path).is_ok_and(|m| m.is_file()) {
            continue;
        }
        let key = (!exact, kind.rank(), name.to_string());
        if best.as_ref().is_none_or(|(current, _, _)| key < *current) {
            best = Some((key, path, kind));
        }
    }
    best.map(|(_, path, kind)| (path, kind))
}

pub fn save_lyrics_and_realign(file_hash: &str, lines: Vec<String>) -> Result<(), String> {
    if is_usdx_song(file_hash) {
        return Err("Cannot edit lyrics for USDX songs".to_string());
    }

    let normalized: Vec<String> = lines
        .into_iter()
        .map(|l| l.trim().to_string())
        .filter(|l| !l.is_empty())
        .collect();

    if normalized.is_empty() {
        return Err("Lyrics cannot be empty".to_string());
    }

    store_lyrics_and_realign(
        file_hash,
        &LyricsFile {
            lines: normalized,
            language: None,
            windows: None,
        },
    )
}

/// Save line-timed LRC and realign it: each line keeps its LRC timing as a
/// window and alignment only times the words inside it.
pub fn align_lrc_lyrics(file_hash: &str, lrc_text: &str) -> Result<(), String> {
    align_lrc_lyrics_in(file_hash, lrc_text, None)
}

/// Like `align_lrc_lyrics`, for lyrics whose language is already known.
pub(crate) fn align_lrc_lyrics_in(
    file_hash: &str,
    lrc_text: &str,
    language: Option<String>,
) -> Result<(), String> {
    if is_usdx_song(file_hash) {
        return Err("Cannot edit lyrics for USDX songs".to_string());
    }

    let parsed = lrc::parse_lrc(lrc_text)?;
    let (lines, windows) = lines_and_windows(&parsed.segments);

    store_lyrics_and_realign(
        file_hash,
        &LyricsFile {
            lines,
            language,
            windows: Some(windows),
        },
    )
}

fn store_lyrics_and_realign(file_hash: &str, lyrics: &LyricsFile) -> Result<(), String> {
    let cache = CacheDir::new();
    let previous_language = library_db::load_song_by_hash(file_hash)
        .ok()
        .flatten()
        .and_then(|song| song.language);
    write_lyrics_json(&cache, file_hash, lyrics)
        .map_err(|e| format!("Failed to write lyrics file: {e}"))?;

    let _ = std::fs::remove_file(cache.transcript_path(file_hash));
    cache.delete_transcript_variants(file_hash);

    update_song_analyzed(file_hash, false, previous_language, None, None, None);
    mark_saved_lyrics(file_hash);
    enqueue_one(file_hash);
    Ok(())
}

/// Build the transcript JSON (playback shape) from parsed LRC segments.
fn build_lrc_transcript(
    parsed: &ParsedLrc,
    language: Option<&str>,
    key: Option<&str>,
    tempo: f64,
    no_stems: bool,
) -> serde_json::Value {
    serde_json::json!({
        // Leave language null when unknown so it isn't later mistaken for a
        // forced alignment language override (whisperx has no "unknown" model).
        "language": language,
        "source": "lrc",
        "key": key,
        "tempo": tempo,
        "no_stems": no_stems,
        "segments": parsed.segments,
    })
}

fn write_transcript_json(
    cache: &CacheDir,
    file_hash: &str,
    value: &serde_json::Value,
) -> std::io::Result<()> {
    let out = cache.transcript_path(file_hash);
    let json = serde_json::to_vec_pretty(value).map_err(std::io::Error::other)?;
    std::fs::write(&out, json)
}

/// Provide LRC / Enhanced LRC for a not-yet-analyzed song, building the
/// transcript directly and skipping transcription. When `separate_stems` is
/// true, a stems-only analysis pass is queued (guide vocals + karaoke
/// instrumental); otherwise the song plays over its original mix and the guide
/// control is hidden on playback.
pub fn provide_lrc(file_hash: &str, lrc_text: &str, separate_stems: bool) -> Result<(), String> {
    if is_usdx_song(file_hash) {
        return Err("Cannot provide lyrics for USDX songs".to_string());
    }

    let mut parsed = lrc::parse_lrc(lrc_text)?;

    let Some(song) = library_db::load_song_by_hash(file_hash).ok().flatten() else {
        return Err("Song not found".to_string());
    };

    fill_readings(&mut parsed.segments, song.language.as_deref());

    let cache = CacheDir::new();
    cache.delete_transcript_variants(file_hash);
    refresh_line_windows(&cache, file_hash, &parsed.segments);

    let language = song.language.clone();

    if separate_stems {
        let value = build_lrc_transcript(&parsed, language.as_deref(), None, 1.0, false);
        write_transcript_json(&cache, file_hash, &value)
            .map_err(|e| format!("Failed to write transcript: {e}"))?;
        // Stays not-analyzed until stem separation finishes.
        update_song_analyzed(file_hash, false, language, None, None, None);
        mark_stems_only(file_hash);
        enqueue_one(file_hash);
    } else {
        let value = build_lrc_transcript(&parsed, language.as_deref(), None, 1.0, true);
        write_transcript_json(&cache, file_hash, &value)
            .map_err(|e| format!("Failed to write transcript: {e}"))?;
        // Playing over the original mix needs no separation. Prepare everything
        // synchronously (materialize audio, detect the key) and only then mark
        // the song ready — no status-queue pass, and no transient window where
        // playback assets aren't in place yet.
        prepare_lrc_no_stems(file_hash).map_err(|e| e.to_string())?;
    }

    Ok(())
}

/// Apply provided timed LRC to an already-analyzed song, rebuilding the
/// transcript directly (no realignment) while keeping the existing stems.
pub fn apply_timed_lyrics(file_hash: &str, lrc_text: &str) -> Result<(), String> {
    let parsed = lrc::parse_lrc(lrc_text)?;
    store_timed_transcript(file_hash, parsed.segments)
}

const MAX_EDITED_SEGMENTS: usize = 5_000;
const MAX_EDITED_WORDS: usize = 100_000;

fn check_size(segments: &[lrc::LrcSegment]) -> Result<(), String> {
    let words: usize = segments.iter().map(|segment| segment.words.len()).sum();
    if segments.len() > MAX_EDITED_SEGMENTS || words > MAX_EDITED_WORDS {
        return Err("Transcript is too large".to_string());
    }
    Ok(())
}

/// Replace an analyzed song's transcript with hand-edited segments, keeping the
/// stems. Timings are seconds on the song's own timeline; they are validated
/// but never rounded or reordered here.
pub fn apply_transcript_segments(
    file_hash: &str,
    segments: Vec<lrc::LrcSegment>,
) -> Result<(), String> {
    check_size(&segments)?;
    let valid_span =
        |start: f64, end: f64| start.is_finite() && end.is_finite() && 0.0 <= start && start <= end;
    for segment in &segments {
        if segment
            .voice
            .as_deref()
            .is_some_and(|voice| !matches!(voice, "duet" | "both" | "backing"))
        {
            return Err("Transcript has an unknown voice".to_string());
        }
        if !valid_span(segment.start, segment.end)
            || segment
                .words
                .iter()
                .any(|word| !valid_span(word.start, word.end))
        {
            return Err("Transcript has an invalid time".to_string());
        }
    }
    store_timed_transcript(file_hash, segments)
}

/// Longest wait for the analyzer to romanize a song's lyrics.
const READINGS_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(60);

/// Adds the romanized reading (romaji, pinyin, Jyutping, romanized Hangul) to every word that has
/// none. A song whose lyrics did not go through the aligner would otherwise never get one.
/// The lyrics are kept as they are when the analyzer is missing or fails.
fn fill_readings(segments: &mut [lrc::LrcSegment], language: Option<&str>) {
    match readings_of(segments, language) {
        Ok(readings) => {
            for (segment, line) in segments.iter_mut().zip(readings) {
                for (word, reading) in segment.words.iter_mut().zip(line) {
                    if word.reading.is_none() {
                        word.reading = reading;
                    }
                }
            }
        }
        Err(error) => warn!("Could not romanize the lyrics: {error}"),
    }
}

/// The romanized reading of every word of a song's lyrics, made anew; nothing is saved.
pub fn romanize_lyrics(
    file_hash: &str,
    segments: &[lrc::LrcSegment],
) -> Result<Vec<Vec<Option<String>>>, String> {
    check_size(segments)?;
    let song = library_db::load_song_by_hash(file_hash)
        .map_err(|e| e.to_string())?
        .ok_or("Song not found")?;
    readings_of(segments, song.language.as_deref())
}

fn readings_of(
    segments: &[lrc::LrcSegment],
    language: Option<&str>,
) -> Result<Vec<Vec<Option<String>>>, String> {
    let lines: Vec<serde_json::Value> = segments
        .iter()
        .map(|segment| {
            serde_json::json!({
                "text": segment.text,
                "words": segment.words.iter().map(|word| word.word.as_str()).collect::<Vec<_>>(),
            })
        })
        .collect();
    let script = crate::vendor::analyzer_dir().join("readings.py");
    let python = crate::vendor::python_path();
    if lines.is_empty() {
        return Ok(Vec::new());
    }
    if !python.is_file() || !script.is_file() {
        return Err("the AI components are not installed".to_string());
    }
    let mut readings = run_readings(&python, &script, language, &lines)?;
    for reading in readings.iter_mut().flatten() {
        reading.take_if(|reading| reading.trim().is_empty());
    }
    Ok(readings)
}

fn run_readings(
    python: &Path,
    script: &Path,
    language: Option<&str>,
    lines: &[serde_json::Value],
) -> Result<Vec<Vec<Option<String>>>, String> {
    use std::io::{Read, Write};
    use std::process::Stdio;

    #[derive(Deserialize)]
    struct Answer {
        readings: Vec<Vec<Option<String>>>,
    }

    let request = serde_json::json!({ "language": language, "lines": lines });
    let mut child = crate::vendor::silent_command(python)
        .arg(script)
        .env("PYTHONIOENCODING", "utf-8")
        .env("PYTHONWARNINGS", "ignore")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|error| error.to_string())?;
    let mut stdin = child.stdin.take().ok_or("no stdin")?;
    let mut stdout = child.stdout.take().ok_or("no stdout")?;
    let body = request.to_string();
    let writer = std::thread::spawn(move || stdin.write_all(body.as_bytes()));
    let reader = std::thread::spawn(move || {
        let mut text = String::new();
        stdout.read_to_string(&mut text).map(|_| text)
    });

    let started = std::time::Instant::now();
    loop {
        match child.try_wait().map_err(|error| error.to_string())? {
            Some(status) if status.success() => break,
            Some(status) => return Err(format!("the analyzer exited with {status}")),
            None if started.elapsed() > READINGS_TIMEOUT => {
                let _ = child.kill();
                let _ = child.wait();
                return Err("the analyzer took too long".to_string());
            }
            None => std::thread::sleep(std::time::Duration::from_millis(50)),
        }
    }
    writer
        .join()
        .map_err(|_| "writer failed".to_string())?
        .map_err(|error| error.to_string())?;
    let text = reader
        .join()
        .map_err(|_| "reader failed".to_string())?
        .map_err(|error| error.to_string())?;
    serde_json::from_str::<Answer>(&text)
        .map(|answer| answer.readings)
        .map_err(|error| error.to_string())
}

fn store_timed_transcript(
    file_hash: &str,
    mut segments: Vec<lrc::LrcSegment>,
) -> Result<(), String> {
    if is_usdx_song(file_hash) {
        return Err("Cannot edit lyrics for USDX songs".to_string());
    }

    let Some(song) = library_db::load_song_by_hash(file_hash).ok().flatten() else {
        return Err("Song not found".to_string());
    };

    fill_readings(&mut segments, song.language.as_deref());

    let cache = CacheDir::new();
    let meta = read_transcript_meta(&cache, file_hash);
    // Base (unshifted) key so timings line up with the canonical stems.
    let key = song.key.clone().or(meta.key);
    let no_stems = song.no_stems;

    // Timing changed: drop any tempo-shifted transcript variants and reset the
    // song back to its base key/tempo. The line times become the anchors a
    // later realignment works inside.
    cache.delete_transcript_variants(file_hash);
    refresh_line_windows(&cache, file_hash, &segments);

    let value = build_lrc_transcript(
        &ParsedLrc { segments },
        song.language.as_deref(),
        key.as_deref(),
        1.0,
        no_stems,
    );
    write_transcript_json(&cache, file_hash, &value)
        .map_err(|e| format!("Failed to write transcript: {e}"))?;

    let mut updated = song;
    updated.is_analyzed = true;
    updated.transcript_source = Some(TranscriptSource::Lrc);
    updated.key = key;
    updated.override_key = None;
    updated.tempo = 1.0;
    updated.key_offset = 0;
    updated.no_stems = no_stems;
    library_db::update_song_fields(file_hash, &updated).map_err(|e| e.to_string())?;

    Ok(())
}

/// Replaces the lyrics sidecar with the given lines and their times (or removes it when there are no lines).
fn refresh_line_windows(cache: &CacheDir, file_hash: &str, segments: &[lrc::LrcSegment]) {
    let (lines, windows) = lines_and_windows(segments);
    if lines.is_empty() {
        let _ = std::fs::remove_file(cache.lyrics_path(file_hash));
    } else if let Err(error) = write_lyrics_with_windows(cache, file_hash, lines, windows, None) {
        warn!("Failed to keep line times for {file_hash}: {error}");
    }
}

/// A transcript made from timed lyrics is the source of its lyrics file, so the file is written again
/// from it before a realignment: files from before `LineWindow::voice` do not say who sings each line.
pub(crate) fn refresh_windows_from_transcript(cache: &CacheDir, file_hash: &str) {
    #[derive(Deserialize)]
    struct Timed {
        source: String,
        segments: Vec<lrc::LrcSegment>,
    }
    let timed = std::fs::read(cache.transcript_path(file_hash))
        .ok()
        .and_then(|bytes| serde_json::from_slice::<Timed>(&bytes).ok())
        .filter(|timed| timed.source == "lrc" && !timed.segments.is_empty());
    if let Some(timed) = timed {
        refresh_line_windows(cache, file_hash, &timed.segments);
    }
}

pub(crate) fn write_lyrics_file(
    cache: &CacheDir,
    file_hash: &str,
    lines: &[String],
) -> std::io::Result<PathBuf> {
    write_lyrics_json(
        cache,
        file_hash,
        &LyricsFile {
            lines: lines.to_vec(),
            language: None,
            windows: None,
        },
    )
}

/// Keeps the lines and their start/end times, so a later realignment places each
/// line's words inside its own window instead of searching the whole song.
pub(crate) fn write_lyrics_with_windows(
    cache: &CacheDir,
    file_hash: &str,
    lines: Vec<String>,
    windows: Vec<LineWindow>,
    language: Option<String>,
) -> std::io::Result<PathBuf> {
    write_lyrics_json(
        cache,
        file_hash,
        &LyricsFile {
            lines,
            language,
            windows: Some(windows),
        },
    )
}

/// Lyric lines (blank ones dropped) with the time window of each, from timed segments.
fn lines_and_windows(segments: &[lrc::LrcSegment]) -> (Vec<String>, Vec<LineWindow>) {
    segments
        .iter()
        .filter(|segment| !segment.text.trim().is_empty())
        .map(|segment| {
            (
                segment.text.trim().to_string(),
                LineWindow {
                    start: segment.start,
                    end: segment.end,
                    voice: segment.voice.clone(),
                },
            )
        })
        .unzip()
}

fn write_lyrics_json(
    cache: &CacheDir,
    file_hash: &str,
    lyrics: &LyricsFile,
) -> std::io::Result<PathBuf> {
    let out = cache.lyrics_path(file_hash);
    let json = serde_json::to_vec_pretty(lyrics).map_err(std::io::Error::other)?;
    std::fs::write(&out, json)?;
    Ok(out)
}

/// Longest gap between the song's length and a timed lyric's length for them to be the same recording.
const MAX_DURATION_DIFF_SECS: f64 = 3.0;

/// What LRCLIB gave for a song, best first: Lyricsfile with every word timed,
/// Lyricsfile with line times, an LRC with line times, then plain text.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub(crate) enum SourceKind {
    LyricsfileWords,
    LyricsfileLines,
    Lrc,
    Plain,
}

impl SourceKind {
    pub(crate) fn label(self) -> &'static str {
        match self {
            Self::LyricsfileWords => "lyricsfile-words",
            Self::LyricsfileLines => "lyricsfile-lines",
            Self::Lrc => "lrc",
            Self::Plain => "plain",
        }
    }
}

pub(crate) struct LyricsSource {
    pub kind: SourceKind,
    pub candidate: LrclibCandidate,
    /// How far its length is from the song's; `None` when the song's length is not known.
    pub diff: Option<f64>,
}

impl LyricsSource {
    /// The timed lyrics as LRC text; `None` for plain text.
    pub(crate) fn timed_text(&self) -> Option<&str> {
        match self.kind {
            SourceKind::LyricsfileWords => self.candidate.enhanced_lyrics.as_deref(),
            SourceKind::LyricsfileLines => self.candidate.lyricsfile_lyrics.as_deref(),
            SourceKind::Lrc => self.candidate.synced_lyrics.as_deref(),
            SourceKind::Plain => None,
        }
    }
}

/// The gap between the song's length and a result's; `None` when the song's length is not known.
fn length_gap(song: &Song, candidate: &LrclibCandidate) -> Option<f64> {
    (song.duration_secs > 0.0).then(|| (candidate.duration_secs - song.duration_secs).abs())
}

fn timed_text_of(candidate: &LrclibCandidate) -> Option<(SourceKind, &str)> {
    if let Some(text) = candidate.enhanced_lyrics.as_deref() {
        Some((SourceKind::LyricsfileWords, text))
    } else if let Some(text) = candidate.lyricsfile_lyrics.as_deref() {
        Some((SourceKind::LyricsfileLines, text))
    } else {
        candidate
            .synced_lyrics
            .as_deref()
            .map(|text| (SourceKind::Lrc, text))
    }
}

/// Picks the lyrics to use from LRCLIB's answer. Timed lyrics must be about the
/// song's length and parse; the best kind wins, then the closest length. Plain
/// text is the last resort, taken from the first result that has it.
pub(crate) fn pick_source(song: &Song, candidates: Vec<LrclibCandidate>) -> Option<LyricsSource> {
    let timed = candidates
        .iter()
        .filter_map(|candidate| {
            let (kind, text) = timed_text_of(candidate)?;
            let diff = length_gap(song, candidate);
            if diff.is_some_and(|gap| gap > MAX_DURATION_DIFF_SECS) {
                return None;
            }
            lrc::parse_lrc(text).ok()?;
            Some((kind, diff, candidate))
        })
        // Without a known length every result ties on it, and LRCLIB's own order decides.
        .min_by_key(|(kind, diff, _)| (*kind, (diff.unwrap_or(0.0) * 10.0) as i64));
    if let Some((kind, diff, candidate)) = timed {
        return Some(LyricsSource {
            kind,
            candidate: candidate.clone(),
            diff,
        });
    }
    candidates
        .into_iter()
        .find(|candidate| !candidate.lines.is_empty())
        .map(|candidate| LyricsSource {
            kind: SourceKind::Plain,
            diff: length_gap(song, &candidate),
            candidate,
        })
}

/// What LRCLIB gave for a song.
pub(crate) struct FetchedLyrics {
    /// The lyrics for the analyzer to align, with the time of every line when it has them.
    pub path: PathBuf,
    /// LRCLIB timed every word, and the transcript is already written from it: nothing is left to generate.
    pub word_timed: bool,
}

/// A `.ttml` with the same name as the song's audio, as LRC. Local songs only, like an `.lrc` next to the audio.
fn load_sidecar_ttml(song: &Song) -> Option<ttml::TtmlLyrics> {
    if !matches!(song.origin, SongOrigin::LocalFile) || song.usdx.is_some() {
        return None;
    }
    let parent = song.path.parent()?;
    let stem = song.path.file_stem()?.to_str()?;
    let has = |name: Option<&std::ffi::OsStr>, wanted: &dyn Fn(&str) -> bool| {
        name.and_then(|name| name.to_str()).is_some_and(wanted)
    };
    let path = std::fs::read_dir(parent)
        .ok()?
        .flatten()
        .map(|entry| entry.path())
        .filter(|path| {
            has(path.extension(), &|ext| ext.eq_ignore_ascii_case("ttml"))
                && has(path.file_stem(), &|name| name.eq_ignore_ascii_case(stem))
        })
        .min()?;
    // A symlink must not read outside the song's own directory.
    let canonical = path.canonicalize().ok()?;
    if canonical.parent()? != parent.canonicalize().ok()?.as_path() {
        return None;
    }
    let metadata = std::fs::metadata(&canonical).ok()?;
    if !metadata.is_file() || metadata.len() > SIDECAR_LRC_MAX_BYTES {
        return None;
    }
    ttml::ttml_to_lrc(&decode_text(&std::fs::read(&canonical).ok()?))
}

/// Timed lyrics for the analyzer: when every word is timed the transcript is written at once and nothing is
/// left to generate, otherwise the words are aligned inside the window of each line.
fn store_timed_lyrics(
    song: &Song,
    cache: &CacheDir,
    mut parsed: ParsedLrc,
    word_timed: bool,
) -> Option<FetchedLyrics> {
    let language = song.language.clone();
    let (lines, windows) = lines_and_windows(&parsed.segments);
    let mut transcript_written = false;
    if word_timed {
        fill_readings(&mut parsed.segments, language.as_deref());
        let value = build_lrc_transcript(&parsed, language.as_deref(), None, 1.0, false);
        match write_transcript_json(cache, &song.file_hash, &value) {
            Ok(()) => transcript_written = true,
            Err(e) => warn!("[lyrics] Failed to write the word-timed transcript: {e}"),
        }
    }
    match write_lyrics_with_windows(cache, &song.file_hash, lines, windows, language) {
        Ok(path) => Some(FetchedLyrics {
            path,
            word_timed: transcript_written,
        }),
        Err(e) => {
            warn!("[lyrics] Failed to write the lyrics: {e}");
            None
        }
    }
}

/// Lyrics for the analyzer to align, from the lyrics file next to the song, then LRCLIB. Timed lyrics are kept with
/// the time of every line, so each line's words are placed inside it. When LRCLIB
/// times every word, the transcript is written from it right away.
/// With `use_saved` the lyrics saved for the song are the ones asked for, and win over both.
pub(crate) fn fetch_lrclib_lyrics(
    song: &Song,
    cache: &CacheDir,
    use_saved: bool,
) -> Option<FetchedLyrics> {
    let existing = cache.lyrics_path(&song.file_hash);
    if use_saved && existing.is_file() {
        return Some(FetchedLyrics {
            path: existing,
            word_timed: false,
        });
    }

    // Lyrics already next to the audio beat everything else, a cached earlier fetch included:
    // a `.ttml` with the song's name first (it can time every word), then an `.lrc`.
    let sidecar = load_sidecar_ttml(song)
        .and_then(|ttml| Some((lrc::parse_lrc(&ttml.lrc).ok()?, ttml.word_timed)))
        .or_else(|| {
            let sidecar = load_sidecar_lrc(&song.file_hash)?;
            Some((lrc::parse_lrc(&sidecar.text).ok()?, false))
        })
        .filter(|(parsed, _)| !parsed.segments.is_empty());
    if let Some((parsed, word_timed)) = sidecar
        && let Some(fetched) = store_timed_lyrics(song, cache, parsed, word_timed)
    {
        info!("[lyrics] Using the lyrics file next to the song");
        return Some(fetched);
    }

    if existing.is_file() {
        info!(
            "[lrclib] Using existing lyrics file at {}",
            existing.display()
        );
        return Some(FetchedLyrics {
            path: existing,
            word_timed: false,
        });
    }

    let source = pick_source(song, lrclib_candidates(song))?;
    info!(
        "[lrclib] Picked \"{}\" from \"{}\" as {} (duration {:.0}s, delta {:?}s)",
        source.candidate.track_name,
        source.candidate.album_name,
        source.kind.label(),
        source.candidate.duration_secs,
        source.diff
    );

    let mut word_timed = false;
    let written = match source
        .timed_text()
        .and_then(|text| lrc::parse_lrc(text).ok())
    {
        Some(mut parsed) => {
            let (lines, windows) = lines_and_windows(&parsed.segments);
            if source.kind == SourceKind::LyricsfileWords {
                let language = source
                    .candidate
                    .language
                    .clone()
                    .or_else(|| song.language.clone());
                fill_readings(&mut parsed.segments, language.as_deref());
                let value = build_lrc_transcript(&parsed, language.as_deref(), None, 1.0, false);
                match write_transcript_json(cache, &song.file_hash, &value) {
                    Ok(_) => {
                        info!("[lrclib] Every word is timed: nothing to generate");
                        word_timed = true;
                    }
                    Err(e) => warn!("[lrclib] Failed to write the word-timed transcript: {e}"),
                }
            } else {
                info!("[lrclib] Only the lines are timed: the words are aligned inside them");
            }
            write_lyrics_with_windows(
                cache,
                &song.file_hash,
                lines,
                windows,
                source.candidate.language.clone(),
            )
        }
        None => {
            info!("[lrclib] No timing: the lyrics are aligned over the whole song");
            write_lyrics_file(cache, &song.file_hash, &source.candidate.lines)
        }
    };
    match written {
        Ok(out) => {
            info!("[lrclib] Lyrics saved to {}", out.display());
            Some(FetchedLyrics {
                path: out,
                word_timed,
            })
        }
        Err(e) => {
            warn!("[lrclib] Failed to write lyrics: {e}");
            None
        }
    }
}
