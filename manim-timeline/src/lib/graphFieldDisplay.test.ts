import { describe, expect, it } from 'vitest';
import {
  GRAPH_FIELD_ZERO_VECTOR,
  graphFieldArrowDelta,
  graphFieldArrowLength,
  manimArrowLengthScene,
} from '@/lib/graphFieldDisplay';
import { colorForMagnitude, rk4Step2d } from '@/canvas/layers/graphFieldPreview';

const vector = { fieldMode: 'vector' as const, directionOnly: false };
const equal = { fieldMode: 'vector' as const, directionOnly: true };
const len = (d: { dx: number; dy: number } | null) => (d ? Math.hypot(d.dx, d.dy) : Number.NaN);

describe('direction-only arrows', () => {
  it('uses one length per axes: the unit-vector arrow times the smaller axis scale', () => {
    expect(graphFieldArrowLength(1, 1)).toBeCloseTo(manimArrowLengthScene(1));
    expect(graphFieldArrowLength(2, 0.5)).toBeCloseTo(manimArrowLengthScene(1) * 0.5);
  });

  it('gives collinear vectors of unlike size the same arrow', () => {
    const a = graphFieldArrowDelta(equal, [0.01, 0.02], 1.5, 0.75)!;
    const b = graphFieldArrowDelta(equal, [100, 200], 1.5, 0.75)!;
    expect(a.dx).toBeCloseTo(b.dx);
    expect(a.dy).toBeCloseTo(b.dy);
    expect(len(a)).toBeCloseTo(graphFieldArrowLength(1.5, 0.75));
  });

  it('normalizes the displayed direction on unequal axis scales', () => {
    // (1, 1) in data shows as (2, 0.5) on screen: the arrow points that way.
    const d = graphFieldArrowDelta(equal, [1, 1], 2, 0.5)!;
    expect(d.dy / d.dx).toBeCloseTo(0.25);
    expect(len(d)).toBeCloseTo(graphFieldArrowLength(2, 0.5));
  });

  it('keeps perpendicular directions perpendicular on equal scales', () => {
    const a = graphFieldArrowDelta(equal, [3, 0], 1, 1)!;
    const b = graphFieldArrowDelta(equal, [0, -0.2], 1, 1)!;
    expect(a.dx * b.dx + a.dy * b.dy).toBeCloseTo(0);
    expect(b.dy).toBeLessThan(0);
  });

  it('skips zero, tiny and nonfinite vectors', () => {
    expect(graphFieldArrowDelta(equal, [0, 0], 1, 1)).toBeNull();
    expect(graphFieldArrowDelta(equal, [GRAPH_FIELD_ZERO_VECTOR / 10, 0], 1, 1)).toBeNull();
    expect(graphFieldArrowDelta(equal, [Number.NaN, 1], 1, 1)).toBeNull();
    expect(graphFieldArrowDelta(equal, [Infinity, 1], 1, 1)).toBeNull();
    expect(graphFieldArrowDelta(equal, null, 1, 1)).toBeNull();
  });

  it('leaves the default vector mode and slope mode as before', () => {
    const d = graphFieldArrowDelta(vector, [3, 4], 2, 0.5)!;
    expect(d.dx).toBeCloseTo(manimArrowLengthScene(5) * 0.6 * 2);
    expect(d.dy).toBeCloseTo(manimArrowLengthScene(5) * 0.8 * 0.5);
    expect(graphFieldArrowDelta(vector, [0, 0], 1, 1)).toEqual({ dx: 0, dy: 0 });
    // Slope mode ignores directionOnly: the vector already has its data length.
    expect(graphFieldArrowDelta({ fieldMode: 'slope', directionOnly: true }, [0.3, 0.4], 2, 3)).toEqual({ dx: 0.6, dy: 1.2000000000000002 });
    expect(graphFieldArrowDelta({ fieldMode: 'none', directionOnly: true }, [1, 1], 1, 1)).toBeNull();
  });

  it('does not touch colours or stream-line integration (raw P, Q)', () => {
    // Colour reads the raw magnitude, which the arrow helper never changes.
    expect(colorForMagnitude(5, 'viridis', 0, 10)).toBe(colorForMagnitude(Math.hypot(3, 4), 'viridis', 0, 10));
    const f = (x: number, y: number): [number, number] => [y, -x];
    const [x1, y1] = rk4Step2d(f, 1, 0, 0.1)!;
    expect(Math.hypot(x1, y1)).toBeCloseTo(1, 4);
  });
});
