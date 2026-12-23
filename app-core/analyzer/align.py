"""Lyrics alignment: align pre-fetched lyrics text to vocals audio using WhisperX."""

import itertools
import json
import math
import re
import unicodedata

import numpy as np

import cjk
from audio import detect_vocal_region, silent_gaps
from gpu import gpu_model
from language import detect_language_multiwindow
from whisper_compat import progress, align_device_for, compute_type_for, align_with_fallback, get_align_backend, load_whisper_model


def align_lyrics(
    lyrics_path: str,
    vocals_path: str,
    device: str,
    model_name: str = "large-v3",
    language_override: str | None = None,
    whisper_model=None,
    pre_align_cleanup=None,
    mix_path: str | None = None,
) -> dict:
    """Align pre-existing lyrics to vocals audio using WhisperX.

    Steps:
      1. Load lyrics text from JSON
      2. Load vocals audio and detect vocal region via RMS
      3. Detect language
      4. Probe multiple start offsets to find where vocals actually begin
      5. Run final forced alignment from the best offset
      6. Map aligned word timestamps back to original lyric lines
    """
    import whisperx

    progress(55, "Loading lyrics...")
    with open(lyrics_path, "r", encoding="utf-8") as f:
        lyrics_data = json.load(f)

    lines = lyrics_data.get("lines", [])
    print(f"[sabia:LOG] Lyrics loaded: {len(lines)} lines", flush=True)
    windows = _line_windows(lyrics_data.get("windows"), len(lines))
    voices: list[str | None] = []

    # {base|note} markup puts a note above a word; strip it here so the
    # aligners and displayed text only see the base, and keep the spans.
    clean_lines: list[str] = []
    line_spans: list[list[tuple[int, int, str]]] = []
    line_windows: list[tuple[float, float]] | None = [] if windows is not None else None
    skipped: list[tuple[int, str, tuple[float, float]]] = []
    for index, line in enumerate(lines):
        text = line.strip() if isinstance(line, str) else str(line).strip()
        text, spans = cjk.parse_reading_markup(text)
        if text and _is_instrumental(text):
            if windows is not None:
                skipped.append((len(clean_lines), text, windows[index]))
            continue
        if text:
            clean_lines.append(text)
            line_spans.append(spans)
            if line_windows is not None and windows is not None:
                line_windows.append(windows[index])
                voices.append(lyrics_data["windows"][index].get("voice"))
    if line_windows is not None:
        print(
            f"[sabia:LOG] Line timings provided: aligning words within "
            f"{len(line_windows)} line windows ({len(skipped)} instrumental lines kept out)",
            flush=True,
        )
    else:
        print(
            "[sabia:LOG] No line timings (plain lyrics only): aligning the whole song in one "
            "pass, which can drift",
            flush=True,
        )
    if any(line_spans):
        print(
            f"[sabia:LOG] Lyric notes: {sum(len(s) for s in line_spans)}",
            flush=True,
        )

    audio = whisperx.load_audio(vocals_path)
    duration_secs = len(audio) / 16000
    print(f"[sabia:LOG] Vocals audio loaded: {len(audio)} samples ({duration_secs:.1f}s)", flush=True)

    if line_windows is not None:
        speed, offset = _fit_line_times(audio, line_windows)
        if (speed, offset) != (1.0, 0.0):
            def moved(window: tuple[float, float]) -> tuple[float, float]:
                start = max(0.0, window[0] * speed + offset)
                return start, max(start + 0.1, window[1] * speed + offset)

            line_windows = [moved(window) for window in line_windows]
            skipped = [(position, text, moved(window)) for position, text, window in skipped]

    progress(56, "Detecting vocal regions...")
    vocal_start, vocal_end = detect_vocal_region(audio)

    a_device = align_device_for(device)
    c_type = compute_type_for(device)

    if language_override and language_override.strip().lower() not in ("unknown", "und", ""):
        language = language_override
        print(f"[sabia:LOG] Using language override: '{language}'", flush=True)
        progress(59, f"Language override: {language}")
    else:
        progress(58, "Detecting language...")
        with gpu_model(f"whisper:{model_name}:lang_detect") as held:
            model = load_whisper_model(
                model_name, a_device, c_type, task="transcribe",
            )
            held.append(model)
            language = detect_language_multiwindow(model, audio)
        print(f"[sabia:LOG] Detected language: '{language}'", flush=True)
        progress(59, f"Detected language: {language}")

    progress(80, f"Final alignment from {vocal_start:.1f}s...")
    mix = _load_mix(mix_path, len(audio))
    sung = audio if line_windows is None else _unmute_lines(audio, mix, line_windows)

    import qwen_align
    import sofa_align
    backend = get_align_backend()
    fallback = None
    if backend == "sofa" and line_windows is not None and sofa_align.is_supported(language):
        sofa_segments, sofa_problem = _align_lyrics_sofa(
            clean_lines, line_spans, sung, language, line_windows,
        )
        if sofa_segments is not None:
            return _lyrics_result(
                sofa_segments, "sofa", language, audio, line_windows, skipped,
                clean_lines, duration_secs, voices,
            )
        fallback = f"sofa {sofa_problem}"
    elif backend == "sofa":
        fallback = (
            f"language {language} is not covered by SOFA"
            if not sofa_align.is_supported(language)
            else "SOFA needs line timings"
        )
    if backend == "sofa":
        print(f"[sabia:LOG] Falling back to qwen: {fallback}", flush=True)

    use_qwen = backend in ("qwen", "sofa")
    if use_qwen and not qwen_align.is_supported(language):
        fallback = f"language {language} is not covered by the qwen aligner"
        print(f"[sabia:LOG] Falling back to wav2vec2: {fallback}", flush=True)
    if use_qwen and qwen_align.is_supported(language):
        qwen_segments, qwen_problem = _align_lyrics_qwen(
            clean_lines, line_spans, sung, language, vocal_start, vocal_end, pre_align_cleanup,
            line_windows, mix,
        )
        if qwen_segments is not None:
            return _lyrics_result(
                qwen_segments, "qwen", language, audio, line_windows, skipped,
                clean_lines, duration_secs, voices, fallback,
            )
        fallback = f"qwen {qwen_problem}"
        print(
            f"[sabia:LOG] Falling back to wav2vec2 ({fallback})",
            flush=True,
        )

    line_token_pairs: list[list[tuple[str, str]]] | None = None
    if cjk.is_cjk(language):
        line_token_pairs = [
            cjk.tokenize_for_alignment(line, language, spans)
            for line, spans in zip(clean_lines, line_spans)
        ]
        cleaned_lines = ["".join(r for _, r in toks) for toks in line_token_pairs]
        full_text = "".join(cleaned_lines)
        segment_texts = cleaned_lines
        print(
            f"[sabia:LOG] CJK alignment input: {len(full_text)} chars across "
            f"{sum(1 for c in cleaned_lines if c)} non-empty lines (lang={language}, "
            f"model={cjk.align_model_for(language) or 'default'})",
            flush=True,
        )
    else:
        full_text = " ".join(clean_lines)
        segment_texts = clean_lines

    if line_windows is not None:
        raw_segments = _window_segments(segment_texts, line_windows, duration_secs)
    else:
        raw_segments = [{"text": full_text, "start": vocal_start, "end": vocal_end}]

    align_result = align_with_fallback(
        raw_segments, sung, cjk.align_lang_code(language), a_device, pre_align_cleanup,
        model_name=cjk.align_model_for(language),
    )

    if cjk.is_cjk(language):
        segments = _map_chars_to_lines_cjk(
            align_result, clean_lines, line_token_pairs, line_spans, language, line_windows,
        )
    else:
        segments = _map_words_to_lines(
            align_result, clean_lines, line_spans, language, line_windows,
        )

    return _lyrics_result(
        segments, "wav2vec2", language, audio, line_windows, skipped,
        clean_lines, duration_secs, voices, fallback,
    )

# LRC line timestamps are often a little early or late, so each line is aligned
# against its window widened by this much before its start and after its end.
WINDOW_LEAD_SECONDS = 0.25
WINDOW_TRAIL_SECONDS = 0.15
WINDOW_PADDING = (WINDOW_LEAD_SECONDS, WINDOW_TRAIL_SECONDS)

# Words stay inside their line: the first may start this early and the last
# must end by the next line's timestamp.
CLAMP_EARLY_SECONDS = 0.15

_INSTRUMENTAL_MARKER = re.compile(
    r"^[\[(（]\s*(?:instrumental|intro|outro|solo|interlude|break|music)\s*[\])）]$",
    re.IGNORECASE,
)


def _is_instrumental(text: str) -> bool:
    """A line with nothing to sing: only symbols such as ♪, or an [Instrumental] marker."""
    return not re.search(r"\w", text) or bool(_INSTRUMENTAL_MARKER.match(text))


def _line_windows(raw, line_count: int) -> list[tuple[float, float]] | None:
    """Validate the lyrics file's optional per-line ``{start, end}`` windows.

    Returns ``None`` (plain whole-song alignment) when absent or malformed.
    """
    if raw is None:
        return None
    if not isinstance(raw, list) or len(raw) != line_count:
        print("[sabia:LOG] Ignoring line timings: they don't match the lyric lines", flush=True)
        return None
    windows: list[tuple[float, float]] = []
    for window in raw:
        try:
            start, end = float(window["start"]), float(window["end"])
        except (TypeError, KeyError, ValueError):
            print("[sabia:LOG] Ignoring line timings: malformed window", flush=True)
            return None
        if not (math.isfinite(start) and math.isfinite(end)) or start < 0 or end <= start:
            print("[sabia:LOG] Ignoring line timings: invalid window", flush=True)
            return None
        windows.append((start, end))
    return windows


# Line times are moved only when that puts the lines on the vocals' entrances clearly
# (mean rise, in log level) and the times as given mostly miss them.
_FIT_FRAME_SECONDS = 0.05
_FIT_MIN_LINES = 10
_FIT_MIN_RISE = 1.0
_FIT_MAX_KEPT_SHARE = 0.5


def _vocal_entrances(audio):
    """How much the vocals rise around each frame: 0.4 s after it against 0.4 s before."""
    size, side = int(16000 * _FIT_FRAME_SECONDS), 8
    count = len(audio) // size
    level = np.sqrt(np.mean(audio[:count * size].reshape(count, size) ** 2, axis=1))
    floor = max(float(np.sqrt(np.mean(audio ** 2))) * 0.05, 1e-6)
    total = np.concatenate([[0.0], np.cumsum(np.log(np.maximum(level, floor)))])
    rise = np.zeros(count)
    middle = total[side:count - side]
    rise[side:count - side] = (total[2 * side:count] + total[:count - 2 * side] - 2 * middle) / side
    # A line start up to 0.15 s off still counts.
    return np.max([np.roll(np.maximum(rise, 0.0), shift) for shift in range(-3, 4)], axis=0)


def _fit_line_times(audio, windows: list[tuple[float, float]]) -> tuple[float, float]:
    """The ``(speed, offset)`` that fits line times made for another release of the song.

    Lyrics sites often serve the times of a release with a longer intro or a slightly
    different speed, and a word can never be right inside the wrong window. Returns
    ``(1.0, 0.0)`` when the times already fit or nothing fits clearly better.
    """
    if len(windows) < _FIT_MIN_LINES or len(audio) < 16000:
        return 1.0, 0.0
    entrances = _vocal_entrances(audio)
    starts = np.array([start for start, _ in windows])

    def rises(times):
        frames = np.round(times / _FIT_FRAME_SECONDS).astype(int)
        inside = (frames >= 0) & (frames < len(entrances))
        return np.where(inside, entrances[np.clip(frames, 0, len(entrances) - 1)], 0.0).mean(axis=-1)

    middle = starts.mean()
    shifts = np.arange(-30, 30.05, 0.1)
    best, speed, offset = 0.0, 1.0, 0.0
    for candidate in np.arange(0.97, 1.031, 0.002):
        found = rises((starts - middle) * candidate + middle + shifts[:, None])
        at = int(found.argmax())
        if found[at] > best:
            best, speed = float(found[at]), float(candidate)
            offset = float(shifts[at] + middle * (1 - candidate))
    if best < _FIT_MIN_RISE or rises(starts) > best * _FIT_MAX_KEPT_SHARE:
        return 1.0, 0.0
    print(
        f"[sabia:LOG] Line times are from another release: moved {(speed - 1) * starts[0] + offset:+.1f}s "
        f"at the first line and {(speed - 1) * starts[-1] + offset:+.1f}s at the last",
        flush=True,
    )
    return speed, offset


# A line whose vocals are below this share of the stem's own level was left out of the stem.
MUTE_LINE_LEVEL = 0.1


def _load_mix(mix_path: str | None, length: int):
    """The original song as ``length`` samples, or ``None`` when it cannot be read."""
    if not mix_path:
        return None

    import whisperx

    try:
        mix = whisperx.load_audio(mix_path)[:length]
    except RuntimeError as e:
        print(f"[sabia:LOG] Aligning on the vocal stem alone, the song could not be read: {e}", flush=True)
        return None
    return np.pad(mix, (0, length - len(mix)))


def _unmute_lines(audio, mix, windows: list[tuple[float, float]]):
    """The vocal stem with the original mix where a line is missing from it.

    The karaoke separator keeps only the lead voice, so choirs and answered lines
    end up in the instrumental and leave the aligner nothing to hear.
    """
    def level(samples) -> float:
        return float(np.sqrt(np.mean(samples ** 2))) if len(samples) else 0.0

    floor = level(audio) * MUTE_LINE_LEVEL
    spans = [slice(int(start * 16000), int(end * 16000)) for start, end in windows]
    mute = [span for span in spans if level(audio[span]) < floor]
    if not mute or mix is None:
        return audio

    sung = audio.copy()
    for span in mute:
        sung[span] = mix[span]
    print(f"[sabia:LOG] {len(mute)} lines are missing from the vocal stem: aligned on the original mix", flush=True)
    return sung


def _window_segments(
    texts: list[str], windows: list[tuple[float, float]], duration: float,
) -> list[dict]:
    """One alignment segment per non-empty line, spanning its padded window."""
    return [
        {
            "text": text,
            "start": max(0.0, start - WINDOW_LEAD_SECONDS),
            "end": min(duration, end + WINDOW_TRAIL_SECONDS),
        }
        for text, (start, end) in zip(texts, windows)
        if text
    ]


def _hold_words_in_window(words: list[dict], window_end: float) -> None:
    """Keep each word lit until the next one starts, and the line's last word
    until its LRC end.

    CTC aligners often end a word right after its onset, which makes the player
    drop a line long before it is sung out. Holds that cross a long vocal
    silence are cut back afterwards by :func:`_trim_words_to_vocals`.
    """
    for word, following in zip(words, words[1:]):
        word["end"] = round(max(word["end"], following["start"]), 3)
    if words:
        words[-1]["end"] = round(max(words[-1]["end"], window_end), 3)


def _chars_per_window_line(align_result: dict, counts: list[int]) -> list[list[dict]]:
    """Aligned chars of each line when every line was its own alignment segment.

    A segment the aligner could not place comes back with no words, so lines
    are matched to output segments one by one instead of slicing a flat char
    stream, which would shift every later line. ``counts`` is each line's
    alignment-char count; a line whose segment failed gets no chars.
    """
    segments = align_result.get("segments", [])
    lines: list[list[dict]] = []
    for index, count in enumerate(counts):
        chars = (
            _collect_aligned({"segments": [segments[index]]})[:count]
            if index < len(segments)
            else []
        )
        lines.append(chars)
    return lines


def _trim_words_to_vocals(segments: list[dict], audio) -> None:
    """Shrink words that span a long vocal silence to their longest sung part.

    Aligners fill instrumental breaks by stretching the neighbouring word across
    them (風 highlighted through a 40 s interlude). Words lying entirely inside a
    silence are left alone: there is no sung part to move them to.
    """
    gaps = silent_gaps(audio)
    if not gaps:
        return
    trimmed = 0
    for seg in segments:
        words = seg.get("words") or []
        for w in words:
            start, end = w.get("start"), w.get("end")
            if start is None or end is None:
                continue
            pieces: list[tuple[float, float]] = []
            cursor = start
            for g_start, g_end in gaps:
                if g_end <= cursor or g_start >= end:
                    continue
                if g_start > cursor:
                    pieces.append((cursor, g_start))
                cursor = max(cursor, g_end)
            if cursor < end:
                pieces.append((cursor, end))
            if not pieces or pieces == [(start, end)]:
                continue
            best_start, best_end = max(pieces, key=lambda p: p[1] - p[0])
            w["start"] = round(best_start, 3)
            w["end"] = round(best_end, 3)
            trimmed += 1
        if words:
            seg["start"] = words[0]["start"]
            seg["end"] = max(seg["start"], words[-1]["end"])
    if trimmed:
        print(f"[sabia:LOG] Trimmed {trimmed} words stretched over vocal silences", flush=True)


def _clamp_to_windows(
    segments: list[dict], windows: list[tuple[float, float]] | None, duration: float,
) -> int:
    """Keep every word inside its own line and return how many had to move.

    The first word may start ``CLAMP_EARLY_SECONDS`` before the line's timestamp
    and the last must end by the next line's timestamp (the end of the audio for
    the last line). Only runs when each segment is one lyric line with a window.
    """
    if windows is None:
        return 0
    if len(segments) != len(windows):
        print(
            f"[sabia:LOG] Line clamp skipped: {len(segments)} segments for {len(windows)} windows",
            flush=True,
        )
        return 0
    moved = 0
    last = len(segments) - 1
    for index, (seg, (line_start, line_end)) in enumerate(zip(segments, windows)):
        low = max(0.0, line_start - CLAMP_EARLY_SECONDS)
        high = max(low, duration if index == last else line_end)
        words = seg.get("words") or []
        changed = 0
        for w in words:
            start = min(max(w["start"], low), high)
            end = min(max(w["end"], start), high)
            if (start, end) != (w["start"], w["end"]):
                w["start"], w["end"] = round(start, 3), round(end, 3)
                changed += 1
        if words:
            seg["start"] = words[0]["start"]
            seg["end"] = max(seg["start"], words[-1]["end"])
        moved += changed
        shown = f"{words[0]['start']:.2f}-{words[-1]['end']:.2f}" if words else "no words"
        print(
            f"[sabia:LOG] Line {index + 1}/{len(segments)} window {line_start:.2f}-{line_end:.2f}: "
            f"{len(words)} words, {shown}"
            + (f", {changed} moved inside the line" if changed else ""),
            flush=True,
        )
    _end_lines_at_the_next(segments)
    return moved


def _end_lines_at_the_next(segments: list[dict]) -> None:
    """End a line where the same singer's next one starts, when that one came in a little early.

    A last word is held until its line's end, so an early next line overlaps it;
    saved and aligned again, both would drift further apart each time.
    """
    for seg, following in zip(segments, segments[1:]):
        words, after = seg.get("words"), following.get("words")
        if not words or not after or seg.get("voice") != following.get("voice"):
            continue
        start = after[0]["start"]
        if words[-1]["start"] < start < words[-1]["end"] <= start + 2 * CLAMP_EARLY_SECONDS + 0.01:
            words[-1]["end"] = seg["end"] = start


def _restore_instrumental(
    segments: list[dict], skipped: list[tuple[int, str, tuple[float, float]]], sung_lines: int,
) -> list[dict]:
    """Put the instrumental lines back, without words, at their original times."""
    if not skipped:
        return segments
    if len(segments) != sung_lines:
        print("[sabia:LOG] Instrumental lines not restored: the sung lines did not map one to one", flush=True)
        return segments
    restored = list(segments)
    for offset, (position, text, (start, end)) in enumerate(skipped):
        restored.insert(
            position + offset,
            {"text": text, "start": round(start, 3), "end": round(end, 3), "words": []},
        )
    return restored


# A line may start CLAMP_EARLY_SECONDS before the one above it ends.
_OVERLAP_TOLERANCE_SECS = CLAMP_EARLY_SECONDS + 0.05
_COMPRESSED_LINE_SECS = 0.3
_COMPRESSED_LINE_MIN_WORDS = 3
_STRETCHED_WORD_SECS = 10.0
_MAX_FLAGGED_LINES = 20


def check_alignment(
    segments: list[dict], audio, aligner: str, *,
    line_timed: bool, clamped: int, fallback: str | None = None,
) -> dict:
    """Report where the aligned words look wrong, without changing them.

    Objective facts only, in seconds on the vocal stem's clock: words that sit
    entirely inside a long vocal silence, words that start before the previous
    one ended, lines of several words squeezed into a fraction of a second, and
    words stretched over many seconds. ``flagged_lines`` are indexes into
    ``segments``; ``suspect`` is true when any check found something.
    """
    gaps = silent_gaps(audio)
    in_silence = overlaps = compressed = stretched = 0
    flagged: list[int] = []
    previous_end = None
    for index, seg in enumerate(segments):
        words = [w for w in seg.get("words") or [] if w.get("start") is not None and w.get("end") is not None]
        line_hits = 0
        backing = seg.get("voice") == "backing"  # sung over the lead line
        for w in words:
            if any(g_start <= w["start"] and w["end"] <= g_end for g_start, g_end in gaps):
                in_silence += 1
                line_hits += 1
            if not backing and previous_end is not None and w["start"] < previous_end - _OVERLAP_TOLERANCE_SECS:
                overlaps += 1
                line_hits += 1
            if w["end"] - w["start"] > _STRETCHED_WORD_SECS:
                stretched += 1
                line_hits += 1
            if not backing:
                previous_end = w["end"]
        if len(words) >= _COMPRESSED_LINE_MIN_WORDS and words[-1]["end"] - words[0]["start"] < _COMPRESSED_LINE_SECS:
            compressed += 1
            line_hits += 1
        if line_hits and len(flagged) < _MAX_FLAGGED_LINES:
            flagged.append(index)
    report = {
        "aligner": aligner,
        "line_timed": line_timed,
        "clamped_words": clamped,
        "fallback": fallback,
        "words_in_silence": in_silence,
        "overlapping_words": overlaps,
        "compressed_lines": compressed,
        "stretched_words": stretched,
        "flagged_lines": flagged,
        "suspect": bool(in_silence or overlaps or compressed or stretched),
    }
    print(f"[sabia:LOG] Alignment check: {report}", flush=True)
    return report


def _normalize(word: str) -> str:
    return re.sub(r"[^\w]", "", word).lower()


def _collect_aligned(align_result: dict) -> list[dict]:
    """Extract every aligned word in input-text order, including NaN-timestamp ones.

    WhisperX iterates input characters in order and groups them by a
    monotonically-increasing word index, so the resulting word list preserves
    lyric order. Words the CTC backtrack could not place are emitted without
    "start"/"end" keys (whisperx/alignment.py l.343-350); we keep those in the
    stream as None-timestamp entries so the line-mapper can treat them as
    missing rather than silently consuming a later occurrence's timestamp.
    """
    out: list[dict] = []
    for seg in align_result.get("segments", []):
        for w in seg.get("words", []):
            text = w.get("word", "").strip()
            if not text:
                continue
            out.append({
                "word": text,
                "norm": _normalize(text),
                "start": w.get("start"),
                "end": w.get("end"),
                "score": w.get("score"),
            })
    return out


def _map_chars_to_lines_cjk(
    align_result: dict,
    original_lines: list[str],
    line_token_pairs: list[list[tuple[str, str]]],
    line_spans: list[list[tuple[int, int, str]]],
    language: str,
    line_windows: list[tuple[float, float]] | None = None,
) -> list[dict]:
    """Map per-character whisperx timestamps onto fugashi/jieba tokens.

    ``line_token_pairs[i]`` is the per-token (display_surface,
    alignment_text) decomposition of ``original_lines[i]``. The aligner saw
    the concatenation of every alignment_text and emitted one timed entry
    per char in input order; we slice that stream per line by the line's
    total alignment-char count, then reattribute char timings onto tokens
    using each token's alignment-text length (which may differ from the
    surface length, e.g. when surface=kanji and alignment=hiragana).
    """
    aligned = _collect_aligned(align_result)
    timed_count = sum(1 for a in aligned if a["start"] is not None and a["end"] is not None)
    print(
        f"[sabia:LOG] CJK alignment: {len(aligned)} chars emitted "
        f"({timed_count} timed, {len(aligned) - timed_count} NaN)",
        flush=True,
    )

    segments: list[dict] = []
    cursor = 0
    skipped_empty = 0
    window_chars = (
        _chars_per_window_line(
            align_result, [sum(len(r) for _, r in pairs) for pairs in line_token_pairs],
        )
        if line_windows is not None
        else None
    )

    for index, (original, token_pairs, spans) in enumerate(
        zip(original_lines, line_token_pairs, line_spans)
    ):
        n = sum(len(r) for _, r in token_pairs)
        if n == 0:
            if line_windows is None:
                skipped_empty += 1
                continue
            # No kana or hanzi to align (an English line): keep it whole over its window.
            start, end = line_windows[index]
            segments.append({
                "text": original, "start": start, "end": end,
                "words": [{"word": original, "start": start, "end": end, "estimated": True}],
            })
            continue

        if window_chars is not None:
            slice_chars = window_chars[index]
        else:
            slice_chars = aligned[cursor:cursor + n]
            cursor += len(slice_chars)

        if not token_pairs:
            continue
        surfaces = [s for s, _ in token_pairs]
        lengths = [len(r) for _, r in token_pairs]

        fb_start = next((c["start"] for c in slice_chars if c["start"] is not None), None)
        fb_end = next((c["end"] for c in reversed(slice_chars) if c["end"] is not None), None)
        if line_windows is not None and (fb_start is None or fb_end is None):
            # Nothing in this line aligned: spread it over its LRC window.
            fb_start, fb_end = line_windows[index]

        entries = cjk.attribute_chars_to_tokens(
            surfaces, slice_chars,
            fallback_start=fb_start,
            fallback_end=fb_end,
            cleaned_lengths=lengths,
        )
        entries = cjk.merge_punct(entries)

        valid = [e for e in entries if e.get("start") is not None and e.get("end") is not None]
        if not valid:
            continue

        for e in valid:
            e["start"] = round(e["start"], 3)
            e["end"] = round(e["end"], 3)
            if e["end"] < e["start"]:
                e["end"] = e["start"]
            if "score" in e and e["score"] is not None:
                e["score"] = round(e["score"], 3)

        cjk.attach_reading(valid, language, line=original, spans=spans)
        if line_windows is not None:
            _hold_words_in_window(valid, line_windows[index][1])

        seg_start = valid[0]["start"]
        seg_end = valid[-1]["end"]
        if seg_end < seg_start:
            seg_end = seg_start

        segments.append({
            "text": original,
            "start": seg_start,
            "end": seg_end,
            "words": valid,
        })

    for i in range(1, len(segments)):
        prev = segments[i - 1]
        cur = segments[i]
        if cur["start"] < prev["end"]:
            cur["start"] = prev["end"]
            if cur["end"] < cur["start"]:
                cur["end"] = cur["start"]

    total_words = sum(len(s["words"]) for s in segments)
    print(
        f"[sabia:LOG] CJK lyrics alignment: {len(segments)} lines, "
        f"{total_words} tokens ({skipped_empty} empty lines skipped)",
        flush=True,
    )

    # Lines that came with times keep their own boundaries; the player wraps long ones.
    return segments if line_windows is not None else _split_long_segments(segments, joiner="")


def _split_long_segments(segments: list[dict], joiner: str = " ") -> list[dict]:
    MAX_WORDS_PER_LINE = 10
    out: list[dict] = []
    for seg in segments:
        words = seg["words"]
        if len(words) <= MAX_WORDS_PER_LINE:
            out.append(seg)
            continue
        for chunk in [words[i:i+MAX_WORDS_PER_LINE] for i in range(0, len(words), MAX_WORDS_PER_LINE)]:
            out.append({
                "text": joiner.join(w["word"] for w in chunk),
                "start": chunk[0]["start"],
                "end": chunk[-1]["end"],
                "words": chunk,
            })
    return out


def _align_lyrics_qwen(
    clean_lines: list[str],
    line_spans: list[list[tuple[int, int, str]]],
    audio,
    language: str,
    vocal_start: float,
    vocal_end: float,
    pre_align_cleanup=None,
    line_windows: list[tuple[float, float]] | None = None,
    mix=None,
) -> tuple[list[dict] | None, str]:
    """Align lyrics with Qwen3-ForcedAligner and map tokens back to lines.

    Without LRC windows, the whole vocal region is aligned in one pass against
    the newline-joined lyrics and the flat token stream is sliced onto lines.
    With windows, each line is aligned independently so a failed line cannot
    shift later ones. Returns ``(None, reason)`` on any qwen failure so the caller
    falls back to the wav2vec2 path.
    """
    import qwen_align

    if line_windows is not None:
        raw_segments = _window_segments(clean_lines, line_windows, len(audio) / 16000)
        for segment, (start, end) in zip(raw_segments, line_windows):
            segment["earliest"] = start - CLAMP_EARLY_SECONDS
            segment["latest"] = end
    else:
        full_text = "\n".join(clean_lines)
        raw_segments = [{"text": full_text, "start": vocal_start, "end": vocal_end}]
    try:
        result = qwen_align.qwen_align_with_cpu_fallback(
            raw_segments, audio, language, pre_align_cleanup,
            pad=(0.0, 0.0) if line_windows is not None else (
                qwen_align.SLICE_PAD_SECONDS, qwen_align.SLICE_PAD_SECONDS,
            ),
            mix=mix,
        )
    except qwen_align.QwenUnsupportedError as e:
        print(f"[sabia:LOG] Qwen aligner unsupported: {e}", flush=True)
        return None, f"unsupported: {e}"
    except Exception as e:
        print(f"[sabia:LOG] Qwen aligner failed: {e}", flush=True)
        return None, f"failed: {e}"

    segments = _map_qwen_units_to_lines(result, clean_lines, line_spans, language, line_windows)
    if not segments:
        return None, "returned no lines"

    total_words = sum(len(s["words"]) for s in segments)
    print(
        f"[sabia:LOG] Qwen lyrics alignment: {len(segments)} lines, {total_words} tokens",
        flush=True,
    )
    return segments, ""


def _lyrics_result(
    segments: list[dict],
    aligner: str,
    language: str,
    audio,
    line_windows: list[tuple[float, float]] | None,
    skipped: list,
    clean_lines: list[str],
    duration_secs: float,
    voices: list[str | None],
    fallback: str | None = None,
) -> dict:
    """Finish an alignment: clamp to line windows, trim to vocals, restore singers and instrumental lines."""
    if len(segments) == len(voices):
        for seg, voice in zip(segments, voices):
            if voice:
                seg["voice"] = voice
    clamped = _clamp_to_windows(segments, line_windows, duration_secs)
    _trim_words_to_vocals(segments, audio)
    segments = _restore_instrumental(segments, skipped, len(clean_lines))
    progress(90, f"Alignment complete: {len(segments)} segments, lang={language}")
    if segments:
        print(f"[sabia:LOG] First segment: '{segments[0]['text'][:100]}'", flush=True)
        print(f"[sabia:LOG] Last segment: '{segments[-1]['text'][:100]}'", flush=True)
    return {
        "language": language,
        "segments": segments,
        "source": "lyrics",
        "quality": check_alignment(
            segments, audio, aligner,
            line_timed=line_windows is not None, clamped=clamped, fallback=fallback,
        ),
    }


def _align_lyrics_sofa(
    clean_lines: list[str],
    line_spans: list[list[tuple[int, int, str]]],
    audio,
    language: str,
    line_windows: list[tuple[float, float]],
) -> tuple[list[dict] | None, str]:
    """Align each timed lyric line with SOFA and map its words back to the line.

    Returns ``(None, reason)`` on any SOFA failure so the caller falls back to Qwen.
    """
    import sofa_align

    line_token_pairs = None
    texts = clean_lines
    if cjk.is_cjk(language):
        line_token_pairs = [
            cjk.tokenize_for_alignment(line, language, spans)
            for line, spans in zip(clean_lines, line_spans)
        ]
        texts = ["".join(r for _, r in toks) for toks in line_token_pairs]

    raw_segments = _window_segments(texts, line_windows, len(audio) / 16000)
    try:
        result = sofa_align.sofa_align(raw_segments, audio, language)
    except sofa_align.SofaUnsupportedError as e:
        print(f"[sabia:LOG] SOFA aligner unsupported: {e}", flush=True)
        return None, f"unsupported: {e}"
    except Exception as e:
        print(f"[sabia:LOG] SOFA aligner failed: {e}", flush=True)
        return None, f"failed: {e}"

    if not result["word_segments"]:
        return None, "returned no words"

    if line_token_pairs is not None:
        segments = _map_chars_to_lines_cjk(
            result, clean_lines, line_token_pairs, line_spans, language, line_windows,
        )
    else:
        segments = _map_words_to_lines(result, clean_lines, line_spans, language, line_windows)
    if not segments:
        return None, "returned no lines"
    return segments, ""


def _map_qwen_units_to_lines(
    align_result: dict,
    clean_lines: list[str],
    line_spans: list[list[tuple[int, int, str]]],
    language: str,
    line_windows: list[tuple[float, float]] | None = None,
) -> list[dict]:
    """Map Qwen's timed-token stream onto lyric lines.

    With LRC windows, output segments map directly to their source lines.
    Otherwise, token surfaces concatenate to each line's kept content, so a
    running kept-char counter attributes tokens without normalized-text matching.
    Readings are attached per line for CJK/Korean.

    Qwen's tokenizer can merge the last word of a line with the first of the next
    (金の塔 / 北の丘 -> "塔北"), so such units are split at the line boundary
    first, and the counter is cumulative so any leftover mismatch stays local
    instead of shifting every following line.
    """
    line_lens = [cjk.qwen_kept_len(line) for line in clean_lines]
    window_units = (
        [
            _collect_aligned({"segments": [segment]})
            for segment in align_result.get("segments", [])
        ]
        if line_windows is not None
        else None
    )
    units = (
        []
        if window_units is not None
        else _split_units_at_boundaries(
            _collect_aligned(align_result),
            set(itertools.accumulate(line_lens)),
        )
    )
    segments: list[dict] = []
    cursor = 0
    consumed = 0
    target = 0

    for index, (line_text, spans, need) in enumerate(zip(clean_lines, line_spans, line_lens)):
        if need == 0:
            continue
        target += need

        if window_units is not None:
            taken = window_units[index] if index < len(window_units) else []
        else:
            taken: list[dict] = []
            while cursor < len(units) and consumed < target:
                u = units[cursor]
                cursor += 1
                taken.append(u)
                consumed += cjk.qwen_kept_len(u["word"])

        words: list[dict] = []
        for u in taken:
            if u["start"] is None or u["end"] is None:
                continue
            entry = {"word": u["word"], "start": round(u["start"], 3), "end": round(u["end"], 3)}
            if entry["end"] < entry["start"]:
                entry["end"] = entry["start"]
            if u["score"] is not None:
                entry["score"] = round(u["score"], 3)
            words.append(entry)

        if not words and line_windows is not None:
            start, end = line_windows[index]
            words = [{"word": line_text, "start": start, "end": end, "estimated": True}]
        if not words:
            continue

        words = _restore_line_text(words, line_text, spaced=not cjk.is_cjk(language))
        if cjk.is_supported_lang(language) or spans:
            cjk.attach_reading(words, language, line=line_text, spans=spans)
        if line_windows is not None:
            _hold_words_in_window(words, line_windows[index][1])

        seg_start = words[0]["start"]
        seg_end = words[-1]["end"]
        if seg_end < seg_start:
            seg_end = seg_start

        segments.append({
            "text": line_text,
            "start": seg_start,
            "end": seg_end,
            "words": words,
        })

    for i in range(1, len(segments)):
        prev = segments[i - 1]
        cur = segments[i]
        if cur["start"] < prev["end"]:
            cur["start"] = prev["end"]
            if cur["end"] < cur["start"]:
                cur["end"] = cur["start"]

    joiner = "" if cjk.is_cjk(language) else " "
    return segments if line_windows is not None else _split_long_segments(segments, joiner=joiner)


def _restore_line_text(words: list[dict], line: str, spaced: bool) -> list[dict]:
    """Give the words back what the Qwen tokenizer dropped from ``line``.

    It strips punctuation and hyphens (guarda-chuva -> guardachuva) and splits
    Korean words into stem and particle (사랑|은). The kept characters still add up
    to the line, so each token maps to a slice of it; in ``spaced`` scripts the
    pieces of one written word become one word again. Words that do not add up to
    the line are returned as they are.
    """
    kept = [i for i, ch in enumerate(line) if cjk.qwen_kept_len(ch)]
    sizes = [cjk.qwen_kept_len(w["word"]) for w in words]
    if not all(sizes) or sum(sizes) != len(kept):
        return words

    out: list[dict] = []
    start = used = 0
    glued = False
    for w, size in zip(words, sizes):
        used += size
        last = kept[used - 1] + 1
        gap = line[last:kept[used]] if used < len(kept) else ""
        # Closing punctuation stays with this word, an opening bracket goes to the next.
        cut = next(
            (i for i, ch in enumerate(gap) if ch.isspace() or unicodedata.category(ch) in ("Ps", "Pi")),
            len(gap),
        )
        stop = last + cut if used < len(kept) else len(line)
        text = line[start:stop].strip()
        if glued:
            out[-1]["word"] += text
            out[-1]["end"] = w["end"]
        else:
            out.append({**w, "word": text})
        glued = spaced and not any(ch.isspace() for ch in gap)
        start = stop
    return out


def _split_units_at_boundaries(units: list[dict], boundaries: set[int]) -> list[dict]:
    """Split units whose kept chars straddle a cumulative line boundary.

    Each piece keeps its share of the unit's time span, proportional to its
    kept-char count.
    """
    out: list[dict] = []
    consumed = 0
    for u in units:
        n = cjk.qwen_kept_len(u["word"])
        cuts = sorted(b - consumed for b in boundaries if consumed < b < consumed + n)
        consumed += n
        if not cuts:
            out.append(u)
            continue

        pieces: list[str] = []
        current = ""
        kept = 0
        for ch in u["word"]:
            current += ch
            kept += cjk.qwen_kept_len(ch)
            if cuts and kept == cuts[0]:
                pieces.append(current)
                current = ""
                cuts.pop(0)
        if current:
            pieces.append(current)

        timed = u["start"] is not None and u["end"] is not None
        offset = 0
        for piece in pieces:
            k = cjk.qwen_kept_len(piece)
            part = dict(u, word=piece, norm=_normalize(piece))
            if timed:
                span = u["end"] - u["start"]
                part["start"] = u["start"] + span * offset / n
                part["end"] = u["start"] + span * (offset + k) / n
            offset += k
            out.append(part)
    return out


def _map_words_to_lines(
    align_result: dict,
    clean_lines: list[str],
    line_spans: list[list[tuple[int, int, str]]],
    language: str,
    line_windows: list[tuple[float, float]] | None = None,
) -> list[dict]:
    """Map aligned word timestamps back to original lyric lines.

    Without LRC windows, walks the aligned stream with a single forward cursor
    and bounded lookahead. With windows, each line only searches its own output
    segment so a failed line cannot consume a later line's timestamps.
    """
    aligned = _collect_aligned(align_result)
    timed_count = sum(1 for a in aligned if a["start"] is not None and a["end"] is not None)
    print(
        f"[sabia:LOG] Final alignment: {len(aligned)} words emitted "
        f"({timed_count} timed, {len(aligned) - timed_count} NaN)",
        flush=True,
    )

    LOOKAHEAD = 6
    ai = 0
    window_words = (
        [
            _collect_aligned({"segments": [segment]})
            for segment in align_result.get("segments", [])
        ]
        if line_windows is not None
        else None
    )
    segments = []
    missed_lyric_words = 0
    interpolated_drops = 0

    for index, (line_text, spans) in enumerate(zip(clean_lines, line_spans)):
        candidates = (
            window_words[index]
            if window_words is not None and index < len(window_words)
            else ([] if window_words is not None else aligned)
        )
        line_ai = 0 if window_words is not None else ai
        word_entries = []
        for word_text in line_text.split():
            target = _normalize(word_text)
            matched = -1
            if target:
                limit = min(line_ai + LOOKAHEAD, len(candidates))
                for k in range(line_ai, limit):
                    if candidates[k]["norm"] == target:
                        matched = k
                        break

            if matched >= 0:
                a = candidates[matched]
                line_ai = matched + 1
                if a["start"] is not None and a["end"] is not None:
                    entry = {
                        "word": word_text,
                        "start": round(a["start"], 3),
                        "end": round(a["end"], 3),
                    }
                    if a["score"] is not None:
                        entry["score"] = round(a["score"], 3)
                else:
                    entry = {"word": word_text, "start": None, "end": None, "estimated": True}
                    interpolated_drops += 1
            else:
                entry = {"word": word_text, "start": None, "end": None, "estimated": True}
                missed_lyric_words += 1
            word_entries.append(entry)

        if window_words is None:
            ai = line_ai
        _interpolate_missing(word_entries)

        valid_words = [e for e in word_entries if e["start"] is not None]
        if not valid_words and line_windows is not None:
            # Nothing in this line aligned: keep it as one token over its window.
            start, end = line_windows[index]
            valid_words = [{"word": line_text, "start": start, "end": end, "estimated": True}]
        if not valid_words:
            continue
        if cjk.is_supported_lang(language) or spans:
            cjk.attach_reading(valid_words, language, line=line_text, spans=spans)
        if line_windows is not None:
            _hold_words_in_window(valid_words, line_windows[index][1])

        seg_start = valid_words[0]["start"]
        seg_end = valid_words[-1]["end"]
        if seg_end < seg_start:
            seg_end = seg_start

        segments.append({
            "text": line_text,
            "start": seg_start,
            "end": seg_end,
            "words": valid_words,
        })

    for i in range(1, len(segments)):
        prev = segments[i - 1]
        cur = segments[i]
        if cur["start"] < prev["end"]:
            cur["start"] = prev["end"]
            if cur["end"] < cur["start"]:
                cur["end"] = cur["start"]

    total_words = sum(len(s["words"]) for s in segments)
    print(
        f"[sabia:LOG] Lyrics alignment: {len(segments)} lines preserved, "
        f"{total_words} words ({interpolated_drops} interpolated from NaN, "
        f"{missed_lyric_words} unmatched lyric words)",
        flush=True,
    )

    return segments if line_windows is not None else _split_long_segments(segments, joiner=" ")


def _interpolate_missing(word_entries: list[dict]):
    """Fill in timestamps for words the aligner couldn't place, using neighbors."""
    unset = [i for i, e in enumerate(word_entries) if e["start"] is None]
    set_entries = [e for e in word_entries if e["start"] is not None]

    if not unset or not set_entries:
        return

    for ui in unset:
        prev_end = set_entries[0]["start"]
        next_start = set_entries[-1]["end"]
        for j in range(ui - 1, -1, -1):
            if word_entries[j]["start"] is not None:
                prev_end = word_entries[j]["end"]
                break
        for j in range(ui + 1, len(word_entries)):
            if word_entries[j]["start"] is not None:
                next_start = word_entries[j]["start"]
                break
        mid = (prev_end + next_start) / 2
        word_entries[ui]["start"] = round(prev_end, 3)
        word_entries[ui]["end"] = round(mid, 3)
