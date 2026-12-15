import { beforeEach, describe, expect, it } from 'vitest';
import { PASTE_OFFSET } from '@/lib/objectClipboard';
import { resolvePosition } from '@/lib/resolvePosition';
import { exportManimCode } from '@/codegen/manimExporter';
import {
  createAxes,
  createExitAnimation,
  createGraphArea,
  createGraphDotItem,
  createGraphPlot,
  createImageItem,
  createShape,
  createTextLine,
  defaultFrames,
  defaultSceneDefaults,
} from '@/store/factories';
import { copySelectedObjects, cutSelectedObjects, pasteObjects, useObjectClipboard } from '@/store/objectClipboard';
import { useProjectScenesStore } from '@/store/useProjectScenesStore';
import { useSceneStore } from '@/store/useSceneStore';
import { PROJECT_VERSION } from '@/lib/constants';
import type { ItemId, SceneItem } from '@/types/scene';

const st = () => useSceneStore.getState();
const defaults = defaultSceneDefaults();
const steps = () => useSceneStore.temporal.getState().pastStates.length;

function load(items: SceneItem[], extra: Partial<ReturnType<typeof defaultFrames>> = {}): void {
  st().loadSceneDocument({ defaults, ...defaultFrames(), ...extra, items }, PROJECT_VERSION);
}
function select(...ids: ItemId[]): void {
  useSceneStore.setState({ selectedIds: new Set(ids) });
}
/** Paste at `time`; returns the new items. */
function pasteAt(time: number): SceneItem[] {
  const before = new Set(st().items.keys());
  useSceneStore.setState({ currentTime: time });
  expect(pasteObjects()).toBe(true);
  return [...st().items.values()].filter((it) => !before.has(it.id));
}
function ofKind<K extends SceneItem['kind']>(items: SceneItem[], kind: K): Extract<SceneItem, { kind: K }> {
  const it = items.find((i) => i.kind === kind);
  if (!it) throw new Error(`no ${kind}`);
  return it as Extract<SceneItem, { kind: K }>;
}
const line = (id: string, start: number, y = 0) => ({ ...createTextLine(defaults, start), id, raw: id, y });
const box = (id: string, start: number, x = 0) => ({ ...createShape(start), id, x });
const exit = (id: string, start: number, targetId: string) => ({ ...createExitAnimation([targetId], start, 1), id });

beforeEach(() => {
  useObjectClipboard.setState({ clip: null, notice: null });
  load([]);
});

describe('copy and paste in one scene', () => {
  it('starts at the playhead, keeps the rhythm, selects the copies and undoes in one step', () => {
    load([line('a', 1, 1), line('b', 3, -1)]);
    select('b', 'a');
    expect(copySelectedObjects()).toBe(true);
    const copies = pasteAt(10);
    expect(copies.map((it) => it.startTime)).toEqual([10, 12]);
    expect(copies.map((it) => (it as { raw: string }).raw)).toEqual(['a', 'b']);
    expect([...st().selectedIds].sort()).toEqual(copies.map((it) => it.id).sort());
    expect(steps()).toBe(1);
    useSceneStore.temporal.getState().undo();
    expect([...st().items.keys()]).toEqual(['a', 'b']);
  });

  it('steps aside from what is still on the stage, every time', () => {
    load([box('a', 0, 2)]);
    select('a');
    copySelectedObjects();
    const first = ofKind(pasteAt(5), 'shape');
    const second = ofKind(pasteAt(5), 'shape');
    const at = (it: SceneItem) => resolvePosition(it, st().items);
    expect(at(first).x).toBeCloseTo(2 + PASTE_OFFSET);
    expect(at(second).x).toBeCloseTo(2 + 2 * PASTE_OFFSET);
    expect(at(second).y).toBeCloseTo(at(st().items.get('a')!).y - 2 * PASTE_OFFSET);
  });

  it('keeps the exact place when the original has left the stage', () => {
    load([box('a', 0, 2), exit('x', 3, 'a')]);
    select('a');
    copySelectedObjects();
    expect(ofKind(pasteAt(6), 'shape').x).toBe(2);
  });

  it('copies of animations act on the copied object, or on the original when it was not copied', () => {
    load([box('a', 0), exit('x', 3, 'a')]);
    select('a', 'x');
    copySelectedObjects();
    const both = pasteAt(10);
    expect(ofKind(both, 'exit_animation').targets[0]!.targetId).toBe(ofKind(both, 'shape').id);
    select('x');
    copySelectedObjects();
    expect(ofKind(pasteAt(8), 'exit_animation').targets[0]!.targetId).toBe('a');
  });

  it('graph parts stay on their axes and keep their plot', () => {
    const axes = { ...createAxes(defaults, 0), id: 'ax' };
    const plot = { ...createGraphPlot('ax', 1), id: 'p' };
    const area = { ...createGraphArea('ax', 2), id: 'ar' };
    area.mode = { areaKind: 'underCurve', xMin: 0, xMax: 1, curve: { sourceKind: 'plot', plotId: 'p' }, showBoundaryPlot: false } as typeof area.mode;
    load([axes, plot, area]);
    select('ar');
    copySelectedObjects();
    const copies = pasteAt(9);
    expect(copies).toHaveLength(1);
    expect(ofKind(copies, 'graphArea')).toMatchObject({ axesId: 'ax', mode: { curve: { plotId: 'p' } } });
  });

  it('a transform is kept with its source and becomes plain writing without it', () => {
    const b = line('b', 3);
    b.animStyle = 'transform';
    b.transformConfig = {
      sourceLineId: 'a', sourceLineIds: ['a'], mode: 'whole', segmentPairs: {},
      unmappedSourceBehavior: 'fade_out', unmappedTargetBehavior: 'fade_in',
    };
    load([line('a', 0), b]);
    select('a', 'b');
    copySelectedObjects();
    const [a2, b2] = pasteAt(10) as [SceneItem, ReturnType<typeof line>];
    expect(b2.transformConfig).toMatchObject({ sourceLineId: a2.id, sourceLineIds: [a2.id] });
    select('b');
    copySelectedObjects();
    expect(ofKind(pasteAt(20), 'textLine')).toMatchObject({ animStyle: 'write', transformConfig: null });
  });

  it('a later change to the original does not reach the clipboard', () => {
    load([line('a', 0)]);
    select('a');
    copySelectedObjects();
    st().updateItem('a', { raw: 'changed' } as never);
    expect(ofKind(pasteAt(5), 'textLine').raw).toBe('a');
  });
});

describe('cut', () => {
  it('takes the animations along and is one undo step', () => {
    load([box('a', 0), box('b', 0, 3), exit('x', 3, 'a')]);
    select('a', 'b');
    expect(cutSelectedObjects()).toBe(true);
    expect(st().items.size).toBe(0);
    expect(steps()).toBe(1);
    const back = pasteAt(2);
    expect(back.map((it) => it.kind).sort()).toEqual(['exit_animation', 'shape', 'shape']);
    expect(ofKind(back, 'exit_animation').startTime).toBe(5);
    useSceneStore.temporal.getState().undo(2);
    expect([...st().items.keys()].sort()).toEqual(['a', 'b', 'x']);
  });
});

describe('pasting into another scene', () => {
  it('brings the axes and plot a graph dot needs, shown before it', () => {
    const dot = { ...createGraphDotItem('ax', 6), id: 'd' };
    dot.dot = { ...dot.dot, attachment: { kind: 'function', graphPlotId: 'p', x: 1 } };
    load([{ ...createAxes(defaults, 0), id: 'ax' }, { ...createGraphPlot('ax', 3), id: 'p' }, dot]);
    select('d');
    copySelectedObjects();
    load([line('other', 0)]);
    const copies = pasteAt(4);
    const [axes, plot, dot2] = [ofKind(copies, 'axes'), ofKind(copies, 'graphPlot'), ofKind(copies, 'graphDot')];
    expect(axes.startTime).toBe(4);
    expect(plot.startTime).toBe(4 + axes.duration);
    expect(dot2.startTime).toBe(plot.startTime + plot.duration);
    expect(dot2).toMatchObject({ axesId: axes.id, dot: { attachment: { graphPlotId: plot.id } } });
    expect(plot.axesId).toBe(axes.id);
    expect(useObjectClipboard.getState().notice?.text).toContain('came along');
  });

  it('keeps the place of an object that was next to one that was not copied', () => {
    const b = box('b', 1);
    b.posSteps = [{ kind: 'next_to', refKind: 'line', refId: 'a', refSegmentIndex: null, dir: 'DOWN', buff: 0.5 } as never];
    load([box('a', 0, 4), b]);
    const was = resolvePosition(st().items.get('b')!, st().items);
    select('b');
    copySelectedObjects();
    load([]);
    const copy = ofKind(pasteAt(0), 'shape');
    expect(copy.posSteps).toEqual([{ kind: 'absolute' }]);
    expect(resolvePosition(copy, st().items)).toEqual(was);
  });

  it('a connector to objects that are not there becomes a plain line where it was', () => {
    const c = box('c', 2);
    c.shapeType = 'line';
    c.endpoints = { start: { kind: 'object', itemId: 'a' }, end: { kind: 'object', itemId: 'b' } };
    load([box('a', 0, -2), box('b', 0, 2), c]);
    select('c');
    copySelectedObjects();
    load([]);
    expect(ofKind(pasteAt(0), 'shape')).toMatchObject({ endpoints: null, x: 0, endX: 4 });
  });

  it('leaves out an animation without its object and says so', () => {
    load([box('a', 0), exit('x', 3, 'a')]);
    select('x');
    copySelectedObjects();
    load([]);
    expect(pasteAt(0)).toEqual([]);
    expect(steps()).toBe(0);
    expect(useObjectClipboard.getState().notice?.text).toContain('Nothing pasted');
  });

  it('puts one frame’s objects in the active frame and keeps a wider layout', () => {
    const f = (id: string, col: number) => ({ id, col, row: 0 });
    load([{ ...box('a', 0), frameId: 'f0' }, { ...box('b', 0), frameId: 'f1' }], { frames: [f('f0', 0), f('f1', 1)], startFrameId: 'f0' });
    const target = { frames: [f('g0', 0), f('g1', 1)], startFrameId: 'g0' };
    select('b');
    copySelectedObjects();
    load([], target);
    expect(ofKind(pasteAt(0), 'shape').frameId).toBe('g0');
    useObjectClipboard.setState((s) => ({ clip: { ...s.clip!, ids: ['a', 'b'] } }));
    load([], target);
    expect(pasteAt(0).map((it) => (it as { frameId?: string }).frameId)).toEqual(['g0', 'g1']);
  });

  it('exports code for the pasted objects', () => {
    load([{ ...createAxes(defaults, 0), id: 'ax' }, { ...createGraphPlot('ax', 1), id: 'p' }, exit('x', 5, 'p')]);
    select('p', 'x');
    copySelectedObjects();
    load([]);
    pasteAt(2);
    const s = st();
    const code = exportManimCode([...s.items.values()], {
      fullFile: true, defaults: s.defaults, frames: s.frames, startFrameId: s.startFrameId,
    });
    expect(code).not.toContain('EXPORT ERROR');
    expect(code).toMatch(/\.plot\(/);
    expect(code).toMatch(/FadeOut|Uncreate/);
  });
});

describe('carrying a picture to another project', () => {
  it('keeps its bytes and drops its old file name', async () => {
    const url = URL.createObjectURL(new Blob(['picture']));
    const img = { ...createImageItem({ srcUrl: url, fileName: 'a.png', mimeType: 'image/png', width: 1, height: 1, startTime: 0 }), id: 'i', assetRelPath: 'assets/textures/a.png' };
    const file = (items: SceneItem[]) => ({
      version: PROJECT_VERSION, savedAt: '', defaults, ...defaultFrames(), items,
      measureConfig: { url: 'http://127.0.0.1:1', enabled: false, includePreview: false },
    });
    useProjectScenesStore.getState().loadFromAnyDiskProject(file([img]));
    select('i');
    copySelectedObjects();
    useProjectScenesStore.getState().loadFromAnyDiskProject(file([]));
    const copy = ofKind(pasteAt(0), 'image');
    expect(await (await fetch(copy.srcUrl)).text()).toBe('picture');
    expect(copy.assetRelPath).toBeUndefined();
    URL.revokeObjectURL(url);
  });
});
