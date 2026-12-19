"""Forced alignment via SOFA (Singing-Oriented Forced Aligner).

An alternative to the Qwen / wav2vec2 aligners for sung English lyrics. SOFA is
a research repository, not a library, and pins numpy/librosa/pandas versions that
clash with the main environment, so it runs in its own virtualenv through its
``infer.py`` CLI. Everything it needs is provisioned on first use under
``<models>/sofa``: the SOFA source at a pinned commit, the venv, and the
SynthGT checkpoint verified against a pinned SHA-256.

Each input segment (one lyric line window) is cut from the vocal stem, written
as a 44.1 kHz mono wav next to a ``.lab`` transcript, and aligned in a single
SOFA run. The output mirrors whisperx / qwen_align:
``{"segments": [{text,start,end,words:[{word,start,end}]}], "word_segments": [...]}``.

The checkpoint is licensed CC-BY-NC-SA-4.0 (non-commercial).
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

import numpy as np
import soundfile
import torch
import torchaudio

SAMPLE_RATE = 16000
SOFA_SAMPLE_RATE = 44100

SOFA_COMMIT = "9549c6a86d16019c817eefe4bb8183405da524cc"
SOFA_SOURCE_URL = f"https://github.com/qiuqiao/SOFA/archive/{SOFA_COMMIT}.zip"
CKPT_URL = (
    "https://huggingface.co/Silasimo/SOFA-SynthGT/resolve/"
    "b4e889bcb5c836fc9a0c219eb8c70c609d47ea73/SynthGT.ckpt"
)
CKPT_SHA256 = "bcf551ab629e420d1754adc35b51f3039d0e3532ce18c05b1e9819069a2045c5"

# SOFA's own requirements.txt pins numpy~=1.24 and pandas~=2.0, which have no
# wheels for the Python 3.12 used on macOS, so the bounds are loosened.
SOFA_PACKAGES = [
    # torchaudio 2.9+ loads audio through torchcodec, which SOFA does not install.
    "torch<2.9", "torchaudio<2.9", "soundfile", "lightning>=2.0.0", "einops", "click", "h5py",
    "librosa<0.10", "numpy<2", "pandas<3", "pyyaml", "textgrid", "tqdm",
    "matplotlib", "chardet", "numba", "tensorboard", "tensorboardX", "g2p_en",
    "setuptools<81",  # librosa<0.10 imports pkg_resources
]

SUPPORTED_LANGS = frozenset({"en"})

# The aligner is trained on short phrases; a longer slice is not a lyric line.
MAX_SEGMENT_SECONDS = 60.0

_MIN_SAMPLES = 400

# SOFA's rmvpe front end leaves its mel basis on the CPU while Lightning picks MPS
# on Apple Silicon, which crashes. infer.py has no device flag, so MPS is hidden
# from it and it runs on CUDA or CPU.
_INFER_ON_CUDA_OR_CPU = (
    "import runpy, sys, torch; torch.backends.mps.is_available = lambda: False; "
    "sys.argv[0] = 'infer.py'; runpy.run_path('infer.py', run_name='__main__')"
)
_HTK_TICKS_PER_SECOND = 1e7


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
    digest = hashlib.sha256()
    with urllib.request.urlopen(url, timeout=60) as response, open(dest, "wb") as out:
        while chunk := response.read(1 << 20):
            digest.update(chunk)
            out.write(chunk)
    if sha256 and digest.hexdigest() != sha256:
        dest.unlink(missing_ok=True)
        raise RuntimeError(f"checksum mismatch for {dest.name}")


def _ensure_runtime() -> tuple[Path, Path, Path]:
    """Return ``(venv python, SOFA source dir, checkpoint)``, provisioning on first use."""
    root = _root()
    repo = root / "SOFA"
    venv = root / "venv"
    ckpt = root / "SynthGT.ckpt"
    ready = root / f".ready-{SOFA_COMMIT[:8]}"
    python = _venv_python(venv)
    if ready.is_file():
        return python, repo, ckpt

    print("[sabia:LOG] Setting up SOFA aligner (first use)", flush=True)
    shutil.rmtree(root, ignore_errors=True)
    root.mkdir(parents=True)

    archive = root / "sofa.zip"
    _download(SOFA_SOURCE_URL, archive)
    with zipfile.ZipFile(archive) as z:
        z.extractall(root)
    archive.unlink()
    (root / f"SOFA-{SOFA_COMMIT}").rename(repo)

    uv = Path(__file__).resolve().parent.parent / ("uv.exe" if os.name == "nt" else "uv")
    _run([uv, "venv", venv, "--python", sys.executable])
    _run([uv, "pip", "install", "--python", python, *SOFA_PACKAGES])

    _download(CKPT_URL, ckpt, CKPT_SHA256)
    ready.write_text("ok")
    return python, repo, ckpt


def _word_key(token: str) -> str:
    """Dictionary key for a lyric token: lowercase letters and inner apostrophes."""
    return re.sub(r"[^a-z']", "", token.lower()).strip("'")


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
        tokens = [(t, k) for t in (seg.get("text") or "").split() if (k := _word_key(t))]
        start = max(0.0, float(seg.get("start", 0.0)) - pad[0])
        end = min(total_seconds, float(seg.get("end", total_seconds)) + pad[1])
        if not tokens or end <= start:
            continue
        if end - start > MAX_SEGMENT_SECONDS:
            raise SofaUnsupportedError(f"segment spans {end - start:.0f}s, too long for SOFA")
        arr = audio_np[int(start * SAMPLE_RATE):int(end * SAMPLE_RATE)]
        if len(arr) < _MIN_SAMPLES:
            continue
        prepared[i] = {"arr": arr, "tokens": tokens, "offset": start}

    words_by_segment: dict[int, list[dict]] = {}
    if prepared:
        python, repo, ckpt = _ensure_runtime()
        with tempfile.TemporaryDirectory(prefix="sabia-sofa-") as tmp_name:
            tmp = Path(tmp_name)
            dictionary = _build_dictionary(python, tmp, prepared)
            for i, prep in prepared.items():
                prep["tokens"] = [(t, k) for t, k in prep["tokens"] if k in dictionary]
            prepared = {i: p for i, p in prepared.items() if p["tokens"]}

            for i, prep in prepared.items():
                wav = torchaudio.functional.resample(
                    torch.from_numpy(prep["arr"]), SAMPLE_RATE, SOFA_SAMPLE_RATE,
                )
                soundfile.write(tmp / f"{i:05d}.wav", wav.numpy(), SOFA_SAMPLE_RATE)
                (tmp / f"{i:05d}.lab").write_text(
                    " ".join(k for _, k in prep["tokens"]), encoding="utf-8",
                )

            if prepared:
                _run(
                    [python, "-c", _INFER_ON_CUDA_OR_CPU, "--ckpt", ckpt, "--folder", tmp,
                     "--dictionary", tmp / "dictionary.txt", "--out_formats", "htk"],
                    cwd=repo, env={**os.environ, "PYTHONIOENCODING": "utf-8"},
                )
            for i, prep in prepared.items():
                words_by_segment[i] = _read_words(tmp / "htk" / "words" / f"{i:05d}.lab", prep)

    aligned_segments = []
    word_segments: list[dict] = []
    for i, seg in enumerate(raw_segments):
        words = words_by_segment.get(i, [])
        out_seg = {
            "text": seg.get("text", ""),
            "start": words[0]["start"] if words else seg.get("start"),
            "end": words[-1]["end"] if words else seg.get("end"),
            "words": words,
        }
        word_segments.extend(words)
        aligned_segments.append(out_seg)

    print(
        f"[sabia:LOG] SOFA alignment: {len(words_by_segment)}/{len(raw_segments)} segments "
        f"aligned, {len(word_segments)} words",
        flush=True,
    )
    return {"segments": aligned_segments, "word_segments": word_segments}


def _build_dictionary(python: Path, tmp: Path, prepared: dict[int, dict]) -> set[str]:
    """Write ``tmp/dictionary.txt`` for every lyric word and return the words it covers."""
    keys = sorted({k for p in prepared.values() for _, k in p["tokens"]})
    (tmp / "words.txt").write_text("\n".join(keys), encoding="utf-8")
    _run([
        python, Path(__file__).resolve().parent / "sofa_g2p.py",
        tmp / "words.txt", tmp / "dictionary.txt",
    ])
    with open(tmp / "dictionary.txt", encoding="utf-8") as f:
        return {line.split("\t")[0] for line in f if line.strip()}


def _read_words(path: Path, prep: dict) -> list[dict]:
    """Read SOFA's word labels (``start end word`` in 100 ns ticks) onto lyric tokens.

    Silence labels (SP, AP) are skipped; the rest come back in input order, so they are paired with the lyric tokens by
    position. A count mismatch means SOFA dropped words; the segment is left
    unaligned rather than risk attaching times to the wrong words.
    """
    if not path.is_file():
        return []
    rows = [line.split() for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]
    labels = [(int(a), int(b)) for a, b, word in rows if word not in ("SP", "AP")]
    if len(labels) != len(prep["tokens"]):
        print(
            f"[sabia:LOG] SOFA returned {len(labels)} words for "
            f"{len(prep['tokens'])}; segment left unaligned",
            flush=True,
        )
        return []
    return [
        {
            "word": surface,
            "start": round(a / _HTK_TICKS_PER_SECOND + prep["offset"], 3),
            "end": round(b / _HTK_TICKS_PER_SECOND + prep["offset"], 3),
        }
        for (surface, _), (a, b) in zip(prep["tokens"], labels)
    ]
