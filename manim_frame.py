"""Render one frame of a Manim scene: the picture the video shows at a given scene time.

``python -m manim_frame <seconds> <out.png> render scene.py Scene -qh --fps 30`` plays the scene
like a normal render (every animation and updater steps through every frame, so the state at
*seconds* is the same), but draws only the frame at that time, saves it and stops. Drawing and
encoding are most of a render's time once the text is compiled, so this takes seconds even late in
a long scene. A time past the end gives the scene's final state.

Prints the same progress markers as ``manim_progress`` (text built, scene time reached), plus
``@@MT_FRAME <seconds>`` with the scene time of the saved frame (``<seconds>/ended`` when the scene
ended before the wanted time).

``MT_FRAME_TEX_DIR`` names a folder that keeps compiled TeX between runs.
"""

from __future__ import annotations

import os
import sys
import time

from manim_progress import MARK_FRAME, MARK_PROGRESS, REPORT_INTERVAL_S, emit, report_text_built



def install(at: float, out_path: str) -> None:
    """Make the Cairo renderer draw only the frame shown at *at* seconds, into *out_path*."""
    from manim import config
    from manim.renderer.cairo_renderer import CairoRenderer
    from manim.utils.exceptions import EndSceneEarlyException

    tex_dir = os.environ.get("MT_FRAME_TEX_DIR")
    if tex_dir:
        config.tex_dir = tex_dir

    last = [0.0]
    draw = CairoRenderer.update_frame
    save_static = CairoRenderer.save_static_frame_data

    def covers(self, num_frames: int) -> bool:  # type: ignore[no-untyped-def]
        """Whether the next *num_frames* frames include the one on screen at *at*."""
        # The margin keeps a time that falls on a frame boundary from rounding to the frame before.
        return at < self.time + num_frames / self.camera.frame_rate - 1e-6

    def advance(self, num_frames: int) -> None:  # type: ignore[no-untyped-def]
        self.time += num_frames / self.camera.frame_rate
        now = time.monotonic()
        if now - last[0] >= REPORT_INTERVAL_S:
            last[0] = now
            emit(f"{MARK_PROGRESS} {self.time:.3f}")

    def save(self, at_time: float, ended: bool) -> None:  # type: ignore[no-untyped-def]
        self.camera.get_image().convert("RGB").save(out_path)
        emit(f"{MARK_FRAME} {at_time:.3f}{'/ended' if ended else ''}")

    def render(self, scene, _time, moving_mobjects=None) -> None:  # type: ignore[no-untyped-def]
        if covers(self, 1):
            draw(self, scene, moving_mobjects)
            save(self, max(at, self.time), False)
            raise EndSceneEarlyException()
        advance(self, 1)

    def freeze_current_frame(self, duration: float) -> None:  # type: ignore[no-untyped-def]
        num_frames = int(duration / (1 / self.camera.frame_rate))
        if num_frames > 0 and covers(self, num_frames):
            # ``play`` has just drawn the frozen frame: see update_frame.
            save(self, max(at, self.time), False)
            raise EndSceneEarlyException()
        advance(self, num_frames)

    def near(self, scene) -> bool:  # type: ignore[no-untyped-def]
        return at < self.time + (scene.duration or 0) + 2 / self.camera.frame_rate

    def update_frame(self, scene, mobjects=None, *args, **kwargs) -> None:  # type: ignore[no-untyped-def]
        # Called by ``play`` for a frozen wait; only drawn when the wait may hold the wanted time.
        if near(self, scene):
            draw(self, scene, mobjects, *args, **kwargs)

    def save_static_frame_data(self, scene, static_mobjects):  # type: ignore[no-untyped-def]
        # Still objects are drawn once per animation, before it moves anything, as in a real render.
        if near(self, scene):
            return save_static(self, scene, static_mobjects)
        self.static_image = None
        return None

    def scene_finished(self, scene) -> None:  # type: ignore[no-untyped-def]
        if os.path.isfile(out_path):
            return
        self.static_image = None
        draw(self, scene)
        save(self, self.time, True)

    CairoRenderer.render = render  # type: ignore[method-assign]
    CairoRenderer.freeze_current_frame = freeze_current_frame  # type: ignore[method-assign]
    CairoRenderer.update_frame = update_frame  # type: ignore[method-assign]
    CairoRenderer.save_static_frame_data = save_static_frame_data  # type: ignore[method-assign]
    CairoRenderer.scene_finished = scene_finished  # type: ignore[method-assign]
    _silence()


def _silence() -> None:
    """A still picture has no sound, and the narration files need not be there to draw it.

    ``_mt_clip`` in exported code cuts a file with pydub itself, so it gets a stand-in file.
    """
    from pathlib import Path

    import manim.utils.sounds
    from manim.scene.scene import Scene
    from manim.scene.scene_file_writer import SceneFileWriter
    from pydub import AudioSegment

    Scene.add_sound = lambda self, *args, **kwargs: None  # type: ignore[method-assign]
    SceneFileWriter.add_audio_segment = lambda self, *args, **kwargs: None  # type: ignore[method-assign]
    manim.utils.sounds.get_full_sound_file_path = lambda name: Path("silence.wav")
    AudioSegment.from_file = staticmethod(lambda *args, **kwargs: AudioSegment.silent(duration=1))


def main() -> None:
    at, out_path, *manim_args = sys.argv[1:]

    from manim.__main__ import main as manim_main

    install(float(at), out_path)
    report_text_built()
    # No movie is written, and there is nothing to cache between runs.
    manim_main(args=[*manim_args, "--dry_run", "--disable_caching"], prog_name="manim")


if __name__ == "__main__":
    main()
