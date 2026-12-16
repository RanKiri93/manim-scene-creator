import { beforeEach, describe, expect, it, vi } from 'vitest';
import { parseSegments } from '@/lib/textSegments';
import { searchScenes } from '@/lib/textSearch';
import { createBlinkAnimation, createMatrixItem, createSegmentStyle, createTextLine, defaultFrames, defaultSceneDefaults } from '@/store/factories';
import { goToHit, replaceHits, undoLastReplace, useFindReplace } from '@/store/findReplace';
import { useProjectScenesStore } from '@/store/useProjectScenesStore';
import { useSceneStore, type SceneDiskPayload } from '@/store/useSceneStore';
import { PROJECT_VERSION } from '@/lib/constants';
import type { BlinkAnimationItem, MatrixItem, MeasureResult, SceneItem, TextLineItem } from '@/types/scene';

const measureLine = vi.hoisted(() => vi.fn());
vi.mock('@/services/measureClient', async (original) => ({ ...(await original<object>()), measureLine }));

const defaults = defaultSceneDefaults();
const OPTS = { matchCase: true, mathOnly: false };
const OLD_MEASURE = { widthInk: 1 } as MeasureResult;

function line(id: string, raw: string, startTime = 0): TextLineItem {
  return {
    ...createTextLine(defaults, startTime),
    id,
    raw,
    segments: parseSegments(raw).map((p) => createSegmentStyle(p.text, p.isMath, defaults)),
    measure: OLD_MEASURE,
    previewDataUrl: 'data:old',
  };
}

function payload(items: SceneItem[]): SceneDiskPayload {
  return { defaults, ...defaultFrames(), items };
}

function project(open: SceneItem[], other: SceneItem[]) {
  useSceneStore.getState().loadSceneDocument(payload(open), PROJECT_VERSION);
  useProjectScenesStore.setState({
    hydrated: true,
    sceneIds: ['a', 'b'],
    sceneTabNames: { a: 'A', b: 'B' },
    activeSceneId: 'a',
    idleScenes: { b: payload(other) },
    sceneRenderMeta: {},
  });
}

const openItem = <T extends SceneItem>(id: string) => useSceneStore.getState().items.get(id) as T;
const otherItem = <T extends SceneItem>(id: string) =>
  useProjectScenesStore.getState().idleScenes.b!.items.find((it) => it.id === id) as T;
const find = (query: string, opts = OPTS) =>
  searchScenes(
    [
      { id: 'a', items: useSceneStore.getState().items.values() },
      { id: 'b', items: useProjectScenesStore.getState().idleScenes.b?.items ?? [] },
    ],
    query,
    opts,
  );

beforeEach(() => {
  measureLine.mockReset().mockRejectedValue(new Error('offline'));
  useFindReplace.setState({ last: null });
});

describe('replaceHits', () => {
  it('changes the open scene in one undo step and the other scenes too', () => {
    project([line('l1', 'תהי $f$'), line('l2', 'אז $f=0$', 3)], [line('m1', 'נגזור את $f$')]);
    replaceHits(find('f'), 'f', 'g', OPTS);
    expect(openItem<TextLineItem>('l1').raw).toBe('תהי $g$');
    expect(openItem<TextLineItem>('l2').segments[1]!.text).toBe('g=0');
    expect(otherItem<TextLineItem>('m1').raw).toBe('נגזור את $g$');
    expect(otherItem<TextLineItem>('m1').segments[1]!.text).toBe('g');
    // The old picture must not stay over the new text.
    expect(otherItem<TextLineItem>('m1').measure).toBeNull();
    expect(openItem<TextLineItem>('l1').previewDataUrl).toBeNull();
    expect(useSceneStore.temporal.getState().pastStates).toHaveLength(1);
  });

  it('changes only the chosen places', () => {
    project([line('l1', 'x'), line('l2', 'x', 3)], []);
    replaceHits(find('x').filter((h) => h.itemId === 'l2'), 'x', 'y', OPTS);
    expect([openItem<TextLineItem>('l1').raw, openItem<TextLineItem>('l2').raw]).toEqual(['x', 'y']);
  });

  it('keeps colours and the targets of effects when the number of segments changes', () => {
    const l = line('m1', 'אם || רציפה');
    l.segments[1]!.color = '#ff0000';
    const blink = { ...createBlinkAnimation(['m1'], 2), id: 'b1' } as BlinkAnimationItem;
    blink.targets[0]!.segmentIndices = [1];
    project([], [l, blink]);
    replaceHits(find('אם'), 'אם', 'אם || תמיד', OPTS);
    const segs = otherItem<TextLineItem>('m1').segments;
    expect(segs).toHaveLength(3);
    expect(segs[2]!.color).toBe('#ff0000');
    expect(otherItem<BlinkAnimationItem>('b1').targets[0]!.segmentIndices).toEqual([2]);
  });

  it('changes matrix entries', () => {
    project([], [{ ...createMatrixItem(defaults), id: 'mx', entries: [['a', '1'], ['2a', 'b']] }]);
    replaceHits(find('a'), 'a', '\\alpha', OPTS);
    expect(otherItem<MatrixItem>('mx').entries).toEqual([['\\alpha', '1'], ['2\\alpha', 'b']]);
  });

  it('measures changed lines of scenes that are not open', async () => {
    const result = { widthInk: 7, pngBase64: 'new' } as MeasureResult;
    measureLine.mockResolvedValue({ result, error: null });
    project([], [line('m1', 'x'), line('m2', 'other')]);
    replaceHits(find('x'), 'x', 'y', OPTS);
    await vi.waitFor(() => expect(otherItem<TextLineItem>('m1').measure).toEqual(result));
    expect(otherItem<TextLineItem>('m1').previewDataUrl).toBe('data:image/png;base64,new');
    expect(measureLine).toHaveBeenCalledTimes(1);
    // Measuring is not an edit: the replace can still be taken back.
    expect(undoLastReplace()).toEqual({ editedSince: 0 });
    expect(otherItem<TextLineItem>('m1').raw).toBe('x');
  });
});

describe('undoLastReplace', () => {
  it('brings back every scene, also after switching scenes', () => {
    project([line('l1', 'x')], [line('m1', 'x')]);
    replaceHits(find('x'), 'x', 'y', OPTS);
    useProjectScenesStore.getState().switchToScene('b');
    expect(openItem<TextLineItem>('m1').raw).toBe('y');
    expect(undoLastReplace()).toEqual({ editedSince: 0 });
    expect(openItem<TextLineItem>('m1').raw).toBe('x');
    expect((useProjectScenesStore.getState().idleScenes.a!.items[0] as TextLineItem).raw).toBe('x');
    expect(useFindReplace.getState().last).toBeNull();
  });

  it('works after Ctrl+Z in the open scene', () => {
    project([line('l1', 'x')], [line('m1', 'x')]);
    replaceHits(find('x'), 'x', 'y', OPTS);
    useSceneStore.temporal.getState().undo();
    expect(openItem<TextLineItem>('l1').raw).toBe('x');
    expect(undoLastReplace()).toEqual({ editedSince: 0 });
    expect(otherItem<TextLineItem>('m1').raw).toBe('x');
  });

  it('leaves a scene alone that was edited since', () => {
    project([line('l1', 'x')], [line('m1', 'x')]);
    replaceHits(find('x'), 'x', 'y', OPTS);
    useSceneStore.getState().setTextLineSource('l1', 'new work');
    expect(undoLastReplace()).toEqual({ editedSince: 1 });
    expect(openItem<TextLineItem>('l1').raw).toBe('new work');
    expect(otherItem<TextLineItem>('m1').raw).toBe('x');
  });
});

it('goToHit opens the scene, selects the line and shows it written', () => {
  project([line('l1', 'a')], [line('m1', 'x', 4)]);
  goToHit(find('x')[0]!);
  expect(useProjectScenesStore.getState().activeSceneId).toBe('b');
  const s = useSceneStore.getState();
  expect([...s.selectedIds]).toEqual(['m1']);
  expect(s.currentTime).toBeGreaterThan(4);
});
