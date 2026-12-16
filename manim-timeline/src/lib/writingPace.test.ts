import { describe, expect, it } from 'vitest';
import { createSegmentStyle, createTextLine, defaultSceneDefaults } from '@/store/factories';
import { lineGlyphCount, paceWriteSec, planWritingPace } from './writingPace';
import type { AudioTrackItem, SceneItem, TextLineItem } from '@/types/scene';

const defaults = defaultSceneDefaults();

/** A line of `glyphs` letters; at the normal pace (12 a second) it fits in glyphs / 12 seconds. */
function line(id: string, start: number, duration: number, glyphs: number, patch: Partial<TextLineItem> = {}): TextLineItem {
  const text = 'א'.repeat(glyphs);
  return {
    ...createTextLine(defaults, start),
    id,
    duration,
    raw: text,
    segments: [createSegmentStyle(text, false, defaults)],
    ...patch,
  };
}
/** A clip that is never resized. */
const still = (id: string, start: number, duration: number) => line(id, start, duration, 5, { animStyle: 'fade_in' });
const audio = (id: string, startTime: number, duration: number): AudioTrackItem => ({ id, startTime, duration, text: '', audioUrl: '' }) as AudioTrackItem;
const scene = (...list: SceneItem[]) => new Map(list.map((i) => [i.id, i]));
const starts = (plan: ReturnType<typeof planWritingPace>) =>
  Object.fromEntries([...plan.itemUpdates, ...plan.audioUpdates].map((u) => [u.id, Number(u.startTime.toFixed(6))]));

describe('write time from length', () => {
  it('counts written characters, not TeX commands or spaces', () => {
    const segments = [
      createSegmentStyle('אם ', false, defaults),
      createSegmentStyle('\\frac{\\alpha}{2}', true, defaults),
    ];
    expect(lineGlyphCount({ segments })).toBe(4);
  });

  it('follows the pace, with a floor for very short lines', () => {
    expect(paceWriteSec(36, 'normal')).toBe(3);
    expect(paceWriteSec(36, 'calm')).toBe(4.5);
    expect(paceWriteSec(36, 'brisk')).toBe(2);
    expect(paceWriteSec(1, 'brisk')).toBe(0.8);
  });
});

describe('planWritingPace', () => {
  it('keeps every pause when lines get longer and shorter one after the other', () => {
    // a 1→3 s, pause 1, b 5→2 s, pause 0.5, c
    const plan = planWritingPace(scene(line('a', 0, 1, 36), line('b', 2, 5, 24), still('c', 7.5, 1)), [], 'normal');
    expect(Object.fromEntries(plan.durations)).toEqual({ a: 3, b: 2 });
    expect(starts(plan)).toEqual({ b: 4, c: 6.5 });
    expect(plan.lengthDelta).toBeCloseTo(-1);
  });

  it('leaves lines that already fit, fade-ins, transforms and starting lines alone', () => {
    const plan = planWritingPace(
      scene(
        line('fits', 0, 3.2, 36),
        still('fade', 4, 1),
        line('morph', 6, 1, 36, { animStyle: 'transform' }),
        line('there', 0, 1, 36, { visibleAtSceneStart: true }),
        line('empty', 8, 3, 0),
      ),
      [],
      'normal',
    );
    expect(plan.lineCount).toBe(1);
    expect(plan.durations.size).toBe(0);
    expect(plan.itemUpdates).toEqual([]);
  });

  it('pushes once for lines written at the same time', () => {
    const plan = planWritingPace(scene(line('a', 0, 1, 36), line('b', 0, 1, 24), still('next', 1, 1)), [], 'normal');
    expect(starts(plan)).toEqual({ next: 3 });
  });

  it('does not push when a longer clip beside the line already makes room', () => {
    const plan = planWritingPace(scene(line('a', 0, 1, 24), still('axes', 0, 3), still('next', 3, 1)), [], 'normal');
    expect(starts(plan)).toEqual({});
  });

  it('a shorter line pulls later clips only up to the clips beside it', () => {
    const plan = planWritingPace(scene(line('a', 0, 4, 24), still('beside', 1, 2), still('next', 4, 1)), [], 'normal');
    expect(starts(plan)).toEqual({ next: 3 });
  });

  it('a clip that runs past a shortened line still ends before what followed it', () => {
    const plan = planWritingPace(scene(line('a', 0, 4, 24), still('long', 1, 5), still('b', 4, 1), still('after', 6, 1)), [], 'normal');
    expect(starts(plan)).toEqual({});
  });

  it('keeps narration and what it plays over together, and skips narrated lines', () => {
    const plan = planWritingPace(
      scene(line('a', 0, 1, 36), line('said', 3, 1, 36), still('mid', 6, 1), line('linked', 12, 1, 36, { audioTrackId: 'x' })),
      [audio('voice', 2.5, 5)],
      'normal',
    );
    expect([...plan.durations.keys()]).toEqual(['a']);
    expect(plan.narratedCount).toBe(2);
    expect(starts(plan)).toEqual({ said: 5, mid: 8, linked: 14, voice: 4.5 });
  });

  it('changes only the given lines', () => {
    const plan = planWritingPace(scene(line('a', 0, 1, 36), line('b', 1, 1, 36)), [], 'normal', ['b']);
    expect([...plan.durations.keys()]).toEqual(['b']);
    expect(plan.itemUpdates).toEqual([]);
    expect(plan.lengthDelta).toBeCloseTo(2);
  });

  it('maps the playhead and markers without changing their order', () => {
    const plan = planWritingPace(scene(line('a', 0, 5, 12), still('b', 6, 1)), [], 'normal');
    expect(starts(plan)).toEqual({ b: 2 });
    expect([0.5, 3, 5, 6, 7].map(plan.mapTime)).toEqual([0.5, 1, 1, 2, 3]);
  });

  it('never makes clips overlap that followed each other', () => {
    let seed = 7;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let run = 0; run < 300; run++) {
      const list = Array.from({ length: 8 }, (_, i) => {
        const start = Math.round(rnd() * 80) / 8;
        const duration = 0.25 + Math.round(rnd() * 24) / 8;
        return rnd() < 0.7 ? line(`l${i}`, start, duration, 1 + Math.floor(rnd() * 60)) : still(`s${i}`, start, duration);
      });
      const plan = planWritingPace(scene(...list), [], 'normal');
      const moved = new Map(plan.itemUpdates.map((u) => [u.id, u.startTime]));
      const after = (l: TextLineItem) => {
        const start = moved.get(l.id) ?? l.startTime;
        return { start, end: start + (plan.durations.get(l.id) ?? l.duration) };
      };
      for (const a of list) {
        for (const b of list) {
          if (a !== b && a.startTime + a.duration <= b.startTime) {
            expect(after(a).end, `run ${run}: ${a.id} then ${b.id}`).toBeLessThanOrEqual(after(b).start + 1e-6);
          }
        }
      }
    }
  });
});
