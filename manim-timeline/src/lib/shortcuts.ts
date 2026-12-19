/**
 * Every keyboard shortcut and mouse gesture of the editor, for the shortcuts sheet (`?` or F1,
 * `panels/ShortcutsPanel.tsx`). The handlers live where they act (App, Timeline, SceneTabsBar, …);
 * when one changes, change its line here too.
 */

/** One way to trigger the action: the keys pressed together, e.g. `['Ctrl', 'Shift', 'S']`. */
export type KeyCombo = readonly string[];

export type Shortcut = {
  /** Alternatives; shown with "or" between them. */
  keys: readonly KeyCombo[];
  does: string;
  /** Where or when it works, when that is not obvious. */
  when?: string;
};

export type ShortcutGroup = { title: string; items: readonly Shortcut[] };

export const SHORTCUT_GROUPS: readonly ShortcutGroup[] = [
  {
    title: 'Project',
    items: [
      { keys: [['Ctrl', 'S']], does: 'Save' },
      { keys: [['Ctrl', 'Shift', 'S']], does: 'Save as a new file' },
      { keys: [['Ctrl', 'Z']], does: 'Undo' },
      { keys: [['Ctrl', 'Y'], ['Ctrl', 'Shift', 'Z']], does: 'Redo' },
      { keys: [['Ctrl', 'F']], does: 'Find and replace text in all scenes', when: 'Enter and Shift+Enter step through the results' },
      { keys: [['/']], does: 'Search the Insert actions', when: 'Enter inserts, Shift+Enter inserts here and pushes the rest later' },
      { keys: [['?'], ['F1']], does: 'Show this list' },
    ],
  },
  {
    title: 'Objects on the stage',
    items: [
      { keys: [['Click']], does: 'Select an object' },
      { keys: [['Shift', 'Click'], ['Ctrl', 'Click']], does: 'Add to the selection', when: 'Also on the timeline and in the item list' },
      { keys: [['Shift', 'Drag']], does: 'Select every object inside a box', when: 'From an empty spot on the stage; a plain drag there moves the view' },
      { keys: [['Ctrl', 'C'], ['Ctrl', 'X'], ['Ctrl', 'V']], does: 'Copy, cut and paste objects and their animations', when: 'Also into another scene tab' },
      { keys: [['Arrow keys']], does: 'Move the selected objects a little', when: 'After a click on the stage' },
      { keys: [['Shift', 'Arrow keys']], does: 'Move the selected objects further' },
      { keys: [['Alt', 'Drag']], does: 'Drag without snapping', when: 'On the stage and on the timeline' },
      { keys: [['Shift', 'Click']], does: 'Insert here and push the clips after it later', when: 'On an Insert action' },
      { keys: [['Esc']], does: 'Cancel a camera capture, point picking or the real frame' },
    ],
  },
  {
    title: 'Drawing a shape',
    items: [
      { keys: [['Drag']], does: 'Draw the shape' },
      { keys: [['Shift', 'Drag']], does: 'Keep it even, or lines at 45° steps' },
      { keys: [['Alt', 'Drag']], does: 'Draw from the centre' },
      { keys: [['Enter']], does: 'Insert at the default size, or finish a shape drawn by points' },
      { keys: [['Double-click']], does: 'Finish a shape drawn by points' },
      { keys: [['Backspace']], does: 'Remove the last point' },
      { keys: [['Esc']], does: 'Stop drawing' },
    ],
  },
  {
    title: 'Timeline',
    items: [
      { keys: [['Space']], does: 'Play or pause', when: 'Pointer over the timeline' },
      { keys: [['M']], does: 'Add a marker at the playhead' },
      { keys: [['Shift', 'Click'], ['Right-click']], does: 'Remove a marker', when: 'On the marker' },
      { keys: [['Wheel']], does: 'Zoom in or out around the pointer' },
      { keys: [['Shift', 'Drag']], does: 'Move a clip and everything after it, on every track' },
      { keys: [['Ctrl', 'Shift', 'Drag']], does: 'Move a clip and the clips of its kind after it' },
      { keys: [['Delete'], ['Backspace']], does: 'Delete the selected clips', when: 'Pointer over the timeline' },
    ],
  },
  {
    title: 'Narration',
    items: [
      { keys: [['S']], does: 'Split at the playhead', when: 'Pointer over the timeline' },
      { keys: [['Alt', 'Drag']], does: 'Mark a range on a narration clip' },
      { keys: [['Delete']], does: 'Delete the marked range; the clip closes up' },
      { keys: [['Esc']], does: 'Clear the marked range' },
      { keys: [['Ctrl', 'C'], ['Ctrl', 'X']], does: 'Copy or cut narration', when: 'Pointer over the timeline' },
      { keys: [['Ctrl', 'V']], does: 'Paste narration on top' },
      { keys: [['Ctrl', 'Shift', 'V']], does: 'Paste narration and push the rest later' },
      { keys: [['Double-click']], does: 'Open the clip editor', when: 'On a narration clip' },
      { keys: [['↓'], ['Enter']], does: 'Next line in the prompter', when: '↑ goes back' },
    ],
  },
  {
    title: 'Scene tabs',
    items: [
      { keys: [['Double-click'], ['F2']], does: 'Rename the scene tab', when: 'Enter keeps the name, Esc cancels' },
      { keys: [['Drag']], does: 'Change the order of the scenes', when: 'Esc cancels' },
      { keys: [['Ctrl', 'Shift', '←'], ['Ctrl', 'Shift', '→']], does: 'Move the focused tab' },
    ],
  },
];

/** "Ctrl+Shift+S" for searching and screen readers. */
export function comboText(combo: KeyCombo): string {
  return combo.join('+');
}

function shortcutText(s: Shortcut): string {
  return [s.does, s.when ?? '', ...s.keys.map(comboText)].join(' ').toLowerCase();
}

/**
 * Groups with only the shortcuts that contain every word of `query` (in the action, its note or its
 * keys, any case); empty groups are dropped. A blank query keeps everything.
 */
export function filterShortcuts(groups: readonly ShortcutGroup[], query: string): ShortcutGroup[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [...groups];
  const out: ShortcutGroup[] = [];
  for (const g of groups) {
    const title = g.title.toLowerCase();
    const items = g.items.filter((s) => {
      const text = `${title} ${shortcutText(s)}`;
      return words.every((w) => text.includes(w));
    });
    if (items.length > 0) out.push({ title: g.title, items });
  }
  return out;
}

/**
 * `?` or F1 opens the sheet. `?` is matched as typed or as Shift on the "/" key, so it works on a
 * Hebrew layout too; plain "/" stays with insert search.
 */
export function isShortcutsKey(e: Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>): boolean {
  if (e.ctrlKey || e.metaKey || e.altKey) return false;
  if (e.key === 'F1') return true;
  return e.key === '?' || (e.code === 'Slash' && e.shiftKey);
}
