import { describe, expect, it } from 'vitest';
import { findMatches, itemTextFields, mathSpans, replaceSpans, searchScenes } from '@/lib/textSearch';
import { createAxes, createGraphDotItem, createMatrixItem, createTextLine, defaultSceneDefaults } from '@/store/factories';

const ALL = { matchCase: true, mathOnly: false };
const swap = (value: string, query: string, replacement: string, opts = ALL, extra = {}) =>
  replaceSpans(value, findMatches({ value, ...extra }, query, opts), replacement).text;

describe('findMatches', () => {
  it('finds Hebrew, LaTeX and characters that mean something in a pattern', () => {
    expect(swap('תהי פונקציה רציפה', 'פונקציה', 'העתקה')).toBe('תהי העתקה רציפה');
    expect(swap('$f(x)+f(x)$', 'f(x)', 'g(t)')).toBe('$g(t)+g(t)$');
    expect(swap('$a$', '$', '')).toBe('a');
    expect(findMatches({ value: 'abc' }, '', ALL)).toEqual([]);
  });

  it('leaves LaTeX commands whole', () => {
    expect(swap('\\int in \\min', 'in', 'on')).toBe('\\int on \\min');
    expect(swap('\\alphabet \\alpha', '\\alpha', '\\beta')).toBe('\\alphabet \\beta');
    expect(swap('a \\$ $x$', '$', '#')).toBe('a \\$ #x#');
    expect(swap('a \\\\next', 'n', 'm')).toBe('a \\\\mext');
  });

  it('respects case and the math filter', () => {
    expect(swap('X x', 'x', 'y')).toBe('X y');
    expect(swap('X x', 'x', 'y', { matchCase: false, mathOnly: false })).toBe('y y');
    expect(swap('next $x^2$ x', 'x', 't', { matchCase: true, mathOnly: true })).toBe('next $t^2$ x');
    expect(swap('x', 'x', 't', { matchCase: true, mathOnly: true }, { isMath: true })).toBe('t');
  });

  it('keeps the placeholders of a live value', () => {
    expect(swap('x = {x}', 'x', 't', ALL, { fixed: /\{(?:x|y|slope)\}/g })).toBe('t = {x}');
  });
});

describe('replaceSpans', () => {
  it('keeps a command apart from the letter after it', () => {
    expect(swap('xy', 'x', '\\xi')).toBe('\\xi y');
    expect(swap('x^2', 'x', '\\xi')).toBe('\\xi^2');
    expect(swap('\\alpha+b', '+', '')).toBe('\\alpha b');
    expect(swap('\\\\+b', '+', '')).toBe('\\\\b');
  });

  it('says where the replacements are', () => {
    const { text, spans } = replaceSpans('xyx', findMatches({ value: 'xyx' }, 'x', ALL), '\\xi');
    expect(spans.map((s) => text.slice(s.start, s.end))).toEqual(['\\xi', '\\xi']);
  });
});

it('mathSpans notices a $ without a partner', () => {
  expect(mathSpans('a $x$ \\$').balanced).toBe(true);
  expect(mathSpans('a $x').balanced).toBe(false);
});

describe('searchScenes', () => {
  it('lists fields scene by scene in playing order', () => {
    const defaults = defaultSceneDefaults();
    const late = { ...createTextLine(defaults, 5), raw: 'late x' };
    const early = { ...createTextLine(defaults, 1), raw: 'early x' };
    const matrix = { ...createMatrixItem(defaults, 2), entries: [['1', 'x'], ['', '2']] };
    const hits = searchScenes([{ id: 'a', items: [late, early] }, { id: 'b', items: [matrix] }], 'x', ALL);
    expect(hits.map((h) => [h.sceneId, h.field.value])).toEqual([['a', 'early x'], ['a', 'late x'], ['b', 'x']]);
    expect(hits[2]!.field.label).toBe('Matrix, row 1, column 2');
  });

  it('covers axis and dot labels', () => {
    const axes = { ...createAxes(defaultSceneDefaults()), xLabel: '$t$', yLabel: '' };
    const dot = createGraphDotItem(axes.id, 0);
    dot.dot.label = '$P$';
    dot.dot.valueTemplate = 'f(x) = {y}';
    expect([axes, dot].flatMap(itemTextFields).map((f) => f.key)).toEqual(['xLabel', 'dotLabel', 'valueTemplate']);
  });

  it('protects {t} and spaced placeholders in a live value, but not TeX arguments', () => {
    const dot = createGraphDotItem('a', 0);
    dot.dot.valueTemplate = 't = {t}, { t }, x^{t}';
    const field = itemTextFields(dot).find((f) => f.key === 'valueTemplate')!;
    const replaced = replaceSpans(field.value, findMatches(field, 't', ALL), 's').text;
    expect(replaced).toBe('s = {t}, { t }, x^{s}');
    dot.dot.valueTemplate = '{x} {y} {slope} {t}';
    const all = itemTextFields(dot).find((f) => f.key === 'valueTemplate')!;
    for (const q of ['x', 'y', 'slope', 't']) expect(findMatches(all, q, ALL)).toEqual([]);
  });
});
