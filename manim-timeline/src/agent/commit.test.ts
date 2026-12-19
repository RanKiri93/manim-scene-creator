import { beforeEach, describe, expect, it } from 'vitest';
import { useSceneStore } from '@/store/useSceneStore';
import type {
  BlinkAnimationItem,
  GraphFunctionSeriesItem,
  TargetAnimationItem,
  TextLineItem,
} from '@/types/scene';
import { isPinnedToScreen } from '@/lib/screenPins';
import { commitActions } from './commit';
import type { AgentAction } from './types';
import { validateAgentResponse } from './validate';

function makeAxes(id: string) {
  useSceneStore.getState().addItem({
    id,
    kind: 'axes',
    label: '',
    layer: 0,
    startTime: 0,
    duration: 2,
    x: 0,
    y: 0,
    scale: 1,
    scaleX: 1,
    scaleY: 1,
    posSteps: [{ kind: 'absolute' }],
    audioTrackId: null,
    xRange: [-5, 5, 1],
    yRange: [-3, 3, 1],
    xLabel: 'x',
    yLabel: 'y',
    includeNumbers: false,
    includeTip: true,
  });
}

function makeFunctionSeries(
  id: string,
  axesId: string,
  perN: GraphFunctionSeriesItem['perN'] = {},
) {
  useSceneStore.getState().addItem({
    id,
    kind: 'graphFunctionSeries',
    label: 'series',
    layer: 0,
    startTime: 0,
    duration: 5,
    x: 0,
    y: 0,
    scale: 1,
    posSteps: [{ kind: 'absolute' }],
    audioTrackId: null,
    axesId,
    jsExpr: 'Math.sin(n * x)',
    pyExpr: 'np.sin(n * x)',
    nMin: 1,
    nMax: 4,
    mode: 'accumulation',
    displayMode: 'individual',
    xDomain: null,
    defaults: {
      color: '#3b82f6',
      strokeWidth: 4,
      lineStyle: 'solid',
      animDuration: 1,
      waitAfter: 0.3,
    },
    perN,
    perNErrors: {},
    topLevelError: null,
  });
}

function resetStore() {
  useSceneStore.setState((s) => {
    s.items.clear();
    s.selectedIds.clear();
    s.inspectedId = null;
  });
}

describe('commitActions — graphFunctionSeries deep-merge', () => {
  beforeEach(() => {
    resetStore();
  });

  it('merges a perN UPDATE instead of overwriting the dictionary', () => {
    makeAxes('ax1');
    makeFunctionSeries('fs1', 'ax1', {
      '2': { color: '#00FF00', strokeWidth: 6 },
      '5': { color: '#111111' },
    });

    commitActions([
      {
        action: 'UPDATE',
        itemId: 'fs1',
        updates: {
          perN: {
            '3': { color: '#FF0000', waitAfter: 1 },
          },
        },
      } as never,
    ]);

    const fs = useSceneStore.getState().items.get('fs1') as GraphFunctionSeriesItem;
    expect(fs.perN['2']).toEqual({ color: '#00FF00', strokeWidth: 6 });
    expect(fs.perN['3']).toEqual({ color: '#FF0000', waitAfter: 1 });
    expect(fs.perN['5']).toEqual({ color: '#111111' });
  });

  it('merges fields within a single perN entry (keeps user-set strokeWidth)', () => {
    makeAxes('ax1');
    makeFunctionSeries('fs1', 'ax1', {
      '3': { color: '#00FF00', strokeWidth: 8, lineStyle: 'dashed' },
    });

    commitActions([
      {
        action: 'UPDATE',
        itemId: 'fs1',
        updates: {
          perN: { '3': { color: '#FF0000' } },
        },
      } as never,
    ]);

    const fs = useSceneStore.getState().items.get('fs1') as GraphFunctionSeriesItem;
    expect(fs.perN['3']).toEqual({
      color: '#FF0000',
      strokeWidth: 8,
      lineStyle: 'dashed',
    });
  });

  it('shallow-merges defaults so unspecified fields are preserved', () => {
    makeAxes('ax1');
    makeFunctionSeries('fs1', 'ax1');

    commitActions([
      {
        action: 'UPDATE',
        itemId: 'fs1',
        updates: {
          defaults: { color: '#ABCDEF' } as never,
        },
      } as never,
    ]);

    const fs = useSceneStore.getState().items.get('fs1') as GraphFunctionSeriesItem;
    expect(fs.defaults).toMatchObject({
      color: '#ABCDEF',
      strokeWidth: 4,
      lineStyle: 'solid',
      animDuration: 1,
      waitAfter: 0.3,
    });
  });

  it('updates scalar top-level fields normally', () => {
    makeAxes('ax1');
    makeFunctionSeries('fs1', 'ax1', { '3': { color: '#00FF00' } });

    commitActions([
      {
        action: 'UPDATE',
        itemId: 'fs1',
        updates: {
          nMax: 6,
          mode: 'replacement',
        } as never,
      } as never,
    ]);

    const fs = useSceneStore.getState().items.get('fs1') as GraphFunctionSeriesItem;
    expect(fs.nMax).toBe(6);
    expect(fs.mode).toBe('replacement');
    expect(fs.perN['3']).toEqual({ color: '#00FF00' });
  });
});

describe('commitActions — target_animation row merge', () => {
  beforeEach(() => {
    resetStore();
  });

  function makePathTa(id: string) {
    useSceneStore.getState().addItem({
      id,
      kind: 'target_animation',
      label: 'path',
      layer: 0,
      startTime: 1,
      duration: 1.5,
      mode: 'path',
      targets: [
        {
          targetId: 'tl1',
          pathKind: 'parametric',
          parametricPath: {
            jsXExpr: 't',
            jsYExpr: 'Math.sin(t)',
            pyXExpr: 't',
            pyYExpr: 'np.sin(t)',
            tMin: 0,
            tMax: 6.28,
          },
        },
      ],
    });
  }

  it('merges a partial parametricPath UPDATE preserving the sibling axis', () => {
    makePathTa('ta1');

    commitActions([
      {
        action: 'UPDATE',
        itemId: 'ta1',
        updates: {
          targets: [
            {
              targetId: 'tl1',
              parametricPath: { jsXExpr: 't**2', pyXExpr: 't**2' },
            },
          ],
        },
      } as never,
    ]);

    const ta = useSceneStore.getState().items.get('ta1') as TargetAnimationItem;
    expect(ta.targets).toHaveLength(1);
    expect(ta.targets[0]!.pathKind).toBe('parametric');
    expect(ta.targets[0]!.parametricPath).toMatchObject({
      jsXExpr: 't**2',
      pyXExpr: 't**2',
      jsYExpr: 'Math.sin(t)',
      pyYExpr: 'np.sin(t)',
      tMin: 0,
      tMax: 6.28,
    });
  });
});

describe('commitActions — camera clip batches', () => {
  beforeEach(resetStore);
  it('re-reads store per action for camera CREATE → UPDATE and persists only item fields', () => {
    const frameId = useSceneStore.getState().startFrameId;
    commitActions([
      { action: 'CREATE', item: { id: 'camera1', kind: 'camera_move', label: 'Zoom', layer: 0, startTime: 5, duration: 1, targetFrameId: frameId, targetWidth: 4 } as never },
      { action: 'UPDATE', itemId: 'camera1', updates: { targetWidth: 3, duration: 2 } },
    ]);
    expect(useSceneStore.getState().items.get('camera1')).toMatchObject({ kind: 'camera_move', targetWidth: 3, duration: 2 });
    expect(useSceneStore.getState().items.get('camera1')).not.toHaveProperty('targetMode');
  });
});

describe('commitActions — textLine source updates', () => {
  beforeEach(() => {
    resetStore();
  });

  it('splits with || and styles one piece, remapping a blink on the old segment', () => {
    const s = useSceneStore.getState();
    s.addItem({
      kind: 'textLine', id: 'tl1', label: '', layer: 0, startTime: 0, duration: 2,
      x: 0, y: 0, scale: 1, posSteps: [{ kind: 'absolute' }], audioTrackId: null,
      raw: 'סדרות פונקציות || והתכנסות', font: 'Alef', fontSize: 36,
      segments: [
        { text: 'סדרות פונקציות ', isMath: false, color: '#ffffff', bold: false, italic: false },
        { text: ' והתכנסות', isMath: false, color: '#ffffff', bold: false, italic: false, waitAfterSec: 0.3 },
      ],
      measure: null, measureError: null, previewDataUrl: null, segmentMeasures: null, mathChildMeasures: null,
    });
    s.addItem({
      kind: 'blink_animation', id: 'bl1', label: '', layer: 1, startTime: 1, duration: 0.5,
      targets: [{ targetId: 'tl1', mode: 'scale', segmentIndices: [1] }],
    } as never);

    commitActions([
      {
        action: 'UPDATE',
        itemId: 'tl1',
        updates: {
          raw: 'סדרות|| פונקציות || והתכנסות',
          segments: [{ text: 'סדרות', isMath: false, color: '#ff0000', bold: true, italic: false }],
        },
      } as never,
    ]);

    const tl = useSceneStore.getState().items.get('tl1') as TextLineItem;
    expect(tl.segments.map((x) => [x.text, x.color, x.bold, x.waitAfterSec])).toEqual([
      ['סדרות', '#ff0000', true, undefined],
      [' פונקציות ', '#ffffff', false, undefined],
      [' והתכנסות', '#ffffff', false, 0.3],
    ]);
    const bl = useSceneStore.getState().items.get('bl1') as BlinkAnimationItem;
    expect(bl.targets[0]!.segmentIndices).toEqual([2]);
  });
});

describe('commitActions — textLine screen pins', () => {
  /** Validate against the real store (as the chat panel does) and return the normalized actions. */
  function validated(actions: unknown[], options: { allowStyleAfterCreate?: boolean } = {}): AgentAction[] {
    const s = useSceneStore.getState();
    const r = validateAgentResponse({ reply: 'x', actions }, s.items, {
      frameIds: s.frames.map((f) => f.id),
      frames: s.frames,
      activeFrameId: s.activeFrameId,
      startFrameId: s.startFrameId,
    }, options);
    if (!r.ok) throw new Error(r.errors.join(' | '));
    return r.response.actions;
  }
  const line = (id: string, raw: string, extra: Record<string, unknown> = {}) => ({
    action: 'CREATE',
    item: { id, kind: 'textLine', label: id, raw, font: 'Alef', startTime: 0, duration: 1, segments: [], posSteps: [{ kind: 'to_edge', edge: 'LEFT', buff: 0.3 }], ...extra },
  });
  const box = { action: 'CREATE', item: { id: 'sb', kind: 'surroundingRect', label: 'sb', targetIds: ['s1'], startTime: 1, runTime: 0.5, color: '#9aa4b2', buff: 0.22 } };
  const get = (id: string) => useSceneStore.getState().items.get(id)!;
  const pinned = (id: string) => isPinnedToScreen(get(id), useSceneStore.getState().items);

  beforeEach(() => {
    resetStore();
    useSceneStore.temporal.setState({ pastStates: [], futureStates: [] });
  });

  it('keeps a pinned CREATE pinned through Approve, with parsed segments and an inheriting box', () => {
    const actions = validated([line('s1', '\\textbf{טענה:} $n$ זוגי', { pinnedToScreen: true }), box]);
    expect(actions[0]).toMatchObject({ action: 'CREATE', item: { pinnedToScreen: true, segments: [] } });
    commitActions(actions);
    const s1 = get('s1') as TextLineItem;
    expect(s1.pinnedToScreen).toBe(true);
    expect(s1.segments.map((seg) => [seg.text, seg.isMath])).toEqual([['\\textbf{טענה:} ', false], ['n', true], [' זוגי', false]]);
    expect(get('sb')).not.toHaveProperty('pinnedToScreen');
    expect(pinned('sb')).toBe(true);
  });

  it('keeps the pin through a raw edit, unpins on an explicit false, and one Undo restores it', () => {
    commitActions(validated([line('s1', 'טענה: $n$ זוגי', { pinnedToScreen: true }), box]));
    commitActions(validated([{ action: 'UPDATE', itemId: 's1', updates: { raw: 'טענה: $n$ שלם זוגי' } }]));
    expect(get('s1')).toMatchObject({ raw: 'טענה: $n$ שלם זוגי', pinnedToScreen: true });
    expect(pinned('sb')).toBe(true);

    const unpin = validated([{ action: 'UPDATE', itemId: 's1', updates: { pinnedToScreen: false } }]);
    expect(unpin[0]).toMatchObject({ action: 'UPDATE', updates: { pinnedToScreen: undefined } });
    expect('pinnedToScreen' in (unpin[0] as { updates: object }).updates).toBe(true);
    const undoBefore = useSceneStore.temporal.getState().pastStates.length;
    commitActions(unpin);
    expect(pinned('s1')).toBe(false);
    expect(pinned('sb')).toBe(false);
    expect(useSceneStore.temporal.getState().pastStates).toHaveLength(undoBefore + 1);

    useSceneStore.temporal.getState().undo();
    expect(get('s1')).toMatchObject({ raw: 'טענה: $n$ שלם זוגי', pinnedToScreen: true });
    expect(pinned('sb')).toBe(true);
  });

  it('applies a same-batch CREATE → UPDATE (tool loop) and keeps the pin', () => {
    const actions = validated([
      line('s1', 'טענה: $n$ זוגי', { pinnedToScreen: true }),
      { action: 'UPDATE', itemId: 's1', updates: { raw: 'טענה: $n$ זוגי', segments: [{}, { color: '#FFA94D' }] } },
      box,
    ], { allowStyleAfterCreate: true });
    commitActions(actions);
    const s1 = get('s1') as TextLineItem;
    expect(s1.pinnedToScreen).toBe(true);
    expect(s1.segments[1]).toMatchObject({ text: 'n', isMath: true, color: '#FFA94D' });
    expect(pinned('sb')).toBe(true);
    expect(useSceneStore.temporal.getState().pastStates).toHaveLength(1);
  });
});

describe('commitActions undo', () => {
  beforeEach(() => {
    resetStore();
    useSceneStore.temporal.setState({ pastStates: [], futureStates: [] });
  });

  it('records a whole approved proposal as one undo step', () => {
    makeAxes('ax0');
    useSceneStore.temporal.setState({ pastStates: [], futureStates: [] });
    commitActions([
      { action: 'CREATE', item: { id: 'ax1', kind: 'axes', label: '', layer: 0, startTime: 0, duration: 2, x: 0, y: 0, scale: 1, scaleX: 1, scaleY: 1, posSteps: [{ kind: 'absolute' }], audioTrackId: null, xRange: [0, 1, 0.5], yRange: [0, 1, 0.5], xLabel: 'x', yLabel: 'y', includeNumbers: false, includeTip: true } },
      { action: 'UPDATE', itemId: 'ax1', updates: { duration: 3 } },
      { action: 'DELETE', itemId: 'ax0' },
    ] as never);
    const s = useSceneStore.getState();
    expect(s.items.has('ax1')).toBe(true);
    expect(s.items.has('ax0')).toBe(false);
    expect(useSceneStore.temporal.getState().pastStates).toHaveLength(1);
    useSceneStore.temporal.getState().undo();
    expect(useSceneStore.getState().items.has('ax1')).toBe(false);
    expect(useSceneStore.getState().items.has('ax0')).toBe(true);
  });

  it('records nothing when the proposal changes nothing', () => {
    commitActions([{ action: 'DELETE', itemId: 'missing' }]);
    expect(useSceneStore.temporal.getState().pastStates).toHaveLength(0);
  });
});
