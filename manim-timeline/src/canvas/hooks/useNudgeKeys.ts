import { useEffect, type RefObject } from 'react';
import { nudgeSelected } from '@/store/arrangeSelection';
import { useSceneStore } from '@/store/useSceneStore';

/** Manim units per arrow key press, and with Shift. */
export const NUDGE_STEP = 0.1;
export const NUDGE_STEP_LARGE = 0.5;

const DIRECTIONS: Record<string, [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, 1],
  ArrowDown: [0, -1],
};

/**
 * Arrow keys move the selected objects while the stage is in use, i.e. the last press was on it or
 * on controls that act on its selection (marked `data-stage-keys`).
 * Elsewhere the arrows keep their usual job (fields, tabs, scrolling, the prompter).
 */
export function useNudgeKeys(stageRef: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const inStageArea = (el: EventTarget | null) =>
      el instanceof Element && (!!stageRef.current?.contains(el) || el.closest('[data-stage-keys]') !== null);
    let onStage = false;
    const onPointerDown = (e: PointerEvent) => {
      onStage = inStageArea(e.target);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      const dir = DIRECTIONS[e.key];
      if (!dir || !onStage || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
      const el = document.activeElement;
      if (el && el !== document.body && !inStageArea(el)) return;
      if (el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement) return;
      const s = useSceneStore.getState();
      if (s.isPlaying || s.polylinePointCaptureId || s.targetAnimationPathCapture) return;
      const step = e.shiftKey ? NUDGE_STEP_LARGE : NUDGE_STEP;
      if (nudgeSelected(dir[0] * step, dir[1] * step)) e.preventDefault();
    };
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [stageRef]);
}
