import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { zipSync, strToU8 } from 'fflate';
import SparkMD5 from 'spark-md5';
import type { AudioTrackItem, MultiSceneProjectFile, ProjectFile, ProjectFragmentFile } from '@/types/scene';
import { isMultiSceneProjectFile, MULTISCENE_PROJECT_KIND, PROJECT_FRAGMENT_KIND } from '@/types/scene';
import { DuplicateItemIdError } from '@/lib/sceneItemIds';
import { createGraphDotItem, createTargetAnimation, defaultFrames } from '@/store/factories';
import { FRAME_W } from '@/lib/constants';
import {
  parseMtprojFromUint8Array,
  packMtprojToBlob,
} from '@/lib/mtprojBundle';
import {
  MtprojUnpackError,
  MTPROJ_BUNDLE_FORMAT_VERSION,
} from '@/lib/mtprojErrors';

/** Audio items for asserting legacy-first-scene semantics when tests pack `ProjectFile` only. */
function audioFromParsedProject(
  out: ProjectFile | MultiSceneProjectFile | ProjectFragmentFile,
): AudioTrackItem[] {
  if (isMultiSceneProjectFile(out)) {
    return out.scenes[0]?.audioItems ?? [];
  }
  return out.audioItems ?? [];
}

function md5Lower(data: Uint8Array): string {
  const c = new Uint8Array(data.byteLength);
  c.set(data);
  return SparkMD5.ArrayBuffer.hash(c.buffer, false) as string;
}

function minimalProject(overrides: Partial<ProjectFile> = {}): ProjectFile {
  const frameConfig = defaultFrames();
  return {
    version: 10,
    savedAt: '2020-01-01T00:00:00.000Z',
    defaults: {
      font: '',
      fontSize: 48,
      mathColor: '#ffffff',
      exportNamePrefix: '',
      sceneName: 'Scene1',
    },
    frames: frameConfig.frames,
    startFrameId: frameConfig.startFrameId,
    items: [],
    measureConfig: {
      url: 'http://127.0.0.1:8765',
      enabled: true,
      includePreview: false,
    },
    ...overrides,
  };
}

describe('parseMtprojFromUint8Array', () => {
  it('throws MtprojUnpackError when asset bytes do not match manifest MD5', () => {
    const good = new Uint8Array([1, 2, 3]);
    const bad = new Uint8Array([9, 9, 9]);
    const manifest = {
      bundleFormatVersion: MTPROJ_BUNDLE_FORMAT_VERSION,
      assets: { 'assets/audio/x.webm': md5Lower(good) },
    };
    const state = minimalProject({
      audioItems: [
        {
          id: 'a1',
          text: 'x',
          audioUrl: 'assets/audio/x.webm',
          startTime: 0,
          duration: 1,
        },
      ],
    });
    const zipped = zipSync({
      'manifest.json': strToU8(JSON.stringify(manifest)),
      'state.json': strToU8(JSON.stringify(state)),
      'assets/audio/x.webm': bad,
    });
    expect(() => parseMtprojFromUint8Array(zipped)).toThrow(MtprojUnpackError);
  });

  it('loads state and rewrites virtual audio paths to blob URLs', () => {
    const bytes = new Uint8Array([11, 22, 33]);
    const manifest = {
      bundleFormatVersion: MTPROJ_BUNDLE_FORMAT_VERSION,
      assets: { 'assets/audio/clip.webm': md5Lower(bytes) },
    };
    const state = minimalProject({
      audioItems: [
        {
          id: 't1',
          text: 'hello',
          audioUrl: 'assets/audio/clip.webm',
          startTime: 0,
          duration: 1.5,
        },
      ],
    });
    const zipped = zipSync({
      'manifest.json': strToU8(JSON.stringify(manifest)),
      'state.json': strToU8(JSON.stringify(state)),
      'assets/audio/clip.webm': bytes,
    });
    const origCreate = URL.createObjectURL.bind(URL);
    const origRevoke = URL.revokeObjectURL.bind(URL);
    URL.createObjectURL = () => 'blob:unit-test';
    URL.revokeObjectURL = () => {};
    try {
      const out = parseMtprojFromUint8Array(zipped);
      const aud = audioFromParsedProject(out);
      expect(aud).toHaveLength(1);
      expect(aud[0].audioUrl).toBe('blob:unit-test');
      expect(aud[0].assetRelPath).toBe('assets/audio/clip.webm');
    } finally {
      URL.createObjectURL = origCreate;
      URL.revokeObjectURL = origRevoke;
    }
  });
});

describe('parseMtprojFromUint8Array duplicate item IDs', () => {
  const imageBytes = new Uint8Array([1, 2, 3, 4]);
  const imagePath = 'assets/textures/pic.png';

  function bundle(state: unknown, assetBytes = imageBytes): Uint8Array {
    return zipSync({
      'manifest.json': strToU8(
        JSON.stringify({ bundleFormatVersion: MTPROJ_BUNDLE_FORMAT_VERSION, assets: { [imagePath]: md5Lower(imageBytes) } }),
      ),
      'state.json': strToU8(JSON.stringify(state)),
      [imagePath]: assetBytes,
    });
  }

  function image(id: string) {
    return {
      kind: 'image', id, label: '', layer: 0, startTime: 0, duration: 1, x: 0, y: 0, scale: 1,
      posSteps: [{ kind: 'absolute' }], audioTrackId: null, srcUrl: imagePath, fileName: 'pic.png',
      mimeType: 'image/png', width: 1, height: 1, opacity: 1, rotationDeg: 0,
    };
  }

  function twoTabs(secondItems: unknown[]) {
    const f = defaultFrames();
    const scene = (id: string, name: string, items: unknown[]) => ({
      id, name, defaults: minimalProject().defaults, frames: f.frames, startFrameId: f.startFrameId, items,
    });
    return {
      kind: MULTISCENE_PROJECT_KIND,
      version: 47,
      savedAt: '2026-01-01T00:00:00.000Z',
      measureConfig: minimalProject().measureConfig,
      activeSceneId: 'tab-1',
      scenes: [scene('tab-1', 'Open tab', [image('img')]), scene('tab-2', 'Hidden tab', secondItems)],
    };
  }

  it('rejects a duplicate in an inactive tab before creating any blob URL, naming the tab', () => {
    const create = vi.spyOn(URL, 'createObjectURL');
    try {
      let caught: unknown;
      try {
        parseMtprojFromUint8Array(bundle(twoTabs([image('x'), image('x')])));
      } catch (e) {
        caught = e;
      }
      expect(caught).toBeInstanceOf(DuplicateItemIdError);
      const e = caught as DuplicateItemIdError;
      expect([e.itemId, e.sceneName, e.sceneId, e.firstIndex, e.secondIndex]).toEqual(['x', 'Hidden tab', 'tab-2', 0, 1]);
      expect(create).not.toHaveBeenCalled();
    } finally {
      create.mockRestore();
    }
  });

  it('rejects duplicates in a bundled fragment and in a single-scene bundle', () => {
    const fragment = { kind: PROJECT_FRAGMENT_KIND, version: 47, savedAt: 'x', items: [image('f'), image('f')] };
    expect(() => parseMtprojFromUint8Array(bundle(fragment))).toThrow(DuplicateItemIdError);
    expect(() => parseMtprojFromUint8Array(bundle(minimalProject({ items: [image('s'), image('s')] as never })))).toThrow(
      DuplicateItemIdError,
    );
  });

  it('reports a corrupt asset first', () => {
    const bad = bundle(twoTabs([image('x'), image('x')]), new Uint8Array([9, 9, 9, 9]));
    expect(() => parseMtprojFromUint8Array(bad)).toThrow(MtprojUnpackError);
  });

  it('accepts the same ID in two tabs', () => {
    const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:ok');
    try {
      const out = parseMtprojFromUint8Array(bundle(twoTabs([image('img')])));
      expect(isMultiSceneProjectFile(out)).toBe(true);
    } finally {
      create.mockRestore();
    }
  });
});

describe('packMtprojToBlob + parseMtprojFromUint8Array', () => {
  const origFetch = globalThis.fetch;

  beforeEach(() => {
    globalThis.fetch = vi.fn(async () => new Response(new Uint8Array([7, 8, 9, 10]))) as typeof fetch;
  });

  afterEach(() => {
    globalThis.fetch = origFetch;
  });

  it('round-trips graph-follow references and graph-dot annotation options', async () => {
    const dot = createGraphDotItem('axes'); dot.id = 'dot'; dot.dot.showCoordinates = true; dot.dot.showProjectionGuides = true; dot.dot.labelFontSize = 24; dot.dot.attachment = { kind: 'function', graphPlotId: 'plot', x: 1 };
    const follow = createTargetAnimation('graphFollow', ['dot'], 2); follow.id = 'follow';
    follow.targets = [{ targetId: 'dot', graphPlotId: 'plot', targetX: 4, easing: 'linear' }];
    const blob = await packMtprojToBlob(minimalProject({ items: [dot, follow] }));
    const out = parseMtprojFromUint8Array(new Uint8Array(await blob.arrayBuffer()));
    const items = 'items' in out ? out.items : out.scenes[0]!.items;
    expect(items.find((it) => it.kind === 'target_animation')).toMatchObject({ targets: [{ targetId: 'dot', graphPlotId: 'plot', targetX: 4, easing: 'linear' }] });
    expect(items.find((it) => it.kind === 'graphDot')).toMatchObject({ dot: { showCoordinates: true, showProjectionGuides: true, labelFontSize: 24, attachment: { kind: 'function', graphPlotId: 'plot', x: 1 } } });
  });

  it('round-trips audio with virtual paths and checksums', async () => {
    const origCreate = URL.createObjectURL.bind(URL);
    const origRevoke = URL.revokeObjectURL.bind(URL);
    URL.createObjectURL = () => 'blob:roundtrip';
    URL.revokeObjectURL = () => {};
    try {
      const project = minimalProject({
        audioItems: [
          {
            id: 'trk',
            text: 'narration',
            audioUrl: 'https://example.com/assets/narration.webm',
            startTime: 0,
            duration: 3,
          },
        ],
      });
      const blob = await packMtprojToBlob(project);
      const out = parseMtprojFromUint8Array(new Uint8Array(await blob.arrayBuffer()));
      const aud = audioFromParsedProject(out);
      expect(aud[0].assetRelPath).toBe('assets/audio/narration.webm');
      expect(aud[0].audioUrl).toBe('blob:roundtrip');
    } finally {
      URL.createObjectURL = origCreate;
      URL.revokeObjectURL = origRevoke;
    }
  });

  it('bundles every take of a clip and rehydrates them', async () => {
    const origCreate = URL.createObjectURL.bind(URL);
    const origRevoke = URL.revokeObjectURL.bind(URL);
    URL.createObjectURL = () => 'blob:roundtrip';
    URL.revokeObjectURL = () => {};
    try {
      const project = minimalProject({
        audioItems: [
          {
            id: 'trk',
            text: 'narration',
            audioUrl: 'https://example.com/assets/narration.webm',
            startTime: 0,
            duration: 3,
            takes: [{ id: 'take2', text: 'narration', audioUrl: 'https://example.com/assets/take2.wav', duration: 2.5 }],
          },
        ],
      });
      const blob = await packMtprojToBlob(project);
      const out = parseMtprojFromUint8Array(new Uint8Array(await blob.arrayBuffer()));
      const take = audioFromParsedProject(out)[0]!.takes![0]!;
      expect(take.assetRelPath).toBe('assets/audio/take2.wav');
      expect(take.audioUrl).toBe('blob:roundtrip');
      expect(take.duration).toBe(2.5);
    } finally {
      URL.createObjectURL = origCreate;
      URL.revokeObjectURL = origRevoke;
    }
  });

  it('round-trips optional audioProcessing metadata on tracks', async () => {
    const origCreate = URL.createObjectURL.bind(URL);
    const origRevoke = URL.revokeObjectURL.bind(URL);
    URL.createObjectURL = () => 'blob:roundtrip-meta';
    URL.revokeObjectURL = () => {};
    try {
      const project = minimalProject({
        audioItems: [
          {
            id: 'trk',
            text: 'x',
            audioUrl: 'http://127.0.0.1:8765/assets/audio/a.webm',
            startTime: 0,
            duration: 2,
            audioProcessing: {
              normalized: {
                targetLufs: -16,
                processedAt: '2026-05-14T12:00:00.000Z',
                sourceAssetRelPath: 'assets/audio/old.webm',
              },
            },
          },
        ],
      });
      const blob = await packMtprojToBlob(project);
      const out = parseMtprojFromUint8Array(new Uint8Array(await blob.arrayBuffer()));
      const aud = audioFromParsedProject(out);
      expect(aud[0].audioProcessing?.normalized?.targetLufs).toBe(-16);
      expect(aud[0].audioProcessing?.normalized?.sourceAssetRelPath).toBe(
        'assets/audio/old.webm',
      );
    } finally {
      URL.createObjectURL = origCreate;
      URL.revokeObjectURL = origRevoke;
    }
  });
});

describe('packMtprojToBlob multi-scene', () => {
  const origFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = origFetch;
  });

  it('collects audio from every scene and rehydrates independently', async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const u =
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.href
            : input.url;
      if (u.includes('scene-a'))
        return new Response(new Uint8Array([99, 1]));
      if (u.includes('scene-b'))
        return new Response(new Uint8Array([98, 2, 2]));
      throw new Error(`unexpected fetch: ${u}`);
    }) as typeof fetch;

    let seq = 0;
    const origCreate = URL.createObjectURL.bind(URL);
    const origRevoke = URL.revokeObjectURL.bind(URL);
    URL.createObjectURL = () => {
      seq += 1;
      return `blob:ms-${seq}`;
    };
    URL.revokeObjectURL = () => {};

    try {
      const f1 = defaultFrames();
      const f2 = defaultFrames();
      const multi: MultiSceneProjectFile = {
        kind: MULTISCENE_PROJECT_KIND,
        version: minimalProject().version,
        savedAt: '2026-01-01T00:00:00.000Z',
        measureConfig: {
          url: 'http://127.0.0.1:8765',
          enabled: true,
          includePreview: false,
        },
        activeSceneId: 's1',
        scenes: [
          {
            id: 's1',
            name: 'One',
            defaults: minimalProject().defaults,
            frames: f1.frames,
            startFrameId: f1.startFrameId,
            items: [{
              kind: 'camera_move',
              id: 'cam-a',
              label: '',
              layer: 0,
              startTime: 2,
              duration: 1,
              targetFrameId: f1.startFrameId,
              targetWidth: 4.5,
            }],
            audioItems: [
              {
                id: 'track-a',
                text: '',
                audioUrl: 'https://cdn.example/scene-a.webm',
                startTime: 0,
                duration: 1,
              },
            ],
          },
          {
            id: 's2',
            name: 'Two',
            defaults: minimalProject().defaults,
            frames: f2.frames,
            startFrameId: f2.startFrameId,
            items: [{
              kind: 'camera_move',
              id: 'cam-b',
              label: '',
              layer: 0,
              startTime: 3,
              duration: 1,
              targetFrameId: f2.startFrameId,
              targetWidth: FRAME_W,
            }],
            audioItems: [
              {
                id: 'track-b',
                text: '',
                audioUrl: 'https://cdn.example/scene-b.webm',
                startTime: 0,
                duration: 1,
              },
            ],
          },
        ],
      };

      const blob = await packMtprojToBlob(multi);
      const out = parseMtprojFromUint8Array(new Uint8Array(await blob.arrayBuffer()));
      expect(isMultiSceneProjectFile(out)).toBe(true);
      if (!isMultiSceneProjectFile(out)) throw new Error('expected multi');
      const a0 = out.scenes[0]!.audioItems![0]!;
      const a1 = out.scenes[1]!.audioItems![0]!;
      expect(a0.audioUrl.startsWith('blob:')).toBe(true);
      expect(a1.audioUrl.startsWith('blob:')).toBe(true);
      expect(a0.assetRelPath).toMatch(/^assets\/audio\//);
      expect(a1.assetRelPath).toMatch(/^assets\/audio\//);
      expect(a0.assetRelPath).not.toBe(a1.assetRelPath);
      expect(out.scenes[0]!.items[0]).toMatchObject({ id: 'cam-a', startTime: 2, targetWidth: 4.5 });
      expect(out.scenes[1]!.items[0]).toMatchObject({ id: 'cam-b', startTime: 3, targetWidth: FRAME_W });
    } finally {
      URL.createObjectURL = origCreate;
      URL.revokeObjectURL = origRevoke;
    }
  });
});

describe('image texture assets', () => {
  const origFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = origFetch;
  });

  function imageItem(id: string, srcUrl: string, fileName = 'pic.png') {
    return {
      kind: 'image' as const,
      id,
      label: '',
      layer: 0,
      startTime: 0,
      duration: 2,
      x: 0,
      y: 0,
      scale: 1,
      posSteps: [{ kind: 'absolute' as const }],
      audioTrackId: null,
      srcUrl,
      fileName,
      mimeType: 'image/png',
      width: 3,
      height: 2,
      opacity: 1,
      rotationDeg: 0,
    };
  }

  it('packs a single-scene image to assets/textures and rehydrates to a blob URL', async () => {
    globalThis.fetch = vi.fn(
      async () => new Response(new Uint8Array([1, 2, 3, 4])),
    ) as typeof fetch;
    const origCreate = URL.createObjectURL.bind(URL);
    const origRevoke = URL.revokeObjectURL.bind(URL);
    URL.createObjectURL = () => 'blob:img-roundtrip';
    URL.revokeObjectURL = () => {};
    try {
      const project = minimalProject({
        items: [imageItem('img1', 'https://example.com/pic.png')],
      });
      const blob = await packMtprojToBlob(project);
      const out = parseMtprojFromUint8Array(new Uint8Array(await blob.arrayBuffer()));
      if (isMultiSceneProjectFile(out)) throw new Error('expected single scene');
      const img = out.items[0];
      if (img?.kind !== 'image') throw new Error('expected image item');
      expect(img.assetRelPath).toBe('assets/textures/pic.png');
      expect(img.srcUrl).toBe('blob:img-roundtrip');
      expect(img.fileName).toBe('pic.png');
    } finally {
      URL.createObjectURL = origCreate;
      URL.revokeObjectURL = origRevoke;
    }
  });

  it('collects images from every multi-scene payload with unique paths', async () => {
    globalThis.fetch = vi.fn(
      async () => new Response(new Uint8Array([5, 6, 7])),
    ) as typeof fetch;
    const origCreate = URL.createObjectURL.bind(URL);
    const origRevoke = URL.revokeObjectURL.bind(URL);
    let seq = 0;
    URL.createObjectURL = () => {
      seq += 1;
      return `blob:ms-img-${seq}`;
    };
    URL.revokeObjectURL = () => {};
    try {
      const f1 = defaultFrames();
      const f2 = defaultFrames();
      const multi: MultiSceneProjectFile = {
        kind: MULTISCENE_PROJECT_KIND,
        version: minimalProject().version,
        savedAt: '2026-01-01T00:00:00.000Z',
        measureConfig: {
          url: 'http://127.0.0.1:8765',
          enabled: true,
          includePreview: false,
        },
        activeSceneId: 's1',
        scenes: [
          {
            id: 's1',
            name: 'One',
            defaults: minimalProject().defaults,
            frames: f1.frames,
            startFrameId: f1.startFrameId,
            items: [imageItem('img1', 'https://cdn.example/same.png')],
          },
          {
            id: 's2',
            name: 'Two',
            defaults: minimalProject().defaults,
            frames: f2.frames,
            startFrameId: f2.startFrameId,
            items: [imageItem('img2', 'https://cdn.example/same.png')],
          },
        ],
      };
      const blob = await packMtprojToBlob(multi);
      const out = parseMtprojFromUint8Array(new Uint8Array(await blob.arrayBuffer()));
      if (!isMultiSceneProjectFile(out)) throw new Error('expected multi');
      const i0 = out.scenes[0]!.items[0];
      const i1 = out.scenes[1]!.items[0];
      if (i0?.kind !== 'image' || i1?.kind !== 'image') {
        throw new Error('expected image items');
      }
      expect(i0.srcUrl.startsWith('blob:')).toBe(true);
      expect(i1.srcUrl.startsWith('blob:')).toBe(true);
      expect(i0.assetRelPath).toMatch(/^assets\/textures\//);
      expect(i1.assetRelPath).toMatch(/^assets\/textures\//);
      expect(i0.assetRelPath).not.toBe(i1.assetRelPath);
    } finally {
      URL.createObjectURL = origCreate;
      URL.revokeObjectURL = origRevoke;
    }
  });

  it('fails load when a texture asset does not match its manifest MD5', () => {
    const good = new Uint8Array([1, 2, 3]);
    const bad = new Uint8Array([9, 9, 9]);
    const manifest = {
      bundleFormatVersion: MTPROJ_BUNDLE_FORMAT_VERSION,
      assets: { 'assets/textures/pic.png': md5Lower(good) },
    };
    const state = minimalProject({ items: [imageItem('img1', 'assets/textures/pic.png')] });
    const zipped = zipSync({
      'manifest.json': strToU8(JSON.stringify(manifest)),
      'state.json': strToU8(JSON.stringify(state)),
      'assets/textures/pic.png': bad,
    });
    expect(() => parseMtprojFromUint8Array(zipped)).toThrow(MtprojUnpackError);
  });
});
