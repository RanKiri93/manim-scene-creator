import { describe, expect, it } from 'vitest';
import { createAxes, createSegmentStyle, createTextLine, defaultSceneDefaults } from '@/store/factories';
import { parseSegments } from '@/lib/textSegments';
import { textMeasureSourceKey } from '@/lib/textMeasure';
import type { FrameDef, GraphFunctionSeriesItem, ItemId, MeasureResult, SceneItem, TextLineItem } from '@/types/scene';
import { validateAgentResponse } from '../validate';
import { RECIPES_SECTION } from '../recipes';
import { buildSystemPrompt } from '../systemPrompt';
import { DraftSession } from './draft';
import { runLoopTool } from './tools';

const frames: FrameDef[] = [{ id: 'home', col: 0, row: 0 }];

function session(items: SceneItem[] = []) {
  const axes = createAxes(defaultSceneDefaults());
  axes.id = 'ax1';
  axes.xRange = [-3, 3, 1];
  axes.yRange = [-2, 2, 1];
  return new DraftSession({
    items: new Map<ItemId, SceneItem>([axes, ...items].map((it) => [it.id, it])),
    frames,
    startFrameId: 'home',
    activeFrameId: 'home',
    defaults: defaultSceneDefaults(),
    audioItems: [],
    currentTimeSec: 0,
  });
}

function measured(width: number): MeasureResult {
  return {
    width, height: 0.6, widthInk: width, heightInk: 0.6, offsetInkX: 0, offsetInkY: 0,
    inkLeftX: 0, inkRightX: 0, inkTopY: 0, inkBottomY: 0, bboxLeft: 0, bboxRight: 0, bboxTop: 0, bboxBottom: 0,
    pngBase64: null, pngWidth: null, pngHeight: null, segmentMeasures: null, mathChildMeasures: null,
  };
}

const line = (id: string, raw: string, extra: Record<string, unknown> = {}) => ({
  action: 'CREATE',
  item: { id, kind: 'textLine', label: id, raw, font: 'Alef', startTime: 0, duration: 1, posSteps: [{ kind: 'to_edge', edge: 'UP', buff: 0.5 }], ...extra },
});

async function inspect(s: DraftSession, input: Record<string, unknown>, env = {}) {
  const out = await runLoopTool({ id: 'i', name: 'inspect_scene', input }, s, env);
  expect(out.result.isError).toBeFalsy();
  return JSON.parse(out.result.text);
}

describe('Point at one term (R10)', () => {
  const formula = line('f1', '$(x+1)^2 = x^2 +{}$$2x$${}+ 1$', { baseDir: 'ltr' });
  const colour = { action: 'UPDATE', itemId: 'f1', updates: { raw: '$(x+1)^2 = x^2 +{}$$2x$${}+ 1$', segments: [{}, { color: '#ffff00' }] } };

  it('lets the tool loop create a line and style it in one draft, as Approve will', async () => {
    const s = session();
    expect(s.propose([formula, colour])).toMatchObject({ ok: true });
    const f1 = s.scene().get('f1') as TextLineItem;
    expect(f1.segments.map((seg) => seg.text)).toEqual(['(x+1)^2 = x^2 +{}', '2x', '{}+ 1']);
    expect(f1.segments[1]!.color).toBe('#ffff00');
    const facts = await inspect(s, { itemIds: ['f1'], times: [0.5] });
    expect(facts.items[0].segments[1]).toMatchObject({ i: 1, text: '2x', math: true, color: '#ffff00' });
  });

  it('keeps the two-step rule for single replies', () => {
    const r = validateAgentResponse({ reply: 'x', actions: [formula, colour] }, new Map(), {
      frameIds: ['home'], frames, activeFrameId: 'home', startFrameId: 'home',
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.join(' ')).toMatch(/Split into two approvals/);
  });

  it('rejects a segment index the line does not have, listing the segments', () => {
    const s = session();
    const blink = { action: 'CREATE', item: { id: 'b1', kind: 'blink_animation', label: 'pulse', startTime: 1, duration: 0.6, targets: [{ targetId: 'f1', mode: 'scale', segmentIndices: [3] }] } };
    const r = s.propose([formula, blink]);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.join(' ')).toMatch(/segment 3 does not exist on text line "f1" \(segments 0: .*1: "2x", 2: /);
    expect(s.propose([formula, { ...blink, item: { ...blink.item, targets: [{ targetId: 'f1', mode: 'scale', segmentIndices: [1] }] } }])).toMatchObject({ ok: true });
  });
});

describe('Lesson slide (R9)', () => {
  it('measures new text before inspecting and reports overlaps and lines leaving the camera', async () => {
    const s = session();
    expect(
      s.propose([
        line('t1', 'כותרת'),
        line('t2', 'שורה ראשונה'),
        line('t3', 'שורה שנייה ארוכה', { posSteps: [{ kind: 'next_to', refKind: 'line', refId: 't1', dir: 'DOWN', buff: 0.3, alignedEdge: 'RIGHT' }, { kind: 'shift', dx: 6, dy: 0 }] }),
      ]),
    ).toMatchObject({ ok: true });

    const before = await inspect(s, { times: [2] });
    expect(before.items[0].note).toMatch(/not measured/);
    expect(before.textOverlaps).toEqual([]);

    const asked: string[] = [];
    const measureText = async (item: TextLineItem) => {
      asked.push(item.raw);
      return measured(item.id === 't3' ? 5 : 3);
    };
    const facts = await inspect(s, { times: [2] }, { measureText });
    expect(asked.sort()).toEqual(['כותרת', 'שורה ראשונה', 'שורה שנייה ארוכה'].sort());
    expect(facts.textOverlaps).toEqual([{ t: 2, ids: ['t1', 't2'], overlap: [3, 0.6] }]);
    const t3 = facts.items.find((it: { id: string }) => it.id === 't3');
    expect(t3.at[0]).toMatchObject({ inCamera: false, outside: ['right'] });
    expect(facts.items[0].at[0]).toMatchObject({ inCamera: true });

    // Cached: a second inspect does not measure again.
    await inspect(s, { times: [2] }, { measureText });
    expect(asked).toHaveLength(3);
  });
});

describe('Convergence story (R8)', () => {
  const taylorTerm = '(-1)**n * x**(2*n+1) / Array.from({length: 2*n+1}, (_, i) => i + 1).reduce((p, k) => p * k, 1)';

  it("the recipe's JS factorial gives the Taylor polynomials of sin", () => {
    const term = new Function('n', 'x', `"use strict"; return (${taylorTerm});`) as (n: number, x: number) => number;
    let sum = 0;
    for (let n = 0; n <= 4; n++) sum += term(n, 1.2);
    expect(sum).toBeCloseTo(Math.sin(1.2), 6);
  });

  it('inspect lists when each curve draws and which one shows', async () => {
    const s = session();
    const series = {
      action: 'CREATE',
      item: {
        id: 'fs1', kind: 'graphFunctionSeries', axesId: 'ax1', label: 'Taylor', startTime: 0,
        jsExpr: taylorTerm, pyExpr: '(-1)**n * x**(2*n+1) / np.prod(np.arange(1.0, 2*n + 2))',
        nMin: 0, nMax: 4, displayMode: 'partialSum', mode: 'replacement', defaults: { animDuration: 1, waitAfter: 0.5 },
      },
    };
    expect(s.propose([series])).toMatchObject({ ok: true });
    const facts = await inspect(s, { itemIds: ['fs1'], times: [0.5, 6.5, 9] });
    const fs = facts.items[0];
    expect(fs.curves).toEqual([
      { n: 0, from: 0, to: 1 },
      { n: 1, from: 1.5, to: 2.5 },
      { n: 2, from: 3, to: 4 },
      { n: 3, from: 4.5, to: 5.5 },
      { n: 4, from: 6, to: 7 },
    ]);
    expect(fs.at.map((row: { showing: unknown }) => row.showing)).toEqual([['0 (drawing)'], ['3→4 (morphing)'], [4]]);
  });

  it('reports the index label: switches when n begins, holds through per-n waits and morphs, gone off screen', async () => {
    const s = session();
    const powers = (id: string, extra: Record<string, unknown>) => ({
      action: 'CREATE',
      item: { id, kind: 'graphFunctionSeries', axesId: 'ax1', label: id, jsExpr: 'x**n', pyExpr: 'x**n', nMin: 1, nMax: 3, displayMode: 'individual', defaults: { animDuration: 1, waitAfter: 0.5 }, ...extra },
    });
    expect(s.propose([
      powers('fs1', { startTime: 1, mode: 'replacement', perN: { '2': { color: '#ff6b6b', waitAfter: 2 } } }),
      powers('fs2', { startTime: 0, mode: 'accumulation', visibleAtSceneStart: true }),
      { action: 'CREATE', item: { id: 'out', kind: 'exit_animation', label: 'out', startTime: 10, duration: 0.5, targets: [{ targetId: 'fs1', animStyle: 'fade_out' }] } },
    ])).toMatchObject({ ok: true });
    const before = structuredClone(s.scene().get('fs1')) as GraphFunctionSeriesItem;
    expect(before.showIndexLabel).toBe(false);
    const times = [0.5, 2.4, 2.5, 3, 5.4, 5.5, 9, 11]; // inspect samples at most 8 times
    const plain = await inspect(s, { itemIds: ['fs1'], times });
    expect(plain.items[0].at.some((r: object) => 'index' in r)).toBe(false);

    // Toggling the label changes nothing else: per-n styles, defaults, schedule and duration stay.
    expect(s.propose([
      { action: 'UPDATE', itemId: 'fs1', updates: { showIndexLabel: true } },
      { action: 'UPDATE', itemId: 'fs2', updates: { showIndexLabel: true } },
    ])).toMatchObject({ ok: true });
    expect(s.scene().get('fs1')).toEqual({ ...before, showIndexLabel: true });

    const facts = await inspect(s, { itemIds: ['fs1', 'fs2'], times });
    const fs1 = facts.items.find((it: { id: string }) => it.id === 'fs1');
    expect(fs1.curves).toEqual([
      { n: 1, from: 1, to: 2 },
      { n: 2, from: 2.5, to: 3.5 },
      { n: 3, from: 5.5, to: 6.5 },
    ]);
    expect(fs1.curves).toEqual(plain.items[0].curves);
    const rows = fs1.at as { t: number; onScreen: boolean; showing: unknown[]; index?: number }[];
    expect(rows.map((r) => [r.t, r.index ?? null])).toEqual([
      [0.5, null], // before the series starts
      [2.4, 1], // in the wait after n = 1
      [2.5, 2], // n = 2 begins: the morph's destination
      [3, 2], // during the 1→2 morph
      [5.4, 2], // end of n = 2's own 2 s wait
      [5.5, 3],
      [9, 3], // held after the final curve
      [11, null], // after the exit
    ]);
    expect(rows[3]!.showing).toEqual(['1→2 (morphing)']);
    expect(rows[7]!.onScreen).toBe(false);
    // A static accumulation series shows its last index from the start.
    const fs2 = facts.items.find((it: { id: string }) => it.id === 'fs2');
    expect((fs2.at as { index?: number }[]).map((r) => r.index)).toEqual(times.map(() => 3));
    const exp = await runLoopTool({ id: 'e', name: 'check_export', input: {} }, s, {});
    expect(JSON.parse(exp.result.text)).toMatchObject({ ok: true });
  });
});

describe('Camera story beats (R11)', () => {
  it('reports where each camera clip ends and the camera at the beat and after the return', async () => {
    const s = session();
    const zoom = { action: 'CREATE', item: { id: 'c1', kind: 'camera_move', label: 'zoom', startTime: 2, duration: 1, targetMode: 'region', region: { left: 1, right: 5, bottom: -1, top: 1.25 } } };
    const back = { action: 'CREATE', item: { id: 'c2', kind: 'camera_move', label: 'back', startTime: 6, duration: 1, targetMode: 'frame', targetFrameId: 'home' } };
    expect(s.propose([zoom, back])).toMatchObject({ ok: true });
    const facts = await inspect(s, { itemIds: ['c1', 'c2'], times: [4, 8] });
    const [c1, c2] = facts.items;
    expect(c1.endsAt.center[0]).toBeCloseTo(3);
    expect(c1.endsAt.width).toBeLessThan(6);
    expect(c2.endsAt).toEqual({ center: [0, 0], width: facts.camera[1].width });
    expect(facts.camera[0].width).toBeCloseTo(c1.endsAt.width);
    expect(facts.camera[1].width).toBeCloseTo(14.222, 2);
  });
});

describe('Whole proof (R25)', () => {
  const at = (y: number, edge = 'LEFT') => [{ kind: 'to_edge', edge, buff: 0.3 }, { kind: 'set_y', y }];
  const rect = (id: string, targetIds: string[]) => ({ action: 'CREATE', item: { id, kind: 'surroundingRect', label: id, targetIds, startTime: 1, runTime: 0.5, color: '#9aa4b2', buff: 0.22 } });
  type Row = { t: number; center: [number, number]; size: [number, number]; pinned?: boolean; inCamera?: boolean; outside?: string[] };
  const rowsOf = (facts: { items: { id: string; at: Row[] }[] }, id: string) => facts.items.find((it) => it.id === id)!.at;

  it('reports a pinned line where the camera shows it after a pan, its box with it, and overlaps there', async () => {
    const s = session();
    expect(
      s.propose([
        { action: 'FRAME', edit: { op: 'add', id: 'b2', direction: 'left', fromFrameId: 'home' } },
        line('pin', '\\textbf{טענה:} $n$ זוגי', { frameId: 'home', pinnedToScreen: true, posSteps: at(3) }),
        line('free', 'שורה על הלוח', { frameId: 'home', posSteps: at(2) }),
        rect('bx', ['pin']),
        rect('bx2', ['pin', 'free']),
        { action: 'CREATE', item: { id: 'cam', kind: 'camera_move', label: 'pan', startTime: 2, duration: 1, targetMode: 'frame', targetFrameId: 'b2' } },
        line('there', 'הוכחה', { frameId: 'b2', startTime: 3, posSteps: at(3) }),
      ]),
    ).toMatchObject({ ok: true });
    const widths: Record<string, number> = { pin: 3, free: 3, there: 2 };
    const facts = await inspect(s, { itemIds: ['pin', 'free', 'there', 'bx', 'bx2'], times: [0.5, 4] }, { measureText: async (item: TextLineItem) => measured(widths[item.id]!) });

    // Before the pan the pinned line sits in its frame like any other line.
    const [before, after] = rowsOf(facts, 'pin');
    expect(before!.center[0]).toBeCloseTo(-7.111 + 0.3 + 1.5, 2);
    expect(before!.center[1]).toBeCloseTo(3);
    expect(before!.pinned).toBe(true);
    // After the pan to b2 (one frame left) it keeps the same place on screen and stays in camera.
    expect(facts.camera[1].center[0]).toBeCloseTo(-14.222, 2);
    expect(after!.center[0]).toBeCloseTo(before!.center[0] - 14.222, 2);
    expect(after!.center[1]).toBeCloseTo(3);
    expect(after!.size).toEqual(before!.size);
    expect(after).toMatchObject({ inCamera: true });
    // The unpinned control stays on the board and leaves the view.
    const free = rowsOf(facts, 'free')[1]!;
    expect(free.pinned).toBeUndefined();
    expect(free).toMatchObject({ inCamera: false, outside: ['right'] });
    // A box around only pinned lines follows them; one that also holds a board line does not.
    expect(rowsOf(facts, 'bx')[1]!.pinned).toBe(true);
    expect(rowsOf(facts, 'bx2')[1]!.pinned).toBeUndefined();
    // Overlap is measured where the pinned line is drawn: over the new frame's line.
    expect(facts.textOverlaps).toEqual([{ t: 4, ids: ['pin', 'there'], overlap: [2, 0.6] }]);
  });

  it('lines tags up by their right edges with unequal widths (next_to one reference, then set_y)', async () => {
    const s = session();
    const tag = (id: string, raw: string, y: number) => line(id, raw, { fontSize: 22, posSteps: [{ kind: 'next_to', refKind: 'line', refId: 'c1', dir: 'LEFT', buff: 0.55 }, { kind: 'set_y', y }] });
    expect(
      s.propose([
        line('c1', '$n^2 = (2k)^2$', { baseDir: 'ltr', posSteps: at(1, 'RIGHT') }),
        line('c2', '${}= 4k^2$', { baseDir: 'ltr', posSteps: at(0, 'RIGHT') }),
        tag('k1', 'הצבה', 1),
        tag('k2', 'פתיחת סוגריים', 0),
      ]),
    ).toMatchObject({ ok: true });
    const widths: Record<string, number> = { c1: 4, c2: 2, k1: 1.5, k2: 2.5 };
    const facts = await inspect(s, { itemIds: ['c1', 'c2', 'k1', 'k2'], times: [2] }, { measureText: async (item: TextLineItem) => measured(widths[item.id]!) });
    const row = (id: string) => rowsOf(facts, id)[0]!;
    const rightEdge = (id: string) => row(id).center[0] + row(id).size[0] / 2;
    const chainLeft = Math.min(...['c1', 'c2'].map((id) => row(id).center[0] - row(id).size[0] / 2));
    expect(row('k1').center[0]).not.toBeCloseTo(row('k2').center[0], 1);
    expect(rightEdge('k1')).toBeCloseTo(rightEdge('k2'), 3);
    expect(rightEdge('k1')).toBeCloseTo(chainLeft - 0.55, 3);
    expect(row('k1').center[1]).toBeCloseTo(row('c1').center[1]);
    expect(row('k2').center[1]).toBeCloseTo(row('c2').center[1]);
  });

  it('reports measured clearance after a pan: the box spans all its lines, rows beside it and the chain below it', async () => {
    const s = session();
    expect(
      s.propose([
        { action: 'FRAME', edit: { op: 'add', id: 'b2', direction: 'left', fromFrameId: 'home' } },
        line('s1', '\\textbf{טענה:} $f$ רציפה', { frameId: 'home', pinnedToScreen: true, posSteps: at(3) }),
        line('s2', '$\\Longleftarrow$ קיימת נקודה שבה $f$ מקבלת מקסימום', { frameId: 'home', pinnedToScreen: true, posSteps: at(2.4) }),
        rect('sb', ['s1', 's2']),
        { action: 'CREATE', item: { id: 'cam', kind: 'camera_move', label: 'pan', startTime: 2, duration: 1, targetMode: 'frame', targetFrameId: 'b2' } },
        line('wide', 'שורה ארוכה מאוד ליד התיבה', { frameId: 'b2', startTime: 3, posSteps: at(2.7, 'RIGHT') }),
        line('fits', 'שורה קצרה ליד התיבה', { frameId: 'b2', startTime: 3, posSteps: at(2.1, 'RIGHT') }),
        line('c1', '$g(x) \\le K$', { frameId: 'b2', startTime: 4, baseDir: 'ltr', posSteps: at(1.6, 'RIGHT') }),
      ]),
    ).toMatchObject({ ok: true });
    // s1 is narrow, s2 wide: the box's right edge comes from s2, not from s1 or a nominal centre.
    const widths: Record<string, number> = { s1: 2, s2: 5, wide: 9, fits: 6, c1: 3 };
    const facts = await inspect(s, { itemIds: ['s1', 's2', 'sb', 'wide', 'fits', 'c1'], times: [5.5] }, { measureText: async (item: TextLineItem) => measured(widths[item.id]!) });
    const row = (id: string) => rowsOf(facts, id)[0]!;
    const ext = (id: string) => {
      const r = row(id);
      return { left: r.center[0] - r.size[0] / 2, right: r.center[0] + r.size[0] / 2, bottom: r.center[1] - r.size[1] / 2, top: r.center[1] + r.size[1] / 2 };
    };
    expect(row('sb').pinned).toBe(true);
    const cam = facts.camera[0].center[0];
    expect(cam).toBeCloseTo(-14.222, 2);
    const boxRight = Math.max(ext('s1').right, ext('s2').right) + 0.22;
    const boxBottom = Math.min(ext('s1').bottom, ext('s2').bottom) - 0.22;
    // Measured in the camera after the pan: left margin 0.3, widest line 5, buff 0.22.
    expect(boxRight - cam).toBeCloseTo(-7.111 + 0.3 + 5 + 0.22, 2);
    expect(boxBottom).toBeCloseTo(2.4 - 0.3 - 0.22, 3);
    expect(ext('wide').left).toBeLessThan(boxRight); // clips the box: move it
    expect(ext('fits').left).toBeGreaterThan(boxRight);
    // The chain row's centre is below the box's padded bottom but its top is not.
    expect(row('c1').center[1]).toBeLessThan(boxBottom);
    expect(ext('c1').top).toBeGreaterThan(boxBottom);
    // inspect reports the box's own drawn bounds, padding included, matching the target-edge oracle.
    const sb = row('sb') as Row & { bounds: { left: number; right: number; bottom: number; top: number } };
    expect(sb.bounds.right - cam).toBeCloseTo(-1.591, 3);
    expect(sb.bounds.bottom).toBeCloseTo(1.88, 3);
    expect(sb.bounds.right).toBeCloseTo(boxRight, 3);
    expect(sb.bounds.bottom).toBeCloseTo(boxBottom, 3);
    expect(sb.bounds.left).toBeCloseTo(Math.min(ext('s1').left, ext('s2').left) - 0.22, 3);
    expect(sb.bounds.left - cam).toBeCloseTo(-7.111 + 0.3 - 0.22, 2);
    expect(sb.bounds.top).toBeCloseTo(3 + 0.3 + 0.22, 3);
    expect(sb.center).toEqual([+((sb.bounds.left + sb.bounds.right) / 2).toFixed(3), +((sb.bounds.bottom + sb.bounds.top) / 2).toFixed(3)]);
    expect(sb.size[0]).toBeCloseTo(5 + 0.44, 3);
    expect(sb.size[1]).toBeCloseTo(3.52 - 1.88, 3);
    expect(sb).toMatchObject({ pinned: true, inCamera: true });
  });

  describe('pinned summary box bounds', () => {
    type Bounds = { left: number; right: number; bottom: number; top: number };
    type BoxRow = Row & { onScreen: boolean; bounds?: Bounds };
    const inked = (width: number, offX: number, offY: number): MeasureResult => ({ ...measured(width), offsetInkX: offX, offsetInkY: offY });
    const fixture = () => [
      line('s1', '\\textbf{טענה:} $f$ רציפה', { frameId: 'home', pinnedToScreen: true, posSteps: at(3) }),
      line('s2', '$\\Longleftarrow$ קיימת נקודה שבה $f$ מקבלת מקסימום', { frameId: 'home', pinnedToScreen: true, posSteps: at(2.4) }),
      line('free', 'שורה על הלוח', { frameId: 'home', posSteps: at(0) }),
      rect('sb', ['s1', 's2']),
      rect('mix', ['s1', 'free']),
    ];
    const measures: Record<string, MeasureResult> = { s1: inked(2, 0.1, -0.05), s2: inked(5, -0.2, 0.04), free: measured(3) };
    const measureText = async (item: TextLineItem) => measures[item.id] ?? null;

    it('maps ink offsets and padding through a half-width zoom (oracle from the target rows)', async () => {
      const s = session();
      expect(s.propose([
        ...fixture(),
        { action: 'CREATE', item: { id: 'zoom', kind: 'camera_move', label: 'zoom', startTime: 2, duration: 1, targetMode: 'region', region: { left: -1, right: 6.111, bottom: -2, top: 2 } } },
      ])).toMatchObject({ ok: true });
      // Just the box: its targets are measured anyway.
      const facts = await inspect(s, { itemIds: ['sb'], times: [4] }, { measureText });
      const pose = facts.camera[0];
      const k = pose.width / 14.222;
      expect(k).toBeCloseTo(0.5, 2);
      const box = facts.items[0].at[0] as BoxRow;
      expect(box.pinned).toBe(true);
      const rows = await inspect(s, { itemIds: ['s1', 's2'], times: [4] }, { measureText });
      const target = (id: 's1' | 's2') => {
        const r = rows.items.find((it: { id: string }) => it.id === id).at[0] as Row;
        const cx = r.center[0] + k * measures[id]!.offsetInkX;
        const cy = r.center[1] + k * measures[id]!.offsetInkY;
        return { left: cx - r.size[0] / 2, right: cx + r.size[0] / 2, bottom: cy - r.size[1] / 2, top: cy + r.size[1] / 2 };
      };
      const [a, b] = [target('s1'), target('s2')];
      const pad = 0.22 * k;
      expect(box.bounds!.left).toBeCloseTo(Math.min(a.left, b.left) - pad, 2);
      expect(box.bounds!.right).toBeCloseTo(Math.max(a.right, b.right) + pad, 2);
      expect(box.bounds!.bottom).toBeCloseTo(Math.min(a.bottom, b.bottom) - pad, 2);
      expect(box.bounds!.top).toBeCloseTo(Math.max(a.top, b.top) + pad, 2);
      // Same place on screen as on the home frame: (x − camera centre) / k.
      expect((box.bounds!.right - pose.center[0]) / k).toBeCloseTo(-7.111 + 0.3 + 5 - 0.2 + 0.22, 2);
      expect(box.size[0]).toBeCloseTo(box.bounds!.right - box.bounds!.left, 3);
      // s2's ink sits 0.2 left of its box, so ink − 0.22 padding pokes past the 0.3 margin: reported.
      expect((box.bounds!.left - pose.center[0]) / k).toBeCloseTo(-7.111 + 0.3 - 0.2 - 0.22, 2);
      expect(box).toMatchObject({ inCamera: false, outside: ['left'] });
    });

    it('omits bounds it cannot verify: mixed pins, before it appears, after its exit, unmeasured targets', async () => {
      const s = session();
      expect(s.propose([
        ...fixture(),
        line('s3', 'שורה נעוצה בלי מדידה', { frameId: 'home', pinnedToScreen: true, posSteps: at(1.5) }),
        rect('sb3', ['s3']),
        { action: 'CREATE', item: { id: 'out', kind: 'exit_animation', label: 'out', startTime: 5, duration: 0.5, targets: [{ targetId: 'sb', animStyle: 'fade_out' }] } },
      ])).toMatchObject({ ok: true });
      const facts = await inspect(s, { itemIds: ['sb', 'mix', 'sb3'], times: [0.5, 3, 6] }, { measureText });
      const [before, during, after] = rowsOf(facts, 'sb') as BoxRow[];
      expect(before).toMatchObject({ onScreen: false, pinned: true });
      expect(before).not.toHaveProperty('bounds');
      expect(during!.bounds).toBeDefined();
      expect(after).toMatchObject({ onScreen: false });
      expect(after).not.toHaveProperty('bounds');
      for (const r of rowsOf(facts, 'mix') as BoxRow[]) {
        expect(r.pinned).toBeUndefined();
        expect(r).not.toHaveProperty('bounds');
      }
      const sb3 = facts.items.find((it: { id: string }) => it.id === 'sb3');
      expect(sb3.note).toBe('not measured yet (s3): no bounds for the box');
      for (const r of sb3.at as BoxRow[]) {
        expect(r.pinned).toBe(true);
        expect(r).not.toHaveProperty('bounds');
        expect(r).not.toHaveProperty('size');
      }
    });
  });

  describe('draft text geometry', () => {
    const SOURCE = '\\textbf{טענה:} $n$ זוגי';
    /** A base line measured for its current source, with an older preview picture. */
    function baseLine(id: string, raw = SOURCE, key?: string): TextLineItem {
      const defaults = defaultSceneDefaults();
      const t = createTextLine(defaults, 0);
      Object.assign(t, { id, label: id, raw, posSteps: at(2, 'RIGHT') });
      t.segments = parseSegments(raw, 'rtl').map((p) => createSegmentStyle(p.text, p.isMath, defaults));
      t.measure = { ...measured(3), measureKey: key ?? textMeasureSourceKey(t) };
      t.previewDataUrl = 'data:image/png;base64,old';
      t.segmentMeasures = [{ isMath: false }, { isMath: true }, { isMath: false }] as never;
      return t;
    }
    function counting(width = 4) {
      const asked: string[] = [];
      const fn = async (item: TextLineItem) => {
        asked.push(item.raw);
        return { ...measured(width), segmentMeasures: [{ isMath: false }, { isMath: true }, { isMath: false }] as never };
      };
      return { asked, fn };
    }
    const width = (facts: { items: { id: string; at: Row[] }[] }, id: string) => rowsOf(facts, id)[0]!.size[0];

    it('remeasures a same-count source edit once, replacing the boxes and dropping the old preview', async () => {
      const base = baseLine('L');
      const s = session([base]);
      const before = structuredClone(base);
      expect(s.propose([{ action: 'UPDATE', itemId: 'L', updates: { raw: '\\textbf{טענה:} $m$ זוגי' } }])).toMatchObject({ ok: true });
      expect((s.scene().get('L') as TextLineItem).measure).toBeNull();
      const m = counting();
      const facts = await inspect(s, { itemIds: ['L'], times: [0.5] }, { measureText: m.fn });
      await inspect(s, { itemIds: ['L'], times: [0.5] }, { measureText: m.fn });
      expect(m.asked).toEqual(['\\textbf{טענה:} $m$ זוגי']);
      expect(width(facts, 'L')).toBe(4);
      const L = s.scene().get('L') as TextLineItem;
      expect(L.previewDataUrl).toBeNull();
      expect(L.segmentMeasures).toHaveLength(3);
      expect(L.measure!.measureKey).toBe(textMeasureSourceKey(L));
      // The real scene is untouched.
      expect(base).toEqual(before);
      expect(s.base.items.get('L')).toBe(base);
    });

    it('remeasures a bold-only edit once and reuses geometry for a position or colour edit', async () => {
      const s = session([baseLine('L')]);
      expect(s.propose([{ action: 'UPDATE', itemId: 'L', updates: { posSteps: at(1, 'RIGHT') } }])).toMatchObject({ ok: true });
      const m = counting();
      let facts = await inspect(s, { itemIds: ['L'], times: [0.5] }, { measureText: m.fn });
      expect(m.asked).toEqual([]);
      expect(width(facts, 'L')).toBe(3);
      expect((s.scene().get('L') as TextLineItem).previewDataUrl).toBe('data:image/png;base64,old');

      expect(s.propose([{ action: 'UPDATE', itemId: 'L', updates: { raw: SOURCE, segments: [{}, { color: '#FFA94D' }] } }])).toMatchObject({ ok: true });
      facts = await inspect(s, { itemIds: ['L'], times: [0.5] }, { measureText: m.fn });
      expect(m.asked).toEqual([]);
      expect(width(facts, 'L')).toBe(3);

      expect(s.propose([{ action: 'UPDATE', itemId: 'L', updates: { raw: SOURCE, segments: [{ bold: true }] } }])).toMatchObject({ ok: true });
      expect((s.scene().get('L') as TextLineItem).measure).toBeNull();
      facts = await inspect(s, { itemIds: ['L'], times: [0.5] }, { measureText: m.fn });
      await inspect(s, { itemIds: ['L'], times: [0.5] }, { measureText: m.fn });
      expect(m.asked).toEqual([SOURCE]);
      expect(width(facts, 'L')).toBe(4);
    });

    it('treats a base line measured for another source as unmeasured, honestly', async () => {
      const s = session([baseLine('L', SOURCE, 'measured for something else')]);
      let facts = await inspect(s, { itemIds: ['L'], times: [0.5] });
      expect(facts.items[0].note).toMatch(/not measured/);
      const m = counting();
      facts = await inspect(s, { itemIds: ['L'], times: [0.5] }, { measureText: m.fn });
      expect(m.asked).toEqual([SOURCE]);
      expect(width(facts, 'L')).toBe(4);
      expect(facts.items[0].note).toBeUndefined();
    });
  });

  it('lines tags up from the row that reaches farthest left, even when it is narrower', async () => {
    const s = session();
    const tag = (id: string, raw: string, y: number) => line(id, raw, { fontSize: 22, posSteps: [{ kind: 'next_to', refKind: 'line', refId: 'c2', dir: 'LEFT', buff: 0.55 }, { kind: 'set_y', y }] });
    expect(
      s.propose([
        line('c1', '$n^2 = (2k)^2$', { baseDir: 'ltr', posSteps: at(1, 'RIGHT') }),
        line('c2', '${}= 4k^2$', { baseDir: 'ltr', posSteps: [...at(0, 'RIGHT'), { kind: 'shift', dx: -2, dy: 0 }] }),
        tag('k1', 'הצבה', 1),
        tag('k2', 'פתיחת סוגריים', 0),
      ]),
    ).toMatchObject({ ok: true });
    const widths: Record<string, number> = { c1: 4, c2: 2.5, k1: 1.5, k2: 2.5 };
    const facts = await inspect(s, { itemIds: ['c1', 'c2', 'k1', 'k2'], times: [2] }, { measureText: async (item: TextLineItem) => measured(widths[item.id]!) });
    const row = (id: string) => rowsOf(facts, id)[0]!;
    const left = (id: string) => row(id).center[0] - row(id).size[0] / 2;
    const rightEdge = (id: string) => row(id).center[0] + row(id).size[0] / 2;
    expect(row('c2').size[0]).toBeLessThan(row('c1').size[0]);
    expect(left('c2')).toBeLessThan(left('c1'));
    for (const id of ['k1', 'k2']) expect(rightEdge(id)).toBeCloseTo(Math.min(left('c1'), left('c2')) - 0.55, 3);
    expect(facts.textOverlaps).toEqual([]);
  });

  it('keeps "=" alignment by segment through normalization and export', async () => {
    const s = session();
    const eq = { kind: 'next_to', refKind: 'line', refId: 'c1', dir: 'DOWN', buff: 0.3, refSegmentIndex: 1, selfSegmentIndex: 0 };
    expect(
      s.propose([
        line('c1', '$n^2$${}={}$$(2k)^2$', { baseDir: 'ltr', posSteps: at(1, 'RIGHT') }),
        line('c2', '${}={}$$4k^2$', { baseDir: 'ltr', startTime: 1, posSteps: [eq] }),
      ]),
    ).toMatchObject({ ok: true });
    expect((s.scene().get('c2') as TextLineItem).posSteps[0]).toMatchObject({ kind: 'next_to', refId: 'c1', refSegmentIndex: 1, selfSegmentIndex: 0 });
    const out = await runLoopTool({ id: 'x', name: 'check_export', input: {} }, s, {});
    expect(out.result.isError).toBeFalsy();
  });

  it('inspects a morph that keeps n, "=" and moves the term while \\lim fades', async () => {
    const s = session();
    expect(
      s.propose([
        line('f1', "$f'(x)$${}={}$$\\lim_{h \\to 0}$$(2x+h)$", { baseDir: 'ltr', posSteps: at(0, 'RIGHT') }),
        line('f2', "$f'(x)$${}={}$$2x$", {
          baseDir: 'ltr', startTime: 1.1, posSteps: at(0, 'RIGHT'), animStyle: 'transform',
          transformConfig: { sourceLineId: 'f1', mode: 'segments', pairs: [{ from: 0, to: 0 }, { from: 1, to: 1 }, { from: 3, to: 2 }] },
        }),
      ]),
    ).toMatchObject({ ok: true });
    const facts = await inspect(s, { itemIds: ['f1', 'f2'], times: [2.5] });
    const f2 = facts.items.find((it: { id: string }) => it.id === 'f2');
    expect(f2.transform).toEqual({
      from: 'f1',
      mode: 'segments',
      pairs: [
        { from: 0, to: 0, text: "f'(x)" },
        { from: 1, to: 1, text: '{}={}' },
        { from: 3, to: 2, text: '(2x+h) → 2x' },
      ],
      sourceFadesOut: ['2: \\lim_{h \\to 0}'],
      fadesIn: [],
    });
    expect(rowsOf(facts, 'f1')[0]).toMatchObject({ onScreen: false });
    expect(rowsOf(facts, 'f2')[0]).toMatchObject({ onScreen: true });
  });
});

describe('prompt', () => {
  /** The whole R25 recipe: from its heading to the end of the recipes section (it is the last recipe). */
  const R25 = RECIPES_SECTION.slice(RECIPES_SECTION.indexOf('R25. Build a scene')).trimEnd();
  const r25 = (prompt: string) => {
    expect(prompt).toContain(R25);
    return R25;
  };
  const count = (s: string, sub: string) => s.split(sub).length - 1;
  const loopCheck = (loop: string) => loop.slice(loop.indexOf('   - R25:')).split('\n')[0]!;

  it('R25 is the last recipe, so its boundaries are the heading and the section end', () => {
    expect(R25.length).toBeGreaterThan(6000);
    expect(R25).toMatch(/\n {3}10\. Pace and finish: [^\n]+$/);
    expect(R25.slice(1)).not.toMatch(/\nR\d+\. /);
  });

  it('R25 teaches consent, objects, the RTL exception, morph vs stack, collapse and clearance in both modes', () => {
    for (const prompt of [buildSystemPrompt(''), buildSystemPrompt('', 'loop')]) {
      const text = r25(prompt);
      for (const phrase of [
        // Consent before numerical demonstrations, as a question with no actions.
        "Numerical demonstrations of proof steps (example numbers showing a bound at each stage) need the user's consent",
        'ask whether they want them and wait — the reply is the question with no actions (in the tool loop, finish on an empty draft)',
        'A request for an illustration alone is not consent to numbers.',
        // Illustrate → prove, drawing under the summary.
        'a setup sentence → the motion → a pause at the event → a sentence naming the event → then the proof beat',
        'The drawing goes under the pinned summary on the left; proof text, tags and clocks on the right.',
        // Colour per object; the single-colour inequality.
        'one colour per object (a solution, a family of iterates, a cone, a band, a parameter), shared by its curve, its dot and its standalone symbol',
        'In a Hebrew line keep a whole inequality in ONE math segment with one colour',
        '\\en{…} is no exception',
        // Every calculation step morphs; a justifying chain stays.
        'show EVERY intermediate form as an in-place R14 morph from the form just before it',
        'never morph away rows that must stay visible',
        // Clocks and synchronised motion.
        'Points that must stay in step move in ONE graphFollow clip',
        'easing "linear"',
        'the shifted one dashed on a HIGHER layer',
        // Impossible configurations and the one-step collapse.
        'red dashed on a strictly LOWER layer',
        'd = 0 follows at once',
        'not an iteration over n',
        'exit_animation that starts after the resolving sentence has finished writing',
        // Clearance from measured extents.
        'the box spans the measured outer edges of ALL its lines plus its buff',
        'the TOP of the first chain row',
        'from the row that reaches farthest left (not necessarily the widest)',
        'refSegmentIndex = that row\'s "=" and selfSegmentIndex = this row\'s "="',
        'never refer to a row that starts later',
        'Never put a comma right after a digit in Hebrew text',
        // v49 graph options: one-axis clock rails, a curve's own t, the index label is not the row cue.
        'The rail is an axes with axisVisibility "x"',
        'its own label "t = {t}" can replace the separate clock; keep explicit rails (and their synchronized rows) when the user asks for them',
        'Direction-only field arrows get one equal length (directionOnly: true, R13)',
        'one of them may carry showIndexLabel',
        "the index label switches when n's curve STARTS, so it is not the cue for that row",
      ]) {
        expect(text).toContain(phrase);
      }
      // The replaced round-1 defaults are gone.
      expect(text).not.toContain('only when the rearrangement is the point');
      expect(text).not.toContain('from the widest row');
      expect(text).not.toMatch(/give each recurring key symbol its own math segment/i);
      // R14 carries the reusable pairing detail.
      expect(prompt).toContain('5. Pairs, every transition: pair each stable piece to itself, relation signs such as "{}={}" included');
      expect(prompt).toContain('(\\lim, a bracket)');
    }
  });

  it('the single R25 loop check samples motions, series, morphs, exits and clearance', () => {
    const loop = buildSystemPrompt('', 'loop');
    expect(count(loop, '   - R25:')).toBe(1);
    expect(buildSystemPrompt('')).not.toContain('   - R25:');
    const text = loopCheck(loop);
    for (const phrase of [
      'inspect in batches of ids',
      "every row level with the box starts right of the box's padded right edge, the first chain row's top is below its padded bottom",
      'each morph\'s pairs are the moves you mean and the previous form shows onScreen false',
      'exits start after their resolving sentence',
      'compare every point and its clock (graph, liveLabel) with the formula at its start, middle and end',
      "for series inspect just after each n's curves window ends",
      'at most one or two render_manim_frame checks when available',
      'Say what you could not check',
    ]) {
      expect(text).toContain(phrase);
    }
  });

  it('teaches R25 once in both modes, its check only in the loop, without provenance', () => {
    const single = buildSystemPrompt('');
    const loop = buildSystemPrompt('', 'loop');
    for (const prompt of [single, loop]) {
      expect(count(prompt, 'R25. Build a scene from a whole proof')).toBe(1);
      const text = r25(prompt);
      // Literal TeX reaches the model with single backslashes.
      for (const tex of ['"$\\Longleftarrow$', '\\textbf{טענה:}', '\\en{…}', '\\left( … \\right)', '\\big( / \\big)', '"#9aa4b2"', '"#F7D96F"', '"#94a3b8"', 'pinnedToScreen: true', 'TIMELINE marker']) {
        expect(text).toContain(tex);
      }
      expect(text).not.toContain('\\\\');
      expect(text).not.toMatch(/\bround\b|lessons|handoff|\bB[1-4]\b|\bD[1-7]\b|4\.4\.2|r_0|r₀|\.md\b|\.json\b|proof-scenes|\bProp\b/i);
      // Existing text-line rules are unchanged.
      expect(prompt).toContain('5b. Styling a specific word or phrase (MANDATORY WORKFLOW — never deviate)');
      expect(prompt).toContain('If `projectDefaults.font` is empty, default to "Alef".');
      expect(prompt).toContain('`||` is a text-only segment separator');
      expect(prompt).toContain('The `kind: "absolute"` step (x=0, y=0) places the item at screen center. This is almost never correct.');
      expect(prompt).toContain('Screen pins: a textLine with `pinnedToScreen: true`');
      expect(prompt).toContain('`{ "op": "marker", "at": <s> }` only adds a timeline marker');
    }
    expect(single).not.toContain('   - R25:');
    expect(count(loop, '   - R25:')).toBe(1);
    expect(loop.slice(loop.indexOf('   - R25:')).split('\n')[0]).not.toMatch(/\bround\b|lessons|handoff|\.md\b/i);
  });


  it('teaches the four recipes in both modes and swaps the two-step rule in the loop', () => {
    const single = buildSystemPrompt('');
    const loop = buildSystemPrompt('', 'loop');
    for (const prompt of [single, loop]) {
      for (const heading of ['R8. Convergence story', 'R9. Lesson slide', 'R10. Point at one term', 'R11. Camera story beats']) {
        expect(prompt).toContain(heading);
      }
      expect(prompt).toContain('"הפיתוח \\en{$x^2 +{}$$2x$${}+ 1$}"');
      expect(prompt).toContain('To show which n is on screen, set showIndexLabel: true');
      expect(prompt).toContain('inspect_scene rows report index (the n shown then)');
    }
    expect(single).toContain('Two-step rule for CREATE');
    expect(loop).not.toContain('Two-step rule for CREATE');
    expect(loop).toContain('in the same draft; inspect_scene lists its segments');
    expect(loop).toContain('R11: inspect at the beat time');
  });
});
