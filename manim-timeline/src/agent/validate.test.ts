import { describe, expect, it } from 'vitest';
import type {
  AxesItem,
  GraphFunctionSeriesItem,
  SceneItem,
  TextLineItem,
} from '@/types/scene';
import { functionSeriesTotalDuration } from '@/types/scene';
import { validateAgentResponse } from './validate';

function axes(id = 'ax1'): AxesItem {
  return {
    id,
    kind: 'axes',
    label: '',
    layer: 0,
    startTime: 0,
    duration: 2,
    x: 0,
    y: 0,
    scale: 1,
    scaleX: 1,
    scaleY: 1,
    posSteps: [{ kind: 'absolute' }],
    audioTrackId: null,
    xRange: [-5, 5, 1],
    yRange: [-3, 3, 1],
    xLabel: 'x',
    yLabel: 'y',
    includeNumbers: false,
    includeTip: true,
  };
}

function textLine(id = 'tl1'): TextLineItem {
  return {
    id,
    kind: 'textLine',
    label: '',
    layer: 0,
    startTime: 0,
    duration: 3,
    x: 0,
    y: 0,
    scale: 1,
    posSteps: [{ kind: 'absolute' }],
    audioTrackId: null,
    raw: '',
    font: 'Arial',
    fontSize: 32,
    segments: [],
    measure: null,
    measureError: null,
    previewDataUrl: null,
    segmentMeasures: null,
    mathChildMeasures: null,
  };
}

describe('validateAgentResponse', () => {
  it('normalizes camera clips and validates ordered CREATE → UPDATE → DELETE batches', () => {
    const frames = [{ id: 'f1', col: 0, row: 0 }];
    const context = { frameIds: ['f1'], frames, activeFrameId: 'f1', startFrameId: 'f1' };
    const created = validateAgentResponse({ reply: 'camera', actions: [
      { action: 'CREATE', item: { id: 'cam', kind: 'camera_move', targetFrameId: 'f1', startTime: 5 } },
      { action: 'UPDATE', itemId: 'cam', updates: { duration: 2, targetWidth: 4 } },
      { action: 'DELETE', itemId: 'cam' },
    ] }, new Map(), context);
    expect(created.ok).toBe(true);
    if (created.ok) expect(created.response.actions[0]).toMatchObject({ action: 'CREATE', item: { kind: 'camera_move', targetWidth: expect.any(Number), duration: 1 } });

    const invalid = validateAgentResponse({ reply: 'bad', actions: [
      { action: 'CREATE', item: { id: 'cam', kind: 'camera_move', targetFrameId: 'missing' } },
    ] }, new Map(), context);
    expect(invalid.ok).toBe(false);
    const existingCamera = { id: 'existing-cam', kind: 'camera_move', label: 'Zoom', layer: 0, startTime: 1, duration: 1, targetFrameId: 'f1', targetWidth: 4 } as SceneItem;
    const badUpdate = validateAgentResponse({ reply: 'bad update', actions: [{ action: 'UPDATE', itemId: 'existing-cam', updates: { targetWidth: -1 } }] }, new Map([[existingCamera.id, existingCamera]]), context);
    expect(badUpdate.ok).toBe(false);
    const goodUpdate = validateAgentResponse({ reply: 'update', actions: [{ action: 'UPDATE', itemId: 'existing-cam', updates: { duration: 2 } }] }, new Map([[existingCamera.id, existingCamera]]), context);
    expect(goodUpdate.ok).toBe(true);
  });

  it('accepts a valid CREATE + UPDATE + DELETE sequence', () => {
    const map = new Map<string, SceneItem>();
    map.set('tl1', textLine('tl1'));
    const resp = {
      reply: 'add axes',
      actions: [
        {
          action: 'CREATE',
          item: {
            id: 'ax1',
            kind: 'axes',
            startTime: 1.5,
            duration: 2,
          },
        },
        {
          action: 'UPDATE',
          itemId: 'tl1',
          updates: { duration: 5 },
        },
        { action: 'DELETE', itemId: 'tl1' },
      ],
    };
    const result = validateAgentResponse(resp, map);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.response.actions).toHaveLength(3);
    const created = result.response.actions[0];
    expect(created.action).toBe('CREATE');
    if (created.action === 'CREATE' && created.item.kind === 'axes') {
      expect(created.item.posSteps).toEqual([{ kind: 'absolute' }]);
      expect(created.item.layer).toBe(0);
    }
  });

  it('normalizes to_edge bounds on UPDATE posSteps', () => {
    const map = new Map<string, SceneItem>();
    map.set('tl1', textLine('tl1'));
    const result = validateAgentResponse(
      {
        reply: 'align visible ink right',
        actions: [
          {
            action: 'UPDATE',
            itemId: 'tl1',
            updates: {
              posSteps: [{ kind: 'to_edge', edge: 'RIGHT', buff: 0.4, bounds: 'ink' }],
            },
          },
        ],
      },
      map,
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const action = result.response.actions[0];
    expect(action.action).toBe('UPDATE');
    if (action.action === 'UPDATE') {
      expect((action.updates as Record<string, unknown>).posSteps).toEqual([
        { kind: 'to_edge', edge: 'RIGHT', buff: 0.4, bounds: 'ink' },
      ]);
    }
  });

  it('rejects a dangling axesId on graphPlot', () => {
    const map = new Map<string, SceneItem>();
    const resp = {
      reply: 'update scene',
      actions: [
        {
          action: 'CREATE',
          item: {
            id: 'p1',
            kind: 'graphPlot',
            axesId: 'missing',
            fn: {},
            startTime: 0,
            duration: 1,
          },
        },
      ],
    };
    const result = validateAgentResponse(resp, map);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.join(' ')).toMatch(/axesId/);
    }
  });

  it('accepts graphPlot when axes is created in the same response', () => {
    const map = new Map<string, SceneItem>();
    const resp = {
      reply: 'update scene',
      actions: [
        {
          action: 'CREATE',
          item: {
            id: 'ax1',
            kind: 'axes',
          },
        },
        {
          action: 'CREATE',
          item: {
            id: 'p1',
            kind: 'graphPlot',
            axesId: 'ax1',
            fn: { jsExpr: 'Math.sin(x)', pyExpr: 'np.sin(x)' },
          },
        },
      ],
    };
    const result = validateAgentResponse(resp, map);
    expect(result.ok).toBe(true);
  });

  it('rejects a graphArea without its area geometry', () => {
    const map = new Map<string, SceneItem>();
    map.set('ax1', axes('ax1'));
    const resp = {
      reply: 'update scene',
      actions: [
        {
          action: 'CREATE',
          item: {
            id: 'ga1',
            kind: 'graphArea',
            axesId: 'ax1',
          },
        },
      ],
    };
    const result = validateAgentResponse(resp, map);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.join(' ')).toMatch(/area must be an object with areaKind/);
    }
  });

  it('rejects UI-only field leakage on CREATE', () => {
    const map = new Map<string, SceneItem>();
    const resp = {
      reply: 'update scene',
      actions: [
        {
          action: 'CREATE',
          item: {
            id: 'tl2',
            kind: 'textLine',
            measure: { width: 1 },
          },
        },
      ],
    };
    const result = validateAgentResponse(resp, map);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.join(' ')).toMatch(/measure/);
    }
  });

  it('rejects UPDATE when the target does not exist', () => {
    const map = new Map<string, SceneItem>();
    const resp = {
      reply: 'update scene',
      actions: [
        { action: 'UPDATE', itemId: 'missing', updates: { duration: 4 } },
      ],
    };
    const result = validateAgentResponse(resp, map);
    expect(result.ok).toBe(false);
  });

  it('rejects id changes through UPDATE', () => {
    const map = new Map<string, SceneItem>();
    map.set('tl1', textLine('tl1'));
    const resp = {
      reply: 'update scene',
      actions: [
        {
          action: 'UPDATE',
          itemId: 'tl1',
          updates: { id: 'tl2' },
        },
      ],
    };
    const result = validateAgentResponse(resp, map);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.join(' ')).toMatch(/id/);
    }
  });

  it('dedupes exact-duplicate CREATE ids instead of failing', () => {
    const map = new Map<string, SceneItem>();
    const resp = {
      reply: 'update scene',
      actions: [
        { action: 'CREATE', item: { id: 'dup', kind: 'axes' } },
        { action: 'CREATE', item: { id: 'dup', kind: 'axes' } },
      ],
    };
    const result = validateAgentResponse(resp, map);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.response.actions.length).toBe(1);
    }
  });

  it('rejects duplicate CREATE ids with different bodies', () => {
    const map = new Map<string, SceneItem>();
    const resp = {
      reply: 'update scene',
      actions: [
        { action: 'CREATE', item: { id: 'dup', kind: 'axes' } },
        { action: 'CREATE', item: { id: 'dup', kind: 'axes', label: 'other' } },
      ],
    };
    const result = validateAgentResponse(resp, map);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.some((e) => e.includes('different content'))).toBe(true);
    }
  });

  it('auto-links missing axesId on graphPlot when exactly one axes is created', () => {
    const map = new Map<string, SceneItem>();
    const resp = {
      reply: 'update scene',
      actions: [
        { action: 'CREATE', item: { id: 'ax_new', kind: 'axes' } },
        {
          action: 'CREATE',
          item: {
            id: 'p1',
            kind: 'graphPlot',
            fn: { jsExpr: 'x*x', pyExpr: 'x**2' },
            xDomain: [-1, 1],
          },
        },
      ],
    };
    const result = validateAgentResponse(resp, map);
    expect(result.ok).toBe(true);
    if (result.ok) {
      const plot = result.response.actions[1]!;
      expect(plot.action).toBe('CREATE');
      if (plot.action === 'CREATE' && plot.item.kind === 'graphPlot') {
        expect(plot.item.axesId).toBe('ax_new');
      }
    }
  });

  it('recovers graphPlot fn expression from aliases and derives missing dialect', () => {
    const map = new Map<string, SceneItem>();
    const resp = {
      reply: 'update scene',
      actions: [
        { action: 'CREATE', item: { id: 'ax', kind: 'axes' } },
        {
          action: 'CREATE',
          item: {
            id: 'p_alias',
            kind: 'graphPlot',
            axesId: 'ax',
            fn: { expr: 'x^2' },
          },
        },
        {
          action: 'CREATE',
          item: {
            id: 'p_bare',
            kind: 'graphPlot',
            axesId: 'ax',
            fn: 'Math.sin(x)',
          },
        },
        {
          action: 'CREATE',
          item: {
            id: 'p_jsonly',
            kind: 'graphPlot',
            axesId: 'ax',
            fn: { jsExpr: 'Math.cos(x)' },
          },
        },
      ],
    };
    const result = validateAgentResponse(resp, map);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const [, alias, bare, jsonly] = result.response.actions;
    if (alias?.action === 'CREATE' && alias.item.kind === 'graphPlot') {
      expect(alias.item.fn.jsExpr).toBe('x**2');
      expect(alias.item.fn.pyExpr).toBe('x**2');
    }
    if (bare?.action === 'CREATE' && bare.item.kind === 'graphPlot') {
      expect(bare.item.fn.jsExpr).toBe('Math.sin(x)');
      expect(bare.item.fn.pyExpr).toBe('np.sin(x)');
    }
    if (jsonly?.action === 'CREATE' && jsonly.item.kind === 'graphPlot') {
      expect(jsonly.item.fn.jsExpr).toBe('Math.cos(x)');
      expect(jsonly.item.fn.pyExpr).toBe('np.cos(x)');
    }
  });

  it('rejects graphCurve CREATE without axesId', () => {
    const map = new Map<string, SceneItem>();
    const resp = {
      reply: 'curve',
      actions: [
        {
          action: 'CREATE',
          item: {
            id: 'gc1',
            kind: 'graphCurve',
            curve: {
              jsXExpr: 'Math.cos(t)',
              jsYExpr: 'Math.sin(t)',
              pyXExpr: 'np.cos(t)',
              pyYExpr: 'np.sin(t)',
            },
            tDomain: [0, 6.28],
          },
        },
      ],
    };
    expect(validateAgentResponse(resp, map).ok).toBe(false);
  });

  it('accepts graphCurve CREATE with valid axes and coordinates', () => {
    const map = new Map<string, SceneItem>();
    map.set('ax1', axes('ax1'));
    const resp = {
      reply: 'curve',
      actions: [
        {
          action: 'CREATE',
          item: {
            id: 'gc1',
            kind: 'graphCurve',
            axesId: 'ax1',
            curve: {
              jsXExpr: 'Math.cos(t)',
              jsYExpr: 'Math.sin(t)',
              pyXExpr: 'np.cos(t)',
              pyYExpr: 'np.sin(t)',
            },
            tDomain: [0, 6.28],
          },
        },
      ],
    };
    const result = validateAgentResponse(resp, map);
    expect(result.ok).toBe(true);
  });

  it('auto-links missing axesId on graphCurve when exactly one axes is created', () => {
    const map = new Map<string, SceneItem>();
    const resp = {
      reply: 'curve',
      actions: [
        { action: 'CREATE', item: { id: 'ax_new', kind: 'axes' } },
        {
          action: 'CREATE',
          item: {
            id: 'gc1',
            kind: 'graphCurve',
            curve: {
              jsXExpr: 't',
              jsYExpr: 't',
              pyXExpr: 't',
              pyYExpr: 't',
            },
            tDomain: [0, 1],
          },
        },
      ],
    };
    const result = validateAgentResponse(resp, map);
    expect(result.ok).toBe(true);
    if (result.ok) {
      const c = result.response.actions[1]!;
      expect(c.action).toBe('CREATE');
      if (c.action === 'CREATE' && c.item.kind === 'graphCurve') {
        expect(c.item.axesId).toBe('ax_new');
      }
    }
  });

  it('rejects graphCurve when a coordinate expression is missing', () => {
    const map = new Map<string, SceneItem>();
    map.set('ax1', axes('ax1'));
    const resp = {
      reply: 'bad',
      actions: [
        {
          action: 'CREATE',
          item: {
            id: 'gc1',
            kind: 'graphCurve',
            axesId: 'ax1',
            curve: {
              jsXExpr: 't',
              pyXExpr: 't',
            },
            tDomain: [0, 1],
          },
        },
      ],
    };
    expect(validateAgentResponse(resp, map).ok).toBe(false);
  });

  it('accepts a pure-chat reply with empty actions array', () => {
    const map = new Map<string, SceneItem>();
    const resp = { reply: 'Sure, I can help with that.', actions: [] };
    const result = validateAgentResponse(resp, map);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.response.reply).toBe('Sure, I can help with that.');
      expect(result.response.actions).toEqual([]);
    }
  });

  it('accepts a pure-chat reply when actions is omitted', () => {
    const map = new Map<string, SceneItem>();
    const resp = { reply: 'What duration should the wave have?' };
    const result = validateAgentResponse(resp, map);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.response.actions).toEqual([]);
    }
  });

  it('rejects a response missing a non-empty reply', () => {
    const map = new Map<string, SceneItem>();
    const resp = { actions: [] };
    const result = validateAgentResponse(resp, map);
    expect(result.ok).toBe(false);
  });

  it('accepts legacy rationale field as a reply fallback', () => {
    const map = new Map<string, SceneItem>();
    const resp = { rationale: 'legacy text', actions: [] };
    const result = validateAgentResponse(resp, map);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.response.reply).toBe('legacy text');
  });

  it('surfaces a thinking field when the provider supplied one', () => {
    const map = new Map<string, SceneItem>();
    const resp = {
      reply: 'ok',
      actions: [],
      thinking: 'I am pondering axes ranges.',
    };
    const result = validateAgentResponse(resp, map);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.response.thinking).toMatch(/pondering/);
  });

  it('accepts a graphFunctionSeries CREATE and fills missing sub-objects', () => {
    const map = new Map<string, SceneItem>();
    map.set('ax1', axes('ax1'));
    const resp = {
      reply: 'add series',
      actions: [
        {
          action: 'CREATE',
          item: {
            id: 'fs1',
            kind: 'graphFunctionSeries',
            axesId: 'ax1',
            jsExpr: 'x^n / n',
            nMin: 1,
            nMax: 4,
          },
        },
      ],
    };
    const result = validateAgentResponse(resp, map);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const created = result.response.actions[0]!;
    expect(created.action).toBe('CREATE');
    if (created.action !== 'CREATE' || created.item.kind !== 'graphFunctionSeries') {
      throw new Error('unexpected action shape');
    }
    const fs = created.item;
    expect(fs.jsExpr).toBe('x**n / n');
    expect(fs.pyExpr).toBe('x**n / n');
    expect(fs.nMin).toBe(1);
    expect(fs.nMax).toBe(4);
    expect(fs.mode).toBe('accumulation');
    expect(fs.perN).toEqual({});
    expect(fs.defaults).toMatchObject({ color: '#3b82f6', lineStyle: 'solid' });
    expect(fs.duration).toBe(functionSeriesTotalDuration(fs));
  });

  it('accepts graphFunctionSeries CREATE with full basic fields (Copilot slice)', () => {
    const map = new Map<string, SceneItem>();
    map.set('ax1', axes('ax1'));
    const resp = {
      reply: 'add series',
      actions: [
        {
          action: 'CREATE',
          item: {
            id: 'series1',
            kind: 'graphFunctionSeries',
            axesId: 'ax1',
            jsExpr: 'Math.sin(n*x)/n',
            pyExpr: 'np.sin(n*x)/n',
            nMin: 1,
            nMax: 8,
            displayMode: 'individual',
            mode: 'accumulation',
            startTime: 0,
            duration: 4,
          },
        },
      ],
    };
    const result = validateAgentResponse(resp, map);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const created = result.response.actions[0]!;
    expect(created.action).toBe('CREATE');
    if (created.action !== 'CREATE' || created.item.kind !== 'graphFunctionSeries') {
      throw new Error('unexpected action shape');
    }
    const fs = created.item;
    expect(fs.jsExpr).toBe('Math.sin(n*x)/n');
    expect(fs.pyExpr).toBe('np.sin(n*x)/n');
    expect(fs.nMin).toBe(1);
    expect(fs.nMax).toBe(8);
    expect(fs.displayMode).toBe('individual');
    expect(fs.mode).toBe('accumulation');
    expect(fs.startTime).toBe(0);
    expect(fs.duration).toBe(4);
    expect(fs.perN).toEqual({});
  });

  it('accepts a vector graphField CREATE', () => {
    const map = new Map<string, SceneItem>();
    map.set('ax1', axes('ax1'));
    const resp = {
      reply: 'field',
      actions: [
        {
          action: 'CREATE',
          item: {
            id: 'gf1',
            kind: 'graphField',
            axesId: 'ax1',
            fieldMode: 'vector',
            jsExprP: '1',
            pyExprP: '1',
            jsExprQ: '0',
            pyExprQ: '0',
          },
        },
      ],
    };
    const result = validateAgentResponse(resp, map);
    expect(result.ok).toBe(true);
  });

  it('swaps nMin/nMax when the LLM reverses them', () => {
    const map = new Map<string, SceneItem>();
    map.set('ax1', axes('ax1'));
    const resp = {
      reply: 'series',
      actions: [
        {
          action: 'CREATE',
          item: {
            id: 'fs1',
            kind: 'graphFunctionSeries',
            axesId: 'ax1',
            jsExpr: 'Math.sin(n*x)',
            pyExpr: 'np.sin(n*x)',
            nMin: 7,
            nMax: 2,
          },
        },
      ],
    };
    const result = validateAgentResponse(resp, map);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const act = result.response.actions[0]!;
    if (act.action !== 'CREATE' || act.item.kind !== 'graphFunctionSeries') {
      throw new Error('unexpected action shape');
    }
    expect(act.item.nMin).toBe(2);
    expect(act.item.nMax).toBe(7);
  });

  it('swaps nMin 8 and nMax 1 to 1..8', () => {
    const map = new Map<string, SceneItem>();
    map.set('ax1', axes('ax1'));
    const resp = {
      reply: 'series',
      actions: [
        {
          action: 'CREATE',
          item: {
            id: 'fs1',
            kind: 'graphFunctionSeries',
            axesId: 'ax1',
            jsExpr: 'x**n',
            pyExpr: 'x**n',
            nMin: 8,
            nMax: 1,
          },
        },
      ],
    };
    const result = validateAgentResponse(resp, map);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const act = result.response.actions[0]!;
    if (act.action !== 'CREATE' || act.item.kind !== 'graphFunctionSeries') {
      throw new Error('unexpected action shape');
    }
    expect(act.item.nMin).toBe(1);
    expect(act.item.nMax).toBe(8);
  });

  it('rejects graphFunctionSeries with no resolvable axesId', () => {
    const map = new Map<string, SceneItem>();
    const resp = {
      reply: 'series',
      actions: [
        {
          action: 'CREATE',
          item: {
            id: 'fs1',
            kind: 'graphFunctionSeries',
            jsExpr: 'Math.sin(n*x)',
            pyExpr: 'np.sin(n*x)',
            nMin: 1,
            nMax: 3,
          },
        },
      ],
    };
    const result = validateAgentResponse(resp, map);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.some((e) => /axesId is required/.test(e))).toBe(true);
    }
  });

  it('rejects graphFunctionSeries when axesId points at no axes', () => {
    const map = new Map<string, SceneItem>();
    map.set('ax1', axes('ax1'));
    const resp = {
      reply: 'series',
      actions: [
        {
          action: 'CREATE',
          item: {
            id: 'fs1',
            kind: 'graphFunctionSeries',
            axesId: 'ghost_axes',
            jsExpr: 'Math.sin(n*x)',
            pyExpr: 'np.sin(n*x)',
            nMin: 1,
            nMax: 3,
          },
        },
      ],
    };
    const result = validateAgentResponse(resp, map);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.join(' ')).toMatch(/axesId/);
    }
  });

  it('rejects graphFunctionSeries CREATE with no expressions', () => {
    const map = new Map<string, SceneItem>();
    map.set('ax1', axes('ax1'));
    const resp = {
      reply: 'series',
      actions: [
        {
          action: 'CREATE',
          item: {
            id: 'fs1',
            kind: 'graphFunctionSeries',
            axesId: 'ax1',
            nMin: 1,
            nMax: 3,
          },
        },
      ],
    };
    const result = validateAgentResponse(resp, map);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.some((e) => /graphFunctionSeries/.test(e))).toBe(true);
    }
  });

  it('recovers graphFunctionSeries jsExpr/pyExpr from top-level expr alias', () => {
    const map = new Map<string, SceneItem>();
    map.set('ax1', axes('ax1'));
    const resp = {
      reply: 'series',
      actions: [
        {
          action: 'CREATE',
          item: {
            id: 'fs1',
            kind: 'graphFunctionSeries',
            axesId: 'ax1',
            expr: 'x^n',
            nMin: 0,
            nMax: 3,
          },
        },
      ],
    };
    const result = validateAgentResponse(resp, map);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const act = result.response.actions[0]!;
    if (act.action !== 'CREATE' || act.item.kind !== 'graphFunctionSeries') {
      throw new Error('unexpected action shape');
    }
    expect(act.item.jsExpr).toBe('x**n');
    expect(act.item.pyExpr).toBe('x**n');
    expect(act.item.nMin).toBe(0);
    expect(act.item.nMax).toBe(3);
  });

  it('auto-links axesId for graphFunctionSeries when exactly one axes is created', () => {
    const map = new Map<string, SceneItem>();
    const resp = {
      reply: 'series',
      actions: [
        { action: 'CREATE', item: { id: 'ax_new', kind: 'axes' } },
        {
          action: 'CREATE',
          item: {
            id: 'fs1',
            kind: 'graphFunctionSeries',
            jsExpr: 'Math.sin(n*x)',
            pyExpr: 'np.sin(n*x)',
            nMin: 1,
            nMax: 3,
          },
        },
      ],
    };
    const result = validateAgentResponse(resp, map);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const fsAction = result.response.actions[1]!;
    if (fsAction.action !== 'CREATE' || fsAction.item.kind !== 'graphFunctionSeries') {
      throw new Error('unexpected action shape');
    }
    expect(fsAction.item.axesId).toBe('ax_new');
    expect(fsAction.item.duration).toBe(functionSeriesTotalDuration(fsAction.item));
  });

  it('normalizes perN UPDATE keys and maps waitAfterSec to waitAfter', () => {
    const map = new Map<string, SceneItem>();
    map.set('ax1', axes('ax1'));
    const existingFs: GraphFunctionSeriesItem = {
      id: 'fs1',
      kind: 'graphFunctionSeries',
      label: 'series',
      layer: 0,
      startTime: 0,
      duration: 5,
      x: 0,
      y: 0,
      scale: 1,
      posSteps: [{ kind: 'absolute' }],
      audioTrackId: null,
      axesId: 'ax1',
      jsExpr: 'Math.sin(n*x)',
      pyExpr: 'np.sin(n*x)',
      nMin: 1,
      nMax: 4,
      mode: 'accumulation',
      displayMode: 'individual',
      xDomain: null,
      defaults: {
        color: '#3b82f6',
        strokeWidth: 4,
        lineStyle: 'solid',
        animDuration: 1,
        waitAfter: 0.3,
      },
      perN: {},
      perNErrors: {},
      topLevelError: null,
    };
    map.set('fs1', existingFs);
    const resp = {
      reply: 'color curve 3',
      actions: [
        {
          action: 'UPDATE',
          itemId: 'fs1',
          updates: {
            perN: {
              '3': { color: '#FF0000', waitAfterSec: 1 },
              garbage: { color: '#fff' },
            },
          },
        },
      ],
    };
    const result = validateAgentResponse(resp, map);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const act = result.response.actions[0]!;
    if (act.action !== 'UPDATE') throw new Error('expected UPDATE');
    const perN = (act.updates as Partial<GraphFunctionSeriesItem>).perN;
    expect(perN).toEqual({ '3': { color: '#FF0000', waitAfter: 1 } });
  });

  it('accepts an exit_animation targeting a graphFunctionSeries', () => {
    const map = new Map<string, SceneItem>();
    map.set('ax1', axes('ax1'));
    const existingFs: GraphFunctionSeriesItem = {
      id: 'fs1',
      kind: 'graphFunctionSeries',
      label: 'series',
      layer: 0,
      startTime: 0,
      duration: 5,
      x: 0,
      y: 0,
      scale: 1,
      posSteps: [{ kind: 'absolute' }],
      audioTrackId: null,
      axesId: 'ax1',
      jsExpr: 'Math.sin(n*x)',
      pyExpr: 'np.sin(n*x)',
      nMin: 1,
      nMax: 4,
      mode: 'accumulation',
      displayMode: 'individual',
      xDomain: null,
      defaults: {
        color: '#3b82f6',
        strokeWidth: 4,
        lineStyle: 'solid',
        animDuration: 1,
        waitAfter: 0.3,
      },
      perN: {},
      perNErrors: {},
      topLevelError: null,
    };
    map.set('fs1', existingFs);
    const resp = {
      reply: 'fade the series out',
      actions: [
        {
          action: 'CREATE',
          item: {
            id: 'ex1',
            kind: 'exit_animation',
            label: 'יציאת סדרה',
            startTime: 6,
            duration: 1,
            targets: [{ targetId: 'fs1', animStyle: 'uncreate' }],
          },
        },
      ],
    };
    const result = validateAgentResponse(resp, map);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const ex = result.response.actions[0]!;
    if (ex.action !== 'CREATE' || ex.item.kind !== 'exit_animation') {
      throw new Error('expected exit_animation CREATE');
    }
    expect(ex.item.targets).toEqual([
      { targetId: 'fs1', animStyle: 'uncreate' },
    ]);
  });

  it('accepts an exit_animation targeting a function series created in the same batch', () => {
    const map = new Map<string, SceneItem>();
    map.set('ax1', axes('ax1'));
    const resp = {
      reply: 'series and its exit',
      actions: [
        {
          action: 'CREATE',
          item: {
            id: 'fs1',
            kind: 'graphFunctionSeries',
            axesId: 'ax1',
            jsExpr: 'Math.sin(n*x)',
            pyExpr: 'np.sin(n*x)',
            nMin: 1,
            nMax: 3,
          },
        },
        {
          action: 'CREATE',
          item: {
            id: 'ex1',
            kind: 'exit_animation',
            label: 'יציאה',
            startTime: 6,
            duration: 1,
            targets: [{ targetId: 'fs1', animStyle: 'fade_out' }],
          },
        },
      ],
    };
    const result = validateAgentResponse(resp, map);
    expect(result.ok).toBe(true);
  });

  it('rejects an exit_animation whose targetId does not exist', () => {
    const map = new Map<string, SceneItem>();
    const resp = {
      reply: 'bad exit',
      actions: [
        {
          action: 'CREATE',
          item: {
            id: 'ex1',
            kind: 'exit_animation',
            label: 'x',
            startTime: 1,
            duration: 1,
            targets: [{ targetId: 'missing', animStyle: 'fade_out' }],
          },
        },
      ],
    };
    const result = validateAgentResponse(resp, map);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(
        result.errors.some((e) => /unknown item "missing"/.test(e)),
      ).toBe(true);
    }
  });

  it('coerces an unknown animStyle to fade_out', () => {
    const map = new Map<string, SceneItem>();
    map.set('tl1', textLine('tl1'));
    const resp = {
      reply: 'exit',
      actions: [
        {
          action: 'CREATE',
          item: {
            id: 'ex1',
            kind: 'exit_animation',
            label: 'x',
            startTime: 5,
            duration: 1,
            targets: [{ targetId: 'tl1', animStyle: 'explode' }],
          },
        },
      ],
    };
    const result = validateAgentResponse(resp, map);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const ex = result.response.actions[0]!;
    if (ex.action !== 'CREATE' || ex.item.kind !== 'exit_animation') {
      throw new Error('expected exit_animation CREATE');
    }
    expect(ex.item.targets[0]!.animStyle).toBe('fade_out');
  });

  it('accepts a blink_animation targeting a text line', () => {
    const map = new Map<string, SceneItem>([['tl1', textLine('tl1')]]);
    const resp = {
      reply: 'blink',
      actions: [
        {
          action: 'CREATE',
          item: {
            id: 'b1',
            kind: 'blink_animation',
            label: 'pulse',
            startTime: 1,
            duration: 0.5,
            repetitions: 1,
            targets: [{ targetId: 'tl1', mode: 'scale', scaleFactor: 1.2 }],
          },
        },
      ],
    };
    const result = validateAgentResponse(resp, map);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const act = result.response.actions[0]!;
    if (act.action !== 'CREATE' || act.item.kind !== 'blink_animation') {
      throw new Error('expected blink_animation CREATE');
    }
    expect(act.item.targets[0]!.mode).toBe('scale');
    expect(act.item.repetitions).toBe(1);
  });

  it('does not auto-link axesId when multiple axes are being created', () => {
    const map = new Map<string, SceneItem>();
    const resp = {
      reply: 'update scene',
      actions: [
        { action: 'CREATE', item: { id: 'ax_a', kind: 'axes' } },
        { action: 'CREATE', item: { id: 'ax_b', kind: 'axes' } },
        {
          action: 'CREATE',
          item: { id: 'p1', kind: 'graphPlot', fn: { jsExpr: 'x', pyExpr: 'x' } },
        },
      ],
    };
    const result = validateAgentResponse(resp, map);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.some((e) => e.includes('axesId is required'))).toBe(true);
    }
  });

  it('normalizes polyline CREATE with ordered points and arrow flags', () => {
    const map = new Map<string, SceneItem>();
    const resp = {
      reply: 'polyline',
      actions: [
        {
          action: 'CREATE',
          item: {
            id: 'pl1',
            kind: 'shape',
            label: 'Poly',
            shapeType: 'polyline',
            points: [
              { x: 0, y: 0 },
              { x: 1, y: 2 },
            ],
            tailArrow: true,
            headArrow: false,
          },
        },
      ],
    };
    const result = validateAgentResponse(resp, map);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const act = result.response.actions[0]!;
    if (act.action !== 'CREATE' || act.item.kind !== 'shape') {
      throw new Error('expected shape CREATE');
    }
    expect(act.item.shapeType).toBe('polyline');
    expect(act.item.points).toEqual([
      { x: 0, y: 0 },
      { x: 1, y: 2 },
    ]);
    expect(act.item.tailArrow).toBe(true);
    expect(act.item.headArrow).toBe(false);
  });

  it('defaults sparse polyline points and missing arrow flags', () => {
    const map = new Map<string, SceneItem>();
    const resp = {
      reply: 'bad points',
      actions: [
        {
          action: 'CREATE',
          item: {
            id: 'pl2',
            kind: 'shape',
            label: 'P2',
            shapeType: 'polyline',
            points: [{ x: 0, y: 0 }],
          },
        },
      ],
    };
    const result = validateAgentResponse(resp, map);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const act = result.response.actions[0]!;
    if (act.action !== 'CREATE' || act.item.kind !== 'shape') {
      throw new Error('expected shape CREATE');
    }
    expect(act.item.points.length).toBeGreaterThanOrEqual(2);
    expect(act.item.tailArrow).toBe(false);
    expect(act.item.headArrow).toBe(false);
  });
});

describe('expression pair normalization', () => {
  it('repairs ^ and derives the missing dialect on graphCurve CREATE', () => {
    const map = new Map<string, SceneItem>();
    map.set('ax1', axes('ax1'));
    const result = validateAgentResponse(
      {
        reply: 'add curve',
        actions: [
          {
            action: 'CREATE',
            item: {
              id: 'c1',
              kind: 'graphCurve',
              axesId: 'ax1',
              curve: {
                jsXExpr: 't^2',
                jsYExpr: 'Math.sin(t)',
                pyYExpr: 'np.sin(t)',
              },
              tDomain: [0, 6.28],
            },
          },
        ],
      },
      map,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const act = result.response.actions[0]!;
    if (act.action !== 'CREATE' || act.item.kind !== 'graphCurve') {
      throw new Error('expected graphCurve CREATE');
    }
    expect(act.item.curve.jsXExpr).toBe('t**2');
    expect(act.item.curve.pyXExpr).toBe('t**2');
    expect(act.item.curve.jsYExpr).toBe('Math.sin(t)');
    expect(act.item.curve.pyYExpr).toBe('np.sin(t)');
  });

  it('rejects graphCurve CREATE with a coordinate missing both dialects', () => {
    const map = new Map<string, SceneItem>();
    map.set('ax1', axes('ax1'));
    const result = validateAgentResponse(
      {
        reply: 'bad curve',
        actions: [
          {
            action: 'CREATE',
            item: {
              id: 'c1',
              kind: 'graphCurve',
              axesId: 'ax1',
              curve: { jsXExpr: 't', pyXExpr: 't' },
              tDomain: [0, 1],
            },
          },
        ],
      },
      map,
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.some((e) => /y\(t\)/.test(e))).toBe(true);
    }
  });

  it('repairs ^ and derives the missing dialect on graphPointSequence CREATE', () => {
    const map = new Map<string, SceneItem>();
    map.set('ax1', axes('ax1'));
    const result = validateAgentResponse(
      {
        reply: 'add sequence',
        actions: [
          {
            action: 'CREATE',
            item: {
              id: 'ps1',
              kind: 'graphPointSequence',
              axesId: 'ax1',
              jsXExpr: 'n',
              pyXExpr: 'n',
              jsYExpr: 'n^2',
              nMin: 1,
              nMax: 5,
            },
          },
        ],
      },
      map,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const act = result.response.actions[0]!;
    if (act.action !== 'CREATE' || act.item.kind !== 'graphPointSequence') {
      throw new Error('expected graphPointSequence CREATE');
    }
    expect(act.item.jsYExpr).toBe('n**2');
    expect(act.item.pyYExpr).toBe('n**2');
  });

  it('repairs ^ and derives the missing dialect on target_animation parametricPath CREATE', () => {
    const map = new Map<string, SceneItem>();
    map.set('tl1', textLine('tl1'));
    const result = validateAgentResponse(
      {
        reply: 'move along path',
        actions: [
          {
            action: 'CREATE',
            item: {
              id: 'ta1',
              kind: 'target_animation',
              label: 'path move',
              mode: 'path',
              startTime: 1,
              duration: 1.5,
              targets: [
                {
                  targetId: 'tl1',
                  pathKind: 'parametric',
                  parametricPath: {
                    jsXExpr: 't^2',
                    jsYExpr: 'Math.sin(t)',
                    pyYExpr: 'np.sin(t)',
                    tMin: 0,
                    tMax: 6.28,
                  },
                },
              ],
            },
          },
        ],
      },
      map,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const act = result.response.actions[0]!;
    if (act.action !== 'CREATE' || act.item.kind !== 'target_animation') {
      throw new Error('expected target_animation CREATE');
    }
    const pp = act.item.targets[0]!.parametricPath!;
    expect(pp.jsXExpr).toBe('t**2');
    expect(pp.pyXExpr).toBe('t**2');
    expect(pp.jsYExpr).toBe('Math.sin(t)');
    expect(pp.pyYExpr).toBe('np.sin(t)');
  });

  it('keeps 0 defaults for wholly missing TA parametric axes', () => {
    const map = new Map<string, SceneItem>();
    map.set('tl1', textLine('tl1'));
    const result = validateAgentResponse(
      {
        reply: 'path with defaults',
        actions: [
          {
            action: 'CREATE',
            item: {
              id: 'ta1',
              kind: 'target_animation',
              label: 'path',
              mode: 'path',
              startTime: 1,
              duration: 1,
              targets: [
                {
                  targetId: 'tl1',
                  pathKind: 'parametric',
                  parametricPath: { tMin: 0, tMax: 1 },
                },
              ],
            },
          },
        ],
      },
      map,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const act = result.response.actions[0]!;
    if (act.action !== 'CREATE' || act.item.kind !== 'target_animation') {
      throw new Error('expected target_animation CREATE');
    }
    const pp = act.item.targets[0]!.parametricPath!;
    expect(pp.jsXExpr).toBe('0');
    expect(pp.pyXExpr).toBe('0');
    expect(pp.jsYExpr).toBe('0');
    expect(pp.pyYExpr).toBe('0');
  });
});

describe('expression pair UPDATE normalization', () => {
  it('repairs graphPlot fn UPDATE without dropping sibling fields', () => {
    const map = new Map<string, SceneItem>();
    map.set('ax1', axes('ax1'));
    map.set('p1', {
      id: 'p1',
      kind: 'graphPlot',
      label: 'plot',
      layer: 0,
      startTime: 0,
      duration: 2,
      x: 0,
      y: 0,
      scale: 1,
      posSteps: [{ kind: 'absolute' }],
      audioTrackId: null,
      axesId: 'ax1',
      fn: { id: 'p1_fn', jsExpr: 'x', pyExpr: 'x', color: '#3b82f6', label: '' },
      xDomain: null,
      strokeWidth: 2,
    });
    const result = validateAgentResponse(
      {
        reply: 'square it',
        actions: [
          {
            action: 'UPDATE',
            itemId: 'p1',
            updates: { fn: { jsExpr: 'x^2', color: '#ff0000' } },
          },
        ],
      },
      map,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const act = result.response.actions[0]!;
    if (act.action !== 'UPDATE') throw new Error('expected UPDATE');
    const fn = (act.updates as Record<string, unknown>).fn as Record<
      string,
      unknown
    >;
    expect(fn.jsExpr).toBe('x**2');
    expect(fn.pyExpr).toBe('x**2');
    expect(fn.color).toBe('#ff0000');
  });

  it('repairs graphCurve UPDATE without dropping sibling curve fields', () => {
    const map = new Map<string, SceneItem>();
    map.set('ax1', axes('ax1'));
    map.set('c1', {
      id: 'c1',
      kind: 'graphCurve',
      label: 'curve',
      layer: 0,
      startTime: 0,
      duration: 2,
      x: 0,
      y: 0,
      scale: 1,
      posSteps: [{ kind: 'absolute' }],
      audioTrackId: null,
      axesId: 'ax1',
      curve: {
        id: 'c1_curve',
        jsXExpr: 't',
        jsYExpr: 't',
        pyXExpr: 't',
        pyYExpr: 't',
        color: '#3b82f6',
        label: '',
      },
      tDomain: [0, 6.28],
      strokeWidth: 2,
    });
    const result = validateAgentResponse(
      {
        reply: 'retarget x',
        actions: [
          {
            action: 'UPDATE',
            itemId: 'c1',
            updates: { curve: { jsXExpr: 't^2', color: '#ff0000' } },
          },
        ],
      },
      map,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const act = result.response.actions[0]!;
    if (act.action !== 'UPDATE') throw new Error('expected UPDATE');
    const updates = act.updates as Record<string, unknown>;
    const curve = updates.curve as Record<string, unknown>;
    expect(curve.jsXExpr).toBe('t**2');
    expect(curve.pyXExpr).toBe('t**2');
    expect(curve.color).toBe('#ff0000');
  });

  it('folds top-level coordinate aliases into curve on UPDATE', () => {
    const map = new Map<string, SceneItem>();
    map.set('ax1', axes('ax1'));
    map.set('c1', {
      id: 'c1',
      kind: 'graphCurve',
      label: 'curve',
      layer: 0,
      startTime: 0,
      duration: 2,
      x: 0,
      y: 0,
      scale: 1,
      posSteps: [{ kind: 'absolute' }],
      audioTrackId: null,
      axesId: 'ax1',
      curve: {
        id: 'c1_curve',
        jsXExpr: 't',
        jsYExpr: 't',
        pyXExpr: 't',
        pyYExpr: 't',
        color: '#3b82f6',
        label: '',
      },
      tDomain: [0, 6.28],
      strokeWidth: 2,
    });
    const result = validateAgentResponse(
      {
        reply: 'retarget x',
        actions: [
          {
            action: 'UPDATE',
            itemId: 'c1',
            updates: { jsXExpr: 't^2' },
          },
        ],
      },
      map,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const act = result.response.actions[0]!;
    if (act.action !== 'UPDATE') throw new Error('expected UPDATE');
    const updates = act.updates as Record<string, unknown>;
    const curve = updates.curve as Record<string, unknown>;
    expect(curve.jsXExpr).toBe('t**2');
    expect(curve.pyXExpr).toBe('t**2');
    expect('jsXExpr' in updates).toBe(false);
  });

  it('repairs target_animation parametricPath UPDATE preserving sibling row fields', () => {
    const map = new Map<string, SceneItem>();
    map.set('tl1', textLine('tl1'));
    map.set('ta1', {
      id: 'ta1',
      kind: 'target_animation',
      label: 'path',
      layer: 0,
      startTime: 1,
      duration: 1.5,
      mode: 'path',
      targets: [
        {
          targetId: 'tl1',
          pathKind: 'parametric',
          parametricPath: {
            jsXExpr: 't',
            jsYExpr: 't',
            pyXExpr: 't',
            pyYExpr: 't',
            tMin: 0,
            tMax: 6.28,
          },
        },
      ],
    });
    const result = validateAgentResponse(
      {
        reply: 'steepen path',
        actions: [
          {
            action: 'UPDATE',
            itemId: 'ta1',
            updates: {
              targets: [
                {
                  targetId: 'tl1',
                  pathKind: 'parametric',
                  parametricPath: { jsXExpr: 't^2' },
                },
              ],
            },
          },
        ],
      },
      map,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const act = result.response.actions[0]!;
    if (act.action !== 'UPDATE') throw new Error('expected UPDATE');
    const targets = (act.updates as Record<string, unknown>).targets as Record<
      string,
      unknown
    >[];
    const pp = (targets[0]! as Record<string, unknown>)
      .parametricPath as Record<string, unknown>;
    expect(pp.jsXExpr).toBe('t**2');
    expect(pp.pyXExpr).toBe('t**2');
    // Untouched axes stay absent here; commit deep-merges the row over the
    // stored one so the y(t) pair survives (covered in commit.test.ts).
    expect('jsYExpr' in pp).toBe(false);
    expect(targets[0]!.pathKind).toBe('parametric');
  });

  it('repairs graphPointSequence axis UPDATE', () => {
    const map = new Map<string, SceneItem>();
    map.set('ax1', axes('ax1'));
    map.set('ps1', {
      id: 'ps1',
      kind: 'graphPointSequence',
      label: 'seq',
      layer: 0,
      startTime: 0,
      duration: 5,
      x: 0,
      y: 0,
      scale: 1,
      posSteps: [{ kind: 'absolute' }],
      audioTrackId: null,
      axesId: 'ax1',
      jsXExpr: 'n',
      jsYExpr: '0',
      pyXExpr: 'n',
      pyYExpr: '0',
      nMin: 1,
      nMax: 5,
      mode: 'accumulation',
      defaults: {
        color: '#3b82f6',
        pointRadius: 0.08,
        animDuration: 1,
        waitAfter: 0.3,
      },
      perN: {},
    });
    const result = validateAgentResponse(
      {
        reply: 'parabola',
        actions: [
          {
            action: 'UPDATE',
            itemId: 'ps1',
            updates: { jsYExpr: 'n^2' },
          },
        ],
      },
      map,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const act = result.response.actions[0]!;
    if (act.action !== 'UPDATE') throw new Error('expected UPDATE');
    const updates = act.updates as Record<string, unknown>;
    expect(updates.jsYExpr).toBe('n**2');
    expect(updates.pyYExpr).toBe('n**2');
    expect(updates.jsXExpr).toBeUndefined();
  });
});

describe('allowed kind boundary', () => {
  it('rejects graphArea CREATE', () => {
    const map = new Map<string, SceneItem>();
    const result = validateAgentResponse(
      {
        reply: 'add area',
        actions: [
          { action: 'CREATE', item: { id: 'a1', kind: 'graphArea' } },
        ],
      },
      map,
    );
    expect(result.ok).toBe(false);
  });

  it('rejects graphField CREATE', () => {
    const map = new Map<string, SceneItem>();
    const result = validateAgentResponse(
      {
        reply: 'add field',
        actions: [
          { action: 'CREATE', item: { id: 'f1', kind: 'graphField' } },
        ],
      },
      map,
    );
    expect(result.ok).toBe(false);
  });
});

describe('frameId validation', () => {
  const frameCtx = {
    frameIds: ['f1', 'f2'],
    activeFrameId: 'f2',
    startFrameId: 'f1',
  };

  it('stamps the active frame onto drawable CREATEs missing frameId', () => {
    const map = new Map<string, SceneItem>();
    const result = validateAgentResponse(
      {
        reply: 'add a line',
        actions: [
          {
            action: 'CREATE',
            item: {
              id: 'tl9',
              kind: 'textLine',
              label: 'Title',
              raw: 'hello $x$',
              font: 'Alef',
              startTime: 0,
              duration: 2,
            },
          },
        ],
      },
      map,
      frameCtx,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const act = result.response.actions[0]!;
    if (act.action !== 'CREATE' || act.item.kind !== 'textLine') {
      throw new Error('expected textLine CREATE');
    }
    expect(act.item.frameId).toBe('f2');
  });

  it('keeps an explicit valid frameId on CREATE', () => {
    const map = new Map<string, SceneItem>();
    const result = validateAgentResponse(
      {
        reply: 'add axes to frame 1',
        actions: [
          {
            action: 'CREATE',
            item: {
              id: 'ax9',
              kind: 'axes',
              label: 'Axes',
              frameId: 'f1',
              xRange: [0, 10, 1],
              yRange: [0, 10, 1],
            },
          },
        ],
      },
      map,
      frameCtx,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const act = result.response.actions[0]!;
    if (act.action !== 'CREATE' || act.item.kind !== 'axes') {
      throw new Error('expected axes CREATE');
    }
    expect(act.item.frameId).toBe('f1');
  });

  it('rejects CREATE with an unknown frameId', () => {
    const map = new Map<string, SceneItem>();
    const result = validateAgentResponse(
      {
        reply: 'bad frame',
        actions: [
          {
            action: 'CREATE',
            item: {
              id: 'tl9',
              kind: 'textLine',
              label: 'Title',
              raw: 'hello',
              frameId: 'nope',
            },
          },
        ],
      },
      map,
      frameCtx,
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.some((e) => /frameId "nope"/.test(e))).toBe(true);
    }
  });

  it('rejects UPDATE that sets an unknown frameId', () => {
    const map = new Map<string, SceneItem>();
    map.set('tl1', textLine('tl1'));
    const result = validateAgentResponse(
      {
        reply: 'move frame',
        actions: [
          { action: 'UPDATE', itemId: 'tl1', updates: { frameId: 'nope' } },
        ],
      },
      map,
      frameCtx,
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.some((e) => /frameId "nope"/.test(e))).toBe(true);
    }
  });

  it('drops frameId on exit_animation CREATE instead of failing', () => {
    const map = new Map<string, SceneItem>();
    map.set('tl1', textLine('tl1'));
    const result = validateAgentResponse(
      {
        reply: 'exit with stray frame',
        actions: [
          {
            action: 'CREATE',
            item: {
              id: 'ex9',
              kind: 'exit_animation',
              label: 'Exit',
              startTime: 4,
              duration: 1,
              frameId: 'f1',
              targets: [{ targetId: 'tl1', animStyle: 'fade_out' }],
            },
          },
        ],
      },
      map,
      frameCtx,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const act = result.response.actions[0]!;
    if (act.action !== 'CREATE' || act.item.kind !== 'exit_animation') {
      throw new Error('expected exit_animation CREATE');
    }
    expect('frameId' in act.item).toBe(false);
  });

  it('accepts blink_animation CREATE without frameId', () => {
    const map = new Map<string, SceneItem>();
    map.set('tl1', textLine('tl1'));
    const result = validateAgentResponse(
      {
        reply: 'blink',
        actions: [
          {
            action: 'CREATE',
            item: {
              id: 'bl9',
              kind: 'blink_animation',
              label: 'Blink',
              startTime: 1,
              duration: 0.5,
              repetitions: 1,
              targets: [{ targetId: 'tl1', mode: 'scale' }],
            },
          },
        ],
      },
      map,
      frameCtx,
    );
    expect(result.ok).toBe(true);
  });
});

describe('textLine base direction and English font', () => {
  it('keeps ltr and a trimmed English font on CREATE, and drops other directions', () => {
    const result = validateAgentResponse(
      {
        reply: 'add lines',
        actions: [
          {
            action: 'CREATE',
            item: {
              id: 'tlE', kind: 'textLine', raw: 'The function $f$', font: 'Alef',
              startTime: 0, duration: 2, baseDir: 'ltr', englishFont: '  Latin Modern Roman ',
            },
          },
          {
            action: 'CREATE',
            item: {
              id: 'tlH', kind: 'textLine', raw: 'שלום', font: 'Alef',
              startTime: 0, duration: 2, baseDir: 'sideways', englishFont: ' ',
            },
          },
        ],
      },
      new Map<string, SceneItem>(),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const [ltr, rtl] = result.response.actions.map((a) =>
      a.action === 'CREATE' && a.item.kind === 'textLine' ? a.item : null,
    );
    expect(ltr?.baseDir).toBe('ltr');
    expect(ltr?.englishFont).toBe('Latin Modern Roman');
    expect(rtl?.baseDir).toBeUndefined();
    expect(rtl?.englishFont).toBeUndefined();
  });

  it('normalizes baseDir on UPDATE', () => {
    const map = new Map<string, SceneItem>([['tl1', textLine('tl1')]]);
    const result = validateAgentResponse(
      {
        reply: 'switch direction',
        actions: [{ action: 'UPDATE', itemId: 'tl1', updates: { baseDir: 'LTR!' } }],
      },
      map,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const act = result.response.actions[0]!;
    if (act.action !== 'UPDATE') throw new Error('expected UPDATE');
    expect('baseDir' in act.updates && act.updates.baseDir).toBeUndefined();
  });
});

describe('validator guard rails', () => {
  it('rejects an unknown target_animation mode instead of turning it into scale', () => {
    const result = validateAgentResponse(
      {
        reply: 'wiggle',
        actions: [{ action: 'CREATE', item: { id: 'ta1', kind: 'target_animation', label: 'x', mode: 'wiggle', startTime: 1, duration: 1, targets: [{ targetId: 'tl1' }] } }],
      },
      new Map<string, SceneItem>([['tl1', textLine('tl1')]]),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.join(' ')).toMatch(/"wiggle" is not a target_animation mode/);
  });

  it('rejects an UPDATE that switches a clip to an unknown mode', () => {
    const clip = { id: 'ta1', kind: 'target_animation', label: '', layer: 0, startTime: 1, duration: 1, mode: 'scale', targets: [{ targetId: 'tl1' }] } as SceneItem;
    const result = validateAgentResponse(
      { reply: 'x', actions: [{ action: 'UPDATE', itemId: 'ta1', updates: { mode: 'spin' } }] },
      new Map<string, SceneItem>([['tl1', textLine('tl1')], ['ta1', clip]]),
    );
    expect(result.ok).toBe(false);
  });

  it('refuses UPDATE of a kind the Copilot may not create, but allows DELETE', () => {
    const image = { id: 'img1', kind: 'image', label: '', layer: 0, startTime: 0, duration: 1, x: 0, y: 0, scale: 1, posSteps: [{ kind: 'absolute' }], srcUrl: '', fileName: 'a.png', mimeType: 'image/png', width: 1, height: 1, opacity: 1, rotationDeg: 0 } as SceneItem;
    const items = new Map<string, SceneItem>([['img1', image]]);
    const update = validateAgentResponse({ reply: 'x', actions: [{ action: 'UPDATE', itemId: 'img1', updates: { opacity: 0.5 } }] }, items);
    expect(update.ok).toBe(false);
    if (!update.ok) expect(update.errors[0]).toMatch(/may not edit/);
    const del = validateAgentResponse({ reply: 'x', actions: [{ action: 'DELETE', itemId: 'img1' }] }, items);
    expect(del.ok).toBe(true);
  });

  it('drops unknown UPDATE fields with a warning and keeps known ones', () => {
    const result = validateAgentResponse(
      { reply: 'x', actions: [{ action: 'UPDATE', itemId: 'tl1', updates: { fontSize: 40, sparkle: true } }] },
      new Map<string, SceneItem>([['tl1', textLine('tl1')]]),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const act = result.response.actions[0]!;
    if (act.action !== 'UPDATE') throw new Error('expected UPDATE');
    expect(act.updates).toEqual({ fontSize: 40 });
    expect(result.warnings).toEqual(['actions[0].updates.sparkle is not a textLine field and was ignored.']);
  });
});

describe('graph dots and Move along graph', () => {
  const plotCreate = (xDomain: [number, number] = [0, 1]) => ({
    action: 'CREATE',
    item: { id: 'p1', kind: 'graphPlot', axesId: 'ax1', label: 'f', fn: { jsExpr: 'x*x + 1', pyExpr: 'x**2 + 1' }, xDomain },
  });
  const dotCreate = (extra: Record<string, unknown> = {}) => ({
    action: 'CREATE',
    item: { id: 'd1', kind: 'graphDot', axesId: 'ax1', label: 'P', startTime: 1, duration: 0.5, dot: { color: '#fbbf24', attachment: { kind: 'function', graphPlotId: 'p1', x: 0 } }, ...extra },
  });
  const follow = (row: Record<string, unknown>, startTime = 2) => ({
    action: 'CREATE',
    item: { id: 'm1', kind: 'target_animation', label: 'move', mode: 'graphFollow', startTime, duration: 2, targets: [{ targetId: 'd1', ...row }] },
  });
  const base = () => new Map<string, SceneItem>([['ax1', axes('ax1')]]);

  it('creates an attached dot and a Move-along-graph clip, syncing the dot to the plot', () => {
    const result = validateAgentResponse({ reply: 'ok', actions: [plotCreate(), dotCreate(), follow({ targetX: 1, easing: 'linear' })] }, base());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const [, dot, clip] = result.response.actions;
    if (dot?.action !== 'CREATE' || dot.item.kind !== 'graphDot') throw new Error('expected dot');
    expect(dot.item.dot.attachment).toEqual({ kind: 'function', graphPlotId: 'p1', x: 0 });
    expect([dot.item.dot.dx, dot.item.dot.dy]).toEqual([0, 1]);
    expect(dot.item.dot.color).toBe('#fbbf24');
    if (clip?.action !== 'CREATE' || clip.item.kind !== 'target_animation') throw new Error('expected clip');
    expect(clip.item.mode).toBe('graphFollow');
    expect(clip.item.targets[0]).toMatchObject({ targetId: 'd1', targetX: 1, easing: 'linear' });
  });

  it('accepts dot fields at the item top level', () => {
    const result = validateAgentResponse({
      reply: 'ok',
      actions: [plotCreate(), { action: 'CREATE', item: { id: 'd1', kind: 'graphDot', axesId: 'ax1', label: 'P', showCoordinates: true, attachment: { graphPlotId: 'p1', x: 0.5 } } }],
    }, base());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const dot = result.response.actions[1]!;
    if (dot.action !== 'CREATE' || dot.item.kind !== 'graphDot') throw new Error('expected dot');
    expect(dot.item.dot.showCoordinates).toBe(true);
    expect(dot.item.dot.attachment).toEqual({ kind: 'function', graphPlotId: 'p1', x: 0.5 });
    expect(dot.item.dot.dy).toBeCloseTo(1.25);
  });

  it('reports motion that leaves the plot domain', () => {
    const result = validateAgentResponse({ reply: 'ok', actions: [plotCreate(), dotCreate(), follow({ targetX: 3 })] }, base());
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.join(' ')).toMatch(/leaves plot source domain/);
  });

  it('reports a clip that starts before its dot appears', () => {
    const result = validateAgentResponse({ reply: 'ok', actions: [plotCreate(), dotCreate(), follow({ targetX: 1 }, 0.5)] }, base());
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.join(' ')).toMatch(/cannot start before its graph dot appears/);
  });

  it('requires targetX and a graph dot target', () => {
    const missing = validateAgentResponse({ reply: 'ok', actions: [plotCreate(), dotCreate(), follow({})] }, base());
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.errors.join(' ')).toMatch(/needs targetX/);
    const items = base();
    items.set('tl1', textLine('tl1'));
    const wrong = validateAgentResponse({ reply: 'ok', actions: [{ action: 'CREATE', item: { id: 'm1', kind: 'target_animation', label: 'm', mode: 'graphFollow', startTime: 1, duration: 1, targets: [{ targetId: 'tl1', targetX: 1 }] } }] }, items);
    expect(wrong.ok).toBe(false);
  });

  it('fills the plot of a free dot when its axes have exactly one plot', () => {
    const result = validateAgentResponse({
      reply: 'ok',
      actions: [plotCreate(), { action: 'CREATE', item: { id: 'd1', kind: 'graphDot', axesId: 'ax1', label: 'P', startTime: 1, dot: { dx: 0, dy: 1 } } }, follow({ targetX: 1 })],
    }, base());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const clip = result.response.actions[2]!;
    if (clip.action !== 'CREATE' || clip.item.kind !== 'target_animation') throw new Error('expected clip');
    expect(clip.item.targets[0]!.graphPlotId).toBe('p1');
    expect(result.warnings.join(' ')).toMatch(/using the only plot "p1"/);
  });

  it('merges a partial dot UPDATE over the stored dot', () => {
    const first = validateAgentResponse({ reply: 'ok', actions: [plotCreate(), dotCreate()] }, base());
    if (!first.ok) throw new Error(first.errors.join(' '));
    const items = base();
    for (const a of first.response.actions) if (a.action === 'CREATE') items.set(a.item.id, a.item);
    const result = validateAgentResponse({ reply: 'ok', actions: [{ action: 'UPDATE', itemId: 'd1', updates: { dot: { showCoordinates: true, attachment: { kind: 'function', graphPlotId: 'p1', x: 1 } } } }] }, items);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const act = result.response.actions[0]!;
    if (act.action !== 'UPDATE') throw new Error('expected UPDATE');
    const dot = (act.updates as { dot: { color: string; showCoordinates: boolean; dy: number } }).dot;
    expect(dot.color).toBe('#fbbf24');
    expect(dot.showCoordinates).toBe(true);
    expect(dot.dy).toBe(2);
  });
});

describe('connectors', () => {
  const setup = () => {
    const first = validateAgentResponse({
      reply: 'ok',
      actions: [
        { action: 'CREATE', item: { id: 'p1', kind: 'graphPlot', axesId: 'ax1', label: 'f', fn: { jsExpr: 'x', pyExpr: 'x' }, xDomain: [0, 2] } },
        { action: 'CREATE', item: { id: 'd1', kind: 'graphDot', axesId: 'ax1', label: 'P', startTime: 1, dot: { attachment: { kind: 'function', graphPlotId: 'p1', x: 2 } } } },
      ],
    }, new Map<string, SceneItem>([['ax1', axes('ax1')]]));
    if (!first.ok) throw new Error(first.errors.join(' '));
    const items = new Map<string, SceneItem>([['ax1', axes('ax1')]]);
    for (const a of first.response.actions) if (a.action === 'CREATE') items.set(a.item.id, a.item);
    return items;
  };

  it('creates a dot-to-axis connector and syncs its static geometry', () => {
    const result = validateAgentResponse({
      reply: 'ok',
      actions: [{ action: 'CREATE', item: { id: 's1', kind: 'shape', label: 'drop', startTime: 1, endpoints: { start: { kind: 'graphDot', dotId: 'd1' }, end: { kind: 'dotFoot', dotId: 'd1' } } } }],
    }, setup());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const act = result.response.actions[0]!;
    if (act.action !== 'CREATE' || act.item.kind !== 'shape') throw new Error('expected shape');
    expect(act.item.shapeType).toBe('line');
    expect(act.item.endpoints?.end).toEqual({ kind: 'graphDotFoot', dotId: 'd1', axis: 'x' });
    // Default axes are centred at the origin with unit scale: dot (2, 2) → foot (2, 0).
    expect(act.item.x).toBeCloseTo(2);
    expect(act.item.y).toBeCloseTo(1);
    expect(act.item.endX).toBeCloseTo(0);
    expect(act.item.endY).toBeCloseTo(-2);
  });

  it('rejects unknown anchors, missing dots and endpoints on a circle', () => {
    const items = setup();
    const bad = (endpoints: unknown, shapeType = 'line') =>
      validateAgentResponse({ reply: 'x', actions: [{ action: 'CREATE', item: { id: 's1', kind: 'shape', shapeType, label: 'x', endpoints } }] }, items);
    expect(bad({ start: { kind: 'graphDot', dotId: 'nope' }, end: { kind: 'point', x: 0, y: 0 } }).ok).toBe(false);
    expect(bad({ start: { kind: 'wormhole' }, end: { kind: 'point', x: 0, y: 0 } }).ok).toBe(false);
    expect(bad({ start: { kind: 'point', x: 0, y: 0 }, end: { kind: 'point', x: 1, y: 0 } }, 'circle').ok).toBe(false);
  });

  it('accepts an endpoints UPDATE on an existing line', () => {
    const items = setup();
    items.set('s1', { id: 's1', kind: 'shape', label: '', layer: 0, startTime: 1, duration: 1, x: 0, y: 0, scale: 1, posSteps: [{ kind: 'absolute' }], shapeType: 'arrow', rotationDeg: 0, radius: 0.5, width: 2, height: 1, endX: 1, endY: 0, points: [], tailArrow: false, headArrow: false, strokeColor: '#fff', strokeWidth: 3, fillColor: null, fillOpacity: 0, introStyle: 'create' } as SceneItem);
    const result = validateAgentResponse({ reply: 'x', actions: [{ action: 'UPDATE', itemId: 's1', updates: { endpoints: { start: { kind: 'point', x: -1, y: 0 }, end: { kind: 'graphDot', dotId: 'd1' } } } }] }, items);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const act = result.response.actions[0]!;
    if (act.action !== 'UPDATE') throw new Error('expected UPDATE');
    expect(act.updates).toMatchObject({ endX: 3, endY: 2 });
  });
});

describe('validateAgentResponse basic shape forms', () => {
  const create = (item: Record<string, unknown>) =>
    validateAgentResponse({ reply: 'x', actions: [{ action: 'CREATE', item: { id: 's1', kind: 'shape', label: 'x', startTime: 0, ...item } }] }, new Map());
  const shapeOf = (r: ReturnType<typeof create>) => {
    if (!r.ok) throw new Error(r.errors.join(' '));
    const a = r.response.actions[0]!;
    if (a.action !== 'CREATE' || a.item.kind !== 'shape') throw new Error('expected shape');
    return a.item;
  };

  it('keeps the new kinds with their own fields', () => {
    expect(shapeOf(create({ shapeType: 'ellipse', width: 3, height: 1 }))).toMatchObject({ shapeType: 'ellipse', width: 3, height: 1 });
    expect(shapeOf(create({ shapeType: 'regularPolygon', sides: 20, radius: 1 }))).toMatchObject({ shapeType: 'regularPolygon', sides: 12 });
    expect(shapeOf(create({ shapeType: 'rectangle', cornerRadius: 0.2, lineStyle: 'dashed' }))).toMatchObject({ cornerRadius: 0.2, lineStyle: 'dashed' });
    const tri = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }];
    expect(shapeOf(create({ shapeType: 'polygon', points: tri })).points).toEqual(tri);
  });

  it('drops solid line style and rejects bad styles and two-point polygons', () => {
    expect(shapeOf(create({ shapeType: 'line', lineStyle: 'solid' })).lineStyle).toBeUndefined();
    expect(create({ shapeType: 'line', lineStyle: 'wavy' }).ok).toBe(false);
    expect(create({ shapeType: 'polygon', points: [{ x: 0, y: 0 }, { x: 1, y: 0 }] }).ok).toBe(false);
  });
});

describe('validateAgentResponse arcs', () => {
  const create = (item: Record<string, unknown>) =>
    validateAgentResponse({ reply: 'x', actions: [{ action: 'CREATE', item: { id: 's1', kind: 'shape', label: 'x', startTime: 0, ...item } }] }, new Map());

  it('keeps arc angles and inner radii', () => {
    const r = create({ shapeType: 'sector', radius: 1, startAngleDeg: 45, angleDeg: 500, innerRadius: 0.3 });
    if (!r.ok) throw new Error(r.errors.join(' '));
    const a = r.response.actions[0]!;
    if (a.action !== 'CREATE' || a.item.kind !== 'shape') throw new Error('expected shape');
    expect(a.item).toMatchObject({ shapeType: 'sector', startAngleDeg: 45, angleDeg: 360, innerRadius: 0.3 });
  });
});

describe('validateAgentResponse annotations', () => {
  const create = (item: Record<string, unknown>) =>
    validateAgentResponse({ reply: 'x', actions: [{ action: 'CREATE', item: { id: 's1', kind: 'shape', label: 'x', startTime: 0, ...item } }] }, new Map());
  const ends = { start: { kind: 'point', x: 0, y: 0 }, end: { kind: 'point', x: 2, y: 0 } };

  it('creates labelled braces and curved arrows, also as connectors', () => {
    const r = create({ shapeType: 'brace', braceLabel: ' $\\Delta x$ ', endpoints: ends });
    if (!r.ok) throw new Error(r.errors.join(' '));
    const a = r.response.actions[0]!;
    if (a.action !== 'CREATE' || a.item.kind !== 'shape') throw new Error('expected shape');
    expect(a.item).toMatchObject({ shapeType: 'brace', braceLabel: '$\\Delta x$', endX: 2 });
    expect(create({ shapeType: 'curvedArrow', arcAngleDeg: -90, endpoints: ends }).ok).toBe(true);
  });

  it('keeps tangents and ticks to lines and arrows', () => {
    expect(create({ shapeType: 'brace', endpoints: { ...ends, ticks: 2 } }).ok).toBe(false);
    expect(create({ shapeType: 'line', endpoints: { ...ends, ticks: 2 } }).ok).toBe(true);
  });
});

describe('validateAgentResponse matrices', () => {
  const run = (actions: Record<string, unknown>[], scene = new Map()) => validateAgentResponse({ reply: 'x', actions }, scene);
  const create = (item: Record<string, unknown>) => run([{ action: 'CREATE', item: { id: 'm1', kind: 'matrix', label: 'A', startTime: 0, ...item } }]);
  const matrixOf = (r: ReturnType<typeof create>) => {
    if (!r.ok) throw new Error(r.errors.join(' '));
    const a = r.response.actions[0]!;
    if (a.action !== 'CREATE' || a.item.kind !== 'matrix') throw new Error('expected matrix');
    return a.item;
  };

  it('creates a matrix with factory defaults, unwrapping $ and padding short rows', () => {
    const m = matrixOf(create({ entries: [['$1$', 2], ['\\lambda']] }));
    expect(m).toMatchObject({
      entries: [['1', '2'], ['\\lambda', '']],
      bracket: 'square',
      align: 'center',
      augmentCol: null,
      introStyle: 'write',
      rowSpacing: 1,
      colSpacing: 1,
      measure: null,
      previewDataUrl: null,
    });
  });

  it('reads bracket names people use and a pasted LaTeX matrix', () => {
    expect(matrixOf(create({ entries: [['1']], bracket: 'pmatrix' })).bracket).toBe('round');
    expect(matrixOf(create({ entries: [['1']], bracket: 'determinant' })).bracket).toBe('bars');
    const pasted = matrixOf(create({ entries: '\\begin{vmatrix} a & b \\\\ c & d \\end{vmatrix}' }));
    expect(pasted).toMatchObject({ entries: [['a', 'b'], ['c', 'd']], bracket: 'bars' });
  });

  it('rejects missing or oversized entries, unknown brackets and a bar outside the columns', () => {
    expect(create({}).ok).toBe(false);
    expect(create({ entries: [Array.from({ length: 13 }, () => '0')] }).ok).toBe(false);
    expect(create({ entries: [['1']], bracket: 'angle' }).ok).toBe(false);
    expect(create({ entries: [['1', '2']], augmentCol: 2 }).ok).toBe(false);
    expect(matrixOf(create({ entries: [['1', '2', '3']], augmentCol: 2 })).augmentCol).toBe(2);
  });

  it('accepts entry selections on blinks, colour clips and highlights of a matrix', () => {
    const r = run([
      { action: 'CREATE', item: { id: 'm1', kind: 'matrix', label: 'A', startTime: 0, entries: [['1', '2'], ['3', '4']] } },
      { action: 'CREATE', item: { id: 'b1', kind: 'blink_animation', label: 'b', startTime: 2, targets: [{ targetId: 'm1', mode: 'color', cells: [{ row: 0, col: 0 }, [1, 1]] }] } },
      { action: 'CREATE', item: { id: 'c1', kind: 'target_animation', label: 'c', mode: 'color', startTime: 3, targets: [{ targetId: 'm1', color: '#ff0000', cells: [{ row: 1, col: 0 }] }] } },
      { action: 'CREATE', item: { id: 's1', kind: 'surroundingRect', label: 's', startTime: 4, targetIds: ['m1'], mark: 'strike', cells: [{ row: 0, col: 0 }, { row: 0, col: 1 }] } },
    ]);
    if (!r.ok) throw new Error(r.errors.join(' '));
    const [, blink, colour, sr] = r.response.actions.map((a) => (a.action === 'CREATE' ? a.item : null));
    expect(blink?.kind === 'blink_animation' && blink.targets[0]!.cells).toEqual([{ row: 0, col: 0 }, { row: 1, col: 1 }]);
    expect(colour?.kind === 'target_animation' && colour.targets[0]!.cells).toEqual([{ row: 1, col: 0 }]);
    expect(sr).toMatchObject({ mark: 'strike', cells: [{ row: 0, col: 0 }, { row: 0, col: 1 }] });
  });

  it('rejects entries outside the matrix, cells on other kinds, and cells on a scale clip', () => {
    const m = { action: 'CREATE', item: { id: 'm1', kind: 'matrix', label: 'A', startTime: 0, entries: [['1', '2'], ['3', '4']] } };
    const outside = run([m, { action: 'CREATE', item: { id: 'b1', kind: 'blink_animation', label: 'b', startTime: 2, targets: [{ targetId: 'm1', mode: 'color', cells: [{ row: 2, col: 0 }] }] } }]);
    expect(outside.ok).toBe(false);
    if (!outside.ok) expect(outside.errors.join(' ')).toContain('outside matrix "m1" (2 × 2');
    const tl = { action: 'CREATE', item: { id: 't1', kind: 'textLine', label: 't', startTime: 0, raw: '$x$' } };
    expect(run([tl, { action: 'CREATE', item: { id: 's1', kind: 'surroundingRect', label: 's', startTime: 1, targetIds: ['t1'], cells: [{ row: 0, col: 0 }] } }]).ok).toBe(false);
    expect(run([m, { action: 'CREATE', item: { id: 'c1', kind: 'target_animation', label: 'c', mode: 'scale', startTime: 3, targets: [{ targetId: 'm1', scaleFactor: 2, cells: [{ row: 0, col: 0 }] }] } }]).ok).toBe(false);
  });
});

describe('validateAgentResponse matrix steps', () => {
  const run = (actions: Record<string, unknown>[]) => validateAgentResponse({ reply: 'x', actions }, new Map());
  const matrix = { action: 'CREATE', item: { id: 'm1', kind: 'matrix', label: 'A', startTime: 0, duration: 1, entries: [['1', '2'], ['3', '4']] } };
  const step = (id: string, startTime: number, row: Record<string, unknown>, duration = 1) => ({
    action: 'CREATE',
    item: { id, kind: 'target_animation', label: 'step', mode: 'matrix_step', startTime, duration, targets: [{ targetId: 'm1', ...row }] },
  });
  const errorsOf = (r: ReturnType<typeof run>) => (r.ok ? '' : r.errors.join('\n'));

  it('accepts row operations and reads op aliases or a flattened row', () => {
    const r = run([
      matrix,
      step('s1', 2, { step: { op: 'add_row', row: 1, otherRow: 0, factor: -3 } }),
      step('s2', 3, { op: 'swap', row: 0, otherRow: 1 }),
      step('s3', 4, { step: { op: 'transpose', entries: [['ignored']] } }),
    ]);
    if (!r.ok) throw new Error(r.errors.join(' '));
    const specs = r.response.actions.slice(1).map((a) => (a.action === 'CREATE' && a.item.kind === 'target_animation' ? a.item.targets[0]!.step : null));
    expect(specs[0]).toMatchObject({ op: 'add_row', row: 1, otherRow: 0, factor: '-3', measure: null });
    expect(specs[1]).toMatchObject({ op: 'swap_rows', row: 0, otherRow: 1 });
    expect(specs[2]?.entries).toBeUndefined();
  });

  it('rejects rows outside the matrix before the step, a missing factor or edit, and an unknown op', () => {
    expect(errorsOf(run([matrix, step('s1', 2, { step: { op: 'swap_rows', row: 0, otherRow: 2 } })]))).toMatch(/two different rows of matrix "m1" \(2 × 2 before this step/);
    expect(errorsOf(run([matrix, step('s1', 2, { step: { op: 'scale_row', row: 0 } })]))).toMatch(/needs a factor/);
    expect(errorsOf(run([matrix, step('s1', 2, { step: { op: 'edit' } })]))).toMatch(/needs the whole new matrix/);
    expect(errorsOf(run([matrix, step('s1', 2, { step: { op: 'edit', entries: [['1']] } })]))).toMatch(/1 × 1; the matrix is 2 × 2/);
    expect(errorsOf(run([matrix, step('s1', 2, { step: { op: 'rotate' } })]))).toMatch(/is not a matrix step/);
  });

  it('checks timing: after the matrix appears and not overlapping clips on it', () => {
    expect(errorsOf(run([matrix, step('s1', 0.5, { step: { op: 'transpose' } })]))).toMatch(/before matrix "m1" has appeared/);
    const blink = { action: 'CREATE', item: { id: 'b1', kind: 'blink_animation', label: 'b', startTime: 2.5, duration: 1, targets: [{ targetId: 'm1', mode: 'color' }] } };
    expect(errorsOf(run([matrix, step('s1', 2, { step: { op: 'transpose' } }), blink]))).toMatch(/overlaps blink_animation "b1"/);
  });

  it('checks entry picks against the matrix as it is after earlier steps', () => {
    const wide = { action: 'CREATE', item: { ...matrix.item, entries: [['1', '2', '3'], ['4', '5', '6']] } };
    const colour = (startTime: number) => ({
      action: 'CREATE',
      item: { id: 'c1', kind: 'target_animation', label: 'c', mode: 'color', startTime, duration: 0.5, targets: [{ targetId: 'm1', color: '#ff0000', cells: [{ row: 2, col: 0 }] }] },
    });
    expect(run([wide, step('t1', 2, { step: { op: 'transpose' } }), colour(4)]).ok).toBe(true);
    expect(errorsOf(run([wide, step('t1', 2, { step: { op: 'transpose' } }), colour(1.5)]))).toMatch(/outside matrix "m1" \(2 × 3/);
  });
});

describe('textLine screen pins', () => {
  const create = (extra: Record<string, unknown>) => ({
    action: 'CREATE',
    item: { id: 'p1', kind: 'textLine', label: 'summary', raw: 'טענה', font: 'Alef', startTime: 0, duration: 1, ...extra },
  });
  const pinOf = (actions: unknown[], existing: SceneItem[] = []) => {
    const r = validateAgentResponse({ reply: 'ok', actions }, new Map(existing.map((it) => [it.id, it])));
    if (!r.ok) throw new Error(r.errors.join(' | '));
    const a = r.response.actions[r.response.actions.length - 1]!;
    return a.action === 'CREATE' ? (a.item as TextLineItem).pinnedToScreen : a.action === 'UPDATE' ? a.updates : null;
  };

  it('keeps a pin on CREATE and leaves an absent or false pin off', () => {
    expect(pinOf([create({ pinnedToScreen: true })])).toBe(true);
    expect(pinOf([create({})])).toBeUndefined();
    const r = validateAgentResponse({ reply: 'ok', actions: [create({ pinnedToScreen: false })] }, new Map());
    expect(r.ok && r.response.actions[0]!.action === 'CREATE' && 'pinnedToScreen' in r.response.actions[0]!.item).toBe(false);
  });

  it('pins and unpins an existing line by UPDATE', () => {
    const line = textLine('tl1');
    expect(pinOf([{ action: 'UPDATE', itemId: 'tl1', updates: { pinnedToScreen: true } }], [line])).toEqual({ pinnedToScreen: true });
    const pinned = { ...line, pinnedToScreen: true };
    const unpin = pinOf([{ action: 'UPDATE', itemId: 'tl1', updates: { pinnedToScreen: false } }], [pinned]) as Record<string, unknown>;
    expect('pinnedToScreen' in unpin && unpin.pinnedToScreen === undefined).toBe(true);
  });

  it('rejects a pin that is not a boolean, on CREATE and UPDATE', () => {
    const bad = validateAgentResponse({ reply: 'ok', actions: [create({ pinnedToScreen: 'yes' })] }, new Map());
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.errors.join(' ')).toMatch(/item\.pinnedToScreen must be true or false, got "yes"/);
    const badUpdate = validateAgentResponse({ reply: 'ok', actions: [{ action: 'UPDATE', itemId: 'tl1', updates: { pinnedToScreen: 1 } }] }, new Map([['tl1', textLine('tl1')]]));
    expect(badUpdate.ok).toBe(false);
    if (!badUpdate.ok) expect(badUpdate.errors.join(' ')).toMatch(/updates\.pinnedToScreen must be true or false, got 1/);
  });

  it('pins a line created and pinned in one tool-loop draft, and never on a surrounding rectangle', () => {
    const r = validateAgentResponse(
      {
        reply: 'ok',
        actions: [
          create({}),
          { action: 'UPDATE', itemId: 'p1', updates: { pinnedToScreen: true } },
          { action: 'CREATE', item: { id: 'bx', kind: 'surroundingRect', label: 'box', targetIds: ['p1'], startTime: 1, runTime: 0.5, pinnedToScreen: true } },
        ],
      },
      new Map(),
      undefined,
      { allowStyleAfterCreate: true },
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.response.actions[1]).toMatchObject({ action: 'UPDATE', updates: { pinnedToScreen: true } });
    expect('pinnedToScreen' in (r.response.actions[2] as { item: object }).item).toBe(false);
  });
});

describe('graph display options (v49)', () => {
  const ok = (r: ReturnType<typeof validateAgentResponse>) => {
    if (!r.ok) throw new Error(r.errors.join('\n'));
    return r.response.actions;
  };
  const created = (r: ReturnType<typeof validateAgentResponse>) => (ok(r)[0] as unknown as { item: Record<string, unknown> }).item;
  const updates = (r: ReturnType<typeof validateAgentResponse>) => (ok(r)[0] as unknown as { updates: Record<string, unknown> }).updates;
  const update = (itemId: string, u: Record<string, unknown>, items: Map<string, SceneItem>) =>
    validateAgentResponse({ reply: 'x', actions: [{ action: 'UPDATE', itemId, updates: u }] }, items);
  function series(): GraphFunctionSeriesItem {
    return {
      id: 'fs1', kind: 'graphFunctionSeries', label: 's', layer: 0, startTime: 0, duration: 5, x: 0, y: 0, scale: 1,
      posSteps: [{ kind: 'absolute' }], audioTrackId: null, axesId: 'ax1', jsExpr: 'x**n', pyExpr: 'x**n', nMin: 1, nMax: 4,
      mode: 'replacement', displayMode: 'individual', xDomain: null,
      defaults: { color: '#3b82f6', strokeWidth: 4, lineStyle: 'solid', animDuration: 1, waitAfter: 0.3 },
      perN: { '2': { color: '#ff0000', waitAfter: 2 } }, perNErrors: {}, topLevelError: null, showIndexLabel: false,
    };
  }

  it('fills the factory defaults on CREATE and keeps explicit choices', () => {
    const plain = created(validateAgentResponse({ reply: 'x', actions: [{ action: 'CREATE', item: { id: 'a', kind: 'axes' } }] }, new Map()));
    expect(plain).toMatchObject({ axisVisibility: 'both', xTicks: true, yTicks: true, includeTip: true });
    expect('xTip' in plain || 'yTip' in plain).toBe(false);
    // An x-only clock rail: explicit domains kept for both axes, labels kept, tips inherit includeTip false.
    const rail = created(validateAgentResponse({ reply: 'x', actions: [{ action: 'CREATE', item: {
      id: 'clock', kind: 'axes', xRange: [0, 4, 1], yRange: [-1, 1, 1], xLabel: 't', yLabel: 'y', includeTip: false, axisVisibility: 'x', yTicks: false,
    } }] }, new Map()));
    expect(rail).toMatchObject({ axisVisibility: 'x', xTicks: true, yTicks: false, includeTip: false, xRange: [0, 4, 1], yRange: [-1, 1, 1], xLabel: 't', yLabel: 'y' });
    expect('xTip' in rail).toBe(false);
    // Asymmetric tips override includeTip per axis.
    const tips = created(validateAgentResponse({ reply: 'x', actions: [{ action: 'CREATE', item: { id: 'a', kind: 'axes', includeTip: true, xTip: false, yTip: true } }] }, new Map()));
    expect(tips).toMatchObject({ includeTip: true, xTip: false, yTip: true });
    const fs = created(validateAgentResponse({ reply: 'x', actions: [{ action: 'CREATE', item: { id: 'fs', kind: 'graphFunctionSeries', axesId: 'ax1', jsExpr: 'x**n', nMin: 1, nMax: 3 } }] }, new Map([['ax1', axes('ax1')]])));
    expect(fs.showIndexLabel).toBe(false);
    const fsOn = created(validateAgentResponse({ reply: 'x', actions: [{ action: 'CREATE', item: { id: 'fs', kind: 'graphFunctionSeries', axesId: 'ax1', jsExpr: 'x**n', nMin: 1, nMax: 3, showIndexLabel: true } }] }, new Map([['ax1', axes('ax1')]])));
    expect(fsOn.showIndexLabel).toBe(true);
  });

  it('patches only what an UPDATE names; a shared tip change clears overrides unless set too', () => {
    const items = new Map<string, SceneItem>([['ax1', { ...axes('ax1'), axisVisibility: 'x', xTicks: false, yTicks: true, xTip: false, yTip: true }]]);
    expect(updates(update('ax1', { yTicks: false }, items))).toEqual({ yTicks: false });
    expect(updates(update('ax1', { xTicks: true, axisVisibility: 'y' }, items))).toEqual({ xTicks: true, axisVisibility: 'y' });
    // Restore both axes; false is preserved, not dropped.
    expect(updates(update('ax1', { axisVisibility: 'both', xTip: false }, items))).toEqual({ axisVisibility: 'both', xTip: false });
    const shared = updates(update('ax1', { includeTip: false }, items));
    expect(shared).toEqual({ includeTip: false, xTip: undefined, yTip: undefined });
    expect('xTip' in shared && 'yTip' in shared).toBe(true);
    expect(updates(update('ax1', { includeTip: true, yTip: false }, items))).toEqual({ includeTip: true, xTip: undefined, yTip: false });
    // null returns a tip to includeTip and ticks / visibility to their defaults.
    expect(updates(update('ax1', { xTip: null, xTicks: null, axisVisibility: null }, items))).toEqual({ xTip: undefined, xTicks: true, axisVisibility: 'both' });
  });

  it('rejects invalid values and ignores the fields on other kinds', () => {
    const items = new Map<string, SceneItem>([['ax1', axes('ax1')], ['tl1', textLine('tl1')], ['fs1', series()]]);
    for (const [u, msg] of [
      [{ axisVisibility: 'none' }, /updates\.axisVisibility must be "both", "x" or "y", got "none"/],
      [{ xTicks: 'yes' }, /updates\.xTicks must be true or false, got "yes"/],
      [{ yTip: 0 }, /updates\.yTip must be true or false \(or null to follow includeTip\), got 0/],
    ] as const) {
      const r = update('ax1', u, items);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.errors.join(' ')).toMatch(msg);
    }
    const badCreate = validateAgentResponse({ reply: 'x', actions: [{ action: 'CREATE', item: { id: 'a', kind: 'axes', axisVisibility: 'horizontal' } }] }, new Map());
    expect(badCreate.ok).toBe(false);
    const badSeries = update('fs1', { showIndexLabel: 'on' }, items);
    expect(badSeries.ok).toBe(false);
    if (!badSeries.ok) expect(badSeries.errors.join(' ')).toMatch(/updates\.showIndexLabel must be true or false/);
    const wrongKind = update('tl1', { xTicks: false, showIndexLabel: true, directionOnly: true, fontSize: 40 }, items);
    expect(updates(wrongKind)).toEqual({ fontSize: 40 });
    expect(wrongKind.ok && wrongKind.warnings).toEqual([
      'actions[0].updates.xTicks is not a textLine field and was ignored.',
      'actions[0].updates.showIndexLabel is not a textLine field and was ignored.',
      'actions[0].updates.directionOnly is not a textLine field and was ignored.',
    ]);
    const axesWrong = update('ax1', { showIndexLabel: true }, items);
    expect(updates(axesWrong)).toEqual({});
    const textCreate = created(validateAgentResponse({ reply: 'x', actions: [{ action: 'CREATE', item: { id: 'p', kind: 'textLine', raw: 'שלום', xTicks: false, showIndexLabel: true } }] }, new Map()));
    expect('xTicks' in textCreate || 'showIndexLabel' in textCreate).toBe(false);
  });

  it('toggles a series index label without touching per-n styles, defaults or duration', () => {
    const items = new Map<string, SceneItem>([['ax1', axes('ax1')], ['fs1', series()]]);
    expect(updates(update('fs1', { showIndexLabel: true }, items))).toEqual({ showIndexLabel: true });
    expect(updates(update('fs1', { showIndexLabel: false }, items))).toEqual({ showIndexLabel: false });
  });
});
