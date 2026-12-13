//! Reads Lyricsfile, the open YAML lyrics format LRCLIB serves next to its
//! plain and line-synced lyrics. Only reading is supported: the lines and, when
//! the file has them, the start of every word.

use yaml_rust2::{Yaml, YamlLoader};

use crate::lrc::{LrcSegment, LrcWord};

const MAX_BYTES: usize = 2 * 1024 * 1024;
const MAX_LINES: usize = 5_000;
const MAX_WORDS: usize = 100_000;
const LAST_LINE_SECS: f64 = 4.0;

/// A Lyricsfile's lines, and whether they carry the timing of each word.
pub(crate) struct ParsedLyricsfile {
    pub segments: Vec<LrcSegment>,
    pub word_synced: bool,
    /// The file's language, only when the aligner has a model for it.
    pub language: Option<String>,
}

/// Languages the word aligner has a model for.
const ALIGNER_LANGUAGES: [&str; 41] = [
    "ar", "ca", "cs", "da", "de", "el", "en", "es", "eu", "fa", "fi", "fr", "gl", "he", "hi", "hr",
    "hu", "id", "it", "ja", "ka", "ko", "lv", "ml", "nl", "nn", "no", "pl", "pt", "ro", "ru", "sk",
    "sl", "sv", "te", "tl", "tr", "uk", "ur", "vi", "zh",
];

/// A language tag such as `pt-BR` or `EN` as its two-letter code, if the aligner supports it.
fn aligner_language(tag: &str) -> Option<String> {
    let primary = tag.split(['-', '_']).next()?.trim().to_ascii_lowercase();
    ALIGNER_LANGUAGES
        .contains(&primary.as_str())
        .then_some(primary)
}

struct RawLine {
    text: String,
    start: f64,
    end: Option<f64>,
    words: Vec<(String, f64)>,
}

fn seconds(value: &Yaml) -> Option<f64> {
    value
        .as_i64()
        .filter(|millis| *millis >= 0)
        .map(|millis| millis as f64 / 1000.0)
}

fn raw_line(node: &Yaml) -> Option<RawLine> {
    let start = seconds(&node["start_ms"])?;
    let words = node["words"]
        .as_vec()
        .map(|words| {
            words
                .iter()
                .filter_map(|word| {
                    let text = word["text"].as_str()?.trim().to_string();
                    (!text.is_empty()).then_some(())?;
                    Some((text, seconds(&word["start_ms"])?))
                })
                .collect()
        })
        .unwrap_or_default();
    Some(RawLine {
        text: node["text"].as_str().unwrap_or_default().trim().to_string(),
        start,
        end: seconds(&node["end_ms"]),
        words,
    })
}

/// Word starts that never go backwards, with at least two different times: real word timing.
fn is_word_timing(words: &[(String, f64)]) -> bool {
    words.len() > 1
        && words.windows(2).all(|pair| pair[0].1 <= pair[1].1)
        && words.iter().any(|word| word.1 > words[0].1)
}

pub(crate) fn parse_lyricsfile(yaml: &str) -> Result<ParsedLyricsfile, String> {
    if yaml.len() > MAX_BYTES {
        return Err("Lyricsfile is too large".to_string());
    }
    let documents = YamlLoader::load_from_str(yaml).map_err(|_| "Lyricsfile is not valid YAML")?;
    let nodes = documents
        .first()
        .and_then(|document| document["lines"].as_vec())
        .ok_or("Lyricsfile has no lines")?;
    if nodes.len() > MAX_LINES {
        return Err("Lyricsfile has too many lines".to_string());
    }

    let lines: Vec<RawLine> = nodes.iter().filter_map(raw_line).collect();
    if lines.iter().map(|line| line.words.len()).sum::<usize>() > MAX_WORDS {
        return Err("Lyricsfile has too many words".to_string());
    }

    let mut segments = Vec::new();
    let mut word_synced = false;
    for (index, line) in lines.iter().enumerate() {
        if line.text.is_empty() {
            continue;
        }
        // A line ends at its own end, else where the next line (even a blank one) begins.
        let end = line
            .end
            .filter(|end| *end > line.start)
            .or_else(|| lines.get(index + 1).map(|next| next.start))
            .filter(|end| *end > line.start)
            .unwrap_or(line.start + LAST_LINE_SECS);

        let timed = is_word_timing(&line.words);
        word_synced |= timed;
        let words = if timed {
            line.words
                .iter()
                .enumerate()
                .map(|(at, (text, start))| LrcWord {
                    word: text.clone(),
                    start: *start,
                    end: line
                        .words
                        .get(at + 1)
                        .map_or(end.max(*start), |next| next.1.max(*start)),
                    reading: None,
                })
                .collect()
        } else {
            vec![LrcWord {
                word: line.text.clone(),
                start: line.start,
                end,
                reading: None,
            }]
        };
        segments.push(LrcSegment {
            text: line.text.clone(),
            start: line.start,
            end,
            words,
            voice: None,
        });
    }

    if segments.is_empty() {
        return Err("Lyricsfile has no timed lyric lines".to_string());
    }
    let language = documents
        .first()
        .and_then(|document| document["metadata"]["language"].as_str())
        .and_then(aligner_language);
    Ok(ParsedLyricsfile {
        segments,
        word_synced,
        language,
    })
}

fn stamp(seconds: f64) -> String {
    let total = (seconds.max(0.0) * 1000.0).round() as u64;
    format!(
        "{:02}:{:02}.{:03}",
        total / 60_000,
        (total % 60_000) / 1000,
        total % 1000
    )
}

/// The lines as Enhanced LRC: a time for the line and for each word, with a
/// closing mark where a line ends before the next begins.
pub(crate) fn enhanced_lrc(segments: &[LrcSegment]) -> String {
    let mut out = String::new();
    for (index, segment) in segments.iter().enumerate() {
        let words: Vec<String> = segment
            .words
            .iter()
            .map(|word| format!("<{}> {}", stamp(word.start), word.word))
            .collect();
        out.push_str(&format!("[{}] {}\n", stamp(segment.start), words.join(" ")));
        let gap = segments
            .get(index + 1)
            .is_none_or(|next| next.start - segment.end > 0.05);
        if gap {
            out.push_str(&format!("[{}]\n", stamp(segment.end)));
        }
    }
    out
}

/// The lines as plain line-timed LRC, with a closing mark where a line ends
/// before the next begins. Word timing, if any, is left out.
pub(crate) fn line_lrc(segments: &[LrcSegment]) -> String {
    let mut out = String::new();
    for (index, segment) in segments.iter().enumerate() {
        out.push_str(&format!("[{}] {}\n", stamp(segment.start), segment.text));
        let gap = segments
            .get(index + 1)
            .is_none_or(|next| next.start - segment.end > 0.05);
        if gap {
            out.push_str(&format!("[{}]\n", stamp(segment.end)));
        }
    }
    out
}
