import { describe, expect, it } from 'vitest';
import {
  findBackwardArrows,
  findRtlTextRisks,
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

describe('findRtlTextRisks', () => {
  const kinds = (raw: string, dir: 'rtl' | 'ltr' = 'rtl') => findRtlTextRisks(raw, dir).map((r) => r.kind);

  it('warns once for an inequality split over three adjacent pieces, not for one piece', () => {
    const split = String.raw`נקבל $d$ $\le$ $\frac12 d$ ולכן`;
    const risks = findRtlTextRisks(split);
    expect(risks).toHaveLength(1);
    expect(risks[0]).toMatchObject({ kind: 'splitFormula' });
    expect(risks[0]!.message).toBe(
      String.raw`“$d$ $\le$ $\frac12 d$” is split into 3 $…$ pieces. In a Hebrew line the pieces are placed right ` +
        "to left, so the formula comes out backwards (an inequality's sides swap). Write it as one $…$.",
    );
    expect(split.slice(risks[0]!.start, risks[0]!.end)).toBe(String.raw`$d$ $\le$ $\frac12 d$`);
    expect(findRtlTextRisks(String.raw`נקבל $d \le \frac12 d$ ולכן`)).toEqual([]);
  });

  it('warns for split factors in Hebrew, without the inequality note', () => {
    const r = findRtlTextRisks(String.raw`הפירוק $(x-1)$$(x+1)$ הוא`);
    expect(r.map((x) => x.kind)).toEqual(['splitFormula']);
    expect(r[0]!.message).not.toMatch(/inequality/);
  });

  it('inside \\en{…} of a Hebrew line: only a split inequality, with one-segment advice', () => {
    expect(kinds(String.raw`נקבל \en{$(x-1)$ $(x+1)$} כאן`)).toEqual([]);
    const r = findRtlTextRisks(String.raw`נקבל \en{$a$ $<$ $b$} כאן`);
    expect(r.map((x) => x.kind)).toEqual(['splitFormula']);
    expect(r[0]!.message).toMatch(/one \$…\$/);
    expect(r[0]!.message).not.toMatch(/reverse/);
  });

  it('leaves a left-to-right line alone but checks a Hebrew run inside it', () => {
    expect(kinds(String.raw`We get $a$ $<$ $b$, 1, 2`, 'ltr')).toEqual([]);
    expect(kinds(String.raw`We get \he{נקבל $a$ $<$ $b$}`, 'ltr')).toEqual(['splitFormula']);
  });

  it('needs the pieces to be adjacent: words or a line break between them split the run', () => {
    expect(kinds(String.raw`אם $a$ אז $b$`)).toEqual([]);
    expect(kinds('נקבל $a$\n$b$')).toEqual([]);
    expect(kinds(String.raw`נקבל $a$ \\ $b$`)).toEqual([]);
    expect(kinds(String.raw`נקבל $a$ || $b$`)).toEqual(['splitFormula']);
  });

  it('leaves a lone arrow piece to the backward-arrow hint', () => {
    const raw = String.raw`אם $A$ $\Rightarrow$ $B$`;
    expect(findBackwardArrows(raw)).toHaveLength(1);
    expect(kinds(raw)).toEqual([]);
  });

  it('ignores escaped dollars and stops at an unclosed one', () => {
    expect(kinds(String.raw`מחיר \$5 \$6 כאן`)).toEqual([]);
    expect(kinds(String.raw`נקבל $a$ $b`)).toEqual([]);
  });

  it('flags a digit followed by a punctuation comma in Hebrew prose only', () => {
    const r = findRtlTextRisks('לפי סעיף 1, נקבל');
    expect(r.map((x) => x.kind)).toEqual(['digitComma']);
    expect(r[0]!.message).toContain('(“1,”)');
    expect(r[0]!.message).toContain('Put the number in math, as $1$, or reword');
    expect(kinds('יש 1,000 מקרים')).toEqual([]);
    expect(kinds('נקבל $1, 2, 3$ כאן')).toEqual([]);
    expect(kinds(String.raw`ראו \en{part 1, below} כאן`)).toEqual([]);
    expect(kinds('לפי סעיף $1$, נקבל')).toEqual([]);
    expect(kinds('סעיפים 1, 2 ו־3,')).toEqual(['digitComma', 'digitComma']);
  });
});
