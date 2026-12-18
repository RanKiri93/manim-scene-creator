import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import ColorPicker from './ColorPicker';
import { ColorSwatchRow } from './ProjectColorSwatches';
import { colorsFor, type Inputs } from '@/hooks/useProjectColors';
import type { ItemId, SceneItem } from '@/types/scene';

const noop = () => {};

function project(active: unknown[], idle: Record<string, unknown[]>, extraIds: string[] = []): Inputs {
  return {
    items: new Map<ItemId, SceneItem>(active.map((it, i) => [`a${i}`, it as SceneItem])),
    sceneIds: ['s1', ...Object.keys(idle), ...extraIds],
    activeSceneId: 's1',
    idleScenes: Object.fromEntries(Object.entries(idle).map(([id, items]) => [id, { items }])) as unknown as Inputs['idleScenes'],
  };
}

describe('colours of the open project', () => {
  it('come from the open scene and from the other scene tabs', () => {
    const p = project([{ kind: 'line', segments: [{ color: '#fc6255' }] }], {
      s2: [{ kind: 'shape', strokeColor: '#58C4DD' }],
    });
    expect(new Set(colorsFor(p))).toEqual(new Set(['#fc6255', '#58c4dd']));
  });

  it('skip a stale copy of the open scene and scenes without data', () => {
    const p = project([{ color: '#83c167' }], {}, ['s3']);
    p.idleScenes = { s1: { items: [{ color: '#000000' }] } } as unknown as Inputs['idleScenes'];
    expect(colorsFor(p)).toEqual(['#83c167']);
  });

  it('are shared while the scenes are unchanged', () => {
    const p = project([{ color: '#83c167' }], {});
    expect(colorsFor({ ...p })).toBe(colorsFor({ ...p }));
  });
});

describe('ColorSwatchRow', () => {
  it('offers each colour and marks the current one', () => {
    const out = renderToStaticMarkup(<ColorSwatchRow colors={['#fc6255', '#83c167']} value="#FC6255" onPick={noop} />);
    expect(out).toContain('aria-label="Colours in this project"');
    expect(out).toMatch(/aria-label="Use #fc6255" aria-pressed="true"/);
    expect(out).toMatch(/aria-label="Use #83c167" aria-pressed="false"/);
  });

  it('renders nothing without colours', () => {
    expect(renderToStaticMarkup(<ColorSwatchRow colors={[]} value="#ffffff" onPick={noop} />)).toBe('');
  });
});

describe('ColorPicker', () => {
  it('gives the native swatch a valid colour even for a short hex value', () => {
    const out = renderToStaticMarkup(<ColorPicker value="#fa0" onChange={noop} />);
    expect(out).toMatch(/type="color"[^>]*value="#ffaa00"/);
    expect(out).toContain('value="#fa0"');
  });
});
