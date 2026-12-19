export type ItemId = string;

// ── Temporal core ──

export interface TimeSpan {
  startTime: number;
  duration: number;
}

export interface SpatialTransform {
  x: number;
  y: number;
  scale: number;
}

// ── Positioning pipeline ──

export type ManimDirection =
  | 'UP' | 'DOWN' | 'LEFT' | 'RIGHT'
  | 'UL' | 'UR' | 'DL' | 'DR';

export interface PosStepAbsolute { kind: 'absolute' }

/** Bbox of one `HebrewMathLine` submobject in the line's local frame (line centered at origin). */
export interface SegmentLocalBox {
  cx: number;
  cy: number;
  w: number;
  h: number;
  /** Math/text flag in the same visual submobject order as this box, when supplied by measure server. */
  isMath?: boolean | null;
}

/** Nested Manim submobject inside a math segment; `childIndex` matches export `line[segmentIndex][childIndex]`. */
export interface MathChildLocalBox {
  segmentIndex: number;
  childIndex: number;
  cx: number;
  cy: number;
  w: number;
  h: number;
}

/** `null` on `bounds` = legacy preview (tight ink size, mobject center — matches older projects). */
export type NextToBoundsMode = 'mobject' | 'ink';

export interface PosStepNextTo {
  kind: 'next_to';
  refKind: 'line' | 'axes' | 'shape' | 'image' | 'matrix';
  refId: ItemId | null;
  dir: ManimDirection;
  buff: number;
  /** `null` = Manim `ORIGIN` (center along perpendicular axes). */
  alignedEdge: ManimDirection | null;
  /** Text line target: `refVar[i]` in export / segment bbox for preview. */
  refSegmentIndex: number | null;
  /** Text line self: Manim `submobject_to_align=var[i]`. */
  selfSegmentIndex: number | null;
  /** Text line geometry for alignment; `null` = legacy hybrid. */
  bounds: NextToBoundsMode | null;
}
export interface PosStepToEdge {
  kind: 'to_edge';
  edge: ManimDirection;
  buff: number;
  /** Text line geometry for frame-edge alignment; `null` = legacy hybrid. */
  bounds?: NextToBoundsMode | null;
}
export interface PosStepShift  { kind: 'shift'; dx: number; dy: number }
export interface PosStepSetX   { kind: 'set_x'; x: number }
export interface PosStepSetY   { kind: 'set_y'; y: number }

export type PosStep =
  | PosStepAbsolute
  | PosStepNextTo
  | PosStepToEdge
  | PosStepShift
  | PosStepSetX
  | PosStepSetY;

// ── Segment styling ──

export interface SegmentStyle {
  text: string;
  isMath: boolean;
  color: string;
  bold: boolean;
  italic: boolean;
  /** Optional pause (seconds) after this segment in timeline + export; omitted or ≤0 = none. */
  waitAfterSec?: number;
  /**
   * Optional seconds for this segment's Write/FadeIn run_time; omitted = a share of the line's
   * `duration` in proportion to the segment's length (`segmentWriteWeight`).
   * Sum of resolved per-segment anim times should match the line's animation-only `duration`.
   */
  animSec?: number;
}

/** Text line base direction: `rtl` = Hebrew base (default), `ltr` = English base. */
export type TextBaseDir = 'rtl' | 'ltr';

/** Language of a text-line segment's run (`\en{…}` / `\he{…}` or the line's base language). */
export type TextLang = 'he' | 'en';

/** English font value meaning the LaTeX default (no font override). */
export const LATEX_DEFAULT_ENGLISH_FONT = 'Latin Modern Roman';

/** How a text line is introduced or transitioned in the scene. */
export type AnimStyle =
  | 'write'
  | 'fade_in'
  | 'transform';

export type UnmappedSourceBehavior = 'fade_out' | 'leave';

export type UnmappedTargetBehavior = 'fade_in' | 'write';

export type TextTransformMode = 'segments' | 'whole';

/**
 * Maps LaTeX segment indices on this line (target) to segments on another line (source).
 * Used when animStyle is `transform`.
 */
export interface TransformMapping {
  sourceLineId: string;
  /** Full ordered source list for whole-line morph (includes sourceLineId as [0]). Falls back to [sourceLineId] when absent. */
  sourceLineIds?: string[];
  /** `segments` preserves legacy segment mapping; `whole` morphs the full source line into this line. */
  mode?: TextTransformMode;
  segmentPairs: Record<number, number>;
  unmappedSourceBehavior: UnmappedSourceBehavior;
  unmappedTargetBehavior: UnmappedTargetBehavior;
}

// ── Audio timeline (TTS + Whisper word boundaries) ──

export interface WordBoundary {
  word: string;
  start: number;
  end: number;
  /**
   * Stable id, given when a visual clip is anchored to this word (`SceneItemBase.wordAnchor`).
   * Kept when the clip is split or trimmed; dropped on pasted copies.
   */
  id?: string;
}

export interface AudioNormalizationMeta {
  targetLufs: number;
  sourceAssetRelPath?: string;
  measuredInputLufs?: number;
  measuredOutputLufs?: number;
  processedAt: string;
}

/** Full deterministic voice cleanup chain (high-pass + denoise + compress + EBU R128 loudnorm). */
export interface AudioCleanupMeta {
  targetLufs: number;
  sourceAssetRelPath?: string;
  measuredInputLufs?: number;
  measuredOutputLufs?: number;
  /** Raw input noise floor (dBFS) measured before the chain; lower is quieter/cleaner. */
  measuredInputNoiseFloorDb?: number;
  highpassHz?: number;
  denoise?: boolean;
  compress?: boolean;
  processedAt: string;
}

/** Tonal-match of a clip to a chosen reference take (corrective multiband EQ + loudnorm). */
export interface AudioMatchEqMeta {
  targetLufs: number;
  /** Id of the reference clip this take was matched to (may no longer exist). */
  referenceId?: string;
  /** Reference clip's server asset path at match time. */
  referenceAssetRelPath?: string;
  sourceAssetRelPath?: string;
  measuredInputLufs?: number;
  measuredOutputLufs?: number;
  /** Applied corrective curve, for display: per-band center freq + gain (dB). */
  bands?: { freq: number; gainDb: number }[];
  maxGainDb?: number;
  processedAt: string;
}

export interface AudioProcessingMeta {
  /**
   * The raw recording (`assets/audio/...`) every processing step starts from, so re-processing
   * never stacks on an already-processed file. Missing in older projects (see audioReprocess.ts).
   */
  originalAssetRelPath?: string;
  normalized?: AudioNormalizationMeta;
  /** Set when the clip ran through the full cleanup chain (recordings auto-clean on import). */
  cleaned?: AudioCleanupMeta;
  /** Set when the clip was tonally matched to a reference take. */
  matchedEq?: AudioMatchEqMeta;
}

export interface AudioTrackItem {
  id: string;
  text: string;
  audioUrl: string;
  /** Set when loaded from .mtproj (or when saving a bundle) so Manim export uses this path instead of parsing `audioUrl`. */
  assetRelPath?: string;
  /** Loudness normalization / other server-side processing metadata (optional). */
  audioProcessing?: AudioProcessingMeta;
  /** Seconds relative to clip start; may be omitted if `word_boundaries` is set (e.g. raw server JSON). */
  boundaries?: WordBoundary[];
  /** Alternate key from some APIs / saved files; merged with `boundaries` in `getAudioBoundaries`. */
  word_boundaries?: WordBoundary[];
  startTime: number;
  /** Clip length in seconds (after trimming). `boundaries` are relative to the clip, not the file. */
  duration: number;
  /**
   * Seconds into the audio file where the clip starts (non-destructive trim / split piece).
   * Missing = 0. The clip plays `[sourceIn, sourceIn + duration)` of the file.
   */
  sourceIn?: number;
  /** Full length of the audio file in seconds, when known (limits how far a trim can be undone). */
  sourceDuration?: number;
  /**
   * Edit list: pieces of the file played back to back (words deleted from the middle of a clip).
   * When set (2+ pieces) it defines the clip: `sourceIn` = first piece, `duration` = their sum.
   * Missing = one piece, `[sourceIn, sourceIn + duration)`.
   */
  pieces?: AudioClipPiece[];
  /** Other recordings of this clip (take picker); the clip's own sound is the take in use. */
  takes?: AudioTake[];
  /** Guided transcription: share of the script's words Whisper heard (0..1); low = words may be off. */
  scriptMatch?: number;
  /** Guided transcription: Whisper's own words (clip-local seconds), to fall back to. */
  whisperBoundaries?: WordBoundary[];
  /** Clip gain in dB (preview and export). Missing = 0. */
  gainDb?: number;
  /** Per-clip fade-in at cut boundaries (ms). Falls back to `SceneDefaults.audioCutFadeMs`. */
  fadeInMs?: number;
  /** Per-clip fade-out at cut boundaries (ms). Falls back to `SceneDefaults.audioCutFadeMs`. */
  fadeOutMs?: number;
}

/** Another recording of a narration clip, kept to swap in (its own file, words and length). */
export type AudioTake = Pick<
  AudioTrackItem,
  'id' | 'text' | 'audioUrl' | 'assetRelPath' | 'audioProcessing' | 'boundaries' | 'duration' | 'sourceIn' | 'sourceDuration' | 'pieces'
> & {
  /** ISO time the take was recorded. */
  recordedAt?: string;
};

/** One piece of a narration clip's edit list: `duration` seconds of the file from `sourceIn`. */
export interface AudioClipPiece {
  sourceIn: number;
  duration: number;
}

export type AudioBedKind = 'music' | 'roomtone' | 'noise';

/** Scene-level background bed (music or looped room tone) mixed under narration at export. */
export interface AudioBed {
  audioUrl: string;
  assetRelPath?: string;
  /** Mix gain in dB (typically negative, e.g. -24). */
  gainDb: number;
  kind: AudioBedKind;
}

/** Convert boundary timestamps to seconds when the server sent milliseconds. */
export function boundaryTimeToSeconds(t: number, clipDurationSec: number): number {
  if (t > Math.max(clipDurationSec * 2, 50)) {
    return t / 1000;
  }
  return t;
}

/** Resolved list: `boundaries` ?? `word_boundaries`, with times normalized to seconds. */
export function getAudioBoundaries(item: AudioTrackItem): WordBoundary[] {
  const raw = item.boundaries ?? item.word_boundaries ?? [];
  return raw.map((b) => ({
    word: b.word,
    start: boundaryTimeToSeconds(b.start, item.duration),
    end: boundaryTimeToSeconds(b.end, item.duration),
    ...(b.id ? { id: b.id } : {}),
  }));
}

// ── Measurement cache ──

export interface MeasureResult {
  width: number;
  height: number;
  widthInk: number;
  heightInk: number;
  offsetInkX: number;
  offsetInkY: number;
  inkLeftX: number;
  inkRightX: number;
  inkTopY: number;
  inkBottomY: number;
  bboxLeft: number;
  bboxRight: number;
  bboxTop: number;
  bboxBottom: number;
  pngBase64: string | null;
  pngWidth: number | null;
  pngHeight: number | null;
  /** Per `HebrewMathLine` submobject (same index as export `line[i]`). */
  segmentMeasures: SegmentLocalBox[] | null;
  /** Nested boxes for math segments only (UI / preview); from measure server `math_child_boxes`. */
  mathChildMeasures: MathChildLocalBox[] | null;
  /**
   * Derived evidence from `/measure` `auto_wrapped` (v49): true = TeX broke the line into more rows
   * than the typed breaks; false = exactly the typed rows; null/absent = unknown (no warning).
   */
  autoWrapped?: boolean | null;
  /**
   * `textMeasureSourceKey` of the line as it was when this result was requested (client-side
   * provenance; never sent to the server). Null or absent = unknown (results from before v48),
   * which is not by itself treated as stale.
   */
  measureKey?: string | null;
}

// ── Scene items ──

/** Manim exit animation played by a separate timeline clip targeting a scene object. */
export type ExitAnimStyle =
  | 'fade_out'
  | 'uncreate'
  | 'shrink_to_center'
  | 'none';

/** One object in a multi-target exit clip; each row can use a different `animStyle`. */
export interface ExitTargetSpec {
  targetId: ItemId;
  animStyle: ExitAnimStyle;
}

/** Any top-level timeline clip can start on a spoken word. */
export interface WordAnchored {
  /**
   * The clip starts on this spoken word (set when a drag snaps its start to the word). When
   * narration is moved, trimmed, cut or pasted into, the clip moves by as much as the word did.
   */
  wordAnchor?: { wordId: string };
}

interface SceneItemBase extends TimeSpan, SpatialTransform, WordAnchored {
  id: ItemId;
  label: string;
  layer: number;
  /** Sparse camera-grid frame this drawable item belongs to. Missing = legacy home frame. */
  frameId?: ItemId;
  posSteps: PosStep[];
  /**
   * Pinned to the screen: the object stays where it sits when the camera views its own frame,
   * however the camera moves or zooms (a pinned theorem statement beside the proof while the
   * proof moves on along the board). Text lines, shapes, images and matrices; a surrounding
   * rectangle is pinned when all its targets are. Omitted = on the board like everything else.
   */
  pinnedToScreen?: boolean;
  /**
   * Locked on the stage (editor only, no effect on the video): clicks and drags pass through the
   * object, and arrow keys and Align leave it where it is. Still editable from the item list and
   * Properties. Text lines, shapes, images, matrices and axes (with their graphs). Omitted = unlocked.
   */
  locked?: boolean;
  /**
   * When true, the object is on screen from the first frame (`t=0`): preview shows it immediately
   * and export uses `self.add(...)` instead of an intro animation. Requires `startTime === 0`.
   */
  visibleAtSceneStart?: boolean;
  /**
   * Export audio binding: `undefined`/`null` = auto (timeline overlap), explicit id = that track,
   * `AUDIO_BINDING_NONE` (`__none__`) = never bind audio for this clip.
   */
  audioTrackId?: string | null;
}

/**
 * Top-level clip: runs exit animations on all `targets` at `startTime` concurrently
 * (`AnimationGroup` in export) for `duration` seconds.
 */
export interface ExitAnimationItem extends WordAnchored {
  kind: 'exit_animation';
  id: ItemId;
  label: string;
  layer: number;
  startTime: number;
  duration: number;
  targets: ExitTargetSpec[];
}

/** Visual pulse / emphasis: scale or color, then restore. Does not remove targets. */
export type BlinkMode = 'scale' | 'color';

export interface BlinkTargetSpec {
  targetId: ItemId;
  mode: BlinkMode;
  /**
   * Peak scale factor (1 = none). Used when `mode` is `scale`.
   * Default in UI / export when omitted: 1.15.
   */
  scaleFactor?: number;
  /**
   * Highlight color (CSS hex). Used when `mode` is `color`.
   * Default when omitted: `#fbbf24`.
   */
  blinkColor?: string;
  /**
   * For `textLine` targets: subset of segment indices (same order as `line[i]` / export).
   * Omit or empty = whole line.
   */
  segmentIndices?: number[] | null;
  /**
   * Optional refinement: Manim subobjects inside math segments (`line[segmentIndex][childIndex]`).
   * When present for a math segment, that segment blinks those children instead of the whole segment.
   */
  mathSubtargets?: { segmentIndex: number; childIndices: number[] }[] | null;
  /** For `matrix` targets: blink only these entries. Omit or empty = the whole matrix. */
  cells?: MatrixCell[] | null;
}

/**
 * Timeline clip: run blink on all `targets` at `startTime` in parallel for `duration` seconds.
 */
export interface BlinkAnimationItem extends WordAnchored {
  kind: 'blink_animation';
  id: ItemId;
  label: string;
  layer: number;
  startTime: number;
  duration: number;
  /**
   * Number of up→down cycles packed into `duration` (default 1).
   * Each cycle: ramp up over half the cycle time, ramp down over the other half.
   */
  repetitions: number;
  targets: BlinkTargetSpec[];
}

/** Permanent transform played at `startTime` for `duration`; state lives on clips, not mutated target fields. */
export type TargetAnimationMode = 'scale' | 'color' | 'move' | 'path' | 'rotate' | 'graphFollow' | 'matrix_step';
export type TargetAnimationPathKind = 'polyline' | 'parametric';

export interface TargetAnimationParametricPath {
  jsXExpr: string;
  jsYExpr: string;
  pyXExpr: string;
  pyYExpr: string;
  tMin: number;
  tMax: number;
  samples?: number;
}

export interface TargetAnimationTargetSpec {
  targetId: ItemId;
  /**
   * Multiplier vs current on-screen scale at clip start (`mode === 'scale'`).
   */
  scaleFactor?: number;
  /** New stroke / line color (`mode === 'color'`); text uses segment refinement like blink. */
  color?: string;
  /** Cartesian shift (`mode === 'move'`) — Manim RIGHT / UP convention. */
  dx?: number;
  dy?: number;
  /**
   * Polyline vertices as offsets from the object's anchor at clip start (`mode === 'path'`).
   * First vertex is usually (0,0); motion follows corners in order; final vertex is the persistent offset.
   */
  pathKind?: TargetAnimationPathKind;
  pathPoints?: ShapePoint[];
  parametricPath?: TargetAnimationParametricPath | null;
  /** Degrees CCW (`mode === 'rotate'`); allowed on shape, text line, surroundingRect. */
  angleDeg?: number;
  /** Same-axes function plot reference (`mode === 'graphFollow'`). */
  graphPlotId?: ItemId;
  /** Destination x in graph-coordinate units (`mode === 'graphFollow'`). */
  targetX?: number;
  /** Legacy/free-row compatible parametric source; attached parametric dots infer their curve. */
  graphCurveId?: ItemId;
  /** Destination parameter for a graph-dot attachment to a parametric curve. */
  targetT?: number;
  /** Graph-x interpolation easing; omitted legacy value defaults to smooth. */
  easing?: 'linear' | 'smooth';
  /**
   * Graph-follow pacing: omitted / `'parameter'` moves at a steady rate in x (or t), so steep parts
   * run fast; `'constant'` moves at a steady speed along the drawn curve (arc length in scene units).
   */
  speed?: 'parameter' | 'constant';
  segmentIndices?: number[] | null;
  mathSubtargets?: { segmentIndex: number; childIndices: number[] }[] | null;
  /** For `matrix` targets (`mode === 'color'`): recolour only these entries. Omit or empty = all. */
  cells?: MatrixCell[] | null;
  /** `mode === 'matrix_step'` (one row, targeting a matrix): the operation and its result. */
  step?: MatrixStepSpec | null;
}

export interface TargetAnimationItem extends WordAnchored {
  kind: 'target_animation';
  id: ItemId;
  label: string;
  layer: number;
  startTime: number;
  duration: number;
  mode: TargetAnimationMode;
  targets: TargetAnimationTargetSpec[];
}

/** Non-drawable clip: pans the camera to a frame center plus an optional free offset. */
export interface CameraMoveItem extends WordAnchored {
  kind: 'camera_move';
  id: ItemId;
  label: string;
  layer: number;
  startTime: number;
  duration: number;
  targetFrameId: ItemId;
  targetWidth: number;
  offsetX?: number;
  offsetY?: number;
  /**
   * Follow a moving object for the whole clip instead of moving to a fixed spot: the camera eases
   * onto it (width `targetWidth`, offset `offsetX/Y` from its centre), then keeps it centred until
   * the clip ends and stays there. Graph dots and objects (text, shape, image, axes).
   */
  follow?: { targetId: ItemId } | null;
}

/** Highlight box around one or more objects; optional label; remove with an exit clip targeting this id. */
export interface SurroundingRectItem extends WordAnchored {
  kind: 'surroundingRect';
  id: ItemId;
  label: string;
  layer: number;
  startTime: number;
  /**
   * `self.play` duration for Create/FadeIn; timeline clip width. The rectangle stays on screen
   * until an exit animation targets this clip (no separate hold in Manim).
   */
  runTime: number;
  /** Ordered unique ids; export uses `VGroup(...)` when length > 1. */
  targetIds: ItemId[];
  /**
   * When there is exactly one target and it is a `textLine`, optional 0-based segment indices
   * on the exported `HebrewMathLine` (omit or empty = surround the whole line).
   */
  segmentIndices?: number[] | null;
  /**
   * When there is exactly one target and it is a `matrix`, the entries to mark (omit or empty =
   * the whole matrix).
   */
  cells?: MatrixCell[] | null;
  /**
   * `box` (default): a rectangle around the targets. `strike` (matrix `cells` only): cross the
   * entries out — a line through each complete row and column, a slash through any other entry.
   */
  mark?: 'box' | 'strike';
  buff: number;
  color: string;
  cornerRadius: number;
  strokeWidth: number;
  labelText: string;
  labelDir: ManimDirection;
  labelFontSize: number;
  introStyle: 'create' | 'fade_in';
  /** Same semantics as {@link SceneItemBase.visibleAtSceneStart}. */
  visibleAtSceneStart?: boolean;
}

export type ShapeKind =
  | 'circle'
  | 'ellipse'
  | 'rectangle'
  /** Regular polygon (triangle, square, pentagon…) with `sides`, `radius` = centre to vertex, a flat bottom edge. */
  | 'regularPolygon'
  /** Closed polygon through `points` (may be filled). */
  | 'polygon'
  | 'arrow'
  | 'line'
  | 'polyline'
  /** Circular arc around the anchor: `radius`, `startAngleDeg`, `angleDeg` (outline only). */
  | 'arc'
  /** Pie slice around the anchor (`startAngleDeg`, `angleDeg`); annular when `innerRadius` > 0. */
  | 'sector'
  /** Ring around the anchor between `innerRadius` and `radius`. */
  | 'annulus'
  /** Arrow with a tip at both ends (two-point, like `arrow`). */
  | 'doubleArrow'
  /** Arrow along a circular arc between its ends, bent by `arcAngleDeg` (two-point). */
  | 'curvedArrow'
  /** Curly brace beside the segment between its ends (on the right of start → end), optional `braceLabel`. */
  | 'brace';

/** Outline style: solid, dashed or dotted (export: `DashedVMobject` / `DashedLine`). */
export type ShapeLineStyle = 'solid' | 'dashed' | 'dotted';

export interface ShapePoint {
  x: number;
  y: number;
}

export const DEFAULT_SHAPE_POLYLINE_POINTS: ShapePoint[] = [
  { x: -1, y: 0 },
  { x: 0, y: 0.75 },
  { x: 1, y: 0 },
];

/**
 * Something a connector end can follow. Positions are recomputed every frame (preview and export),
 * so a connector bound to a moving graph dot moves with it.
 */
export type ShapeAnchor =
  /** Fixed point in the connector's own frame (Manim units, frame-local like `x`/`y`). */
  | { kind: 'point'; x: number; y: number }
  /** Fixed point in an axes' graph coordinates. */
  | { kind: 'graphPoint'; axesId: ItemId; x: number; y: number }
  /** Centre of a graph dot, wherever it is at that moment. */
  | { kind: 'graphDot'; dotId: ItemId }
  /**
   * The dot dropped onto an axis: `axis: 'x'` is (dot x, 0) on the x-axis (the vertical drop),
   * `axis: 'y'` is (0, dot y). Falls back to the nearest range edge when 0 is outside the range,
   * like the dot's projection guides.
   */
  | { kind: 'graphDotFoot'; dotId: ItemId; axis: 'x' | 'y' }
  /** Centre (default) or an edge / corner of a text line, shape, image or axes. */
  | { kind: 'object'; itemId: ItemId; edge?: ManimDirection | 'center' };

/** A connector drawn as the tangent at a graph dot (see {@link ShapeEndpoints.tangent}). */
export interface ShapeTangent {
  /** Length of the drawn segment in Manim units, centred on the dot. */
  length: number;
  /**
   * Function plot whose slope is used. Unset: the plot the dot is attached to, else the one plot
   * its Move-along-graph clips follow.
   */
  plotId?: ItemId;
}

/** Both ends of a connector line / arrow. */
export interface ShapeEndpoints {
  start: ShapeAnchor;
  end: ShapeAnchor;
  /**
   * Lengthen the line past both ends by this many Manim units, so it reads as the line through
   * the two points (a secant). Unset or 0 = just the segment.
   */
  extend?: number;
  /**
   * Draw the tangent at `start` (a `graphDot` anchor) instead: a segment of `length` centred on
   * the dot along the plot's slope there, redrawn every frame. `end` is ignored (kept equal to
   * `start`).
   */
  tangent?: ShapeTangent | null;
  /** Equal-length tick marks across the middle of the line (geometry): 1–3; unset or 0 = none. */
  ticks?: number;
}

/**
 * An angle marked at `vertex` between the rays to `from` and `to` (geometry), redrawn every frame
 * like a connector: an arc of `radius`, or a small square for a right angle.
 */
export interface ShapeAngleMark {
  vertex: ShapeAnchor;
  from: ShapeAnchor;
  to: ShapeAnchor;
  /** Manim units. */
  radius: number;
  /** 'arc' always, 'right' a square, 'auto' (default) a square when the angle is 90° (±0.5°). */
  mark?: 'arc' | 'right' | 'auto';
}

/** Primitive shape: circle, rectangle, arrow, line, or polyline; positioned like other scene objects. */
export interface ShapeItem extends SceneItemBase {
  /**
   * Line / arrow only: when set, the ends follow these anchors every frame (a "connector") and
   * `x`/`y`/`endX`/`endY`/`rotationDeg`/`scale`/`posSteps` are ignored for drawing. Unset = a
   * normal static shape.
   */
  endpoints?: ShapeEndpoints | null;
  /**
   * Polyline only: when set, the shape is an angle mark whose points follow these anchors every
   * frame; `points`, `x`/`y` and transforms are ignored for drawing. Unset = a normal polyline.
   */
  angle?: ShapeAngleMark | null;
  kind: 'shape';
  shapeType: ShapeKind;
  /** Degrees, CCW; applied in Manim after move_to. */
  rotationDeg: number;
  /** Circle radius (Manim units). */
  radius: number;
  /** Rectangle width / height (Manim units). */
  width: number;
  height: number;
  /** Arrow or line: vector from tail to tip in local space before rotation/scale. */
  endX: number;
  endY: number;
  /** Polyline: ordered local points relative to the shape anchor. */
  points: ShapePoint[];
  /** Polyline: arrowhead at the first vertex. */
  tailArrow: boolean;
  /** Polyline: arrowhead at the last vertex. */
  headArrow: boolean;
  strokeColor: string;
  strokeWidth: number;
  /** Fill color; null = no fill (stroke only). */
  fillColor: string | null;
  fillOpacity: number;
  introStyle: 'create' | 'fade_in';
  /** Rectangle: rounded corners of this radius (Manim units; `RoundedRectangle`). Unset or 0 = sharp. */
  cornerRadius?: number;
  /** Regular polygon: number of sides (3–12); default 6. */
  sides?: number;
  /** Outline style; unset = solid. */
  lineStyle?: ShapeLineStyle;
  /** Arc / sector: where the arc starts, degrees counter-clockwise from +x (Manim). Default 0. */
  startAngleDeg?: number;
  /** Arc / sector: how far it turns, degrees (positive = counter-clockwise). Default 90. */
  angleDeg?: number;
  /** Sector / annulus: inner radius (sector default 0, annulus default half the radius). */
  innerRadius?: number;
  /** Curved arrow: how far the arc turns between the ends, degrees (positive bulges to the right of start → end). Default 60. */
  arcAngleDeg?: number;
  /** Brace: text at the brace's tip (Hebrew + math, like a text line); empty = no label. */
  braceLabel?: string;
  /** Brace: label font size (Manim `font_size`). Default 32. */
  braceLabelSize?: number;
}

/**
 * Still picture imported from disk (PNG/JPG/GIF; GIF shows its first frame).
 * `width`/`height` are Manim scene units before `scale`; `srcUrl` is a live
 * `blob:`/`http(s):` URL while editing and becomes `assets/textures/...` in `.mtproj`.
 */
export interface ImageItem extends SceneItemBase {
  kind: 'image';
  /** Live display URL (`blob:`/`http(s):`) or virtual bundle path (`assets/textures/...`). */
  srcUrl: string;
  /** Pinned bundle path (set on `.mtproj` save/open); wins over `srcUrl` for export. */
  assetRelPath?: string;
  /** Original file name (for labels and stable bundle paths). */
  fileName: string;
  /** MIME type at import (e.g. `image/png`). */
  mimeType: string;
  /** Intrinsic size in Manim units, before `scale`. */
  width: number;
  /** Intrinsic size in Manim units, before `scale`. */
  height: number;
  /** Opacity in `[0, 1]` (Manim `set_opacity`, Konva `opacity`). */
  opacity: number;
  /** Degrees, CCW in Manim; canvas shows the same value as Konva CW rotation. */
  rotationDeg: number;
}

export interface TextLineItem extends SceneItemBase {
  kind: 'textLine';
  /** Gap used by editor-only text snapping, in Manim units. Defaults to 0.3. */
  snapBuffer?: number;
  raw: string;
  /** Hebrew font (and the default English font). */
  font: string;
  fontSize: number;
  /**
   * Line direction. Omitted = `rtl`: plain text is Hebrew, English is marked `\en{…}`.
   * `ltr`: plain text is English, Hebrew is marked `\he{…}`.
   */
  baseDir?: TextBaseDir;
  /**
   * Font for English text. Omitted = same as `font`. `Latin Modern Roman` = LaTeX default
   * (no override; matches the math).
   */
  englishFont?: string;
  animStyle?: AnimStyle;
  /** When animStyle is `transform`, maps segments from `sourceLineId` into this line. */
  transformConfig?: TransformMapping | null;
  segments: SegmentStyle[];
  measure: MeasureResult | null;
  measureError: string | null;
  previewDataUrl: string | null;
  /** Per-submobject boxes from measure server (same index as exported `line[i]`). */
  segmentMeasures: SegmentLocalBox[] | null;
  /** Nested math-segment boxes from measure server (same indices as export `line[s][c]`). */
  mathChildMeasures: MathChildLocalBox[] | null;
}

/** Matrix brackets (export: `HebrewMatrix(bracket=...)`). */
export type MatrixBracket = 'square' | 'round' | 'curly' | 'bars' | 'double_bars' | 'none';

/** Column alignment of every matrix column. */
export type MatrixAlign = 'center' | 'left' | 'right';

/**
 * How a matrix appears: `write` all at once, `fade_in`, or brackets first and then the entries
 * `rows` / `columns` / `entries` one after another.
 */
export type MatrixIntroStyle = 'write' | 'fade_in' | 'rows' | 'columns' | 'entries';

/** One matrix entry, 0-based (export: `matrix.get_entry(row, col)`). */
export interface MatrixCell {
  row: number;
  col: number;
}

export interface MatrixCellColor extends MatrixCell {
  /** CSS hex. */
  color: string;
}

/** Ink box of one entry, with the matrix centred at the origin (Manim units). */
export interface MatrixCellBox extends MatrixCell {
  cx: number;
  cy: number;
  w: number;
  h: number;
}

/** Measure-server geometry of a matrix (same fields as a text line's ink geometry). */
export interface MatrixMeasure {
  width: number;
  height: number;
  widthInk: number;
  heightInk: number;
  offsetInkX: number;
  offsetInkY: number;
  inkLeftX: number;
  inkRightX: number;
  inkTopY: number;
  inkBottomY: number;
  /** Non-empty entries only. */
  cells: MatrixCellBox[];
  leftBracket: SegmentLocalBox | null;
  rightBracket: SegmentLocalBox | null;
  bar: SegmentLocalBox | null;
}

/**
 * What a matrix step does (export: `MatrixStep`): swap two rows, multiply a row by a factor, add a
 * multiple of one row to another, change entries by hand, or transpose.
 */
export type MatrixStepOp = 'swap_rows' | 'scale_row' | 'add_row' | 'edit' | 'transpose';

/**
 * One step of a matrix (a `target_animation` clip with `mode: 'matrix_step'`): the matrix turns
 * into its next state. The result is worked out from the operation and the state before, unless
 * `entries` holds a result typed by hand.
 */
export interface MatrixStepSpec {
  op: MatrixStepOp;
  /** 0-based. `swap_rows`: one of the rows; `scale_row`: the row scaled; `add_row`: the row that changes. */
  row: number;
  /** 0-based. `swap_rows`: the other row; `add_row`: the row whose multiple is added. */
  otherRow: number;
  /** `scale_row` / `add_row` multiplier as LaTeX: `-2`, `\frac{1}{3}`, `0.5`, `k`. */
  factor: string;
  /** The result typed by hand (always for `edit`); unset = worked out from the operation. */
  entries?: string[][] | null;
  /** The entries before the step when `entries` was typed, to tell when they changed since. */
  basis?: string[][] | null;
  /** Measure-server geometry and preview of the result (like a matrix's own). */
  measure: MatrixMeasure | null;
  measureError?: string | null;
  previewDataUrl: string | null;
  measureKey?: string | null;
}

/**
 * A matrix of LaTeX math entries, typeset by LaTeX in one piece (export: `HebrewMatrix`), whose
 * entries can be coloured, blinked, boxed or crossed out one by one.
 */
export interface MatrixItem extends SceneItemBase {
  kind: 'matrix';
  /** Rows of LaTeX math without `$`, every row the same length (1–12 × 1–12); `''` = empty entry. */
  entries: string[][];
  bracket: MatrixBracket;
  align: MatrixAlign;
  /** Augmented matrix: a vertical bar after this many columns. Unset / null = none. */
  augmentCol?: number | null;
  /** Row height multiplier (LaTeX `\arraystretch`); 1 = LaTeX default. */
  rowSpacing: number;
  /** Column gap multiplier (LaTeX `\arraycolsep`); 1 = LaTeX default. */
  colSpacing: number;
  fontSize: number;
  /** Colour of the brackets, bar and every entry without its own colour. */
  color: string;
  /** Entries with their own colour. */
  cellColors?: MatrixCellColor[];
  introStyle: MatrixIntroStyle;
  /** Geometry from the measure server; null until measured. */
  measure: MatrixMeasure | null;
  measureError: string | null;
  previewDataUrl: string | null;
  /** {@link matrixMeasureKey} of the fields `measure` was made from (stale when it differs). */
  measureKey?: string | null;
}

export interface GraphFunction {
  id: ItemId;
  jsExpr: string;
  pyExpr: string;
  color: string;
  label: string;
}

export interface GraphDot {
  id: ItemId;
  dx: number;
  dy: number;
  color: string;
  radius: number;
  label: string;
  labelDir: ManimDirection;
  /** Show the currently resolved graph coordinates; defaults to false. */
  showCoordinates?: boolean;
  /** Show projections to visible axes/range boundaries; defaults to false. */
  showProjectionGuides?: boolean;
  /** Persistent graph-space source; free attachments use the legacy dx/dy coordinates. */
  attachment?: GraphDotAttachment;
  /** Fixed-label HebrewMathLine font size; V44 default 18. */
  labelFontSize?: number;
  /** Fixed-label color; V44 default #ffffff. */
  labelColor?: string;
  /** Fixed-label gap from dot edge in graph/Manim units; V44 default 0.15. */
  labelSpacing?: number;
  /** Coordinate-label HebrewMathLine font size; V44 default 18. */
  coordinateFontSize?: number;
  /** Coordinate-label color; V44 default #e2e8f0. */
  coordinateColor?: string;
  /** Coordinate-label direction; unset uses a direction opposite the fixed label. */
  coordinateDir?: ManimDirection;
  /** Coordinate-label gap in graph/Manim units; V44 default 0.15. */
  coordinateSpacing?: number;
  /** Decimal places for live coordinate labels, clamped to [0, 6]; V44 default 2. */
  coordinatePrecision?: number;
  /**
   * Text of the live label instead of "(x, y)", e.g. `"f(x) = {y}"` or `"\text{slope} = {slope}"`.
   * `{x}`, `{y}` and `{slope}` (dy/dx of the plot the dot is on) are filled in every frame; the
   * rest is fixed text, typeset as math unless it has `$` or Hebrew. Unset = "(x, y)".
   * `{t}` is the curve parameter of a dot on a parametric curve (the actual, eased t of its
   * motion, not scene time); it shows `?` when the dot has no parameter.
   */
  valueTemplate?: string;
  /** Trail left behind as the dot moves (Manim `TracedPath`). Unset = no trail. */
  trace?: GraphDotTrace | null;
}

/** A graph dot's trail. */
export interface GraphDotTrace {
  /** Stroke colour; unset = the dot's colour. */
  color?: string;
  /** Manim stroke width; default 3. */
  width?: number;
  /**
   * Keep only the last this-many seconds of the trail, fading towards its tail (a comet). Unset
   * or 0 = the whole path stays.
   */
  fadeSeconds?: number | null;
}

export type GraphDotAttachment =
  | { kind: 'free' }
  | { kind: 'function'; graphPlotId: ItemId; x: number }
  | { kind: 'parametric'; graphCurveId: ItemId; t: number };

/** Seed (x0, y0) for ODE streamline γ′ = F(γ) in graph coordinates. */
export interface GraphStreamPoint {
  id: ItemId;
  x: number;
  y: number;
}

export type GraphFieldMode = 'none' | 'vector' | 'slope';

export type GraphFieldColormap = 'viridis' | 'plasma' | 'inferno' | 'magma';

/** Manim axis `tip_shape` class passed through `axis_config` (omit or `default` = Manim default). */
export type AxesTipShape =
  | 'default'
  | 'ArrowTriangleTip'
  | 'StealthTip'
  | 'ArrowSquareTip';

/** Manim ink bbox for a rasterized axes preview (measure server `/api/preview_axes`). */
export interface AxisPreviewBounds {
  left: number;
  right: number;
  top: number;
  bottom: number;
  offsetInkX: number;
  offsetInkY: number;
  /** `/api/preview_axes` v1 transform; absent/old versions require vector fallback. */
  metadataVersion?: number;
  originX?: number;
  originY?: number;
  xUnitX?: number;
  xUnitY?: number;
  yUnitX?: number;
  yUnitY?: number;
  coordLeft?: number;
  coordRight?: number;
  coordTop?: number;
  coordBottom?: number;
}

/** Which axes of an `AxesItem` are drawn: both, or a single rail (x-only / y-only). */
export type AxisVisibility = 'both' | 'x' | 'y';

/** Coordinate axes only; plots/dots/fields are separate items referencing `id` via `axesId`. */
export interface AxesItem extends SceneItemBase {
  kind: 'axes';
  xRange: [number, number, number];
  yRange: [number, number, number];
  xLabel: string;
  yLabel: string;
  includeNumbers: boolean;
  /** Tips on both axes; each axis's `xTip` / `yTip` overrides it when set. */
  includeTip: boolean;
  /**
   * Which axis is drawn (v49; absent = `both`). A hidden axis keeps its range and coordinate
   * basis but draws no shaft, ticks, tip, numbers or label; its settings stay as they are.
   */
  axisVisibility?: AxisVisibility;
  /** Ticks on the x axis (v49; absent = on). Numbers stay at their places without ticks. */
  xTicks?: boolean;
  /** Ticks on the y axis (v49; absent = on). */
  yTicks?: boolean;
  /** Tip on the x axis; absent = `includeTip`. */
  xTip?: boolean;
  /** Tip on the y axis; absent = `includeTip`. */
  yTip?: boolean;
  /**
   * Manim scene units per graph unit along x / y (horizontal length = `(xMax-xMin)*scaleX`, etc.).
   * Legacy `scale` on `SceneItemBase` is kept in sync for compatibility (geometric mean of scaleX/Y).
   */
  scaleX: number;
  scaleY: number;
  /** Stroke color (`axis_config["stroke_color"]`); omit = Manim default. */
  axisColor?: string;
  /** Stroke width (`axis_config["stroke_width"]`); omit = Manim default. */
  axisStrokeWidth?: number;
  /** Tick length (`axis_config["tick_size"]`); omit = Manim default. */
  tickLength?: number;
  /** Tick stroke color, applied after axes construction; omit = axis/default color. */
  tickColor?: string;
  /** Tick stroke width, applied after axes construction; omit = axis/default stroke width. */
  tickStrokeWidth?: number;
  /** Decimal label color (`decimal_number_config["color"]`); omit = Manim default. */
  numberColor?: string;
  /** Decimal label font size (`decimal_number_config["font_size"]`); omit = Manim default. */
  numberFontSize?: number;
  tipShape?: AxesTipShape;
  /**
   * Axis arrow tip extent along the axis (Manim `NumberLine` `tip_height`).
   * Prefer this over legacy `tipLength`.
   */
  tipHeight?: number;
  /** Axis arrow tip width perpendicular to the axis (`tip_width`). */
  tipWidth?: number;
  /** Optional stroke width of the axis tip VMobject (applied after `Axes` construction). */
  tipStrokeWidth?: number;
  /** Optional tip fill opacity in `[0, 1]` (`set_fill` on the tip). */
  tipFillOpacity?: number;
  /**
   * Legacy: was emitted as `axis_config["tip_length"]` (not aligned with Manim `tip_height`).
   * Migrated to `tipHeight` in v31; omit in new data.
   */
  tipLength?: number;
  /** Client-only: data URL from measure server axes raster preview. */
  axisPreviewDataUrl?: string | null;
  /** Client-only: last preview error from measure server. */
  axisPreviewError?: string | null;
  /** Client-only: `axesPreviewVisualKey` when the preview PNG was produced. */
  axisPreviewHash?: string | null;
  /** Client-only: ink bounds in Manim units for placing the preview image. */
  axisPreviewBounds?: AxisPreviewBounds | null;
}

/** Update `scale` when editing per-axis scales (geometric mean, clamped). */
export function syncAxesLegacyScale(scaleX: number, scaleY: number): number {
  return Math.sqrt(Math.max(0.01, scaleX) * Math.max(0.01, scaleY));
}

/** One function plot on an existing axes. */
export interface GraphPlotItem extends SceneItemBase {
  kind: 'graphPlot';
  axesId: ItemId;
  fn: GraphFunction;
  /**
   * Optional interval in axes x-coordinates over which the curve is sampled.
   * `null` uses the full axes `xRange` (same as Manim default).
   */
  xDomain: [number, number] | null;
  /** Curve stroke width (exported as `plot_var.set_stroke(width=…)` after `Axes.plot`). */
  strokeWidth: number;
  /** Solid, dashed, or dotted; omit in legacy projects → solid. */
  lineStyle?: FunctionLineStyle;
}

/** Parametric curve γ(t) = (x(t), y(t)) on an existing axes (graph coordinates). */
export interface GraphParametricCurve {
  id: ItemId;
  jsXExpr: string;
  jsYExpr: string;
  pyXExpr: string;
  pyYExpr: string;
  color: string;
  label: string;
}

/** Parametric `(x(t), y(t))` curve on axes; sampled over `tDomain`. */
export interface GraphCurveItem extends SceneItemBase {
  kind: 'graphCurve';
  axesId: ItemId;
  curve: GraphParametricCurve;
  tDomain: [number, number];
  strokeWidth: number;
  /** Solid, dashed, or dotted; omit in legacy projects → solid. */
  lineStyle?: FunctionLineStyle;
}

/** One labeled dot on an existing axes. */
export interface GraphDotItem extends SceneItemBase {
  kind: 'graphDot';
  axesId: ItemId;
  dot: GraphDot;
}

/** 2D point in graph coordinates (axes data space). */
export interface GraphPoint2 {
  x: number;
  y: number;
}

/** Boundary curve for a graph area: existing plot clip or inline expression. */
export type GraphAreaCurveSource =
  | { sourceKind: 'plot'; plotId: ItemId }
  | { sourceKind: 'expr'; jsExpr: string; pyExpr: string };

/** Where a Riemann rectangle takes its height: left end, midpoint or right end. */
export type RiemannRule = 'left' | 'middle' | 'right';

/** Geometry + bounds for a filled region on an axes (exported after axes + plots are positioned). */
export type GraphAreaMode =
  | {
      /** Riemann sum: equal rectangles under a curve, one count after another over the clip. */
      areaKind: 'riemann';
      xMin: number;
      xMax: number;
      curve: GraphAreaCurveSource;
      rule: RiemannRule;
      /** Numbers of rectangles in order (e.g. [4, 8, 16, 32]); each replaces the previous. */
      counts: number[];
    }
  | {
      areaKind: 'underCurve';
      xMin: number;
      xMax: number;
      curve: GraphAreaCurveSource;
      /** When `curve` is expr: also `Create` the boundary plot in the play block. */
      showBoundaryPlot: boolean;
    }
  | {
      areaKind: 'betweenCurves';
      xMin: number;
      xMax: number;
      lower: GraphAreaCurveSource;
      upper: GraphAreaCurveSource;
      /** When any side is expr: `Create` those boundary plots in the play block. */
      showBoundaryPlot: boolean;
    }
  | {
      areaKind: 'parallelogramFour';
      corners: [GraphPoint2, GraphPoint2, GraphPoint2, GraphPoint2];
    }
  | {
      areaKind: 'parallelogramVec';
      ox: number;
      oy: number;
      ux: number;
      uy: number;
      vx: number;
      vy: number;
    }
  | {
      areaKind: 'disk';
      cx: number;
      cy: number;
      /** Radius in graph x-units (horizontal axis scale → scene units; vertical via separate sample). */
      radius: number;
    };

/**
 * How a graph area enters over its clip: fade in, sweep across from the left or the right edge
 * of its interval, or rise from its lower boundary (the x-axis for an area under a curve) up to
 * the curve. Sweeps and rise apply to areas under / between curves; other areas fade.
 */
export type GraphAreaIntroStyle = 'fade_in' | 'sweep_right' | 'sweep_left' | 'rise';

/** Filled region on an axes: under/between curves, parallelogram, or ellipse from graph disk. */
export interface GraphAreaItem extends SceneItemBase {
  kind: 'graphArea';
  axesId: ItemId;
  mode: GraphAreaMode;
  fillColor: string;
  fillOpacity: number;
  strokeColor: string;
  /** 0 = no stroke (polygon / ellipse only; `get_area` uses fill only). */
  strokeWidth: number;
  /** Entrance; omitted (older projects) = `fade_in`. */
  introStyle?: GraphAreaIntroStyle;
}

// ── Function series (family of curves f(n, x)) ──

/** Playback mode for a function series animation. */
export type FunctionSeriesMode = 'accumulation' | 'replacement';

/**
 * Geometry mode: each curve is either the individual term f(n, x) or the partial sum
 * S_k(x) = Σ_{n=nMin}^{k} f(n, x). Optional on disk: legacy scenes load as 'individual'.
 */
export type FunctionSeriesDisplayMode = 'individual' | 'partialSum';

/** Line-style for a rendered curve in a function series. */
export type FunctionLineStyle = 'solid' | 'dashed' | 'dotted';

/** Per-n style / timing overrides (missing fields fall back to `defaults`). */
export interface FunctionSeriesPerN {
  color?: string;
  strokeWidth?: number;
  lineStyle?: FunctionLineStyle;
  animDuration?: number;
  waitAfter?: number;
}

/** Apply-to-all defaults for a function series (every field required). */
export interface FunctionSeriesDefaults {
  color: string;
  strokeWidth: number;
  lineStyle: FunctionLineStyle;
  animDuration: number;
  waitAfter: number;
}

/**
 * Family of curves y = f(n, x) drawn on existing axes for integer n in [nMin, nMax].
 * Playback mode determines whether curves accumulate (Create each) or replace one another
 * (Create the first, then ReplacementTransform into each next).
 *
 * `perN` is a retention dictionary keyed by the integer n (stringified) — shrinking the
 * range does NOT delete entries, so expanding later restores prior per-index styling.
 */
export interface GraphFunctionSeriesItem extends SceneItemBase {
  kind: 'graphFunctionSeries';
  axesId: ItemId;
  jsExpr: string;
  pyExpr: string;
  nMin: number;
  nMax: number;
  mode: FunctionSeriesMode;
  /**
   * When 'partialSum', each rendered curve is S_k(x) = Σ_{n=nMin}^{k} f(n, x); with
   * `mode='replacement'` this produces the Transform/Morph convergence animation
   * (e.g. Taylor / Fourier partial sums). Optional so existing saved scenes default
   * to the legacy 'individual' behavior.
   */
  displayMode?: FunctionSeriesDisplayMode;
  xDomain: [number, number] | null;
  defaults: FunctionSeriesDefaults;
  perN: Record<string, FunctionSeriesPerN>;
  /** Transient (recomputed in store); per-n validation messages keyed by n (stringified). */
  perNErrors?: Record<string, string>;
  /** Top-level validation error (e.g. nMin >= nMax, syntax, range too large). */
  topLevelError?: string | null;
  /** Show the current index as one `n = k` label at the top right of the axes (v49; default false). */
  showIndexLabel?: boolean;
}

// ── Point sequence (indexed points (x(n), y(n)) on axes) ──

/** Per-n style / timing overrides for a point sequence. */
export interface PointSequencePerN {
  color?: string;
  pointRadius?: number;
  animDuration?: number;
  waitAfter?: number;
}

/** Defaults for every index in a point sequence. */
export interface PointSequenceDefaults {
  color: string;
  /** Dot radius in scene units (Manim `Dot` radius). */
  pointRadius: number;
  animDuration: number;
  waitAfter: number;
}

/**
 * Sequence of points (x(n), y(n)) in graph coordinates for integer n in [nMin, nMax].
 * Accumulation keeps all dots; replacement fades out the previous dot then fades in the next.
 */
export interface GraphPointSequenceItem extends SceneItemBase {
  kind: 'graphPointSequence';
  axesId: ItemId;
  jsXExpr: string;
  jsYExpr: string;
  pyXExpr: string;
  pyYExpr: string;
  nMin: number;
  nMax: number;
  mode: FunctionSeriesMode;
  defaults: PointSequenceDefaults;
  perN: Record<string, PointSequencePerN>;
  perNErrors?: Record<string, string>;
  topLevelError?: string | null;
}

/** Resolve per-n fields with defaults for a point sequence. */
export function resolvePointSequenceN(
  item: GraphPointSequenceItem,
  n: number,
): PointSequenceDefaults {
  const override = item.perN[String(n)] ?? {};
  const d = item.defaults;
  return {
    color: override.color ?? d.color,
    pointRadius: override.pointRadius ?? d.pointRadius,
    animDuration: override.animDuration ?? d.animDuration,
    waitAfter: override.waitAfter ?? d.waitAfter,
  };
}

/** Same index rules as function series: nMin..nMax inclusive; empty if invalid. */
export function pointSequenceIndices(item: GraphPointSequenceItem): number[] {
  if (!Number.isFinite(item.nMin) || !Number.isFinite(item.nMax)) return [];
  const lo = Math.trunc(item.nMin);
  const hi = Math.trunc(item.nMax);
  if (lo >= hi) return [];
  const out: number[] = [];
  for (let n = lo; n <= hi; n++) out.push(n);
  return out;
}

export function pointSequenceChildStartOffset(
  item: GraphPointSequenceItem,
  n: number,
): number {
  const list = pointSequenceIndices(item);
  let t = 0;
  for (const k of list) {
    if (k === n) return t;
    const r = resolvePointSequenceN(item, k);
    t += Math.max(0, r.animDuration) + Math.max(0, r.waitAfter);
  }
  return t;
}

export function pointSequenceTotalDuration(item: GraphPointSequenceItem): number {
  const list = pointSequenceIndices(item);
  let dur = 0;
  const last = list[list.length - 1];
  for (const k of list) {
    const r = resolvePointSequenceN(item, k);
    dur += Math.max(0, r.animDuration);
    if (k !== last) dur += Math.max(0, r.waitAfter);
  }
  return dur;
}

export function pointSequenceHasErrors(item: GraphPointSequenceItem): boolean {
  if (item.topLevelError) return true;
  if (!item.perNErrors) return false;
  for (const v of Object.values(item.perNErrors)) {
    if (v) return true;
  }
  return false;
}

/** Plot/curve line style; legacy omit → solid. */
export function resolveGraphOverlayLineStyle(
  lineStyle: FunctionLineStyle | undefined,
): FunctionLineStyle {
  return lineStyle ?? 'solid';
}

/** Effective display mode; legacy items with no `displayMode` render as 'individual'. */
export function resolveFunctionSeriesDisplayMode(
  item: GraphFunctionSeriesItem,
): FunctionSeriesDisplayMode {
  return item.displayMode ?? 'individual';
}

/** Resolve per-n fields with defaults. */
export function resolveFunctionSeriesN(
  item: GraphFunctionSeriesItem,
  n: number,
): Required<FunctionSeriesPerN> {
  const override = item.perN[String(n)] ?? {};
  const d = item.defaults;
  return {
    color: override.color ?? d.color,
    strokeWidth: override.strokeWidth ?? d.strokeWidth,
    lineStyle: override.lineStyle ?? d.lineStyle,
    animDuration: override.animDuration ?? d.animDuration,
    waitAfter: override.waitAfter ?? d.waitAfter,
  };
}

/** Deterministic list of integer n from nMin..nMax (inclusive). Empty if invalid. */
export function functionSeriesIndices(item: GraphFunctionSeriesItem): number[] {
  if (!Number.isFinite(item.nMin) || !Number.isFinite(item.nMax)) return [];
  const lo = Math.trunc(item.nMin);
  const hi = Math.trunc(item.nMax);
  if (lo >= hi) return [];
  const out: number[] = [];
  for (let n = lo; n <= hi; n++) out.push(n);
  return out;
}

/** Cumulative offset (relative to item start) at which curve for index n begins its Create. */
export function functionSeriesChildStartOffset(
  item: GraphFunctionSeriesItem,
  n: number,
): number {
  const list = functionSeriesIndices(item);
  let t = 0;
  for (const k of list) {
    if (k === n) return t;
    const r = resolveFunctionSeriesN(item, k);
    t += Math.max(0, r.animDuration) + Math.max(0, r.waitAfter);
  }
  return t;
}

/** Total runtime of a function series (sum of per-n anim + wait). */
export function functionSeriesTotalDuration(
  item: GraphFunctionSeriesItem,
): number {
  const list = functionSeriesIndices(item);
  let t = 0;
  const last = list[list.length - 1];
  for (const k of list) {
    const r = resolveFunctionSeriesN(item, k);
    t += Math.max(0, r.animDuration);
    if (k !== last) t += Math.max(0, r.waitAfter);
  }
  return t;
}

/** True when the item has any per-n error or a top-level error. */
export function functionSeriesHasErrors(
  item: GraphFunctionSeriesItem,
): boolean {
  if (item.topLevelError) return true;
  if (!item.perNErrors) return false;
  for (const v of Object.values(item.perNErrors)) {
    if (v) return true;
  }
  return false;
}

/**
 * Default arrow-shaft / slope-tick stroke width in pixels. Shared between the
 * Konva preview and the emitted `ArrowVectorField.set_stroke(width=...)` so
 * existing projects migrated forward keep a consistent look.
 */
export const DEFAULT_FIELD_ARROW_STROKE_WIDTH = 4;

/** Vector or slope field (+ optional streamlines) on an existing axes. */
export interface GraphFieldItem extends SceneItemBase {
  kind: 'graphField';
  axesId: ItemId;
  fieldMode: GraphFieldMode;
  pyExprSlope: string;
  jsExprSlope: string;
  slopeArrowLength: number;
  pyExprP: string;
  pyExprQ: string;
  jsExprP: string;
  jsExprQ: string;
  fieldGridStep: number;
  fieldColormap: GraphFieldColormap;
  colorSchemeMin: number;
  colorSchemeMax: number;
  /**
   * Stroke width of each arrow shaft / slope tick, in pixels. Fed directly
   * into Konva preview (`strokeWidth`) and emitted as `set_stroke(width=...)`
   * on the ArrowVectorField after `fit_to_coordinate_system` so the video
   * and preview agree. Defaults via factory/migration to {@link DEFAULT_FIELD_ARROW_STROKE_WIDTH}.
   */
  arrowStrokeWidth: number;
  /**
   * Vector mode only (v49; default false): draw every arrow with one length per axes, showing
   * direction only (`graphFieldArrowLength`). Colour still follows the true magnitude and
   * streamlines still follow the true field.
   */
  directionOnly?: boolean;
  streamPoints: GraphStreamPoint[];
  streamPlacementActive?: boolean;
  streamDt: number;
  streamVirtualTime: number;
}

export type SceneItem =
  | TextLineItem
  | AxesItem
  | GraphPlotItem
  | GraphCurveItem
  | GraphDotItem
  | GraphFieldItem
  | GraphFunctionSeriesItem
  | GraphPointSequenceItem
  | GraphAreaItem
  | ShapeItem
  | ImageItem
  | MatrixItem
  | ExitAnimationItem
  | BlinkAnimationItem
  | TargetAnimationItem
  | CameraMoveItem
  | SurroundingRectItem;

/** True for visual items present from scene start via `visibleAtSceneStart` (not exit clips). */
export function isVisibleAtSceneStartItem(item: SceneItem): boolean {
  if (
    item.kind === 'exit_animation' ||
    item.kind === 'blink_animation' ||
    item.kind === 'target_animation' ||
    item.kind === 'camera_move'
  ) {
    return false;
  }
  return item.visibleAtSceneStart === true;
}

// ── Project file ──

export interface SceneDefaults {
  font: string;
  fontSize: number;
  mathColor: string;
  exportNamePrefix: string;
  /** Shown in UI; full-file export uses a sanitized Python class name (see pythonIdent.safeSceneClassName). */
  sceneName: string;
  /** Default fade-in/out (ms) applied at narration cut boundaries when exporting with mixdown. */
  audioCutFadeMs?: number;
  /** Free timeline markers (M), sorted by time; snap targets. v45 backfills `[]`. */
  timelineMarkers?: TimelineMarker[];
  /** Video format of the project (same in every scene). v46 backfills `'16:9'`. */
  videoFormat?: VideoFormat;
}

/** Output aspect ratio. The camera frame is 8 units tall; its width follows the ratio. */
export type VideoFormat = '16:9' | '9:16' | '1:1' | '4:5';

/** A point on the timeline the user marked (M during playback or recording). Seconds. */
export interface TimelineMarker {
  id: string;
  time: number;
  label?: string;
}

export interface MeasureConfig {
  url: string;
  enabled: boolean;
  includePreview: boolean;
}

/** One camera-sized cell in the sparse frame grid. */
export interface FrameDef {
  id: ItemId;
  col: number;
  row: number;
  label?: string;
}

export interface ProjectFile {
  version: number;
  savedAt: string;
  defaults: SceneDefaults;
  frames: FrameDef[];
  startFrameId: ItemId;
  items: SceneItem[];
  measureConfig: MeasureConfig;
  audioItems?: AudioTrackItem[];
  audioBed?: AudioBed;
}

/** One editable scene inside a multi-scene project (.mtproj state.json kind manim-timeline-project). */
export interface ProjectSceneFile {
  id: string;
  /** Tab label — may differ from `defaults.sceneName` (Manim class). */
  name: string;
  defaults: SceneDefaults;
  frames: FrameDef[];
  startFrameId: ItemId;
  items: SceneItem[];
  audioItems?: AudioTrackItem[];
  audioBed?: AudioBed;
}

export const MULTISCENE_PROJECT_KIND = 'manim-timeline-project' as const;

/** Multi-scene project file; persists multiple scene documents and shared measure config. */
export interface MultiSceneProjectFile {
  kind: typeof MULTISCENE_PROJECT_KIND;
  version: number;
  savedAt: string;
  measureConfig: MeasureConfig;
  activeSceneId: string;
  scenes: ProjectSceneFile[];
  /**
   * Copilot style notes for this project ("dots are yellow", "text lines 0.3 apart"), sent with
   * every Copilot request. Optional; older projects have none.
   */
  copilotNotes?: string[];
}

/** Union of persisted full-project shapes (legacy single scene or multi-scene). */
export type AnyDiskProjectFile = ProjectFile | MultiSceneProjectFile;

export function isMultiSceneProjectFile(v: unknown): v is MultiSceneProjectFile {
  if (!v || typeof v !== 'object') return false;
  const o = v as Record<string, unknown>;
  return (
    o.kind === MULTISCENE_PROJECT_KIND &&
    typeof o.version === 'number' &&
    typeof o.savedAt === 'string' &&
    o.measureConfig != null &&
    typeof o.measureConfig === 'object' &&
    typeof o.activeSceneId === 'string' &&
    Array.isArray(o.scenes) &&
    o.scenes.every(
      (s) =>
        s &&
        typeof s === 'object' &&
        typeof (s as ProjectSceneFile).id === 'string' &&
        typeof (s as ProjectSceneFile).name === 'string' &&
        typeof (s as ProjectSceneFile).defaults === 'object' &&
        Array.isArray((s as ProjectSceneFile).items),
    )
  );
}

/** Portable subset of a project for merge into another scene (not a full save file). */
export const PROJECT_FRAGMENT_KIND = 'manim-timeline-fragment' as const;

export interface ProjectFragmentFile {
  kind: typeof PROJECT_FRAGMENT_KIND;
  version: number;
  savedAt: string;
  frames?: FrameDef[];
  startFrameId?: ItemId;
  items: SceneItem[];
  audioItems?: AudioTrackItem[];
  audioBed?: AudioBed;
}

export function isProjectFragmentFile(v: unknown): v is ProjectFragmentFile {
  if (!v || typeof v !== 'object') return false;
  const o = v as Record<string, unknown>;
  return (
    o.kind === PROJECT_FRAGMENT_KIND &&
    typeof o.version === 'number' &&
    typeof o.savedAt === 'string' &&
    Array.isArray(o.items)
  );
}
