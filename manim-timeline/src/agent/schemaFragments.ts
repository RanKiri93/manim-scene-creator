/**
 * Schema pieces shared by the canonical envelope (`types.ts`, OpenAI / Anthropic) and the flat
 * Gemini schema (`providers/gemini.ts`), so new fields land in both at once. Only plain
 * `type` / `properties` / `items` / `enum` / `description` here: Gemini rejects the rest.
 */

const DIRECTIONS = ['UP', 'DOWN', 'LEFT', 'RIGHT', 'UL', 'UR', 'DL', 'DR'];

/** `graphDot.dot`: position, look, attachment to a plot/curve, and live annotations. */
export const GRAPH_DOT_SCHEMA = {
  type: 'object',
  description:
    'graphDot: the dot. To put it ON a function plot use attachment { kind: "function", graphPlotId, x } (y is computed); on a parametric curve use { kind: "parametric", graphCurveId, t }. Free dots use dx/dy (graph coordinates). On UPDATE send only the fields to change; the rest is kept.',
  properties: {
    dx: { type: 'number', description: 'Free dot: x in graph coordinates.' },
    dy: { type: 'number', description: 'Free dot: y in graph coordinates.' },
    color: { type: 'string' },
    radius: { type: 'number', description: 'Manim units; default 0.08.' },
    label: { type: 'string', description: 'Fixed label text (LaTeX math allowed, e.g. "$P$").' },
    labelDir: { type: 'string', enum: DIRECTIONS },
    attachment: {
      type: 'object',
      description: 'Where the dot sits. A Move-along-graph clip then moves it along that source.',
      properties: {
        kind: { type: 'string', enum: ['free', 'function', 'parametric'] },
        graphPlotId: { type: 'string', description: 'kind "function": graphPlot id on the same axes.' },
        x: { type: 'number', description: 'kind "function": x where the dot sits.' },
        graphCurveId: { type: 'string', description: 'kind "parametric": graphCurve id on the same axes.' },
        t: { type: 'number', description: 'kind "parametric": curve parameter where the dot sits.' },
      },
    },
    showCoordinates: { type: 'boolean', description: 'Live "(x, y)" label that follows the dot.' },
    showProjectionGuides: {
      type: 'boolean',
      description: 'Dashed guides from the dot to BOTH axes. For one guide only, use a connector line shape instead.',
    },
    labelFontSize: { type: 'number' },
    labelColor: { type: 'string' },
    labelSpacing: { type: 'number' },
    coordinateFontSize: { type: 'number' },
    coordinateColor: { type: 'string' },
    coordinateDir: { type: 'string', enum: DIRECTIONS },
    coordinateSpacing: { type: 'number' },
    coordinatePrecision: { type: 'integer', description: 'Decimals in the live coordinate label (0–6).' },
    trace: {
      type: 'object',
      description:
        'Trail left behind as the dot moves (Lissajous figures, orbits, phase portraits). {} = the whole path in the dot colour; fadeSeconds keeps only the last that many seconds, fading towards the tail; null removes it.',
      properties: {
        color: { type: 'string' },
        width: { type: 'number', description: 'Manim stroke width (default 3).' },
        fadeSeconds: { type: 'number', description: 'Seconds of trail kept; omit or 0 for the whole path.' },
      },
    },
    valueTemplate: {
      type: 'string',
      description:
        'With showCoordinates: text of the live label instead of "(x, y)". {x}, {y}, {slope} (dy/dx of the function plot the dot is on) and {t} are filled in every frame; the rest is fixed text, typeset as math unless it has $ or Hebrew. {t} is the curve parameter of a dot attached to a parametric curve (kind "parametric"), not the scene time and not x; it is an error on any other dot. Examples: "f(x) = {y}", "\\text{slope} = {slope}", "({x}, {y})", "t = {t}".',
    },
  },
} as const;

/** Row fields of a `target_animation` with `mode: "graphFollow"` (Move along graph). */
export const GRAPH_FOLLOW_ROW_PROPERTIES = {
  targetX: {
    type: 'number',
    description: 'target_animation mode "graphFollow": destination x (graph units) for a dot on a function plot.',
  },
  graphPlotId: {
    type: 'string',
    description: 'target_animation mode "graphFollow": the plot to follow when the dot is free (not attached).',
  },
  targetT: {
    type: 'number',
    description: 'target_animation mode "graphFollow": destination parameter for a dot attached to a parametric curve.',
  },
  graphCurveId: { type: 'string', description: 'target_animation mode "graphFollow": legacy parametric source id.' },
  easing: { type: 'string', enum: ['smooth', 'linear'], description: 'Graph-follow easing; default smooth.' },
  speed: { type: 'string', enum: ['parameter', 'constant'], description: 'Graph-follow pacing: "parameter" (default) steps evenly in x (or t), so steep parts run fast; "constant" keeps a steady on-screen speed along the curve.' },
} as const;

export const TARGET_ANIMATION_MODES = ['scale', 'color', 'move', 'path', 'rotate', 'graphFollow', 'matrix_step'] as const;

const SHAPE_ANCHOR_SCHEMA = {
  type: 'object',
  description:
    'One connector end. kind "graphDot" { dotId } follows a graph dot; "graphDotFoot" { dotId, axis: "x" | "y" } is the dot dropped onto the x-axis (vertical drop) or y-axis; "graphPoint" { axesId, x, y } is a fixed point in graph coordinates; "object" { itemId, edge? } is a text line / shape / image / axes centre or edge; "point" { x, y } is a fixed scene point.',
  properties: {
    kind: { type: 'string', enum: ['graphDot', 'graphDotFoot', 'graphPoint', 'object', 'point'] },
    dotId: { type: 'string' },
    axis: { type: 'string', enum: ['x', 'y'] },
    axesId: { type: 'string' },
    itemId: { type: 'string' },
    edge: { type: 'string', enum: ['center', 'UP', 'DOWN', 'LEFT', 'RIGHT', 'UL', 'UR', 'DL', 'DR'] },
    x: { type: 'number' },
    y: { type: 'number' },
  },
} as const;

/** Shape kind and outline style (shape items). */
export const SHAPE_PROPERTIES = {
  shapeType: {
    type: 'string',
    enum: ['circle', 'ellipse', 'rectangle', 'regularPolygon', 'polygon', 'arrow', 'line', 'polyline', 'arc', 'sector', 'annulus', 'doubleArrow', 'curvedArrow', 'brace'],
    description:
      'shape: which shape. ellipse uses width/height; regularPolygon uses sides + radius; polygon and polyline use points; arc and sector use radius, startAngleDeg, angleDeg (sector also innerRadius); annulus (a ring) uses radius and innerRadius. Arcs, sectors and rings are centred on x, y.',
  },
  startAngleDeg: { type: 'number', description: 'shape arc / sector: where it starts, degrees counter-clockwise from the +x direction (default 0).' },
  angleDeg: { type: 'number', description: 'shape arc / sector: how far it turns in degrees, positive = counter-clockwise (default 90).' },
  innerRadius: { type: 'number', description: 'shape sector / annulus: inner radius in Manim units (sector default 0 = a pie slice; annulus default half the radius).' },
  arcAngleDeg: { type: 'number', description: 'shape curvedArrow: how much the arc turns between its ends, degrees (default 60; positive bulges to the right of start → end, negative to the left).' },
  braceLabel: { type: 'string', description: 'shape brace: text at the brace tip, written like a text line (Hebrew, math in $...$).' },
  braceLabelSize: { type: 'number', description: 'shape brace: label font size (default 32).' },
  lineStyle: {
    type: 'string',
    enum: ['solid', 'dashed', 'dotted'],
    description:
      'Line style (default solid). Top-level for kind "shape" (its outline), "graphPlot" and "graphCurve". A graphFunctionSeries has no top-level lineStyle: use defaults.lineStyle for every curve, or perN[n].lineStyle for one n.',
  },
  sides: { type: 'integer', description: 'shape regularPolygon: number of sides, 3–12 (a flat edge at the bottom).' },
  cornerRadius: { type: 'number', description: 'shape rectangle: rounded corners, in Manim units (0 = square corners).' },
} as const;

/** `shape.endpoints` (line / arrow): ends that follow other things every frame ("connector"). */
export const SHAPE_ENDPOINTS_SCHEMA = {
  type: 'object',
  description:
    'shape with shapeType "line", "arrow", "doubleArrow", "curvedArrow" or "brace": make it a connector whose ends follow anchors every frame (preview and export). Position fields are then ignored. tangent, extend and ticks are for line and arrow only.',
  properties: {
    start: SHAPE_ANCHOR_SCHEMA,
    end: SHAPE_ANCHOR_SCHEMA,
    extend: {
      type: 'number',
      description:
        'Lengthen the line past both ends by this many Manim units, so it reads as the whole line through the two points (a secant). Omit or 0 for just the segment.',
    },
    ticks: {
      type: 'integer',
      description: 'Equal-length marks across the middle of the line (geometry): 1, 2 or 3. Give sides of equal length the same number.',
    },
    tangent: {
      type: 'object',
      description:
        'Draw the tangent at the graph dot in start (kind "graphDot") instead of a segment between two ends: centred on the dot, along the plot\'s slope there, redrawn every frame as the dot moves. end may be omitted.',
      properties: {
        length: { type: 'number', description: 'Drawn length in Manim units (about 2 reads well).' },
        plotId: {
          type: 'string',
          description: 'Function plot for the slope; omit to use the plot the dot is attached to or follows.',
        },
      },
    },
  },
} as const;

/** Optional `styleNote` on a reply: a project convention to remember (the user approves it). */
export const STYLE_NOTE_SCHEMA = {
  type: 'string',
  description:
    'Optional. When the user corrects the same kind of thing a second time, or says "from now on" / "always", one short imperative sentence to remember for this project (e.g. "Dots are yellow (#facc15)."). Omit otherwise. The user decides whether to save it.',
} as const;

/** `shape.angle` (polyline): an angle mark between three anchors (geometry). */
export const SHAPE_ANGLE_SCHEMA = {
  type: 'object',
  description:
    'Make the shape an angle mark (shapeType "polyline" or omit it): the angle at vertex between the rays to from and to, drawn as an arc of radius (or a small square at a right angle) and redrawn every frame as the points move. Position fields are ignored.',
  properties: {
    vertex: SHAPE_ANCHOR_SCHEMA,
    from: SHAPE_ANCHOR_SCHEMA,
    to: SHAPE_ANCHOR_SCHEMA,
    radius: { type: 'number', description: 'Arc radius in Manim units (default 0.4).' },
    mark: { type: 'string', enum: ['auto', 'arc', 'right'], description: '"auto" (default): a square when the angle is 90°, else an arc.' },
  },
} as const;

/** `graphField` properties (vector / slope fields with optional stream lines). */
export const GRAPH_FIELD_PROPERTIES = {
  fieldMode: {
    type: 'string',
    enum: ['vector', 'slope', 'none'],
    description:
      'For kind="graphField": "slope" visualizes a scalar slope field dy/dx = f(x, y) (use jsExprSlope/pyExprSlope); "vector" visualizes a planar vector field (P(x,y), Q(x,y)) (use jsExprP/pyExprP and jsExprQ/pyExprQ); "none" disables arrow rendering (streamlines only).',
  },
  jsExprSlope: {
    type: 'string',
    description:
      'For kind="graphField" with fieldMode="slope": JavaScript expression for dy/dx in terms of `x` and `y`. Example: "x - y" or "Math.sin(x) * y". Use "**" for power.',
  },
  pyExprSlope: {
    type: 'string',
    description:
      'For kind="graphField" with fieldMode="slope": NumPy expression for dy/dx in terms of `x` and `y`. Example: "x - y" or "np.sin(x) * y". Use "**" for power.',
  },
  slopeArrowLength: {
    type: 'number',
    description:
      'For kind="graphField" with fieldMode="slope": rendered length of each slope tick in graph units. Default 0.5.',
  },
  jsExprP: {
    type: 'string',
    description:
      'For kind="graphField" with fieldMode="vector": JavaScript expression for the x-component P(x, y). Example: "-y" or "Math.cos(x)". Use "**" for power.',
  },
  pyExprP: {
    type: 'string',
    description:
      'For kind="graphField" with fieldMode="vector": NumPy expression for the x-component P(x, y). Example: "-y" or "np.cos(x)". Use "**" for power.',
  },
  jsExprQ: {
    type: 'string',
    description:
      'For kind="graphField" with fieldMode="vector": JavaScript expression for the y-component Q(x, y). Example: "x" or "Math.sin(x) - y". Use "**" for power.',
  },
  pyExprQ: {
    type: 'string',
    description:
      'For kind="graphField" with fieldMode="vector": NumPy expression for the y-component Q(x, y). Example: "x" or "np.sin(x) - y". Use "**" for power.',
  },
  directionOnly: {
    type: 'boolean',
    description:
      'For kind="graphField" with fieldMode="vector": true draws every arrow the same length, showing only the direction (colour still follows the true length; stream lines are unchanged). Default false. No effect in slope or none mode.',
  },
  fieldGridStep: {
    type: 'number',
    description:
      'For kind="graphField": spacing (in graph units) between sampled arrows on the grid. Default 0.5. Smaller = denser field.',
  },
  fieldColormap: {
    type: 'string',
    enum: ['viridis', 'plasma', 'inferno', 'magma'],
    description:
      'For kind="graphField": colormap used to shade arrows by magnitude. Default "viridis".',
  },
  colorSchemeMin: {
    type: 'number',
    description:
      'For kind="graphField": magnitude mapped to the low end of the colormap. Default 0.',
  },
  colorSchemeMax: {
    type: 'number',
    description:
      'For kind="graphField": magnitude mapped to the high end of the colormap. Default 2.',
  },
  arrowStrokeWidth: {
    type: 'number',
    description:
      'For kind="graphField": stroke width in pixels of each arrow shaft / slope tick. Applied to both the canvas preview and the Manim ArrowVectorField via set_stroke(width=...). Default 4. Use ~1.5–2 for hairline arrows, ~6–8 for bold arrows.',
  },
  streamPoints: {
    type: 'array',
    description:
      'For kind="graphField": optional seed points { x, y } (graph coordinates) for stream lines. A line runs forward only (towards increasing x in a slope field) for streamVirtualTime; inspect_scene reports where it ends. Omit for a plain arrow field.',
    items: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        x: { type: 'number' },
        y: { type: 'number' },
      },
    },
  },
  streamDt: {
    type: 'number',
    description:
      'For kind="graphField": integration timestep for streamlines. Default 0.05.',
  },
  streamVirtualTime: {
    type: 'number',
    description:
      'For kind="graphField": total virtual time (seconds) integrated per streamline. Default 3.',
  },
} as const;

/**
 * Display options of axes (one-axis rails, ticks and tips per axis) and the function-series
 * index label. Flat scalars, shared by all four action paths.
 */
export const GRAPH_DISPLAY_PROPERTIES = {
  axisVisibility: {
    type: 'string',
    enum: ['both', 'x', 'y'],
    description:
      'For kind="axes": which axes are drawn. "both" (default); "x" draws only the x axis (a horizontal rail, e.g. a time line), "y" only the y axis. The hidden axis keeps its range, so set both xRange and yRange as usual; its ticks, tip, numbers and label are not drawn.',
  },
  xTicks: { type: 'boolean', description: 'For kind="axes": tick marks on the x axis (default true). Numbers can stay on with ticks off.' },
  yTicks: { type: 'boolean', description: 'For kind="axes": tick marks on the y axis (default true).' },
  xTip: {
    type: 'boolean',
    description:
      'For kind="axes": arrow tip on the x axis only. Omit to follow includeTip (default). An UPDATE that changes includeTip clears xTip and yTip unless it sets them too.',
  },
  yTip: { type: 'boolean', description: 'For kind="axes": arrow tip on the y axis only. Omit to follow includeTip (default).' },
  showIndexLabel: {
    type: 'boolean',
    description:
      'For kind="graphFunctionSeries": one "n = k" label inside the top-right corner of the axes showing the latest index whose curve has begun, held through waits (default false). Changing it does not change timing or per-n styles.',
  },
} as const;

const AREA_CURVE_SOURCE = {
  type: 'object',
  description: 'A boundary: { plotId } of a graphPlot on the same axes, or { jsExpr, pyExpr } in x.',
  properties: {
    plotId: { type: 'string' },
    jsExpr: { type: 'string', description: 'JavaScript in x, e.g. "x*x". Use "**" for power.' },
    pyExpr: { type: 'string', description: 'NumPy in x, e.g. "x**2".' },
  },
};

/** `graphArea` properties: the geometry goes under `area` (stored as the item's `mode`). */
export const GRAPH_AREA_PROPERTIES = {
  area: {
    type: 'object',
    description:
      'For kind="graphArea": the shaded region in graph coordinates. underCurve: xMin < xMax and curve (between the curve and y = 0). betweenCurves: xMin, xMax, lower, upper. riemann: xMin, xMax, curve, rule, counts (Riemann sums; the duration is split evenly between the counts). parallelogramFour: corners (4 points). parallelogramVec: corner ox, oy and edge vectors ux, uy, vx, vy. disk: cx, cy, radius. On UPDATE send only what changes; the rest is kept.',
    properties: {
      areaKind: { type: 'string', enum: ['underCurve', 'betweenCurves', 'riemann', 'parallelogramFour', 'parallelogramVec', 'disk'] },
      rule: { type: 'string', enum: ['left', 'middle', 'right'], description: 'riemann: where each rectangle takes its height.' },
      counts: { type: 'array', items: { type: 'integer' }, description: 'riemann: numbers of rectangles in order, each replacing the last, e.g. [4, 8, 16, 32] (1–200).' },
      xMin: { type: 'number' },
      xMax: { type: 'number' },
      curve: AREA_CURVE_SOURCE,
      lower: AREA_CURVE_SOURCE,
      upper: AREA_CURVE_SOURCE,
      showBoundaryPlot: { type: 'boolean', description: 'For expression boundaries: also draw the boundary curves.' },
      corners: { type: 'array', items: { type: 'object', properties: { x: { type: 'number' }, y: { type: 'number' } } } },
      ox: { type: 'number' }, oy: { type: 'number' }, ux: { type: 'number' }, uy: { type: 'number' }, vx: { type: 'number' }, vy: { type: 'number' },
      cx: { type: 'number' }, cy: { type: 'number' }, radius: { type: 'number' },
    },
  },
  fillColor: { type: 'string', description: 'For kind="graphArea": CSS hex fill. Default "#3b82f6".' },
  fillOpacity: { type: 'number', description: 'For kind="graphArea": 0–1. Default 0.35.' },
  strokeColor: { type: 'string', description: 'For kind="graphArea": outline colour (polygons and disks).' },
  strokeWidth: { type: 'number', description: 'For kind="graphArea": outline width; 0 = none (default).' },
  introStyle: {
    type: 'string',
    enum: ['fade_in', 'sweep_right', 'sweep_left', 'rise', 'write', 'rows', 'columns', 'entries'],
    description:
      'For kind="graphArea": how it enters over its duration. "sweep_right" fills from xMin to xMax (accumulating area), "sweep_left" from xMax back, "rise" grows from the axis (or the lower curve) up to the curve. Sweeps and rise apply to underCurve / betweenCurves; other areas fade. Default "fade_in". For kind="matrix": "write" (default), "fade_in", or brackets first and then "rows" / "columns" / "entries" one after another.',
  },
} as const;

/** Entries of a matrix (0-based row / col), e.g. one row, a block or a minor. */
export const MATRIX_CELLS_SCHEMA = {
  type: 'array',
  description:
    'Matrix entries, 0-based: [{ row, col }, ...]. On blink_animation / target_animation (color) rows and on a surroundingRect with exactly one matrix target: act on only these entries. Omit for the whole matrix.',
  items: { type: 'object', properties: { row: { type: 'integer' }, col: { type: 'integer' } } },
} as const;

/** The `step` of a target_animation row in mode "matrix_step" (row operations and the like). */
export const MATRIX_STEP_SCHEMA = {
  type: 'object',
  description:
    'target_animation mode "matrix_step" (exactly one row, targetId = a matrix): turns the matrix into its next state, animating only what changes. Rows count from 0 (row 0 is R_1). The result is worked out from the matrix before the step (exact for integers, decimals and fractions); give `entries` only for "edit" or to override it.',
  properties: {
    op: {
      type: 'string',
      enum: ['swap_rows', 'scale_row', 'add_row', 'edit', 'transpose'],
      description: 'swap_rows: rows `row` and `otherRow` trade places. scale_row: multiply `row` by `factor`. add_row: add `factor` × `otherRow` to `row`. edit: new `entries` (same size). transpose: rows become columns (drops an augment bar).',
    },
    row: { type: 'integer', description: 'swap_rows: one row; scale_row: the row multiplied; add_row: the row that changes (0-based).' },
    otherRow: { type: 'integer', description: 'swap_rows: the other row; add_row: the row whose multiple is added (0-based).' },
    factor: { type: 'string', description: 'scale_row / add_row: the multiplier as LaTeX, e.g. "-2", "\\frac{1}{3}", "0.5", "k".' },
    entries: {
      type: 'array',
      description: 'The whole matrix after the step, rows of LaTeX without $. Required for "edit"; otherwise omit (worked out).',
      items: { type: 'array', items: { type: 'string' } },
    },
  },
} as const;

/** `matrix` items, and the entry fields effect clips / highlights use on them. */
export const MATRIX_PROPERTIES = {
  entries: {
    type: 'array',
    description:
      'matrix: rows of LaTeX math entries WITHOUT $, every row the same length, 1-12 rows and columns; "" = a blank entry. Example [["1", "0"], ["0", "\\lambda"]].',
    items: { type: 'array', items: { type: 'string' } },
  },
  bracket: {
    type: 'string',
    enum: ['square', 'round', 'curly', 'bars', 'double_bars', 'none'],
    description: 'matrix: brackets. square [ ] (default), round ( ), curly { }, bars | | (determinant), double_bars (norm), none.',
  },
  align: { type: 'string', enum: ['center', 'left', 'right'], description: 'matrix: column alignment (default center).' },
  augmentCol: { type: 'integer', description: 'matrix: augmented matrix, a vertical bar after this many columns (e.g. 3 for [A | b] with 3 unknowns). Omit for none.' },
  rowSpacing: { type: 'number', description: 'matrix: row height multiplier, 1 = LaTeX default (0.5-4).' },
  colSpacing: { type: 'number', description: 'matrix: column gap multiplier, 1 = LaTeX default (0.2-8).' },
  fontSize: { type: 'number', description: 'textLine / matrix: font size (default 36).' },
  color: { type: 'string', description: 'matrix: colour of the brackets, bar and entries without their own colour. surroundingRect: outline colour.' },
  cellColors: {
    type: 'array',
    description: 'matrix: entries with their own colour: [{ row, col, color }].',
    items: { type: 'object', properties: { row: { type: 'integer' }, col: { type: 'integer' }, color: { type: 'string' } } },
  },
  cells: MATRIX_CELLS_SCHEMA,
  mark: {
    type: 'string',
    enum: ['box', 'strike'],
    description:
      'surroundingRect on one matrix: "box" (default) draws a rectangle around `cells`; "strike" crosses them out (a line through each complete row and column, a slash through any other entry), e.g. row i + column j for the minor M_ij.',
  },
} as const;

/** textLine entrance: `animStyle` and, for equation steps, the line it morphs from. */
export const TEXT_ANIM_PROPERTIES = {
  animStyle: {
    type: 'string',
    enum: ['write', 'fade_in', 'transform'],
    description: 'textLine: how the line enters. "transform" morphs an earlier line into this one (set transformConfig). Default "write".',
  },
  transformConfig: {
    type: 'object',
    description:
      'textLine with animStyle "transform": the line it morphs from. mode "segments" moves paired pieces (pairs: from = source segment index, to = this line\'s segment index; unpaired source pieces fade out or stay, unpaired new pieces fade or write in); mode "whole" morphs the whole line. The source line disappears when the morph ends.',
    properties: {
      sourceLineId: { type: 'string', description: 'The earlier textLine this one morphs from.' },
      mode: { type: 'string', enum: ['segments', 'whole'] },
      pairs: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            from: { type: 'integer', description: 'Segment index on the source line.' },
            to: { type: 'integer', description: 'Segment index on this line.' },
          },
        },
      },
      unmappedSourceBehavior: { type: 'string', enum: ['fade_out', 'leave'] },
      unmappedTargetBehavior: { type: 'string', enum: ['fade_in', 'write'] },
    },
  },
} as const;

const POS_STEP_SCHEMA = {
  type: 'object',
  description:
    'One layout step, applied in order in the item\'s own frame: { kind: "to_edge", edge, buff }, { kind: "next_to", refKind: "line" | "axes" | "shape", refId, dir, buff, alignedEdge? }, { kind: "shift", dx, dy }, { kind: "set_x", x }, { kind: "set_y", y }, or { kind: "absolute" } (x, y fields; almost never).',
  properties: {
    kind: { type: 'string', enum: ['to_edge', 'next_to', 'shift', 'set_x', 'set_y', 'absolute'] },
    edge: { type: 'string', enum: DIRECTIONS, description: 'to_edge: which frame edge.' },
    refKind: { type: 'string', enum: ['line', 'axes', 'shape'], description: 'next_to: what refId is (a text line, axes or shape).' },
    refId: { type: 'string', description: 'next_to: the item placed against.' },
    dir: { type: 'string', enum: DIRECTIONS, description: 'next_to: side of refId to place this item on.' },
    buff: { type: 'number', description: 'to_edge / next_to: gap in scene units (0.3 for next_to, 0.5 for to_edge unless asked).' },
    alignedEdge: { type: 'string', enum: DIRECTIONS, description: 'next_to: edge lined up with refId ("RIGHT" for Hebrew lines, "LEFT" for English); omit to centre.' },
    refSegmentIndex: { type: 'integer', description: 'next_to a text line: align against this segment of refId (0-based, parse order), e.g. its "=" piece.' },
    selfSegmentIndex: { type: 'integer', description: 'next_to, this item a text line: align this segment of it (0-based), e.g. its own "=" piece, so relation signs line up.' },
    dx: { type: 'number', description: 'shift: x offset.' },
    dy: { type: 'number', description: 'shift: y offset.' },
    x: { type: 'number', description: 'set_x: x in the item\'s frame.' },
    y: { type: 'number', description: 'set_y: y in the item\'s frame.' },
  },
} as const;

/** Placement shared by drawable items (CREATE and UPDATE). */
export const LAYOUT_PROPERTIES = {
  label: { type: 'string', description: 'Clip name shown in the editor (mandatory on CREATE, rule 6b).' },
  layer: { type: 'integer', description: 'Drawing order, 0 or more (default 0): a higher layer is drawn on top of a lower one.' },
  posSteps: { type: 'array', description: 'Drawable items: layout steps applied in order (rule 2), relative to the item\'s frame.', items: POS_STEP_SCHEMA },
} as const;

/** Frame membership of a drawable item (text, axes, graphs, shapes). */
export const FRAME_ID_SCHEMA = {
  type: 'string',
  description:
    'Drawable kinds only (textLine, axes, graph overlays, shape, matrix): the frame the item belongs to, a frame id from the payload `frames` catalog or one a FRAME add in this response creates; omitted = the active frame. Never on exit_animation / blink_animation / target_animation / camera_move (they follow their targets).',
} as const;

/** Per-segment style on a textLine UPDATE (rule 5b): one entry per parsed segment of `raw`. */
const TEXT_SEGMENT_STYLE_SCHEMA = {
  type: 'object',
  properties: {
    color: { type: 'string', description: 'CSS hex for this segment.' },
    bold: { type: 'boolean' },
    italic: { type: 'boolean' },
  },
} as const;

/** textLine source and screen pin (CREATE and UPDATE). */
export const TEXT_LINE_PROPERTIES = {
  raw: {
    type: 'string',
    description: 'textLine: the full LaTeX source (Hebrew written directly, math in $...$, || splits text segments, \\en{...} around English or a split formula in a Hebrew line).',
  },
  font: { type: 'string', description: 'textLine: copy projectDefaults.font (fallback "Alef").' },
  pinnedToScreen: {
    type: 'boolean',
    description:
      'textLine: true pins the line to the screen: it stays where it sits when the camera views its own frame, however the camera moves or zooms later (a statement kept beside the proof). On UPDATE, false unpins it. A surroundingRect whose targets are all pinned follows them.',
  },
  segments: {
    type: 'array',
    description:
      'textLine UPDATE only: styles by parsed segment index of `raw` (send `raw` too, rule 5b); [] or omitted on CREATE.',
    items: TEXT_SEGMENT_STYLE_SCHEMA,
  },
} as const;

/** surroundingRect: what it surrounds and how it is drawn. */
export const SURROUNDING_RECT_PROPERTIES = {
  targetIds: { type: 'array', description: 'surroundingRect: ids of the items it surrounds (one rectangle around all of them).', items: { type: 'string' } },
  segmentIndices: { type: 'array', description: 'surroundingRect on one textLine: segment indices to box; blink rows use their own.', items: { type: 'integer' } },
  buff: { type: 'number', description: 'surroundingRect: gap between the targets and the outline (scene units).' },
  runTime: { type: 'number', description: 'surroundingRect: how long drawing it takes (seconds); it stays until an exit_animation.' },
} as const;

/** `AUDIO` action: a narration edit (see agent/audioEdits.ts). */
export const AUDIO_EDIT_SCHEMA = {
  type: 'object',
  description:
    'AUDIO action: op "cut" removes scene range [from, to) from the one narration clip it lies in (the rest of the clip, later narration and clips anchored to later words move up; take cuts from audio_report); "gain" sets a narration clip\'s gain (trackId, gainDb); "anchor" starts clip itemId on the word that starts at scene time `at` and keeps it on that word when narration is edited.',
  properties: {
    op: { type: 'string', enum: ['cut', 'gain', 'anchor'] },
    from: { type: 'number', description: 'cut: scene start (s).' },
    to: { type: 'number', description: 'cut: scene end (s).' },
    trackId: { type: 'string', description: 'gain: narration clip id.' },
    gainDb: { type: 'number', description: 'gain: dB, −40 to 20.' },
    itemId: { type: 'string', description: 'anchor: the clip to start on the word.' },
    at: { type: 'number', description: 'anchor: scene start of the word (from narration words or find_words).' },
  },
} as const;

/** `FRAME` action: add a camera-grid frame or rename one (see agent/frameEdits.ts). */
export const FRAME_EDIT_SCHEMA = {
  type: 'object',
  description:
    'FRAME action: op "add" creates a new camera-sized frame with a new `id` (and optional `label`), either `direction` (left / right / up / down) of frame `fromFrameId` (default: the active frame) or at integer grid cell `col`, `row`; later actions may use the new id as a camera_move targetFrameId or a drawable frameId. op "rename" sets `label` on frame `frameId`.',
  properties: {
    op: { type: 'string', enum: ['add', 'rename'] },
    id: { type: 'string', description: 'add: the new frame id (not used by any frame or item).' },
    label: { type: 'string', description: 'add: optional name shown in the editor. rename: the new name.' },
    direction: { type: 'string', enum: ['left', 'right', 'up', 'down'], description: 'add: where the new frame goes relative to `fromFrameId`.' },
    fromFrameId: { type: 'string', description: 'add: the frame id the direction is measured from (default: active frame).' },
    col: { type: 'integer', description: 'add without direction: grid column (x grows to the right).' },
    row: { type: 'integer', description: 'add without direction: grid row (row + 1 is below).' },
    frameId: { type: 'string', description: 'rename: the frame to rename.' },
  },
} as const;

/** Gemini's flat action has one `edit` object for TIMELINE, AUDIO and FRAME alike. */
export const ANY_EDIT_SCHEMA = {
  type: 'object',
  description: `${'TIMELINE action: insert / remove / scale (time edits) or marker (adds a timeline marker at `at`, moves nothing). '}AUDIO action: cut / gain / anchor (narration edits). FRAME action: add (a new frame by direction from another frame, or at col/row) / rename (camera-grid frames).`,
  properties: {
    op: { type: 'string', enum: ['insert', 'remove', 'scale', 'marker', 'cut', 'gain', 'anchor', 'add', 'rename'] },
    id: { type: 'string', description: 'FRAME add: the new frame id.' },
    label: { type: 'string', description: 'FRAME add: optional name. FRAME rename: the new name.' },
    direction: { type: 'string', enum: ['left', 'right', 'up', 'down'], description: 'FRAME add: where the new frame goes relative to `fromFrameId`.' },
    fromFrameId: { type: 'string', description: 'FRAME add: the frame the direction is measured from (default: active frame).' },
    col: { type: 'integer', description: 'FRAME add without direction: grid column.' },
    row: { type: 'integer', description: 'FRAME add without direction: grid row (row + 1 is below).' },
    frameId: { type: 'string', description: 'FRAME rename: the frame to rename.' },
    at: { type: 'number', description: 'TIMELINE insert: scene time. TIMELINE marker: marker time (s, ≥ 0). AUDIO anchor: scene start of the word.' },
    seconds: { type: 'number', description: 'TIMELINE insert: how much empty time to add.' },
    from: { type: 'number', description: 'TIMELINE remove / scale, AUDIO cut: range start (s).' },
    to: { type: 'number', description: 'TIMELINE remove / scale, AUDIO cut: range end (s).' },
    factor: { type: 'number', description: 'TIMELINE scale: 1.25 = 25% slower, 0.8 = 20% faster.' },
    trackId: { type: 'string', description: 'AUDIO gain: narration clip id.' },
    gainDb: { type: 'number', description: 'AUDIO gain: dB, −40 to 20.' },
    itemId: { type: 'string', description: 'AUDIO anchor: the clip to start on the word.' },
  },
} as const;

/** `TIMELINE` action: a time edit that moves every later clip and the narration with them. */
export const TIMELINE_EDIT_SCHEMA = {
  type: 'object',
  description:
    'TIMELINE action: op "insert" adds `seconds` of empty time at `at`; "remove" closes the empty range from `from` to `to`; "scale" stretches (factor > 1, slower) or squeezes (factor < 1) the clips starting in [from, to). Later clips and narration move along. Blocked when a clip crosses the point or an edge, or (scale) when narration plays inside the range. op "marker" only adds a timeline marker at `at` (no clip moves; one within 0.05 s of an existing marker is skipped).',
  properties: {
    op: { type: 'string', enum: ['insert', 'remove', 'scale', 'marker'] },
    at: { type: 'number', description: 'insert: scene time in seconds. marker: the marker time (s, ≥ 0).' },
    seconds: { type: 'number', description: 'insert: how much empty time to add.' },
    from: { type: 'number', description: 'remove / scale: range start (s).' },
    to: { type: 'number', description: 'remove / scale: range end (s).' },
    factor: { type: 'number', description: 'scale: 1.25 = 25% slower, 0.8 = 20% faster (0.25–4).' },
  },
} as const;
