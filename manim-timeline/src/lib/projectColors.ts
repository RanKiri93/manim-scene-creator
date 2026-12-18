/**
 * Colours already used in a project, for the swatch row under every colour picker.
 * Pure: walks plain item data, so it follows new colour fields without a list to maintain.
 */

/** `#abc`, `abc`, `#aabbcc` or `aabbcc` (any case, spaces around) → `#aabbcc`; anything else → null. */
export function parseHexColor(text: string): string | null {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(text.trim());
  if (!m) return null;
  const h = m[1].toLowerCase();
  return h.length === 3 ? `#${h[0]}${h[0]}${h[1]}${h[1]}${h[2]}${h[2]}` : `#${h}`;
}

const COLOR_KEY = /colou?r/i;

/** Count every hex colour stored under a key whose name mentions colour, at any depth. */
function countColors(value: unknown, underColorKey: boolean, counts: Map<string, number>, seen: Set<object>): void {
  if (typeof value === 'string') {
    if (!underColorKey) return;
    const hex = parseHexColor(value);
    if (hex) counts.set(hex, (counts.get(hex) ?? 0) + 1);
    return;
  }
  if (value === null || typeof value !== 'object' || seen.has(value)) return;
  seen.add(value);
  if (Array.isArray(value)) {
    for (const v of value) countColors(v, underColorKey, counts, seen);
    return;
  }
  for (const [key, v] of Object.entries(value)) countColors(v, COLOR_KEY.test(key), counts, seen);
}

function hueSortKey(hex: string): [number, number] {
  const r = parseInt(hex.slice(1, 3), 16) / 255;
  const g = parseInt(hex.slice(3, 5), 16) / 255;
  const b = parseInt(hex.slice(5, 7), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const light = (max + min) / 2;
  const chroma = max - min;
  // Greys (and near-greys) first, dark to light; then colours around the hue wheel.
  if (chroma < 0.08) return [-1, light];
  let hue: number;
  if (max === r) hue = ((g - b) / chroma + 6) % 6;
  else if (max === g) hue = (b - r) / chroma + 2;
  else hue = (r - g) / chroma + 4;
  return [hue, light];
}

/**
 * The `limit` most used colours over all item lists (one list per scene), shown greys first and
 * then by hue, so a swatch keeps its place while counts change.
 */
export function projectColors(itemLists: readonly (readonly unknown[])[], limit = 10): string[] {
  const counts = new Map<string, number>();
  const seen = new Set<object>();
  for (const list of itemLists) countColors(list, false, counts, seen);
  const order = [...counts.keys()];
  const top = [...order]
    .sort((a, b) => counts.get(b)! - counts.get(a)! || order.indexOf(a) - order.indexOf(b))
    .slice(0, Math.max(0, limit));
  return top.sort((a, b) => {
    const [ha, la] = hueSortKey(a);
    const [hb, lb] = hueSortKey(b);
    return ha - hb || la - lb || (a < b ? -1 : a > b ? 1 : 0);
  });
}
