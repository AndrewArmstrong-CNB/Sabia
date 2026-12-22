//! TTML lyrics (Apple Music style) as the enhanced LRC the importer reads: a time for each line and,
//! when the file times its words, for each word. A second singer becomes `v2:`.

use roxmltree::{Document, Node};

pub(crate) struct TtmlLyrics {
    pub lrc: String,
    /// The file times its words, not only its lines.
    pub word_timed: bool,
}

struct Word {
    start: f64,
    end: f64,
    text: String,
    /// No space separates it from the word before.
    glued: bool,
}

struct Line {
    start: f64,
    end: Option<f64>,
    text: String,
}

/// `mm:ss.mmm`, the form the LRC parser reads.
fn stamp(seconds: f64) -> String {
    let total = (seconds.max(0.0) * 1000.0).round() as u64;
    format!(
        "{:02}:{:02}.{:03}",
        total / 60000,
        total % 60000 / 1000,
        total % 1000
    )
}

/// Seconds from a TTML time: `h:mm:ss.fff`, `m:ss.fff`, `12.5s`, `300ms` or plain seconds.
fn to_seconds(value: Option<&str>) -> Option<f64> {
    let text = value?.trim();
    if let Some(ms) = text.strip_suffix("ms") {
        return ms.parse::<f64>().ok().map(|n| n / 1000.0);
    }
    let text = text.strip_suffix('s').unwrap_or(text);
    let parts: Vec<&str> = text.split(':').collect();
    if parts.len() > 3 || parts.iter().any(|part| part.is_empty()) {
        return None;
    }
    parts.iter().try_fold(0.0, |total, part| {
        part.parse::<f64>().ok().map(|n| total * 60.0 + n)
    })
}

fn attr<'a>(node: Node<'a, '_>, name: &str) -> Option<&'a str> {
    node.attributes()
        .find(|attribute| attribute.name() == name)
        .map(|attribute| attribute.value())
}

/// Kana and hanzi: scripts written without spaces between words.
fn is_unspaced(c: char) -> bool {
    matches!(c, '\u{3040}'..='\u{30ff}' | '\u{3400}'..='\u{4dbf}' | '\u{4e00}'..='\u{9fff}' | '\u{f900}'..='\u{faff}')
}

/// The timed words below a paragraph, in order; spans glued together with no space between them are
/// syllables of one word, except in Japanese and Chinese, where each span is a word of its own.
fn collect_words(node: Node<'_, '_>, words: &mut Vec<Word>, spaced: &mut bool) {
    for child in node.children() {
        if child.is_text() {
            *spaced |= child
                .text()
                .unwrap_or_default()
                .contains(char::is_whitespace);
        } else if child.is_element() {
            let start = to_seconds(attr(child, "begin"));
            let leaf = !child.children().any(|c| c.is_element());
            match start {
                Some(start) if leaf => {
                    let text = child.text().unwrap_or_default().trim().to_string();
                    let end = to_seconds(attr(child, "end")).unwrap_or(start);
                    let glued = !*spaced && !words.is_empty();
                    match words.last_mut() {
                        Some(last)
                            if glued
                                && !last.text.ends_with(is_unspaced)
                                && !text.starts_with(is_unspaced) =>
                        {
                            last.text.push_str(&text);
                            last.end = end;
                        }
                        _ if !text.is_empty() => words.push(Word {
                            start,
                            end,
                            text,
                            glued,
                        }),
                        _ => {}
                    }
                    *spaced = false;
                }
                _ => collect_words(child, words, spaced),
            }
        }
    }
}

/// The singers of a paragraph; `ttm:agent` may list several, which means they sing it together.
fn agents_of<'a>(paragraph: Node<'a, '_>) -> Vec<&'a str> {
    attr(paragraph, "agent")
        .map(|agents| agents.split_whitespace().collect())
        .unwrap_or_default()
}

fn line_of(paragraph: Node<'_, '_>, duet: bool) -> Option<(Line, bool)> {
    let mut words = Vec::new();
    collect_words(paragraph, &mut words, &mut true);
    let start = to_seconds(attr(paragraph, "begin")).or_else(|| words.first().map(|w| w.start))?;
    let text = paragraph
        .descendants()
        .filter(|node| node.is_text())
        .filter_map(|node| node.text())
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    if text.is_empty() {
        return None;
    }
    let agents = agents_of(paragraph);
    let singer = match (duet, agents.contains(&"v1"), agents.contains(&"v2")) {
        (false, _, _) => "",
        (true, true, true) => "v12: ",
        (true, _, true) => "v2: ",
        (true, _, false) => "v1: ",
    };
    let body = if words.is_empty() {
        text
    } else {
        words
            .iter()
            .map(|w| {
                let space = if w.glued { "" } else { " " };
                format!("{space}<{}>{space}{}", stamp(w.start), w.text)
            })
            .collect::<String>()
            .trim_start()
            .to_string()
    };
    let end = to_seconds(attr(paragraph, "end")).or_else(|| words.last().map(|w| w.end));
    let line = Line {
        start,
        end,
        text: format!("[{}] {singer}{body}", stamp(start)),
    };
    Some((line, !words.is_empty()))
}

/// `None` when the text is not TTML or has no line with a time.
pub(crate) fn ttml_to_lrc(xml: &str) -> Option<TtmlLyrics> {
    let doc = Document::parse(xml).ok()?;
    let paragraphs: Vec<Node<'_, '_>> = doc.descendants().filter(|n| n.has_tag_name("p")).collect();
    let duet = paragraphs.iter().any(|p| agents_of(*p).contains(&"v2"));
    let found: Vec<(Line, bool)> = paragraphs
        .into_iter()
        .filter_map(|p| line_of(p, duet))
        .collect();
    if found.is_empty() {
        return None;
    }
    let word_timed = found.iter().any(|(_, words)| *words);
    let mut out = String::new();
    for (index, (line, _)) in found.iter().enumerate() {
        out.push_str(&line.text);
        out.push('\n');
        let next = found.get(index + 1).map_or(f64::INFINITY, |(l, _)| l.start);
        // Close a line where it ends before the next one begins, like the LRC the editor writes.
        if let Some(end) = line.end.filter(|end| next - end > 0.05) {
            out.push_str(&format!("[{}]\n", stamp(end)));
        }
    }
    Some(TtmlLyrics {
        lrc: out,
        word_timed,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn syllables_join_words_and_lines_keep_their_times() {
        let xml = r#"<tt xmlns="http://www.w3.org/ns/ttml" xmlns:ttm="http://www.w3.org/ns/ttml#metadata"><body><div>
<p begin="0:12.340" end="0:15.000" ttm:agent="v1"><span begin="0:12.340" end="0:12.900">Hel</span><span begin="0:12.900" end="0:13.200">lo</span> <span begin="0:13.500" end="0:14.000">world</span></p>
<p begin="0:15.020" end="0:18.000" ttm:agent="v2">Só a linha</p>
<p begin="0:19.000" end="0:20.000" ttm:agent="v1 v2">Juntos</p>
</div></body></tt>"#;
        let lyrics = ttml_to_lrc(xml).expect("valid TTML");
        assert!(lyrics.word_timed);
        assert_eq!(
            lyrics.lrc,
            "[00:12.340] v1: <00:12.340> Hello <00:13.500> world\n[00:15.020] v2: Só a linha\n[00:18.000]\n[00:19.000] v12: Juntos\n[00:20.000]\n"
        );
        assert!(ttml_to_lrc("<tt><body><p>sem tempo</p></body></tt>").is_none());
        assert!(ttml_to_lrc("not xml").is_none());
    }
}
