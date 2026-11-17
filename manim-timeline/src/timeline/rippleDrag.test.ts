import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTextLine, defaultFrames, defaultSceneDefaults } from '@/store/factories';
import { useSceneStore } from '@/store/useSceneStore';
import type { AudioTrackItem } from '@/types/scene';
import { startRippleDrag } from './rippleDrag';

type Listener = (ev: MouseEvent) => void;
const listeners = new Map<string, Set<Listener>>();
const fakeWindow = {
  addEventListener: (type: string, fn: Listener) => {
    if (!listeners.has(type)) listeners.set(type, new Set());
    listeners.get(type)!.add(fn);
  },
  removeEventListener: (type: string, fn: Listener) => listeners.get(type)?.delete(fn),
};
const fire = (type: string, ev: Partial<MouseEvent> = {}) => {
  for (const fn of [...(listeners.get(type) ?? [])]) fn({ clientX: 0, altKey: false, ...ev } as MouseEvent);
};

function track(id: string, startTime: number, duration: number): AudioTrackItem {
  return { id, text: id, audioUrl: `blob:${id}`, boundaries: [], startTime, duration } as AudioTrackItem;
}

function reset() {
  const config = defaultFrames();
  const defaults = defaultSceneDefaults();
  defaults.timelineMarkers = [{ id: 'm', time: 5 }];
  useSceneStore.getState().loadSceneDocument(
    {
      defaults,
      frames: config.frames,
      startFrameId: config.startFrameId,
      items: [],
      audioItems: [track('n', 0, 4)],
    },
    42,
  );
  for (const [id, t] of [
    ['a', 0],
    ['b', 3],
  ] as const) {
    const line = createTextLine(defaultSceneDefaults());
    line.id = id;
    line.raw = id;
    line.startTime = t;
    useSceneStore.getState().addItem(line);
  }
  useSceneStore.temporal.getState().clear();
}

const start = (id: string) => useSceneStore.getState().items.get(id)!.startTime;

describe('ripple drag', () => {
  beforeEach(() => {
    vi.stubGlobal('window', fakeWindow);
    listeners.clear();
    reset();
  });
  afterEach(() => vi.unstubAllGlobals());

  const begin = (scope: 'all' | 'items' | 'audio', onClick = () => {}) =>
    startRippleDrag({
      e: { clientX: 0 } as React.MouseEvent,
      pivot: 0,
      clipDuration: 1,
      scope,
      pxPerSecond: 100,
      itemsMap: useSceneStore.getState().items,
      onClick,
    });

  it('pushes the whole timeline from 0 and undoes it in one step', () => {
    begin('all');
    fire('mousemove', { clientX: 100, altKey: true });
    fire('mousemove', { clientX: 200, altKey: true });
    fire('mouseup');
    const s = useSceneStore.getState();
    expect([start('a'), start('b')]).toEqual([2, 5]);
    expect(s.audioItems[0]!.startTime).toBe(2);
    expect(s.defaults.timelineMarkers?.[0]?.time).toBe(7);

    expect(useSceneStore.temporal.getState().pastStates.length).toBe(1);
    useSceneStore.temporal.getState().undo();
    const u = useSceneStore.getState();
    expect([start('a'), start('b')]).toEqual([0, 3]);
    expect(u.audioItems[0]!.startTime).toBe(0);
    expect(u.defaults.timelineMarkers?.[0]?.time).toBe(5);
  });

  it('Shift+Ctrl on a visual moves only visuals', () => {
    begin('items');
    fire('mousemove', { clientX: 150, altKey: true });
    fire('mouseup');
    expect([start('a'), start('b')]).toEqual([1.5, 4.5]);
    expect(useSceneStore.getState().audioItems[0]!.startTime).toBe(0);
    expect(useSceneStore.getState().defaults.timelineMarkers?.[0]?.time).toBe(5);
  });

  it('a press without moving is a Shift+click: nothing moves, no history', () => {
    const onClick = vi.fn();
    begin('all', onClick);
    fire('mousemove', { clientX: 1 });
    fire('mouseup');
    expect(onClick).toHaveBeenCalledOnce();
    expect([start('a'), start('b')]).toEqual([0, 3]);
    expect(useSceneStore.temporal.getState().pastStates.length).toBe(0);
    expect(useSceneStore.temporal.getState().isTracking).toBe(true);
  });
});
