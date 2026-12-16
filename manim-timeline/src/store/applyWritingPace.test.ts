import { beforeEach, describe, expect, it } from 'vitest';
import { createExitAnimation, createSegmentStyle, createTextLine, defaultSceneDefaults } from '@/store/factories';
import { useSceneStore } from '@/store/useSceneStore';
import { applyWritingPace } from '@/store/applyWritingPace';

const defaults = defaultSceneDefaults();

function line(id: string, start: number, duration: number, texts: string[]) {
  const l = createTextLine(defaults, start);
  l.id = id;
  l.duration = duration;
  l.raw = texts.join('||');
  l.segments = texts.map((text) => createSegmentStyle(text, false, defaults));
  return l;
}

const st = () => useSceneStore.getState();
const item = (id: string) => st().items.get(id)!;

describe('applyWritingPace', () => {
  beforeEach(() => {
    useSceneStore.setState((s) => {
      s.items.clear();
      s.audioItems = [];
      const a = line('a', 0, 1, ['א'.repeat(24), 'ב'.repeat(12)]);
      a.segments[0]!.animSec = 0.25;
      a.segments[1]!.animSec = 0.75;
      a.segments[1]!.waitAfterSec = 0.5;
      const exit = createExitAnimation(['a'], 2, 1);
      exit.id = 'exit';
      for (const it of [a, exit, line('b', 4, 1, ['ג'.repeat(12)])]) s.items.set(it.id, it);
      s.defaults.timelineMarkers = [{ id: 'm', time: 4 }];
      s.currentTime = 4;
    });
    useSceneStore.temporal.getState().clear();
  });

  it('resizes the line, keeps its own split and waits, and moves the rest with it', () => {
    expect(applyWritingPace('normal')).toBe(1);
    const a = item('a');
    if (a.kind !== 'textLine') throw new Error('expected a line');
    expect(a.duration).toBe(3);
    expect(a.segments.map((s) => s.animSec)).toEqual([expect.closeTo(0.75), expect.closeTo(2.25)]);
    expect(a.segments[1]!.waitAfterSec).toBe(0.5);
    expect(item('exit').startTime).toBeCloseTo(4);
    expect(item('b').startTime).toBeCloseTo(6);
    expect(st().defaults.timelineMarkers![0]!.time).toBeCloseTo(6);
    expect(st().currentTime).toBeCloseTo(6);
  });

  it('is one undo step', () => {
    applyWritingPace('normal');
    expect(useSceneStore.temporal.getState().pastStates).toHaveLength(1);
    useSceneStore.temporal.getState().undo();
    expect(item('a')).toMatchObject({ duration: 1 });
    expect(item('b').startTime).toBe(4);
    expect(st().defaults.timelineMarkers![0]!.time).toBe(4);
    useSceneStore.temporal.getState().redo();
    expect(item('b').startTime).toBeCloseTo(6);
  });

  it('does nothing the second time', () => {
    applyWritingPace('normal');
    expect(applyWritingPace('normal')).toBe(0);
    expect(useSceneStore.temporal.getState().pastStates).toHaveLength(1);
  });
});
