import { describe, expect, it } from 'vitest';
import type { LoopProvider } from '../loop/types';
import { isRed, isYellow, PRACTICE_CASES } from './cases';
import { formatReport, goldenProvider, previousRun, promptFingerprint, regressions, runPracticeCase, summarizeRun } from './run';

/** A model that answers without changing anything. */
const idle: LoopProvider = {
  startConversation: () => ({
    next: async () => ({ text: '', toolCalls: [{ id: 'f', name: 'finish', input: { reply: 'Done.' } }] }),
    pushToolResults() {},
  }),
};

const PROOF_CASES = ['proof-beats', 'proof-pin', 'proof-tags', 'proof-split', 'proof-implies'];

describe('practice set', () => {
  it('has 30 requests with unique ids and at least one check each', () => {
    expect(PRACTICE_CASES).toHaveLength(30);
    expect(new Set(PRACTICE_CASES.map((c) => c.id)).size).toBe(30);
    for (const c of PRACTICE_CASES) expect(c.checks.length).toBeGreaterThan(0);
    for (const id of PROOF_CASES) expect(PRACTICE_CASES.find((c) => c.id === id)?.golden).toBeTruthy();
  });

  it.each(PRACTICE_CASES.filter((c) => c.golden).map((c) => [c.id, c] as const))('golden answer for %s passes every check', async (_id, c) => {
    const r = await runPracticeCase(c, goldenProvider(c));
    expect(r.error).toBeUndefined();
    expect(r.failures).toEqual([]);
    expect(r.passed).toBe(c.checks.length);
  });

  it.each(PRACTICE_CASES.map((c) => [c.id, c] as const))('doing nothing fails %s', async (_id, c) => {
    const r = await runPracticeCase(c, idle);
    expect(r.passed).toBeLessThan(r.total);
  });

  it('tells colours apart', () => {
    expect(isYellow('#facc15')).toBe(true);
    expect(isYellow('#ffff00')).toBe(true);
    expect(isYellow('#ef4444')).toBe(false);
    expect(isRed('#ef4444')).toBe(true);
    expect(isRed('#f97316')).toBe(false);
  });
});

type RawAction = { action: string; item?: Record<string, unknown>; itemId?: string; updates?: Record<string, unknown>; edit?: Record<string, unknown> };

/** Run a case with its golden answer changed by `edit`; returns the names of the failed checks. */
async function failedWith(id: string, edit: (actions: RawAction[]) => RawAction[]): Promise<string[]> {
  const c = PRACTICE_CASES.find((x) => x.id === id)!;
  const actions = edit(structuredClone(c.golden!.actions) as RawAction[]);
  const r = await runPracticeCase(c, goldenProvider({ ...c, golden: { actions } }));
  expect(r.error).toBeUndefined();
  return r.failures.map((f) => f.check);
}
const itemOf = (actions: RawAction[], id: string) => actions.find((a) => a.item?.id === id)!.item!;
const updateOf = (actions: RawAction[], id: string) => actions.find((a) => a.action === 'UPDATE' && a.itemId === id)!.updates!;

describe('whole-proof practice cases catch wrong answers', () => {
  it('proof-pin: one line left unpinned', async () => {
    const failed = await failedWith('proof-pin', (a) => {
      delete itemOf(a, 'sum2').pinnedToScreen;
      return a;
    });
    expect(failed).toContain('two pinned lines: the hypothesis, then ⟸ and the quantified conclusion');
    expect(failed).toContain('one grey box around both lines that stays with them');
  });

  it('proof-pin: the box is still drawing when the camera moves', async () => {
    const failed = await failedWith('proof-pin', (a) => {
      itemOf(a, 'toProof').startTime = 4.8;
      return a;
    });
    expect(failed).toEqual(['summary and box are finished before the camera moves to a frame on the left']);
  });

  it('proof-tags: each tag next to its own row (misaligned right edges)', async () => {
    const failed = await failedWith('proof-tags', (a) => {
      for (const [id, row] of [['g2', 'r2'], ['g3', 'r3']]) (itemOf(a, id).posSteps as { refId?: string }[])[0]!.refId = row;
      return a;
    });
    expect(failed).toEqual(['the tags share one right edge, left of the whole chain']);
  });

  it('proof-tags: a tag written long after its row', async () => {
    const failed = await failedWith('proof-tags', (a) => {
      itemOf(a, 'g3').startTime = 4;
      return a;
    });
    expect(failed).toEqual(['each row has its tag at its height, written with it']);
  });

  it('proof-tags: rows replaced by a morph', async () => {
    const failed = await failedWith('proof-tags', (a) => [
      ...a,
      { action: 'CREATE', item: { id: 'mx', kind: 'exit_animation', label: 'x', startTime: 3.2, duration: 0.5, targets: [{ targetId: 'r1', animStyle: 'fade_out' }] } },
    ]);
    expect(failed).toEqual(['the rows stay: no replacing morph or exit']);
  });

  it('proof-split: the split formula left unwrapped', async () => {
    const raw = 'לכן $p(x) ={}$$(x-a)^k$${}q(x)$ עבור פולינום $q$';
    const failed = await failedWith('proof-split', (a) => {
      itemOf(a, 'sp').raw = raw;
      updateOf(a, 'sp').raw = raw;
      return a;
    });
    expect(failed).toEqual(['the factor is its own English math piece, in order inside the formula']);
  });

  it('proof-split: a \\left( … \\right) pair split across pieces', async () => {
    const raw = 'לכן \\en{$p(x) ={}$$\\left(x-a$$\\right)^k$${}q(x)$} עבור פולינום $q$';
    const failed = await failedWith('proof-split', (a) => {
      itemOf(a, 'sp').raw = raw;
      updateOf(a, 'sp').raw = raw;
      return a;
    });
    expect(failed).toContain('every piece closes its own delimiters and braces');
  });

  it('proof-implies: wrong arrow or reversed order', async () => {
    expect(await failedWith('proof-implies', (a) => {
      itemOf(a, 'imp').raw = '$n$ זוגי $\\Longrightarrow$ $n^2$ זוגי';
      return a;
    })).toEqual(expect.arrayContaining(['the arrow is the exact \\Longleftarrow math piece in the line', 'no other arrow']));
    expect(await failedWith('proof-implies', (a) => {
      itemOf(a, 'imp').raw = '$n^2$ זוגי $\\Longleftarrow$ $n$ זוגי';
      return a;
    })).toEqual(['premise before the arrow, consequence after it']);
    expect(await failedWith('proof-implies', (a) => {
      itemOf(a, 'imp').raw = '$n$ זוגי ולכן $n^2$ זוגי';
      itemOf(a, 'imp').label = '\\Longleftarrow';
      return a;
    })).toContain('the arrow is the exact \\Longleftarrow math piece in the line');
  });

  it('proof-beats: a rightward frame, a marker on the pan, and a missing hold', async () => {
    expect(await failedWith('proof-beats', (a) => {
      a[1] = { action: 'FRAME', edit: { op: 'add', id: 'b3', direction: 'right', fromFrameId: 'home' } };
      return a;
    })).toContain('beats pan left one full frame at a time');
    expect(await failedWith('proof-beats', (a) => {
      a.find((x) => x.action === 'TIMELINE' && x.edit!.at === 7.4)!.edit!.at = 6.1;
      return a;
    })).toEqual(["a marker at each beat's first content, none on a camera move"]);
    expect(await failedWith('proof-beats', (a) => a.filter((x) => x.item?.id !== 'hold'))).toEqual([
      'the pinned summary blinks, then a 2 s hold on the last frame',
    ]);
  });
});

describe('practice history', () => {
  const run = (date: string, model: string, scores: Record<string, [number, number]>) => ({ date, provider: 'anthropic', model, prompt: 'abc', scores });

  it('finds the last run of the same model and flags cases that got worse', () => {
    const history = [run('d1', 'm1', { a: [2, 2], b: [1, 3] }), run('d2', 'm2', { a: [0, 2] }), run('d3', 'm1', { a: [2, 2], b: [2, 3] })];
    const prev = previousRun(history, 'anthropic', 'm1');
    expect(prev?.date).toBe('d3');
    const now = run('d4', 'm1', { a: [1, 2], b: [3, 3], c: [0, 1] });
    expect(regressions(prev, now)).toEqual([{ id: 'a', was: '2/2', now: '1/2' }]);
    expect(regressions(null, now)).toEqual([]);
  });

  it('reports per request with totals and the prompt fingerprint', () => {
    const results = [
      { id: 'a', passed: 2, total: 2, failures: [], steps: 3, seconds: 4.2 },
      { id: 'b', passed: 1, total: 2, failures: [{ check: 'the dot ends at x = 2', detail: 'ends at x = 1.5' }], steps: 5, seconds: 9 },
    ];
    const now = summarizeRun(results, { date: 'today', provider: 'anthropic', model: 'm1', prompt: promptFingerprint() });
    const report = formatReport(results, now, run('yesterday', 'm1', { a: [2, 2], b: [2, 2] }));
    expect(report).toContain('ok a');
    expect(report).toContain('-- b');
    expect(report).toContain('× the dot ends at x = 2: ends at x = 1.5');
    expect(report).toContain('checks 3/4 · requests fully right 1/2');
    expect(report).toContain('Worse than yesterday (prompt abc): b 2/2→1/2');
    expect(promptFingerprint()).toMatch(/^[0-9a-f]{8}$/);
  });
});
