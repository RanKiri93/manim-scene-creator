import { describe, expect, it } from 'vitest';
import { arrangeDeltas, arrangeSelection, placementMovedBy, planMoves, type ArrangeAction } from './arrange';
import { resolvePosition } from './resolvePosition';
import { exportManimCode } from '@/codegen/manimExporter';
import { createShape, createTargetAnimation, createTextLine, defaultSceneDefaults } from '@/store/factories';
import type { ItemId, MeasureResult, PosStep, SceneItem, ShapeItem } from '@/types/scene';

function box(id: string, x: number, y: number, width: number, height: number, posSteps?: PosStep[]): ShapeItem {
  return { ...createShape(0), id, shapeType: 'rectangle', x, y, width, height, scale: 1, rotationDeg: 0, ...(posSteps ? { posSteps } : {}) };
}
const mapOf = (...items: SceneItem[]) => new Map<ItemId, SceneItem>(items.map((it) => [it.id, it]));

/** Runs an action on everything in `items` and returns the items as they end up. */
function run(items: Map<ItemId, SceneItem>, action: ArrangeAction, time = 0, ids = [...items.keys()]) {
  const sel = arrangeSelection(ids, items, time, 'f');
  expect(sel.blocked).toBeNull();
  const out = new Map(items);
  for (const [id, p] of planMoves(items, arrangeDeltas(sel.boxes, action))) out.set(id, { ...out.get(id)!, ...p } as SceneItem);
  return out;
}
const at = (items: Map<ItemId, SceneItem>, id: string) => resolvePosition(items.get(id)!, items);

describe('arrange', () => {
  it('aligns outer edges and centres, and leaves the other axis alone', () => {
    const items = mapOf(box('a', 0, 3, 2, 1), box('b', 3, 0, 4, 1), box('c', -2, -3, 1, 1));
    const right = run(items, 'right');
    expect([at(right, 'a'), at(right, 'b'), at(right, 'c')]).toEqual([{ x: 4, y: 3 }, { x: 3, y: 0 }, { x: 4.5, y: -3 }]);
    const left = run(items, 'left');
    expect(['a', 'b', 'c'].map((id) => at(left, id).x)).toEqual([-1.5, -0.5, -2]);
    const row = run(items, 'centerY');
    expect(['a', 'b', 'c'].map((id) => at(row, id).y)).toEqual([0, 0, 0]);
  });

  it('makes equal gaps between objects of different heights, keeping the outer two', () => {
    const items = mapOf(box('top', 0, 3, 1, 1), box('tall', 1, 2, 1, 2), box('low', 2, 0.6, 1, 0.5), box('end', 0, -3, 1, 1));
    const out = run(items, 'spaceY');
    expect(at(out, 'top').y).toBe(3);
    expect(at(out, 'end').y).toBe(-3);
    const gaps = [2.5 - (at(out, 'tall').y + 1), at(out, 'tall').y - 1 - (at(out, 'low').y + 0.25), at(out, 'low').y - 0.25 - -2.5];
    for (const g of gaps) expect(g).toBeCloseTo(2.5 / 3, 5);
    expect(at(out, 'tall').x).toBe(1);
  });

  it('aligns text by its ink, not by its centre', () => {
    const measure = { widthInk: 2, heightInk: 0.5, inkLeftX: -0.9, inkRightX: 1.1, inkBottomY: -0.2, inkTopY: 0.3 } as MeasureResult;
    const line = { ...createTextLine(defaultSceneDefaults()), id: 't', x: 0, y: 0, scale: 1, measure };
    const out = run(mapOf(line, box('b', 4, 0, 2, 1)), 'right');
    expect(at(out, 't').x).toBeCloseTo(5 - 1.1, 6);
  });

  it('keeps positioning steps, and an object placed next to a moved one still arrives', () => {
    const items = mapOf(
      box('a', 0, 2, 2, 1),
      box('b', 0, 0, 1, 1, [{ kind: 'next_to', refKind: 'shape', refId: 'a', dir: 'DOWN', buff: 0.5, alignedEdge: null, refSegmentIndex: null, selfSegmentIndex: null, bounds: null }]),
      box('c', 5, -2, 2, 1),
    );
    const out = run(items, 'right');
    expect(at(out, 'a').x).toBeCloseTo(5, 5);
    expect(at(out, 'b').x).toBeCloseTo(5.5, 5);
    const steps = (out.get('b') as ShapeItem).posSteps;
    expect(steps.map((s) => s.kind)).toEqual(['next_to', 'shift']);
    // Again: nothing left to move, and no second shift piles up.
    expect(planMoves(out, arrangeDeltas(arrangeSelection(out.keys(), out, 0, 'f').boxes, 'right')).size).toBe(0);
  });

  it('folds a move into the last step instead of adding more', () => {
    const steps = (posSteps: PosStep[], dx: number, dy: number) => placementMovedBy(box('a', 0, 0, 1, 1, posSteps), dx, dy).posSteps;
    const edge: PosStep = { kind: 'to_edge', edge: 'RIGHT', buff: 0.3 };
    expect(steps([edge, { kind: 'set_y', y: 1 }], 0, 0.5)).toEqual([edge, { kind: 'set_y', y: 1.5 }]);
    expect(steps([edge, { kind: 'shift', dx: 1, dy: 0 }], 0.5, 0)).toEqual([edge, { kind: 'shift', dx: 1.5, dy: 0 }]);
    expect(steps([edge, { kind: 'shift', dx: 1, dy: 0 }], -1, 0)).toEqual([edge]);
  });

  it('aligns what is seen at the playhead after a move clip', () => {
    const move = createTargetAnimation('move', ['a'], 1, 1);
    Object.assign(move, { id: 'm', targets: [{ targetId: 'a', dx: 1, dy: 0 }] });
    const items = mapOf(box('a', 0, 1, 2, 1), box('b', 4, 0, 2, 1), move);
    expect(at(run(items, 'right', 5, ['a', 'b']), 'a').x).toBeCloseTo(3, 6);
    expect(at(run(items, 'right', 0, ['a', 'b']), 'a').x).toBeCloseTo(4, 6);
  });

  it('is blocked across frames and for unmeasured text, and skips effects', () => {
    const a = box('a', 0, 0, 1, 1);
    const b = { ...box('b', 1, 1, 1, 1), frameId: 'other' };
    expect(arrangeSelection(['a', 'b'], mapOf(a, b), 0, 'f').blocked).toContain('different frames');
    const line = { ...createTextLine(defaultSceneDefaults()), id: 't' };
    expect(arrangeSelection(['a', 't'], mapOf(a, line), 0, null).blocked).toContain('measured');
    const move = createTargetAnimation('move', ['a'], 1, 1);
    expect(arrangeSelection(['a', move.id, 'gone'], mapOf(a, move), 0, null).ids).toEqual(['a']);
  });

  it('exports the arranged place', () => {
    const out = run(mapOf(box('a', 0, 2, 2, 1), box('b', 4, 0, 2, 1)), 'right');
    expect(exportManimCode([...out.values()], { fullFile: true, defaults: defaultSceneDefaults() })).toContain('.move_to([4.000000, 2.000000, 0])');
  });
});
