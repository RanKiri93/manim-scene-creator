import { useSceneStore } from '@/store/useSceneStore';
import { collectSurgerySpans } from '@/lib/timelineSurgery';
import { planInsertPush } from '@/lib/rippleShift';

/**
 * Insert here and push: run an add action, then move every clip that starts at or after the new
 * clip(s) later by their length (all tracks and markers, `planInsertPush`). The add is the recorded
 * undo step and the push is applied with history paused, so one Undo takes back both. Adds that
 * create nothing right away (a file picker, drawing on the canvas) just run as usual.
 * Returns whether anything was pushed.
 */
export function insertWithPush(add: () => void): boolean {
  const before = new Set(useSceneStore.getState().items.keys());
  add();
  const state = useSceneStore.getState();
  const added = new Set([...state.items.keys()].filter((id) => !before.has(id)));
  if (added.size === 0) return false;
  const { itemSpans, audioSpans } = collectSurgerySpans(state.items, state.audioItems);
  const plan = planInsertPush(itemSpans, audioSpans, state.defaults.timelineMarkers, added);
  if (!plan || (plan.itemUpdates.length === 0 && plan.audioUpdates.length === 0 && !plan.markers)) return false;
  const history = useSceneStore.temporal.getState();
  const wasTracking = history.isTracking;
  if (wasTracking) history.pause();
  try {
    state.applyRippleShift(plan);
  } finally {
    if (wasTracking) history.resume();
  }
  return true;
}
