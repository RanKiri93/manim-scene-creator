import { describe, expect, it } from 'vitest';
import { parseHexColor, projectColors } from './projectColors';

describe('parseHexColor', () => {
  it('accepts short and long hex, with or without #, any case', () => {
    expect(parseHexColor('#FFAA00')).toBe('#ffaa00');
    expect(parseHexColor('ffaa00')).toBe('#ffaa00');
    expect(parseHexColor('#fa0')).toBe('#ffaa00');
    expect(parseHexColor('  #Fa0 ')).toBe('#ffaa00');
  });

  it('rejects half-typed and non-hex text', () => {
    for (const t of ['', '#', '#ff', '#ffff', '#fffff', '#fffffff', 'red', '#ggg', 'rgb(1,2,3)']) {
      expect(parseHexColor(t)).toBeNull();
    }
  });
});

describe('projectColors', () => {
  it('collects colours at any depth under colour-named keys, across scenes', () => {
    const scene1 = [
      { id: 'a', kind: 'line', segments: [{ text: 'x', color: '#FFFF00' }, { text: 'y', color: '#ffffff' }] },
      { id: 'b', kind: 'shape', strokeColor: '#58c4dd', fillColor: null },
    ];
    const scene2 = [
      { id: 'c', kind: 'graphDot', dot: { color: '#fc6255', trace: { color: '#fc6255' }, labelColor: '#fff' } },
      { id: 'd', kind: 'matrix', color: '#ffffff', cellColors: [[null, '#83c167'], ['#83c167', null]] },
    ];
    expect(new Set(projectColors([scene1, scene2]))).toEqual(
      new Set(['#ffff00', '#ffffff', '#58c4dd', '#fc6255', '#83c167']),
    );
  });

  it('ignores hex-looking text outside colour keys and non-colour strings under them', () => {
    const items = [{ id: 'abc', source: '#ffffff', colorScheme: 'viridis', label: 'fff', color: '#123456' }];
    expect(projectColors([items])).toEqual(['#123456']);
  });

  it('keeps the most used colours up to the limit', () => {
    const items = [
      { color: '#ff0000' },
      { color: '#ff0000' },
      { color: '#00ff00' },
      { color: '#00ff00' },
      { color: '#0000ff' },
    ];
    expect(projectColors([items], 2)).toEqual(['#ff0000', '#00ff00']);
  });

  it('shows greys first (dark to light), then colours by hue', () => {
    const items = [{ color: '#0000ff' }, { color: '#ffffff' }, { color: '#ff0000' }, { color: '#000000' }, { color: '#00ff00' }];
    expect(projectColors([items])).toEqual(['#000000', '#ffffff', '#ff0000', '#00ff00', '#0000ff']);
  });

  it('is empty for a project without colours', () => {
    expect(projectColors([[], [{ id: 'x', kind: 'line' }]])).toEqual([]);
  });
});
