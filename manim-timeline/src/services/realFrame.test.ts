import { afterEach, describe, expect, it, vi } from 'vitest';
import { createImageItem, createShape, defaultSceneDefaults, createFrame } from '@/store/factories';
import { clearImageExportAssetCacheForTests } from '@/lib/imageExportAssets';
import { renderFrameOfScene, shortManimError } from './realFrame';

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);

function stubServer() {
  const requests: Record<string, unknown>[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (url.startsWith('blob:')) return new Response(PNG, { status: 200, headers: { 'content-type': 'image/png' } });
    expect(url).toBe('http://m/api/render_frame');
    requests.push(JSON.parse(String(init!.body)));
    return new Response(JSON.stringify({ png_base64: 'AA==', time: 1.5 }), { status: 200 });
  }));
  return requests;
}

describe('renderFrameOfScene', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    clearImageExportAssetCacheForTests();
  });

  const defaults = defaultSceneDefaults();
  const frame = createFrame(0, 0);
  const scene = { defaults, audioItems: [], frames: [frame], startFrameId: frame.id };

  it('asks for the frame at the given time of the exported scene', async () => {
    const requests = stubServer();
    const shape = createShape();
    const got = await renderFrameOfScene('http://m/', { ...scene, items: [shape] }, 1.5, { quality: 'h' });
    expect(got).toMatchObject({ pngBase64: 'AA==', time: 1.5 });
    expect(requests[0]).toMatchObject({ time: 1.5, quality: 'h', scene_name: expect.any(String) });
    expect(requests[0]!.python_code).toContain('def construct(self):');
  });

  it('embeds pictures of an opened project, whose files the server does not have', async () => {
    const requests = stubServer();
    const image = createImageItem({ srcUrl: 'blob:x', fileName: 'a.png', mimeType: 'image/png', width: 4, height: 4 });
    image.assetRelPath = 'assets/textures/a.png';
    await renderFrameOfScene('http://m', { ...scene, items: [image] }, 0);
    const code = String(requests[0]!.python_code);
    expect(code).toContain('base64.b64decode(');
    expect(code).not.toContain('assets/textures/a.png');
    expect(image.assetRelPath).toBe('assets/textures/a.png');
  });
});

describe('shortManimError', () => {
  it('takes the exception, or else the last line with words', () => {
    expect(shortManimError('OSError: could not find a.png in either of:\n[a.png,\na.gif]')).toBe('OSError: could not find a.png in either of:');
    expect(shortManimError('LaTeX failed\n└────┘')).toBe('LaTeX failed');
    expect(shortManimError('Traceback\n  File "x"\nValueError: bad color\n└────┘\n')).toBe('ValueError: bad color');
    expect(shortManimError('')).toBe('Unknown error');
  });
});
