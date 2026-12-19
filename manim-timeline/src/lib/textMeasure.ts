import type { SceneItem, SegmentLocalBox, TextLineItem } from '@/types/scene';
import { parseSegments } from '@/lib/textSegments';

/*
 * Provenance and sanity checks for a text line's measured geometry (`measure`, the per-segment
 * boxes and the preview). The geometry is a cache of what the measure server typeset; when the
 * line's typesetting inputs change, or the cached boxes contradict the source, it is stale and must
 * not be used for layout or export.
 */

/** The fields of a text line that decide how it is typeset (and so its measured geometry). */
export type TextMeasureSource = Pick<
  TextLineItem,
  'raw' | 'baseDir' | 'font' | 'englishFont' | 'fontSize' | 'segments'
>;

/**
 * Key of what a text line's geometry depends on: the source, effective direction, fonts, size and
 * bold/italic of each parsed segment (by parse index, as the exporter reads them). Not IDs,
 * timing, placement, preview mode or colour.
 */
export function textMeasureSourceKey(line: TextMeasureSource): string {
  const baseDir = line.baseDir ?? 'rtl';
  const parsed = parseSegments(line.raw, baseDir);
  return JSON.stringify([
    1,
    line.raw,
    baseDir,
    line.font?.trim() || null,
    line.englishFont?.trim() || null,
    line.fontSize,
    parsed.map((_, i) => {
      const st = line.segments[i];
      return [st?.bold === true, st?.italic === true];
    }),
  ]);
}

type TextMeasureFields = TextMeasureSource &
  Pick<TextLineItem, 'measure' | 'segmentMeasures'>;

function boxesIssue(
  boxes: readonly SegmentLocalBox[] | null | undefined,
  parsed: readonly { isMath: boolean }[],
  where: string,
): string | null {
  if (!Array.isArray(boxes) || boxes.length === 0) return null;
  if (boxes.length !== parsed.length) {
    return `${where} has ${boxes.length} segment boxes but the source parses into ${parsed.length} segments`;
  }
  for (let i = 0; i < boxes.length; i++) {
    const flag = boxes[i]?.isMath;
    if (typeof flag !== 'boolean') continue;
    if (flag !== parsed[i]!.isMath) {
      return `${where} box ${i} is ${flag ? 'math' : 'text'} but segment ${i} of the source is ${
        parsed[i]!.isMath ? 'math' : 'text'
      }`;
    }
  }
  return null;
}

/**
 * Why the line's cached geometry is stale, or `null` when nothing proves it is. Stale when the
 * result carries a key from a different source (see {@link textMeasureSourceKey}), or when the
 * boxes in `segmentMeasures` / `measure.segmentMeasures` contradict `parseSegments` (count or a
 * supplied math flag). Absent boxes, a missing preview and unkeyed (older) results are not stale
 * on their own. The message is one line.
 */
export function textMeasureIssue(line: TextMeasureFields): string | null {
  const key = line.measure?.measureKey;
  if (key != null && key !== textMeasureSourceKey(line)) {
    return 'measured for a different source, font, size or bold/italic than the line has now';
  }
  if (!line.measure && !line.segmentMeasures?.length) return null;
  const parsed = parseSegments(line.raw, line.baseDir ?? 'rtl');
  return (
    boxesIssue(line.segmentMeasures, parsed, 'the measured line') ??
    boxesIssue(line.measure?.segmentMeasures, parsed, 'the measure result')
  );
}

/**
 * Whether the measure server positively reported that TeX wrapped this line itself, for the
 * line as it is now: `autoWrapped === true` on a measurement keyed to the current source, with no
 * measure error and no {@link textMeasureIssue}. Unknown (`null`/absent) evidence is never a
 * warning. Shared by the inspector and the Copilot checks.
 */
export function textMeasureAutoWrapped(
  line: TextMeasureFields & Partial<Pick<TextLineItem, 'measureError'>>,
): boolean {
  const m = line.measure;
  if (m?.autoWrapped !== true || line.measureError) return false;
  if (m.measureKey == null || m.measureKey !== textMeasureSourceKey(line)) return false;
  return textMeasureIssue(line) === null;
}

/** Whether the line holds any measured data (geometry, preview, boxes or an error). */
function hasMeasureData(line: TextLineItem): boolean {
  return (
    line.measure != null ||
    line.previewDataUrl != null ||
    line.segmentMeasures != null ||
    line.mathChildMeasures != null ||
    line.measureError != null
  );
}

/** Drop a text line's measured geometry, preview, boxes and error, in place (store drafts). */
export function clearTextMeasureInPlace(line: TextLineItem): void {
  line.measure = null;
  line.measureError = null;
  line.previewDataUrl = null;
  line.segmentMeasures = null;
  line.mathChildMeasures = null;
}

/** A copy of the line without measured data (the same object when it has none). */
export function withoutTextMeasure(line: TextLineItem): TextLineItem {
  if (!hasMeasureData(line)) return line;
  return {
    ...line,
    measure: null,
    measureError: null,
    previewDataUrl: null,
    segmentMeasures: null,
    mathChildMeasures: null,
  };
}

/**
 * Items with the measured data of every text line whose cache is provably stale
 * ({@link textMeasureIssue}) dropped, so it is measured again. Copies only changed lines.
 */
export function dropStaleTextMeasures(items: readonly SceneItem[]): SceneItem[] {
  let changed = false;
  const out = items.map((it) => {
    if (it.kind !== 'textLine' || !textMeasureIssue(it)) return it;
    changed = true;
    return withoutTextMeasure(it);
  });
  return changed ? out : (items as SceneItem[]);
}
