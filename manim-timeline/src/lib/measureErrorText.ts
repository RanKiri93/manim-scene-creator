/**
 * Split a measure error (text line or matrix) into the part a person reads and the technical rest.
 * The measure server puts a plain-words line first when TeX failed ("LaTeX error: unknown command
 * \fracc. Check its spelling."), then the exception and traceback (`tex_errors.py`).
 */

const LATEX_PREFIX = 'LaTeX error: ';
/** Manim's own message, which only points at a log file (older servers, saved projects). */
const MANIM_TEX_FAILURE = /error converting to (?:dvi|xdv|pdf)/i;

export type MeasureErrorParts = {
  /** What is wrong, in plain words, without a "LaTeX error:" prefix. */
  reason: string;
  /** Exception and traceback, for a "details" disclosure; null when there is nothing more. */
  details: string | null;
};

export function measureErrorParts(error: string): MeasureErrorParts {
  const text = error.trim();
  const nl = text.indexOf('\n');
  const first = (nl < 0 ? text : text.slice(0, nl)).trim();
  const rest = nl < 0 ? '' : text.slice(nl + 1).trim();
  if (first.startsWith(LATEX_PREFIX)) {
    return { reason: first.slice(LATEX_PREFIX.length), details: rest || null };
  }
  if (MANIM_TEX_FAILURE.test(first)) {
    return { reason: 'LaTeX could not typeset it. Check the source for a typo.', details: text };
  }
  return { reason: first || 'Unknown error', details: rest || null };
}
