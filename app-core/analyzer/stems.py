"""Stem separation: lead vocals + instrumental."""

import os
import subprocess
import time

import numpy as np
import soundfile as sf
import torch

from gpu import gpu_model, hard_free_gpu
from whisper_compat import progress

KARAOKE_MODEL = "mel_band_roformer_karaoke_aufr33_viperx_sdr_10.1956.ckpt"
FALLBACK_MODEL = "model_bs_roformer_ep_317_sdr_12.9755.ckpt"
DEMUCS_NAME = "htdemucs"
HIGH_VRAM_GIB = 10
MID_VRAM_GIB = 8
DEFAULT_SEGMENT = 801
MIN_SEGMENT = 64


def _ensure_wav(audio_path: str, work_dir: str) -> str:
    """Convert input audio to WAV so plain `soundfile` can decode it.

    We deliberately avoid `torchaudio.load`/`torchaudio.save` here: in
    torchaudio >= 2.9 those go through `torchcodec`, which `dlopen`s the
    FFmpeg shared libraries (`libavcodec.so.X`, ...). Our vendor dir only
    ships a static `ffmpeg` binary, and target machines aren't guaranteed to
    have the FFmpeg shared libs installed, so torchcodec fails to load.
    """
    if audio_path.lower().endswith(".wav"):
        return audio_path
    wav_path = os.path.join(work_dir, "input.wav")
    ffmpeg = os.environ.get("FFMPEG_PATH", "ffmpeg")
    subprocess.run(
        [ffmpeg, "-y", "-i", audio_path, "-ar", "44100", "-ac", "2", "-v", "error", wav_path],
        check=True,
    )
    return wav_path


def _load_wav_as_tensor(path: str) -> tuple[torch.Tensor, int]:
    """Load a WAV file as a (channels, frames) float32 tensor via soundfile."""
    data, sr = sf.read(path, dtype="float32", always_2d=True)
    tensor = torch.from_numpy(np.ascontiguousarray(data.T))
    return tensor, sr


def _save_wav_pcm16(wav: torch.Tensor, path: str, samplerate: int) -> None:
    """Save a (channels, frames) tensor as 16-bit PCM WAV with rescale clipping."""
    wav = wav.detach().cpu().to(torch.float32)
    peak = float(wav.abs().max().item())
    if peak > 1.0:
        wav = wav / (1.01 * peak)
    sf.write(path, wav.numpy().T, samplerate, subtype="PCM_16")


def separate_stems(audio_path: str, work_dir: str, device: str) -> tuple[str, str]:
    """Run Demucs to separate vocals and instrumental stems.

    Returns (vocals_path, instrumental_path).
    """
    from demucs.apply import apply_model
    from demucs.pretrained import get_model

    vocals_path = os.path.join(work_dir, "vocals.wav")
    instrumental_path = os.path.join(work_dir, "instrumental.wav")
    actual_device = torch.device(device if device != "mps" else "cpu")

    with gpu_model("demucs") as held:
        progress(5, "Loading Demucs model...")
        model = get_model(DEMUCS_NAME)
        held.append(model)
        model.to(actual_device)

        progress(10, "Loading audio file...")
        load_path = _ensure_wav(audio_path, work_dir)
        wav, sr = _load_wav_as_tensor(load_path)
        wav = wav.to(actual_device)

        ref = wav.mean(0)
        wav_centered = wav - ref.mean()
        wav_scaled = wav_centered / ref.abs().max().clamp(min=1e-8)

        progress(15, "Separating vocals from instrumentals...")
        sources = apply_model(
            model, wav_scaled[None], device=actual_device, shifts=1, overlap=0.25,
        )[0]

        source_names = model.sources
        vocals_idx = source_names.index("vocals")

        vocals = sources[vocals_idx] * ref.abs().max() + ref.mean()
        instrumental = wav - vocals

        progress(45, "Saving separated stems...")
        vocals_cpu = vocals.detach().cpu()
        instrumental_cpu = instrumental.detach().cpu()

        del wav, sources, wav_centered, wav_scaled, ref, vocals, instrumental

        _save_wav_pcm16(vocals_cpu, vocals_path, sr)
        _save_wav_pcm16(instrumental_cpu, instrumental_path, sr)
        del vocals_cpu, instrumental_cpu

    progress(50, "Stem separation complete")
    return vocals_path, instrumental_path


def _resolve_separator_output(output_files: list[str], work_dir: str, stem_tag: str) -> str | None:
    """Find an output file matching the given stem tag (e.g. '(Vocals)')."""
    for f in output_files:
        full = f if os.path.isabs(f) else os.path.join(work_dir, f)
        if os.path.isfile(full) and stem_tag in f:
            return full
    return None


def _cuda_info() -> tuple[str, float] | None:
    """Return (GPU name, total VRAM in GiB) for the first CUDA device, if any."""
    try:
        if not torch.cuda.is_available():
            return None
        props = torch.cuda.get_device_properties(0)
    except Exception:
        return None
    return props.name, props.total_memory / 1024**3


def _initial_segment(vram_gib: float | None) -> int | None:
    """Segment size for the VRAM budget; None keeps the model's own default."""
    if vram_gib is None or vram_gib >= HIGH_VRAM_GIB:
        return None
    if vram_gib >= MID_VRAM_GIB:
        return 256
    return 128


def _is_oom(error: BaseException) -> bool:
    if isinstance(error, torch.cuda.OutOfMemoryError):
        return True
    return "out of memory" in str(error).lower()


def _separate_with_model(
    model: str, load_path: str, out_dir: str, models_dir: str,
    cuda: tuple[str, float] | None,
) -> tuple[str, str]:
    """Run one separation model, halving the segment size after a CUDA OOM."""
    from audio_separator.separator import Separator

    segment = _initial_segment(cuda[1] if cuda else None)
    while True:
        params = {}
        if segment:
            params = {"segment_size": segment, "override_model_segment_size": True, "batch_size": 1}
        print(
            f"[sabia:LOG] Separator: model={model} segment_size={segment or 'model default'} "
            f"batch_size={params.get('batch_size', 'model default')} autocast={cuda is not None}",
            flush=True,
        )
        started = time.monotonic()
        try:
            with gpu_model("separator") as held:
                options = {"mdxc_params": params} if params else {}
                separator = Separator(
                    model_file_dir=models_dir,
                    output_dir=out_dir,
                    use_autocast=cuda is not None,
                    **options,
                )
                held.append(separator)
                separator.load_model(model)
                output_files = separator.separate(load_path)
                del separator
        except Exception as error:
            if not (cuda and _is_oom(error)):
                raise
            hard_free_gpu("separator_oom")
            next_segment = (segment or DEFAULT_SEGMENT) // 2
            if next_segment < MIN_SEGMENT:
                raise
            print(
                f"[sabia:LOG] Separator ran out of VRAM; retrying with segment_size={next_segment}",
                flush=True,
            )
            segment = next_segment
            continue
        print(
            f"[sabia:LOG] Separator: {model} finished in {time.monotonic() - started:.1f}s",
            flush=True,
        )
        break

    print(f"[sabia:LOG] Separator outputs: {output_files}", flush=True)
    vocals = _resolve_separator_output(output_files, out_dir, "(Vocals)")
    instrumental = _resolve_separator_output(output_files, out_dir, "(Instrumental)")
    if not vocals or not instrumental:
        raise RuntimeError(f"Expected Vocals and Instrumental stems, got: {output_files}")
    return vocals, instrumental


def separate_stems_uvr(
    audio_path: str, work_dir: str, models_dir: str, device: str,
    models: tuple[str, ...] = (KARAOKE_MODEL, FALLBACK_MODEL),
) -> tuple[str, str, str]:
    """Separate lead vocals from everything else.

    The karaoke model isolates lead vocals, leaving backing vocals in the
    instrumental stem. If it fails, a full-mix vocal model is tried (backing
    vocals then stay in the vocals stem), and Demucs is the last resort.

    Returns (vocals_path, instrumental_path, model_name).
    """
    cuda = _cuda_info()
    if cuda:
        print(f"[sabia:LOG] Separator device: cuda ({cuda[0]}, {cuda[1]:.1f} GiB VRAM)", flush=True)
    else:
        print(f"[sabia:LOG] Separator device: {device} (no CUDA VRAM budget)", flush=True)

    progress(15, "Preparing audio for stem separation...")
    load_path = _ensure_wav(audio_path, work_dir)

    for index, model in enumerate(models):
        out_dir = os.path.join(work_dir, f"separator_{index}")
        os.makedirs(out_dir, exist_ok=True)
        progress(20, "Separating vocals from instrumentals...")
        try:
            vocals, instrumental = _separate_with_model(model, load_path, out_dir, models_dir, cuda)
        except Exception as error:
            print(f"[sabia:LOG] Separator model {model} failed: {error}", flush=True)
            hard_free_gpu("separator_failed")
            continue
        if model == FALLBACK_MODEL and models[0] != FALLBACK_MODEL:
            print(
                "[sabia:LOG] Using the fallback full-mix vocal model: backing vocals are in the vocals stem",
                flush=True,
            )
        print(f"[sabia:LOG] Stem sent to the aligner: {os.path.basename(vocals)} ({model})", flush=True)
        progress(50, "Stem separation complete")
        return vocals, instrumental, model

    print("[sabia:LOG] Separator models failed; falling back to Demucs", flush=True)
    vocals, instrumental = separate_stems(audio_path, work_dir, device)
    return vocals, instrumental, DEMUCS_NAME
