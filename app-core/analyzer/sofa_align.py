"""Forced alignment via SOFA (Singing-Oriented Forced Aligner).

An alternative to the Qwen / wav2vec2 aligners for sung English and Japanese
lyrics. SOFA is a research repository, not a library, and pins numpy/librosa/
pandas versions that clash with the main environment, so it runs in its own
virtualenv through its ``infer.py`` CLI. Everything it needs is provisioned on
first use under ``<models>/sofa``: the SOFA source at a pinned commit, the venv,
and, per language, a checkpoint (and dictionary) verified against pinned SHA-256s.

Each input segment (one lyric line window) is cut from the vocal stem, written
as a 44.1 kHz mono wav next to a ``.lab`` transcript, and aligned in a single
SOFA run.

- English: the transcript is the lyric words; the dictionary is generated with
  g2p_en (CMUdict plus a neural fallback). One output entry per word.
- Japanese: the transcript is the line's hiragana reading split into morae
  (``kya``, ``N``, ``cl``…) that the checkpoint's dictionary maps to phonemes.
  The input text is the per-character hiragana string of the CJK path, and one
  output entry per input character is returned, with each mora's time shared by
  the characters that spell it, so the CJK token mapper can be reused as is.

The output mirrors whisperx / qwen_align:
``{"segments": [{text,start,end,words:[{word,start,end}]}], "word_segments": [...]}``.

Both checkpoints are released for non-commercial use only: SynthGT under
CC-BY-NC-SA-4.0, Japanese Test2_Plus with "Commercial Use: Not Approved".
"""

import hashlib
import os
import re
import shutil
import subprocess
import sys
import tempfile
import urllib.request
import zipfile
from pathlib import Path
from typing import NamedTuple

import numpy as np
import soundfile
import torch
import torchaudio

SAMPLE_RATE = 16000
SOFA_SAMPLE_RATE = 44100

SOFA_COMMIT = "9549c6a86d16019c817eefe4bb8183405da524cc"
SOFA_SOURCE_URL = f"https://github.com/qiuqiao/SOFA/archive/{SOFA_COMMIT}.zip"

# SOFA's own requirements.txt pins numpy~=1.24 and pandas~=2.0, which have no
# wheels for the Python 3.12 used on macOS, so the bounds are loosened.
SOFA_PACKAGES = [
    # torchaudio 2.9+ loads audio through torchcodec, which SOFA does not install.
    "torch<2.9", "torchaudio<2.9", "soundfile", "lightning>=2.0.0", "einops", "click",
    "h5py", "librosa<0.10", "numpy<2", "pandas<3", "pyyaml", "textgrid", "tqdm",
    "matplotlib", "chardet", "numba", "tensorboard", "tensorboardX", "g2p_en",
    "setuptools<81",  # librosa<0.10 imports pkg_resources
]


class Model(NamedTuple):
    ckpt_url: str
    ckpt_sha256: str
    dictionary_url: str | None = None
    dictionary_sha256: str | None = None


MODELS = {
    "en": Model(
        "https://huggingface.co/Silasimo/SOFA-SynthGT/resolve/"
        "b4e889bcb5c836fc9a0c219eb8c70c609d47ea73/SynthGT.ckpt",
        "bcf551ab629e420d1754adc35b51f3039d0e3532ce18c05b1e9819069a2045c5",
    ),
    "ja": Model(
        "https://github.com/Greenleaf2001/SOFA_Models/releases/download/"
        "JPN_Test2_Plus/step.100000.ckpt",
        "fb6eda2267bbc83829ce7be8e6cea404c972cd5d23a23553e86fc7ab6f952984",
        "https://github.com/Greenleaf2001/SOFA_Models/releases/download/"
        "JPN_Test2_Plus/japanese-extension-sofa.txt",
        "eddd27ae634afb3840274f308732a546f4a463c86eb35e7c1e2d7ef0a1b768fb",
    ),
}

SUPPORTED_LANGS = frozenset(MODELS)

# The aligner is trained on short phrases; a longer slice is not a lyric line.
MAX_SEGMENT_SECONDS = 60.0

_MIN_SAMPLES = 400
_HTK_TICKS_PER_SECOND = 1e7

# SOFA's rmvpe front end leaves its mel basis on the CPU while Lightning picks MPS
# on Apple Silicon, which crashes. infer.py has no device flag, so MPS is hidden
# from it and it runs on CUDA or CPU.
_INFER_ON_CUDA_OR_CPU = (
    "import runpy, sys, torch; torch.backends.mps.is_available = lambda: False; "
    "sys.argv[0] = 'infer.py'; runpy.run_path('infer.py', run_name='__main__')"
)


class SofaUnsupportedError(Exception):
    """Raised when SOFA cannot handle the request. Callers fall back to another aligner."""


def is_supported(language: str) -> bool:
    return language in SUPPORTED_LANGS


def _root() -> Path:
    return Path(os.environ.get("HF_HOME", Path.home() / ".cache")).parent / "sofa"


def _venv_python(venv: Path) -> Path:
    return venv / ("Scripts/python.exe" if os.name == "nt" else "bin/python")


def _run(cmd: list, **kwargs) -> None:
    result = subprocess.run(
        [str(c) for c in cmd], capture_output=True, text=True, encoding="utf-8",
        errors="replace", **kwargs,
    )
    if result.returncode != 0:
        tail = (result.stderr or result.stdout).strip().splitlines()[-8:]
        raise RuntimeError(f"{Path(str(cmd[0])).name} failed: {' | '.join(tail)}")


def _download(url: str, dest: Path, sha256: str | None = None) -> None:
    """Download ``url`` to ``dest``; the file only appears once its checksum matches."""
    part = dest.with_name(dest.name + ".part")
    digest = hashlib.sha256()
    with urllib.request.urlopen(url, timeout=60) as response, open(part, "wb") as out:
        while chunk := response.read(1 << 20):
            digest.update(chunk)
            out.write(chunk)
    if sha256 and digest.hexdigest() != sha256:
        part.unlink(missing_ok=True)
        raise RuntimeError(f"checksum mismatch for {dest.name}")
    part.replace(dest)


def _ensure_runtime() -> tuple[Path, Path]:
    """Return ``(venv python, SOFA source dir)``, provisioning on first use."""
    root = _root()
    repo = root / "SOFA"
    venv = root / "venv"
    ready = root / f".ready-{SOFA_COMMIT[:8]}"
    python = _venv_python(venv)
    if ready.is_file():
        return python, repo

    print("[sabia:LOG] Setting up SOFA aligner (first use)", flush=True)
    for stale in (repo, venv):
        shutil.rmtree(stale, ignore_errors=True)
    root.mkdir(parents=True, exist_ok=True)

    archive = root / "sofa.zip"
    _download(SOFA_SOURCE_URL, archive)
    with zipfile.ZipFile(archive) as z:
        z.extractall(root)
    archive.unlink()
    (root / f"SOFA-{SOFA_COMMIT}").rename(repo)

    uv = Path(__file__).resolve().parent.parent / ("uv.exe" if os.name == "nt" else "uv")
    _run([uv, "venv", venv, "--python", sys.executable])
    _run([uv, "pip", "install", "--python", python, *SOFA_PACKAGES])

    ready.write_text("ok")
    return python, repo


def _ensure_model(language: str) -> tuple[Path, Path | None]:
    """Return ``(checkpoint, dictionary or None)`` for ``language``, downloading what is missing."""
    model = MODELS[language]
    folder = _root() / language
    folder.mkdir(parents=True, exist_ok=True)
    ckpt = folder / "model.ckpt"
    if not ckpt.is_file():
        print(f"[sabia:LOG] Downloading SOFA '{language}' checkpoint", flush=True)
        _download(model.ckpt_url, ckpt, model.ckpt_sha256)
    if model.dictionary_url is None:
        return ckpt, None
    dictionary = folder / "dictionary.txt"
    if not dictionary.is_file():
        _download(model.dictionary_url, dictionary, model.dictionary_sha256)
    return ckpt, dictionary


def _word_key(token: str) -> str:
    """English dictionary key for a lyric token: lowercase letters and inner apostrophes."""
    return re.sub(r"[^a-z']", "", token.lower()).strip("'")


# Japanese morae, spelled the way the Test2_Plus dictionary keys them.
_MORA_ROWS = {
    "a i u e o": "あいうえお", "ka ki ku ke ko": "かきくけこ", "ga gi gu ge go": "がぎぐげご",
    "sa shi su se so": "さしすせそ", "za ji zu ze zo": "ざじずぜぞ",
    "ta chi tsu te to": "たちつてと", "da ji zu de do": "だぢづでど",
    "na ni nu ne no": "なにぬねの", "ha hi fu he ho": "はひふへほ",
    "ba bi bu be bo": "ばびぶべぼ", "pa pi pu pe po": "ぱぴぷぺぽ",
    "ma mi mu me mo": "まみむめも", "ya yu yo": "やゆよ", "ra ri ru re ro": "らりるれろ",
    # を is sung as a plain "o"; ゐ and ゑ as "i" and "e".
    "wa i e o": "わゐゑを", "N cl vu": "んっゔ",
}
_MORA = {ch: key for keys, chars in _MORA_ROWS.items() for key, ch in zip(keys.split(), chars)}
_SMALL_TO_FULL = str.maketrans("ぁぃぅぇぉゃゅょゎ", "あいうえおやゆよわ")

# Base kana + small kana -> mora (きゃ -> kya, しゃ -> sha, ふぁ -> fa, てぃ -> ti).
_COMBO: dict[str, str] = {}
for _base, _prefix in {
    "き": "ky", "ぎ": "gy", "し": "sh", "じ": "j", "ぢ": "j", "ち": "ch", "に": "ny",
    "ひ": "hy", "び": "by", "ぴ": "py", "み": "my", "り": "ry", "て": "ty", "で": "dy",
}.items():
    for _small, _vowel in zip("ゃゅょぇ", "auoe"):
        _COMBO[_base + _small] = _prefix + _vowel
for _base, _prefix in {
    "ふ": "f", "ゔ": "v", "う": "w", "つ": "ts", "て": "t", "で": "d", "と": "t", "ど": "d",
    "い": "y",
}.items():
    for _small, _vowel in zip("ぁぃぅぇぉ", "aiueo"):
        _COMBO[_base + _small] = _prefix + _vowel


def _to_morae(text: str) -> list[tuple[str, str | None]]:
    """Split a hiragana string into ``(surface, mora key)`` units.

    A character that is not kana, or a long-vowel mark with no vowel to extend,
    becomes a unit with no key; it keeps its place so callers can count characters.
    """
    units: list[tuple[str, str | None]] = []
    previous: str | None = None
    i = 0
    while i < len(text):
        pair = text[i:i + 2]
        if pair in _COMBO:
            surface, key = pair, _COMBO[pair]
        elif text[i] == "ー":
            surface = "ー"
            key = previous[-1] if previous and previous[-1] in "aiueo" else None
        else:
            surface = text[i]
            key = _MORA.get(surface.translate(_SMALL_TO_FULL))
        units.append((surface, key))
        previous = key
        i += len(surface)
    return units


def sofa_align(
    raw_segments, audio, language: str,
    pad: tuple[float, float] = (0.0, 0.0),
) -> dict:
    """Align ``raw_segments`` (``{"text", "start", "end"}``) to 16 kHz mono ``audio``.

    One output segment per input segment; a segment SOFA could not place comes back
    with no words. Raises :class:`SofaUnsupportedError` or the underlying error so
    the caller can fall back to another aligner.
    """
    if language not in SUPPORTED_LANGS:
        raise SofaUnsupportedError(f"language '{language}' not supported by SOFA")

    audio_np = (
        audio.detach().cpu().numpy() if torch.is_tensor(audio) else np.asarray(audio)
    ).astype(np.float32, copy=False)
    total_seconds = len(audio_np) / SAMPLE_RATE

    prepared: dict[int, dict] = {}
    for i, seg in enumerate(raw_segments):
        text = seg.get("text") or ""
        units = (
            _to_morae(text) if language == "ja"
            else [(t, _word_key(t) or None) for t in text.split()]
        )
        start = max(0.0, float(seg.get("start", 0.0)) - pad[0])
        end = min(total_seconds, float(seg.get("end", total_seconds)) + pad[1])
        if not any(k for _, k in units) or end <= start:
            continue
        if end - start > MAX_SEGMENT_SECONDS:
            raise SofaUnsupportedError(f"segment spans {end - start:.0f}s, too long for SOFA")
        arr = audio_np[int(start * SAMPLE_RATE):int(end * SAMPLE_RATE)]
        if len(arr) < _MIN_SAMPLES:
            continue
        prepared[i] = {"arr": arr, "units": units, "offset": start}

    words_by_segment: dict[int, list[dict]] = {}
    if prepared:
        python, repo = _ensure_runtime()
        ckpt, dictionary = _ensure_model(language)
        with tempfile.TemporaryDirectory(prefix="sabia-sofa-") as tmp_name:
            tmp = Path(tmp_name)
            if dictionary is None:
                dictionary = tmp / "dictionary.txt"
                valid = _build_dictionary(python, tmp, dictionary, prepared)
            else:
                valid = _dictionary_keys(dictionary)

            for prep in prepared.values():
                prep["units"] = [(s, k if k in valid else None) for s, k in prep["units"]]
            prepared = {i: p for i, p in prepared.items() if any(k for _, k in p["units"])}

            for i, prep in prepared.items():
                wav = torchaudio.functional.resample(
                    torch.from_numpy(prep["arr"]), SAMPLE_RATE, SOFA_SAMPLE_RATE,
                )
                soundfile.write(tmp / f"{i:05d}.wav", wav.numpy(), SOFA_SAMPLE_RATE)
                (tmp / f"{i:05d}.lab").write_text(
                    " ".join(k for _, k in prep["units"] if k), encoding="utf-8",
                )

            if prepared:
                _run(
                    [python, "-c", _INFER_ON_CUDA_OR_CPU, "--ckpt", ckpt, "--folder", tmp,
                     "--dictionary", dictionary, "--out_formats", "htk"],
                    cwd=repo, env={**os.environ, "PYTHONIOENCODING": "utf-8"},
                )
            for i, prep in prepared.items():
                words_by_segment[i] = _read_words(
                    tmp / "htk" / "words" / f"{i:05d}.lab", prep, per_char=language == "ja",
                )

    aligned_segments = []
    word_segments: list[dict] = []
    for i, seg in enumerate(raw_segments):
        words = words_by_segment.get(i, [])
        timed = [w for w in words if w["start"] is not None]
        out_seg = {
            "text": seg.get("text", ""),
            "start": timed[0]["start"] if timed else seg.get("start"),
            "end": timed[-1]["end"] if timed else seg.get("end"),
            "words": words,
        }
        word_segments.extend(timed)
        aligned_segments.append(out_seg)

    print(
        f"[sabia:LOG] SOFA alignment: {len(words_by_segment)}/{len(raw_segments)} segments "
        f"aligned, {len(word_segments)} {'characters' if language == 'ja' else 'words'}",
        flush=True,
    )
    return {"segments": aligned_segments, "word_segments": word_segments}


def _dictionary_keys(dictionary: Path) -> set[str]:
    with open(dictionary, encoding="utf-8") as f:
        return {line.split("\t")[0] for line in f if line.strip()}


def _build_dictionary(
    python: Path, tmp: Path, dictionary: Path, prepared: dict[int, dict],
) -> set[str]:
    """Write an English ``dictionary`` for every lyric word and return the words it covers."""
    keys = sorted({k for p in prepared.values() for _, k in p["units"] if k})
    (tmp / "words.txt").write_text("\n".join(keys), encoding="utf-8")
    _run([
        python, Path(__file__).resolve().parent / "sofa_g2p.py", tmp / "words.txt", dictionary,
    ])
    return _dictionary_keys(dictionary)


def _read_words(path: Path, prep: dict, per_char: bool) -> list[dict]:
    """Read SOFA's word labels (``start end word`` in 100 ns ticks) onto the lyric units.

    Silence labels (SP, AP) are skipped; the rest come back in input order, so they are
    paired with the keyed units by position. A count mismatch means SOFA dropped words;
    the segment is left unaligned rather than risk attaching times to the wrong words.

    English returns one entry per aligned word. Japanese returns one per input
    character: a mora's time is shared equally by the characters that spell it, and
    characters without a mora come back untimed.
    """
    if not path.is_file():
        return []
    rows = [line.split() for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]
    labels = [(int(a), int(b)) for a, b, word in rows if word not in ("SP", "AP")]
    keyed = [u for u in prep["units"] if u[1]]
    if len(labels) != len(keyed):
        print(
            f"[sabia:LOG] SOFA returned {len(labels)} words for {len(keyed)}; "
            "segment left unaligned",
            flush=True,
        )
        return []

    spans = iter(labels)
    words: list[dict] = []
    for surface, key in prep["units"]:
        span = next(spans) if key else None
        if span is None and not per_char:
            continue
        start, end = (
            (span[0] / _HTK_TICKS_PER_SECOND + prep["offset"],
             span[1] / _HTK_TICKS_PER_SECOND + prep["offset"])
            if span else (None, None)
        )
        pieces = list(surface) if per_char else [surface]
        for j, piece in enumerate(pieces):
            if start is None:
                words.append({"word": piece, "start": None, "end": None})
                continue
            step = (end - start) / len(pieces)
            words.append({
                "word": piece,
                "start": round(start + j * step, 3),
                "end": round(start + (j + 1) * step, 3),
            })
    return words
