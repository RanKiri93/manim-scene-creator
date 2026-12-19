import { describe, expect, it } from 'vitest';
import { createAxes, defaultSceneDefaults } from '@/store/factories';
import { resolveGraphDotPosition } from '@/lib/graphMotion';
import { formatLiveValueText, liveValueParameter } from '@/lib/graphLiveValue';
import type { FrameDef, GraphDotItem, ItemId, SceneItem } from '@/types/scene';
import { AGENT_CHAT_RESPONSE_JSON_SCHEMA } from '../types';
import { GEMINI_RESPONSE_SCHEMA } from '../providers/gemini';
import { buildSystemPrompt } from '../systemPrompt';
import { DraftSession } from './draft';
import { runLoopTool } from './tools';

const frames: FrameDef[] = [{ id: 'home', col: 0, row: 0 }];

function session() {
  const ax = createAxes(defaultSceneDefaults());
  ax.id = 'ax';
  ax.xRange = [-2, 2, 1];
  ax.yRange = [-1, 4, 1];
  return new DraftSession({
    items: new Map<ItemId, SceneItem>([[ax.id, ax]]),
    frames,
    startFrameId: 'home',
    activeFrameId: 'home',
    defaults: defaultSceneDefaults(),
    audioItems: [],
    currentTimeSec: 0,
  });
}

const plot = { action: 'CREATE', item: { id: 'p1', kind: 'graphPlot', axesId: 'ax', label: 'f', startTime: 0, duration: 1, fn: { jsExpr: 'x*x', pyExpr: 'x**2' }, xDomain: [-2, 2] } };
const dot = (extra: Record<string, unknown>, attachment: Record<string, unknown> = { kind: 'function', graphPlotId: 'p1', x: -1 }) => ({
  action: 'CREATE',
  item: { id: 'd1', kind: 'graphDot', axesId: 'ax', label: 'P', startTime: 1, duration: 0.5, dot: { attachment, showCoordinates: true, coordinatePrecision: 2, ...extra } },
});
const move = { action: 'CREATE', item: { id: 'm1', kind: 'target_animation', label: 'move', mode: 'graphFollow', startTime: 2, duration: 2, targets: [{ targetId: 'd1', targetX: 1.5, easing: 'linear' }] } };

describe('live values (R3)', () => {
  it('keeps a template and inspect shows the label text as the dot moves', async () => {
    const s = session();
    expect(s.propose([plot, dot({ valueTemplate: " f'(x) = {slope} " }), move])).toMatchObject({ ok: true });
    expect((s.scene().get('d1') as GraphDotItem).dot.valueTemplate).toBe("f'(x) = {slope}");
    const out = await runLoopTool({ id: 'x', name: 'inspect_scene', input: { itemIds: ['d1'], times: [1.5, 4] } }, s, {});
    const rows = JSON.parse(out.result.text).items[0].at;
    expect(rows.map((r: { liveLabel: string }) => r.liveLabel)).toEqual(["f'(x) = -2.00", "f'(x) = 3.00"]);
    const exp = await runLoopTool({ id: 'y', name: 'check_export', input: {} }, s, {});
    expect(JSON.parse(exp.result.text)).toMatchObject({ ok: true });
  });

  it('rejects unknown names and a slope with no plot', () => {
    const s = session();
    const unknown = s.propose([plot, dot({ valueTemplate: 'A = {area}' })]);
    expect(unknown.ok ? '' : unknown.errors.join('\n')).toMatch(
      /valueTemplate uses \{area\}; only \{x\}, \{y\}, \{slope\} \(dot on a function plot\) and \{t\} \(curve parameter of a dot on a parametric curve\)/,
    );
    const free = s.propose([plot, dot({ valueTemplate: '{slope}' }, { kind: 'free' })]);
    expect(free.ok ? '' : free.errors.join('\n')).toMatch(/dot "d1" shows \{slope\} but Graph dot "d1" is not on a function plot/);
  });

  describe('curve parameter {t}', () => {
    const curve = {
      action: 'CREATE',
      item: { id: 'c1', kind: 'graphCurve', axesId: 'ax', label: 'γ', startTime: 0, duration: 1, tDomain: [0, 3], curve: { jsXExpr: 't / 2', pyXExpr: 't / 2', jsYExpr: '1 + Math.sin(t)', pyYExpr: '1 + np.sin(t)' } },
    };
    const onCurve = { kind: 'parametric', graphCurveId: 'c1', t: 2.5 };
    const back = { action: 'CREATE', item: { id: 'm1', kind: 'target_animation', label: 'back', mode: 'graphFollow', startTime: 2, duration: 2, targets: [{ targetId: 'd1', targetT: 0.5, easing: 'linear' }] } };
    const arc = { action: 'CREATE', item: { id: 'm2', kind: 'target_animation', label: 'arc', mode: 'graphFollow', startTime: 6, duration: 2, targets: [{ targetId: 'd1', targetT: 2.5, easing: 'linear', speed: 'constant' }] } };
    type Row = { t: number; graph: [number, number]; liveLabel: string };

    it('shows the curve parameter, not x or the scene time, through a reversed and an arc-paced clip', async () => {
      const s = session();
      expect(s.propose([curve, dot({ valueTemplate: 't = {t}' }, onCurve), back, arc])).toMatchObject({ ok: true });
      const out = await runLoopTool({ id: 'x', name: 'inspect_scene', input: { itemIds: ['d1'], times: [1.5, 3, 5, 7, 9] } }, s, {});
      const rows = JSON.parse(out.result.text).items[0].at as Row[];
      // Before, during (linear, half way back) and after the reversed clip: t ≠ x ≠ scene time.
      expect(rows.slice(0, 3).map((r) => [r.liveLabel, r.graph[0]])).toEqual([
        ['t = 2.50', 1.25],
        ['t = 1.50', 0.75],
        ['t = 0.50', 0.25],
      ]);
      // Every row agrees with the shared resolver + formatter (the canvas path), arc pacing included.
      const scene = [...s.scene().values()];
      const d1 = s.scene().get('d1') as GraphDotItem;
      for (const r of rows) {
        const motion = resolveGraphDotPosition({ dot: d1, items: scene, time: r.t });
        const t = liveValueParameter(motion);
        expect(r.liveLabel).toBe(formatLiveValueText('t = {t}', { ...motion.point, slope: null, t }, 2));
      }
      const mid = Number(rows[3]!.liveLabel.slice(4));
      expect(mid).toBeGreaterThan(0.5);
      expect(mid).toBeLessThan(2.5);
      expect(mid).not.toBeCloseTo(1.5, 2); // constant speed is not even in t
      expect(rows[4]!.liveLabel).toBe('t = 2.50');
      const exp = await runLoopTool({ id: 'y', name: 'check_export', input: {} }, s, {});
      expect(JSON.parse(exp.result.text)).toMatchObject({ ok: true });
    });

    it('rejects {t} on a free dot, a dot on a function plot, and a same-batch detachment', () => {
      const s = session();
      const free = s.propose([curve, dot({ valueTemplate: 't = {t}' }, { kind: 'free' })]);
      expect(free.ok ? '' : free.errors.join('\n')).toMatch(/dot "d1" shows \{t\}, the curve parameter, but it is free\. Attach it to a parametric curve .*or use \{x\} instead of \{t\}/);
      const onPlot = s.propose([plot, dot({ valueTemplate: 't = {t}' })]);
      expect(onPlot.ok ? '' : onPlot.errors.join('\n')).toMatch(/shows \{t\}, the curve parameter, but it is on a function plot/);
      const detached = s.propose([curve, dot({ valueTemplate: 't = {t}' }, onCurve), { action: 'UPDATE', itemId: 'd1', updates: { dot: { attachment: { kind: 'free' } } } }]);
      expect(detached.ok ? '' : detached.errors.join('\n')).toMatch(/actions\[2\]: dot "d1" shows \{t\}.*but it is free/);
      // A hidden label is not checked; {slope} still needs a function plot.
      expect(s.propose([curve, dot({ valueTemplate: 't = {t}', showCoordinates: false }, { kind: 'free' })])).toMatchObject({ ok: true });
      const slope = session().propose([curve, dot({ valueTemplate: '{slope}' }, onCurve)]);
      expect(slope.ok ? '' : slope.errors.join('\n')).toMatch(/shows \{slope\} but Graph dot "d1" sits on a parametric curve/);
    });

    it('accepts {t} once the same batch attaches the dot to a curve', () => {
      const s = session();
      const r = s.propose([
        curve,
        dot({}, { kind: 'free' }),
        { action: 'UPDATE', itemId: 'd1', updates: { dot: { attachment: onCurve, valueTemplate: 't = {t}' } } },
      ]);
      expect(r).toMatchObject({ ok: true });
      const d1 = s.scene().get('d1') as GraphDotItem;
      expect(d1.dot).toMatchObject({ attachment: { kind: 'parametric', graphCurveId: 'c1' }, valueTemplate: 't = {t}', coordinatePrecision: 2 });
    });
  });

  it('is in both schemas and the recipe', () => {
    const anyOf = AGENT_CHAT_RESPONSE_JSON_SCHEMA.properties.actions.items.anyOf as unknown as { properties: Record<string, { properties?: Record<string, unknown> }> }[];
    const gemini = GEMINI_RESPONSE_SCHEMA.properties.actions.items.properties;
    for (const schema of [anyOf[0]!.properties.item!.properties!, anyOf[1]!.properties.updates!.properties!, gemini.item.properties as Record<string, unknown>, gemini.updates.properties as Record<string, unknown>]) {
      expect(schema).toHaveProperty('dot.properties.valueTemplate.type', 'string');
      expect((schema as { dot: { properties: { valueTemplate: { description: string } } } }).dot.properties.valueTemplate.description).toContain(
        '{t} is the curve parameter of a dot attached to a parametric curve (kind "parametric"), not the scene time and not x',
      );
    }
    expect(buildSystemPrompt('', 'loop')).toContain('dot.valueTemplate: "f(x) = {y}"');
    expect(buildSystemPrompt('', 'loop')).toContain('"t = {t}" (the curve\'s t, not the scene time and not x)');
  });
});
