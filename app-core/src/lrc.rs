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
    /// singer, written `v2:` in LRC), `both` (the two singers together, `v12:`)
    /// or `backing`. Absent for the lead voice.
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

/// A leading `v1:` or `v2:` names the singer of a line in duets (`v2` is the second voice),
/// `v12:` both singers together, and `bg:` marks backing vocals.
fn split_voice(content: &str) -> (Option<String>, String) {
    let trimmed = content.trim_start();
    let Some((head, rest)) = trimmed.split_once(':') else {
        return (None, content.to_string());
    };
    let voice = match head.to_ascii_lowercase().as_str() {
        "v1" => Some(None),
        "v2" => Some(Some("duet".to_string())),
        "v12" => Some(Some("both".to_string())),
        "bg" => Some(Some("backing".to_string())),
        _ => None,
    };
    match voice {
        Some(voice) => (voice, rest.trim_start().to_string()),
        None => (None, content.to_string()),
    }
}

/// The voice a `(男)`, `(女)` or `(男女)` mark names, as Japanese duet lyrics write who sings from there on.
/// The outer `None` is any other text; the woman is the second voice, `v2:`.
fn marked_singer(text: &str) -> Option<Option<String>> {
    match text.trim_matches(|c| OPENING.contains(&c) || CLOSING.contains(&c)) {
        "男" => Some(None),
        "女" => Some(Some("duet".to_string())),
        "男女" => Some(Some("both".to_string())),
        _ => None,
    }
}

/// The usual time from one line to the next, which tells a line from the interlude after it.
fn usual_gap(starts: &[f64]) -> f64 {
    let mut gaps: Vec<f64> = starts.windows(2).map(|pair| pair[1] - pair[0]).collect();
    gaps.sort_by(f64::total_cmp);
    gaps.get(gaps.len() / 2)
        .copied()
        .unwrap_or(LAST_SEGMENT_SECS)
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
/// A token keeps one trailing space when a space separates it from the next, so the tokens put
/// together are the line as written (Japanese and Chinese have none).
/// A final tag with no text after it is the line's end, returned alongside.
fn parse_word_tokens(content: &str, line_start: f64) -> (Vec<(f64, String)>, Option<f64>) {
    let mut tokens: Vec<(f64, String)> = Vec::new();
    let mut cur_ts: Option<f64> = Some(line_start);
    let mut cur_text = String::new();
    let mut end = None;
    let mut i = 0;
    let push = |tokens: &mut Vec<(f64, String)>, ts: f64, raw: &str| {
        let text = raw.trim();
        if raw.starts_with(char::is_whitespace)
            && let Some((_, last)) = tokens.last_mut()
            && !last.ends_with(' ')
        {
            last.push(' ');
        }
        if !text.is_empty() {
            let space = if raw.ends_with(char::is_whitespace) {
                " "
            } else {
                ""
            };
            tokens.push((ts, format!("{text}{space}")));
        }
    };

    while i < content.len() {
        if content[i..].starts_with('<')
            && let Some(close_rel) = content[i..].find('>')
        {
            let inner = &content[i + 1..i + close_rel];
            if let Some(ts) = parse_timestamp(inner) {
                if let Some(prev_ts) = cur_ts {
                    push(&mut tokens, prev_ts, &cur_text);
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
        if cur_text.trim().is_empty() {
            end = Some(ts);
        } else {
            push(&mut tokens, ts, &cur_text);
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

const OPENING: [char; 2] = ['(', '（'];
const CLOSING: [char; 2] = [')', '）'];

/// A piece of a lyric line: the lead words, or a run written between parentheses (backing vocals).
struct Part {
    text: String,
    tokens: Option<Vec<(f64, String)>>,
    backing: bool,
    /// The singer named by a mark such as `(女)`, here or on a line before.
    singer: Option<String>,
    /// How much of the line, from 0 to 1, comes before a singer who takes over halfway.
    after: f64,
}

/// Splits a line into its lead words and its parenthesised runs, in order. A line without parentheses
/// comes back as one part.
fn backing_parts(text: &str, tokens: Option<&[(f64, String)]>) -> Vec<Part> {
    match tokens {
        Some(tokens) => token_runs(tokens)
            .into_iter()
            .map(|(tokens, backing)| Part {
                text: token_text(&tokens),
                tokens: Some(tokens),
                backing,
                singer: None,
                after: 0.0,
            })
            .collect(),
        None => text_runs(text)
            .into_iter()
            .map(|(text, backing)| Part {
                text,
                tokens: None,
                backing,
                singer: None,
                after: 0.0,
            })
            .collect(),
    }
}

/// Takes the singer marks out of a line's parts and gives each part its singer. `singer` carries on
/// from line to line until the next mark.
fn name_singers(parts: Vec<Part>, singer: &mut Option<String>) -> Vec<Part> {
    let length = |part: &Part| part.text.chars().count() as f64;
    let mut named: Vec<Part> = Vec::new();
    let (mut sung, mut after) = (0.0, 0.0);
    for mut part in parts {
        if let Some(marked) = marked_singer(&part.text).filter(|_| part.backing) {
            *singer = marked;
            after = sung;
            continue;
        }
        sung += length(&part);
        part.singer.clone_from(singer);
        part.after = after;
        named.push(part);
    }
    for part in &mut named {
        part.after /= sung;
    }
    named
}

/// The line the tokens spell, spaced as written.
fn token_text(tokens: &[(f64, String)]) -> String {
    let line: String = tokens.iter().map(|(_, word)| word.as_str()).collect();
    line.trim_end().to_string()
}

/// Timed words grouped into lead and parenthesised runs: a run starts at a word that opens a parenthesis
/// and ends at the first word that closes one. An opening with no closing is left as lead.
fn token_runs(tokens: &[(f64, String)]) -> Vec<(Vec<(f64, String)>, bool)> {
    let mut runs = Vec::new();
    let mut lead = Vec::new();
    let mut at = 0;
    while at < tokens.len() {
        let closing = tokens[at]
            .1
            .starts_with(OPENING)
            .then(|| (at..tokens.len()).find(|&to| tokens[to].1.trim_end().ends_with(CLOSING)))
            .flatten();
        match closing {
            Some(to) => {
                if !lead.is_empty() {
                    runs.push((std::mem::take(&mut lead), false));
                }
                runs.push((tokens[at..=to].to_vec(), true));
                at = to + 1;
            }
            None => {
                lead.push(tokens[at].clone());
                at += 1;
            }
        }
    }
    if !lead.is_empty() {
        runs.push((lead, false));
    }
    runs
}

/// Whether hiragana in parentheses gives the reading of the kanji before it, as in 舗道(みち).
/// An echo sung right after a kanji looks the same and is taken for one.
fn is_reading(before: &str, inside: &str) -> bool {
    before.ends_with(|c: char| matches!(c, '\u{4e00}'..='\u{9fff}' | '々'))
        && inside
            .chars()
            .all(|c| matches!(c, '\u{3041}'..='\u{3096}' | 'ー'))
}

/// Plain text grouped into lead and parenthesised runs; empty parentheses and readings stay where they are.
pub(crate) fn text_runs(text: &str) -> Vec<(String, bool)> {
    let mut runs = Vec::new();
    let mut rest = text;
    let mut from = 0;
    while let Some(open) = rest[from..].find(OPENING).map(|at| from + at) {
        let Some(close) = rest[open..].find(CLOSING) else {
            break;
        };
        let end = open
            + close
            + rest[open + close..]
                .chars()
                .next()
                .map_or(0, char::len_utf8);
        let inside = rest[open..end].trim_matches(|c| OPENING.contains(&c) || CLOSING.contains(&c));
        if inside.trim().is_empty() {
            break;
        }
        if is_reading(&rest[..open], inside) {
            from = end;
            continue;
        }
        let before = rest[..open].trim();
        if !before.is_empty() {
            runs.push((before.to_string(), false));
        }
        runs.push((rest[open..end].to_string(), true));
        rest = &rest[end..];
        from = 0;
    }
    let tail = rest.trim();
    if !tail.is_empty() || runs.is_empty() {
        runs.push((tail.to_string(), false));
    }
    runs
}

/// Parse LRC / Enhanced LRC text into ordered segments. Returns an error when
/// no timestamped lyric lines are found.
pub(crate) fn parse_lrc(text: &str) -> Result<ParsedLrc, String> {
    let mut entries: Vec<RawEntry> = Vec::new();
    // Timestamps on empty lines (e.g. a trailing `[mm:ss.xx]`) don't produce a
    // segment; they mark where the previous line's highlight should stop.
    let mut breaks: Vec<f64> = Vec::new();
    let mut offset_secs = 0.0;
    let mut singer = None;
    let mut starts: Vec<f64> = text.lines().flat_map(|line| split_line(line).0).collect();
    starts.sort_by(f64::total_cmp);
    let usual_gap = usual_gap(&starts);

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
            Some(tokens) => token_text(tokens),
            None => content.trim().to_string(),
        };

        // What is written between parentheses is backing vocals: a line of its own, apart from the lead words.
        let parts = name_singers(
            backing_parts(&display_text, word_tokens.as_deref()),
            &mut singer,
        );
        let single = parts.len() == 1;
        let last = parts.len().saturating_sub(1);
        for ts in timestamps {
            let next = starts.iter().find(|&&start| start > ts);
            let length = next.map_or(usual_gap, |next| (next - ts).min(usual_gap));
            for (index, part) in parts.iter().enumerate() {
                let voice = voice.as_ref().or(part.singer.as_ref()).cloned();
                let tokens = part.tokens.clone();
                let start = match (index, &tokens) {
                    (1.., Some(tokens)) => tokens[0].0,
                    _ => ts + length * part.after,
                };
                entries.push(RawEntry {
                    start: (start + offset_secs).max(0.0),
                    text: part.text.clone(),
                    word_tokens: tokens,
                    voice: match (part.backing, single) {
                        (true, false) => Some("backing".to_string()),
                        (true, true) => voice.or_else(|| Some("backing".to_string())),
                        (false, _) => voice,
                    },
                    end: end
                        .filter(|_| index == last)
                        .map(|end| (end + offset_secs).max(0.0)),
                });
            }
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
                        word: word.trim_end().to_string(),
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
        let lrc = "[00:01.00]v1: Lead line\n[00:05.00]v2: Second singer\n[00:09.00]bg: oh yeah\n[00:12.00](ooh)\n[00:15.00]Plain\n[00:18.00]v12: Together\n";
        assert_eq!(
            voices(lrc),
            vec![
                None,
                Some("duet".to_string()),
                Some("backing".to_string()),
                Some("backing".to_string()),
                None,
                Some("both".to_string())
            ]
        );
    }

    #[test]
    fn voice_survives_json() {
        let parsed = parse_lrc("[00:01.00]v2: Hi\n[00:03.00]\n").expect("parses");
        let json = serde_json::to_string(&parsed.segments).expect("serializes");
        assert!(json.contains("\"voice\":\"duet\""));
    }

    #[test]
    fn splits_what_is_between_parentheses_into_backing_lines() {
        let parsed = parse_lrc("[00:10.00] I love you (oh yeah) now\n[00:20.00]v2: (ooh)\n")
            .expect("parses");
        let lines: Vec<(String, Option<String>)> = parsed
            .segments
            .iter()
            .map(|segment| (segment.text.clone(), segment.voice.clone()))
            .collect();
        assert_eq!(
            lines,
            vec![
                ("I love you".to_string(), None),
                ("(oh yeah)".to_string(), Some("backing".to_string())),
                ("now".to_string(), None),
                ("(ooh)".to_string(), Some("duet".to_string())),
            ]
        );
    }

    #[test]
    fn splits_timed_words_at_the_parentheses() {
        let parsed = parse_lrc(
            "[00:10.00] <00:10.00> I <00:10.50> love <00:11.00> (oh <00:11.50> yeah)\n[00:14.00]\n",
        )
        .expect("parses");
        let first = &parsed.segments[0];
        let second = &parsed.segments[1];
        assert_eq!((first.text.as_str(), first.voice.clone()), ("I love", None));
        assert_eq!(second.text, "(oh yeah)");
        assert_eq!(second.voice.as_deref(), Some("backing"));
        assert!((second.start - 11.0).abs() < 1e-6);
        assert!((first.end - 11.0).abs() < 1e-6);
        assert!((second.end - 14.0).abs() < 1e-6);
        assert_eq!(second.words.len(), 2);
    }
}
