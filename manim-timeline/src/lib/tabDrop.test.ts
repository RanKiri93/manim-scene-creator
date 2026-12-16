import { describe, expect, it } from 'vitest';
import { tabDropIndex } from './tabDrop';

const tabs = [
  { left: 0, right: 100 },
  { left: 100, right: 140 },
  { left: 140, right: 300 },
];

describe('tabDropIndex', () => {
  it('keeps the tab in place until the pointer passes the middle of a neighbor', () => {
    expect(tabDropIndex(tabs, 0, 50)).toBe(0);
    expect(tabDropIndex(tabs, 0, 119)).toBe(0);
    expect(tabDropIndex(tabs, 0, 121)).toBe(1);
    expect(tabDropIndex(tabs, 2, 121)).toBe(2);
    expect(tabDropIndex(tabs, 2, 119)).toBe(1);
  });

  it('reaches both ends, also when the pointer is outside the row', () => {
    expect(tabDropIndex(tabs, 1, -20)).toBe(0);
    expect(tabDropIndex(tabs, 1, 900)).toBe(2);
  });
});
