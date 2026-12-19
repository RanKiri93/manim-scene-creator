import type {
  AudioTrackItem,
  AxesItem,
  FunctionLineStyle,
  GraphFunctionSeriesItem,
  ItemId,
  SceneItem,
} from '@/types/scene';
import { pySoundCall } from './audioClipCodegen';
import {
  functionSeriesIndices,
  isVisibleAtSceneStartItem,
  resolveFunctionSeriesDisplayMode,
  resolveFunctionSeriesN,
} from '@/types/scene';
import {
  functionSeriesHasIndexLabel,
  functionSeriesIndexLabelVar,
  manimColor,
  pythonOverlaySuffix,
} from './graphCodegen';
import {
  FUNCTION_SERIES_INDEX_LABEL_COLOR,
  FUNCTION_SERIES_INDEX_LABEL_FONT_SIZE,
  FUNCTION_SERIES_INDEX_LABEL_INSET,
  functionSeriesIndexLabelAnchor,
  functionSeriesIndexLabelText,
} from '@/lib/functionSeriesPreview';
import { liveTemplateTexSource } from '@/lib/graphLiveValue';
import { pythonStringLiteral } from './texUtils';
import {
  type BoundAudioTailOpts,
  appendAudioTailAfterLeafPlayback,
  boundSoundEmittedAtTrackStart,
  resolveRecordedPlayback,
} from './lineCodegen';

/** Python identifier for the VMobject for curve f_n of a function series. */
export function functionSeriesCurveVar(
  axVar: string,
  itemId: ItemId,
  n: number,
): string {
  const suf = pythonOverlaySuffix(itemId);
  const ns = n < 0 ? `m${Math.abs(n)}` : String(n);
  return `${axVar}_fs_${suf}_n${ns}`;
}

/**
 * Name of the custom `ReplacementTransform` subclass we emit at the top of the
 * scene file when any replacement-mode function series is exported.
 */
export const FS_REVEAL_TRANSFORM_CLASS_NAME = '_FSRevealTransform';

/**
 * Returns true if any of `items` would require the `_FSRevealTransform`
 * helper class in the generated Python scene (i.e. a replacement-mode function
 * series with at least two curves).
 */
export function anyReplacementFunctionSeries(items: SceneItem[]): boolean {
  for (const it of items) {
    if (it.kind !== 'graphFunctionSeries') continue;
    if (it.mode !== 'replacement') continue;
    if (functionSeriesIndices(it).length >= 2) return true;
  }
  return false;
}

/**
 * Python source for `_FSRevealTransform` — a plain `Transform` subclass used
 * to morph the **first** curve of a replacement-mode `graphFunctionSeries`
 * through every subsequent shape.
 *
 * Why not `ReplacementTransform(n_{k-1}, n_k)` chains?
 *  - A chain of `ReplacementTransform`s leaves the previous curve on the
 *    scene until the animation's `clean_up_from_scene(scene)` fires, and in a
 *    concurrent-cluster `Succession` that cleanup only runs at the *end* of
 *    the outer `self.play(AnimationGroup(...))`. The intermediate sources
 *    therefore pile up on the scene while later transforms play on top.
 *  - The previous attempt to work around this via opacity toggles or
 *    `.animate(...)` reveal steps either flashed the target curve visibly
 *    before the morph or turned the `ParametricFunction`'s default
 *    `fill_opacity=0` into a filled area.
 *
 * The current design keeps a single mobject (`n_1`) on the scene throughout
 * the series and uses `Transform(n_1, n_k)` to morph it in place toward
 * every subsequent curve's shape. Only `n_1` is ever a *source* of any
 * animation, so the outer `AnimationGroup.group` contains only `n_1`; every
 * target `n_k` (k ≥ 2) is pre-hidden with `set_stroke(opacity=0)` at def
 * time and never ends up visibly on the scene.
 *
 * What this subclass does:
 *  - `begin()`: temporarily sets `target_mobject.stroke_opacity=1` so the
 *    `Transform.begin()` snapshot (`self.target_copy`) drives the morph
 *    toward a visible shape, then immediately re-hides the real
 *    `target_mobject` so if it happens to be on the scene it stays invisible
 *    during the morph (no duplicate rendering alongside the morphing source).
 *
 * Exit-animation invariant: after every transform, `n_1.become(target_copy)`
 * fires at `interpolate(1)` — so `n_1` ends up with the last curve's shape
 * and `stroke_opacity=1`. The exit animation therefore targets `n_1` (see
 * the `'exit'` branch of `resolveExitTargetsForExport`) and correctly fades
 * out the only curve the viewer ever sees.
 *
 * Only *stroke* opacity is touched — `set_opacity` would also lift the
 * default `fill_opacity=0` of `ParametricFunction` and render the curve as
 * a filled area beneath the graph.
 */
export function functionSeriesRevealTransformSource(indent = 0): string {
  const pad = ' '.repeat(indent);
  return (
    `${pad}class ${FS_REVEAL_TRANSFORM_CLASS_NAME}(Transform):\n` +
    `${pad}    """Transform for replacement-mode graphFunctionSeries.\n` +
    `${pad}\n` +
    `${pad}    Morphs the series' first curve in place through every subsequent\n` +
    `${pad}    shape. Target curves are pre-hidden with stroke_opacity=0 so the\n` +
    `${pad}    outer AnimationGroup.begin() does not flash them onto the scene.\n` +
    `${pad}    begin() temporarily reveals the target's stroke so the Transform\n` +
    `${pad}    snapshot (target_copy) drives the morph toward a visible curve,\n` +
    `${pad}    then re-hides the real target mobject so it stays invisible if\n` +
    `${pad}    it happens to be on the scene.\n` +
    `${pad}    """\n` +
    `${pad}    def begin(self):\n` +
    `${pad}        self.target_mobject.set_stroke(opacity=1)\n` +
    `${pad}        super().begin()\n` +
    `${pad}        self.target_mobject.set_stroke(opacity=0)\n` +
    `\n\n` +
    `${pad}class ${FS_REVEAL_CREATE_CLASS_NAME}(Create):\n` +
    `${pad}    """Create for the first curve of a replacement-mode graphFunctionSeries.\n` +
    `${pad}\n` +
    `${pad}    The first curve is the source of the later morphs, so a cluster puts it on\n` +
    `${pad}    the scene when the cluster starts, before its own Create. It is pre-hidden\n` +
    `${pad}    with stroke_opacity=0 at def time; begin() shows its stroke again just\n` +
    `${pad}    before drawing it.\n` +
    `${pad}    """\n` +
    `${pad}    def begin(self):\n` +
    `${pad}        self.mobject.set_stroke(opacity=1)\n` +
    `${pad}        super().begin()\n`
  );
}

/** `Create` that first shows a stroke-hidden first curve (see {@link functionSeriesRevealTransformSource}). */
export const FS_REVEAL_CREATE_CLASS_NAME = '_FSRevealCreate';

/**
 * A replacement series that plays and morphs (two or more curves) hides its first curve's stroke
 * at def time and draws it with `_FSRevealCreate`: the morphs make that curve part of a cluster's
 * mobjects from the cluster's start, so otherwise it shows fully during a lead-in, then vanishes
 * and redraws. A scene-start series never plays, so it keeps its first curve visible.
 */
function hidesFirstCurveUntilDrawn(item: GraphFunctionSeriesItem): boolean {
  return item.mode === 'replacement' && functionSeriesIndices(item).length >= 2 && !isVisibleAtSceneStartItem(item);
}

/** True when any function series in `items` shows its index label (needs `_fs_index_switch`). */
export function anyFunctionSeriesIndexLabel(items: readonly SceneItem[]): boolean {
  return items.some((it) => it.kind === 'graphFunctionSeries' && functionSeriesHasIndexLabel(it));
}

export const FS_INDEX_SWITCH_FN = '_fs_index_switch';

/**
 * Module-scope helper (a function, so multi-scene header merging keeps one copy): a zero-cost
 * companion animation for one function-series step inside a concurrent `Succession`. It does
 * nothing while playing; when the step begins (branch-local, not when the Succession is built)
 * it shows index `n` on the series' label. Same run time as its step, so it adds no time.
 */
export function functionSeriesIndexSwitchSource(indent = 0): string {
  const p = ' '.repeat(indent);
  const q = ' '.repeat(indent + 4);
  return (
    `${p}def ${FS_INDEX_SWITCH_FN}(label, setter, n, run_time):\n` +
    `${q}anim = Animation(label, run_time=run_time)\n` +
    `${q}start = anim.begin\n` +
    `${q}def begin():\n` +
    `${q}    setter(n)\n` +
    `${q}    start()\n` +
    `${q}anim.begin = begin\n` +
    `${q}return anim\n`
  );
}

/**
 * The series' `n = k` label: one `VGroup` outside the curve group. Every index's whole text
 * (`$n = -1$`, `$n = 0$`, ...) is typeset by TeX as one `HebrewMathLine` here, in the def, so the
 * sign and digits share the formula's font and spacing and nothing is built while playing.
 * `<label>_set(n)` empties the shown copy (a play keeps drawing the family it started with) and
 * swaps in a copy of index n's text with its top-right ink edge `FUNCTION_SERIES_INDEX_LABEL_INSET`
 * inside the axes domain's top-right corner, read from the axes when called (so after the frame
 * shift it uses the shifted axes), and keeps the label's z-index on the new text.
 */
function functionSeriesIndexLabelDef(
  item: GraphFunctionSeriesItem,
  axVar: string,
  axes: Pick<AxesItem, 'xRange' | 'yRange'>,
  pad: string,
): string {
  const inner = `${pad}    `;
  const lbl = functionSeriesIndexLabelVar(axVar, item.id);
  const size = FUNCTION_SERIES_INDEX_LABEL_FONT_SIZE;
  const color = manimColor(FUNCTION_SERIES_INDEX_LABEL_COLOR);
  const inset = FUNCTION_SERIES_INDEX_LABEL_INSET;
  const corner = functionSeriesIndexLabelAnchor(axes);
  let s = `${pad}${lbl} = VGroup()\n`;
  s += `${pad}${lbl}_texts = {\n`;
  for (const n of functionSeriesIndices(item)) {
    const tex = liveTemplateTexSource(functionSeriesIndexLabelText(n)) ?? `$n = ${n}$`;
    s += `${inner}${n}: HebrewMathLine(${pythonStringLiteral(tex)}, font_size=${size}, color=${color}, hebrew_font="Alef"),\n`;
  }
  s += `${pad}}\n`;
  s += `${pad}def ${lbl}_set(n):\n`;
  s += `${inner}for _old in ${lbl}.family_members_with_points():\n`;
  s += `${inner}    _old.clear_points()\n`;
  s += `${inner}${lbl}.remove(*${lbl}.submobjects)\n`;
  s += `${inner}_text = ${lbl}_texts[n].copy()\n`;
  s += `${inner}_text.move_to(${axVar}.coords_to_point(${corner.x}, ${corner.y}) + np.array([${-inset}, ${-inset}, 0.0]), aligned_edge=UR)\n`;
  s += `${inner}${lbl}.add(_text)\n`;
  s += `${inner}${lbl}.set_z_index(${lbl}.z_index)\n`;
  return s;
}

/**
 * The index a scene-start series shows (it does not play): the last n for accumulation (all
 * curves are drawn), the first for replacement (only the first curve is on screen).
 */
function staticSeriesIndex(item: GraphFunctionSeriesItem): number | null {
  const list = functionSeriesIndices(item);
  if (list.length === 0) return null;
  return item.mode === 'accumulation' ? list[list.length - 1]! : list[0]!;
}

/** Python function name that builds a single curve for integer n. */
export function functionSeriesBuilderVar(
  axVar: string,
  itemId: ItemId,
): string {
  const suf = pythonOverlaySuffix(itemId);
  return `${axVar}_fs_${suf}_build`;
}

function fsPyExpr(expr: string): string {
  const t = (expr ?? '').trim() || '0';
  return t.replace(/\n/g, ' ');
}

/**
 * Stroke + DashedVMobject wrapping for a line style. Returns Python suitable as
 * the right-hand side of an assignment (e.g. `v = <expr>`) given the raw curve.
 *
 * Manim's `DashedVMobject(curve, num_dashes=N, dashed_ratio=r)` draws dashed
 * copies; we reuse it for dotted with a tighter ratio.
 */
function wrapLineStyleExpr(
  rawVar: string,
  style: FunctionLineStyle,
): string {
  switch (style) {
    case 'dashed':
      return `DashedVMobject(${rawVar}, num_dashes=32, dashed_ratio=0.55)`;
    case 'dotted':
      return `DashedVMobject(${rawVar}, num_dashes=96, dashed_ratio=0.25)`;
    default:
      return rawVar;
  }
}

/**
 * Definition block: a helper to build curve `f(n, x)` plus one VMobject per
 * active `n` in the series. Must be emitted *after* `generateAxesPos` for the
 * referenced axes, since `Axes.plot(...)` samples `coords_to_point` immediately.
 */
export function generateGraphFunctionSeriesDef(
  item: GraphFunctionSeriesItem,
  axVar: string,
  indent: number,
  /** The series' axes; needed only for the index label's corner. */
  axes?: Pick<AxesItem, 'xRange' | 'yRange'>,
): string {
  const pad = ' '.repeat(indent);
  const inner = ' '.repeat(indent + 4);
  const suf = pythonOverlaySuffix(item.id);
  const py = fsPyExpr(item.pyExpr);
  const builder = functionSeriesBuilderVar(axVar, item.id);
  const displayMode = resolveFunctionSeriesDisplayMode(item);
  const termFn = `${axVar}_fs_${suf}_term`;
  const sumFn = `${axVar}_fs_${suf}_S`;
  const nMin = Math.trunc(item.nMin);

  let s = '';
  // Term helper shared by both display modes (keeps the Python lambda below terse).
  s += `${pad}def ${termFn}(n, x):\n`;
  s += `${inner}return (${py})\n`;
  if (displayMode === 'partialSum') {
    // S_k(x) = sum_{n=nMin}^{k} f(n, x). NaN / Infinity from any term short-circuits.
    s += `${pad}def ${sumFn}(k, x):\n`;
    s += `${inner}_total = 0.0\n`;
    s += `${inner}for _n in range(${nMin}, int(k) + 1):\n`;
    s += `${inner}    _total = _total + ${termFn}(_n, x)\n`;
    s += `${inner}return _total\n`;
  }

  s += `${pad}def ${builder}(n, color, stroke_w, line_style):\n`;
  if (displayMode === 'partialSum') {
    s += `${inner}_raw = ${axVar}.plot(lambda x, k=n: ${sumFn}(k, x), color=color`;
  } else {
    s += `${inner}_raw = ${axVar}.plot(lambda x, n=n: ${termFn}(n, x), color=color`;
  }
  if (item.xDomain != null) {
    const lo = Math.min(item.xDomain[0], item.xDomain[1]);
    const hi = Math.max(item.xDomain[0], item.xDomain[1]);
    s += `, x_range=[${lo}, ${hi}]`;
  }
  s += `)\n`;
  s += `${inner}_raw.set_stroke(width=stroke_w, color=color)\n`;
  s += `${inner}if line_style == "dashed":\n`;
  s += `${inner}    _m = DashedVMobject(_raw, num_dashes=32, dashed_ratio=0.55)\n`;
  s += `${inner}    _m.set_stroke(width=stroke_w, color=color)\n`;
  s += `${inner}    return _m\n`;
  s += `${inner}if line_style == "dotted":\n`;
  s += `${inner}    _m = DashedVMobject(_raw, num_dashes=96, dashed_ratio=0.25)\n`;
  s += `${inner}    _m.set_stroke(width=stroke_w, color=color)\n`;
  s += `${inner}    return _m\n`;
  s += `${inner}return _raw\n`;

  const list = functionSeriesIndices(item);
  for (const n of list) {
    const r = resolveFunctionSeriesN(item, n);
    const cvar = functionSeriesCurveVar(axVar, item.id, n);
    const style = JSON.stringify(r.lineStyle);
    const sw = Math.max(0.5, r.strokeWidth);
    s += `${pad}${cvar} = ${builder}(${n}, ${manimColor(r.color)}, ${sw}, ${style})\n`;
  }

  // Replacement mode: the playback (see `generateGraphFunctionSeriesPlay` and
  // `functionSeriesConcurrentBranch`) uses `_FSRevealTransform(n_1, n_k)` to
  // morph the first curve in place through every subsequent shape. Every
  // `n_k` with k ≥ 2 exists in Python only as a *transform target* — it is
  // not a source of any animation and should never be visible on the scene
  // (its shape lives on through `n_1.become(target_copy)` inside
  // `Transform.interpolate(1)`).
  //
  // Even so, `n_2 .. n_last` end up in the scene's mobject list because
  // `Scene.add_mobjects_from_animations` (called during
  // `Scene.play(AnimationGroup(Succession(...)))`) walks each child
  // animation's `get_all_mobjects_to_update()` — which for `Transform`
  // includes `target_mobject`. Hiding their stroke keeps them from
  // rendering while still leaving them available as `Transform` targets.
  //
  // Critical: only touch *stroke* opacity. A `ParametricFunction` (and its
  // `DashedVMobject` wrapper) has `fill_opacity=0` by default; calling
  // `set_opacity(0)` would interact oddly once the reveal path re-raises
  // opacity — `set_opacity(1)` also lifts fill and would render the curve
  // as a filled area under the graph.
  //
  // The first curve is hidden the same way until its own `_FSRevealCreate` begins (it is the
  // morphs' source, so a cluster has it on the scene from the cluster's start); see
  // `hidesFirstCurveUntilDrawn`.
  if (item.mode === 'replacement' && list.length > 1) {
    for (let i = hidesFirstCurveUntilDrawn(item) ? 0 : 1; i < list.length; i++) {
      const n = list[i]!;
      const cvar = functionSeriesCurveVar(axVar, item.id, n);
      s += `${pad}${cvar}.set_stroke(opacity=0)\n`;
    }
  }

  // Anchor so z-index lines can target the stack (shared var for overlay z indexing).
  s += `${pad}${axVar}_fs_${suf} = VGroup()\n`;
  for (const n of list) {
    const cvar = functionSeriesCurveVar(axVar, item.id, n);
    s += `${pad}${axVar}_fs_${suf}.add(${cvar})\n`;
  }

  // Suppress unused warnings if no indices (empty invalid series — export blocks this anyway).
  if (list.length === 0) {
    s += `${pad}_ = ${builder}\n`;
  }

  // Optional `n = k` label. A scene-start series never plays, so it shows its index from the
  // start (added with the series in `generateSceneStartStaticAdds`); otherwise the playback sets it.
  if (axes && functionSeriesHasIndexLabel(item)) {
    s += functionSeriesIndexLabelDef(item, axVar, axes, pad);
    const n = isVisibleAtSceneStartItem(item) ? staticSeriesIndex(item) : null;
    if (n != null) s += `${pad}${functionSeriesIndexLabelVar(axVar, item.id)}_set(${n})\n`;
  }

  // Unused helper: silence the wrapLineStyleExpr import warning in typecheck.
  void wrapLineStyleExpr;

  return s;
}

/** Playback for a function series (Accumulation or Replacement modes). */
export function generateGraphFunctionSeriesPlay(
  item: GraphFunctionSeriesItem,
  axVar: string,
  indent: number,
  itemsMap: Map<ItemId, SceneItem>,
  audioItems?: AudioTrackItem[],
  tailOpts?: BoundAudioTailOpts,
): string {
  const pad = ' '.repeat(indent);
  const list = functionSeriesIndices(item);
  if (list.length === 0) return '';
  if (item.visibleAtSceneStart) return '';

  let s = '';
  const recorded = resolveRecordedPlayback(item, itemsMap, audioItems);
  if (
    recorded &&
    (!audioItems?.length ||
      !boundSoundEmittedAtTrackStart(item, itemsMap, audioItems))
  ) {
    s += `${pad}${pySoundCall(recorded.track)}\n`;
  }

  // Index label: zero-time statements just before each step's play (the preview switches when
  // the step starts), so it adds no seconds to the timeline.
  const lbl = functionSeriesHasIndexLabel(item) ? functionSeriesIndexLabelVar(axVar, item.id) : null;
  const showIndex = (n: number, idx: number) => {
    if (!lbl) return;
    s += `${pad}${lbl}_set(${n})\n`;
    if (idx === 0) s += `${pad}self.add(${lbl})\n`;
  };

  if (item.mode === 'accumulation') {
    list.forEach((n, idx) => {
      const r = resolveFunctionSeriesN(item, n);
      const rt = Math.max(0.01, r.animDuration).toFixed(6);
      const cvar = functionSeriesCurveVar(axVar, item.id, n);
      showIndex(n, idx);
      s += `${pad}self.play(Create(${cvar}), run_time=${rt})\n`;
      const isLast = idx === list.length - 1;
      if (!isLast && r.waitAfter > 1e-6) {
        s += `${pad}self.wait(${Math.max(0, r.waitAfter).toFixed(4)})\n`;
      }
    });
  } else {
    // Replacement mode: source every transform from the *first* curve and
    // morph it in place through every subsequent shape. This keeps exactly
    // one mobject on the scene throughout the series and avoids the
    // `ReplacementTransform` / `scene.replace(...)` cleanup-timing problem
    // where intermediate curves linger visibly until the end of the outer
    // `self.play(...)`. See {@link functionSeriesRevealTransformSource}.
    const firstVar = functionSeriesCurveVar(axVar, item.id, list[0]!);
    const firstCreate = hidesFirstCurveUntilDrawn(item) ? FS_REVEAL_CREATE_CLASS_NAME : 'Create';
    list.forEach((n, idx) => {
      const r = resolveFunctionSeriesN(item, n);
      const rt = Math.max(0.01, r.animDuration).toFixed(6);
      const cvar = functionSeriesCurveVar(axVar, item.id, n);
      showIndex(n, idx);
      if (idx === 0) {
        s += `${pad}self.play(${firstCreate}(${cvar}), run_time=${rt})\n`;
      } else {
        s += `${pad}self.play(${FS_REVEAL_TRANSFORM_CLASS_NAME}(${firstVar}, ${cvar}), run_time=${rt})\n`;
      }
      const isLast = idx === list.length - 1;
      if (!isLast && r.waitAfter > 1e-6) {
        s += `${pad}self.wait(${Math.max(0, r.waitAfter).toFixed(4)})\n`;
      }
    });
  }

  if (recorded) {
    s += appendAudioTailAfterLeafPlayback(
      pad,
      recorded,
      item,
      itemsMap,
      audioItems,
      tailOpts,
    );
  }
  return s;
}

/** Concurrent-cluster Succession expression for a function series branch. */
export function functionSeriesConcurrentBranch(
  item: GraphFunctionSeriesItem,
  axVar: string,
  relWait: number,
): string {
  const list = functionSeriesIndices(item);
  const wStr = Math.max(0, relWait).toFixed(4);
  if (list.length === 0) {
    return `Succession(Wait(${wStr}), Wait(0.01), run_time=0.01)`;
  }
  const parts: string[] = [`Wait(${wStr})`];
  // For replacement mode, every transform sources from the first curve (see
  // {@link functionSeriesRevealTransformSource}) so that only one mobject
  // (the first curve) is ever on the scene. That sidesteps the Succession /
  // `scene.replace(...)` cleanup-timing issue that had earlier transforms
  // leaving their source curves visible for the rest of the cluster.
  const firstVar =
    list.length > 0 ? functionSeriesCurveVar(axVar, item.id, list[0]!) : '';
  // Index label: each step runs alongside an equally long switch that sets `n` when the step
  // begins (`AnimationGroup` takes its children's run time, so no seconds are added).
  const lbl = functionSeriesHasIndexLabel(item) ? functionSeriesIndexLabelVar(axVar, item.id) : null;
  // The first curve of a morphing replacement series is stroke-hidden until its Create begins:
  // the morphs put it in the cluster's mobjects, which are on the scene during the lead-in.
  const firstCreate = hidesFirstCurveUntilDrawn(item) ? FS_REVEAL_CREATE_CLASS_NAME : 'Create';
  list.forEach((n, idx) => {
    const r = resolveFunctionSeriesN(item, n);
    const rt = Math.max(0.01, r.animDuration).toFixed(6);
    const cvar = functionSeriesCurveVar(axVar, item.id, n);
    const step = item.mode === 'accumulation' || idx === 0
      ? `${idx === 0 ? firstCreate : 'Create'}(${cvar}, run_time=${rt})`
      : `${FS_REVEAL_TRANSFORM_CLASS_NAME}(${firstVar}, ${cvar}, run_time=${rt})`;
    if (lbl) {
      parts.push(`AnimationGroup(${step}, ${FS_INDEX_SWITCH_FN}(${lbl}, ${lbl}_set, ${n}, ${rt}))`);
    } else {
      parts.push(step);
    }
    const isLast = idx === list.length - 1;
    if (!isLast && r.waitAfter > 1e-6) {
      parts.push(`Wait(${Math.max(0, r.waitAfter).toFixed(4)})`);
    }
  });
  return `Succession(${parts.join(', ')})`;
}
