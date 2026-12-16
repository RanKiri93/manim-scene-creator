/**
 * Writing pace: how fast text lines are written, in characters per second, and the plan that gives
 * lines a write time that fits their length. Later clips, narration and markers move with the lines
 * before them, so the pauses between clips stay as they were. Pure; `store/applyWritingPace.ts`
 * applies the plan.
 */
import type { AudioTrackItem, ItemId, SceneItem, TextLineItem } from '@/types/scene';
import { isAudioBindingNone } from '@/lib/audioBinding';
import { segmentGlyphCount } from '@/lib/segmentAnimDurations';
import {
  collectSurgerySpans,
  TIMELINE_SURGERY_EPS,
  type StartTimeUpdate,
  type SurgerySpan,
} from '@/lib/timelineSurgery';

export type WritingPace = 'calm' | 'normal' | 'brisk';

/** Characters written per second at each pace. */
export const PACE_CHARS_PER_SEC: Record<WritingPace, number> = { calm: 8, normal: 12, brisk: 18 };

/** Even a one-letter line takes this long. */
export const MIN_WRITE_SEC = 0.8;

/** A line within this share of its fitting time is left alone. */
const PACE_TOLERANCE = 0.25;

/** Narration this close to a line can set its timing in the export (see `lineCodegen.ts`). */
const NARRATION_SNAP_SEC = 0.15;

/** Characters a text line writes. */
export function lineGlyphCount(line: Pick<TextLineItem, 'segments'>): number {
  return line.segments.reduce((n, seg) => n + segmentGlyphCount(seg), 0);
}

/** Write time (seconds) that fits `glyphs` characters at a pace. */
export function paceWriteSec(glyphs: number, pace: WritingPace): number {
  return Math.max(MIN_WRITE_SEC, Math.round((glyphs / PACE_CHARS_PER_SEC[pace]) * 20) / 20);
}

/** Whether a line is written stroke by stroke on the timeline and has something to write. */
function isWrittenLine(item: SceneItem | undefined): item is TextLineItem {
  return (
    item?.kind === 'textLine' &&
    (item.animStyle ?? 'write') === 'write' &&
    item.visibleAtSceneStart !== true &&
    lineGlyphCount(item) > 0
  );
}

/** Whether narration sets this line's timing: it is linked to a clip, or one plays while it writes. */
function isNarrated(line: TextLineItem, span: SurgerySpan, audioSpans: readonly SurgerySpan[]): boolean {
  if (line.audioTrackId && !isAudioBindingNone(line.audioTrackId)) return true;
  return audioSpans.some(
    (a) =>
      a.start < span.end + NARRATION_SNAP_SEC - TIMELINE_SURGERY_EPS &&
      a.end > span.start - NARRATION_SNAP_SEC + TIMELINE_SURGERY_EPS,
  );
}

export interface WritingPacePlan {
  /** Written lines that were looked at and are free to change (not timed by narration). */
  lineCount: number;
  /** Written lines left alone because narration sets their timing. */
  narratedCount: number;
  /** New write time (segment waits not included) per line that changes. */
  durations: Map<ItemId, number>;
  itemUpdates: StartTimeUpdate[];
  audioUpdates: StartTimeUpdate[];
  /** Change of the scene's last clip end, in seconds. */
  lengthDelta: number;
  /** Where a time on the old timeline lands on the new one (playhead, markers). */
  mapTime: (t: number) => number;
}

/** Shift of everything from `start` on, and the old time (`at`) the earlier clips end. */
interface ShiftStep {
  start: number;
  at: number;
  shift: number;
}

/**
 * Plan fitting write times for the written lines among `ids` (all of the scene's when omitted).
 *
 * Going through the clip starts in order, the shift changes only where a resized line has ended
 * since the previous start: the next clip keeps its pause after the last clip that ended before it.
 * Everything from there on moves by the same amount, so clips that belong together stay together.
 * Clips still running at that point keep the order they had with the clips after them.
 */
export function planWritingPace(
  items: Map<ItemId, SceneItem>,
  audioItems: readonly AudioTrackItem[],
  pace: WritingPace,
  ids?: Iterable<ItemId>,
): WritingPacePlan {
  const eps = TIMELINE_SURGERY_EPS;
  const { itemSpans, audioSpans } = collectSurgerySpans(items, audioItems);
  const wanted = ids ? new Set(ids) : null;

  const durations = new Map<ItemId, number>();
  const growth = new Map<string, number>();
  let lineCount = 0;
  let narratedCount = 0;
  for (const span of itemSpans) {
    const item = items.get(span.id);
    if ((wanted && !wanted.has(span.id)) || !isWrittenLine(item)) continue;
    if (isNarrated(item, span, audioSpans)) {
      narratedCount++;
      continue;
    }
    lineCount++;
    const fit = paceWriteSec(lineGlyphCount(item), pace);
    if (Math.abs(item.duration - fit) <= PACE_TOLERANCE * fit + eps) continue;
    durations.set(item.id, fit);
    growth.set(item.id, fit - item.duration);
  }

  const spans = [...itemSpans, ...audioSpans].sort((a, b) => a.start - b.start);
  const steps: ShiftStep[] = [];
  const placed: { span: SurgerySpan; shift: number; newEnd: number }[] = [];
  const pending = new Set(growth.keys());
  let shift = 0;

  const stepTo = (start: number) => {
    const ended = placed.filter((p) => p.span.end <= start + eps);
    const due = ended.filter((p) => pending.has(p.span.id));
    if (due.length === 0) return;
    for (const p of due) pending.delete(p.span.id);
    const oldFloor = Math.max(...ended.map((p) => p.span.end));
    const newFloor = Math.max(...ended.map((p) => p.newEnd));
    const running = placed.filter((p) => p.span.end > start + eps).map((p) => p.shift);
    shift = Math.max(newFloor - oldFloor, ...running);
    steps.push({ start, at: oldFloor, shift });
  };

  for (let i = 0; i < spans.length; ) {
    const start = spans[i]!.start;
    if (pending.size > 0) stepTo(start);
    for (; i < spans.length && spans[i]!.start <= start + eps; i++) {
      const span = spans[i]!;
      placed.push({ span, shift, newEnd: span.end + shift + (growth.get(span.id) ?? 0) });
    }
  }
  if (pending.size > 0) stepTo(Infinity);

  const shifts = new Map(placed.map((p) => [p.span, p.shift]));
  const updatesFor = (list: readonly SurgerySpan[]): StartTimeUpdate[] =>
    list
      .filter((s) => Math.abs(shifts.get(s)!) > eps)
      .map((s) => ({ id: s.id, startTime: Math.max(0, s.start + shifts.get(s)!) }));

  const mapTime = (t: number): number => {
    let moved = t;
    let next: ShiftStep | undefined;
    for (const step of steps) {
      if (t < step.at - eps) {
        next = step;
        break;
      }
      moved = t + step.shift;
    }
    // Inside a line that got shorter: no later than where the clips after it now begin.
    return Math.max(0, next ? Math.min(moved, next.at + next.shift) : moved);
  };

  const oldEnd = Math.max(0, ...placed.map((p) => p.span.end));
  const newEnd = Math.max(0, ...placed.map((p) => p.newEnd));
  return {
    lineCount,
    narratedCount,
    durations,
    itemUpdates: updatesFor(itemSpans),
    audioUpdates: updatesFor(audioSpans),
    lengthDelta: newEnd - oldEnd,
    mapTime,
  };
}
