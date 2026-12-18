import { describe, expect, it } from 'vitest';
import { filterShortcuts, isShortcutsKey, SHORTCUT_GROUPS } from './shortcuts';

const key = (k: string, code: string, mods: Partial<Record<'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey', boolean>> = {}) => ({
  key: k,
  code,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  shiftKey: false,
  ...mods,
});

describe('shortcuts list', () => {
  it('has no empty group and every shortcut has keys and an action', () => {
    for (const g of SHORTCUT_GROUPS) {
      expect(g.items.length).toBeGreaterThan(0);
      for (const s of g.items) {
        expect(s.does.trim()).not.toBe('');
        expect(s.keys.length).toBeGreaterThan(0);
        for (const c of s.keys) expect(c.length).toBeGreaterThan(0);
      }
    }
  });

  it('keeps everything for a blank search', () => {
    expect(filterShortcuts(SHORTCUT_GROUPS, '  ')).toEqual(SHORTCUT_GROUPS);
  });

  it('finds by action words, any case, and drops empty groups', () => {
    const out = filterShortcuts(SHORTCUT_GROUPS, 'SPLIT');
    expect(out.map((g) => g.title)).toEqual(['Narration']);
    expect(out[0]!.items.map((s) => s.does)).toEqual(['Split at the playhead']);
  });

  it('finds by keys, and every word must match', () => {
    const save = filterShortcuts(SHORTCUT_GROUPS, 'ctrl+shift+s');
    expect(save.flatMap((g) => g.items.map((s) => s.does))).toEqual(['Save as a new file']);
    const redo = filterShortcuts(SHORTCUT_GROUPS, 'redo ctrl+y');
    expect(redo.flatMap((g) => g.items.map((s) => s.does))).toEqual(['Redo']);
  });

  it('matches the group title, e.g. all scene tab shortcuts', () => {
    const out = filterShortcuts(SHORTCUT_GROUPS, 'scene tabs');
    expect(out.map((g) => g.title)).toEqual(['Scene tabs']);
    expect(out[0]!.items.length).toBe(SHORTCUT_GROUPS.find((g) => g.title === 'Scene tabs')!.items.length);
  });

  it('reports no match', () => {
    expect(filterShortcuts(SHORTCUT_GROUPS, 'zzzz')).toEqual([]);
  });
});

describe('shortcuts key', () => {
  it('opens on "?", on Shift with the "/" key and on F1', () => {
    expect(isShortcutsKey(key('?', 'Slash', { shiftKey: true }))).toBe(true);
    expect(isShortcutsKey(key('/', 'Slash', { shiftKey: true }))).toBe(true); // layout without "?" there
    expect(isShortcutsKey(key('F1', 'F1'))).toBe(true);
  });

  it('leaves plain "/" and modified keys alone', () => {
    expect(isShortcutsKey(key('/', 'Slash'))).toBe(false);
    expect(isShortcutsKey(key('/', 'Digit7', { shiftKey: true }))).toBe(false); // German "/"
    expect(isShortcutsKey(key('?', 'Slash', { shiftKey: true, ctrlKey: true }))).toBe(false);
    expect(isShortcutsKey(key('F1', 'F1', { altKey: true }))).toBe(false);
  });
});
