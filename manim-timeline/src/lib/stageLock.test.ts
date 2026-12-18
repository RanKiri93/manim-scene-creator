import { describe, expect, it } from 'vitest';
import { arrangeSelection } from '@/lib/arrange';
import { isLockable, isLockedOnStage } from '@/lib/stageLock';
import { createShape } from '@/store/factories';
import type { SceneItem } from '@/types/scene';

const rect = (id: string, x: number, locked?: boolean): SceneItem => ({
  ...createShape(0),
  id,
  shapeType: 'rectangle',
  width: 2,
  height: 1,
  x,
  y: 0,
  ...(locked ? { locked } : {}),
});

describe('locking objects on the stage', () => {
  it('only stage objects can be locked, and only an explicit true locks', () => {
    expect(isLockable(rect('a', 0))).toBe(true);
    expect(isLockedOnStage(rect('a', 0))).toBe(false);
    expect(isLockedOnStage(rect('a', 0, true))).toBe(true);
    expect(isLockable(undefined)).toBe(false);
    const exit = { kind: 'exit_animation', locked: true } as unknown as SceneItem;
    expect(isLockable(exit)).toBe(false);
    expect(isLockedOnStage(exit)).toBe(false);
  });

  it('a locked object in the selection blocks Align with a reason', () => {
    const items = new Map<string, SceneItem>([
      ['a', rect('a', 0, true)],
      ['b', rect('b', 3)],
    ]);
    const sel = arrangeSelection(['a', 'b'], items, 0, null);
    expect(sel.blocked).toMatch(/locked/i);
    items.set('a', rect('a', 0));
    expect(arrangeSelection(['a', 'b'], items, 0, null).blocked).toBeNull();
  });
});
