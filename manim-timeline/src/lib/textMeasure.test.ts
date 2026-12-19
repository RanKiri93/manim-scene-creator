import { describe, expect, it } from 'vitest';
import {
  dropStaleTextMeasures,
  textMeasureAutoWrapped,
  textMeasureIssue,
  textMeasureSourceKey,
  withoutTextMeasure,
} from '@/lib/textMeasure';
import { parseSegments } from '@/lib/textSegments';
import { createSegmentStyle, createTextLine, defaultSceneDefaults } from '@/store/factories';
import type { MeasureResult, SegmentLocalBox, TextLineItem } from '@/types/scene';

const defaults = defaultSceneDefaults();

function line(raw: string, patch: Partial<TextLineItem> = {}): TextLineItem {
  const l = createTextLine(defaults);
  l.raw = raw;
  l.segments = parseSegments(raw, patch.baseDir ?? 'rtl').map((p) => createSegmentStyle(p.text, p.isMath, defaults));
  return { ...l, ...patch };
}

function measure(patch: Partial<MeasureResult> = {}): MeasureResult {
  return {
    width: 2, height: 1, widthInk: 2, heightInk: 1, offsetInkX: 0, offsetInkY: 0, inkLeftX: -1, inkRightX: 1,
    inkTopY: 0.5, inkBottomY: -0.5, bboxLeft: -1, bboxRight: 1, bboxTop: 0.5, bboxBottom: -0.5,
    pngBase64: null, pngWidth: null, pngHeight: null, segmentMeasures: null, mathChildMeasures: null,
    ...patch,
  };
}

const box = (isMath?: boolean | null): SegmentLocalBox => ({ cx: 0, cy: 0, w: 1, h: 1, isMath });
/** Three parsed segments: text, math, text. */
const THREE = 'אם $a$ אז';

describe('textMeasureAutoWrapped', () => {
  const keyed = (raw: string, patch: Partial<MeasureResult>, linePatch: Partial<TextLineItem> = {}) => {
    const l = line(raw, linePatch);
    return { ...l, measure: measure({ measureKey: textMeasureSourceKey(l), ...patch }) };
  };

  it('is true only for positive evidence on a current, keyed measurement', () => {
    expect(textMeasureAutoWrapped(keyed(THREE, { autoWrapped: true }))).toBe(true);
    expect(textMeasureAutoWrapped(keyed(THREE, { autoWrapped: false }))).toBe(false);
    expect(textMeasureAutoWrapped(keyed(THREE, { autoWrapped: null }))).toBe(false);
    expect(textMeasureAutoWrapped(keyed(THREE, {}))).toBe(false);
  });

  it('is false for an edited line, an unkeyed result, an error or contradicting boxes', () => {
    const wrapped = keyed(THREE, { autoWrapped: true });
    expect(textMeasureAutoWrapped({ ...wrapped, raw: 'אחר' })).toBe(false);
    expect(textMeasureAutoWrapped({ ...wrapped, measure: { ...wrapped.measure, measureKey: null } })).toBe(false);
    expect(textMeasureAutoWrapped({ ...wrapped, measureError: 'TeX error' })).toBe(false);
    expect(textMeasureAutoWrapped({ ...wrapped, segmentMeasures: [box(), box()] })).toBe(false);
  });
});

describe('textMeasureSourceKey', () => {
  it('keys typesetting inputs, not colour, timing, placement or id', () => {
    const a = line(THREE);
    const moved = { ...a, id: 'other', x: 3, startTime: 9, segments: a.segments.map((s) => ({ ...s, color: '#ff0000', waitAfterSec: 1 })) };
    expect(textMeasureSourceKey(moved)).toBe(textMeasureSourceKey(a));
    expect(textMeasureSourceKey({ ...a, raw: 'אם $b$ אז' })).not.toBe(textMeasureSourceKey(a));
    expect(textMeasureSourceKey({ ...a, font: 'David' })).not.toBe(textMeasureSourceKey(a));
    expect(textMeasureSourceKey({ ...a, englishFont: 'Latin Modern Roman' })).not.toBe(textMeasureSourceKey(a));
    expect(textMeasureSourceKey({ ...a, fontSize: 48 })).not.toBe(textMeasureSourceKey(a));
    expect(textMeasureSourceKey({ ...a, baseDir: 'ltr' })).not.toBe(textMeasureSourceKey(a));
    const bold = { ...a, segments: a.segments.map((s, i) => (i === 1 ? { ...s, bold: true } : s)) };
    expect(textMeasureSourceKey(bold)).not.toBe(textMeasureSourceKey(a));
  });

  it('treats an omitted direction as rtl and ignores extra style entries beyond the parse', () => {
    const a = line(THREE);
    expect(textMeasureSourceKey({ ...a, baseDir: 'rtl' })).toBe(textMeasureSourceKey(a));
    const extra = { ...a, segments: [...a.segments, { ...a.segments[0]!, bold: true }] };
    expect(textMeasureSourceKey(extra)).toBe(textMeasureSourceKey(a));
  });
});

describe('textMeasureIssue', () => {
  it('flags five boxes for three parsed segments in either cache location', () => {
    const five = [box(), box(), box(), box(), box()];
    expect(textMeasureIssue(line(THREE, { segmentMeasures: five }))).toMatch(/5 segment boxes .* 3 segments/);
    expect(textMeasureIssue(line(THREE, { measure: measure({ segmentMeasures: five }) }))).toMatch(/5 segment boxes .* 3 segments/);
  });

  it('flags matching counts whose supplied math flags contradict the source', () => {
    expect(textMeasureIssue(line(THREE, { segmentMeasures: [box(false), box(false), box(false)] }))).toMatch(/box 1 is text/);
    expect(textMeasureIssue(line(THREE, { measure: measure({ segmentMeasures: [box(true), box(true), box(false)] }) }))).toMatch(
      /box 0 is math/,
    );
  });

  it('flags a key from another source even when the counts match (same-count edit, changed font)', () => {
    const before = line(THREE);
    const key = textMeasureSourceKey(before);
    const boxes = [box(false), box(true), box(false)];
    const edited = line('אם $b$ אז', { measure: measure({ measureKey: key, segmentMeasures: boxes }), segmentMeasures: boxes });
    expect(textMeasureIssue(edited)).toMatch(/different source/);
    const refonted = { ...before, font: 'David', measure: measure({ measureKey: key }) };
    expect(textMeasureIssue(refonted)).toMatch(/different source/);
  });

  it('accepts valid legacy, keyed, box-less and zero-ink caches', () => {
    const boxes = [box(false), box(true), box(false)];
    expect(textMeasureIssue(line(THREE))).toBeNull();
    expect(textMeasureIssue(line(THREE, { measure: measure() }))).toBeNull();
    expect(textMeasureIssue(line(THREE, { measure: measure({ measureKey: null, segmentMeasures: boxes }), segmentMeasures: boxes }))).toBeNull();
    const l = line(THREE);
    expect(textMeasureIssue({ ...l, measure: measure({ measureKey: textMeasureSourceKey(l) }) })).toBeNull();
    // Unflagged boxes and a zero-size (whitespace) segment are fine.
    const spaced = line('$a$ $b$');
    expect(parseSegments(spaced.raw)).toHaveLength(3);
    expect(textMeasureIssue({ ...spaced, segmentMeasures: [box(true), { cx: 0, cy: 0, w: 0, h: 0, isMath: false }, box(null)] })).toBeNull();
    // An empty box list is "no boxes".
    expect(textMeasureIssue(line(THREE, { segmentMeasures: [] }))).toBeNull();
  });

  it('does not compare math-child boxes or the style array with the segment count', () => {
    const l = line(THREE, {
      measure: measure({ mathChildMeasures: [{ segmentIndex: 1, childIndex: 0, cx: 0, cy: 0, w: 1, h: 1 }, { segmentIndex: 1, childIndex: 1, cx: 0, cy: 0, w: 1, h: 1 }] }),
    });
    expect(textMeasureIssue({ ...l, segments: l.segments.slice(0, 1) })).toBeNull();
  });
});

describe('cache clearing', () => {
  it('drops geometry, preview, boxes and error from stale lines only, copying them', () => {
    const stale = line(THREE, { segmentMeasures: [box(), box()], previewDataUrl: 'data:x', measure: measure(), measureError: 'old' });
    const good = line(THREE, { measure: measure(), previewDataUrl: 'data:y' });
    const out = dropStaleTextMeasures([stale, good]);
    expect(out[0]).toMatchObject({ measure: null, previewDataUrl: null, segmentMeasures: null, mathChildMeasures: null, measureError: null });
    expect(out[1]).toBe(good);
    expect(stale.measure).not.toBeNull();
    const clean = [good];
    expect(dropStaleTextMeasures(clean)).toBe(clean);
    const bare = line('x');
    expect(withoutTextMeasure(bare)).toBe(bare);
  });
});
