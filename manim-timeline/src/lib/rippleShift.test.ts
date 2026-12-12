import { describe, expect, it } from 'vitest';
import { planInsertPush, planRippleShift, rippleScopeFor } from './rippleShift';
import type { SurgerySpan } from './timelineSurgery';

const span = (id: string, start: number, end: number): SurgerySpan => ({ id, start, end, label: id });

const items = [span('a', 0, 2), span('b', 2, 5), span('c', 6, 8), span('long', 1, 7)];
const audio = [span('n1', 0, 3), span('n2', 4, 9)];
const markers = [
  { id: 'm1', time: 1 },
  { id: 'm2', time: 6.5 },
];

describe('rippleScopeFor', () => {
  const ev = (shiftKey: boolean, ctrlKey = false, metaKey = false) => ({ shiftKey, ctrlKey, metaKey });
  it('is a normal drag without Shift', () => {
    expect(rippleScopeFor(ev(false), 'items')).toBeNull();
    expect(rippleScopeFor(ev(false, true), 'audio')).toBeNull();
  });
  it('moves every track with Shift and only the own track with Shift+Ctrl (or Cmd)', () => {
    expect(rippleScopeFor(ev(true), 'items')).toBe('all');
    expect(rippleScopeFor(ev(true, true), 'items')).toBe('items');
    expect(rippleScopeFor(ev(true, false, true), 'audio')).toBe('audio');
  });
});

describe('planRippleShift', () => {
  it('moves everything starting at or after the pivot, on every track, with the markers', () => {
    const p = planRippleShift(items, audio, markers, 2, 3, 'all');
    expect(p.delta).toBe(3);
    expect(p.itemUpdates).toEqual([
      { id: 'b', startTime: 5 },
      { id: 'c', startTime: 9 },
    ]);
    expect(p.audioUpdates).toEqual([{ id: 'n2', startTime: 7 }]);
    expect(p.markers?.map((m) => [m.id, m.time])).toEqual([
      ['m1', 1],
      ['m2', 9.5],
    ]);
  });

  it('pushes the whole video from 0 (the "record over a finished video" case)', () => {
    const p = planRippleShift(items, audio, markers, 0, 1.5, 'all');
    expect(p.itemUpdates.map((u) => u.startTime)).toEqual([1.5, 3.5, 7.5, 2.5]);
    expect(p.audioUpdates.map((u) => u.startTime)).toEqual([1.5, 5.5]);
  });

  it('Shift+Ctrl on a visual moves only visuals; on narration only narration; markers stay', () => {
    const v = planRippleShift(items, audio, markers, 2, 1, 'items');
    expect(v.itemUpdates.map((u) => u.id)).toEqual(['b', 'c']);
    expect(v.audioUpdates).toEqual([]);
    expect(v.markers).toBeNull();
    const n = planRippleShift(items, audio, markers, 4, 1, 'audio');
    expect(n.itemUpdates).toEqual([]);
    expect(n.audioUpdates).toEqual([{ id: 'n2', startTime: 5 }]);
  });

  it('stops a move to the left at the end of the last clip before the pivot', () => {
    // Visual 'b' starts at 2 right after 'a' (ends 2): it cannot move left at all.
    expect(planRippleShift(items, audio, markers, 2, -1, 'items').delta).toBeCloseTo(0);
    // Narration 'n2' starts at 4, 'n1' ends at 3: at most 1 s to the left.
    expect(planRippleShift(items, audio, markers, 4, -3, 'audio').delta).toBeCloseTo(-1);
    // Across all tracks, 'c' at 6 after 'b' (ends 5): the clip that runs across the pivot ('long')
    // does not limit it.
    expect(planRippleShift(items, audio, markers, 6, -5, 'items').delta).toBeCloseTo(-1);
  });

  it('never moves a clip before 0', () => {
    const p = planRippleShift([span('x', 2, 3)], [], undefined, 2, -10, 'all');
    expect(p.delta).toBeCloseTo(-2);
    expect(p.itemUpdates).toEqual([{ id: 'x', startTime: 0 }]);
  });
});

describe('planInsertPush', () => {
  it('pushes every clip at or after the inserted block by its length, on every track, with the markers', () => {
    const withNew = [...items, span('new', 2, 3.5)];
    const p = planInsertPush(withNew, audio, markers, new Set(['new']))!;
    expect(p.delta).toBe(1.5);
    expect(p.itemUpdates).toEqual([
      { id: 'b', startTime: 3.5 },
      { id: 'c', startTime: 7.5 },
    ]);
    expect(p.audioUpdates).toEqual([{ id: 'n2', startTime: 5.5 }]);
    expect(p.markers?.map((m) => [m.id, m.time])).toEqual([
      ['m1', 1],
      ['m2', 8],
    ]);
  });
  it('makes room for a block of several new clips (an axes and its plot)', () => {
    const withNew = [...items, span('axes', 6, 8), span('plot', 7, 9)];
    const p = planInsertPush(withNew, [], undefined, new Set(['axes', 'plot']))!;
    expect(p.delta).toBe(3);
    expect(p.itemUpdates).toEqual([{ id: 'c', startTime: 9 }]);
  });
  it('does nothing when no clip was added or the new clip has no length', () => {
    expect(planInsertPush(items, audio, markers, new Set())).toBeNull();
    expect(planInsertPush([...items, span('z', 4, 4)], audio, markers, new Set(['z']))).toBeNull();
  });
});
