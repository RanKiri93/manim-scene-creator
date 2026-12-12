import { beforeEach, describe, expect, it } from 'vitest';
import { createTextLine, defaultSceneDefaults } from '@/store/factories';
import { useSceneStore } from '@/store/useSceneStore';
import { insertWithPush } from '@/store/insertWithPush';

const defaults = defaultSceneDefaults();

function line(id: string, start: number, duration: number) {
  const l = createTextLine(defaults, start);
  l.id = id;
  l.duration = duration;
  return l;
}

function reset() {
  useSceneStore.temporal.getState().clear();
  useSceneStore.setState((s) => {
    s.items.clear();
    for (const l of [line('before', 0, 2), line('result', 4, 2), line('after', 7, 1)]) s.items.set(l.id, l);
    s.defaults.timelineMarkers = [{ id: 'm', time: 5 }];
    s.selectedIds.clear();
  });
  useSceneStore.temporal.getState().clear();
}

const startOf = (id: string) => useSceneStore.getState().items.get(id)?.startTime;
const addHeading = () => useSceneStore.getState().addItem(line('heading', 4, 1.5));

describe('insertWithPush', () => {
  beforeEach(reset);

  it('adds at the playhead and pushes the clips from there on by the new clip length', () => {
    expect(insertWithPush(addHeading)).toBe(true);
    expect(startOf('heading')).toBe(4);
    expect(startOf('before')).toBe(0);
    expect(startOf('result')).toBe(5.5);
    expect(startOf('after')).toBe(8.5);
    expect(useSceneStore.getState().defaults.timelineMarkers?.[0]?.time).toBe(6.5);
  });

  it('undoes the insert and the push in one step', () => {
    insertWithPush(addHeading);
    useSceneStore.temporal.getState().undo();
    expect(useSceneStore.getState().items.has('heading')).toBe(false);
    expect(startOf('result')).toBe(4);
    expect(startOf('after')).toBe(7);
    useSceneStore.temporal.getState().redo();
    expect(startOf('heading')).toBe(4);
    expect(startOf('result')).toBe(5.5);
  });

  it('a plain add (no push) leaves the other clips where they are', () => {
    addHeading();
    expect(startOf('result')).toBe(4);
  });

  it('changes nothing when the action adds nothing', () => {
    expect(insertWithPush(() => {})).toBe(false);
    expect(startOf('result')).toBe(4);
    expect(useSceneStore.temporal.getState().pastStates.length).toBe(0);
  });
});
