import { beforeEach, describe, expect, it } from 'vitest';
import { createTextLine, defaultFrames, defaultSceneDefaults } from '@/store/factories';
import { useSceneStore } from '@/store/useSceneStore';
import type { ItemId, MeasureResult, SceneItem, TextLineItem } from '@/types/scene';
import { measureResponseIsCurrent, staleTextLines, textLineMeasureKey } from './measureHooks';

function line(id: string, raw: string, patch: Partial<TextLineItem> = {}): TextLineItem {
  const item = createTextLine(defaultSceneDefaults());
  return { ...item, id, raw, ...patch };
}

const measured = { width: 1, height: 1 } as MeasureResult;
const map = (...items: SceneItem[]) => new Map<ItemId, SceneItem>(items.map((it) => [it.id, it]));

describe('staleTextLines', () => {
  it('picks every unmeasured line, not just one, and skips empty ones', () => {
    const seen = new Map<ItemId, string>();
    const stale = staleTextLines(map(line('a', 'x'), line('b', 'y'), line('c', '  ')), seen, true);
    expect(stale.map((s) => s.item.id)).toEqual(['a', 'b']);
  });

  it('trusts a line first met with a measure or an error, then re-measures it when it changes', () => {
    const seen = new Map<ItemId, string>();
    const a = line('a', 'x', { measure: measured, previewDataUrl: 'data:image/png;base64,AA==' });
    const b = line('b', 'bad', { measureError: 'TeX error' });
    expect(staleTextLines(map(a, b), seen, true)).toEqual([]);
    const edited = { ...a, raw: 'x + 1' };
    expect(staleTextLines(map(edited, b), seen, true).map((s) => s.item.id)).toEqual(['a']);
  });

  it('re-measures a loaded line that has a measure but no preview, once, when previews are on', () => {
    // The canvas draws a line only from `previewDataUrl`; a PNG left in `measure` is not enough.
    const noPreview = { ...measured, pngBase64: null } as MeasureResult;
    const a = line('a', 'x', { measure: noPreview, previewDataUrl: null });
    const errored = line('b', 'bad', { measure: noPreview, previewDataUrl: null, measureError: 'TeX error' });
    const seen = new Map<ItemId, string>();
    expect(staleTextLines(map(a, errored), seen, true).map((s) => s.item.id)).toEqual(['a']);
    // The hook records the key when it sends the request; the same line is not asked for again.
    seen.set('a', textLineMeasureKey(a, true));
    expect(staleTextLines(map(a, errored), seen, true)).toEqual([]);
  });

  it('trusts a measured line without a preview when previews are off', () => {
    const a = line('a', 'x', { measure: measured, previewDataUrl: null });
    expect(staleTextLines(map(a), new Map(), false)).toEqual([]);
  });

  it('does not repeat a line already requested under the same key', () => {
    const a = line('a', 'x');
    const seen = new Map<ItemId, string>([['a', textLineMeasureKey(a, true)]]);
    expect(staleTextLines(map(a), seen, true)).toEqual([]);
    // Turning previews on or off asks again: the PNG depends on it.
    expect(staleTextLines(map(a), seen, false)).toHaveLength(1);
  });

  it('keys on colours (the preview is rendered in them) and forgets deleted lines', () => {
    const seg = { text: 'x', isMath: false, color: '#ffffff', bold: false, italic: false };
    const a = line('a', 'x', { segments: [seg] });
    const recoloured = { ...a, segments: [{ ...seg, color: '#ff0000' }] };
    expect(textLineMeasureKey(a, true)).not.toBe(textLineMeasureKey(recoloured, true));
    const seen = new Map<ItemId, string>([['gone', 'k']]);
    staleTextLines(map(), seen, true);
    expect(seen.has('gone')).toBe(false);
  });

  it('measures a stale cache once even though it has an old picture', () => {
    const a = line('a', 'אם $b$ אז', {
      measure: { ...measured, measureKey: 'measured for another source' },
      previewDataUrl: 'data:image/png;base64,AA==',
    });
    const seen = new Map<ItemId, string>();
    const inFlight = new Map<ItemId, string>();
    expect(staleTextLines(map(a), seen, true, inFlight).map((s) => s.item.id)).toEqual(['a']);
    // The hook marks it requested and in flight: not asked for again meanwhile.
    seen.set('a', textLineMeasureKey(a, true));
    inFlight.set('a', textLineMeasureKey(a, true));
    expect(staleTextLines(map(a), seen, true, inFlight)).toEqual([]);
  });

  it("does not let another scene's line with the same id hide this one", () => {
    const measuredThere = line('a', 'x', { measure: measured, previewDataUrl: 'data:image/png;base64,AA==' });
    const seen = new Map<ItemId, string>([['a', textLineMeasureKey(measuredThere, true)]]);
    const inFlight = new Map<ItemId, string>();
    // Same id, same text, but this scene's copy has never been measured.
    const here = line('a', 'x');
    expect(staleTextLines(map(here), seen, true, inFlight).map((s) => s.item.id)).toEqual(['a']);
    // The answered line itself stays quiet, and so does a TeX error.
    expect(staleTextLines(map(measuredThere), seen, true, inFlight)).toEqual([]);
    const failed = line('a', 'x', { measureError: 'TeX error' });
    expect(staleTextLines(map(failed), seen, true, inFlight)).toEqual([]);
  });

  it('refreshes the picture after a colour-only change, keeping the geometry key', () => {
    const seg = { text: 'x', isMath: false, color: '#ffffff', bold: false, italic: false };
    const a = line('a', 'x', { segments: [seg], measure: measured, previewDataUrl: 'data:image/png;base64,AA==' });
    const seen = new Map<ItemId, string>([['a', textLineMeasureKey(a, true)]]);
    const recoloured = { ...a, segments: [{ ...seg, color: '#ff0000' }] };
    expect(staleTextLines(map(recoloured), seen, true, new Map())).toHaveLength(1);
  });

  it('after enabling previews, a line with cached geometry but no picture is refreshed once', () => {
    const a = line('a', 'x', { measure: measured, previewDataUrl: null });
    const seen = new Map<ItemId, string>();
    // Previews off (as the file was saved): trusted, nothing sent.
    expect(staleTextLines(map(a), seen, false)).toEqual([]);
    // Consent turns them on: exactly one refresh, then quiet while it is in flight.
    expect(staleTextLines(map(a), seen, true).map((s) => s.item.id)).toEqual(['a']);
    seen.set('a', textLineMeasureKey(a, true));
    expect(staleTextLines(map(a), seen, true)).toEqual([]);
  });

  it('never asks again just because wrap evidence is missing', () => {
    const a = line('a', 'x', { measure: { ...measured, autoWrapped: null }, previewDataUrl: 'data:image/png;base64,AA==' });
    expect(staleTextLines(map(a), new Map(), true)).toEqual([]);
  });
});

describe('measureResponseIsCurrent', () => {
  const cfg = { enabled: true, url: 'http://m', includePreview: true };

  it('drops a slow pre-consent (no picture) answer once previews are on', () => {
    const a = line('a', 'x');
    const preConsentKey = textLineMeasureKey(a, false);
    expect(measureResponseIsCurrent(a, preConsentKey, 'http://m', { ...cfg, includePreview: false })).toBe(true);
    expect(measureResponseIsCurrent(a, preConsentKey, 'http://m', cfg)).toBe(false);
    expect(measureResponseIsCurrent(a, textLineMeasureKey(a, true), 'http://m', cfg)).toBe(true);
  });

  it('drops answers for an edited or deleted line, another server, or disabled settings', () => {
    const a = line('a', 'x');
    const key = textLineMeasureKey(a, true);
    expect(measureResponseIsCurrent({ ...a, raw: 'y' }, key, 'http://m', cfg)).toBe(false);
    expect(measureResponseIsCurrent(undefined, key, 'http://m', cfg)).toBe(false);
    expect(measureResponseIsCurrent(a, key, 'http://other', cfg)).toBe(false);
    expect(measureResponseIsCurrent(a, key, 'http://m', { ...cfg, enabled: false })).toBe(false);
  });
});

describe('setMeasureResult', () => {
  beforeEach(() => {
    const config = defaultFrames();
    useSceneStore.getState().loadSceneDocument(
      { defaults: defaultSceneDefaults(), frames: config.frames, startFrameId: config.startFrameId, items: [], audioItems: undefined },
      42,
    );
    useSceneStore.temporal.getState().clear();
  });

  it('is not an undo step', () => {
    useSceneStore.getState().addItem(line('a', 'x'));
    const steps = useSceneStore.temporal.getState().pastStates.length;
    useSceneStore.getState().setMeasureResult('a', measured, null);
    expect(useSceneStore.temporal.getState().pastStates.length).toBe(steps);
    expect((useSceneStore.getState().items.get('a') as TextLineItem).measure).toBe(measured);
    // One Undo removes the line itself, not the measure.
    useSceneStore.temporal.getState().undo();
    expect(useSceneStore.getState().items.has('a')).toBe(false);
  });

  it('keeps the key of the result with the line', () => {
    useSceneStore.getState().addItem(line('a', 'x'));
    useSceneStore.getState().setMeasureResult('a', { ...measured, measureKey: 'k', segmentMeasures: null, mathChildMeasures: null }, null);
    expect((useSceneStore.getState().items.get('a') as TextLineItem).measure!.measureKey).toBe('k');
  });
});
