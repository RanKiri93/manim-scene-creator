import type { GraphFieldItem } from '@/types/scene';

/*
 * Arrow geometry of a graph field, shared by the canvas preview and the exporter, in Manim scene
 * units relative to the arrow's base point. Colour (true magnitude) and streamlines (true P, Q)
 * are not affected by anything here.
 */

/** Logistic sigmoid, numerically stable for large |x|. */
export function sigmoid(x: number): number {
  if (x >= 0) {
    const e = Math.exp(-x);
    return 1 / (1 + e);
  }
  const e = Math.exp(x);
  return e / (1 + e);
}

/** Manim `ArrowVectorField` default `length_func(norm) = 0.45 * sigmoid(norm)`. */
export const MANIM_ARROW_LENGTH_SCALE = 0.45;

/** Manim's default arrow length in scene units for a vector of magnitude `norm` (before axes scaling). */
export function manimArrowLengthScene(norm: number): number {
  return MANIM_ARROW_LENGTH_SCALE * sigmoid(norm);
}

/** Vectors (or displayed directions) shorter than this have no direction and are not drawn. */
export const GRAPH_FIELD_ZERO_VECTOR = 1e-9;

/**
 * The single arrow length (scene units) of a direction-only field on axes with these unit scales
 * (`AxesItem.scaleX` / `scaleY`, scene units per graph unit): Manim's arrow for a unit vector,
 * `manimArrowLengthScene(1)`, times the smaller unit scale, so it fits the denser axis.
 */
export function graphFieldArrowLength(scaleX: number, scaleY: number): number {
  const s = Math.min(Math.abs(scaleX), Math.abs(scaleY));
  return manimArrowLengthScene(1) * (Number.isFinite(s) ? s : 0);
}

/**
 * Displacement (scene units, y up) of one field arrow for the field value `v` at its base point,
 * or null when nothing is drawn there.
 * - slope mode: `v` already has its data length; it is mapped through the axes scales.
 * - vector mode (default): Manim's `length_func(|v|)` along `v`, then the axes scales
 *   (`fit_to_coordinate_system`); a zero vector stays a zero-length arrow, as before.
 * - vector mode, `directionOnly`: the displayed direction (after the axes scales) with length
 *   `graphFieldArrowLength`; zero and undefined vectors are skipped.
 */
export function graphFieldArrowDelta(
  field: Pick<GraphFieldItem, 'fieldMode' | 'directionOnly'>,
  v: readonly [number, number] | null,
  scaleX: number,
  scaleY: number,
): { dx: number; dy: number } | null {
  if (!v || field.fieldMode === 'none') return null;
  const [vx, vy] = v;
  if (!Number.isFinite(vx) || !Number.isFinite(vy)) return null;
  if (field.fieldMode === 'slope') return { dx: vx * scaleX, dy: vy * scaleY };
  if (field.directionOnly === true) {
    const sx = vx * scaleX;
    const sy = vy * scaleY;
    const n = Math.hypot(sx, sy);
    if (!(n > GRAPH_FIELD_ZERO_VECTOR) || Math.hypot(vx, vy) <= GRAPH_FIELD_ZERO_VECTOR) return null;
    const len = graphFieldArrowLength(scaleX, scaleY);
    return { dx: (len * sx) / n, dy: (len * sy) / n };
  }
  const mag = Math.hypot(vx, vy);
  if (!(mag > GRAPH_FIELD_ZERO_VECTOR)) return { dx: 0, dy: 0 };
  const len = manimArrowLengthScene(mag);
  return { dx: ((len * vx) / mag) * scaleX, dy: ((len * vy) / mag) * scaleY };
}
