//! Parser for Standard LRC (line-level timestamps) and Enhanced LRC
//! (word-level timestamps) into the transcript segment shape used by playback.
//!
//! Standard:  `[00:12.00]First line of lyrics`
//! Enhanced:  `[00:12.00]<00:12.00>I <00:12.30>see <00:12.60>trees`
//!
//! Word-level lines produce one token per `<mm:ss.xx>` tag with exact timing.
//! Line-level lines produce a single token spanning the whole line, so the
//! renderer highlights the line as a unit.

use serde::{Deserialize, Serialize};

/// Fallback duration (seconds) for the final segment, whose end cannot be
/// derived from a following line.
const LAST_SEGMENT_SECS: f64 = 4.0;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LrcWord {
    pub word: String,
    pub start: f64,
    pub end: f64,
    /// The romanized reading the analyzer attached to a CJK token.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reading: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LrcSegment {
    pub text: String,
    pub start: f64,
    pub end: f64,
    pub words: Vec<LrcWord>,
    /// Who sings the line when it is not the lead voice: `duet` (a second
    /// singer, written `v2:` in LRC) or `backing`. Absent for the lead voice.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub voice: Option<String>,
}

#[derive(Debug, Clone)]
pub(crate) struct ParsedLrc {
    pub segments: Vec<LrcSegment>,
}

/// Intermediate per-timestamp entry before segment ends are resolved.
struct RawEntry {
    start: f64,
    text: String,
    /// `Some` when the line was enhanced (word tokens parsed from `<...>` tags).
    word_tokens: Option<Vec<(f64, String)>>,
    voice: Option<String>,
    /// Where the line says it ends: a trailing `[mm:ss.xx]` or `<mm:ss.xx>`.
    end: Option<f64>,
}

/// A leading `v1:` or `v2:` names the singer of a line in duets (`v2` is the second voice), and
/// `bg:` marks backing vocals.
fn split_voice(content: &str) -> (Option<String>, String) {
    let trimmed = content.trim_start();
    let Some(head) = trimmed.get(..3) else {
        return (None, content.to_string());
    };
    let voice = match head.to_ascii_lowercase().as_str() {
        "v1:" => Some(None),
        "v2:" => Some(Some("duet".to_string())),
        "bg:" => Some(Some("backing".to_string())),
        _ => None,
    };
    match voice {
        Some(voice) => (voice, trimmed[3..].trim_start().to_string()),
        None => (None, content.to_string()),
    }
}

/// Parse a fractional part expressed as decimal digits (e.g. `"45"` -> 0.45).
fn parse_fraction(frac: &str) -> Option<f64> {
    if frac.is_empty() {
        return Some(0.0);
    }
    if !frac.chars().all(|c| c.is_ascii_digit()) {
        return None;
    }
    let n: f64 = frac.parse().ok()?;
    let denom = 10f64.powi(frac.len() as i32);
    Some(n / denom)
}

/// Parse a timestamp body like `mm:ss.xx`, `mm:ss`, `mm:ss.xxx` or `mm:ss:xx`
/// into seconds.
fn parse_timestamp(body: &str) -> Option<f64> {
    let body = body.trim();
    let first_colon = body.find(':')?;
    let minutes: f64 = body[..first_colon].trim().parse().ok()?;
    let rest = &body[first_colon + 1..];

    let seconds = if let Some(second_colon) = rest.find(':') {
        // `mm:ss:xx` colon-decimal form.
        let ss: f64 = rest[..second_colon].trim().parse().ok()?;
        ss + parse_fraction(rest[second_colon + 1..].trim())?
    } else {
        rest.trim().parse::<f64>().ok()?
    };

    Some(minutes * 60.0 + seconds)
}

/// Split enhanced-line content on `<mm:ss.xx>` tags into `(start, text)` tokens.
/// Text before the first tag (the first word, when only the later words are
/// tagged) starts at the line's own time, `line_start`.
/// A final tag with no text after it is the line's end, returned alongside.
fn parse_word_tokens(content: &str, line_start: f64) -> (Vec<(f64, String)>, Option<f64>) {
    let mut tokens: Vec<(f64, String)> = Vec::new();
    let mut cur_ts: Option<f64> = Some(line_start);
    let mut cur_text = String::new();
    let mut end = None;
    let mut i = 0;

    while i < content.len() {
        if content[i..].starts_with('<')
            && let Some(close_rel) = content[i..].find('>')
        {
            let inner = &content[i + 1..i + close_rel];
            if let Some(ts) = parse_timestamp(inner) {
                if let Some(prev_ts) = cur_ts {
                    let text = cur_text.trim().to_string();
                    if !text.is_empty() {
                        tokens.push((prev_ts, text));
                    }
                }
                cur_text.clear();
                cur_ts = Some(ts);
                i += close_rel + 1;
                continue;
            }
        }
        let Some(ch) = content[i..].chars().next() else {
            break;
        };
        cur_text.push(ch);
        i += ch.len_utf8();
    }

    if let Some(ts) = cur_ts {
        let text = cur_text.trim().to_string();
        if text.is_empty() {
            end = Some(ts);
        } else {
            tokens.push((ts, text));
        }
    }

    (tokens, end)
}

/// Splits a trailing `[mm:ss.xx]` (the line's end) off the line's text.
fn split_trailing_end(content: &str) -> (&str, Option<f64>) {
    let trimmed = content.trim_end();
    if let Some(open) = trimmed.rfind('[')
        && trimmed.ends_with(']')
        && let Some(ts) = parse_timestamp(&trimmed[open + 1..trimmed.len() - 1])
    {
        return (trimmed[..open].trim_end(), Some(ts));
    }
    (trimmed, None)
}

/// Extract leading `[...]` tags from a line, returning the parsed line-level
/// timestamps, the remaining content, and any `[offset:...]` in milliseconds.
fn split_line(line: &str) -> (Vec<f64>, String, Option<f64>) {
    let mut timestamps = Vec::new();
    let mut offset_ms = None;
    let mut rest = line.trim();

    while rest.starts_with('[') {
        let Some(close) = rest.find(']') else {
            break;
        };
        let inner = &rest[1..close];
        let after = rest[close + 1..].trim_start();

        // Timestamp tags begin with a digit; metadata tags (ar/ti/offset/...)
        // begin with a letter.
        if inner.chars().next().is_some_and(|c| c.is_ascii_digit()) {
            if let Some(ts) = parse_timestamp(inner) {
                timestamps.push(ts);
            }
        } else if let Some(value) = inner.strip_prefix("offset:").or_else(|| {
            inner
                .split_once(':')
                .filter(|(k, _)| k.eq_ignore_ascii_case("offset"))
                .map(|(_, v)| v)
        }) {
            offset_ms = value.trim().parse::<f64>().ok();
        }

        rest = after;
    }

    (timestamps, rest.to_string(), offset_ms)
}

/// Parse LRC / Enhanced LRC text into ordered segments. Returns an error when
/// no timestamped lyric lines are found.
pub(crate) fn parse_lrc(text: &str) -> Result<ParsedLrc, String> {
    let mut entries: Vec<RawEntry> = Vec::new();
    // Timestamps on empty lines (e.g. a trailing `[mm:ss.xx]`) don't produce a
    // segment; they mark where the previous line's highlight should stop.
    let mut breaks: Vec<f64> = Vec::new();
    let mut offset_secs = 0.0;

    for raw_line in text.lines() {
        let (timestamps, content, offset_ms) = split_line(raw_line);
        let (voice, content) = split_voice(&content);
        if let Some(ms) = offset_ms {
            offset_secs = ms / 1000.0;
        }
        if timestamps.is_empty() {
            continue;
        }
        if content.trim().is_empty() {
            for ts in &timestamps {
                breaks.push((ts + offset_secs).max(0.0));
            }
            continue;
        }

        let (content, mut end) = split_trailing_end(&content);
        let word_tokens = if content.contains('<') {
            let (tokens, tag_end) = parse_word_tokens(content, timestamps[0]);
            end = tag_end.or(end);
            if tokens.is_empty() {
                None
            } else {
                Some(tokens)
            }
        } else {
            None
        };

        // Plain display text (word tags stripped) for the segment label.
        let display_text = match &word_tokens {
            Some(tokens) => tokens
                .iter()
                .map(|(_, w)| w.as_str())
                .collect::<Vec<_>>()
                .join(" "),
            None => content.trim().to_string(),
        };

        // A line written entirely between parentheses is backing vocals, as lyric files usually do.
        let voice = voice.or_else(|| {
            let text = display_text.trim();
            (text.starts_with('(') && text.ends_with(')') && text.len() > 2)
                .then(|| "backing".to_string())
        });

        for ts in timestamps {
            entries.push(RawEntry {
                start: (ts + offset_secs).max(0.0),
                text: display_text.clone(),
                word_tokens: word_tokens.clone(),
                voice: voice.clone(),
                end: end.map(|end| (end + offset_secs).max(0.0)),
            });
        }
    }

    if entries.is_empty() {
        return Err("No timestamped lyric lines found in the provided LRC".to_string());
    }

    entries.sort_by(|a, b| {
        a.start
            .partial_cmp(&b.start)
            .unwrap_or(std::cmp::Ordering::Equal)
    });

    // A segment's highlight ends at the earliest boundary after its start: the
    // next line's start or an empty-timestamp marker, whichever comes first.
    let mut boundaries: Vec<f64> = entries.iter().map(|e| e.start).collect();
    boundaries.extend(breaks.iter().copied());
    boundaries.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));

    let mut segments = Vec::with_capacity(entries.len());

    for entry in &entries {
        let seg_start = entry.start;
        let next_boundary = boundaries.iter().copied().find(|&b| b > seg_start + 1e-6);
        // A stated end wins when it falls inside the line's own space; so does an empty-timestamp marker.
        let seg_end = entry
            .end
            .filter(|&end| end > seg_start + 1e-6 && next_boundary.is_none_or(|next| end <= next))
            .or(next_boundary)
            .unwrap_or(seg_start + LAST_SEGMENT_SECS);

        let words = match &entry.word_tokens {
            Some(tokens) => {
                let mut words = Vec::with_capacity(tokens.len());
                for (i, (start, word)) in tokens.iter().enumerate() {
                    let start = (start + offset_secs).max(0.0);
                    let end = tokens
                        .get(i + 1)
                        .map(|(next, _)| (next + offset_secs).max(start))
                        .unwrap_or(seg_end.max(start));
                    words.push(LrcWord {
                        word: word.clone(),
                        start,
                        end,
                        reading: None,
                    });
                }
                words
            }
            None => vec![LrcWord {
                word: entry.text.clone(),
                start: seg_start,
                end: seg_end,
                reading: None,
            }],
        };

        segments.push(LrcSegment {
            text: entry.text.clone(),
            start: seg_start,
            end: seg_end,
            words,
            voice: entry.voice.clone(),
        });
    }

    Ok(ParsedLrc { segments })
}

#[cfg(test)]
mod tests {
    use super::parse_lrc;

    fn voices(text: &str) -> Vec<Option<String>> {
        parse_lrc(text)
            .expect("parses")
            .segments
            .into_iter()
            .map(|segment| segment.voice)
            .collect()
    }

    #[test]
    fn marks_second_singer_and_backing_lines() {
        let lrc = "[00:01.00]v1: Lead line\n[00:05.00]v2: Second singer\n[00:09.00]bg: oh yeah\n[00:12.00](ooh)\n[00:15.00]Plain\n";
        assert_eq!(
            voices(lrc),
            vec![
                None,
                Some("duet".to_string()),
                Some("backing".to_string()),
                Some("backing".to_string()),
                None
            ]
        );
    }

    #[test]
    fn voice_survives_json() {
        let parsed = parse_lrc("[00:01.00]v2: Hi\n[00:03.00]\n").expect("parses");
        let json = serde_json::to_string(&parsed.segments).expect("serializes");
        assert!(json.contains("\"voice\":\"duet\""));
    }
}
