import { FRAME_W } from '@/lib/constants';
import { isPinnedToScreen } from '@/lib/screenPins';
import type { ItemId, SceneItem } from '@/types/scene';

/**
 * `_ScreenPins`: an empty mobject whose updater carries every pinned mobject along with the camera.
 * Each frame it maps each pin from the camera pose it last saw to the current one
 * (`p ↦ c + (p − c_prev)·w/w_prev`), the same rule as `screenPinMapping` in the preview.
 * Pins not yet on screen move too, so a pinned object that appears after a camera move starts
 * where it belongs. Limitation: an animation that rebuilds a pin's points (Write, Transform)
 * while the camera moves wins over the pin for its duration.
 */
export function screenPinsHelperSource(indentLevel = 0): string {
  const p = ' '.repeat(indentLevel);
  return [
    'class _ScreenPins(Mobject):',
    '    """Keeps pinned mobjects in place on screen while the camera moves."""',
    '',
    '    def __init__(self, frame, pins):',
    '        super().__init__()',
    '        self._cam = frame',
    '        # [mobject, camera centre it was last placed for, camera width it was last placed for]',
    '        self._pins = [[m, np.array([x, y, 0.0]), w] for m, x, y, w in pins]',
    '        self.add_updater(lambda m: m.sync())',
    '',
    '    def add_here(self, mob):',
    '        """Pin a mobject built where the camera is now (e.g. a box around pinned objects)."""',
    '        self._pins.append([mob, self._cam.get_center().copy(), self._cam.width])',
    '',
    '    def sync(self):',
    '        c, w = self._cam.get_center(), self._cam.width',
    '        for pin in self._pins:',
    '            mob, pc, pw = pin',
    '            if np.allclose(pc, c) and abs(pw - w) < 1e-9:',
    '                continue',
    '            mob.scale(w / pw, about_point=pc)',
    '            mob.shift(c - pc)',
    '            pin[1], pin[2] = c.copy(), w',
    '        return self',
  ].map((l) => (l ? p + l : l)).join('\n') + '\n';
}

/** Pinned items in export order, those built late (placed where the camera is) apart. */
export function pinnedItemsForExport(
  items: readonly SceneItem[],
  itemsMap: ReadonlyMap<ItemId, SceneItem>,
): SceneItem[] {
  return items.filter((it) => isPinnedToScreen(it, itemsMap));
}

/**
 * Creates the pins after positioning and the camera's first pose, and syncs them once so pins whose
 * frame is not the starting view are carried there at once.
 */
export function formatScreenPinsSetup(
  pins: readonly { varName: string; home: { x: number; y: number } }[],
  pad: string,
): string {
  if (pins.length === 0) return '';
  const rows = pins
    .map((p) => `(${p.varName}, ${num(p.home.x)}, ${num(p.home.y)}, ${num(FRAME_W)})`)
    .join(', ');
  return (
    `${pad}_screen_pins = _ScreenPins(self.camera.frame, [${rows}])\n` +
    `${pad}self.add(_screen_pins)\n` +
    `${pad}_screen_pins.sync()\n`
  );
}

function num(v: number): string {
  return (Math.round(v * 1e6) / 1e6).toFixed(6);
}
