import { beforeEach, describe, expect, it } from 'vitest';
import { createShape } from '@/store/factories';
import { addToSelection } from '@/store/addToSelection';
import { useSceneStore } from '@/store/useSceneStore';

const undoSteps = () => useSceneStore.temporal.getState().pastStates.length;

beforeEach(() => {
  useSceneStore.setState((s) => {
    s.items.clear();
    for (const id of ['a', 'b', 'c']) s.items.set(id, { ...createShape(0), id });
    s.selectedIds = new Set(['a']);
    s.inspectedId = 'a';
  });
  useSceneStore.temporal.getState().clear();
});

describe('addToSelection', () => {
  it('adds to what is selected, opens the last one, and is no undo step', () => {
    expect(addToSelection(['b', 'c'])).toBe(2);
    const s = useSceneStore.getState();
    expect([...s.selectedIds].sort()).toEqual(['a', 'b', 'c']);
    expect(s.inspectedId).toBe('c');
    expect(undoSteps()).toBe(0);
  });

  it('skips ids already selected or not in the scene', () => {
    expect(addToSelection(['a', 'gone'])).toBe(0);
    const s = useSceneStore.getState();
    expect([...s.selectedIds]).toEqual(['a']);
    expect(s.inspectedId).toBe('a');
  });
});
