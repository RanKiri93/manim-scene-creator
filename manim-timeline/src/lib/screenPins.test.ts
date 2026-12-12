import { describe, expect, it } from 'vitest';
import { FRAME_H, FRAME_W } from '@/lib/constants';
import { manimToCanvas } from '@/lib/canvasManimCoords';
import { createSurroundingRect, createTextLine, defaultSceneDefaults } from '@/store/factories';
import type { SceneItem } from '@/types/scene';
import { isPinnedToScreen, screenPinCanvasGroup, screenPinMapping } from './screenPins';

describe('screen pins', () => {
  it('maps a pinned point to the same screen spot as on its home frame', () => {
    const home = { x: 0, y: 0 };
    const p = { x: -4, y: 2 };
    // Camera one frame to the left, same zoom: the point moves with it.
    const m = screenPinMapping(home, { x: -FRAME_W, y: 0, width: FRAME_W });
    expect(m.scale).toBe(1);
    expect(p.x * m.scale + m.dx).toBeCloseTo(-4 - FRAME_W, 9);
    expect(p.y * m.scale + m.dy).toBeCloseTo(2, 9);
    // Zoomed out twice: twice as far from the camera centre, twice as big.
    const z = screenPinMapping(home, { x: 1, y: -1, width: 2 * FRAME_W });
    expect(p.x * z.scale + z.dx).toBeCloseTo(1 - 8, 9);
    expect(p.y * z.scale + z.dy).toBeCloseTo(-1 + 4, 9);
  });

  it('pins a surrounding rectangle when all its targets are pinned', () => {
    const d = defaultSceneDefaults();
    const a = createTextLine(d, 0); a.pinnedToScreen = true;
    const b = createTextLine(d, 0);
    const r = createSurroundingRect([a.id], 1);
    const map = new Map<string, SceneItem>([[a.id, a], [b.id, b], [r.id, r]]);
    expect(isPinnedToScreen(a, map)).toBe(true);
    expect(isPinnedToScreen(r, map)).toBe(true);
    r.targetIds = [a.id, b.id];
    expect(isPinnedToScreen(r, map)).toBe(false);
    expect(isPinnedToScreen(b, map)).toBe(false);
  });

  it('applies the same mapping to canvas pixels', () => {
    const [W, H] = [1280, 720];
    const m = screenPinMapping({ x: 0, y: 0 }, { x: -3, y: 2, width: 1.5 * FRAME_W });
    const g = screenPinCanvasGroup(m, W, H);
    const p = { x: 4, y: -1.5 };
    const q = manimToCanvas(p.x, p.y, W, H);
    const want = manimToCanvas(p.x * m.scale + m.dx, p.y * m.scale + m.dy, W, H);
    expect(g.scale * q.x + g.x).toBeCloseTo(want.x, 6);
    expect(g.scale * q.y + g.y).toBeCloseTo(want.y, 6);
    expect(FRAME_H).toBeGreaterThan(0);
  });
});
