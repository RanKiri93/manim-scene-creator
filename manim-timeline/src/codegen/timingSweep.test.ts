import { describe, expect, it } from 'vitest';
import { buildTimingSweepCase, timingSweepScenes } from './timingSweep';

// The Manim side of the sweep runs in scripts/timing-sweep/run_sweep.py; this keeps the
// fixtures exportable and fully mapped so that run stays meaningful.
describe('timing sweep fixtures', () => {
  for (const scene of timingSweepScenes()) {
    it(`${scene.name} exports and maps every animated clip to Python variables`, () => {
      const c = buildTimingSweepCase(scene);
      expect(c.code).not.toContain('EXPORT ERROR');
      expect(c.code).toContain(`class ${scene.name}(`);
      expect(c.expectations.length).toBeGreaterThan(3);
      for (const e of c.expectations) {
        if (e.role !== 'camera') expect(e.vars.length, e.id).toBeGreaterThan(0);
        for (const v of e.vars) expect(c.code, `${e.id} -> ${v}`).toContain(v);
        if (e.role !== 'sound') expect(e.end, e.id).toBeGreaterThan(e.start);
      }
    });
  }

  it('SweepProof really exports the new graph options, not inert flags', () => {
    const scene = timingSweepScenes().find((s) => s.name === 'SweepProof')!;
    const c = buildTimingSweepCase(scene);
    expect(c.code).toContain('    x_axis_config={"include_tip": True, "include_ticks": False},\n');
    expect(c.code).toContain('axes_1.y_axis.set_stroke(opacity=0)');
    expect(c.code).toContain('axes_1_dot_pdot_update = lambda point, param=None: ');
    expect(c.code).toMatch(/lambda _mob, alpha: \(lambda _t: axes_1_dot_pdot_update\([^\n]*, _t\)\)\(/);
    expect(c.code).toContain('_kept.append(Arrow(');
    // Sequential series: zero-time switches; clustered series: switches inside its branch.
    expect(c.code).toMatch(/^\s+axes_1_fs_pseries_idx_set\(1\)\n\s+self\.add\(axes_1_fs_pseries_idx\)\n\s+self\.play\(Create\(axes_1_fs_pseries_n1\)/m);
    expect(c.code).toContain('_fs_index_switch(axes_1_fs_pseries2_idx, axes_1_fs_pseries2_idx_set, -1, ');
    expect(c.code).toMatch(/FadeOut\(axes_1_fs_pseries_idx\)|axes_1_fs_pseries, axes_1_fs_pseries_idx/);
  });
});
