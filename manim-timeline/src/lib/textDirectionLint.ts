import type { TextBaseDir, TextLang } from '@/types/scene';
import { baseLangOf, LANG_WRAPPER } from './textSegments';

/**
 * Editor hint for text lines: letters of the other script that sit outside a language wrapper.
 * In a right-to-left line, unwrapped English comes out with its words in reverse order and is
 * written right to left; in a left-to-right line, unwrapped Hebrew has the same problem.
 */

export interface ForeignRun {
  /** Inclusive start / exclusive end offsets in `raw`. */
  start: number;
  end: number;
  text: string;
}

const LATIN = /[A-Za-z]/;
const HEBREW = /[֐-׿]/;
/** Characters that may sit between two foreign letters inside one run. */
const CONNECTOR = /[\s'’\-.,:;!?0-9|]/;

function foreignLetter(lang: TextLang): RegExp {
  return lang === 'en' ? LATIN : HEBREW;
}

/** The language a line needs wrapped, i.e. the one that is not its base. */
export function foreignLangOf(baseDir: TextBaseDir | null | undefined): TextLang {
  return baseLangOf(baseDir) === 'he' ? 'en' : 'he';
}

/** Index of the `}` closing the `{` at `openIdx`, or -1. */
function closeBrace(s: string, openIdx: number): number {
  let depth = 0;
  for (let i = openIdx; i < s.length; i++) {
    const c = s[i];
    if (c === '\\') {
      i++;
      continue;
    }
    if (c === '{') depth++;
    else if (c === '}' && --depth === 0) return i;
  }
  return -1;
}

/**
 * Runs of letters in the other script that are not inside math, a language wrapper, or a
 * `\command` name. Neighbouring words joined by spaces, punctuation, digits or `||` form one run.
 */
export function findUnwrappedForeignRuns(raw: string, baseDir: TextBaseDir = 'rtl'): ForeignRun[] {
  const foreign = foreignLangOf(baseDir);
  const isForeign = foreignLetter(foreign);
  const eligible: boolean[] = new Array(raw.length).fill(false);
  let inMath = false;
  let i = 0;
  while (i < raw.length) {
    const c = raw[i]!;
    if (c === '\\') {
      const wrapperLang = (Object.keys(LANG_WRAPPER) as TextLang[]).find((l) =>
        raw.startsWith(LANG_WRAPPER[l], i),
      );
      if (!inMath && wrapperLang) {
        const close = closeBrace(raw, i + LANG_WRAPPER[wrapperLang].length - 1);
        if (close >= 0) {
          i = close + 1;
          continue;
        }
      }
      // Skip `\$`, `\{`, and command names like `\textbf`.
      i++;
      if (i < raw.length && /[A-Za-z]/.test(raw[i]!)) {
        while (i < raw.length && /[A-Za-z]/.test(raw[i]!)) i++;
      } else {
        i++;
      }
      continue;
    }
    if (c === '$') inMath = !inMath;
    else if (!inMath && isForeign.test(c)) eligible[i] = true;
    i++;
  }

  const runs: ForeignRun[] = [];
  let k = 0;
  while (k < raw.length) {
    if (!eligible[k]) {
      k++;
      continue;
    }
    const start = k;
    let end = k + 1;
    let j = end;
    while (j < raw.length) {
      if (eligible[j]) {
        end = j + 1;
        j++;
      } else if (CONNECTOR.test(raw[j]!) && !eligible[j]) {
        j++;
      } else {
        break;
      }
    }
    runs.push({ start, end, text: raw.slice(start, end) });
    k = end;
  }
  return runs;
}

/** `raw` with every unwrapped foreign run wrapped in `\en{…}` (RTL line) or `\he{…}` (LTR line). */
export function wrapForeignRuns(raw: string, baseDir: TextBaseDir = 'rtl'): string {
  const wrapper = LANG_WRAPPER[foreignLangOf(baseDir)];
  let out = raw;
  const runs = findUnwrappedForeignRuns(raw, baseDir);
  for (let r = runs.length - 1; r >= 0; r--) {
    const { start, end } = runs[r]!;
    out = `${out.slice(0, start)}${wrapper}${out.slice(start, end)}}${out.slice(end)}`;
  }
  return out;
}

/**
 * Editor hint for text lines: an implication arrow that stands alone in its `$…$` between
 * right-to-left words. The line is one right-to-left paragraph, so the words and math pieces run
 * from right to left and `$\Rightarrow$` points back at what came before it. A Hebrew implication
 * is `$\Longleftarrow$` (premise on the right, conclusion on the left).
 */
export interface BackwardArrow {
  /** Offsets of the arrow command in `raw` (end exclusive). */
  start: number;
  end: number;
  /** The arrow as typed, e.g. `\Rightarrow`. */
  command: string;
  /** The arrow that points in reading direction. */
  replacement: string;
}

/** Right-pointing arrows and what they become in a right-to-left run. */
const FLIPPED_ARROW: Record<string, string> = {
  '\\Rightarrow': '\\Longleftarrow',
  '\\Longrightarrow': '\\Longleftarrow',
  '\\implies': '\\Longleftarrow',
  '\\rightarrow': '\\leftarrow',
  '\\longrightarrow': '\\longleftarrow',
  '\\to': '\\leftarrow',
};

/** Spacing that may sit around the arrow inside its `$…$`. */
const MATH_SPACING = /^(?:\s|\\(?:quad|qquad|[,;:! ])|~)*$/;

/** Index of the `$` closing the math opened at `openIdx`, or -1. Skips `\$`. */
function closeDollar(s: string, openIdx: number): number {
  for (let i = openIdx + 1; i < s.length; i++) {
    if (s[i] === '\\') {
      i++;
      continue;
    }
    if (s[i] === '$') return i;
  }
  return -1;
}

function scanArrows(raw: string, from: number, to: number, lang: TextLang, out: BackwardArrow[]): void {
  let i = from;
  while (i < to) {
    const c = raw[i]!;
    if (c === '\\') {
      const wrapperLang = (Object.keys(LANG_WRAPPER) as TextLang[]).find((l) =>
        raw.startsWith(LANG_WRAPPER[l], i),
      );
      if (wrapperLang) {
        const open = i + LANG_WRAPPER[wrapperLang].length - 1;
        const close = closeBrace(raw, open);
        if (close >= 0 && close < to) {
          scanArrows(raw, open + 1, close, wrapperLang, out);
          i = close + 1;
          continue;
        }
      }
      i += 2;
      continue;
    }
    if (c === '$') {
      const close = closeDollar(raw, i);
      if (close < 0 || close >= to) return;
      if (lang === 'he') {
        const body = raw.slice(i + 1, close);
        const arrows = [...body.matchAll(/\\[A-Za-z]+/g)].filter((m) => FLIPPED_ARROW[m[0]]);
        const m = arrows[0];
        if (arrows.length === 1 && m) {
          const rest = body.slice(0, m.index) + ' ' + body.slice(m.index + m[0].length);
          if (MATH_SPACING.test(rest)) {
            const start = i + 1 + m.index;
            out.push({ start, end: start + m[0].length, command: m[0], replacement: FLIPPED_ARROW[m[0]]! });
          }
        }
      }
      i = close + 1;
      continue;
    }
    i++;
  }
}

/** Arrows alone in their `$…$` in a right-to-left run of the line, which point backwards. */
export function findBackwardArrows(raw: string, baseDir: TextBaseDir = 'rtl'): BackwardArrow[] {
  const out: BackwardArrow[] = [];
  scanArrows(raw, 0, raw.length, baseLangOf(baseDir), out);
  return out;
}

/**
 * Advisory finding for a right-to-left text line (editor hint and Copilot review). Never changes
 * the source or segment indices.
 * - `splitFormula`: one formula typed as several adjacent `$…$` pieces in a Hebrew run, which the
 *   right-to-left paragraph lays out right to left; or an inequality split inside `\en{…}` in a
 *   right-to-left line.
 * - `digitComma`: a digit directly followed by a punctuation comma in Hebrew prose, which the
 *   bidi algorithm can move to the other side of the number.
 */
export interface RtlTextRisk {
  kind: 'splitFormula' | 'digitComma';
  /** One-line advice, safe to show in the editor or a Copilot finding. */
  message: string;
  /** Offsets in `raw` of what the finding is about (end exclusive). */
  start: number;
  end: number;
}

/** A language run of the line, as `parseSegments` splits it, with its offsets in `raw`. */
interface RunSpan {
  lang: TextLang;
  start: number;
  end: number;
}

/**
 * Top-level `\en{…}` / `\he{…}` runs with offsets; the same rules as `splitLanguageRuns` in
 * textSegments.ts (outside math, brace depth 0, unclosed wrapper stays plain text).
 */
function languageRunSpans(raw: string, baseLang: TextLang): RunSpan[] {
  const runs: RunSpan[] = [];
  let runStart = 0;
  let inMath = false;
  let depth = 0;
  let i = 0;
  while (i < raw.length) {
    const c = raw[i]!;
    if (c === '\\' && i + 1 < raw.length && '${}'.includes(raw[i + 1]!)) {
      i += 2;
      continue;
    }
    if (c === '$') {
      inMath = !inMath;
    } else if (!inMath && depth === 0 && c === '\\') {
      const lang = (Object.keys(LANG_WRAPPER) as TextLang[]).find((l) => raw.startsWith(LANG_WRAPPER[l], i));
      if (lang) {
        const openIdx = i + LANG_WRAPPER[lang].length - 1;
        const close = closeBrace(raw, openIdx);
        if (close >= 0) {
          if (i > runStart) runs.push({ lang: baseLang, start: runStart, end: i });
          runs.push({ lang, start: openIdx + 1, end: close });
          i = close + 1;
          runStart = i;
          continue;
        }
      }
    } else if (!inMath && c === '{') {
      depth++;
    } else if (!inMath && c === '}' && depth > 0) {
      depth--;
    }
    i++;
  }
  if (raw.length > runStart) runs.push({ lang: baseLang, start: runStart, end: raw.length });
  return runs;
}

interface MathSpan {
  /** Offset of the opening `$` and one past the closing `$`. */
  start: number;
  end: number;
  body: string;
}

/**
 * The closed `$…$` pieces of one run, as `parseChunk` reads them (`\$` is a literal dollar).
 * Stops at an unclosed `$`: what follows is not a reliable formula.
 */
function mathSpans(raw: string, from: number, to: number): MathSpan[] {
  const out: MathSpan[] = [];
  let i = from;
  while (i < to) {
    if (raw[i] === '\\' && i + 1 < to && raw[i + 1] === '$') {
      i += 2;
      continue;
    }
    if (raw[i] !== '$') {
      i++;
      continue;
    }
    let j = i + 1;
    while (j < to && raw[j] !== '$') j += raw[j] === '\\' && j + 1 < to && raw[j + 1] === '$' ? 2 : 1;
    if (j >= to) break;
    out.push({ start: i, end: j + 1, body: raw.slice(i + 1, j) });
    i = j + 1;
  }
  return out;
}

/** What may sit between two pieces of one formula: horizontal space and empty `||` splits. */
const PIECE_GAP = /^(?:[ \t]|\|\|)*$/;
/** An inequality symbol in a math body. */
const INEQUALITY = /[<>]|\\(?:le|leq|leqq|leqslant|ge|geq|geqq|geqslant|lt|gt|ne|neq|ll|gg)(?![A-Za-z])/;
/** A piece that is only an arrow (with spacing): left to `findBackwardArrows`, not a formula part. */
const ARROW_ONLY =
  /^(?:\s|\\(?:quad|qquad|[,;:! ])|~)*\\(?:Rightarrow|Longrightarrow|implies|rightarrow|longrightarrow|to|Leftarrow|Longleftarrow|impliedby|leftarrow|longleftarrow|iff|Leftrightarrow|Longleftrightarrow|leftrightarrow|gets|mapsto)(?:\s|\\(?:quad|qquad|[,;:! ])|~)*$/;

function snippet(raw: string, start: number, end: number): string {
  const s = raw.slice(start, end).replace(/\s+/g, ' ');
  return s.length > 60 ? `${s.slice(0, 57)}…` : s;
}

/** Groups of 2+ adjacent formula pieces (gap = {@link PIECE_GAP}); arrow-only pieces split groups. */
function adjacentPieceGroups(raw: string, spans: MathSpan[]): MathSpan[][] {
  const groups: MathSpan[][] = [];
  let cur: MathSpan[] = [];
  const flush = () => {
    if (cur.length >= 2) groups.push(cur);
    cur = [];
  };
  for (const span of spans) {
    if (ARROW_ONLY.test(span.body)) {
      flush();
      continue;
    }
    const prev = cur[cur.length - 1];
    if (prev && !PIECE_GAP.test(raw.slice(prev.end, span.start))) flush();
    cur.push(span);
  }
  flush();
  return groups;
}

/** A digit followed by a comma that is punctuation, not a thousands/decimal separator. */
const DIGIT_COMMA = /[0-9],(?![0-9])/g;

function digitCommaRisks(raw: string, from: number, to: number, spans: MathSpan[], out: RtlTextRisk[]): void {
  let textFrom = from;
  const gaps: [number, number][] = [];
  for (const s of spans) {
    gaps.push([textFrom, s.start]);
    textFrom = s.end;
  }
  // After an unclosed `$` the rest is math to the parser; only check up to it.
  const tailEnd = raw.slice(textFrom, to).search(/(?<!\\)\$/);
  gaps.push([textFrom, tailEnd >= 0 ? textFrom + tailEnd : to]);
  for (const [a, b] of gaps) {
    const text = raw.slice(a, b);
    for (const m of text.matchAll(DIGIT_COMMA)) {
      const at = a + m.index;
      let numStart = at;
      while (numStart > a && /[0-9]/.test(raw[numStart - 1]!)) numStart--;
      const shown = raw.slice(numStart, at + 2);
      out.push({
        kind: 'digitComma',
        message:
          `In Hebrew text the comma after a number (“${shown}”) can move to the other side of the number. ` +
          `Put the number in math, as $${raw.slice(numStart, at + 1)}$, or reword so the comma does not follow a digit.`,
        start: numStart,
        end: at + 2,
      });
    }
  }
}

/**
 * Advisory right-to-left risks in a text line's source (see {@link RtlTextRisk}). Follows the
 * parser's language runs and `$…$` pieces; escaped `\$` and an unclosed `$` are not formulas.
 * - In a Hebrew run: one finding per run of 2+ adjacent formula pieces (only spaces or `||`
 *   between them); a lone arrow piece is left to the backward-arrow hint.
 * - In an `\en{…}` run of a right-to-left line: only a split inequality is reported (one-segment
 *   advice); ordinary split expressions there keep their order.
 * - In Hebrew prose: a digit directly followed by a punctuation comma.
 * A left-to-right line's English runs are never reported.
 */
export function findRtlTextRisks(raw: string, baseDir: TextBaseDir = 'rtl'): RtlTextRisk[] {
  const out: RtlTextRisk[] = [];
  const baseLang = baseLangOf(baseDir);
  for (const run of languageRunSpans(raw, baseLang)) {
    const spans = mathSpans(raw, run.start, run.end);
    if (run.lang === 'he') {
      for (const group of adjacentPieceGroups(raw, spans)) {
        const start = group[0]!.start;
        const end = group[group.length - 1]!.end;
        const inequality = group.some((g) => INEQUALITY.test(g.body));
        out.push({
          kind: 'splitFormula',
          message:
            `“${snippet(raw, start, end)}” is split into ${group.length} $…$ pieces. In a Hebrew line the ` +
            `pieces are placed right to left, so the formula comes out backwards` +
            (inequality ? " (an inequality's sides swap)" : '') +
            '. Write it as one $…$.',
          start,
          end,
        });
      }
      digitCommaRisks(raw, run.start, run.end, spans, out);
    } else if (baseLang === 'he') {
      for (const group of adjacentPieceGroups(raw, spans)) {
        if (!group.some((g) => INEQUALITY.test(g.body))) continue;
        const start = group[0]!.start;
        const end = group[group.length - 1]!.end;
        out.push({
          kind: 'splitFormula',
          message:
            `“${snippet(raw, start, end)}” splits an inequality over ${group.length} $…$ pieces. Keep an ` +
            'inequality in one $…$ so its sides stay together, even inside \\en{…}.',
          start,
          end,
        });
      }
    }
  }
  return out;
}

/** `raw` with every backward arrow replaced by the one that points in reading direction. */
export function flipBackwardArrows(raw: string, baseDir: TextBaseDir = 'rtl'): string {
  let out = raw;
  const arrows = findBackwardArrows(raw, baseDir);
  for (let r = arrows.length - 1; r >= 0; r--) {
    const { start, end, replacement } = arrows[r]!;
    out = `${out.slice(0, start)}${replacement}${out.slice(end)}`;
  }
  return out;
}
