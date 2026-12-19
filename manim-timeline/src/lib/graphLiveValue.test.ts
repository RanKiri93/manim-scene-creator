import { describe, expect, it } from 'vitest';
import {
  formatLiveNumber,
  formatLiveValueText,
  liveTemplateTexSource,
  liveValueParameter,
  parseLiveValueTemplate,
  templateUsesParameter,
  templateUsesSlope,
} from './graphLiveValue';
import { resolveGraphDotPosition } from './graphMotion';
import type { AxesItem, GraphCurveItem, GraphDotItem, GraphPlotItem, SceneItem, TargetAnimationItem } from '@/types/scene';

describe('live value templates', () => {
  it('splits fixed text from values and reports unknown names', () => {
    expect(parseLiveValueTemplate('f(x) = {y}')).toEqual({ parts: [{ kind: 'text', text: 'f(x) = ' }, { kind: 'value', key: 'y' }], unknown: [] });
    expect(parseLiveValueTemplate('({x}, { y })').parts.map((p) => (p.kind === 'value' ? p.key : p.text))).toEqual(['(', 'x', ', ', 'y', ')']);
    expect(parseLiveValueTemplate('A = {area}').unknown).toEqual(['area']);
    expect(templateUsesSlope("f'(x) = {slope}")).toBe(true);
    expect(templateUsesSlope('{x}')).toBe(false);
  });

  it('rounds half away from zero without "-0"', () => {
    expect(formatLiveNumber(1.005, 2)).toBe('1.01');
    expect(formatLiveNumber(-2.5, 0)).toBe('-3');
    expect(formatLiveNumber(-0.001, 2)).toBe('0.00');
    expect(formatLiveNumber(3, 9)).toBe('3.000000');
  });

  it('formats preview text and typesets fixed pieces as math unless they have $ or Hebrew', () => {
    expect(formatLiveValueText('$f(x) = $ {y}', { x: 1, y: 2.345, slope: null }, 2)).toBe('f(x) =  2.35');
    expect(formatLiveValueText('\\text{slope} = {slope}', { x: 1, y: 1, slope: null }, 2)).toBe('slope = ?');
    expect(liveTemplateTexSource(' f(x) = ')).toBe('$f(x) =$');
    expect(liveTemplateTexSource('שיפוע:')).toBe('שיפוע:');
    expect(liveTemplateTexSource('$a$ = ')).toBe('$a$ =');
    expect(liveTemplateTexSource('  ')).toBeNull();
  });
});

describe('live value templates: {t}', () => {
  const dot: GraphDotItem = { kind: 'graphDot', id: 'd', axesId: 'a', dot: { id: 'd', dx: 0.25, dy: 0, color: '#fff', radius: 0.1, label: '', labelDir: 'UP' }, label: '', layer: 0, startTime: 0, duration: 9, x: 0, y: 0, scale: 1, posSteps: [] };
  const axes: AxesItem = { kind: 'axes', id: 'a', xRange: [-2, 2, 1], yRange: [-2, 4, 1], xLabel: '', yLabel: '', includeNumbers: false, includeTip: false, scaleX: 1, scaleY: 1, label: '', layer: 0, startTime: 0, duration: 9, x: 0, y: 0, scale: 1, posSteps: [] };
  const plot: GraphPlotItem = { kind: 'graphPlot', id: 'p', axesId: 'a', fn: { id: 'f', jsExpr: 'x*x', pyExpr: 'x**2', color: '#fff', label: '' }, xDomain: null, strokeWidth: 1, label: '', layer: 0, startTime: 0, duration: 9, x: 0, y: 0, scale: 1, posSteps: [] };
  const curve: GraphCurveItem = { kind: 'graphCurve', id: 'c', axesId: 'a', curve: { id: 'cd', jsXExpr: 'Math.cos(t)', jsYExpr: 'Math.sin(t)', pyXExpr: 'np.cos(t)', pyYExpr: 'np.sin(t)', color: '#fff', label: '' }, tDomain: [0, Math.PI], strokeWidth: 1, label: '', layer: 0, startTime: 0, duration: 9, x: 0, y: 0, scale: 1, posSteps: [] };
  const onCurve = { ...dot, dot: { ...dot.dot, attachment: { kind: 'parametric' as const, graphCurveId: 'c', t: 0 } } };
  const move = (targetT: number, startTime: number): TargetAnimationItem => ({ kind: 'target_animation', id: `m${startTime}`, label: '', layer: 0, mode: 'graphFollow', startTime, duration: 2, targets: [{ targetId: 'd', targetT, easing: 'linear' }] });
  const tAt = (items: SceneItem[], d: GraphDotItem, time: number) =>
    liveValueParameter(resolveGraphDotPosition({ dot: d, items, time }));

  it('parses {t} (with spaces) and detects it', () => {
    expect(parseLiveValueTemplate('t = { t }').parts).toEqual([{ kind: 'text', text: 't = ' }, { kind: 'value', key: 't' }]);
    expect(templateUsesParameter('{t}, {t}')).toBe(true);
    expect(templateUsesParameter('{x}')).toBe(false);
    expect(templateUsesParameter(undefined)).toBe(false);
  });

  it('formats t separately from x, y and slope, repeated, with precision and no -0', () => {
    expect(formatLiveValueText('{t} / {x} / {t}', { x: 1, y: 2, slope: null, t: -0.0001 }, 2)).toBe('0.00 / 1.00 / 0.00');
    expect(formatLiveValueText('{t}', { x: 1, y: 2, slope: null, t: 1.005 }, 2)).toBe('1.01');
    expect(formatLiveValueText('{t}', { x: 1, y: 2, slope: null }, 2)).toBe('?');
    expect(formatLiveValueText('{t}', { x: 1, y: 2, slope: null, t: null }, 2)).toBe('?');
  });

  it('is the curve parameter of an attached parametric dot, not x or scene time', () => {
    const items: SceneItem[] = [onCurve, axes, curve, move(Math.PI, 1)];
    expect(tAt(items, onCurve, 0)).toBe(0);
    // Half way through a linear 1 → 3 s move from t = 0 to π: t = π/2 while x = cos(π/2) = 0.
    expect(tAt(items, onCurve, 2)).toBeCloseTo(Math.PI / 2);
    // Held after the move ends.
    expect(tAt(items, onCurve, 7)).toBeCloseTo(Math.PI);
  });

  it('follows chained and reversing moves', () => {
    const items: SceneItem[] = [onCurve, axes, curve, move(Math.PI, 0), move(Math.PI / 4, 3)];
    expect(tAt(items, onCurve, 2)).toBeCloseTo(Math.PI);
    expect(tAt(items, onCurve, 4)).toBeCloseTo((Math.PI + Math.PI / 4) / 2);
    expect(tAt(items, onCurve, 6)).toBeCloseTo(Math.PI / 4);
  });

  it('is null (shown as ?) for free and function dots and for an unresolved curve', () => {
    expect(tAt([dot, axes], dot, 0)).toBeNull();
    const onPlot = { ...dot, dot: { ...dot.dot, attachment: { kind: 'function' as const, graphPlotId: 'p', x: 1 } } };
    expect(tAt([onPlot, axes, plot], onPlot, 0)).toBeNull();
    expect(tAt([onCurve, axes], onCurve, 0)).toBeNull();
    expect(liveValueParameter({ parameter: 2, parameterKind: 't', error: 'broken' })).toBeNull();
    expect(liveValueParameter({ parameter: Number.NaN, parameterKind: 't', error: null })).toBeNull();
  });
});

describe('TeX braces are not values', () => {
  it('leaves \\text{…}, \\frac{…}{…} and superscripts alone', () => {
    expect(parseLiveValueTemplate('\\text{slope} = {slope}').parts).toEqual([{ kind: 'text', text: '\\text{slope} = ' }, { kind: 'value', key: 'slope' }]);
    expect(parseLiveValueTemplate('\\frac{1}{h} x^{y} = {y}')).toEqual({ parts: [{ kind: 'text', text: '\\frac{1}{h} x^{y} = ' }, { kind: 'value', key: 'y' }], unknown: [] });
  });
});
