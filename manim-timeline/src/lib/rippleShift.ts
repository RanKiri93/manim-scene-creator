/**
 * Ripple drag: Shift+drag a clip moves it and everything that starts at or after it by the same
 * amount (Shift+Ctrl: only clips on the dragged clip's own track kind). Pure planning; the store
 * applies the plan in one mutation and the timeline commits it as one undo step.
 */
import type { TimelineMarker } from '@/types/scene';
import { TIMELINE_SURGERY_EPS, type StartTimeUpdate, type SurgerySpan } from '@/lib/timelineSurgery';
import { normalizeTimelineMarkers } from '@/lib/timelineMarkers';

/** What a ripple drag moves: every track (Shift) or only visual clips / only narration (Shift+Ctrl). */
export type RippleScope = 'all' | 'items' | 'audio';

export interface RipplePlan {
  /** The applied shift (the requested one, clamped). */
  delta: number;
  itemUpdates: StartTimeUpdate[];
  audioUpdates: StartTimeUpdate[];
  /** Markers after the shift (scope `all` only; null when markers stay). */
  markers: TimelineMarker[] | null;
}

/** Scope of a ripple drag from the modifiers held when it starts; null when it is a normal drag. */
export function rippleScopeFor(
  e: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean },
  track: 'items' | 'audio',
): RippleScope | null {
  if (!e.shiftKey) return null;
  return e.ctrlKey || e.metaKey ? track : 'all';
}

/**
 * Shift by `delta` every span in scope whose start is at or after `pivot` (the dragged clip's start
 * before the drag). Moving earlier stops at 0 and at the end of the last in-scope clip that ends at
 * or before the pivot, so the moved block never slides into the clips before it. Clips that start
 * before the pivot and run past it (concurrent visuals) stay and don't limit the move.
 */
export function planRippleShift(
  itemSpans: readonly SurgerySpan[],
  audioSpans: readonly SurgerySpan[],
  markers: readonly TimelineMarker[] | undefined,
  pivot: number,
  delta: number,
  scope: RippleScope,
): RipplePlan {
  const eps = TIMELINE_SURGERY_EPS;
  const pools: SurgerySpan[][] = [];
  const useItems = scope !== 'audio';
  const useAudio = scope !== 'items';
  if (useItems) pools.push([...itemSpans]);
  if (useAudio) pools.push([...audioSpans]);

  let floor = 0;
  let minMovingStart = Infinity;
  for (const pool of pools) {
    for (const s of pool) {
      if (s.start >= pivot - eps) minMovingStart = Math.min(minMovingStart, s.start);
      else if (s.end <= pivot + eps) floor = Math.max(floor, s.end);
    }
  }
  const moving = (s: SurgerySpan) => s.start >= pivot - eps;
  let d = Number.isFinite(delta) ? delta : 0;
  if (Number.isFinite(minMovingStart)) d = Math.max(d, Math.min(0, floor - minMovingStart));

  const shift = (spans: readonly SurgerySpan[]): StartTimeUpdate[] =>
    spans.filter(moving).map((s) => ({ id: s.id, startTime: Math.max(0, s.start + d) }));

  return {
    delta: d,
    itemUpdates: useItems ? shift(itemSpans) : [],
    audioUpdates: useAudio ? shift(audioSpans) : [],
    markers:
      scope === 'all' && markers?.length
        ? normalizeTimelineMarkers(
            markers.map((m) => (m.time >= pivot - eps ? { ...m, time: Math.max(0, m.time + d) } : m)),
          )
        : null,
  };
}

/**
 * Insert here and push: clips just added at the playhead (`added`) get room. Every other clip on
 * any track that starts at or after the earliest added clip moves later by the added block's length
 * (earliest start to latest end), with the markers after it. Clips that start earlier stay, even if
 * they run across that point. Null when nothing was added or the block has no length.
 */
export function planInsertPush(
  itemSpans: readonly SurgerySpan[],
  audioSpans: readonly SurgerySpan[],
  markers: readonly TimelineMarker[] | undefined,
  added: ReadonlySet<string>,
): RipplePlan | null {
  const block = itemSpans.filter((s) => added.has(s.id));
  if (block.length === 0) return null;
  const pivot = Math.min(...block.map((s) => s.start));
  const delta = Math.max(...block.map((s) => s.end)) - pivot;
  if (!(delta > TIMELINE_SURGERY_EPS)) return null;
  const rest = itemSpans.filter((s) => !added.has(s.id));
  return planRippleShift(rest, audioSpans, markers, pivot, delta, 'all');
}
