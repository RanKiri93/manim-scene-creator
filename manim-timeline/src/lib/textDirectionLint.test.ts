import { describe, expect, it } from 'vitest';
import {
  findBackwardArrows,
  findUnwrappedForeignRuns,
  flipBackwardArrows,
  wrapForeignRuns,
} from './textDirectionLint';
import { parseSegments } from './textSegments';

const texts = (raw: string, dir: 'rtl' | 'ltr' = 'rtl') =>
  findUnwrappedForeignRuns(raw, dir).map((r) => r.text);

describe('findUnwrappedForeignRuns', () => {
  it('finds English words in a Hebrew line as one run', () => {
    expect(texts('אם the function, 2 times אז')).toEqual(['the function, 2 times']);
  });

  it('ignores math, wrapped runs and command names', () => {
    expect(texts(String.raw`\textbf{אם} $\sin x$ \en{done} אז`)).toEqual([]);
  });

  it('keeps a run across || so it stays one wrapper', () => {
    expect(texts('אם the || function אז')).toEqual(['the || function']);
  });

  it('finds Hebrew in a left-to-right line', () => {
    expect(texts('The function is רציפה בקטע on $[a,b]$', 'ltr')).toEqual(['רציפה בקטע']);
  });

  it('flags English inside a brace group', () => {
    expect(texts(String.raw`\textbf{word} אם`)).toEqual(['word']);
  });
});

describe('wrapForeignRuns', () => {
  it('wraps each run and leaves the rest alone', () => {
    expect(wrapForeignRuns('אם the function אז $x$ and y')).toBe(
      String.raw`אם \en{the function} אז $x$ \en{and y}`,
    );
  });

  it('wraps Hebrew in a left-to-right line', () => {
    expect(wrapForeignRuns('is רציפה on', 'ltr')).toBe(String.raw`is \he{רציפה} on`);
  });

  it('turns a run split by || into English segments of one run', () => {
    const fixed = wrapForeignRuns('אם the || function אז');
    expect(parseSegments(fixed).map((s) => [s.text, s.lang])).toEqual([
      ['אם ', 'he'],
      ['the ', 'en'],
      [' function', 'en'],
      [' אז', 'he'],
    ]);
  });

  it('is a no-op when nothing is unwrapped', () => {
    const raw = String.raw`אם \en{x} אז`;
    expect(wrapForeignRuns(raw)).toBe(raw);
  });
});

describe('findBackwardArrows', () => {
  const arrows = (raw: string, dir: 'rtl' | 'ltr' = 'rtl') =>
    findBackwardArrows(raw, dir).map((a) => `${a.command}>${a.replacement}`);

  it('flags an implication arrow alone between Hebrew words', () => {
    expect(arrows(String.raw`יש קיום ויחידות $\Rightarrow$ מרחב הפתרונות מממד 2`)).toEqual([
      String.raw`\Rightarrow>\Longleftarrow`,
    ]);
  });

  it('allows spacing around the arrow and finds each one', () => {
    expect(arrows(String.raw`א $\quad\implies\;$ ב || $ \to $ ג`)).toEqual([
      String.raw`\implies>\Longleftarrow`,
      String.raw`\to>\leftarrow`,
    ]);
  });

  it('leaves arrows inside a formula, arrows that already point left, and English runs', () => {
    expect(arrows(String.raw`אם $x>0 \Rightarrow y>0$ אז`)).toEqual([]);
    expect(arrows(String.raw`א $\Longleftarrow$ ב $\iff$ ג`)).toEqual([]);
    expect(arrows(String.raw`אם \en{$a$ $\Rightarrow$ $b$} אז`)).toEqual([]);
    expect(arrows(String.raw`$\Rightarrowtail$ $\to\to$ א`)).toEqual([]);
  });

  it('flags only Hebrew runs of a left-to-right line', () => {
    expect(arrows(String.raw`if $\Rightarrow$ then`, 'ltr')).toEqual([]);
    expect(arrows(String.raw`so \he{א $\Rightarrow$ ב}`, 'ltr')).toEqual([String.raw`\Rightarrow>\Longleftarrow`]);
  });

  it('skips escaped dollars and unclosed math', () => {
    expect(arrows(String.raw`עולה \$5 $\Rightarrow$ ב`)).toEqual([String.raw`\Rightarrow>\Longleftarrow`]);
    expect(arrows(String.raw`א $\Rightarrow ב`)).toEqual([]);
  });
});

describe('flipBackwardArrows', () => {
  it('replaces every backward arrow and keeps the rest of the source', () => {
    expect(flipBackwardArrows(String.raw`א $\Rightarrow$ ב || $x \to 0$ $\;\to$ ג`)).toBe(
      String.raw`א $\Longleftarrow$ ב || $x \to 0$ $\;\leftarrow$ ג`,
    );
  });

  it('keeps the segments of the line', () => {
    const raw = String.raw`א || $\Rightarrow$ || ב`;
    expect(parseSegments(flipBackwardArrows(raw)).length).toBe(parseSegments(raw).length);
  });
});
