"""Join MP4 files end to end for ``POST /api/concat_mp4`` (the project video and *Merge MP4s*).

ffmpeg's concat demuxer takes the streams and the sound format from the first file. So a first
scene without sound made the whole video silent, and scenes whose sound had another sample rate
played too fast or too slow. When the parts' sound differs, each part first gets a sound track of
the same kind (silence where it has none); the picture is copied untouched.
"""

from __future__ import annotations

import os
import re
import subprocess
from dataclasses import dataclass

SAMPLE_RATE = 48000

_AUDIO_RE = re.compile(r"Stream #.*?: Audio: (\w+).*?, (\d+) Hz, ([^,\n]+)")
_DURATION_RE = re.compile(r"Duration: (\d+):(\d+):(\d+(?:\.\d+)?)")


class ConcatError(RuntimeError):
    """ffmpeg could not join the files; the message is its output."""


@dataclass(frozen=True)
class PartInfo:
    duration: float | None
    audio: tuple[str, str, str] | None
    """Codec, sample rate and channel layout, or None for a part without sound."""


def _run(args: list[str], cwd: str | None = None) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        args, cwd=cwd, capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=3600
    )


def parse_probe(text: str) -> PartInfo:
    """Read what ``ffmpeg -i`` prints about a file (a bundled ffmpeg may come without ffprobe)."""
    dur = _DURATION_RE.search(text)
    audio = _AUDIO_RE.search(text)
    return PartInfo(
        duration=int(dur[1]) * 3600 + int(dur[2]) * 60 + float(dur[3]) if dur else None,
        audio=(audio[1], audio[2], audio[3].strip()) if audio else None,
    )


def needs_matching_sound(parts: list[PartInfo]) -> bool:
    return len({p.audio for p in parts}) > 1


def _with_matching_sound(ffmpeg: str, src: str, info: PartInfo, out: str) -> None:
    """Copy *src* with a stereo 48 kHz AAC track exactly as long as the part."""
    cmd = [ffmpeg, "-hide_banner", "-loglevel", "error", "-y", "-i", src]
    if info.audio is None:
        cmd += ["-f", "lavfi", "-i", f"anullsrc=r={SAMPLE_RATE}:cl=stereo", "-map", "0:v:0", "-map", "1:a:0"]
    else:
        cmd += ["-map", "0:v:0", "-map", "0:a:0", "-af", "apad"]
    cmd += ["-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-ar", str(SAMPLE_RATE), "-ac", "2"]
    # Both the silence and the padding are endless, so the part's own length ends them.
    cmd += ["-t", f"{info.duration:.3f}", out]
    proc = _run(cmd)
    if proc.returncode != 0 or not os.path.isfile(out):
        raise ConcatError((proc.stderr or proc.stdout or "ffmpeg could not prepare the sound").strip())


def concat_mp4_files(ffmpeg: str, paths: list[str], work_dir: str) -> str:
    """Join *paths* in order; return the new file inside *work_dir*. Raises :class:`ConcatError`."""
    infos = [parse_probe(_run([ffmpeg, "-hide_banner", "-i", p]).stderr or "") for p in paths]
    if needs_matching_sound(infos) and all(i.duration for i in infos):
        matched: list[str] = []
        for n, (path, info) in enumerate(zip(paths, infos)):
            out = os.path.join(work_dir, f"sound_{n:04d}.mp4")
            _with_matching_sound(ffmpeg, path, info, out)
            matched.append(out)
        paths = matched

    list_path = os.path.join(work_dir, "concat_list.txt")
    with open(list_path, "w", encoding="utf-8") as lf:
        for p in paths:
            esc = os.path.abspath(p).replace("'", "'\\''")
            lf.write(f"file '{esc}'\n")

    out_mp4 = os.path.join(work_dir, "merged.mp4")
    head = [ffmpeg, "-hide_banner", "-loglevel", "error", "-y", "-f", "concat", "-safe", "0", "-i", list_path]
    copied = _run([*head, "-c", "copy", out_mp4], cwd=work_dir)
    if copied.returncode == 0 and os.path.isfile(out_mp4):
        return out_mp4
    encode = ["-c:v", "libx264", "-crf", "23", "-preset", "veryfast", "-c:a", "aac", "-b:a", "192k"]
    encoded = _run([*head, *encode, "-movflags", "+faststart", out_mp4], cwd=work_dir)
    if encoded.returncode == 0 and os.path.isfile(out_mp4):
        return out_mp4
    raise ConcatError(
        (encoded.stderr or encoded.stdout or "").strip()
        or (copied.stderr or copied.stdout or "").strip()
        or "ffmpeg concat failed (stream copy and re-encode)."
    )
