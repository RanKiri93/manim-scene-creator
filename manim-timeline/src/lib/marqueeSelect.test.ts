import { describe, expect, it } from 'vitest';
import { idsInsideRect, isMarqueeDrag, isMarqueeSelectable, rectFromDrag } from './marqueeSelect';
import type { SceneItem } from '@/types/scene';

const item = (kind: string, extra: Record<string, unknown> = {}) => ({ id: kind, kind, ...extra }) as unknown as SceneItem;

describe('rectFromDrag', () => {
  it('spans the drag in any direction', () => {
    expect(rectFromDrag({ x: 50, y: 10 }, { x: 20, y: 40 })).toEqual({ left: 20, top: 10, right: 50, bottom: 40 });
    expect(rectFromDrag({ x: 20, y: 40 }, { x: 50, y: 10 })).toEqual({ left: 20, top: 10, right: 50, bottom: 40 });
  });
});

describe('isMarqueeDrag', () => {
  it('treats a tiny move as a click', () => {
    expect(isMarqueeDrag({ x: 0, y: 0 }, { x: 2, y: 3 })).toBe(false);
    expect(isMarqueeDrag({ x: 0, y: 0 }, { x: 0, y: 4 })).toBe(true);
    expect(isMarqueeDrag({ x: 10, y: 0 }, { x: 0, y: 0 })).toBe(true);
  });
});

describe('isMarqueeSelectable', () => {
  it('takes objects on the stage but not locked ones, clips or graph parts', () => {
    for (const kind of ['textLine', 'shape', 'image', 'matrix', 'axes']) {
      expect(isMarqueeSelectable(item(kind))).toBe(true);
      expect(isMarqueeSelectable(item(kind, { locked: true }))).toBe(false);
    }
    for (const kind of ['graphDot', 'graphPlot', 'exit_animation', 'surroundingRect', 'compound']) {
      expect(isMarqueeSelectable(item(kind))).toBe(false);
    }
    expect(isMarqueeSelectable(undefined)).toBe(false);
  });
});

describe('idsInsideRect', () => {
  const box = { left: 100, top: 100, right: 300, bottom: 200 };

  it('takes only objects fully inside the box', () => {
    const out = idsInsideRect(
      [
        { id: 'inside', rect: { left: 120, top: 110, right: 200, bottom: 150 } },
        { id: 'crossing', rect: { left: 250, top: 110, right: 350, bottom: 150 } },
        { id: 'around', rect: { left: 0, top: 0, right: 500, bottom: 500 } },
        { id: 'outside', rect: { left: 400, top: 400, right: 450, bottom: 450 } },
      ],
      box,
    );
    expect(out).toEqual(['inside']);
  });

  it('allows a pixel of slack on the edges', () => {
    const out = idsInsideRect([{ id: 'edge', rect: { left: 99.5, top: 100, right: 300.8, bottom: 200 } }], box);
    expect(out).toEqual(['edge']);
  });

  it('keeps a flat line but skips an empty box', () => {
    const out = idsInsideRect(
      [
        { id: 'flat', rect: { left: 120, top: 150, right: 280, bottom: 150 } },
        { id: 'empty', rect: { left: 150, top: 150, right: 150, bottom: 150 } },
      ],
      box,
    );
    expect(out).toEqual(['flat']);
  });
});
