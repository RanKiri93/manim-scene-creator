import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAxes, createSegmentStyle, createTextLine, defaultSceneDefaults } from '@/store/factories';
import { isRenderStopped, measureLine, previewAxes, renderSceneMp4, type RenderProgress } from '@/services/measureClient';
import { textMeasureSourceKey } from '@/lib/textMeasure';
import { AXES_PREVIEW_METADATA_VERSION } from '@/lib/axesPreviewRequest';
import { parseSegments } from '@/lib/textSegments';

describe('measureLine', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('keys a successful result with the source as it was sent, without sending the key', async () => {
    const defaults = defaultSceneDefaults();
    const item = { ...createTextLine(defaults), raw: 'אם $a$ אז' };
    item.segments = parseSegments(item.raw).map((p) => createSegmentStyle(p.text, p.isMath, defaults));
    const sentKey = textMeasureSourceKey(item);
    let body = '';
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
      body = String(init?.body);
      // The line is edited while the server works: the result still belongs to what was sent.
      item.raw = 'something else';
      return new Response(JSON.stringify({ ok: true, width: 2, height: 1, segment_boxes: [{ cx: 0, cy: 0, w: 1, h: 1, is_math: false }] }), { status: 200 });
    }));
    const { result, error } = await measureLine('http://localhost:8765/', item, true);
    expect(error).toBeNull();
    expect(result!.measureKey).toBe(sentKey);
    expect(Object.keys(JSON.parse(body)).sort()).toEqual(
      ['base_dir', 'english_font', 'font_size', 'hebrew_font', 'include_preview', 'math_font', 'parts', 'segment_styles', 'tex'],
    );
    expect(body).not.toContain('measureKey');
  });

  it('returns the error without a result when the server cannot typeset', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ ok: false, error: 'TeX error' }), { status: 200 })));
    const item = { ...createTextLine(defaultSceneDefaults()), raw: '$\\frac{$' };
    await expect(measureLine('http://localhost:8765', item, false)).resolves.toEqual({ result: null, error: 'TeX error' });
  });

  it('maps only a strict boolean auto_wrapped to autoWrapped; anything else is unknown', async () => {
    const item = { ...createTextLine(defaultSceneDefaults()), raw: 'שורה' };
    const cases: [unknown, boolean | null][] = [
      [true, true],
      [false, false],
      [null, null],
      [undefined, null],
      ['true', null],
      [1, null],
    ];
    for (const [wire, expected] of cases) {
      const response: Record<string, unknown> = { ok: true, width: 2, height: 1 };
      if (wire !== undefined) response.auto_wrapped = wire;
      vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(response), { status: 200 })));
      const { result } = await measureLine('http://localhost:8765', item, false);
      expect(result!.autoWrapped).toBe(expected);
    }
  });
});

describe('previewAxes anchor contract', () => {
  afterEach(() => vi.unstubAllGlobals());

  const anchors = { ok: true, png_base64: 'AA==', png_width: 20, png_height: 10, left: -2, right: 2, top: 1, bottom: -1, offset_ink_x: 0, offset_ink_y: 0, origin_x: .2, origin_y: -.1, x_unit_x: 1, x_unit_y: 0, y_unit_x: 0, y_unit_y: 1, coord_left: -4.8, coord_right: 5.2, coord_top: 2.9, coord_bottom: -3.1 };
  const v1 = { ...anchors, metadata_version: AXES_PREVIEW_METADATA_VERSION };

  it('the client expects metadata version 2', () => {
    expect(AXES_PREVIEW_METADATA_VERSION).toBe(2);
  });

  it('normalizes finite current-version graph anchors into raster bounds', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(v1), { status: 200 })));
    const result = await previewAxes('http://localhost:8766', createAxes(defaultSceneDefaults()));
    expect(result.bounds).toMatchObject({ metadataVersion: 2, originX: .2, originY: -.1, xUnitX: 1, yUnitY: 1, coordLeft: -4.8, coordRight: 5.2 });
    expect(result.error).toBeNull();
  });

  it('rejects old (v1), missing, incomplete, or nonfinite anchor metadata for vector fallback', async () => {
    for (const response of [
      { ...anchors, metadata_version: 1 },
      { ...anchors, metadata_version: 3 },
      { ok: true, png_base64: 'AA==', png_width: 20, png_height: 10, left: -2, right: 2, top: 1, bottom: -1, offset_ink_x: 0, offset_ink_y: 0 },
      { ...v1, origin_x: Number.NaN },
    ]) {
      vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(response), { status: 200 })));
      const result = await previewAxes('http://localhost:8766', createAxes(defaultSceneDefaults()));
      expect(result.bounds).toBeNull();
      expect(result.error).toMatch(/metadata version 2 is missing or invalid; using vector axes/);
    }
  });

  it('rejects a custom-axes raster from a server that did not apply the per-axis options', async () => {
    const rail = createAxes(defaultSceneDefaults());
    rail.axisVisibility = 'x';
    let sent: Record<string, unknown> = {};
    for (const response of [v1, { ...v1, axis_options_applied: false }]) {
      vi.stubGlobal('fetch', vi.fn(async (_u: string, init?: RequestInit) => {
        sent = JSON.parse(String(init?.body)) as Record<string, unknown>;
        return new Response(JSON.stringify(response), { status: 200 });
      }));
      const result = await previewAxes('http://localhost:8766', rail);
      expect(sent.axis_visibility).toBe('x');
      expect(result.dataUrl).toBeNull();
      expect(result.bounds).toBeNull();
      expect(result.error).toMatch(/per-axis/);
    }
  });

  it('accepts a custom-axes raster with axis_options_applied, and an ordinary one without it', async () => {
    const rail = createAxes(defaultSceneDefaults());
    rail.axisVisibility = 'y';
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ ...v1, axis_options_applied: true }), { status: 200 })));
    const custom = await previewAxes('http://localhost:8766', rail);
    expect(custom.bounds).not.toBeNull();
    expect(custom.error).toBeNull();
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(v1), { status: 200 })));
    const ordinary = await previewAxes('http://localhost:8766', createAxes(defaultSceneDefaults()));
    expect(ordinary.bounds).not.toBeNull();
  });
});

describe('renderSceneMp4 progress', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('sends a job id and the scene length, and reports progress until the render returns', async () => {
    vi.useFakeTimers();
    let finish: (r: Response) => void = () => {};
    const calls: { url: string; body?: unknown }[] = [];
    let polls = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string, init?: RequestInit) => {
        calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
        if (url.includes('/api/render/progress')) {
          polls += 1;
          const body = polls === 1
            ? { phase: 'building', percent: 10, text_built: 1, text_total: 2 }
            : { phase: 'rendering', percent: 50, scene_time: 3, duration: 6 };
          return Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));
        }
        return new Promise<Response>((resolve) => { finish = resolve; });
      }),
    );
    const seen: RenderProgress[] = [];
    const pending = renderSceneMp4('http://m/', 'code', 'l', 'S', null, {
      expectedDurationSec: 6,
      onProgress: (p) => seen.push(p),
      pollMs: 100,
    });
    await vi.advanceTimersByTimeAsync(250);
    finish(new Response(new Blob(['mp4']), { status: 200 }));
    await vi.advanceTimersByTimeAsync(200);
    const blob = await pending;
    expect(await blob.text()).toBe('mp4');
    const render = calls.find((c) => c.url === 'http://m/api/render')!;
    const body = render.body as { job_id: string; expected_duration: number };
    expect(body.expected_duration).toBe(6);
    expect(body.job_id).toMatch(/^render-[A-Za-z0-9_-]+$/);
    expect(calls.some((c) => c.url === `http://m/api/render/progress?job_id=${body.job_id}`)).toBe(true);
    expect(seen[0]).toMatchObject({ phase: 'building', percent: 10, textBuilt: 1, textTotal: 2 });
    expect(seen[1]).toMatchObject({ phase: 'rendering', percent: 50, sceneTime: 3, duration: 6 });
    const pollsAtEnd = polls;
    await vi.advanceTimersByTimeAsync(500);
    expect(polls).toBe(pollsAtEnd);
  });

  it('stops polling quietly when the server has no progress route', async () => {
    vi.useFakeTimers();
    let finish: (r: Response) => void = () => {};
    let polls = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string) => {
        if (url.includes('/api/render/progress')) {
          polls += 1;
          return Promise.resolve(new Response('Not Found', { status: 404 }));
        }
        return new Promise<Response>((resolve) => { finish = resolve; });
      }),
    );
    const seen: RenderProgress[] = [];
    const pending = renderSceneMp4('http://m', 'code', 'l', 'S', null, { onProgress: (p) => seen.push(p), pollMs: 100 });
    await vi.advanceTimersByTimeAsync(450);
    expect(polls).toBe(1);
    finish(new Response(new Blob(['mp4']), { status: 200 }));
    await pending;
    expect(seen).toEqual([]);
  });

  it('stopping also cancels the render on the server', async () => {
    const calls: string[] = [];
    let jobId = '';
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string, init?: RequestInit) => {
        calls.push(url);
        if (!url.endsWith('/api/render')) return Promise.resolve(new Response('{}', { status: 200 }));
        jobId = (JSON.parse(String(init!.body)) as { job_id: string }).job_id;
        return new Promise<Response>((_, reject) => {
          init!.signal!.addEventListener('abort', () => reject(new DOMException('x', 'AbortError')));
        });
      }),
    );
    const ctrl = new AbortController();
    const pending = renderSceneMp4('http://m', 'code', 'l', 'S', null, { signal: ctrl.signal });
    ctrl.abort();
    const err = await pending.catch((e: unknown) => e);
    expect(isRenderStopped(err)).toBe(true);
    expect(calls).toContain(`http://m/api/render/cancel?job_id=${jobId}`);
  });
});
