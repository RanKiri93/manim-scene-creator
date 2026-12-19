import type {
  GraphCurveItem,
  BlinkTargetSpec,
  GraphDotItem,
  ItemId,
  SceneItem,
  ShapePoint,
  TargetAnimationParametricPath,
  TargetAnimationItem,
  TargetAnimationTargetSpec,
} from '@/types/scene';
import { animateExpr, permanentBlinkStyleParts } from './blinkCodegen';
import { canBeTargetAnimationTarget } from '@/lib/time';
import { evaluateCurvePoint, evaluateGraphY, graphFollowArcTable, graphMotionConflicts, resolveGraphDotPosition } from '@/lib/graphMotion';
import {
  overlayDotVar,
  graphDotShowsParameter,
  pythonOverlaySuffix,
  resolveExitTargetsForExport,
} from './graphCodegen';
import { matrixStepAnimExpr } from './matrixCodegen';

export function targetAnimationClipHasActiveTargets(clip: TargetAnimationItem): boolean {
  return clip.targets.length > 0;
}

function toBlinkSpec(
  row: TargetAnimationTargetSpec,
  mode: 'scale' | 'color',
): BlinkTargetSpec {
  const b: BlinkTargetSpec = {
    targetId: row.targetId,
    mode,
  };
  if (typeof row.scaleFactor === 'number' && Number.isFinite(row.scaleFactor)) {
    b.scaleFactor = row.scaleFactor;
  }
  const c = typeof row.color === 'string' ? row.color.trim() : '';
  if (c) b.blinkColor = c;
  if (row.segmentIndices != null && row.segmentIndices.length > 0) {
    b.segmentIndices = row.segmentIndices;
  }
  if (row.mathSubtargets != null && row.mathSubtargets.length > 0) {
    b.mathSubtargets = row.mathSubtargets;
  }
  // Entry subsets only recolour; a scale clip scales the whole matrix (as the preview does).
  if (mode === 'color' && row.cells != null && row.cells.length > 0) b.cells = row.cells;
  return b;
}

function shiftVecExpr(dx: number, dy: number): string {
  const parts: string[] = [];
  if (Math.abs(dx) > 1e-9) parts.push(`${dx.toFixed(6)} * RIGHT`);
  if (Math.abs(dy) > 1e-9) parts.push(`${dy.toFixed(6)} * UP`);
  if (parts.length === 0) return 'ORIGIN';
  return parts.join(' + ');
}

function pathCornersExpr(points: ShapePoint[] | undefined): string | null {
  if (!points || points.length < 2) return null;
  return points
    .map((p) => `${p.x.toFixed(6)} * RIGHT + ${p.y.toFixed(6)} * UP`)
    .join(', ');
}

function absolutePathCornersExpr(
  points: ShapePoint[] | undefined,
  anchorMobExpr: string,
): string | null {
  if (!points || points.length < 2) return null;
  return points
    .map(
      (p) =>
        `${anchorMobExpr}.get_center() + ${p.x.toFixed(6)} * RIGHT + ${p.y.toFixed(6)} * UP`,
    )
    .join(', ');
}

function oneLinePyExpr(expr: string | undefined, fallback: string): string {
  const s = (expr ?? '').trim();
  return (s || fallback).replace(/\s+/g, ' ');
}

function parametricPathSetupLines(
  pathVar: string,
  spec: TargetAnimationParametricPath | null | undefined,
  anchorMobExpr: string,
  pad: string,
): string[] | null {
  if (!spec) return null;
  const px = oneLinePyExpr(spec.pyXExpr, '0');
  const py = oneLinePyExpr(spec.pyYExpr, '0');
  const t0 = Number.isFinite(spec.tMin) ? spec.tMin : 0;
  const t1 = Number.isFinite(spec.tMax) ? spec.tMax : 1;
  if (Math.abs(t1 - t0) < 1e-9) return null;
  const t0Var = `${pathVar}_t0`;
  const x0Var = `${pathVar}_x0`;
  const y0Var = `${pathVar}_y0`;
  return [
    `${pad}${t0Var} = ${t0.toFixed(6)}\n`,
    `${pad}${x0Var} = (lambda t: ${px})(${t0Var})\n`,
    `${pad}${y0Var} = (lambda t: ${py})(${t0Var})\n`,
    `${pad}${pathVar} = ParametricFunction(\n` +
      `${pad}    lambda t: ${anchorMobExpr}.get_center() + ((${px}) - ${x0Var}) * RIGHT + ((${py}) - ${y0Var}) * UP,\n` +
      `${pad}    t_range=[${t0.toFixed(6)}, ${t1.toFixed(6)}],\n` +
      `${pad})\n`,
  ];
}

export function delayedTargetPathHelperSource(indentLevel = 0): string {
  const pad = ' '.repeat(indentLevel);
  const inner = ' '.repeat(indentLevel + 4);
  const body = ' '.repeat(indentLevel + 8);
  return (
    `class _DelayedPathGroup(Animation):\n` +
    `${inner}def __init__(self, rows, run_time=1.0):\n` +
    `${body}super().__init__(rows[0][0], run_time=run_time, rate_func=linear, remover=False)\n` +
    `${body}self.path_rows = rows\n` +
    `${body}self.inner_animation = None\n` +
    `${inner}def begin(self):\n` +
    `${body}animations = []\n` +
    `${body}for anchor, points, targets, parametric in self.path_rows:\n` +
    `${body}    if parametric is None:\n` +
    `${body}        path = VMobject().set_points_as_corners([\n` +
    `${body}            anchor.get_center() + point[0] * RIGHT + point[1] * UP\n` +
    `${body}            for point in points\n` +
    `${body}        ])\n` +
    `${body}    else:\n` +
    `${body}        fx, fy, t_min, t_max = parametric\n` +
    `${body}        x0 = fx(t_min)\n` +
    `${body}        y0 = fy(t_min)\n` +
    `${body}        path = ParametricFunction(\n` +
    `${body}            lambda t, anchor=anchor, fx=fx, fy=fy, x0=x0, y0=y0: anchor.get_center() + (fx(t) - x0) * RIGHT + (fy(t) - y0) * UP,\n` +
    `${body}            t_range=[t_min, t_max],\n` +
    `${body}        )\n` +
    `${body}    animations.extend(MoveAlongPath(target, path) for target in targets)\n` +
    `${body}self.inner_animation = AnimationGroup(*animations, lag_ratio=0) if animations else None\n` +
    `${body}if self.inner_animation is not None:\n` +
    `${body}    self.inner_animation.begin()\n` +
    `${body}super().begin()\n` +
    `${inner}def interpolate_mobject(self, alpha):\n` +
    `${body}if self.inner_animation is not None:\n` +
    `${body}    self.inner_animation.interpolate(alpha)\n` +
    `${pad}\n`
  );
}

function delayedPathRows(
  clip: TargetAnimationItem,
  idToVarName: Map<ItemId, string>,
  itemsMap: Map<ItemId, SceneItem>,
): string[] {
  const rows: string[] = [];
  for (const row of clip.targets) {
    const target = itemsMap.get(row.targetId);
    const anchor = target ? firstTargetMobExprForPath(target, idToVarName) : null;
    if (!anchor) continue;
    const targets = (targetAnimationRowAnimParts(clip, row, idToVarName, itemsMap, '_unused') ?? [])
      .map((part) => part.match(/MoveAlongPath\(([^,]+),\s*_unused\)/)?.[1]?.trim())
      .filter((value): value is string => !!value);
    if (targets.length === 0) continue;
    if (row.pathKind === 'parametric') {
      const spec = row.parametricPath;
      if (!spec) continue;
      const px = oneLinePyExpr(spec.pyXExpr, '0');
      const py = oneLinePyExpr(spec.pyYExpr, '0');
      const t0 = Number.isFinite(spec.tMin) ? spec.tMin : 0;
      const t1 = Number.isFinite(spec.tMax) ? spec.tMax : 1;
      if (Math.abs(t1 - t0) < 1e-9) continue;
      rows.push(
        `(${anchor}, [], [${targets.join(', ')}], ` +
        `((lambda t: ${px}), ` +
          `(lambda t: ${py}), ` +
          `${t0.toFixed(6)}, ${t1.toFixed(6)}))`,
      );
      continue;
    }
    const points = row.pathPoints ?? [];
    if (points.length < 2) continue;
    rows.push(
      `(${anchor}, [${points
        .map((point) => `(${point.x.toFixed(6)}, ${point.y.toFixed(6)})`)
        .join(', ')}], [${targets.join(', ')}], None)`,
    );
  }
  return rows;
}

/**
 * Mobjects a move / path / rotate clip acts on, comma-separated. Same objects as an exit, but a
 * multi-segment text line is the line itself: the exit form `*line_3` unpacks it for
 * `FadeOut(*line_3)` and would make `*line_3.animate.shift(…)`, which is not valid Python.
 */
function transformTargetsForExport(target: SceneItem, idToVarName: Map<ItemId, string>): string | null {
  const expr = resolveExitTargetsForExport(target, idToVarName, 'exit');
  if (!expr) return null;
  return expr
    .split(',')
    .map((s: string) => s.trim().replace(/^\*/, ''))
    .filter(Boolean)
    .join(', ');
}

function firstTargetMobExprForPath(
  target: SceneItem,
  idToVarName: Map<ItemId, string>,
): string | null {
  if (target.kind === 'graphDot') {
    const axVar = idToVarName.get(target.axesId);
    return axVar ? overlayDotVar(axVar, target.id) : null;
  }
  if (target.kind === 'graphField' && target.fieldMode !== 'none') {
    const axVar = idToVarName.get(target.axesId);
    return axVar ? `${axVar}_vf_${pythonOverlaySuffix(target.id)}` : null;
  }
  const expr = transformTargetsForExport(target, idToVarName);
  const first = expr?.split(',').map((s: string) => s.trim()).filter(Boolean)[0];
  return first ?? null;
}

function movePartsForTarget(mobExpr: string, dx: number, dy: number, lazy: boolean): string[] {
  const vec = shiftVecExpr(dx, dy);
  if (vec === 'ORIGIN') return [];
  const parts = mobExpr.split(',').map((s: string) => s.trim()).filter(Boolean);
  if (parts.length <= 1) {
    return [animateExpr(`${parts[0] ?? mobExpr}`, `shift(${vec})`, lazy)];
  }
  const anims = parts.map((p) => animateExpr(`${p}`, `shift(${vec})`, lazy));
  return [
    anims.length === 1
      ? anims[0]!
      : `AnimationGroup(${anims.join(', ')}, lag_ratio=0)`,
  ];
}

function rotatePartsForMob(mobExpr: string, angleDeg: number, lazy: boolean): string[] {
  if (Math.abs(angleDeg) < 1e-9) return [];
  return [animateExpr(`${mobExpr}`, `rotate(${angleDeg.toFixed(6)} * DEGREES)`, lazy)];
}

function rotateRowGraphDot(
  item: GraphDotItem,
  angleDeg: number,
  idToVarName: Map<ItemId, string>,
  lazy: boolean,
): string[] | null {
  if (Math.abs(angleDeg) < 1e-9) return [];
  const axVar = idToVarName.get(item.axesId);
  if (!axVar) return null;
  const dVar = overlayDotVar(axVar, item.id);
  const lbl = item.dot.label.trim();
  const rDot = animateExpr(`${dVar}`, `rotate(${angleDeg.toFixed(6)} * DEGREES)`, lazy);
  if (!lbl) return [rDot];
  const rLbl = animateExpr(`${dVar}_lbl`, `rotate(${angleDeg.toFixed(6)} * DEGREES)`, lazy);
  return [`AnimationGroup(${rDot}, ${rLbl}, lag_ratio=0)`];
}

function rotateRowGraphField(
  target: Extract<SceneItem, { kind: 'graphField' }>,
  angleDeg: number,
  idToVarName: Map<ItemId, string>,
  lazy: boolean,
): string[] | null {
  if (target.fieldMode === 'none' || Math.abs(angleDeg) < 1e-9) return [];
  const axVar = idToVarName.get(target.axesId);
  if (!axVar) return null;
  const suf = pythonOverlaySuffix(target.id);
  const vfVar = `${axVar}_vf_${suf}`;
  const streamsVar = `${axVar}_streams_${suf}`;
  const seeds = target.streamPoints ?? [];
  const rVf = animateExpr(`${vfVar}`, `rotate(${angleDeg.toFixed(6)} * DEGREES)`, lazy);
  if (seeds.length === 0) return [rVf];
  const rSt = animateExpr(`${streamsVar}`, `rotate(${angleDeg.toFixed(6)} * DEGREES)`, lazy);
  return [`AnimationGroup(${rVf}, ${rSt}, lag_ratio=0)`];
}

/**
 * Build one row's animation expressions (each is a single `self.play` arg / MoveAlongPath wrapper).
 */
export function targetAnimationRowAnimParts(
  clip: TargetAnimationItem,
  row: TargetAnimationTargetSpec,
  idToVarName: Map<ItemId, string>,
  itemsMap: Map<ItemId, SceneItem>,
  pathVarName: string,
  /** Inside a concurrent cluster: build each end state when the step starts (see animateExpr). */
  lazy = false,
): string[] | null {
  const tgt = itemsMap.get(row.targetId);
  if (!tgt || !canBeTargetAnimationTarget(tgt, clip.mode)) return null;

  const mode = clip.mode;

  if (mode === 'scale') {
    return permanentBlinkStyleParts(
      tgt,
      toBlinkSpec(row, 'scale'),
      idToVarName,
      itemsMap,
      clip.startTime,
      lazy,
    );
  }

  if (mode === 'color') {
    return permanentBlinkStyleParts(
      tgt,
      toBlinkSpec(row, 'color'),
      idToVarName,
      itemsMap,
      clip.startTime,
      lazy,
    );
  }

  if (mode === 'move') {
    const dx = typeof row.dx === 'number' && Number.isFinite(row.dx) ? row.dx : 0;
    const dy = typeof row.dy === 'number' && Number.isFinite(row.dy) ? row.dy : 0;
    if (tgt.kind === 'graphDot') {
      const axVar = idToVarName.get(tgt.axesId);
      if (!axVar) return null;
      const dVar = overlayDotVar(axVar, tgt.id);
      const vec = shiftVecExpr(dx, dy);
      if (vec === 'ORIGIN') return null;
      const dotP = animateExpr(`${dVar}`, `shift(${vec})`, lazy);
      if (!tgt.dot.label.trim()) return [dotP];
      const lblP = animateExpr(`${dVar}_lbl`, `shift(${vec})`, lazy);
      return [`AnimationGroup(${dotP}, ${lblP}, lag_ratio=0)`];
    }
    if (tgt.kind === 'graphField' && tgt.fieldMode !== 'none') {
      const axVar = idToVarName.get(tgt.axesId);
      if (!axVar) return null;
      const suf = pythonOverlaySuffix(tgt.id);
      const vfVar = `${axVar}_vf_${suf}`;
      const streamsVar = `${axVar}_streams_${suf}`;
      const vec = shiftVecExpr(dx, dy);
      if (vec === 'ORIGIN') return null;
      const a = animateExpr(`${vfVar}`, `shift(${vec})`, lazy);
      const seeds = tgt.streamPoints ?? [];
      if (seeds.length === 0) return [a];
      const b = animateExpr(`${streamsVar}`, `shift(${vec})`, lazy);
      return [`AnimationGroup(${a}, ${b}, lag_ratio=0)`];
    }
    const expr = transformTargetsForExport(tgt, idToVarName);
    if (!expr) return null;
    const parts = movePartsForTarget(expr, dx, dy, lazy);
    return parts.length > 0 ? parts : null;
  }

  if (mode === 'path') {
    if (row.pathKind === 'parametric' && !row.parametricPath) return null;
    if (row.pathKind !== 'parametric' && !pathCornersExpr(row.pathPoints)) return null;
    if (tgt.kind === 'graphDot') {
      const axVar = idToVarName.get(tgt.axesId);
      if (!axVar) return null;
      const dVar = overlayDotVar(axVar, tgt.id);
      const dotM = `MoveAlongPath(${dVar}, ${pathVarName})`;
      if (!tgt.dot.label.trim()) return [dotM];
      const lblM = `MoveAlongPath(${dVar}_lbl, ${pathVarName})`;
      return [`AnimationGroup(${dotM}, ${lblM}, lag_ratio=0)`];
    }
    if (tgt.kind === 'graphField' && tgt.fieldMode !== 'none') {
      const axVar = idToVarName.get(tgt.axesId);
      if (!axVar) return null;
      const suf = pythonOverlaySuffix(tgt.id);
      const vfVar = `${axVar}_vf_${suf}`;
      const streamsVar = `${axVar}_streams_${suf}`;
      const vfM = `MoveAlongPath(${vfVar}, ${pathVarName})`;
      const seeds = tgt.streamPoints ?? [];
      if (seeds.length === 0) return [vfM];
      const stM = `MoveAlongPath(${streamsVar}, ${pathVarName})`;
      return [`AnimationGroup(${vfM}, ${stM}, lag_ratio=0)`];
    }
    const expr = transformTargetsForExport(tgt, idToVarName);
    if (!expr) return null;
    const ps = expr.split(',').map((s: string) => s.trim()).filter(Boolean);
    if (ps.length === 0) return null;
    if (ps.length === 1) {
      return [`MoveAlongPath(${ps[0]!}, ${pathVarName})`];
    }
    const inners = ps.map((p: string) => `MoveAlongPath(${p}, ${pathVarName})`);
    return [`AnimationGroup(${inners.join(', ')}, lag_ratio=0)`];
  }

  if (mode === 'matrix_step') {
    const v = idToVarName.get(tgt.id);
    if (tgt.kind !== 'matrix' || !v) return null;
    const expr = matrixStepAnimExpr(clip, tgt, v, itemsMap);
    return expr ? [expr] : null;
  }

  if (mode === 'rotate') {
    const ang =
      typeof row.angleDeg === 'number' && Number.isFinite(row.angleDeg)
        ? row.angleDeg
        : 0;
    if (tgt.kind === 'graphDot') {
      return rotateRowGraphDot(tgt, ang, idToVarName, lazy);
    }
    if (tgt.kind === 'graphField') {
      return rotateRowGraphField(tgt, ang, idToVarName, lazy);
    }
    const expr = transformTargetsForExport(tgt, idToVarName);
    if (!expr) return null;
    const parts = expr.split(',').map((s: string) => s.trim()).filter(Boolean);
    if (parts.length === 0) return null;
    if (parts.length === 1) {
      return rotatePartsForMob(parts[0]!, ang, lazy);
    }
    const rots = parts.flatMap((p: string) => rotatePartsForMob(p, ang, lazy));
    if (rots.length === 0) return null;
    return rots.length === 1 ? rots : [`AnimationGroup(${rots.join(', ')}, lag_ratio=0)`];
  }

  return null;
}

let pathVarNonce = 0;

function allocPathVar(clipId: ItemId): string {
  pathVarNonce += 1;
  const slug = clipId.replace(/[^a-zA-Z0-9_]/g, '_');
  return `ta_path_${slug.slice(0, 8)}_${pathVarNonce}`;
}

/**
 * Python expression for the parameter at arc-length fraction `alpha` (piecewise linear over the
 * table from `graphFollowArcTable`), so a constant-speed graph-follow matches the preview exactly.
 */
function arcLengthParameterExpr(s: number[], p: number[]): string {
  const S = s.map((v) => Number(v.toFixed(6))).join(', ');
  const P = p.map((v) => Number(v.toFixed(6))).join(', ');
  return `(lambda a, S=(${S}), P=(${P}): (lambda i: P[i] + (P[i + 1] - P[i]) * ((a - S[i]) / (S[i + 1] - S[i]) if S[i + 1] > S[i] else 0))(min(len(S) - 2, sum(1 for v in S[1:-1] if v <= a))))(alpha)`;
}

/**
 * Setup lines + one `self.play(...)` line.
 */
export function buildTargetAnimationPlayBlock(
  clip: TargetAnimationItem,
  pad: string,
  idToVarName: Map<ItemId, string>,
  itemsMap: Map<ItemId, SceneItem>,
  /** Inside a concurrent cluster (one Succession built up front): see animateExpr. */
  lazy = false,
): { setup: string; innerPlayArg: string; runTimeStr: string } {
  const rt = Math.max(clip.mode === 'graphFollow' ? 0.01 : 0.05, clip.duration).toFixed(4);
  if (clip.mode === 'graphFollow') {
    const rows = clip.targets.map((row) => {
      const dot = itemsMap.get(row.targetId);
      if (dot?.kind !== 'graphDot') throw new Error(`Graph-follow clip "${clip.label || clip.id}" requires graph dot "${row.targetId}".`);
      const conflicts = graphMotionConflicts(dot.id, [...itemsMap.values()]);
      if (conflicts.length) throw new Error(conflicts[0]);
      const start = resolveGraphDotPosition({ dot, items: [...itemsMap.values()], time: clip.startTime });
      const end = resolveGraphDotPosition({ dot, items: [...itemsMap.values()], time: clip.startTime + clip.duration });
      if (start.error) throw new Error(`Graph-follow clip "${clip.label || clip.id}": ${start.error}`);
      if (end.error) throw new Error(`Graph-follow clip "${clip.label || clip.id}": ${end.error}`);
      const attachment = dot.dot.attachment ?? { kind: 'free' as const };
      const functionMode = attachment.kind !== 'parametric';
      const sourceId = attachment.kind === 'function' ? attachment.graphPlotId : attachment.kind === 'parametric' ? attachment.graphCurveId : row.graphPlotId;
      const source = sourceId ? itemsMap.get(sourceId) : undefined;
      if (functionMode && source?.kind !== 'graphPlot') throw new Error(`Graph-follow clip "${clip.label || clip.id}" requires a valid function plot source.`);
      if (!functionMode && source?.kind !== 'graphCurve') throw new Error(`Graph-follow clip "${clip.label || clip.id}" requires its attached parametric curve.`);
      const parameter0 = start.parameter ?? (functionMode ? start.point.x : attachment.kind === 'parametric' ? attachment.t : 0);
      const parameter1 = functionMode ? row.targetX : row.targetT;
      if (!Number.isFinite(parameter1)) throw new Error(`Graph-follow clip "${clip.label || clip.id}" has an invalid destination parameter.`);
      const dVar = overlayDotVar(idToVarName.get(dot.axesId) ?? '', dot.id);
      const updateVar = `${dVar}_update`;
      const axesItem = itemsMap.get(dot.axesId);
      const arcTable = row.speed === 'constant' && axesItem?.kind === 'axes'
        ? graphFollowArcTable(
          (p) => source?.kind === 'graphPlot' ? { x: p, y: evaluateGraphY(source, p) } : evaluateCurvePoint(source as GraphCurveItem, p),
          parameter0, parameter1!, axesItem)
        : null;
      const pExpr = arcTable ? arcLengthParameterExpr(arcTable.s, arcTable.p) : `((${parameter0}) + (((${parameter1}) - (${parameter0})) * alpha))`;
      const xExpr = functionMode ? pExpr : `(lambda t: ${oneLinePyExpr(source?.kind === 'graphCurve' ? source.curve.pyXExpr : undefined, 't')})(${pExpr})`;
      const yExpr = functionMode
        ? `(lambda x: ${oneLinePyExpr(source?.kind === 'graphPlot' ? source.fn.pyExpr : undefined, 'x')})(${pExpr})`
        : `(lambda t: ${oneLinePyExpr(source?.kind === 'graphCurve' ? source.curve.pyYExpr : undefined, '0')})(${pExpr})`;
      const rate = row.easing === 'linear' ? 'linear' : 'smooth';
      const runTime = Math.max(0.01, clip.duration).toFixed(6);
      // A `{t}` label also needs the parameter itself: bind it once and pass it next to the point.
      const showsT = !functionMode && graphDotShowsParameter(dot);
      const call = showsT
        ? `(lambda _t: ${updateVar}(((lambda t: ${oneLinePyExpr(source?.kind === 'graphCurve' ? source.curve.pyXExpr : undefined, 't')})(_t), (lambda t: ${oneLinePyExpr(source?.kind === 'graphCurve' ? source.curve.pyYExpr : undefined, '0')})(_t)), _t))(${pExpr})`
        : `${updateVar}((${xExpr}, ${yExpr}))`;
      const main = `UpdateFromAlphaFunc(${dVar}, lambda _mob, alpha: ${call}, rate_func=${rate}, run_time=${runTime})`;
      const linkedMobjects = [
        dot.dot.label.trim() ? `${dVar}_lbl` : null,
        dot.dot.showCoordinates ? `${dVar}_coord` : null,
        dot.dot.showProjectionGuides ? `${dVar}_guide_v` : null,
        dot.dot.showProjectionGuides ? `${dVar}_guide_h` : null,
      ].filter((mobject): mobject is string => mobject != null);
      if (linkedMobjects.length === 0) return main;
      const familyAnimations = [main, ...linkedMobjects.map((mobject) =>
        `UpdateFromAlphaFunc(${mobject}, lambda _mob, alpha: None, rate_func=${rate}, run_time=${runTime})`,
      )];
      return `AnimationGroup(${familyAnimations.join(', ')}, lag_ratio=0, run_time=${runTime})`;
    });
    if (rows.length === 0) throw new Error(`Graph-follow clip "${clip.label || clip.id}" has no target rows.`);
    return { setup: '', innerPlayArg: rows.length === 1 ? rows[0]! : `AnimationGroup(${rows.join(', ')}, lag_ratio=0)`, runTimeStr: rt };
  }
  type RowWork = { parts: string[] };
  const rows: RowWork[] = [];
  const setups: string[] = [];

  if (clip.mode === 'path') {
    for (const row of clip.targets) {
      const target = itemsMap.get(row.targetId);
      const anchor = target ? firstTargetMobExprForPath(target, idToVarName) : null;
      const corners =
        anchor && row.pathKind !== 'parametric'
          ? absolutePathCornersExpr(row.pathPoints, anchor)
          : null;
      const canBuildPath =
        anchor != null &&
        (row.pathKind === 'parametric' ? row.parametricPath != null : corners != null);
      const pathVar = canBuildPath ? allocPathVar(clip.id) : undefined;
      let parts: string[] | null = null;
      if (pathVar && anchor) {
        if (row.pathKind === 'parametric') {
          const lines = parametricPathSetupLines(
            pathVar,
            row.parametricPath,
            anchor,
            pad,
          );
          if (lines) {
            setups.push(...lines);
            parts = targetAnimationRowAnimParts(clip, row, idToVarName, itemsMap, pathVar, lazy);
          }
        } else if (corners) {
          setups.push(
            `${pad}${pathVar} = VMobject()\n${pad}${pathVar}.set_points_as_corners([${corners}])\n`,
          );
          parts = targetAnimationRowAnimParts(clip, row, idToVarName, itemsMap, pathVar, lazy);
        }
      }
      rows.push({ parts: parts ?? [] });
    }
  } else {
    const dummy = 'path_unused';
    for (const row of clip.targets) {
      const parts = targetAnimationRowAnimParts(clip, row, idToVarName, itemsMap, dummy, lazy);
      rows.push({ parts: parts ?? [] });
    }
  }

  const flat: string[] = [];
  for (const r of rows) {
    for (const p of r.parts) flat.push(p);
  }
  const setup = setups.join('');
  if (flat.length === 0) {
    return { setup, innerPlayArg: '', runTimeStr: rt };
  }
  const inner =
    flat.length === 1 ? flat[0]! : `AnimationGroup(${flat.join(', ')}, lag_ratio=0)`;
  return { setup, innerPlayArg: inner, runTimeStr: rt };
}

export function formatTargetAnimationClipPlay(
  clip: TargetAnimationItem,
  pad: string,
  idToVarName: Map<ItemId, string>,
  itemsMap: Map<ItemId, SceneItem>,
): string {
  const { setup, innerPlayArg, runTimeStr } = buildTargetAnimationPlayBlock(
    clip,
    pad,
    idToVarName,
    itemsMap,
  );
  if (!innerPlayArg) return '';
  return `${setup}${pad}self.play(${innerPlayArg}, run_time=${runTimeStr})\n`;
}

/**
 * Inner animation expression for concurrent cluster (blink-style comma child).
 */
export function buildTargetAnimationConcurrentSuccessionInner(
  clip: TargetAnimationItem,
  _relWait: number,
  idToVarName: Map<ItemId, string>,
  itemsMap: Map<ItemId, SceneItem>,
): string | null {
  if (clip.mode === 'path') {
    const rows = delayedPathRows(clip, idToVarName, itemsMap);
    if (rows.length === 0) return null;
    return `_DelayedPathGroup([${rows.join(', ')}], run_time=${Math.max(0.05, clip.duration).toFixed(6)})`;
  }
  // Several clips in one cluster may move the same mobject: every step reads it when it starts.
  const { setup, innerPlayArg } = buildTargetAnimationPlayBlock(
    clip,
    '',
    idToVarName,
    itemsMap,
    true,
  );
  if (!innerPlayArg) return null;
  if (setup.trim()) return null;
  return innerPlayArg;
}
