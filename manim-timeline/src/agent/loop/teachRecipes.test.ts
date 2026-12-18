import { describe, expect, it } from 'vitest';
import { createAxes, defaultSceneDefaults } from '@/store/factories';
import type { FrameDef, ItemId, MeasureResult, SceneItem, TextLineItem } from '@/types/scene';
import { validateAgentResponse } from '../validate';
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
});

describe('prompt', () => {
  const r25 = (prompt: string) => prompt.slice(prompt.indexOf('R25. Build a scene'), prompt.indexOf('R25. Build a scene') + 6000).split('\nR7.')[0]!.split('`')[0]!;
  const count = (s: string, sub: string) => s.split(sub).length - 1;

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
    }
    expect(single).toContain('Two-step rule for CREATE');
    expect(loop).not.toContain('Two-step rule for CREATE');
    expect(loop).toContain('in the same draft; inspect_scene lists its segments');
    expect(loop).toContain('R11: inspect at the beat time');
  });
});
