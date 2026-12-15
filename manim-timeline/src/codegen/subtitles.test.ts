import { describe, expect, it } from 'vitest';
import type { AudioTrackItem, WordBoundary } from '@/types/scene';
import {
  buildProjectSubtitles,
  buildSceneSubtitles,
  formatSubtitles,
  mathToSubtitleText,
  type SubtitleCue,
} from './subtitles';

/** Words of `step` seconds each, spoken back to back from `from`. */
function spoken(words: string[], from = 0, step = 0.4): WordBoundary[] {
  return words.map((word, i) => ({ word, start: from + i * step, end: from + (i + 1) * step }));
}

function clip(boundaries: WordBoundary[], over: Partial<AudioTrackItem> = {}): AudioTrackItem {
  return {
    id: 'a1',
    text: boundaries.map((b) => b.word).join(' '),
    audioUrl: 'x.wav',
    startTime: 0,
    duration: boundaries[boundaries.length - 1]?.end ?? 2,
    boundaries,
    ...over,
  };
}

const plain = (c: SubtitleCue) => c.lines.join(' / ').replace(/[‪-‬]/g, '');

describe('mathToSubtitleText', () => {
  it.each([
    ['$f(x)=x^2$', 'f(x)=x²'],
    ['$y(x)=u(\\ln{(x)})$', 'y(x)=u(ln(x))'],
    ['$\\ln x$', 'ln x'],
    ['$x^2\\ln x+2x\\sin(x)$', 'x² ln x+2x sin(x)'],
    ['$\\frac{x+1}{2}$', '(x+1)/2'],
    ['$\\frac{1}{\\sqrt{x^{2}+1}}$', '1/(√(x²+1))'],
    ['$e^{-x}$', 'e^(-x)'],
    ['$x_1, x_{12}$', 'x₁, x₁₂'],
    ['$x_n \\to \\infty$', 'x_n → ∞'],
    ["$y''+y=0$", "y''+y=0"],
    ['$\\int_0^1 x\\,dx$', '∫₀¹ x dx'],
    ['$\\left(a \\in \\mathbb{R}\\right)$', '(a ∈ R)'],
    ['$\\alpha x \\le 3$', 'αx ≤ 3'],
    ['$a \\Longleftarrow b$', 'a ⇐ b'],
    ['$\\{1,2\\}$', '{1,2}'],
  ])('%s → %s', (tex, text) => expect(mathToSubtitleText(tex)).toBe(text));
});

describe('buildSceneSubtitles', () => {
  it('places words on the scene clock and ends a cue with its sentence', () => {
    const words = spoken(['We', 'start', 'with', 'a', 'line.', 'Then', 'we', 'find', 'its', 'slope.']);
    const { cues } = buildSceneSubtitles([clip(words, { startTime: 10 })]);
    expect(cues.map(plain)).toEqual(['We start with a line.', 'Then we find its slope.']);
    expect(cues[0]!.start).toBeCloseTo(10);
    expect(cues[0]!.end).toBeCloseTo(12);
    expect(cues[1]!.end).toBeCloseTo(14.5);
  });

  it('starts a new cue after a pause, without overlapping it', () => {
    const { cues } = buildSceneSubtitles([
      clip([...spoken(['one', 'two', 'three', 'four']), ...spoken(['five', 'six', 'seven', 'eight'], 5)]),
    ]);
    expect(cues.map(plain)).toEqual(['one two three four', 'five six seven eight']);
    expect(cues[0]!.end).toBeCloseTo(2.1);
    expect(cues[1]!.start).toBeCloseTo(5);
  });

  it('splits a long sentence at a comma and keeps every word once', () => {
    const words = (
      'when the function is continuous on a closed interval and bounded there, ' +
      'it has a maximum and a minimum somewhere inside that same interval'
    ).split(' ');
    const { cues } = buildSceneSubtitles([clip(spoken(words, 0, 0.3))]);
    expect(plain(cues[0]!)).toMatch(/there,$/);
    expect(cues.map((c) => plain(c).replace(' / ', ' ')).join(' ')).toBe(words.join(' '));
    for (const c of cues) {
      expect(c.lines.length).toBeLessThanOrEqual(2);
      expect(c.end - c.start).toBeLessThanOrEqual(7.5);
    }
  });

  it('keeps a very short sentence with its neighbour', () => {
    const { cues } = buildSceneSubtitles([clip(spoken(['Yes.', 'It', 'converges', 'here', 'too.']))]);
    expect(cues.map(plain)).toEqual(['Yes. It converges here too.']);
  });

  it('joins punctuation and Hebrew prefixes to math, and marks directions', () => {
    const { cues } = buildSceneSubtitles([clip(spoken(['נציב', 'ב-', '$x^2$', '.']))]);
    expect(cues[0]!.lines).toEqual(['‫נציב ב-‪x²‬.‬']);
  });

  it('adds no direction marks to left-to-right text', () => {
    const { cues } = buildSceneSubtitles([clip(spoken(['take', '$x^2$']))]);
    expect(cues[0]!.lines).toEqual(['take x²']);
  });

  it('spreads the script over a clip without word times, and skips one with neither', () => {
    const out = buildSceneSubtitles([
      clip([], { text: 'First $x$ here. And now the second sentence.', duration: 8 }),
      clip([], { id: 'a2', text: 'Mic recording', startTime: 9 }),
    ]);
    expect(out.cues.map(plain)).toEqual(['First x here.', 'And now the second sentence.']);
    expect(out.cues[1]!.start).toBeGreaterThan(1.5);
    expect(out).toMatchObject({ estimatedClips: 1, silentClips: 1 });
  });

  it('orders clips by time, whatever order they are stored in', () => {
    const { cues } = buildSceneSubtitles([
      clip(spoken(['second', 'clip', 'here']), { startTime: 1.3 }),
      clip(spoken(['first', 'clip', 'here']), { id: 'a2' }),
    ]);
    expect(cues.map(plain)).toEqual(['first clip here', 'second clip here']);
    expect(cues[0]!.end).toBeCloseTo(1.3);
  });
});

describe('buildProjectSubtitles', () => {
  it('offsets each scene by the length of the ones before it', () => {
    const scene = { audioItems: [clip(spoken(['a', 'b', 'c']))], durationSec: 1.4 };
    const { cues } = buildProjectSubtitles([scene, { audioItems: [], durationSec: 3 }, scene]);
    expect(cues.map((c) => [c.start, c.end].map((t) => +t.toFixed(3)))).toEqual([[0, 1.4], [4.4, 5.8]]);
  });
});

describe('formatSubtitles', () => {
  const cues: SubtitleCue[] = [
    { start: 0, end: 1.9996, lines: ['x < 3', 'and more'] },
    { start: 3661.25, end: 3663, lines: ['end'] },
  ];

  it('writes SRT', () => {
    expect(formatSubtitles(cues, 'srt')).toBe(
      '﻿1\r\n00:00:00,000 --> 00:00:02,000\r\nx < 3\r\nand more\r\n\r\n' +
        '2\r\n01:01:01,250 --> 01:01:03,000\r\nend\r\n',
    );
  });

  it('writes WebVTT with escaped text', () => {
    expect(formatSubtitles(cues, 'vtt')).toBe(
      'WEBVTT\n\n00:00:00.000 --> 00:00:02.000\nx &lt; 3\nand more\n\n01:01:01.250 --> 01:01:03.000\nend\n',
    );
  });
});
