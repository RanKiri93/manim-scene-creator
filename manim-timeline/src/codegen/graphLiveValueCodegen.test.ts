import { describe, expect, it } from 'vitest';
import { createAxes, createFrame, createGraphCurve, createGraphDotItem, createGraphPlot, defaultSceneDefaults } from '@/store/factories';
import type { AxesItem, GraphDotItem, SceneItem } from '@/types/scene';
import { exportManimCode } from './manimExporter';

function scene(template: string | undefined, attach = true): SceneItem[] {
  const axes = { ...createAxes(defaultSceneDefaults()), id: 'ax', startTime: 0, duration: 1, xRange: [-2, 2, 1], yRange: [-1, 4, 1] } as SceneItem;
  const plot = createGraphPlot('ax', 1);
  plot.id = 'p';
  plot.fn = { ...plot.fn, jsExpr: 'x*x', pyExpr: 'x**2' };
  plot.xDomain = [-2, 2];
  const dot: GraphDotItem = createGraphDotItem('ax', 2);
  dot.id = 'd';
  dot.dot = {
    ...dot.dot,
    showCoordinates: true,
    coordinatePrecision: 1,
    ...(template !== undefined ? { valueTemplate: template } : {}),
    attachment: attach ? { kind: 'function', graphPlotId: 'p', x: 1 } : { kind: 'free' },
  };
  return [axes, plot, dot];
}

const code = (items: SceneItem[]) => exportManimCode(items, { fullFile: true, defaults: defaultSceneDefaults() });

describe('live value labels in export', () => {
  it('keeps the "(x, y)" label without a template', () => {
    const py = code(scene(undefined));
    expect(py).toMatch(/_coord = _graph_coord_text\(axes_\w+, 18, /);
    expect(py).toContain('return ("-" if value < 0 and rounded != 0 else "") + text');
  });

  it('empties glyphs it swaps out, so a moving label leaves no copy behind', () => {
    for (const py of [code(scene(undefined)), code(scene('f(x) = {y}'))]) {
      expect(py).toContain('def _graph_retire_glyphs(coord):\n    for old in coord.family_members_with_points():\n        old.clear_points()\n    coord.remove(*coord.submobjects)');
      expect(py).not.toMatch(/^\s+coord\.remove\(\*coord\.submobjects\)\n\s+coord\.add/m);
      // One definition and a call in each path ("(x, y)" and template).
      expect(py.match(/_graph_retire_glyphs\(coord\)/g)!.length).toBe(3);
    }
  });

  it('builds fixed pieces once and fills values from cached glyphs', () => {
    const py = code(scene('f(x) = {y}'));
    expect(py).not.toContain('EXPORT ERROR');
    expect(py).toMatch(/_coord = _graph_value_text\(18, ManimColor\("#e2e8f0"\), \[HebrewMathLine\("\$f\(x\) =\$", font_size=18, color=ManimColor\("#e2e8f0"\), hebrew_font="Alef"\), "y"\], None\)/);
    expect(py).toContain('def _graph_value_text(font_size, color, parts, slope):');
    expect(py).toContain('if getattr(coord, "_graph_parts", None) is not None:');
    // No TeX inside the updater: the value text uses the digit glyph atlas.
    expect(py).toContain('_graph_coordinate_glyphs(t, coord._graph_font_size, coord._graph_color) if isinstance(t, str) else t.copy()');
  });

  it('computes {slope} from the plot expression with the clamped step', () => {
    const py = code(scene('\\text{slope} = {slope}'));
    expect(py).toContain('[HebrewMathLine("$\\\\text{slope} =$"');
    expect(py).toContain(', "slope"], lambda _x: (lambda _f, _x0, _x1: (_f(_x1) - _f(_x0)) / (_x1 - _x0) if _x1 > _x0 else float("nan"))((lambda x: (x**2)), max(-2, _x - 4.000000e-4), min(2, _x + 4.000000e-4)))');
  });

  it('reports unknown names and a slope without a plot', () => {
    expect(code(scene('A = {area}'))).toMatch(/EXPORT ERROR: .*\{area\}; use \{x\}, \{y\}, \{slope\} or \{t\}/);
    expect(code(scene('{slope}', false))).toMatch(/EXPORT ERROR: .*\{slope\} needs a function plot/);
  });

  describe('{t} (curve parameter)', () => {
    // Curve (2t, t^2) at t = 0.5 sits at (1, 0.25): t, x and y all differ.
    function curveScene(template: string, t = 0.5): SceneItem[] {
      const axes = { ...createAxes(defaultSceneDefaults()), id: 'ax', startTime: 0, duration: 1, xRange: [-2, 2, 1], yRange: [-1, 4, 1] } as SceneItem;
      const curve = createGraphCurve('ax', 1);
      curve.id = 'c';
      curve.curve = { ...curve.curve, jsXExpr: '2*t', jsYExpr: 't*t', pyXExpr: '2*t', pyYExpr: 't**2' };
      curve.tDomain = [-1, 1];
      const dot: GraphDotItem = createGraphDotItem('ax', 2);
      dot.id = 'd';
      dot.dot = { ...dot.dot, showCoordinates: true, coordinatePrecision: 2, valueTemplate: template, attachment: { kind: 'parametric', graphCurveId: 'c', t } };
      return [axes, curve, dot];
    }

    it('passes the stationary parameter separately from the point', () => {
      const py = code(curveScene('t = {t}'));
      expect(py).not.toContain('EXPORT ERROR');
      expect(py).toMatch(/_coord = _graph_value_text\(18, ManimColor\("#e2e8f0"\), \[HebrewMathLine\("\$t =\$", [^\n]*\), "t"\], None\)/);
      expect(py).toMatch(/axes_\w+_dot_d_update = lambda point, param=None: _graph_update_dot\([^\n]*, 2, param\)\n/);
      expect(py).toMatch(/axes_\w+_dot_d_update\(\(1, 0\.25\), 0\.5\)\n/);
      expect(py).toContain('def _graph_update_coordinate(coord, point, dot, coord_dir, coord_gap, precision, param=None):');
      expect(py).toContain('texts = _graph_value_texts(coord, x, y, precision, param)');
      expect(py).toContain('if coord is not None: _graph_update_coordinate(coord, point, dot, coord_dir, coord_gap, precision, param)');
    });

    it('handles a negative parameter and {t} repeated next to {x}', () => {
      const py = code(curveScene('t = {t}, x = {x}, {t}', -0.5));
      expect(py).not.toContain('EXPORT ERROR');
      expect(py).toMatch(/, "t", [^\n]*"x", [^\n]*"t"\], None\)/);
      expect(py).toMatch(/axes_\w+_dot_d_update\(\(-1, 0\.25\), -0\.5\)\n/);
    });

    it('rejects {t} on a dot that is not on a parametric curve', () => {
      expect(code(scene('t = {t}'))).toMatch(/EXPORT ERROR: .*\{t\} shows the curve parameter, so the dot must be attached to a parametric curve/);
      expect(code(scene('t = {t}', false))).toMatch(/EXPORT ERROR: .*attached to a parametric curve/);
    });

    it('escapes the dot name onto one line in its error messages', () => {
      const name = 'P\n"one" # two';
      const escaped = String.raw`"P\n\"one\" # two"`;
      const named = (items: SceneItem[]) => items.map((it) => (it.kind === 'graphDot' ? { ...it, label: name } : it));
      for (const [items, rest] of [
        [named(scene('t = {t}')), ': {t} shows the curve parameter'],
        [named(scene('A = {area}')), ': live value template has {area}'],
        [named(scene('{slope}', false)), ': {slope} needs a function plot'],
      ] as const) {
        const py = code([...items]);
        const line = py.split('\n').find((l) => l.includes('EXPORT ERROR'));
        expect(line, rest).toContain(`Graph dot ${escaped}${rest}`);
        // Nothing of the name leaks onto a following line.
        expect(py).not.toMatch(/^"one"/m);
      }
    });

    it('leaves dots without {t} on the one-argument updater', () => {
      const py = code(scene('f(x) = {y}'));
      expect(py).toMatch(/_dot_d_update = lambda point: _graph_update_dot\([^\n]*, 1\)\n/);
      expect(py).toMatch(/_dot_d_update\(\(1, 1\)\)\n/);
    });
  });

  it('sits the period and comma on the digit baseline at any font size, from the cached glyphs only', () => {
    const py = code(scene(undefined));
    const glyphs = pyFunction(py, '_graph_coordinate_glyphs');
    // The period's bottom goes to the bottom of a centred "0" at this label's scale, not a fixed
    // offset. The comma's top goes level with the period's top, so its tail hangs below the
    // baseline. Everything else stays centred.
    expect(glyphs).toContain(
      '        if char == ".":\n' +
        '            dy = -_graph_glyphs["0"].height * scale / 2.0 - glyph.get_bottom()[1]\n' +
        '        elif char == ",":\n' +
        '            dy = (-_graph_glyphs["0"].height / 2.0 + _graph_glyphs["."].height) * scale - glyph.get_top()[1]\n' +
        '        else:\n' +
        '            dy = -glyph.get_center()[1]\n' +
        '        glyph.shift(np.array([cursor - ink_left, dy, 0.0]))\n',
    );
    // The space after the comma is half the old 0.24.
    expect(glyphs).toContain('        if char == " ":\n            cursor += 0.12 * scale\n            continue\n');
    expect(glyphs).not.toContain('0.24 * scale');
    // Every glyph the composer can draw comes from the atlas built once at module scope.
    expect(py).toContain('_graph_glyphs = {c: HebrewMathLine(c, font_size=18, hebrew_font="Alef") for c in "0123456789-.(),"}');
    // Horizontal ink cursor and final centring are unchanged.
    expect(glyphs).toContain('cursor += ink_width + 0.012 * scale');
    expect(glyphs).toContain('group.move_to(ORIGIN)');
    // No TeX while playing: neither the glyph composer nor the updater builds a HebrewMathLine.
    for (const name of ['_graph_coordinate_glyphs', '_graph_update_coordinate', '_graph_update_dot']) {
      expect(pyFunction(py, name)).not.toMatch(/HebrewMathLine\(|MathTex\(|\bTex\(|\bText\(/);
    }
    // Both label paths ("(x, y)" and templates) go through the same composer.
    expect(pyFunction(py, '_graph_update_coordinate').match(/_graph_coordinate_glyphs\(/g)).toHaveLength(2);
  });
});

/** Body of a module-level Python `def` (up to the next unindented line). */
function pyFunction(py: string, name: string): string {
  const start = py.indexOf(`def ${name}(`);
  expect(start).toBeGreaterThanOrEqual(0);
  const rest = py.slice(start);
  const end = rest.search(/\n(?=\S)/);
  return end < 0 ? rest : rest.slice(0, end + 1);
}

interface FrameDotOptions {
  col: number;
  coords?: boolean;
  template?: string;
  label?: string;
  guides?: boolean;
  trace?: boolean;
}

/** Static axes on frame `col`, a plot, and a 0.4 s dot (0..0.4) with the given companions. */
function frameDotScene(o: FrameDotOptions) {
  const defaults = defaultSceneDefaults();
  const home = createFrame(0, 0, 'Home');
  const side = o.col === 0 ? home : createFrame(o.col, 0, 'Side');
  const axes = { ...createAxes(defaults), id: 'ax', startTime: 0, duration: 1, xRange: [-2, 2, 1], yRange: [-1, 4, 1] } as AxesItem;
  axes.visibleAtSceneStart = true;
  axes.frameId = side.id;
  const plot = createGraphPlot('ax', 0);
  plot.id = 'p';
  plot.visibleAtSceneStart = true;
  plot.fn = { ...plot.fn, jsExpr: 'x*x', pyExpr: 'x**2' };
  plot.xDomain = [-2, 2];
  const dot = createGraphDotItem('ax', 0);
  dot.id = 'd';
  dot.duration = 0.4;
  dot.dot = {
    ...dot.dot,
    label: o.label ?? '',
    showCoordinates: o.coords ?? false,
    showProjectionGuides: o.guides ?? false,
    coordinatePrecision: 1,
    ...(o.template !== undefined ? { valueTemplate: o.template } : {}),
    ...(o.trace ? { trace: {} } : {}),
    attachment: { kind: 'function', graphPlotId: 'p', x: 1.5 },
  };
  const items: SceneItem[] = [axes, plot, dot];
  const frames = side === home ? [home] : [home, side];
  return { items, frames, startFrameId: home.id };
}

function exportFrameDot(o: FrameDotOptions, fullFile: boolean): string {
  const { items, frames, startFrameId } = frameDotScene(o);
  return exportManimCode(items, { fullFile, defaults: defaultSceneDefaults(), frames, startFrameId });
}

const DOT = 'axes_1_dot_d';
const SHIFT_RE = /^\s*VGroup\(([^\n]*)\)\.shift\(([^\n]*)\)$/gm;

function shiftLines(py: string): { members: string[]; vector: string; index: number }[] {
  return [...py.matchAll(SHIFT_RE)].map((m) => ({ members: m[1]!.split(', '), vector: m[2]!, index: m.index! }));
}

describe('live value labels in export: frame shift', () => {
  const cases: { name: string; o: Omit<FrameDotOptions, 'col'>; companions: string[] }[] = [
    { name: 'plain coordinates', o: { coords: true }, companions: [`${DOT}_coord`] },
    { name: 'templated coordinates', o: { coords: true, template: 'f(x) = {y}' }, companions: [`${DOT}_coord`] },
    { name: 'fixed label', o: { label: 'P' }, companions: [`${DOT}_lbl`] },
    { name: 'guides alone', o: { guides: true }, companions: [`${DOT}_guide_v`, `${DOT}_guide_h`] },
    {
      name: 'label, coordinates and guides',
      o: { label: 'P', coords: true, guides: true },
      companions: [`${DOT}_lbl`, `${DOT}_coord`, `${DOT}_guide_v`, `${DOT}_guide_h`],
    },
    { name: 'flags off', o: {}, companions: [] },
    { name: 'trail on (records itself, not shifted)', o: { coords: true, trace: true }, companions: [`${DOT}_coord`] },
  ];

  for (const fullFile of [true, false]) {
    for (const [col, vector] of [[1, '14.222222 * RIGHT'], [-1, '-14.222222 * RIGHT']] as const) {
      for (const c of cases) {
        it(`${fullFile ? 'full file' : 'snippet'}, frame ${col > 0 ? 'right' : 'left'}: ${c.name}`, () => {
          const py = exportFrameDot({ ...c.o, col }, fullFile);
          expect(py).not.toContain('EXPORT ERROR');
          const shifts = shiftLines(py);
          expect(shifts).toHaveLength(1);
          const [shift] = shifts;
          expect(shift!.vector).toBe(vector);
          // Exactly the axes, the plot, the dot and its enabled companions, each once.
          expect([...shift!.members].sort()).toEqual(['axes_1', 'axes_1_plot_p', DOT, ...c.companions].sort());
          // Positioned by the dot's update first, shifted once, before anything plays.
          const update = py.indexOf(`${DOT}_update((1.5, 2.25))`);
          expect(update).toBeGreaterThanOrEqual(0);
          expect(update).toBeLessThan(shift!.index);
          expect(shift!.index).toBeLessThan(py.indexOf('self.play('));
          if (c.o.trace) expect(py).toContain(`self.add(${DOT}_trace)`);
          // Optional companions are only referenced when they are defined.
          for (const v of [`${DOT}_lbl`, `${DOT}_coord`, `${DOT}_guide_v`, `${DOT}_guide_h`]) {
            expect(py.includes(`${v} = `)).toBe(c.companions.includes(v));
          }
        });
      }
    }
  }

  it('draws the readout with the dot, above the curve and the guides', () => {
    const zOf = (py: string, v: string): number => {
      const m = py.match(new RegExp(`^\\s+${v}\\.set_z_index\\(([\\d.-]+)\\)$`, 'm'));
      expect(m, `${v}.set_z_index`).not.toBeNull();
      return Number(m![1]);
    };
    for (const template of [undefined, 'f(x) = {y}']) {
      const py = exportFrameDot({ col: 0, label: 'P', coords: true, guides: true, trace: true, template }, true);
      expect(py).not.toContain('EXPORT ERROR');
      const dot = zOf(py, DOT);
      expect(zOf(py, `${DOT}_lbl`)).toBe(dot);
      expect(zOf(py, `${DOT}_coord`)).toBe(dot);
      expect(zOf(py, `${DOT}_guide_v`)).toBe(dot - 0.5);
      expect(zOf(py, `${DOT}_guide_h`)).toBe(dot - 0.5);
      expect(zOf(py, `${DOT}_trace`)).toBe(dot - 0.5);
      expect(zOf(py, 'axes_1_plot_p')).toBeLessThan(dot - 0.5);
      // Set after the first `_update` filled the readout with glyphs.
      expect(py.indexOf(`${DOT}_update((1.5, 2.25))`)).toBeLessThan(py.indexOf(`${DOT}_coord.set_z_index(`));
      // Glyphs swapped in while the dot moves get the readout's z-index too, in both label paths.
      const updater = pyFunction(py, '_graph_update_coordinate');
      expect(updater.match(/coord\.add\([^\n]*\)\n\s+coord\.set_z_index\(coord\.z_index\)\n/g)).toHaveLength(2);
    }
  });

  it('sets no z-index on companions that are off', () => {
    const py = exportFrameDot({ col: 0 }, true);
    expect(py).toMatch(new RegExp(`^\\s+${DOT}\\.set_z_index\\(`, 'm'));
    expect(py).not.toMatch(/_dot_d_(lbl|coord|guide_v|guide_h|trace)\.set_z_index/);
    const guides = exportFrameDot({ col: 0, guides: true }, true);
    expect(guides).toMatch(/_dot_d_guide_v\.set_z_index/);
    expect(guides).not.toMatch(/_dot_d_coord\.set_z_index/);
  });

  it('does not shift anything on the home frame', () => {
    for (const fullFile of [true, false]) {
      const py = exportFrameDot({ col: 0, label: 'P', coords: true, guides: true }, fullFile);
      expect(py).not.toContain('EXPORT ERROR');
      expect(shiftLines(py)).toHaveLength(0);
      expect(py).toContain(`${DOT}_update((1.5, 2.25))`);
    }
  });
});
