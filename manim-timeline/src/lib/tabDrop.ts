/**
 * Where a dragged tab lands: the index it will have once it is dropped with the pointer at `x`.
 * `tabs` are the tabs' left and right edges in their current order, the dragged one included.
 */
export function tabDropIndex(tabs: readonly { left: number; right: number }[], dragged: number, x: number): number {
  return tabs.filter((t, i) => i !== dragged && x > (t.left + t.right) / 2).length;
}
