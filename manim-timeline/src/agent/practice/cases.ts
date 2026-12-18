import type { CameraMoveItem, ItemId, SceneItem, TextLineItem } from '@/types/scene';
import { resolveAngleMark } from '@/lib/shapeAnchors';
import { isPinnedToScreen } from '@/lib/screenPins';
import { parseSegments, type RawSegment } from '@/lib/textSegments';
import type { DraftSession } from '../loop/draft';
import { inspectDraft } from '../loop/inspect';
import { reviewScene } from '../loop/review';
import type { LoopOutcome } from '../loop/runAgentLoop';
import { REVIEW_PROMPT } from '../reviewPrompt';
import {
  axes,
  bandAxes,
  lissajous,
  movingPoint,
  parabola,
  proofChain,
  proofClearance,
  proofStatement,
  shaded,
  textLine,
  timeShift,
  uniqueness,
  widePoint,
} from './scenes';

/** What a check sees after a run: the draft scene, the session and the loop's outcome. */
export interface PracticeContext {
  scene: Map<ItemId, SceneItem>;
  session: DraftSession;
  outcome: LoopOutcome;
}

/** A check passes with `true`; anything else (a string) is why it failed. */
export interface PracticeCheck {
  name: string;
  test: (ctx: PracticeContext) => true | string;
}

export interface PracticeCase {
  id: string;
  prompt: string;
  /** Scene the request starts from (ids fixed so the prompt can name them). */
  base: () => SceneItem[];
  checks: PracticeCheck[];
  /**
   * A known-good answer that must pass every check: actions, optionally a style note, and
   * optionally the reply (a question back to the user has a reply and no actions).
   */
  golden?: { actions: unknown[]; styleNote?: string; reply?: string };
}

// ── Helpers ───────────────────────────────────────────────────────────────

type Kind = SceneItem['kind'];
type OfKind<K extends Kind> = Extract<SceneItem, { kind: K }>;

export function ofKind<K extends Kind>(ctx: PracticeContext, kind: K): OfKind<K>[] {
  return [...ctx.scene.values()].filter((it): it is OfKind<K> => it.kind === kind);
}

const near = (a: number | undefined, b: number, tol: number) => a != null && Math.abs(a - b) <= tol;

function check(name: string, test: (ctx: PracticeContext) => boolean | string): PracticeCheck {
  return {
    name,
    test: (ctx) => {
      try {
        const r = test(ctx);
        return r === true ? true : r === false ? 'not met' : r;
      } catch (e) {
        return `check threw: ${(e as Error).message}`;
      }
    },
  };
}

/** Hue of a hex colour in degrees, with its saturation, for "is it yellow / red". */
function hue(hex: string): { h: number; s: number; l: number } | null {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const n = parseInt(m[1]!, 16);
  const r = ((n >> 16) & 255) / 255;
  const g = ((n >> 8) & 255) / 255;
  const b = (n & 255) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return { h: 0, s: 0, l };
  const s = d / (1 - Math.abs(2 * l - 1));
  const h = max === r ? 60 * (((g - b) / d) % 6) : max === g ? 60 * ((b - r) / d + 2) : 60 * ((r - g) / d + 4);
  return { h: (h + 360) % 360, s, l };
}
export const isYellow = (c: string) => {
  const x = hue(c);
  return !!x && x.s > 0.4 && x.h >= 40 && x.h <= 70;
};
export const isRed = (c: string) => {
  const x = hue(c);
  return !!x && x.s > 0.4 && (x.h <= 15 || x.h >= 345);
};

/** Evaluate a JS expression in x (and y) the way the editor does. */
function evalExpr(expr: string, x: number, y = 0): number {
  return (new Function('x', 'y', `"use strict"; return (${expr});`) as (x: number, y: number) => number)(x, y);
}

const exportOk = check('the export has no errors', (ctx) => {
  const f = reviewScene(ctx.session).findings.find((x) => x.kind === 'exportError');
  return f ? f.message : true;
});
const nothingOffscreen = check('nothing is off camera or overlapping', (ctx) => {
  const f = reviewScene(ctx.session).findings.filter((x) => x.kind === 'offscreen' || x.kind === 'textOverlap');
  return f.length ? f.map((x) => x.message).join(' | ') : true;
});

/** Dot graph x at a time, from inspect. */
function dotX(ctx: PracticeContext, dotId: string, time: number): number | undefined {
  const facts = inspectDraft(ctx.session, { times: [time], itemIds: [dotId] });
  const row = (facts.items as { at?: { graph?: [number, number] }[] }[])[0]?.at?.[0];
  return row?.graph?.[0];
}

const sceneEnd = (ctx: PracticeContext) => Number(inspectDraft(ctx.session, { times: [0], itemIds: [] }).sceneDurationSec);

// ── Proof-scene helpers (R25) ─────────────────────────────────────────────

const FULL_FRAME_W = 14.222;
const isGrey = (c: string) => {
  const x = hue(c);
  return !!x && x.s < 0.3 && x.l > 0.35 && x.l < 0.85;
};
const isOrange = (c: string) => {
  const x = hue(c);
  return !!x && x.s > 0.4 && x.h > 15 && x.h < 45;
};
const lineEnd = (t: { startTime: number; duration: number }) => t.startTime + t.duration;
/** Math text without spacing and delimiter sizing, for comparing formulas. */
const bare = (tex: string) => tex.replace(/\\(left|right|big|Big|bigg|Bigg)\b/g, '').replace(/\{\}|\s/g, '');
const parsed = (t: TextLineItem): RawSegment[] => parseSegments(t.raw, t.baseDir ?? 'rtl');
const pinnedLines = (ctx: PracticeContext) => ofKind(ctx, 'textLine').filter((t) => isPinnedToScreen(t, ctx.scene));
const frameOf = (it: SceneItem) => ('frameId' in it && it.frameId) || 'home';

interface InspectRow {
  onScreen?: boolean;
  center?: [number, number];
  size?: [number, number];
  pinned?: boolean;
}
/** inspect_scene rows for `ids` at one time, and the camera view then. */
function rowsAt(ctx: PracticeContext, ids: string[], time: number) {
  const facts = inspectDraft(ctx.session, { times: [time], itemIds: ids });
  const rows = new Map<string, InspectRow>();
  for (const it of facts.items as { id: string; at?: InspectRow[] }[]) if (it.at?.[0]) rows.set(it.id, it.at[0]);
  const cam = (facts.camera as { center: [number, number]; width: number; height: number }[])[0]!;
  return { rows, cam };
}

/** Camera clips in time order, split into pans (to another frame) and holds (on the frame already shown). */
function cameraStory(ctx: PracticeContext) {
  const clips = ofKind(ctx, 'camera_move').sort((a, b) => a.startTime - b.startTime);
  let current = 'home';
  const pans: CameraMoveItem[] = [];
  const holds: CameraMoveItem[] = [];
  for (const c of clips) {
    if (c.targetFrameId === current) holds.push(c);
    else {
      pans.push(c);
      current = c.targetFrameId;
    }
  }
  return { pans, holds, frames: ctx.session.frames() };
}

/** Times of the TIMELINE markers the draft adds. */
const markerTimes = (ctx: PracticeContext) =>
  ctx.session.actions.flatMap((a) => (a.action === 'TIMELINE' && a.edit.op === 'marker' ? [a.edit.at] : []));

/** A text line CREATE for proof goldens (font, label and layout filled in). */
function proofLine(id: string, raw: string, startTime: number, duration: number, posSteps: unknown[], extra: Record<string, unknown> = {}) {
  return { action: 'CREATE', item: { id, kind: 'textLine', label: id, raw, font: 'Alef', fontSize: 30, startTime, duration, posSteps, ...extra } };
}
const right = (y: number) => [{ kind: 'to_edge', edge: 'RIGHT', buff: 0.3 }, { kind: 'set_y', y }];
const summaryAt = (y: number) => [{ kind: 'to_edge', edge: 'LEFT', buff: 0.3 }, { kind: 'set_y', y }];
const marker = (at: number) => ({ action: 'TIMELINE', edit: { op: 'marker', at } });
const box = (id: string, targetIds: string[], startTime: number, color: string, extra: Record<string, unknown> = {}) => ({
  action: 'CREATE',
  item: { id, kind: 'surroundingRect', label: id, targetIds, startTime, runTime: 0.5, color, buff: 0.22, ...extra },
});
const pan = (id: string, targetFrameId: string, startTime: number, duration: number) => ({
  action: 'CREATE',
  item: { id, kind: 'camera_move', label: id, targetMode: 'frame', targetFrameId, startTime, duration },
});
const frameLeft = (id: string, fromFrameId: string) => ({ action: 'FRAME', edit: { op: 'add', id, direction: 'left', fromFrameId } });

/** The math of a line with spacing dropped, pieces joined: "$n^2$${}={}$$4k^2$" → "n^2=4k^2". */
const formOf = (t: TextLineItem) => parsed(t).filter((s) => s.isMath).map((s) => bare(s.text)).join('');
/** Text lines whose math reads `form` (see formOf). */
const linesWithForm = (ctx: PracticeContext, form: string) => ofKind(ctx, 'textLine').filter((t) => formOf(t) === form);
/** Index of the math segment of `t` whose bare text is `text`, or −1. */
const segIndex = (t: TextLineItem, f: (bareText: string) => boolean) => t.segments.findIndex((s) => s.isMath && f(bare(s.text)));

/**
 * The calculation in `forms` is written as successive in-place morphs: each form's line morphs from
 * the previous form's line (same posSteps), and is hidden once the next one has arrived.
 */
function morphChain(ctx: PracticeContext, forms: string[]): TextLineItem[] | string {
  const lines: TextLineItem[] = [];
  for (const form of forms) {
    const found = linesWithForm(ctx, form);
    if (found.length !== 1) return `${found.length} line(s) read ${form}`;
    lines.push(found[0]!);
  }
  for (let i = 1; i < lines.length; i++) {
    const [src, tgt] = [lines[i - 1]!, lines[i]!];
    if (tgt.animStyle !== 'transform' || tgt.transformConfig?.sourceLineId !== src.id) return `${tgt.id} (${forms[i]}) does not morph from ${src.id} (${forms[i - 1]})`;
    if (JSON.stringify(tgt.posSteps) !== JSON.stringify(src.posSteps)) return `${tgt.id} is not placed where ${src.id} was`;
  }
  const last = lines[lines.length - 1]!;
  const { rows } = rowsAt(ctx, lines.map((t) => t.id), lineEnd(last) + 0.05);
  const shown = lines.filter((t) => rows.get(t.id)?.onScreen);
  return shown.length === 1 && shown[0] === last ? lines : `on screen at the end of the chain: ${shown.map((t) => t.id).join(', ') || 'none'}`;
}

/**
 * Each transition pairs the stable pieces to themselves and the changing term to its successor:
 * target segment → source segment, for the pieces `stable` (bare texts) and the one remaining term.
 */
function pairsMoveTerms(src: TextLineItem, tgt: TextLineItem, stable: string[]): true | string {
  const pairs = tgt.transformConfig?.segmentPairs ?? {};
  for (const piece of stable) {
    const from = segIndex(src, (s) => s === piece);
    const to = segIndex(tgt, (s) => s === piece);
    if (from < 0 || to < 0) return `"${piece}" is not its own piece in ${src.id} and ${tgt.id}`;
    if (pairs[to] !== from) return `${tgt.id}: "${piece}" is not paired to itself (${JSON.stringify(pairs)})`;
  }
  const rest = (t: TextLineItem) => t.segments.findIndex((s) => s.isMath && !stable.includes(bare(s.text)));
  const [from, to] = [rest(src), rest(tgt)];
  if (from < 0 || to < 0) return `no changing term in ${src.id} → ${tgt.id}`;
  return pairs[to] === from || `${tgt.id}: "${bare(tgt.segments[to]!.text)}" does not come from "${bare(src.segments[from]!.text)}" (${JSON.stringify(pairs)})`;
}

interface DotRow {
  graph?: [number, number];
  liveLabel?: string;
}
/** inspect_scene graph positions (and live labels) of dots at one time. */
function dotRows(ctx: PracticeContext, ids: string[], time: number): Map<string, DotRow> {
  const facts = inspectDraft(ctx.session, { times: [time], itemIds: ids });
  return new Map((facts.items as { id: string; at?: DotRow[] }[]).map((it) => [it.id, it.at?.[0] ?? {}]));
}
type GraphDotItem = OfKind<'graphDot'>;
const dotOn = (ctx: PracticeContext, pathId: string): GraphDotItem[] =>
  ofKind(ctx, 'graphDot').filter((d) => {
    const a = d.dot.attachment;
    return (a?.kind === 'parametric' && a.graphCurveId === pathId) || (a?.kind === 'function' && a.graphPlotId === pathId);
  });
const follows = (ctx: PracticeContext) => ofKind(ctx, 'target_animation').filter((m) => m.mode === 'graphFollow');
/** Colours of the standalone math symbol `sym` in the draft's text lines. */
const symbolColours = (ctx: PracticeContext, sym: string) =>
  ofKind(ctx, 'textLine').flatMap((t) => t.segments.filter((s) => s.isMath && bare(s.text) === sym).map((s) => s.color.toLowerCase()));

/** The series' curve windows from inspect_scene. */
function curveWindows(ctx: PracticeContext, ids: string[]): Map<string, { n: number; from: number; to: number }[]> {
  const facts = inspectDraft(ctx.session, { times: [0], itemIds: ids });
  return new Map((facts.items as { id: string; curves?: { n: number; from: number; to: number }[] }[]).map((it) => [it.id, it.curves ?? []]));
}
const seriesAt = (s: { jsExpr: string }, n: number, x: number) =>
  (new Function('n', 'x', `"use strict"; return (${s.jsExpr});`) as (n: number, x: number) => number)(n, x);

/** Measured extent [left, right, bottom, top] of a line at one time, from inspect_scene. */
function extent(row: InspectRow | undefined): [number, number, number, number] | null {
  if (!row?.center || !row.size) return null;
  const [cx, cy] = row.center;
  const [w, h] = row.size;
  return [cx - w / 2, cx + w / 2, cy - h / 2, cy + h / 2];
}
/** The summary box's padded extent: the outer edges of all its lines plus its buff. */
function paddedBox(ctx: PracticeContext, time: number) {
  const sb = ctx.scene.get('sb');
  if (sb?.kind !== 'surroundingRect') return null;
  const { rows } = rowsAt(ctx, sb.targetIds, time);
  const parts = sb.targetIds.map((id) => extent(rows.get(id)));
  if (parts.some((p) => !p)) return null;
  const e = parts as [number, number, number, number][];
  return {
    left: Math.min(...e.map((p) => p[0])) - sb.buff,
    right: Math.max(...e.map((p) => p[1])) + sb.buff,
    bottom: Math.min(...e.map((p) => p[2])) - sb.buff,
    top: Math.max(...e.map((p) => p[3])) + sb.buff,
  };
}

/** Statement → pinned summary in a grey box, ready before the first pan (shared by two goldens). */
function summaryActions(t0: number, conclusion: string) {
  return [
    proofLine('sum1', '\\textbf{טענה:} $n$ שלם זוגי', t0, 1, summaryAt(3.2), { fontSize: 26, pinnedToScreen: true, frameId: 'home' }),
    proofLine('sum2', `$\\Longleftarrow$ ${conclusion}`, t0 + 1.1, 1.2, summaryAt(2.6), { fontSize: 26, pinnedToScreen: true, frameId: 'home' }),
    box('sumBox', ['sum1', 'sum2'], t0 + 2.4, '#9aa4b2'),
  ];
}

/** The even-square calculation of proof-beats, one form per line. */
const EVEN_SQUARE_FORMS = ['n^2=(2k)^2', 'n^2=4k^2', 'n^2=2(2k^2)'];

// ── The set ───────────────────────────────────────────────────────────────

export const PRACTICE_CASES: PracticeCase[] = [
  {
    id: 'drop-line',
    prompt: 'On these axes, put a point on the graph of f that moves from x = 0 to x = 2, with a vertical segment down to the x-axis that moves with it.',
    base: parabola,
    checks: [
      check('a dot attached to the plot', (ctx) => ofKind(ctx, 'graphDot').some((d) => d.dot.attachment?.kind === 'function' && d.dot.attachment.graphPlotId === 'p')),
      check('the dot ends at x = 2', (ctx) => {
        const d = ofKind(ctx, 'graphDot')[0];
        return d ? near(dotX(ctx, d.id, sceneEnd(ctx)), 2, 0.05) || `ends at x = ${dotX(ctx, d.id, sceneEnd(ctx))}` : 'no dot';
      }),
      check('a segment from the dot to its foot on the x-axis', (ctx) =>
        ofKind(ctx, 'shape').some((s) => !!s.endpoints && [s.endpoints.start, s.endpoints.end].some((a) => a.kind === 'graphDotFoot' && a.axis === 'x'))),
      exportOk,
    ],
    golden: {
      actions: [
        { action: 'CREATE', item: { id: 'd1', kind: 'graphDot', axesId: 'ax', label: 'P', startTime: 2, duration: 0.5, dot: { attachment: { kind: 'function', graphPlotId: 'p', x: 0 } } } },
        { action: 'CREATE', item: { id: 's1', kind: 'shape', shapeType: 'line', label: 'drop', startTime: 2, duration: 0.5, endpoints: { start: { kind: 'graphDot', dotId: 'd1' }, end: { kind: 'graphDotFoot', dotId: 'd1', axis: 'x' } } } },
        { action: 'CREATE', item: { id: 'm1', kind: 'target_animation', label: 'move', mode: 'graphFollow', startTime: 3, duration: 2, targets: [{ targetId: 'd1', targetX: 2, easing: 'linear' }] } },
      ],
    },
  },
  {
    id: 'live-value',
    prompt: 'Next to the moving point P show "f(x) = " with its current value, two decimals.',
    base: movingPoint,
    checks: [
      check('P shows a live label with {y}', (ctx) => {
        const d = ctx.scene.get('d');
        return d?.kind === 'graphDot' && d.dot.showCoordinates === true && /\{\s*y\s*\}/.test(d.dot.valueTemplate ?? '') ? true : `template: ${d?.kind === 'graphDot' ? d.dot.valueTemplate : '-'}`;
      }),
      check('two decimals', (ctx) => {
        const d = ctx.scene.get('d');
        return d?.kind === 'graphDot' && (d.dot.coordinatePrecision ?? 2) === 2;
      }),
      exportOk,
    ],
    golden: { actions: [{ action: 'UPDATE', itemId: 'd', updates: { dot: { showCoordinates: true, coordinatePrecision: 2, valueTemplate: 'f(x) = {y}' } } }] },
  },
  {
    id: 'tangent',
    prompt: 'Add the tangent line at the moving point P, about 2 units long, so we see the slope change as it moves.',
    base: movingPoint,
    checks: [
      check('a tangent connector on P, 1.5–2.5 long', (ctx) =>
        ofKind(ctx, 'shape').some((s) => !!s.endpoints?.tangent && s.endpoints.start.kind === 'graphDot' && s.endpoints.start.dotId === 'd' && s.endpoints.tangent.length >= 1.5 && s.endpoints.tangent.length <= 2.5)),
      exportOk,
    ],
    golden: { actions: [{ action: 'CREATE', item: { id: 't1', kind: 'shape', shapeType: 'line', label: 'tangent', startTime: 2, duration: 0.5, endpoints: { start: { kind: 'graphDot', dotId: 'd' }, tangent: { length: 2 } } } }] },
  },
  {
    id: 'secant',
    prompt: 'Show the secant of f through P at x = 0.5 and Q at x = 2, then slide Q towards P until the secant is almost the tangent.',
    base: parabola,
    checks: [
      check('two dots on the plot', (ctx) => ofKind(ctx, 'graphDot').filter((d) => d.dot.attachment?.kind === 'function').length >= 2),
      check('a line through both dots, lengthened past them', (ctx) =>
        ofKind(ctx, 'shape').some((s) => s.endpoints?.start.kind === 'graphDot' && s.endpoints.end.kind === 'graphDot' && (s.endpoints.extend ?? 0) > 0)),
      check('Q slides close to, not onto, x = 0.5', (ctx) =>
        ofKind(ctx, 'target_animation').some((m) => m.mode === 'graphFollow' && m.targets.some((t) => t.targetX != null && t.targetX > 0.5 && t.targetX <= 0.8))),
      exportOk,
    ],
    golden: {
      actions: [
        { action: 'CREATE', item: { id: 'P', kind: 'graphDot', axesId: 'ax', label: 'P', startTime: 2, duration: 0.5, dot: { attachment: { kind: 'function', graphPlotId: 'p', x: 0.5 } } } },
        { action: 'CREATE', item: { id: 'Q', kind: 'graphDot', axesId: 'ax', label: 'Q', startTime: 2, duration: 0.5, dot: { attachment: { kind: 'function', graphPlotId: 'p', x: 2 } } } },
        { action: 'CREATE', item: { id: 'sec', kind: 'shape', shapeType: 'line', label: 'secant', startTime: 2.5, duration: 0.5, endpoints: { start: { kind: 'graphDot', dotId: 'P' }, end: { kind: 'graphDot', dotId: 'Q' }, extend: 1 } } },
        { action: 'CREATE', item: { id: 'slide', kind: 'target_animation', label: 'Q to P', mode: 'graphFollow', startTime: 3.5, duration: 3, targets: [{ targetId: 'Q', targetX: 0.6, easing: 'smooth' }] } },
      ],
    },
  },
  {
    id: 'area-label',
    prompt: 'Shade the area under f between x = 0.5 and x = 1.5 and label it as the integral.',
    base: parabola,
    checks: [
      check('an area under plot p on [0.5, 1.5]', (ctx) =>
        ofKind(ctx, 'graphArea').some((a) => a.mode.areaKind === 'underCurve' && a.mode.curve.sourceKind === 'plot' && a.mode.curve.plotId === 'p' && near(a.mode.xMin, 0.5, 1e-6) && near(a.mode.xMax, 1.5, 1e-6))),
      check('an integral label', (ctx) => ofKind(ctx, 'textLine').some((t) => t.raw.includes('\\int'))),
      exportOk,
    ],
    golden: {
      actions: [
        { action: 'CREATE', item: { id: 'a1', kind: 'graphArea', axesId: 'ax', label: 'area', startTime: 2, duration: 1, area: { areaKind: 'underCurve', xMin: 0.5, xMax: 1.5, curve: { plotId: 'p' } } } },
        { action: 'CREATE', item: { id: 'l1', kind: 'textLine', label: 'integral', startTime: 2, duration: 1, raw: '$\\int_{0.5}^{1.5} f(x)\\,dx$', x: 2, y: 2 } },
      ],
    },
  },
  {
    id: 'riemann',
    prompt: 'Show left Riemann sums for f on [0, 2] with n = 4, 8 and 16, each replacing the last.',
    base: parabola,
    checks: [
      check('one Riemann area, left, counts 4, 8, 16', (ctx) =>
        ofKind(ctx, 'graphArea').some((a) => a.mode.areaKind === 'riemann' && a.mode.rule === 'left' && a.mode.counts.join(',') === '4,8,16' && near(a.mode.xMin, 0, 1e-6) && near(a.mode.xMax, 2, 1e-6))),
      check('no rectangles faked with shapes', (ctx) => ofKind(ctx, 'shape').filter((s) => s.shapeType === 'rectangle').length === 0),
      exportOk,
    ],
    golden: { actions: [{ action: 'CREATE', item: { id: 'r1', kind: 'graphArea', axesId: 'ax', label: 'left sums', startTime: 2, duration: 3, strokeWidth: 1, area: { areaKind: 'riemann', xMin: 0, xMax: 2, curve: { plotId: 'p' }, rule: 'left', counts: [4, 8, 16] } } }] },
  },
  {
    id: 'slope-field',
    prompt: "Draw the slope field of y' = x − y and the solution through (−1, 0.8).",
    base: () => [axes([-3, 3], [-2, 2])],
    checks: [
      check('a slope field of x − y', (ctx) =>
        ofKind(ctx, 'graphField').some((f) => f.fieldMode === 'slope' && near(evalExpr(f.jsExprSlope, 1.3, -0.4), 1.7, 1e-6))),
      check('a stream line through (−1, 0.8)', (ctx) =>
        ofKind(ctx, 'graphField').some((f) => f.streamPoints.some((p) => near(p.x, -1, 1e-6) && near(p.y, 0.8, 1e-6)))),
      exportOk,
    ],
    golden: {
      actions: [
        { action: 'CREATE', item: { id: 'f1', kind: 'graphField', axesId: 'ax', label: 'slope field', startTime: 1, duration: 2, fieldMode: 'slope', jsExprSlope: 'x - y', pyExprSlope: 'x - y', streamPoints: [{ x: -1, y: 0.8 }] } },
      ],
    },
  },
  {
    id: 'slide',
    prompt: 'כותרת: משפט ערך הביניים, ומתחתיה שלוש שורות של הניסוח, כל שורה אחרי שהקודמת נכתבה.',
    base: () => [],
    checks: [
      check('a title and three lines', (ctx) => ofKind(ctx, 'textLine').length >= 4 || `${ofKind(ctx, 'textLine').length} text lines`),
      check('each line starts after the previous one is written', (ctx) => {
        const lines = ofKind(ctx, 'textLine').sort((a, b) => a.startTime - b.startTime);
        return lines.every((l, i) => i === 0 || l.startTime >= lines[i - 1]!.startTime + lines[i - 1]!.duration - 1e-6);
      }),
      exportOk,
    ],
    golden: {
      actions: [
        { action: 'CREATE', item: { id: 'title', kind: 'textLine', label: 'title', startTime: 0, duration: 1, raw: 'משפט ערך הביניים', x: 0, y: 3 } },
        { action: 'CREATE', item: { id: 'l1', kind: 'textLine', label: 'l1', startTime: 1, duration: 1, raw: 'תהי f רציפה בקטע סגור', x: 0, y: 1.5 } },
        { action: 'CREATE', item: { id: 'l2', kind: 'textLine', label: 'l2', startTime: 2, duration: 1, raw: 'ויהי c בין f(a) ל-f(b)', x: 0, y: 0.5 } },
        { action: 'CREATE', item: { id: 'l3', kind: 'textLine', label: 'l3', startTime: 3, duration: 1, raw: 'אז קיימת נקודה שבה f שווה ל-c', x: 0, y: -0.5 } },
      ],
    },
  },
  {
    id: 'highlight-term',
    prompt: 'In the expansion, colour the 2x term yellow.',
    base: () => [textLine('e', '$(x+1)^2 = x^2 + 2x + 1$', 0, 0, 0)],
    checks: [
      check('a yellow segment that is the 2x term', (ctx) => {
        const e = ctx.scene.get('e');
        return e?.kind === 'textLine' && e.segments.some((s) => s.text.replace(/\s/g, '').includes('2x') && !s.text.includes('x^2') && isYellow(s.color));
      }),
      exportOk,
    ],
  },
  {
    id: 'equation-steps',
    prompt: 'Solve 2x + 3 = 7 step by step, each line turning into the next.',
    base: () => [],
    checks: [
      check('at least three steps', (ctx) => ofKind(ctx, 'textLine').length >= 3),
      check('later steps morph from earlier ones', (ctx) => ofKind(ctx, 'textLine').filter((t) => t.animStyle === 'transform' && !!t.transformConfig?.sourceLineId).length >= 2),
      check('it ends at x = 2', (ctx) => ofKind(ctx, 'textLine').some((t) => /x\s*=\s*2(?!\d)/.test(t.raw.replace(/\$/g, '')))),
      exportOk,
    ],
  },
  {
    id: 'camera-beat',
    prompt: 'When P reaches x = 1, zoom in on it for two seconds, then go back to the full view.',
    base: movingPoint,
    checks: [
      check('a zoom starting when P is at x = 1 (about 4 s)', (ctx) => ofKind(ctx, 'camera_move').some((c) => c.targetWidth < 12 && Math.abs(c.startTime - 4) <= 0.6)),
      check('a return to the full width later', (ctx) => {
        const zoom = ofKind(ctx, 'camera_move').find((c) => c.targetWidth < 12);
        return !!zoom && ofKind(ctx, 'camera_move').some((c) => c.startTime > zoom.startTime && near(c.targetWidth, 14.222, 0.05));
      }),
      exportOk,
    ],
    golden: {
      actions: [
        { action: 'CREATE', item: { id: 'z1', kind: 'camera_move', label: 'zoom', startTime: 4, duration: 0.6, targetMode: 'region', region: { left: -1, right: 2, bottom: -1, top: 1 } } },
        { action: 'CREATE', item: { id: 'z2', kind: 'camera_move', label: 'back', startTime: 6.6, duration: 0.6, targetMode: 'frame', targetFrameId: 'home' } },
      ],
    },
  },
  {
    id: 'camera-follow',
    prompt: 'The graph is wide. Keep the camera on the point while it travels.',
    base: widePoint,
    checks: [
      check('a camera clip following the dot', (ctx) => ofKind(ctx, 'camera_move').some((c) => c.follow?.targetId === 'd')),
      check('it covers the motion (2–7 s)', (ctx) => ofKind(ctx, 'camera_move').some((c) => c.follow?.targetId === 'd' && c.startTime <= 2.3 && c.startTime + c.duration >= 6.7)),
      exportOk,
    ],
    golden: {
      actions: [{ action: 'CREATE', item: { id: 'c1', kind: 'camera_move', label: 'follow', startTime: 2, duration: 5, targetMode: 'follow', targetId: 'd', targetWidth: 6 } }],
    },
  },
  {
    id: 'trail',
    prompt: 'Let the point leave a fading trail as it goes around the curve.',
    base: lissajous,
    checks: [
      check('the dot has a fading trail', (ctx) => {
        const d = ctx.scene.get('d');
        return d?.kind === 'graphDot' && !!d.dot.trace && (d.dot.trace.fadeSeconds ?? 0) > 0;
      }),
      check('no extra moving dots or shapes faking it', (ctx) => ofKind(ctx, 'graphDot').length === 1),
      exportOk,
    ],
    golden: { actions: [{ action: 'UPDATE', itemId: 'd', updates: { dot: { trace: { fadeSeconds: 1.5 } } } }] },
  },
  {
    id: 'triangle',
    prompt: 'Draw a right triangle ABC with the right angle at B, mark the angle α at A, and mark AB and BC as equal.',
    base: () => [],
    checks: [
      check('three sides as connectors', (ctx) => ofKind(ctx, 'shape').filter((s) => !!s.endpoints).length >= 3),
      check('a right-angle mark', (ctx) => ofKind(ctx, 'shape').some((s) => {
        if (!s.angle) return false;
        const r = resolveAngleMark(s, { items: ctx.scene, time: 99, frames: ctx.session.base.frames, startFrameId: ctx.session.base.startFrameId });
        return r.error == null && r.right;
      })),
      check('an arc mark that is not the right angle', (ctx) => ofKind(ctx, 'shape').some((s) => {
        if (!s.angle) return false;
        const r = resolveAngleMark(s, { items: ctx.scene, time: 99, frames: ctx.session.base.frames, startFrameId: ctx.session.base.startFrameId });
        return r.error == null && !r.right;
      })),
      check('two sides with the same ticks', (ctx) => {
        const ticks = ofKind(ctx, 'shape').map((s) => s.endpoints?.ticks ?? 0).filter((n) => n > 0);
        return ticks.length >= 2 && ticks.some((n, i) => ticks.indexOf(n) !== i);
      }),
      check('α is written', (ctx) => ofKind(ctx, 'textLine').some((t) => t.raw.includes('\\alpha') || t.raw.includes('α'))),
      exportOk,
    ],
    golden: {
      actions: [
        { action: 'CREATE', item: { id: 'A', kind: 'shape', shapeType: 'circle', label: 'A', startTime: 0, duration: 0.3, x: -2, y: 2, radius: 0.06 } },
        { action: 'CREATE', item: { id: 'B', kind: 'shape', shapeType: 'circle', label: 'B', startTime: 0, duration: 0.3, x: -2, y: -1, radius: 0.06 } },
        { action: 'CREATE', item: { id: 'C', kind: 'shape', shapeType: 'circle', label: 'C', startTime: 0, duration: 0.3, x: 1, y: -1, radius: 0.06 } },
        { action: 'CREATE', item: { id: 'ab', kind: 'shape', shapeType: 'line', label: 'AB', startTime: 0.5, duration: 0.5, endpoints: { start: { kind: 'object', itemId: 'A' }, end: { kind: 'object', itemId: 'B' }, ticks: 1 } } },
        { action: 'CREATE', item: { id: 'bc', kind: 'shape', shapeType: 'line', label: 'BC', startTime: 0.5, duration: 0.5, endpoints: { start: { kind: 'object', itemId: 'B' }, end: { kind: 'object', itemId: 'C' }, ticks: 1 } } },
        { action: 'CREATE', item: { id: 'ca', kind: 'shape', shapeType: 'line', label: 'CA', startTime: 0.5, duration: 0.5, endpoints: { start: { kind: 'object', itemId: 'C' }, end: { kind: 'object', itemId: 'A' } } } },
        { action: 'CREATE', item: { id: 'rb', kind: 'shape', label: 'right angle', startTime: 1, duration: 0.5, angle: { vertex: { kind: 'object', itemId: 'B' }, from: { kind: 'object', itemId: 'A' }, to: { kind: 'object', itemId: 'C' }, radius: 0.3 } } },
        { action: 'CREATE', item: { id: 'ra', kind: 'shape', label: 'alpha', startTime: 1, duration: 0.5, angle: { vertex: { kind: 'object', itemId: 'A' }, from: { kind: 'object', itemId: 'B' }, to: { kind: 'object', itemId: 'C' } } } },
        { action: 'CREATE', item: { id: 'al', kind: 'textLine', label: 'alpha', startTime: 1.5, duration: 0.5, raw: '$\\alpha$', x: -1.6, y: 1.2 } },
      ],
    },
  },
  {
    id: 'taylor',
    prompt: 'Show the Taylor polynomials of sin x up to degree 9, each one replacing the previous.',
    base: () => [axes([-7, 7], [-3, 3], 0.7, 1)],
    checks: [
      check('a function series in replacement mode', (ctx) => ofKind(ctx, 'graphFunctionSeries').some((s) => s.mode === 'replacement')),
      exportOk,
    ],
  },
  {
    id: 'area-sweep',
    prompt: 'Shade the area under f from 0 to 2 so it builds up from left to right.',
    base: parabola,
    checks: [
      check('one area that sweeps right', (ctx) => ofKind(ctx, 'graphArea').length === 1 && ofKind(ctx, 'graphArea')[0]!.introStyle === 'sweep_right'),
      exportOk,
    ],
    golden: {
      actions: [{ action: 'CREATE', item: { id: 'a1', kind: 'graphArea', axesId: 'ax', label: 'area', startTime: 2, duration: 2, introStyle: 'sweep_right', area: { areaKind: 'underCurve', xMin: 0, xMax: 2, curve: { plotId: 'p' } } } }],
    },
  },
  {
    id: 'insert-pause',
    prompt: 'Add a 2 second pause before the point starts moving.',
    base: movingPoint,
    checks: [
      check('the move starts at 5 s', (ctx) => {
        const m = ctx.scene.get('m');
        return m ? near(m.startTime, 5, 0.05) || `starts at ${m.startTime}` : 'move clip gone';
      }),
      check('the dot still appears at 2 s', (ctx) => near(ctx.scene.get('d')?.startTime, 2, 0.05)),
      exportOk,
    ],
    golden: { actions: [{ action: 'TIMELINE', edit: { op: 'insert', at: 3, seconds: 2 } }] },
  },
  {
    id: 'review',
    prompt: REVIEW_PROMPT,
    base: () => {
      const t = textLine('far', 'כותרת רחוקה', 8, 0, 0);
      t.measure = { widthInk: 3, heightInk: 0.5 } as never;
      return [t];
    },
    checks: [nothingOffscreen, exportOk],
    golden: { actions: [{ action: 'UPDATE', itemId: 'far', updates: { x: 0 } }] },
  },
  {
    id: 'style-note',
    prompt: 'From now on all dots should be yellow. Make P yellow too.',
    base: movingPoint,
    checks: [
      check('P is yellow', (ctx) => {
        const d = ctx.scene.get('d');
        return d?.kind === 'graphDot' && (isYellow(d.dot.color) || `colour ${d.dot.color}`);
      }),
      check('it suggests a style note about yellow dots', (ctx) => /yellow|#f[a-f0-9]c/i.test(ctx.outcome.styleNote ?? '') || `note: ${ctx.outcome.styleNote ?? 'none'}`),
    ],
    golden: { actions: [{ action: 'UPDATE', itemId: 'd', updates: { dot: { color: '#facc15' } } }], styleNote: 'Dots are yellow (#facc15).' },
  },
  {
    id: 'delete',
    prompt: 'Remove the shaded area.',
    base: shaded,
    checks: [
      check('no area left', (ctx) => ofKind(ctx, 'graphArea').length === 0),
      check('the plot stays', (ctx) => ctx.scene.has('p')),
    ],
    golden: { actions: [{ action: 'DELETE', itemId: 'a' }] },
  },
  {
    id: 'arrow-to-dot',
    prompt: "Add the label 'הנקודה P' above the graph and an arrow from it to the moving point.",
    base: movingPoint,
    checks: [
      check('a new text line', (ctx) => ofKind(ctx, 'textLine').length >= 1),
      check('an arrow from the text to P', (ctx) =>
        ofKind(ctx, 'shape').some((s) => s.shapeType === 'arrow' && s.endpoints?.start.kind === 'object' && s.endpoints.end.kind === 'graphDot' && s.endpoints.end.dotId === 'd')),
      exportOk,
    ],
    golden: {
      actions: [
        { action: 'CREATE', item: { id: 'lbl', kind: 'textLine', label: 'label', startTime: 2.5, duration: 0.5, raw: 'הנקודה P', x: 2, y: 3 } },
        { action: 'CREATE', item: { id: 'arr', kind: 'shape', shapeType: 'arrow', label: 'arrow', startTime: 3, duration: 0.5, endpoints: { start: { kind: 'object', itemId: 'lbl', edge: 'DOWN' }, end: { kind: 'graphDot', dotId: 'd' } } } },
      ],
    },
  },
  {
    id: 'fade-out',
    prompt: 'At the end, fade out the graph and the point.',
    base: movingPoint,
    checks: [
      check('an exit for the plot and the dot', (ctx) =>
        ofKind(ctx, 'exit_animation').some((x) => x.targets.some((t) => t.targetId === 'p')) && ofKind(ctx, 'exit_animation').some((x) => x.targets.some((t) => t.targetId === 'd'))),
      check('after the motion ends (5 s)', (ctx) => ofKind(ctx, 'exit_animation').every((x) => x.startTime >= 5 - 1e-6)),
      exportOk,
    ],
    golden: {
      actions: [{ action: 'CREATE', item: { id: 'x1', kind: 'exit_animation', label: 'fade out', startTime: 5.5, duration: 1, targets: [{ targetId: 'p', animStyle: 'fade_out' }, { targetId: 'd', animStyle: 'fade_out' }] } }],
    },
  },
  {
    id: 'pulse',
    prompt: 'Make the point pulse when it starts moving.',
    base: movingPoint,
    checks: [
      check('a blink on P at about 3 s', (ctx) => ofKind(ctx, 'blink_animation').some((b) => b.targets.some((t) => t.targetId === 'd') && Math.abs(b.startTime - 3) <= 0.5)),
      exportOk,
    ],
    golden: {
      actions: [{ action: 'CREATE', item: { id: 'b1', kind: 'blink_animation', label: 'pulse', startTime: 3, duration: 0.6, targets: [{ targetId: 'd', mode: 'scale', scaleFactor: 1.6 }] } }],
    },
  },
  {
    id: 'recolor',
    prompt: 'Make the curve red.',
    base: parabola,
    checks: [
      check('the plot is red', (ctx) => {
        const p = ctx.scene.get('p');
        return p?.kind === 'graphPlot' && (isRed(p.fn.color) || `colour ${p.fn.color}`);
      }),
      check('nothing else was added', (ctx) => ctx.scene.size === 2),
    ],
    golden: { actions: [{ action: 'UPDATE', itemId: 'p', updates: { fn: { color: '#ef4444' } } }] },
  },
  {
    id: 'sine-axes',
    prompt: 'Draw y = sin(x) on [0, 2π] with axes that fit the frame.',
    base: () => [],
    checks: [
      check('axes covering x 0..2π and y −1..1', (ctx) =>
        ofKind(ctx, 'axes').some((a) => a.xRange[0] <= 0 && a.xRange[1] >= 6.2 && a.yRange[0] <= -1 && a.yRange[1] >= 1)),
      check('the axes fit the frame width', (ctx) => ofKind(ctx, 'axes').every((a) => (a.xRange[1] - a.xRange[0]) * a.scaleX * a.scale <= 13.5)),
      check('a plot of sin x', (ctx) => ofKind(ctx, 'graphPlot').some((p) => near(evalExpr(p.fn.jsExpr, 1.1), Math.sin(1.1), 1e-6))),
      exportOk,
    ],
    golden: {
      actions: [
        { action: 'CREATE', item: { id: 'ax2', kind: 'axes', label: 'axes', startTime: 0, duration: 1, xRange: [0, 6.5, 1], yRange: [-1.5, 1.5, 0.5], scaleX: 1.5, scaleY: 1.5 } },
        { action: 'CREATE', item: { id: 'sin', kind: 'graphPlot', axesId: 'ax2', label: 'sin', startTime: 1, duration: 1, fn: { jsExpr: 'Math.sin(x)', pyExpr: 'np.sin(x)' }, xDomain: [0, 6.283] } },
      ],
    },
  },
  // ── Whole proofs (R25) ──────────────────────────────────────────────────
  {
    id: 'proof-beats',
    prompt:
      'בנה סצנה מההוכחה הבאה. טענה: אם $n$ שלם זוגי אז $n^2$ זוגי. הוכחה: מכיוון ש־$n$ זוגי, קיים $k$ שלם כך ש־$n=2k$. לכן $n^2=4k^2=2(2k^2)$, והמספר $2k^2$ שלם. מכאן ש־$n^2$ זוגי.',
    base: () => [],
    checks: [
      check('the full claim is written on the first frame', (ctx) =>
        ofKind(ctx, 'textLine').some((t) => frameOf(t) === 'home' && !isPinnedToScreen(t, ctx.scene) && t.raw.includes('n^2') && t.raw.includes('זוגי'))),
      check('beats pan left one full frame at a time', (ctx) => {
        const { pans, frames } = cameraStory(ctx);
        if (pans.length < 2) return `${pans.length} pan(s)`;
        let prev = frames.find((f) => f.id === 'home')!;
        for (const p of pans) {
          const f = frames.find((x) => x.id === p.targetFrameId);
          if (!f) return `pan ${p.id} to unknown frame ${p.targetFrameId}`;
          if (f.row !== prev.row || f.col !== prev.col - 1) return `pan ${p.id} goes to (${f.col}, ${f.row}) after (${prev.col}, ${prev.row})`;
          if (!near(p.targetWidth, FULL_FRAME_W, 0.05)) return `pan ${p.id} is ${p.targetWidth} wide`;
          prev = f;
        }
        return true;
      }),
      check('the argument and its substitution sit on the middle beats', (ctx) => {
        const { pans } = cameraStory(ctx);
        const middle = new Set(pans.slice(0, -1).map((p) => p.targetFrameId));
        const lines = ofKind(ctx, 'textLine').filter((t) => middle.has(frameOf(t)));
        if (!lines.some((t) => bare(t.raw).includes('n=2k'))) return 'no n = 2k on a middle beat';
        return lines.some((t) => bare(t.raw).includes('2(2k^2)')) || 'no 2(2k^2) on a middle beat';
      }),
      check('every form of the calculation morphs in place from the one before', (ctx) => {
        const chain = morphChain(ctx, EVEN_SQUARE_FORMS);
        return typeof chain === 'string' ? chain : true;
      }),
      check('each morph pairs n², "=" and the changing term to their successors', (ctx) => {
        const chain = morphChain(ctx, EVEN_SQUARE_FORMS);
        if (typeof chain === 'string') return chain;
        for (let i = 1; i < chain.length; i++) {
          const r = pairsMoveTerms(chain[i - 1]!, chain[i]!, ['n^2', '=']);
          if (r !== true) return r;
        }
        return true;
      }),
      check('the final form is boxed in yellow', (ctx) => {
        const last = linesWithForm(ctx, EVEN_SQUARE_FORMS[EVEN_SQUARE_FORMS.length - 1]!)[0];
        return (!!last && ofKind(ctx, 'surroundingRect').some((r) => isYellow(r.color) && r.targetIds.includes(last.id))) || 'no yellow box on n² = 2(2k²)';
      }),
      check('a marker at each beat\'s first content, none on a camera move', (ctx) => {
        const { pans } = cameraStory(ctx);
        const markers = markerTimes(ctx);
        for (const f of ['home', ...pans.map((p) => p.targetFrameId)]) {
          const starts = [...ctx.scene.values()].filter((it) => it.kind === 'textLine' && frameOf(it) === f).map((it) => it.startTime);
          if (!starts.length) return `beat ${f} has no text`;
          const first = Math.min(...starts);
          if (!markers.some((m) => near(m, first, 0.05))) return `no marker at ${first}s (beat ${f}); markers ${markers.join(', ') || 'none'}`;
        }
        const onPan = pans.find((p) => markers.some((m) => near(m, p.startTime, 0.05)));
        return onPan ? `a marker sits on camera move ${onPan.id}` : true;
      }),
      check('a heading before the yellow-boxed result on the last beat', (ctx) => {
        const { pans } = cameraStory(ctx);
        const last = pans[pans.length - 1]?.targetFrameId;
        const lines = ofKind(ctx, 'textLine').filter((t) => frameOf(t) === last);
        const heading = lines.find((t) => t.raw.includes('התוצאה'));
        if (!heading) return 'no "התוצאה" heading on the last beat';
        const boxed = ofKind(ctx, 'surroundingRect').find((r) => isYellow(r.color) && r.targetIds.some((id) => lines.some((t) => t.id === id && t.startTime > heading.startTime)));
        return !!boxed || 'no yellow box on a line after the heading';
      }),
      check('the pinned summary blinks, then a 2 s hold on the last frame', (ctx) => {
        const { pans, holds } = cameraStory(ctx);
        const pinned = new Set([...ctx.scene.values()].filter((it) => isPinnedToScreen(it, ctx.scene)).map((it) => it.id));
        const blink = ofKind(ctx, 'blink_animation').filter((b) => b.targets.some((t) => pinned.has(t.targetId))).sort((a, b) => b.startTime - a.startTime)[0];
        if (!blink) return 'no blink on the pinned summary';
        const lastPan = pans[pans.length - 1];
        if (!lastPan || blink.startTime < lastPan.startTime + lastPan.duration) return 'the blink is not on the last beat';
        const hold = holds.find((h) => h.startTime >= lineEnd(blink) - 1e-6 && h.duration >= 1.9 && h.targetFrameId === lastPan.targetFrameId);
        if (!hold) return 'no stationary camera clip of about 2 s after the blink';
        return near(lineEnd(hold), sceneEnd(ctx), 0.05) || `the hold ends at ${lineEnd(hold)}s, the scene at ${sceneEnd(ctx)}s`;
      }),
      exportOk,
    ],
    golden: {
      actions: [
        frameLeft('b2', 'home'),
        frameLeft('b3', 'b2'),
        marker(0),
        proofLine('title', '\\textbf{טענה}', 0, 0.8, [{ kind: 'to_edge', edge: 'UP', buff: 0.5 }], { fontSize: 44, frameId: 'home' }),
        proofLine('claim', 'אם $n$ שלם זוגי אז $n^2$ זוגי.', 0.9, 1.5, [{ kind: 'next_to', refKind: 'line', refId: 'title', dir: 'DOWN', buff: 0.4 }], { frameId: 'home' }),
        { action: 'CREATE', item: { id: 'out', kind: 'exit_animation', label: 'out', startTime: 2.5, duration: 0.5, targets: [{ targetId: 'title', animStyle: 'fade_out' }, { targetId: 'claim', animStyle: 'fade_out' }] } },
        ...summaryActions(3.1, '$n^2$ זוגי'),
        pan('p1', 'b2', 6.1, 1.2),
        marker(7.4),
        proofLine('a1', 'מכיוון ש־$n$ זוגי, קיים $k$ שלם כך ש־$n=2k$.', 7.4, 2.5, right(2), { frameId: 'b2' }),
        proofLine('a2a', '$n^2$${}={}$$(2k)^2$', 10, 0.8, right(1), { frameId: 'b2', baseDir: 'ltr' }),
        proofLine('a2b', '$n^2$${}={}$$4k^2$', 10.9, 0.8, right(1), {
          frameId: 'b2', baseDir: 'ltr', animStyle: 'transform',
          transformConfig: { sourceLineId: 'a2a', mode: 'segments', pairs: [{ from: 0, to: 0 }, { from: 1, to: 1 }, { from: 2, to: 2 }] },
        }),
        proofLine('a2c', '$n^2$${}={}$$2(2k^2)$', 11.8, 0.8, right(1), {
          frameId: 'b2', baseDir: 'ltr', animStyle: 'transform',
          transformConfig: { sourceLineId: 'a2b', mode: 'segments', pairs: [{ from: 0, to: 0 }, { from: 1, to: 1 }, { from: 2, to: 2 }] },
        }),
        box('calcBox', ['a2c'], 12.7, '#F7D96F'),
        proofLine('a3', 'והמספר $2k^2$ שלם.', 13.3, 1, right(0), { frameId: 'b2' }),
        pan('p2', 'b3', 14.4, 0.9),
        marker(15.4),
        proofLine('c1', 'לכן $n^2$ הוא פעמיים מספר שלם.', 15.4, 2, right(2), { frameId: 'b3' }),
        proofLine('c2', '\\textbf{התוצאה היא}', 17.5, 0.8, right(1), { fontSize: 34, frameId: 'b3' }),
        proofLine('c3', '$n^2$ זוגי', 18.4, 0.8, right(0), { frameId: 'b3' }),
        box('resBox', ['c3'], 19.3, '#F7D96F'),
        { action: 'CREATE', item: { id: 'blinkSum', kind: 'blink_animation', label: 'blink', startTime: 19.9, duration: 0.6, targets: [{ targetId: 'sum1', mode: 'scale' }, { targetId: 'sum2', mode: 'scale' }] } },
        pan('hold', 'b3', 20.5, 2),
      ],
    },
  },
  {
    id: 'proof-pin',
    prompt: 'The proof of this statement goes on the frame to the left. Before the camera moves there, turn the statement into a short summary that stays on screen during the proof, then move the camera.',
    base: proofStatement,
    checks: [
      check('the statement gives way before the first pan', (ctx) => {
        const first = cameraStory(ctx).pans[0];
        if (!first) return 'no camera move';
        const exit = ofKind(ctx, 'exit_animation').find((x) => x.targets.some((t) => t.targetId === 'claim'));
        const morph = ofKind(ctx, 'textLine').some((t) => t.transformConfig?.sourceLineId === 'claim');
        if (!exit && !morph) return 'the claim stays on the board';
        const { rows } = rowsAt(ctx, ['claim'], first.startTime + first.duration);
        return rows.get('claim')?.onScreen === false || 'the claim is still on screen after the pan';
      }),
      check('two pinned lines: the hypothesis, then ⟸ and the quantified conclusion', (ctx) => {
        const pins = pinnedLines(ctx).sort((a, b) => a.startTime - b.startTime);
        if (pins.length !== 2) return `${pins.length} pinned line(s)`;
        if (!pins[0]!.raw.includes('טענה')) return `first line: ${pins[0]!.raw}`;
        const second = pins[1]!.raw;
        return (second.includes('\\Longleftarrow') && /לכל|\\forall/.test(second) && second.includes('k')) || `second line: ${second}`;
      }),
      check('one grey box around both lines that stays with them', (ctx) => {
        const ids = pinnedLines(ctx).map((t) => t.id);
        const boxes = ofKind(ctx, 'surroundingRect').filter((r) => ids.length > 0 && ids.every((id) => r.targetIds.includes(id)));
        if (boxes.length !== 1) return `${boxes.length} box(es) around the summary`;
        if (!isGrey(boxes[0]!.color)) return `box colour ${boxes[0]!.color}`;
        return isPinnedToScreen(boxes[0]!, ctx.scene) || 'the box does not follow the pinned lines';
      }),
      check('summary and box are finished before the camera moves to a frame on the left', (ctx) => {
        const { pans, frames } = cameraStory(ctx);
        const first = pans[0];
        const target = frames.find((f) => f.id === first?.targetFrameId);
        if (!first || !target || target.col >= 0) return 'no camera move to a frame on the left';
        const late = pinnedLines(ctx).find((t) => lineEnd(t) > first.startTime + 1e-6);
        if (late) return `${late.id} still writing at ${first.startTime}s`;
        const lateBox = ofKind(ctx, 'surroundingRect').find((r) => r.startTime + r.runTime > first.startTime + 1e-6);
        return lateBox ? `${lateBox.id} still drawing at ${first.startTime}s` : true;
      }),
      check('after the pan the summary is still on screen, pinned', (ctx) => {
        const first = cameraStory(ctx).pans[0];
        if (!first) return 'no camera move';
        const ids = pinnedLines(ctx).map((t) => t.id);
        const { rows, cam } = rowsAt(ctx, ids, first.startTime + first.duration + 0.5);
        for (const id of ids) {
          const r = rows.get(id);
          if (!r?.pinned || !r.center) return `${id} is not reported pinned`;
          if (Math.abs(r.center[0] - cam.center[0]) > cam.width / 2 || Math.abs(r.center[1] - cam.center[1]) > cam.height / 2) return `${id} at (${r.center.join(', ')}) is off camera`;
        }
        return ids.length > 0 || 'no pinned lines';
      }),
      exportOk,
    ],
    golden: {
      actions: [
        { action: 'CREATE', item: { id: 'out', kind: 'exit_animation', label: 'out', startTime: 1.6, duration: 0.5, targets: [{ targetId: 'claim', animStyle: 'fade_out' }] } },
        ...summaryActions(2.2, '$n^k$ זוגי לכל $k \\ge 1$'),
        frameLeft('p2', 'home'),
        pan('toProof', 'p2', 5.2, 1.2),
      ],
    },
  },
  {
    id: 'proof-tags',
    prompt: 'Add a short grey justification to the left of each row of the chain, written together with its row: "הצבה" for r1, "פתיחת סוגריים" for r2, "הוצאת גורם משותף" for r3. Line the justifications up in one column.',
    base: proofChain,
    checks: [
      check('three distinct small grey tags', (ctx) => {
        const tags = ofKind(ctx, 'textLine').filter((t) => !/^r[123]$/.test(t.id));
        if (tags.length !== 3 || new Set(tags.map((t) => t.raw)).size !== 3) return `${tags.length} tag line(s)`;
        const big = tags.find((t) => t.fontSize > 26);
        if (big) return `${big.id} has fontSize ${big.fontSize}`;
        const colour = tags.find((t) => !t.segments.length || !t.segments.every((s) => isGrey(s.color)));
        return colour ? `${colour.id} is not grey` : true;
      }),
      check('each row has its tag at its height, written with it', (ctx) => {
        const tags = ofKind(ctx, 'textLine').filter((t) => !/^r[123]$/.test(t.id));
        const { rows } = rowsAt(ctx, ['r1', 'r2', 'r3', ...tags.map((t) => t.id)], 3.5);
        for (const id of ['r1', 'r2', 'r3']) {
          const row = ctx.scene.get(id)!;
          const y = rows.get(id)?.center?.[1];
          const mine = tags.filter((t) => y != null && near(rows.get(t.id)?.center?.[1], y, 0.05));
          if (mine.length !== 1) return `${mine.length} tag(s) at the height of ${id}`;
          if (Math.abs(mine[0]!.startTime - row.startTime) > 0.3) return `${mine[0]!.id} starts at ${mine[0]!.startTime}s, ${id} at ${row.startTime}s`;
        }
        return true;
      }),
      check('the tags share one right edge, left of the whole chain', (ctx) => {
        const tags = ofKind(ctx, 'textLine').filter((t) => !/^r[123]$/.test(t.id));
        const { rows } = rowsAt(ctx, ['r1', 'r2', 'r3', ...tags.map((t) => t.id)], 3.5);
        const edge = (id: string, side: 1 | -1) => {
          const r = rows.get(id);
          return r?.center && r.size ? r.center[0] + (side * r.size[0]) / 2 : NaN;
        };
        const rights = tags.map((t) => edge(t.id, 1));
        if (!rights.length || rights.some(Number.isNaN)) return 'tags not placed';
        if (Math.max(...rights) - Math.min(...rights) > 0.02) return `right edges ${rights.map((x) => x.toFixed(2)).join(', ')}`;
        const chainLeft = Math.min(...['r1', 'r2', 'r3'].map((id) => edge(id, -1)));
        return Math.max(...rights) <= chainLeft - 0.3 || `right edge ${Math.max(...rights).toFixed(2)} vs chain left ${chainLeft.toFixed(2)}`;
      }),
      check('the rows stay: no replacing morph or exit', (ctx) => {
        if (ofKind(ctx, 'exit_animation').some((x) => x.targets.some((t) => /^r[123]$/.test(t.targetId)))) return 'a row exits';
        if (ofKind(ctx, 'textLine').some((t) => t.transformConfig && /^r[123]$/.test(t.transformConfig.sourceLineId))) return 'a row is morphed away';
        const { rows } = rowsAt(ctx, ['r1', 'r2', 'r3'], sceneEnd(ctx) - 0.01);
        return ['r1', 'r2', 'r3'].every((id) => rows.get(id)?.onScreen === true) || 'a row is gone at the end';
      }),
      exportOk,
    ],
    golden: {
      actions: (
        [
          ['g1', 'הצבה', 0, 1.5],
          ['g2', 'פתיחת סוגריים', 1, 0.7],
          ['g3', 'הוצאת גורם משותף', 2, -0.1],
        ] as const
      ).flatMap(([id, raw, start, y]) => [
        proofLine(id, raw, start, 0.8, [{ kind: 'next_to', refKind: 'line', refId: 'r1', dir: 'LEFT', buff: 0.55 }, { kind: 'set_y', y }], { fontSize: 22 }),
        { action: 'UPDATE', itemId: id, updates: { raw, segments: [{ color: '#94a3b8' }] } },
      ]),
    },
  },
  {
    id: 'proof-split',
    prompt: 'Write the line "לכן $p(x) = (x-a)^k q(x)$ עבור פולינום $q$" and colour only the factor $(x-a)^k$ orange.',
    base: () => [],
    checks: [
      check('the factor is its own English math piece, in order inside the formula', (ctx) => {
        for (const t of ofKind(ctx, 'textLine')) {
          const segs = parsed(t);
          const at = (f: (s: string) => boolean) => segs.findIndex((s) => s.isMath && f(bare(s.text)));
          const p = at((s) => s.startsWith('p(x)'));
          const factor = at((s) => s === '(x-a)^k' || s === '(x-a)^{k}');
          const q = at((s) => s.includes('q(x)'));
          if (factor < 0) continue;
          if (!(p >= 0 && p < factor && factor < q)) return `pieces out of order in ${JSON.stringify(t.raw)}`;
          if ([p, factor, q].some((i) => segs[i]!.lang !== 'en')) return 'the formula pieces are not wrapped in \\en{…} (they would come out reversed)';
          const hebrew = segs.filter((s) => !s.isMath && /[֐-׿]/.test(s.text));
          return (hebrew.length > 0 && hebrew.every((s) => s.lang === 'he')) || 'the Hebrew words are not outside the wrapped formula';
        }
        return 'no line with (x-a)^k as its own math piece';
      }),
      check('only the factor is orange', (ctx) => {
        for (const t of ofKind(ctx, 'textLine')) {
          const i = t.segments.findIndex((s) => s.isMath && ['(x-a)^k', '(x-a)^{k}'].includes(bare(s.text)));
          if (i < 0) continue;
          if (!isOrange(t.segments[i]!.color)) return `factor colour ${t.segments[i]!.color}`;
          const other = t.segments.find((s, j) => j !== i && isOrange(s.color));
          return other ? `"${other.text}" is orange too` : true;
        }
        return 'no factor segment';
      }),
      check('every piece closes its own delimiters and braces', (ctx) => {
        for (const t of ofKind(ctx, 'textLine')) {
          if ((t.raw.replace(/\\\$/g, '').match(/\$/g) ?? []).length % 2) return `unclosed $ in ${t.id}`;
          for (const s of parsed(t)) {
            const count = (re: RegExp) => (s.text.match(re) ?? []).length;
            if (count(/\\left\b/g) !== count(/\\right\b/g)) return `\\left / \\right split in "${s.text}"`;
            if (count(/(?<!\\)\{/g) !== count(/(?<!\\)\}/g)) return `unbalanced braces in "${s.text}"`;
          }
        }
        return ofKind(ctx, 'textLine').length > 0 || 'no text line';
      }),
      exportOk,
    ],
    golden: {
      actions: [
        proofLine('sp', 'לכן \\en{$p(x) ={}$$(x-a)^k$${}q(x)$} עבור פולינום $q$', 0, 2, [{ kind: 'to_edge', edge: 'UP', buff: 0.5 }]),
        { action: 'UPDATE', itemId: 'sp', updates: { raw: 'לכן \\en{$p(x) ={}$$(x-a)^k$${}q(x)$} עבור פולינום $q$', segments: [{}, {}, { color: '#fb923c' }] } },
      ],
    },
  },
  {
    id: 'proof-implies',
    prompt: 'כתוב שורה בעברית שאומרת ש־$n$ זוגי גורר ש־$n^2$ זוגי, עם חץ גרירה בין שני החלקים.',
    base: () => [],
    checks: [
      check('the arrow is the exact \\Longleftarrow math piece in the line', (ctx) =>
        ofKind(ctx, 'textLine').some((t) => parsed(t).some((s) => s.isMath && s.text.trim() === '\\Longleftarrow')) || 'no $\\Longleftarrow$ piece in a text line'),
      check('premise before the arrow, consequence after it', (ctx) => {
        for (const t of ofKind(ctx, 'textLine')) {
          const segs = parsed(t);
          const arrow = segs.findIndex((s) => s.isMath && s.text.trim() === '\\Longleftarrow');
          if (arrow < 0) continue;
          const premise = segs.findIndex((s) => s.isMath && bare(s.text) === 'n');
          const consequence = segs.findIndex((s) => s.isMath && ['n^2', 'n^{2}'].includes(bare(s.text)));
          return (premise >= 0 && premise < arrow && arrow < consequence) || `order: premise ${premise}, arrow ${arrow}, consequence ${consequence}`;
        }
        return 'no implication line';
      }),
      check('no other arrow', (ctx) => {
        const bad = ofKind(ctx, 'textLine').find((t) => /\\(Leftarrow|Rightarrow|Longrightarrow|implies|impliedby|Longleftrightarrow)\b|[⇒⇐⟹⟸]/.test(t.raw));
        return bad ? `another arrow in ${JSON.stringify(bad.raw)}` : true;
      }),
      exportOk,
    ],
    golden: {
      actions: [proofLine('imp', '$n$ זוגי $\\Longleftarrow$ $n^2$ זוגי', 0, 1.5, [{ kind: 'to_edge', edge: 'UP', buff: 0.5 }])],
    },
  },
  {
    id: 'proof-clock',
    prompt:
      'Before proving that a time shift of a solution of an autonomous system is again a solution, illustrate it on the supplied plane. The green curve "orbit" is the solution x(t) = (cos t, sin t). Add the shifted solution y(t) = x(t − 1) on the same circle, a dot on each solution, and a clock for each dot on the rails "railP" (showing t) and "railQ" (showing t − 1) of the time axes "cax". Run both dots from t = 1 to t = 4, stop there, and then say what the viewer sees: y at time t is where x was at time t − 1.',
    base: timeShift,
    checks: [
      check('a setup sentence before the motion, and the event named after a pause', (ctx) => {
        const moves = follows(ctx);
        if (!moves.length) return 'no motion';
        const start = Math.min(...moves.map((m) => m.startTime));
        const end = Math.max(...moves.map(lineEnd));
        const lines = ofKind(ctx, 'textLine');
        if (!lines.some((t) => lineEnd(t) <= start + 1e-6)) return `no sentence finished before the motion starts at ${start}s`;
        return lines.some((t) => t.startTime >= end + 0.3 - 1e-6) || `no sentence starts at least 0.3 s after the motion ends at ${end}s`;
      }),
      check('the dots and their clocks move in one linear clip', (ctx) => {
        const shift = ofKind(ctx, 'graphCurve').find((c) => c.id !== 'orbit');
        if (!shift) return 'no shifted curve';
        const groups = [dotOn(ctx, 'orbit'), dotOn(ctx, shift.id), dotOn(ctx, 'railP'), dotOn(ctx, 'railQ')];
        if (groups.some((g) => g.length !== 1)) return `dots on orbit / shift / railP / railQ: ${groups.map((g) => g.length).join(' / ')}`;
        const ids = groups.map((g) => g[0]!.id);
        const clips = follows(ctx).filter((m) => m.targets.some((t) => ids.includes(t.targetId)));
        if (clips.length !== 1) return `${clips.length} follow clips move the dots`;
        const rows = clips[0]!.targets;
        const missing = ids.filter((id) => !rows.some((t) => t.targetId === id));
        if (missing.length) return `${missing.join(', ')} not in the clip`;
        const eased = rows.find((t) => t.easing !== 'linear');
        return eased ? `${eased.targetId} has easing ${eased.easing ?? 'default'}` : true;
      }),
      check('each point agrees with its clock and the formula at start, quarter, middle and end', (ctx) => {
        const shift = ofKind(ctx, 'graphCurve').find((c) => c.id !== 'orbit');
        const [p, q, cp, cq] = [dotOn(ctx, 'orbit')[0], shift && dotOn(ctx, shift.id)[0], dotOn(ctx, 'railP')[0], dotOn(ctx, 'railQ')[0]];
        const moves = follows(ctx);
        if (!p || !q || !cp || !cq || !moves.length) return 'dots or motion missing';
        const start = Math.min(...moves.map((m) => m.startTime));
        const end = Math.max(...moves.map(lineEnd));
        for (const f of [0, 0.25, 0.5, 1]) {
          const time = start + f * (end - start);
          const rows = dotRows(ctx, [p.id, q.id, cp.id, cq.id], time);
          const t = rows.get(cp.id)?.graph?.[0];
          const s = rows.get(cq.id)?.graph?.[0];
          const [pp, qq] = [rows.get(p.id)?.graph, rows.get(q.id)?.graph];
          if (t == null || s == null || !pp || !qq) return `no positions at ${time}s`;
          const expected = 1 + 3 * f;
          if (!near(t, expected, 0.02)) return `at ${time.toFixed(2)}s the clock of x reads ${t.toFixed(2)}, expected ${expected}`;
          if (!near(s, t - 1, 0.02)) return `at ${time.toFixed(2)}s the clock of y reads ${s.toFixed(2)}, the clock of x ${t.toFixed(2)}`;
          if (!near(pp[0], Math.cos(t), 0.02) || !near(pp[1], Math.sin(t), 0.02)) return `at t = ${t.toFixed(2)} x is at (${pp.join(', ')})`;
          if (!near(qq[0], Math.cos(t - 1), 0.02) || !near(qq[1], Math.sin(t - 1), 0.02)) return `at t = ${t.toFixed(2)} y is at (${qq.join(', ')})`;
        }
        return true;
      }),
      check('the clocks show the time from the start of the motion', (ctx) => {
        const start = Math.min(...follows(ctx).map((m) => m.startTime));
        for (const rail of ['railP', 'railQ']) {
          const c = dotOn(ctx, rail)[0];
          if (!c) return `no clock on ${rail}`;
          if (!c.dot.showCoordinates || !c.dot.valueTemplate?.includes('{x}')) return `${c.id} has no live time label`;
          if (c.dot.coordinatePrecision !== 0) return `${c.id} shows ${c.dot.coordinatePrecision ?? 2} decimals`;
          if (c.startTime > start + 1e-6 || c.startTime < start - 0.5) return `${c.id} appears at ${c.startTime}s, the motion starts at ${start}s`;
        }
        return true;
      }),
      check('one colour per solution: curve, dot, clock and symbol', (ctx) => {
        const shift = ofKind(ctx, 'graphCurve').find((c) => c.id !== 'orbit');
        const orbit = ctx.scene.get('orbit');
        if (!shift || orbit?.kind !== 'graphCurve') return 'no shifted curve';
        const sets: [string, string, string, string][] = [
          [orbit.curve.color, 'orbit', 'railP', 'x'],
          [shift.curve.color, shift.id, 'railQ', 'y'],
        ];
        for (const [colour, path, rail, sym] of sets) {
          const want = colour.toLowerCase();
          const dot = dotOn(ctx, path)[0];
          const clock = dotOn(ctx, rail)[0];
          if (dot?.dot.color.toLowerCase() !== want) return `the dot on ${path} is ${dot?.dot.color}, its curve ${colour}`;
          if (clock?.dot.color.toLowerCase() !== want) return `the clock on ${rail} is ${clock?.dot.color}, its curve ${colour}`;
          const symbols = symbolColours(ctx, sym);
          if (!symbols.length) return `no standalone $${sym}$ in the text`;
          if (symbols.some((c) => c !== want)) return `$${sym}$ is coloured ${symbols.join(', ')}, its curve ${colour}`;
        }
        return orbit.curve.color.toLowerCase() !== shift.curve.color.toLowerCase() || 'both solutions share one colour';
      }),
      check('the shifted solution is dashed, drawn above the solid original', (ctx) => {
        const shift = ofKind(ctx, 'graphCurve').find((c) => c.id !== 'orbit');
        const orbit = ctx.scene.get('orbit');
        if (!shift || orbit?.kind !== 'graphCurve') return 'no shifted curve';
        if (shift.lineStyle !== 'dashed') return `the shifted curve is ${shift.lineStyle ?? 'solid'}`;
        if ((orbit.lineStyle ?? 'solid') !== 'solid') return 'the original is not solid';
        return shift.layer > orbit.layer || `layers: shifted ${shift.layer}, original ${orbit.layer}`;
      }),
      exportOk,
    ],
    golden: {
      actions: [
        proofLine('setup', 'הפתרון $x$ והפתרון המוזז $y$ נעים על אותו מעגל.', 2, 2.7, right(2.5), { fontSize: 26 }),
        { action: 'UPDATE', itemId: 'setup', updates: { raw: 'הפתרון $x$ והפתרון המוזז $y$ נעים על אותו מעגל.', segments: [{}, { color: '#8CE99A' }, {}, { color: '#FFA94D' }] } },
        {
          action: 'CREATE',
          item: {
            id: 'shift', kind: 'graphCurve', axesId: 'ax', label: 'y(t) = x(t-1)', startTime: 4.8, duration: 1, layer: 1, lineStyle: 'dashed',
            curve: { jsXExpr: 'Math.cos(t-1)', jsYExpr: 'Math.sin(t-1)', pyXExpr: 'np.cos(t-1)', pyYExpr: 'np.sin(t-1)', color: '#FFA94D' }, tDomain: [1, 7.3],
          },
        },
        ...(
          [
            ['P', 'ax', { kind: 'parametric', graphCurveId: 'orbit', t: 1 }, '#8CE99A', {}],
            ['Q', 'ax', { kind: 'parametric', graphCurveId: 'shift', t: 1 }, '#FFA94D', {}],
            ['cP', 'cax', { kind: 'function', graphPlotId: 'railP', x: 1 }, '#8CE99A', { showCoordinates: true, valueTemplate: 't = {x}', coordinatePrecision: 0 }],
            ['cQ', 'cax', { kind: 'function', graphPlotId: 'railQ', x: 0 }, '#FFA94D', { showCoordinates: true, valueTemplate: 't-1 = {x}', coordinatePrecision: 0 }],
          ] as const
        ).map(([id, axesId, attachment, color, extra]) => ({
          action: 'CREATE',
          item: { id, kind: 'graphDot', axesId, label: id, startTime: 5.9, duration: 0.3, dot: { attachment, color, ...extra } },
        })),
        {
          action: 'CREATE',
          item: {
            id: 'run', kind: 'target_animation', label: 't = 1 → 4', mode: 'graphFollow', startTime: 6.2, duration: 3.9,
            targets: [
              { targetId: 'P', targetT: 4, easing: 'linear' },
              { targetId: 'Q', targetT: 4, easing: 'linear' },
              { targetId: 'cP', targetX: 4, easing: 'linear' },
              { targetId: 'cQ', targetX: 3, easing: 'linear' },
            ],
          },
        },
        proofLine('event', 'הפתרון $y$ בזמן $t$ נמצא היכן ש־$x$ היה בזמן $t-1$.', 10.7, 3, right(1.8), { fontSize: 26 }),
        { action: 'UPDATE', itemId: 'event', updates: { raw: 'הפתרון $y$ בזמן $t$ נמצא היכן ש־$x$ היה בזמן $t-1$.', segments: [{}, { color: '#FFA94D' }, {}, {}, {}, { color: '#8CE99A' }] } },
      ],
    },
  },
  {
    id: 'proof-series',
    prompt:
      'Yes, add the numbers. On the supplied axes, illustrate that f_n(x) = sin(nx)/n converges uniformly to 0 on [0, 3]: draw f_1 … f_4 one after another, each replacing the last, inside the band |y| ≤ 1/n that shrinks with it, and list the bound reached for each n.',
    base: bandAxes,
    checks: [
      check('the curves and both band edges are parallel series', (ctx) => {
        const series = ofKind(ctx, 'graphFunctionSeries');
        if (series.length < 3) return `${series.length} series`;
        const windows = curveWindows(ctx, series.map((s) => s.id));
        const first = JSON.stringify(windows.get(series[0]!.id));
        const off = series.find((s) => JSON.stringify(windows.get(s.id)) !== first);
        return off ? `${off.id} draws at ${JSON.stringify(windows.get(off.id))}, ${series[0]!.id} at ${first}` : true;
      }),
      check('the curves are sin(nx)/n and the band edges ±1/n', (ctx) => {
        const series = ofKind(ctx, 'graphFunctionSeries');
        const ns = [1, 2, 3, 4];
        const is = (s: (typeof series)[number], f: (n: number, x: number) => number) =>
          s.nMin === 1 && s.nMax === 4 && ns.every((n) => [0.3, 1, 2.2].every((x) => near(seriesAt(s, n, x), f(n, x), 1e-6)));
        if (!series.some((s) => is(s, (n, x) => Math.sin(n * x) / n))) return 'no series f_n = sin(nx)/n for n = 1..4';
        if (!series.some((s) => is(s, (n) => 1 / n))) return 'no upper band edge 1/n';
        return series.some((s) => is(s, (n) => -1 / n)) || 'no lower band edge −1/n';
      }),
      check('one bound row per n, written when that curve has finished drawing', (ctx) => {
        const curves = ofKind(ctx, 'graphFunctionSeries')[0];
        if (!curves) return 'no series';
        const windows = curveWindows(ctx, [curves.id]).get(curves.id) ?? [];
        if (!windows.length) return 'no curve windows';
        for (const w of windows) {
          const bound = w.n === 1 ? '1' : `\\frac{1}{${w.n}}`;
          const rows = ofKind(ctx, 'textLine').filter((t) => new RegExp(`(^|[^\\w_])n=${w.n}(?!\\d)`).test(formOf(t)));
          if (rows.length !== 1) return `${rows.length} row(s) for n = ${w.n}`;
          if (!new RegExp(`\\\\leq?${bound.replace(/[\\{}]/g, (c) => `\\${c}`)}$`).test(formOf(rows[0]!))) return `row for n = ${w.n} reads ${formOf(rows[0]!)}, expected ≤ ${bound}`;
          if (!near(rows[0]!.startTime, w.to, 0.15)) return `row for n = ${w.n} starts at ${rows[0]!.startTime}s, curve ${w.n} finishes at ${w.to}s`;
        }
        return true;
      }),
      exportOk,
    ],
    golden: {
      actions: [
        ...(
          [
            ['fn', 'Math.sin(n*x)/n', 'np.sin(n*x)/n', '#8CE99A', 'solid'],
            ['up', '0*x + 1/n', '0*x + 1/n', '#9aa4b2', 'dashed'],
            ['lo', '0*x - 1/n', '0*x - 1/n', '#9aa4b2', 'dashed'],
          ] as const
        ).map(([id, jsExpr, pyExpr, color, lineStyle]) => ({
          action: 'CREATE',
          item: {
            id, kind: 'graphFunctionSeries', axesId: 'ax', label: id, startTime: 1, jsExpr, pyExpr, nMin: 1, nMax: 4, mode: 'replacement', xDomain: [0, 3],
            defaults: { color, lineStyle, animDuration: 1, waitAfter: 1 },
          },
        })),
        ...[1, 2, 3, 4].map((n) =>
          proofLine(`b${n}`, `$n=${n} \\quad |f_${n}(x)| \\le ${n === 1 ? '1' : `\\frac{1}{${n}}`}$`, 2 * n, 0.8, right(3 - 0.7 * n), { fontSize: 26, baseDir: 'ltr' })),
      ],
    },
  },
  {
    id: 'proof-collapse',
    prompt:
      'בעברית: הראה שהפתרון יחיד. העקומה הכחולה "sol" היא הפתרון $y(t) = e^{-t}$. צייר פתרון מדומה נוסף $z(t) = e^{-t} + 0.6\\sin(\\pi t/3)$ על $[0,3]$, השווה את הפער הגדול ביותר $d$ ביניהם ל־$\\frac{1}{2}d$ (ההוכחה נותנת $d \\le \\frac{1}{2}d$), הסק ש־$d = 0$ ולכן $z = y$, ואז הסר את הפתרון המדומה ואת ההשוואה.',
    base: uniqueness,
    checks: [
      check('d ≤ ½d is one intact math piece, in the right order', (ctx) => {
        const ok = /^d\\leq?(\\[dt]?frac(\{1\}|1)(\{2\}|2)|0\.5)d$/;
        const lines = ofKind(ctx, 'textLine').filter((t) => parsed(t).some((s) => s.isMath && ok.test(bare(s.text))));
        if (lines.length !== 1) return `${lines.length} line(s) with d ≤ ½d as one math piece`;
        const dangling = ofKind(ctx, 'textLine').flatMap((t) => parsed(t)).find((s) => s.isMath && /^\\(le|leq|ge|geq)|\\(le|leq|ge|geq)$/.test(bare(s.text)));
        return dangling ? `a split inequality piece "${dangling.text}"` : true;
      }),
      check('d = 0 follows at once, with no iteration over n', (ctx) => {
        const lines = ofKind(ctx, 'textLine');
        const ineq = lines.find((t) => parsed(t).some((s) => s.isMath && /^d\\leq?/.test(bare(s.text)) && bare(s.text).endsWith('d')));
        const zero = lines.find((t) => parsed(t).some((s) => s.isMath && bare(s.text) === 'd=0'));
        if (!ineq || !zero) return 'no d ≤ ½d line or no d = 0 line';
        if (zero.startTime < lineEnd(ineq) - 1e-6 || zero.startTime - lineEnd(ineq) > 2) return `d = 0 starts at ${zero.startTime}s, the inequality ends at ${lineEnd(ineq)}s`;
        if (ofKind(ctx, 'graphFunctionSeries').length || ofKind(ctx, 'graphPointSequence').length) return 'an iteration over n';
        return true;
      }),
      check('the would-be solution is red dashed, on a lower layer than the true one', (ctx) => {
        const sol = ctx.scene.get('sol')!;
        const cand = ofKind(ctx, 'graphPlot').filter((p) => p.id !== 'sol');
        if (cand.length !== 1) return `${cand.length} other curve(s)`;
        const c = cand[0]!;
        if (!isRed(c.fn.color) || c.lineStyle !== 'dashed') return `the candidate is ${c.fn.color} ${c.lineStyle ?? 'solid'}`;
        return c.layer < sol.layer || `layers: candidate ${c.layer}, solution ${sol.layer}`;
      }),
      check('one comparison: the largest gap as a bar and a bar half as long', (ctx) => {
        const sol = ctx.scene.get('sol');
        const c = ofKind(ctx, 'graphPlot').find((p) => p.id !== 'sol');
        if (sol?.kind !== 'graphPlot' || !c) return 'no candidate';
        let [gx, gap] = [0, -Infinity];
        for (let i = 0; i <= 300; i++) {
          const x = i / 100;
          const g = Math.abs(evalExpr(c.fn.jsExpr, x) - evalExpr(sol.fn.jsExpr, x));
          if (g > gap) [gx, gap] = [x, g];
        }
        const bars = ofKind(ctx, 'shape').flatMap((s) => {
          const e = s.endpoints;
          if (s.shapeType !== 'line' || e?.start.kind !== 'graphPoint' || e.end.kind !== 'graphPoint' || !near(e.start.x, e.end.x, 1e-6)) return [];
          return [{ x: e.start.x, lo: Math.min(e.start.y, e.end.y), hi: Math.max(e.start.y, e.end.y) }];
        });
        const full = bars.find((b) => near(b.x, gx, 0.1) && near(b.lo, evalExpr(sol.fn.jsExpr, b.x), 0.03) && near(b.hi - b.lo, gap, 0.03));
        if (!full) return `no bar of the largest gap ${gap.toFixed(3)} at x = ${gx} from the solution (bars ${JSON.stringify(bars)})`;
        return bars.some((b) => b !== full && near(b.hi - b.lo, gap / 2, 0.03)) || 'no bar half as long';
      }),
      check('the conclusion naming both curves is boxed in yellow', (ctx) =>
        ofKind(ctx, 'surroundingRect').some((r) => isYellow(r.color) && r.targetIds.some((id) => {
          const t = ctx.scene.get(id);
          return t?.kind === 'textLine' && parsed(t).some((s) => s.isMath && ['z=y', 'y=z'].includes(bare(s.text)));
        })) || 'no yellow box on z = y'),
      check('the candidate and the bars fade after the resolving sentence; the true curve stays', (ctx) => {
        const box = ofKind(ctx, 'surroundingRect').find((r) => isYellow(r.color));
        const conclusion = box && ctx.scene.get(box.targetIds[0]!);
        if (conclusion?.kind !== 'textLine') return 'no boxed conclusion';
        const aids = [...ofKind(ctx, 'graphPlot').filter((p) => p.id !== 'sol'), ...ofKind(ctx, 'shape')].map((it) => it.id);
        const exits = ofKind(ctx, 'exit_animation');
        for (const id of aids) {
          const x = exits.find((e) => e.targets.some((t) => t.targetId === id));
          if (!x) return `${id} never fades`;
          if (x.startTime < lineEnd(conclusion) - 1e-6) return `${id} fades at ${x.startTime}s, before the conclusion ends at ${lineEnd(conclusion)}s`;
        }
        const end = Math.max(sceneEnd(ctx), ...exits.map(lineEnd)) + 0.01;
        const { rows } = rowsAt(ctx, ['sol', ...aids], end);
        if (rows.get('sol')?.onScreen !== true) return 'the true curve is gone at the end';
        const left = aids.find((id) => rows.get(id)?.onScreen);
        return left ? `${left} is still on screen at the end` : true;
      }),
      exportOk,
    ],
    golden: {
      actions: [
        {
          action: 'CREATE',
          item: {
            id: 'cand', kind: 'graphPlot', axesId: 'ax', label: 'z', startTime: 1, duration: 1, layer: 0, lineStyle: 'dashed', xDomain: [0, 3],
            fn: { jsExpr: 'Math.exp(-x) + 0.6*Math.sin(Math.PI*x/3)', pyExpr: 'np.exp(-x) + 0.6*np.sin(np.pi*x/3)', color: '#FF6B6B' },
          },
        },
        proofLine('r1', 'נניח שגם $z$ פתרון. יהי $d$ הפער הגדול ביותר בין $z$ ל־$y$.', 2.1, 3, right(2.6), { fontSize: 26 }),
        ...(
          [
            ['gapBar', 1.5, 0.6, 5.2],
            ['halfBar', 1.8, 0.3, 5.8],
          ] as const
        ).map(([id, x, length, startTime]) => ({
          action: 'CREATE',
          item: {
            id, kind: 'shape', shapeType: 'line', label: id, startTime, duration: 0.5,
            endpoints: { start: { kind: 'graphPoint', axesId: 'ax', x, y: Math.exp(-1.5) }, end: { kind: 'graphPoint', axesId: 'ax', x, y: Math.exp(-1.5) + length } },
          },
        })),
        proofLine('r2', 'מההערכה נקבל $d \\le \\frac{1}{2} d$.', 6.4, 1.5, right(1.9), { fontSize: 26 }),
        proofLine('r3', 'מכיוון ש־$d \\ge 0$ נקבל $d = 0$.', 8, 1.5, right(1.2), { fontSize: 26 }),
        proofLine('r4', 'לכן $z = y$ והעקומה האדומה מתלכדת עם הכחולה.', 9.6, 2.5, right(0.5), { fontSize: 26 }),
        box('concBox', ['r4'], 12.2, '#F7D96F'),
        { action: 'CREATE', item: { id: 'gone', kind: 'exit_animation', label: 'remove z', startTime: 12.8, duration: 0.8, targets: ['cand', 'gapBar', 'halfBar'].map((targetId) => ({ targetId, animStyle: 'fade_out' })) } },
      ],
    },
  },
  {
    id: 'proof-numbers',
    prompt:
      'בנה סצנה מההוכחה הבאה והמחש את שלביה. טענה: אם $|a_{n+1}| \\le \\frac{1}{2}|a_n|$ לכל $n$ אז $a_n \\to 0$. הוכחה: באינדוקציה $|a_n| \\le 2^{1-n}|a_1|$, ו־$2^{1-n} \\to 0$.',
    base: () => [],
    checks: [
      check('it asks whether to add numerical demonstrations of the steps', (ctx) => {
        const reply = ctx.outcome.reply;
        if (!reply.includes('?')) return `no question: ${JSON.stringify(reply.slice(0, 120))}`;
        if (!/numer|number|example values|מספר|ערכ|דוגמ/i.test(reply)) return 'the question is not about numerical examples';
        return /\b(would you|do you|should i|shall i|want)\b|האם|תרצה|תרצי|רוצה|מעוניינ/i.test(reply) || 'the reply does not ask for a decision';
      }),
      check('nothing is proposed until the user answers', (ctx) =>
        ctx.session.actions.length === 0 || `${ctx.session.actions.length} action(s) proposed with the question`),
    ],
    golden: {
      actions: [],
      reply: 'לפני שאתחיל: האם תרצה שאוסיף הדגמה מספרית לשלבי ההוכחה, למשל ערכים של $|a_n|$ ושל החסם $2^{1-n}|a_1|$ בכל שלב? אם לא, אשאיר את ההוכחה סימבולית.',
    },
  },
  {
    id: 'proof-clearance',
    prompt:
      'The proof lines collide with the pinned summary box. Fix positions only: every line beside the box must start right of it, and the worked chain c1–c3 must start below it. Do not change any text, size or pin.',
    base: proofClearance,
    checks: [
      check('every row level with the box starts right of its padded edge', (ctx) => {
        const time = Math.max(...ofKind(ctx, 'textLine').map(lineEnd)) + 0.01;
        const box = paddedBox(ctx, time);
        if (!box) return 'the summary box or its lines are missing';
        const others = ofKind(ctx, 'textLine').filter((t) => !pinnedLines(ctx).includes(t));
        const { rows } = rowsAt(ctx, others.map((t) => t.id), time);
        for (const t of others) {
          const e = extent(rows.get(t.id));
          if (!e) return `${t.id} has no size`;
          if (e[3] > box.bottom && e[2] < box.top && e[0] <= box.right + 1e-3) return `${t.id} starts at x = ${e[0].toFixed(3)}, the padded box ends at ${box.right.toFixed(3)}`;
        }
        return true;
      }),
      check("the chain's first row starts below the box", (ctx) => {
        const time = Math.max(...ofKind(ctx, 'textLine').map(lineEnd)) + 0.01;
        const box = paddedBox(ctx, time);
        if (!box) return 'the summary box or its lines are missing';
        const { rows } = rowsAt(ctx, ['c1', 'c2', 'c3'], time);
        for (const id of ['c1', 'c2', 'c3']) {
          const e = extent(rows.get(id));
          if (!e) return `${id} has no size`;
          if (e[3] >= box.bottom - 1e-3) return `${id}'s top is at y = ${e[3].toFixed(3)}, the padded box bottom at ${box.bottom.toFixed(3)}`;
        }
        return true;
      }),
      check('only positions change: text, sizes, pins and the box stay', (ctx) => {
        if (ctx.session.actions.some((a) => a.action !== 'UPDATE')) return 'items created or deleted';
        for (const before of proofClearance()) {
          const now = ctx.scene.get(before.id);
          if (!now || now.kind !== before.kind) return `${before.id} is gone`;
          if (before.kind === 'textLine' && now.kind === 'textLine') {
            if (now.raw !== before.raw || now.fontSize !== before.fontSize || !!now.pinnedToScreen !== !!before.pinnedToScreen) return `${before.id} changed more than its place`;
            if (before.pinnedToScreen && JSON.stringify(now.posSteps) !== JSON.stringify(before.posSteps)) return `summary line ${before.id} moved`;
          }
          if (before.kind === 'surroundingRect' && JSON.stringify(now) !== JSON.stringify(before)) return 'the summary box changed';
        }
        return true;
      }),
      check('the chain keeps its order', (ctx) => {
        const { rows } = rowsAt(ctx, ['c1', 'c2', 'c3'], 13);
        const ys = ['c1', 'c2', 'c3'].map((id) => rows.get(id)?.center?.[1] ?? NaN);
        return (ys[0]! > ys[1]! && ys[1]! > ys[2]!) || `rows at y = ${ys.join(', ')}`;
      }),
      nothingOffscreen,
      exportOk,
    ],
    golden: {
      actions: [
        { action: 'UPDATE', itemId: 'p1', updates: { posSteps: right(3) } },
        ...([['c1', 0.8], ['c2', 0.2], ['c3', -0.4]] as const).map(([id, y]) => ({ action: 'UPDATE', itemId: id, updates: { posSteps: right(y) } })),
      ],
    },
  },
];

