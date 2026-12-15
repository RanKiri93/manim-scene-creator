"""Tests for video_concat: joining scenes whose sound differs. Uses tiny generated clips."""

import shutil
import subprocess

import pytest

import video_concat as vc

FFMPEG = shutil.which("ffmpeg")
needs_ffmpeg = pytest.mark.skipif(not FFMPEG, reason="ffmpeg not on PATH")


def test_parse_probe():
    text = (
        "  Duration: 00:01:02.50, start: 0.000000, bitrate: 72 kb/s\n"
        "  Stream #0:0[0x1](und): Video: h264 (High) (avc1), yuv420p, 320x240, 15 fps\n"
        "  Stream #0:1[0x2](und): Audio: aac (LC) (mp4a / 0x6134706D), 44100 Hz, mono, fltp, 69 kb/s\n"
    )
    assert vc.parse_probe(text) == vc.PartInfo(62.5, ("aac", "44100", "mono"))
    assert vc.parse_probe(text.split("  Stream #0:1")[0]).audio is None


def _clip(path, seconds, tone_rate=None):
    cmd = [FFMPEG, "-v", "error", "-y", "-f", "lavfi", "-i", f"testsrc=d={seconds}:s=160x120:r=15"]
    if tone_rate:
        cmd += ["-f", "lavfi", "-i", f"sine=440:r={tone_rate}:d={seconds}", "-c:a", "aac", "-ac", "1"]
    subprocess.run([*cmd, "-pix_fmt", "yuv420p", str(path)], check=True)
    return str(path)


def _loud_seconds(path):
    """Seconds (0.1 s steps) of the joined video that are not silent."""
    pcm = subprocess.run(
        [FFMPEG, "-v", "error", "-i", path, "-map", "0:a:0", "-f", "s16le", "-ar", "8000", "-ac", "1", "-"],
        check=True, capture_output=True,
    ).stdout
    step = 1600  # 0.1 s of 16-bit samples
    chunks = [memoryview(pcm[i : i + step]).cast("h") for i in range(0, len(pcm) - step + 1, step)]
    return [n / 10 for n, c in enumerate(chunks) if max(abs(v) for v in c) > 500]


@needs_ffmpeg
def test_a_silent_first_scene_keeps_the_sound_of_the_next(tmp_path):
    parts = [_clip(tmp_path / "a.mp4", 2), _clip(tmp_path / "b.mp4", 1, 44100), _clip(tmp_path / "c.mp4", 1)]
    out = vc.concat_mp4_files(FFMPEG, parts, str(tmp_path))
    loud = _loud_seconds(out)
    assert loud[0] == pytest.approx(2.0, abs=0.15)
    assert loud[-1] == pytest.approx(2.9, abs=0.15)
    assert vc.parse_probe(vc._run([FFMPEG, "-i", out]).stderr).duration == pytest.approx(4.0, abs=0.1)


@needs_ffmpeg
def test_different_sample_rates_keep_their_length(tmp_path):
    parts = [_clip(tmp_path / "a.mp4", 2, 44100), _clip(tmp_path / "b.mp4", 2, 48000)]
    out = vc.concat_mp4_files(FFMPEG, parts, str(tmp_path))
    info = vc.parse_probe(vc._run([FFMPEG, "-i", out]).stderr)
    assert info.duration == pytest.approx(4.0, abs=0.1)  # was 4.38: the second scene's sound ran slow
    assert info.audio == ("aac", "48000", "stereo")


@needs_ffmpeg
def test_equal_parts_are_joined_as_they_are(tmp_path):
    parts = [_clip(tmp_path / "a.mp4", 1, 44100), _clip(tmp_path / "b.mp4", 1, 44100)]
    out = vc.concat_mp4_files(FFMPEG, parts, str(tmp_path))
    assert vc.parse_probe(vc._run([FFMPEG, "-i", out]).stderr).audio == ("aac", "44100", "mono")


@needs_ffmpeg
def test_a_broken_file_is_an_error(tmp_path):
    (tmp_path / "bad.mp4").write_bytes(b"not a video")
    with pytest.raises(vc.ConcatError):
        vc.concat_mp4_files(FFMPEG, [str(tmp_path / "bad.mp4")] * 2, str(tmp_path))
