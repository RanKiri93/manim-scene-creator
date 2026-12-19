import type { ItemId, MatrixStepSpec, SceneItem } from '@/types/scene';

/*
 * Find and replace in the text a video shows: text lines, matrix entries, axis and dot labels,
 * brace labels and labels of surrounding rectangles. Works on the LaTeX source. Expressions of
 * plots, clip names and narration are not touched.
 *
 * LaTeX commands are matched whole: "in" finds the word, not part of `\int` or `\min`, and `\alpha`
 * does not find `\alphabet`.
 */

export interface SearchOptions {
  matchCase: boolean;
  /** Only matches inside `$…$` (matrix entries are all math). */
  mathOnly: boolean;
}

export interface TextField {
  /** Names the field inside its item (`raw`, `cell:0,1`, …). */
  key: string;
  /** What the field is, for a list of results. */
  label: string;
  value: string;
  /** The whole value is math, without `$`. */
  isMath?: boolean;
  /** Parts that must stay as they are (`{x}` in a live value). */
  fixed?: RegExp;
}

export interface TextSpan {
  start: number;
  end: number;
}

/** A LaTeX command (`\alpha`) or an escaped character (`\$`, `\\`). */
const TEX_TOKEN = /\\(?:[A-Za-z]+|[\s\S])/g;

function spansOf(text: string, pattern: RegExp): TextSpan[] {
  return [...text.matchAll(pattern)].map((m) => ({ start: m.index, end: m.index + m[0].length }));
}

/** Ranges inside `$…$`, and whether every `$` has its partner. */
export function mathSpans(text: string): { spans: TextSpan[]; balanced: boolean } {
  const spans: TextSpan[] = [];
  let open = -1;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '\\') i++;
    else if (text[i] === '$') {
      if (open >= 0) spans.push({ start: open, end: i });
      open = open >= 0 ? -1 : i + 1;
    }
  }
  return { spans, balanced: open < 0 };
}

/** Where `query` occurs in the field, left to right and without overlaps. */
export function findMatches(field: Pick<TextField, 'value' | 'isMath' | 'fixed'>, query: string, opts: SearchOptions): TextSpan[] {
  if (!query) return [];
  const pattern = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), opts.matchCase ? 'gu' : 'giu');
  const tokens = spansOf(field.value, TEX_TOKEN);
  const fixed = field.fixed ? spansOf(field.value, field.fixed) : [];
  const math = opts.mathOnly && !field.isMath ? mathSpans(field.value).spans : null;
  return spansOf(field.value, pattern).filter(
    (m) =>
      !tokens.some((t) => m.start < t.end && m.end > t.start && !(m.start <= t.start && m.end >= t.end)) &&
      !fixed.some((f) => m.start < f.end && m.end > f.start) &&
      (!math || math.some((r) => m.start >= r.start && m.end <= r.end)),
  );
}

/** True when `text` ends in a command name that a following letter would become part of. */
function endsInCommand(text: string): boolean {
  const last = spansOf(text, TEX_TOKEN).at(-1);
  return !!last && last.end === text.length && /[A-Za-z]$/.test(text);
}

/** `text` with `spans` replaced, and where the replacements are in the result. */
export function replaceSpans(text: string, spans: readonly TextSpan[], replacement: string): { text: string; spans: TextSpan[] } {
  let out = '';
  const placed: TextSpan[] = [];
  const add = (piece: string) => {
    // `x` → `\xi` in `xy` must give `\xi y`, not the unknown command `\xiy`.
    if (/^[A-Za-z]/.test(piece) && endsInCommand(out)) out += ' ';
    const start = out.length;
    out += piece;
    return { start, end: out.length };
  };
  let at = 0;
  for (const s of spans) {
    add(text.slice(at, s.start));
    placed.push(add(replacement));
    at = s.end;
  }
  add(text.slice(at));
  return { text: out, spans: placed };
}

/**
 * Live-value placeholders of a dot template (`{x}`, `{ y }`, `{slope}`, `{t}`), as
 * `parseLiveValueTemplate` reads them: spaces inside the braces allowed, not a TeX argument.
 */
const LIVE_PLACEHOLDER = /(?<![A-Za-z\\}^_])\{\s*(?:x|y|slope|t)\s*\}/g;

function matrixFields(prefix: string, label: string, entries: readonly (readonly string[])[]): TextField[] {
  return entries.flatMap((row, r) =>
    row.map((value, c) => ({ key: `${prefix}:${r},${c}`, label: `${label}, row ${r + 1}, column ${c + 1}`, value, isMath: true })),
  );
}

function stepOf(item: SceneItem): MatrixStepSpec | null {
  return (item.kind === 'target_animation' && item.mode === 'matrix_step' && item.targets[0]?.step) || null;
}

/** Every text of `item` that appears in the video. */
export function itemTextFields(item: SceneItem): TextField[] {
  const fields: TextField[] = [];
  const add = (key: string, label: string, value: string | undefined, extra?: Partial<TextField>) => {
    if (value) fields.push({ key, label, value, ...extra });
  };
  switch (item.kind) {
    case 'textLine':
      add('raw', 'Text line', item.raw);
      break;
    case 'matrix':
      return matrixFields('cell', 'Matrix', item.entries).filter((f) => f.value);
    case 'target_animation': {
      const step = stepOf(item);
      if (!step) break;
      if (step.op === 'scale_row' || step.op === 'add_row') add('factor', 'Matrix step factor', step.factor, { isMath: true });
      fields.push(...matrixFields('step', 'Matrix step', step.entries ?? []).filter((f) => f.value));
      break;
    }
    case 'axes':
      add('xLabel', 'x axis label', item.xLabel);
      add('yLabel', 'y axis label', item.yLabel);
      break;
    case 'graphDot':
      add('dotLabel', 'Dot label', item.dot.label);
      add('valueTemplate', 'Live value of a dot', item.dot.valueTemplate, { fixed: LIVE_PLACEHOLDER });
      break;
    case 'surroundingRect':
      add('labelText', 'Label of a rectangle', item.labelText);
      break;
    case 'shape':
      if (item.shapeType === 'brace') add('braceLabel', 'Brace label', item.braceLabel);
      break;
  }
  return fields;
}

/** Write one field back (edits the item in place). A text line's `raw` needs its segments too: see `store/findReplace`. */
export function setItemTextField(item: SceneItem, key: string, value: string): void {
  const [name, cell] = key.split(':');
  if (cell) {
    const [r, c] = cell.split(',').map(Number);
    const entries = item.kind === 'matrix' ? item.entries : stepOf(item)?.entries;
    if (entries?.[r!]) entries[r!]![c!] = value;
    return;
  }
  if (name === 'factor') {
    const step = stepOf(item);
    if (step) step.factor = value;
  } else if (item.kind === 'graphDot') {
    if (name === 'dotLabel') item.dot.label = value;
    else if (name === 'valueTemplate') item.dot.valueTemplate = value;
  } else if (item.kind === 'axes' && (name === 'xLabel' || name === 'yLabel')) item[name] = value;
  else if (item.kind === 'surroundingRect' && name === 'labelText') item.labelText = value;
  else if (item.kind === 'shape' && name === 'braceLabel') item.braceLabel = value;
}

export interface TextHit {
  /** Unique in the project. */
  id: string;
  sceneId: string;
  itemId: ItemId;
  field: TextField;
  matches: TextSpan[];
}

/** Fields with a match, scene by scene in playing order. */
export function searchScenes(
  scenes: readonly { id: string; items: Iterable<SceneItem> }[],
  query: string,
  opts: SearchOptions,
): TextHit[] {
  if (!query) return [];
  return scenes.flatMap((scene) =>
    [...scene.items]
      .sort((a, b) => a.startTime - b.startTime || a.layer - b.layer)
      .flatMap((item) =>
        itemTextFields(item).flatMap((field) => {
          const matches = findMatches(field, query, opts);
          return matches.length ? [{ id: `${scene.id}/${item.id}/${field.key}`, sceneId: scene.id, itemId: item.id, field, matches }] : [];
        }),
      ),
  );
}
