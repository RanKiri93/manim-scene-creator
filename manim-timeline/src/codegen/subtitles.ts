import { getAudioBoundaries, type AudioTrackItem } from '@/types/scene';
import { texPreviewText } from '@/lib/texPreviewText';
import { hasPlaceholderNarrationText } from './scriptExport';

/*
 * Subtitle files from the narration's word times. The words are grouped into cues that end where
 * sentences and pauses do, and Hebrew lines carry direction marks, so the final period and `$math$`
 * stay in place in players that lay every line out left to right.
 */

export type SubtitleFormat = 'srt' | 'vtt';

export interface SubtitleCue {
  /** Scene (or whole-project) seconds. */
  start: number;
  end: number;
  /** One or two lines, with direction marks already in place. */
  lines: string[];
}

export interface SceneSubtitles {
  cues: SubtitleCue[];
  /** Clips with a script but no word times: their words are spread evenly by length. */
  estimatedClips: number;
  /** Clips with neither words nor a script: they get no subtitles. */
  silentClips: number;
}

/** The usual subtitle limits: two lines of about 42 characters, at most 7 seconds. */
const MAX_LINE = 42;
const MAX_CUE = 80;
const MAX_SEC = 7;
/** A silence this long always starts a new cue. */
const PAUSE_SEC = 0.8;
/** A cue stays this long after its last word, and at least `MIN_SEC` in all, if nothing follows. */
const TAIL_SEC = 0.5;
const MIN_SEC = 1.2;

const LRE = '‪';
const RLE = '‫';
const PDF = '‬';
const RTL_LETTER = /[֐-ࣿיִ-﷿ﹰ-ﻼ]/;

interface Unit {
  text: string;
  /** Visible characters (direction marks not counted). */
  len: number;
  start: number;
  end: number;
}

// ── Math as plain text ──

const SUPERSCRIPT: Record<string, string> = {
  '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴', '5': '⁵', '6': '⁶', '7': '⁷', '8': '⁸', '9': '⁹',
  '+': '⁺', '-': '⁻', n: 'ⁿ',
};
const SUBSCRIPT: Record<string, string> = {
  '0': '₀', '1': '₁', '2': '₂', '3': '₃', '4': '₄', '5': '₅', '6': '₆', '7': '₇', '8': '₈', '9': '₉',
  '+': '₊', '-': '₋',
};
/** Commands `texPreviewText` would drop, although a reader needs them. */
const EXTRA_COMMANDS: Record<string, string> = {
  int: '∫', sum: '∑', prod: '∏', partial: '∂', nabla: '∇', in: '∈', notin: '∉', subset: '⊂',
  subseteq: '⊆', cup: '∪', cap: '∩', emptyset: '∅', forall: '∀', exists: '∃', div: '÷', mp: '∓',
  implies: '⇒', Rightarrow: '⇒', Longrightarrow: '⇒', Leftarrow: '⇐', Longleftarrow: '⇐',
  iff: '⇔', Leftrightarrow: '⇔', Longleftrightarrow: '⇔', leftarrow: '←', ldots: '…', cdots: '…',
  dots: '…', lt: '<', gt: '>', prime: '′', equiv: '≡', sim: '~',
};
const SPACED_COMMANDS =
  /\\(to|le|leq|ge|geq|ne|neq|lt|gt|approx|equiv|sim|times|cdot|div|pm|mp|in|notin|subset|subseteq|cup|cap|implies|iff|(?:[Ll]ong)?(?:[Ll]eft)?(?:[Rr]ight)?arrow)\s+/g;
const FUNCTION_NAMES =
  /\\(arcsin|arccos|arctan|sinh|cosh|tanh|sin|cos|tan|cot|sec|csc|ln|log|exp|lim|max|min|sup|inf|det|gcd|dim|ker|deg)(?![A-Za-z])\s*/g;

/** `a+b` → `(a+b)`; a single symbol or an already bracketed term stays as it is. */
function bracketed(term: string): string {
  const t = term.trim();
  return /^\\?[A-Za-z]+$|^[\d.]+$|^.$/.test(t) ? t : `(${t})`;
}

function script(body: string, map: Record<string, string>, mark: string): string {
  const t = body.trim();
  if (t === '\\prime' || t === "'") return '′';
  if ([...t].every((c) => map[c])) return [...t].map((c) => map[c]).join('');
  return `${mark}${bracketed(t)}`;
}

/** `$...$` math as one readable line of plain text: `$\frac{x^2}{2}$` → `(x²)/2`. */
export function mathToSubtitleText(source: string): string {
  let s = source
    .replace(/\$/g, '')
    .replace(/\\(?:left|right|big|Big|bigg|Bigg|displaystyle|limits)(?![A-Za-z])\s*/g, '')
    .replace(/\\[,;:! ]/g, ' ')
    .replace(/\\\\/g, ' ')
    .replace(/\\([{}])/g, (_, b: string) => (b === '{' ? '' : ''))
    .replace(/\\(?:text|mathrm|mathbf|mathbb|mathcal|operatorname|textbf|boldsymbol)\s*\{([^{}]*)\}/g, '$1')
    .replace(FUNCTION_NAMES, (_, name: string, at: number, all: string) => {
      const next = all.slice(at).replace(/^\\[A-Za-z]+\s*/, '')[0] ?? '';
      const before = /[A-Za-z\d})]/.test(all[at - 1] ?? '') ? ' ' : '';
      return `${before}${name}${/[A-Za-z\d\\]/.test(next) ? ' ' : ''}`;
    });
  // Innermost braces first, so nested fractions and powers unfold from the inside.
  for (let i = 0; i < 20; i++) {
    const before = s;
    s = s
      .replace(/\\[dt]?frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, (_, a: string, b: string) => `${bracketed(a)}/${bracketed(b)}`)
      .replace(/\\sqrt\s*\{([^{}]*)\}/g, (_, a: string) => `√${bracketed(a)}`)
      .replace(/\^\s*\{([^{}]*)\}/g, (_, a: string) => script(a, SUPERSCRIPT, '^'))
      .replace(/_\s*\{([^{}]*)\}/g, (_, a: string) => script(a, SUBSCRIPT, '_'));
    if (s === before) {
      // A plain group: `\ln{(x)}` → `\ln(x)`.
      s = s.replace(/(^|[^}\]])\{([^{}]*)\}/, '$1$2');
      if (s === before) break;
    }
  }
  s = s
    .replace(/\^\s*(\\prime|[^\s\\(])/g, (_, a: string) => script(a, SUPERSCRIPT, '^'))
    .replace(/_\s*([^\s\\(])/g, (_, a: string) => script(a, SUBSCRIPT, '_'))
    // `x \le 3` keeps the space after its sign (`x ≤ 3`); `\alpha x` closes up (`αx`).
    .replace(SPACED_COMMANDS, '\\$1{} ')
    .replace(/\\([A-Za-z]+)/g, (all, name: string) => EXTRA_COMMANDS[name] ?? all);
  return texPreviewText(s).replace(//g, '{').replace(//g, '}');
}

// ── Words ──

/** Script text as the words the narration server would time: `$math$` is one word. */
function scriptTokens(text: string): string[] {
  return text.match(/\$[^$]*\$|[^\s$]+/g) ?? [];
}

const isMath = (word: string) => word.length > 2 && word.startsWith('$') && word.endsWith('$');

/** The clip's words on the scene clock, with punctuation and Hebrew prefixes joined to their word. */
function clipUnits(clip: AudioTrackItem): { units: Unit[]; estimated: boolean } {
  let words = getAudioBoundaries(clip).filter((w) => w.word.trim());
  const estimated = words.length === 0;
  if (estimated) {
    if (hasPlaceholderNarrationText(clip.text)) return { units: [], estimated };
    const tokens = scriptTokens(clip.text);
    const weights = tokens.map((t) => (isMath(t) ? mathToSubtitleText(t) : t).length + 1);
    const total = weights.reduce((a, b) => a + b, 0);
    let at = 0;
    words = tokens.map((word, i) => {
      const start = (at / total) * clip.duration;
      at += weights[i]!;
      return { word, start, end: (at / total) * clip.duration };
    });
  }

  const units: Unit[] = [];
  let prevRaw = '';
  for (const w of words) {
    const raw = w.word.trim();
    const math = isMath(raw);
    const plain = math ? mathToSubtitleText(raw) : raw;
    if (!plain) continue;
    const text = math ? `${LRE}${plain}${PDF}` : plain;
    const start = clip.startTime + Math.min(Math.max(0, w.start), clip.duration);
    const end = Math.max(start, clip.startTime + Math.min(w.end, clip.duration));
    const prev = units[units.length - 1];
    // The server times `ב-$x$.` as three words: `ב-`, `$x$` and `.`.
    const joins = prev && (/^[.,;:?!)\]…]+$/.test(raw) || (math && /[-־(]$/.test(prevRaw)));
    if (joins) {
      prev.text += text;
      prev.len += plain.length;
      prev.end = Math.max(prev.end, end);
    } else {
      units.push({ text, len: plain.length, start, end });
    }
    prevRaw = raw;
  }
  return { units, estimated };
}

// ── Cues ──

const lengthOf = (units: readonly Unit[]) => units.reduce((n, u) => n + u.len + 1, -1);
const secondsOf = (units: readonly Unit[]) => units[units.length - 1]!.end - units[0]!.start;
const visibleEnd = (u: Unit) => u.text.replace(/[‪-‬]/g, '');
const endsSentence = (u: Unit) => /[.?!…]["'”״)]*$/.test(visibleEnd(u));
const endsClause = (u: Unit) => /[,;:–—]["'”״)]*$/.test(visibleEnd(u));

/** Halve a long sentence near its middle, preferring a comma or a breath, until every part fits. */
function splitToFit(units: Unit[]): Unit[][] {
  if (units.length < 2 || (lengthOf(units) <= MAX_CUE && secondsOf(units) <= MAX_SEC)) return [units];
  const total = lengthOf(units);
  let best = 1;
  let bestScore = -Infinity;
  for (let i = 1; i < units.length; i++) {
    const uneven = Math.abs(2 * lengthOf(units.slice(0, i)) - total) / total;
    const pause = Math.max(0, units[i]!.start - units[i - 1]!.end);
    const score = -uneven + (endsClause(units[i - 1]!) ? 0.4 : 0) + Math.min(0.4, pause);
    if (score > bestScore) {
      bestScore = score;
      best = i;
    }
  }
  return [...splitToFit(units.slice(0, best)), ...splitToFit(units.slice(best))];
}

function groupUnits(units: readonly Unit[]): Unit[][] {
  const phrases: Unit[][] = [];
  for (const u of units) {
    const phrase = phrases[phrases.length - 1];
    const prev = phrase?.[phrase.length - 1];
    if (!phrase || !prev || endsSentence(prev) || u.start - prev.end >= PAUSE_SEC) phrases.push([u]);
    else phrase.push(u);
  }
  const groups: Unit[][] = [];
  for (const g of phrases.flatMap(splitToFit)) {
    const prev = groups[groups.length - 1];
    const joined = prev ? [...prev, ...g] : g;
    // A one-word sentence ("כן.") flashes by on its own: share a line with its neighbour.
    const brief = prev && (secondsOf(prev) < MIN_SEC || secondsOf(g) < MIN_SEC);
    const close = prev && g[0]!.start - prev[prev.length - 1]!.end < PAUSE_SEC;
    if (prev && brief && close && lengthOf(joined) <= MAX_LINE && secondsOf(joined) <= MAX_SEC) prev.push(...g);
    else groups.push([...g]);
  }
  return groups;
}

/** One line, or two lines of about the same length. */
function cueLines(units: readonly Unit[]): string[] {
  let rows: (readonly Unit[])[] = [units];
  if (units.length > 1 && lengthOf(units) > MAX_LINE) {
    let best = 1;
    let bestLongest = Infinity;
    for (let i = 1; i < units.length; i++) {
      const longest = Math.max(lengthOf(units.slice(0, i)), lengthOf(units.slice(i)));
      if (longest < bestLongest) {
        bestLongest = longest;
        best = i;
      }
    }
    rows = [units.slice(0, best), units.slice(best)];
  }
  const lines = rows.map((row) => row.map((u) => u.text).join(' '));
  return lines.some((l) => RTL_LETTER.test(l))
    ? lines.map((l) => `${RLE}${l}${PDF}`)
    : lines.map((l) => l.replace(/[‪-‬]/g, ''));
}

/** Subtitles for one scene, in scene seconds. */
export function buildSceneSubtitles(audioItems: readonly AudioTrackItem[]): SceneSubtitles {
  const cues: SubtitleCue[] = [];
  let estimatedClips = 0;
  let silentClips = 0;
  for (const clip of audioItems) {
    const { units, estimated } = clipUnits(clip);
    if (units.length === 0) {
      silentClips += 1;
      continue;
    }
    if (estimated) estimatedClips += 1;
    for (const group of groupUnits(units)) {
      cues.push({ start: group[0]!.start, end: group[group.length - 1]!.end, lines: cueLines(group) });
    }
  }
  cues.sort((a, b) => a.start - b.start);
  cues.forEach((cue, i) => {
    const wanted = Math.max(cue.end + TAIL_SEC, cue.start + MIN_SEC);
    const next = cues[i + 1]?.start ?? Infinity;
    // Two clips speaking at once keep their own times; otherwise one cue ends before the next.
    cue.end = Math.max(cue.end, Math.min(wanted, next));
  });
  return { cues, estimatedClips, silentClips };
}

/** Subtitles for the joined video: each scene starts where the one before it ends. */
export function buildProjectSubtitles(
  scenes: readonly { audioItems: readonly AudioTrackItem[]; durationSec: number }[],
): SceneSubtitles {
  const out: SceneSubtitles = { cues: [], estimatedClips: 0, silentClips: 0 };
  let offset = 0;
  for (const scene of scenes) {
    const part = buildSceneSubtitles(scene.audioItems);
    for (const cue of part.cues) {
      out.cues.push({
        ...cue,
        start: offset + cue.start,
        end: offset + Math.min(cue.end, scene.durationSec),
      });
    }
    out.estimatedClips += part.estimatedClips;
    out.silentClips += part.silentClips;
    offset += scene.durationSec;
  }
  return out;
}

// ── Files ──

function timestamp(sec: number, separator: ',' | '.'): string {
  const ms = Math.max(0, Math.round(sec * 1000));
  const pad = (n: number, width = 2) => String(n).padStart(width, '0');
  const clock = [Math.floor(ms / 3_600_000), Math.floor(ms / 60_000) % 60, Math.floor(ms / 1000) % 60];
  return `${clock.map((n) => pad(n)).join(':')}${separator}${pad(ms % 1000, 3)}`;
}

export function formatSubtitles(cues: readonly SubtitleCue[], format: SubtitleFormat): string {
  if (format === 'vtt') {
    const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const blocks = cues.map(
      (c) => `${timestamp(c.start, '.')} --> ${timestamp(c.end, '.')}\n${c.lines.map(escape).join('\n')}\n`,
    );
    return ['WEBVTT\n', ...blocks].join('\n');
  }
  // The byte-order mark tells Windows players that the Hebrew is UTF-8.
  return (
    '﻿' +
    cues
      .map((c, i) =>
        [i + 1, `${timestamp(c.start, ',')} --> ${timestamp(c.end, ',')}`, ...c.lines, ''].join('\r\n'),
      )
      .join('\r\n')
  );
}
