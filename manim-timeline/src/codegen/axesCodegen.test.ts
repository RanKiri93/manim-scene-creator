import { describe, expect, it } from 'vitest';
import { exportManimCode } from './manimExporter';
import { generateAxesDef } from './graphCodegen';
import { createAxes, createExitAnimation, defaultSceneDefaults } from '@/store/factories';

describe('axes labels in export', () => {
  it('builds labels with HebrewMathLine where the preview raster puts them, as axes submobjects', () => {
    const axes = createAxes(defaultSceneDefaults(), 0);
    const def = generateAxesDef(axes, 'axes_1', 8);
    expect(def).toContain('axes_1_xlabel = HebrewMathLine("x", font_size=36, hebrew_font="Alef")');
    expect(def).toContain('axes_1_xlabel.next_to(axes_1.x_axis.get_end(), DOWN, buff=0.25)');
    expect(def).toContain('axes_1_ylabel.next_to(axes_1.y_axis.get_end(), LEFT, buff=0.25)');
    expect(def).toContain('axes_1.add(axes_1_xlabel, axes_1_ylabel)');
    expect(def).not.toContain('get_x_axis_label');
  });

  it('omits empty labels', () => {
    const axes = createAxes(defaultSceneDefaults(), 0);
    axes.xLabel = '  ';
    axes.yLabel = '';
    const def = generateAxesDef(axes, 'axes_1', 8);
    expect(def).not.toContain('HebrewMathLine');
    expect(def).not.toContain('.add(');
  });

  it('labels come in with Create(axes) and go out with its exit', () => {
    const defaults = defaultSceneDefaults();
    const axes = createAxes(defaults, 0);
    axes.id = 'ax';
    const exit = createExitAnimation([axes.id], 3);
    exit.duration = 1;
    const code = exportManimCode([axes, exit], { fullFile: true, defaults });
    const defAt = code.indexOf('_xlabel = HebrewMathLine');
    const moveAt = code.search(/axes_\w+\.move_to\(/);
    expect(defAt).toBeGreaterThan(-1);
    // Labels join the axes before it is positioned, so the group is centered like the raster.
    expect(defAt).toBeLessThan(moveAt);
    expect(code).toMatch(/self\.play\(Create\(axes_\w+\), run_time=2\)/);
    expect(code).not.toMatch(/self\.add\([^)]*_xlabel/);
  });

  it('scene-start axes are added once, labels included', () => {
    const defaults = defaultSceneDefaults();
    const axes = createAxes(defaults, 0);
    axes.visibleAtSceneStart = true;
    const code = exportManimCode([axes], { fullFile: true, defaults });
    expect(code).not.toMatch(/self\.add\([^)]*_xlabel/);
    expect(code).toMatch(/self\.add\(axes_\w+\)/);
  });

  describe('per-axis display (mirrors the measure server preview)', () => {
    const styled = () => {
      const a = createAxes(defaultSceneDefaults(), 0);
      a.xRange = [0, 8, 1]; a.yRange = [-1, 1, 1]; a.xLabel = 't'; a.yLabel = 'hidden';
      return a;
    };

    it('keeps the legacy construction byte-identical when nothing per-axis is set', () => {
      const a = styled();
      const legacy = generateAxesDef(a, 'axes_1', 0);
      expect(legacy).not.toContain('x_axis_config');
      expect(legacy.startsWith('axes_1 = Axes(\n    x_range=[0, 8, 1],\n    y_range=[-1, 1, 1],\n    x_length=8.00,\n    y_length=2.00,\n)\n')).toBe(true);
      // Same output for explicit defaults (both axes, ticks on, tips from includeTip).
      expect(generateAxesDef({ ...a, axisVisibility: 'both', xTicks: true, yTicks: true, xTip: true, yTip: true }, 'axes_1', 0)).toBe(legacy);
      const noTip = { ...a, includeTip: false, tickColor: '#ff0000' };
      expect(generateAxesDef(noTip, 'axes_1', 0)).toContain('    tips=False,\n');
      expect(generateAxesDef(noTip, 'axes_1', 0)).not.toContain('x_axis_config');
    });

    it('hides the y axis inside the Axes: ticks off on x, numbers on, tip only on x, no y label', () => {
      const a = { ...styled(), axisVisibility: 'x' as const, xTicks: false, includeNumbers: true, yTip: true };
      expect(generateAxesDef(a, 'axes_1', 0)).toBe(
        'axes_1 = Axes(\n' +
          '    x_range=[0, 8, 1],\n' +
          '    y_range=[-1, 1, 1],\n' +
          '    x_length=8.00,\n' +
          '    y_length=2.00,\n' +
          '    axis_config={"include_numbers": True},\n' +
          '    x_axis_config={"include_tip": True, "include_ticks": False},\n' +
          '    y_axis_config={"include_tip": False, "include_ticks": False, "include_numbers": False},\n' +
          ')\n' +
          'axes_1.y_axis.set_stroke(opacity=0)\n' +
          'axes_1.y_axis.set_fill(opacity=0)\n' +
          'axes_1_xlabel = HebrewMathLine("t", font_size=36, hebrew_font="Alef")\n' +
          'axes_1_xlabel.next_to(axes_1.x_axis.get_end(), DOWN, buff=0.25)\n' +
          'axes_1.add(axes_1_xlabel)\n',
      );
    });

    it('gives opposite tips per axis and styles only existing ticks and tips', () => {
      const a = {
        ...styled(), xTip: false, yTip: true, yTicks: false, tickColor: '#ff0000', tickStrokeWidth: 3,
        tipShape: 'StealthTip', tipHeight: 0.2, tipStrokeWidth: 1, tipFillOpacity: 0.5,
      };
      const def = generateAxesDef(a as Parameters<typeof generateAxesDef>[0], 'axes_1', 0);
      expect(def).not.toContain('tips=False');
      expect(def).toContain('    axis_config={"tip_shape": StealthTip, "tip_height": 0.2},\n');
      expect(def).toContain('    x_axis_config={"include_tip": False, "include_ticks": True},\n');
      expect(def).toContain('    y_axis_config={"include_tip": True, "include_ticks": False},\n');
      expect(def).toContain(
        'for _axis in [axes_1.x_axis]:\n    if hasattr(_axis, "ticks") and len(_axis.ticks.submobjects) > 0:\n        _axis.ticks.set_stroke(color=ManimColor("#ff0000"), width=3)\n',
      );
      expect(def).toContain(
        'for _axis in [axes_1.y_axis]:\n    _tip = getattr(_axis, "tip", None)\n    if _tip is not None:\n        _tip.set_stroke(width=1)\n        _tip.set_fill(opacity=0.5000)\n',
      );
      expect(def).not.toContain('set_stroke(opacity=0)');
      // x has no tip: its label goes past the end (not onto the last number); y keeps its tip.
      expect(def).toContain('axes_1_xlabel.next_to(axes_1.x_axis.get_end(), RIGHT, buff=0.25)\n');
      expect(def).toContain('axes_1_ylabel.next_to(axes_1.y_axis.get_end(), LEFT, buff=0.25)\n');
      expect(def).toContain('axes_1.add(axes_1_xlabel, axes_1_ylabel)');
    });

    it('puts the y label above the top number when the y tip is off and numbers are on', () => {
      const a = { ...styled(), yTip: false, includeNumbers: true };
      const def = generateAxesDef(a, 'axes_1', 0);
      expect(def).toContain('    y_axis_config={"include_tip": False, "include_ticks": True},\n');
      expect(def).toContain('axes_1_ylabel.next_to(axes_1.y_axis.get_end(), UP, buff=0.25)\n');
      expect(def).toContain('axes_1_xlabel.next_to(axes_1.x_axis.get_end(), DOWN, buff=0.25)\n');
    });

    it('no tip on either axis passes tips=False and drops the tip keys', () => {
      const a = { ...styled(), axisVisibility: 'y' as const, yTip: false, tipHeight: 0.2 };
      const def = generateAxesDef(a, 'axes_1', 0);
      expect(def).toContain('    tips=False,\n');
      expect(def).not.toContain('tip_height');
      expect(def).toContain('    x_axis_config={"include_tip": False, "include_ticks": False, "include_numbers": False},\n');
      expect(def).toContain('axes_1.x_axis.set_stroke(opacity=0)\n');
      expect(def).not.toContain('axes_1_xlabel');
      expect(def).toContain('axes_1_ylabel = HebrewMathLine("hidden"');
      expect(def).toContain('axes_1_ylabel.next_to(axes_1.y_axis.get_end(), UP, buff=0.25)\n');
    });

    it('plays and positions a custom axes like any other (Create, static add, same ranges)', () => {
      const defaults = defaultSceneDefaults();
      const a = { ...styled(), id: 'ax', axisVisibility: 'x' as const };
      const played = exportManimCode([a], { fullFile: true, defaults });
      expect(played).toMatch(/self\.play\(Create\(axes_\w+\), run_time=2\)/);
      expect(played).toContain('x_range=[0, 8, 1],');
      expect(played).toContain('y_range=[-1, 1, 1],');
      expect(played.indexOf('y_axis.set_stroke(opacity=0)')).toBeLessThan(played.search(/axes_\w+\.move_to\(/));
      const stat = exportManimCode([{ ...a, visibleAtSceneStart: true }], { fullFile: true, defaults });
      expect(stat).toMatch(/self\.add\(axes_\w+\)/);
      expect(stat).not.toContain('Create(axes');
    });
  });
});
