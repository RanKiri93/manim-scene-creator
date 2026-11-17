import { useSceneStore } from '@/store/useSceneStore';
import { pauseHistoryForDrag } from '@/store/positionDrag';
import { collectSurgerySpans, TIMELINE_SURGERY_EPS } from '@/lib/timelineSurgery';
import { planRippleShift, type RippleScope } from '@/lib/rippleShift';
import type { ItemId, SceneItem } from '@/types/scene';
import { SNAP_PX, collectSnapTargets, showSnapGuide, snapEdges } from './timelineSnap';

/** Pointer travel (px) before a Shift+press becomes a ripple drag instead of a Shift+click. */
const RIPPLE_DRAG_THRESHOLD_PX = 3;

/**
 * Ripple drag from a clip (Shift: all tracks; Shift+Ctrl: the clip's own track kind). The clip and
 * everything starting at or after it move together, live, and the whole drag is one undo step. A
 * press that never moves is a Shift/Ctrl+click: `onClick` runs (multi-select) and nothing moves.
 * Snapping works as for a normal drag (Alt turns it off), against the clips that stay.
 */
export function startRippleDrag(opts: {
  e: React.MouseEvent;
  pivot: number;
  clipDuration: number;
  scope: RippleScope;
  pxPerSecond: number;
  itemsMap: Map<ItemId, SceneItem>;
  onClick: () => void;
}): void {
  const { e, pivot, clipDuration, scope, pxPerSecond, itemsMap, onClick } = opts;
  const state = useSceneStore.getState();
  const { itemSpans, audioSpans } = collectSurgerySpans(state.items, state.audioItems);
  const markers = state.defaults.timelineMarkers;
  const plan = (delta: number) => planRippleShift(itemSpans, audioSpans, markers, pivot, delta, scope);

  const movesFrom = (start: number) => start >= pivot - TIMELINE_SURGERY_EPS;
  const targets = collectSnapTargets({
    audioItems: state.audioItems,
    items: state.items.values(),
    itemsMap,
    playhead: state.currentTime,
    markers: scope === 'all' ? markers?.filter((m) => !movesFrom(m.time)) : markers,
    excludeItemIds: new Set(scope === 'audio' ? [] : itemSpans.filter((s) => movesFrom(s.start)).map((s) => s.id)),
    excludeAudioIds: new Set(scope === 'items' ? [] : audioSpans.filter((s) => movesFrom(s.start)).map((s) => s.id)),
  });

  const startX = e.clientX;
  let dragging = false;
  let pausedByDrag = false;
  let lastDelta = 0;

  const onMove = (ev: MouseEvent) => {
    const dx = ev.clientX - startX;
    if (!dragging) {
      if (Math.abs(dx) < RIPPLE_DRAG_THRESHOLD_PX) return;
      dragging = true;
      pausedByDrag = pauseHistoryForDrag();
    }
    const dragged = Math.max(0, pivot + dx / pxPerSecond);
    const snap = ev.altKey ? null : snapEdges([dragged, dragged + clipDuration], targets, SNAP_PX / pxPerSecond);
    showSnapGuide(snap?.target ?? null);
    const p = plan(dragged + (snap?.delta ?? 0) - pivot);
    lastDelta = p.delta;
    useSceneStore.getState().applyRippleShift(p);
  };

  const onUp = () => {
    window.removeEventListener('mousemove', onMove);
    window.removeEventListener('mouseup', onUp);
    showSnapGuide(null);
    if (!dragging) {
      onClick();
      return;
    }
    const store = useSceneStore.getState();
    const changed = Math.abs(lastDelta) > 1e-9;
    if (!pausedByDrag) {
      if (changed) store.applyRippleShift(plan(lastDelta));
      return;
    }
    // Back to where the drag began while history is paused, then record the move as one step.
    store.applyRippleShift(plan(0));
    useSceneStore.temporal.getState().resume();
    if (changed) useSceneStore.getState().applyRippleShift(plan(lastDelta));
  };

  window.addEventListener('mousemove', onMove);
  window.addEventListener('mouseup', onUp);
}
