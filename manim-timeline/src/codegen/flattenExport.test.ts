import { describe, expect, it } from 'vitest';
import {
  flattenExportLeaves,
  reorderExportLeavesForPlacementDeps,
  selectExportLeaves,
} from '@/codegen/flattenExport';
import type { AxesItem, SceneItem, TextLineItem } from '@/types/scene';

function line(
  id: string,
  startTime: number,
  layer: number,
  refId: string | null,
): TextLineItem {
  return {
    kind: 'textLine',
    id,
    label: id,
    layer,
    startTime,
    duration: 2,
    x: 0,
    y: 0,
    scale: 1,
    posSteps: refId
      ? [
          {
            kind: 'next_to',
            refKind: 'line',
            refId,
            dir: 'RIGHT',
            buff: 0.2,
            alignedEdge: null,
            refSegmentIndex: null,
            selfSegmentIndex: null,
            bounds: null,
          },
        ]
      : [{ kind: 'absolute' }],
    raw: '',
    font: 'Alef',
    fontSize: 36,
    segments: [{ text: 'x', isMath: true, color: '#fff', bold: false, italic: false }],
    measure: null,
    measureError: null,
    previewDataUrl: null,
    segmentMeasures: null,
    mathChildMeasures: null,
  };
}

function axes(id: string, startTime: number, layer: number): AxesItem {
  return {
    kind: 'axes',
    id,
    label: id,
    layer,
    startTime,
    duration: 8,
    x: 0,
    y: 0,
    scale: 1,
    posSteps: [{ kind: 'absolute' }],
    xRange: [-1, 1, 0.5],
    yRange: [-1, 1, 0.5],
    xLabel: 'x',
    yLabel: 'y',
    includeNumbers: true,
    includeTip: true,
    scaleX: 1,
    scaleY: 1,
  };
}

describe('reorderExportLeavesForPlacementDeps', () => {
  it('orders concurrent next_to reference before dependent when layer order was wrong', () => {
    const ref = line('ref', 0, 1, null);
    const dep = line('dep', 0, 0, 'ref');
    const ordered = reorderExportLeavesForPlacementDeps([dep, ref]);
    expect(ordered.map((l) => l.id)).toEqual(['ref', 'dep']);
  });

  it('is applied inside flattenExportLeaves', () => {
    const items: SceneItem[] = [
      line('StepA', 0, 0, 'sOHtHnd38NAL'),
      line('sOHtHnd38NAL', 0, 1, null),
    ];
    const flat = flattenExportLeaves(items);
    expect(flat.map((l) => l.id)).toEqual(['sOHtHnd38NAL', 'StepA']);
  });

  it('keeps strict timeline: later clip after earlier even if next_to points backward (cycle throws)', () => {
    const early = line('early', 0, 0, null);
    const late = line('late', 5, 0, 'early');
    const flat = flattenExportLeaves([early, late]);
    expect(flat.map((l) => l.id)).toEqual(['early', 'late']);
  });

  it('throws when next_to contradicts timeline order (cycle)', () => {
    const early = line('early', 5, 0, null);
    const late = line('late', 0, 0, 'early');
    expect(() => reorderExportLeavesForPlacementDeps([early, late])).toThrow(
      /cycle/i,
    );
  });

  it('names both clips when a next_to reference starts later than its dependent', () => {
    const dep = line('dep', 0, 0, 'ref');
    const ref = line('ref', 5, 0, null);
    for (const input of [[dep, ref], [ref, dep]]) {
      let message = '';
      try {
        reorderExportLeavesForPlacementDeps(input);
      } catch (e) {
        message = (e as Error).message;
      }
      expect(message).toMatch(/cycle/i);
      expect(message).toContain('id "dep" starts at 0 s and is placed next_to id "ref", which starts later, at 5 s.');
      expect(message).toContain('Start id "ref" no later than id "dep" on the timeline, or place id "dep" another way.');
      expect(message).not.toContain('\n');
    }
  });

  it('uses the label as well as the id, quoted on one line', () => {
    const dep = { ...line('dep', 0, 0, 'ref'), label: 'Step "2"\nnext' };
    const ref = { ...line('ref', 5, 0, null), label: 'Claim' };
    expect(() => reorderExportLeavesForPlacementDeps([dep, ref])).toThrow(
      '"Step \\"2\\"\\nnext" (id "dep") starts at 0 s and is placed next_to "Claim" (id "ref")',
    );
  });

  it('keeps the general cycle message for two same-time clips placed next to each other', () => {
    const a = line('a', 0, 0, 'b');
    const b = line('b', 0, 1, 'a');
    expect(() => reorderExportLeavesForPlacementDeps([a, b])).toThrow(
      'Export order is impossible: clip start times and next_to positioning form a cycle. Adjust start times on the timeline or change next_to references.',
    );
  });

  it('allows a same-time reference whatever the layers say (legal tied order)', () => {
    const dep = line('dep', 0, 0, 'ref');
    const ref = line('ref', 0.0005, 3, null); // within TIMELINE_ORDER_EPS of dep
    expect(reorderExportLeavesForPlacementDeps([dep, ref]).map((l) => l.id)).toEqual(['ref', 'dep']);
  });

  it('selectExportLeaves keeps the drawable leaves in timeline order without the placement sort', () => {
    const dep = line('dep', 0, 0, 'ref');
    const ref = line('ref', 5, 0, null);
    const exit: SceneItem = {
      kind: 'exit_animation',
      id: 'exit',
      label: '',
      layer: 0,
      startTime: 7,
      duration: 1,
      x: 0,
      y: 0,
      scale: 1,
      posSteps: [{ kind: 'absolute' }],
      targets: [],
    } as unknown as SceneItem;
    const input: SceneItem[] = [ref, exit, dep];
    expect(selectExportLeaves(input).map((l) => l.id)).toEqual(['dep', 'ref']);
    expect(() => flattenExportLeaves(input)).toThrow(/cycle/i);
    expect(selectExportLeaves([])).toEqual([]);
  });

  it('places axes before graph plot at same start time', () => {
    const ax = axes('ax', 0, 1);
    const plot: SceneItem = {
      kind: 'graphPlot',
      id: 'plot',
      label: '',
      layer: 0,
      startTime: 0,
      duration: 4,
      x: 0,
      y: 0,
      scale: 1,
      posSteps: [{ kind: 'absolute' }],
      axesId: 'ax',
      fn: { id: 'fn1', jsExpr: 'x', pyExpr: 'x', color: '#fff', label: '' },
      xDomain: null,
      strokeWidth: 2,
    };
    const flat = reorderExportLeavesForPlacementDeps([plot, ax]);
    const axIdx = flat.findIndex((l) => l.id === 'ax');
    const plotIdx = flat.findIndex((l) => l.id === 'plot');
    expect(axIdx).toBeLessThan(plotIdx);
  });
});
