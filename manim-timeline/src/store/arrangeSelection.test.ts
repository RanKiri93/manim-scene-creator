import { beforeEach, describe, expect, it } from 'vitest';
import { createShape } from '@/store/factories';
import { arrangeSelected, nudgeSelected } from '@/store/arrangeSelection';
import { useSceneStore } from '@/store/useSceneStore';

const xs = () => ['a', 'b'].map((id) => (useSceneStore.getState().items.get(id) as { x: number }).x);
const undoSteps = () => useSceneStore.temporal.getState().pastStates.length;

beforeEach(() => {
  useSceneStore.setState((s) => {
    s.items.clear();
    for (const [id, x] of [['a', 0], ['b', 3]] as const) {
      s.items.set(id, { ...createShape(0), id, shapeType: 'rectangle', width: 2, height: 1, x, y: x });
    }
    s.selectedIds = new Set(['a', 'b']);
  });
  useSceneStore.temporal.getState().clear();
});

describe('arranging the selection', () => {
  it('aligns everything in one undo step, and a repeat adds none', () => {
    expect(arrangeSelected('right')).toBe(true);
    expect(xs()).toEqual([3, 3]);
    expect(undoSteps()).toBe(1);
    expect(arrangeSelected('right')).toBe(false);
    expect(undoSteps()).toBe(1);
    useSceneStore.temporal.getState().undo();
    expect(xs()).toEqual([0, 3]);
  });

  it('a quick run of arrow presses is one undo step; a pause or another edit starts a new one', () => {
    nudgeSelected(0.1, 0, 1000);
    nudgeSelected(0.1, 0, 1100);
    nudgeSelected(0.1, 0, 1200);
    expect(xs()).toEqual([0.3, 3.3]);
    expect(undoSteps()).toBe(1);
    nudgeSelected(0.1, 0, 5000);
    expect(undoSteps()).toBe(2);
    useSceneStore.getState().setItemPosition('a', 0, 0);
    nudgeSelected(0.1, 0, 5100);
    expect(undoSteps()).toBe(4);
    const history = useSceneStore.temporal.getState();
    history.undo(3);
    expect(xs()).toEqual([0.3, 3.3]);
    history.undo();
    expect(xs()).toEqual([0, 3]);
    history.redo();
    expect(xs()).toEqual([0.3, 3.3]);
  });

  it('leaves a locked object where it is: arrows move the rest, Align is refused', () => {
    useSceneStore.getState().updateItem('a', { locked: true });
    useSceneStore.temporal.getState().clear();
    expect(nudgeSelected(0.5, 0, 1000)).toBe(true);
    expect(xs()).toEqual([0, 3.5]);
    expect(arrangeSelected('left')).toBe(false);
    expect(xs()).toEqual([0, 3.5]);
    useSceneStore.getState().select('a');
    expect(nudgeSelected(0.5, 0, 9000)).toBe(false);
    expect(xs()).toEqual([0, 3.5]);
  });

  it('does nothing with nothing selected', () => {
    useSceneStore.getState().clearSelection();
    expect(nudgeSelected(0.1, 0)).toBe(false);
    expect(undoSteps()).toBe(0);
  });
});
