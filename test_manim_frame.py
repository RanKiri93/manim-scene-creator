"""manim_frame draws the same picture as a full render, without rendering the rest (no TeX needed)."""

import os
import sys

import numpy as np
import pytest
from PIL import Image

import render_progress

ROOT = os.path.dirname(os.path.abspath(__file__))

SCENE = '''from manim import *

class Demo(MovingCameraScene):
    def construct(self):
        self.add_sound("assets/audio/not_here.wav")
        still = Square(color=BLUE).shift(LEFT * 3)
        dot = Dot(color=YELLOW)
        self.add(still)
        self.play(Create(Circle()), run_time=1)
        self.wait(1)
        # Moves by itself, a little every frame, so frames cannot be skipped.
        dot.add_updater(lambda m, dt: m.shift(RIGHT * dt))
        self.add(dot)
        self.wait(1)
        dot.clear_updaters()
        self.play(self.camera.frame.animate.shift(RIGHT).set(width=10), run_time=1)
        self.play(FadeOut(still), run_time=1)
'''

# A normal render that also keeps the raw picture shown at each wanted time.
FULL_RENDER = '''import sys
from PIL import Image
from manim.renderer.cairo_renderer import CairoRenderer
from manim.scene.scene import Scene
times = [float(t) for t in sys.argv[1].split(",")]
Scene.add_sound = lambda *a, **k: None
add_frame = CairoRenderer.add_frame
def keep(self, frame, num_frames=1):
    end = self.time + num_frames / self.camera.frame_rate
    for t in times:
        if self.time - 1e-6 <= t < end - 1e-6:
            Image.fromarray(frame[:, :, :3]).save(f"full_{t}.png")
    add_frame(self, frame, num_frames)
CairoRenderer.add_frame = keep
from manim.__main__ import main
main(args=[*sys.argv[2:], "--dry_run", "--disable_caching"], prog_name="manim")
'''

TIMES = [0.0, 0.4, 1.0, 1.5, 2.5, 3.0, 3.6, 4.5]
MANIM_ARGS = ["render", "scene.py", "Demo", "-ql", "--progress_bar=none"]


@pytest.fixture(scope="module")
def work(tmp_path_factory):
    path = tmp_path_factory.mktemp("frames")
    (path / "scene.py").write_text(SCENE, encoding="utf-8")
    (path / "full.py").write_text(FULL_RENDER, encoding="utf-8")
    run(path, [sys.executable, "full.py", ",".join(map(str, TIMES)), *MANIM_ARGS])
    return path


def run(path, cmd):
    marks = []
    env = dict(os.environ, PYTHONPATH=ROOT, PYTHONUTF8="1", PYTHONIOENCODING="utf-8")
    code, out, err = render_progress.run_streaming(
        cmd, cwd=str(path), env=env, timeout=300, on_mark=lambda *m: marks.append(m)
    )
    assert code == 0, err or out
    return marks


def pixels(path):
    return np.array(Image.open(path)).astype(int)


@pytest.mark.parametrize("t", TIMES)
def test_frame_is_the_one_the_video_shows(work, t):
    marks = run(work, [sys.executable, "-m", "manim_frame", str(t), f"one_{t}.png", *MANIM_ARGS])
    assert ("frame", f"{t:.3f}") in marks
    full, one = pixels(work / f"full_{t}.png"), pixels(work / f"one_{t}.png")
    assert full.max() > 100  # not an empty picture
    assert np.array_equal(full, one)


def test_time_past_the_end_gives_the_final_state(work):
    marks = run(work, [sys.executable, "-m", "manim_frame", "99", "late.png", *MANIM_ARGS])
    assert ("frame", "5.000/ended") in marks
    assert pixels(work / "late.png").max() > 100
