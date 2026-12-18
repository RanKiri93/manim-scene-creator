import { describe, expect, it } from 'vitest';
import { measureErrorParts } from './measureErrorText';

describe('measureErrorParts', () => {
  it('reads the plain-words line the server puts first', () => {
    const error =
      'LaTeX error: unknown command \\fracc. Check its spelling.\n\nValueError: xelatex error converting to xdv. See the log file: C:\\x.log\nTraceback (most recent call last):\n  File …';
    expect(measureErrorParts(error)).toEqual({
      reason: 'unknown command \\fracc. Check its spelling.',
      details: 'ValueError: xelatex error converting to xdv. See the log file: C:\\x.log\nTraceback (most recent call last):\n  File …',
    });
  });

  it('has no details when the server sent only the summary', () => {
    expect(measureErrorParts('LaTeX error: a { that is never closed. Add the missing }.')).toEqual({
      reason: 'a { that is never closed. Add the missing }.',
      details: null,
    });
  });

  it("replaces Manim's log-file pointer from older servers or saved projects", () => {
    const error = 'ValueError: xelatex error converting to xdv. See log output above or the log file: C:\\m\\a.log\nTraceback …';
    const parts = measureErrorParts(error);
    expect(parts.reason).toBe('LaTeX could not typeset it. Check the source for a typo.');
    expect(parts.details).toBe(error);
  });

  it('keeps other errors as they are', () => {
    expect(measureErrorParts('TypeError: Failed to fetch')).toEqual({ reason: 'TypeError: Failed to fetch', details: null });
    expect(measureErrorParts('KeyError: 3\nTraceback …')).toEqual({ reason: 'KeyError: 3', details: 'Traceback …' });
    expect(measureErrorParts('  ')).toEqual({ reason: 'Unknown error', details: null });
  });
});
