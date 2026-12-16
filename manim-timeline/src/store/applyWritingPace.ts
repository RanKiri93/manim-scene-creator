import { scaleSegmentAnimForLineDuration } from '@/lib/segmentAnimDurations';
import { remapMarkers } from '@/lib/timelineMarkers';
import { planWritingPace, type WritingPace } from '@/lib/writingPace';
import { useSceneStore } from '@/store/useSceneStore';
import type { ItemId } from '@/types/scene';

/**
 * Give the written lines among `ids` (the whole scene's when omitted) a write time that fits their
 * length, and move what comes after them. The new durations are the recorded undo step and the moves
 * are applied with history paused, so one Undo takes back both. Returns how many lines changed.
 */
export function applyWritingPace(pace: WritingPace, ids?: Iterable<ItemId>): number {
  const state = useSceneStore.getState();
  const plan = planWritingPace(state.items, state.audioItems, pace, ids);
  if (plan.durations.size === 0) return 0;

  useSceneStore.setState((s) => {
    for (const [id, duration] of plan.durations) {
      const line = s.items.get(id);
      if (line?.kind !== 'textLine') continue;
      line.segments = scaleSegmentAnimForLineDuration(line.segments, line.duration, duration);
      line.duration = duration;
    }
    s.currentTime = plan.mapTime(s.currentTime);
  });

  const history = useSceneStore.temporal.getState();
  const wasTracking = history.isTracking;
  if (wasTracking) history.pause();
  try {
    const markers = state.defaults.timelineMarkers;
    state.applyRippleShift({
      delta: plan.lengthDelta,
      itemUpdates: plan.itemUpdates,
      audioUpdates: plan.audioUpdates,
      markers: markers?.length ? remapMarkers(markers, plan.mapTime) : null,
    });
  } finally {
    if (wasTracking) history.resume();
  }
  return plan.durations.size;
}
