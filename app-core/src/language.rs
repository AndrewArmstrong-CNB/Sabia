use std::path::Path;

use lofty::{file::TaggedFileExt, tag::ItemKey};

use crate::{lyrics, nge_format::NgeFile};

/// App language code, then the other codes it is known by: ISO 639-2/T and /B
/// (file tags) and ISO 639-3 (the detector).
const LANGUAGES: &[(&str, &[&str])] = &[
    ("en", &["eng"]),
    ("es", &["spa"]),
    ("fr", &["fra", "fre"]),
    ("de", &["deu", "ger"]),
    ("it", &["ita"]),
    ("pt", &["por"]),
    ("ru", &["rus"]),
    ("ja", &["jpn"]),
    ("ko", &["kor"]),
    ("zh", &["zho", "chi", "cmn"]),
    ("yue", &[]),
    ("ar", &["ara"]),
    ("hi", &["hin"]),
    ("nl", &["nld", "dut"]),
    ("pl", &["pol"]),
    ("sv", &["swe"]),
    ("tr", &["tur"]),
    ("uk", &["ukr"]),
    ("cs", &["ces", "cze"]),
    ("ro", &["ron", "rum"]),
    ("hu", &["hun"]),
];

pub(crate) fn canonical(raw: &str) -> Option<&'static str> {
    let code = raw
        .split(['-', '_', ';', ',', '/'])
        .next()?
        .trim()
        .to_ascii_lowercase();
    LANGUAGES
        .iter()
        .find(|(short, aliases)| *short == code || aliases.contains(&code.as_str()))
        .map(|(short, _)| *short)
}

fn tag_language(path: &Path) -> Option<&'static str> {
    let tagged = lofty::read_from_path(path).ok()?;
    let tag = tagged.primary_tag().or_else(|| tagged.first_tag())?;
    canonical(tag.get_string(ItemKey::Language)?)
}

/// Drops LRC `[mm:ss.xx]` / `[ar:...]` and enhanced `<mm:ss.xx>` tags so only
/// the sung words are judged.
fn lyric_words(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut closing = None;
    for character in text.chars() {
        match (closing, character) {
            (None, '[') => closing = Some(']'),
            (None, '<') => closing = Some('>'),
            (Some(end), c) if c == end => closing = None,
            (None, c) => out.push(c),
            _ => {}
        }
    }
    out
}

fn detect(text: &str) -> Option<&'static str> {
    let info = whatlang::detect(&lyric_words(text))?;
    info.is_reliable()
        .then(|| canonical(info.lang().code()))
        .flatten()
}

/// Language of a song nobody has analyzed yet: its file tag first, then its
/// lyrics (a sidecar LRC, else the lyrics already cached for the song).
pub(crate) fn guess(path: &Path, is_video: bool, file_hash: &str) -> Option<String> {
    let from_tag = if is_video { None } else { tag_language(path) };
    from_tag
        .or_else(|| {
            let sidecar = lyrics::read_sidecar_lrc(path)?;
            detect(&sidecar.text)
        })
        .or_else(|| detect(&cache_lyrics(file_hash)?))
        .map(str::to_string)
}

fn cache_lyrics(file_hash: &str) -> Option<String> {
    Some(lyrics::load_lyrics_file(file_hash)?.lines.join("\n"))
}

/// Language of a song bundle: the one its transcript declares, else the one its
/// sung lines are written in.
pub(crate) fn guess_bundle(nge: &NgeFile) -> Option<String> {
    let transcript: serde_json::Value =
        serde_json::from_slice(&nge.read_entry("transcript.json").ok()?).ok()?;
    let declared = transcript
        .get("language")
        .and_then(serde_json::Value::as_str)
        .and_then(canonical);
    declared
        .or_else(|| {
            let lines = transcript
                .get("segments")?
                .as_array()?
                .iter()
                .filter_map(|segment| segment.get("text")?.as_str())
                .collect::<Vec<_>>();
            detect(&lines.join("\n"))
        })
        .map(str::to_string)
}
