"""Romanized readings for lyrics that did not go through the aligner.

Reads one JSON object from stdin: ``{"language": str | null, "lines":
[{"text": str, "words": [str, ...]}]}`` and prints ``{"readings": [[str |
null, ...], ...]}`` with one reading per word, in the same order.
"""

import json
import sys

import cjk


def guess_language(text: str):
    """Language of lyrics whose language is unknown, from their script."""
    if any("぀" <= ch <= "ヿ" for ch in text):
        return "ja"
    if cjk._has_hangul(text):
        return "ko"
    return None


def readings_for(lines, language):
    language = language or guess_language("".join(line["text"] for line in lines))
    if not language or not cjk.is_supported_lang(language):
        return [[None] * len(line["words"]) for line in lines]
    out = []
    for line in lines:
        entries = [{"word": word} for word in line["words"]]
        try:
            cjk.attach_reading(entries, language, line=line["text"] or None)
        except Exception:
            entries = [{} for _ in line["words"]]
        out.append([
            reading if reading and reading != word else None
            for entry, word in zip(entries, line["words"])
            for reading in [entry.get("reading")]
        ])
    return out


def main() -> None:
    request = json.load(sys.stdin)
    result = readings_for(request["lines"], request.get("language"))
    sys.stdout.write(json.dumps({"readings": result}, ensure_ascii=False))


if __name__ == "__main__":
    main()
