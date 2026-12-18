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

const PROOF_CASES = [
  'proof-beats', 'proof-pin', 'proof-tags', 'proof-split', 'proof-implies',
  'proof-clock', 'proof-series', 'proof-collapse', 'proof-numbers', 'proof-clearance',
];

describe('practice set', () => {
  it('has 35 requests with unique ids and at least one check each', () => {
    expect(PRACTICE_CASES).toHaveLength(35);
    expect(new Set(PRACTICE_CASES.map((c) => c.id)).size).toBe(35);
    for (const c of PRACTICE_CASES) expect(c.checks.length).toBeGreaterThan(0);
    expect(PRACTICE_CASES.filter((c) => c.id.startsWith('proof-')).map((c) => c.id).sort()).toEqual([...PROOF_CASES].sort());
    for (const id of PROOF_CASES) expect(PRACTICE_CASES.find((c) => c.id === id)?.golden).toBeTruthy();
    expect(PRACTICE_CASES.filter((c) => c.golden)).toHaveLength(32);
  });

  it('replays a golden question without proposing anything', async () => {
    const c = PRACTICE_CASES.find((x) => x.id === 'proof-numbers')!;
    const provider = goldenProvider(c);
    const first = await provider.startConversation({} as never).next(undefined as never);
    expect(first.toolCalls).toEqual([{ id: 'g2', name: 'finish', input: { reply: c.golden!.reply } }]);
    const r = await runPracticeCase(c, provider);
    expect(r.error).toBeUndefined();
    expect(r.failures).toEqual([]);
    // Other goldens still propose first and finish with "Done.".
    const plain = goldenProvider(PRACTICE_CASES.find((x) => x.id === 'proof-implies')!).startConversation({} as never);
    expect((await plain.next(undefined as never)).toolCalls[0]!.name).toBe('propose_changes');
    expect((await plain.next(undefined as never)).toolCalls[0]!.input).toEqual({ reply: 'Done.' });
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
  const r = await runPracticeCase(c, goldenProvider({ ...c, golden: { ...c.golden!, actions } }));
  expect(r.error).toBeUndefined();
  return r.failures.map((f) => f.check);
}
/** Run proof-numbers with another reply (and optionally actions); returns the failed checks. */
async function failedWithReply(reply: string, actions: RawAction[] = []): Promise<string[]> {
  const c = PRACTICE_CASES.find((x) => x.id === 'proof-numbers')!;
  const r = await runPracticeCase(c, goldenProvider({ ...c, golden: { actions, reply } }));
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

  type Pairs = { from: number; to: number }[];
  const pairsOf = (a: RawAction[], id: string) => itemOf(a, id).transformConfig as { sourceLineId: string; pairs?: Pairs };
  const MORPH = 'every form of the calculation morphs in place from the one before';
  const PAIRS = 'each morph pairs n², "=" and the changing term to their successors';

  it('proof-beats: a skipped form, a stacked chain instead of morphs, a moved form', async () => {
    expect(await failedWith('proof-beats', (a) => {
      pairsOf(a, 'a2c').sourceLineId = 'a2a';
      return a.filter((x) => x.item?.id !== 'a2b');
    })).toEqual(expect.arrayContaining([MORPH, PAIRS]));
    expect(await failedWith('proof-beats', (a) => {
      for (const id of ['a2b', 'a2c']) {
        delete itemOf(a, id).animStyle;
        delete itemOf(a, id).transformConfig;
      }
      return a;
    })).toEqual(expect.arrayContaining([MORPH, PAIRS]));
    expect(await failedWith('proof-beats', (a) => {
      itemOf(a, 'a2c').posSteps = [{ kind: 'to_edge', edge: 'RIGHT', buff: 0.3 }, { kind: 'set_y', y: 0.4 }];
      return a;
    })).toEqual(expect.arrayContaining([MORPH]));
  });

  it('proof-beats: missing or wrong pairs, and an unboxed final form', async () => {
    expect(await failedWith('proof-beats', (a) => {
      delete pairsOf(a, 'a2c').pairs;
      return a;
    })).toEqual([PAIRS]);
    expect(await failedWith('proof-beats', (a) => {
      pairsOf(a, 'a2b').pairs = [{ from: 0, to: 0 }, { from: 1, to: 2 }, { from: 2, to: 1 }];
      return a;
    })).toEqual([PAIRS]);
    expect(await failedWith('proof-beats', (a) => {
      pairsOf(a, 'a2c').pairs = [{ from: 0, to: 0 }, { from: 1, to: 1 }];
      return a;
    })).toEqual([PAIRS]);
    expect(await failedWith('proof-beats', (a) => a.filter((x) => x.item?.id !== 'calcBox'))).toEqual(['the final form is boxed in yellow']);
  });

  it('proof-clock: a drifting clock, a separate clock clip, a mismatched colour, a shift below', async () => {
    const AGREE = 'each point agrees with its clock and the formula at start, quarter, middle and end';
    expect(await failedWith('proof-clock', (a) => {
      (itemOf(a, 'run').targets as { targetId: string; targetX?: number }[])[2]!.targetX = 3.5;
      return a;
    })).toEqual([AGREE]);
    expect(await failedWith('proof-clock', (a) => {
      (itemOf(a, 'run').targets as { easing?: string }[])[2]!.easing = 'smooth';
      return a;
    })).toEqual(['the dots and their clocks move in one linear clip', AGREE]);
    expect(await failedWith('proof-clock', (a) => {
      const run = itemOf(a, 'run');
      const targets = run.targets as { targetId: string }[];
      run.targets = targets.slice(0, 2);
      return [...a, { action: 'CREATE', item: { ...run, id: 'clocks', targets: targets.slice(2) } }];
    })).toEqual(['the dots and their clocks move in one linear clip']);
    expect(await failedWith('proof-clock', (a) => {
      (itemOf(a, 'Q').dot as { color: string }).color = '#74C0FC';
      return a;
    })).toEqual(['one colour per solution: curve, dot, clock and symbol']);
    expect(await failedWith('proof-clock', (a) => {
      itemOf(a, 'shift').layer = 0;
      return a;
    })).toEqual(['the shifted solution is dashed, drawn above the solid original']);
  });

  it('proof-series: an offset band, a wrong bound, an early row', async () => {
    expect(await failedWith('proof-series', (a) => {
      itemOf(a, 'up').startTime = 1.5;
      return a;
    })).toEqual(['the curves and both band edges are parallel series']);
    expect(await failedWith('proof-series', (a) => {
      itemOf(a, 'lo').defaults = { color: '#9aa4b2', lineStyle: 'dashed', animDuration: 1, waitAfter: 0.5 };
      return a;
    })).toEqual(['the curves and both band edges are parallel series']);
    expect(await failedWith('proof-series', (a) => {
      for (const [id, sign] of [['up', ''], ['lo', '-']]) Object.assign(itemOf(a, id), { jsExpr: `0*x ${sign || '+'} 1/(n*n)`, pyExpr: `0*x ${sign || '+'} 1/(n*n)` });
      return a;
    })).toEqual(['the curves are sin(nx)/n and the band edges ±1/n']);
    expect(await failedWith('proof-series', (a) => {
      itemOf(a, 'b3').startTime = 5;
      return a;
    })).toEqual(['one bound row per n, written when that curve has finished drawing']);
    expect(await failedWith('proof-series', (a) => {
      itemOf(a, 'b3').raw = '$n=3 \\quad |f_3(x)| \\le \\frac{1}{9}$';
      return a;
    })).toEqual(['one bound row per n, written when that curve has finished drawing']);
  });

  it('proof-collapse: a split or reversed inequality, equal layers, an early or missing fade, the true curve removed', async () => {
    const ONE = 'd ≤ ½d is one intact math piece, in the right order';
    const FADE = 'the candidate and the bars fade after the resolving sentence; the true curve stays';
    expect(await failedWith('proof-collapse', (a) => {
      itemOf(a, 'r2').raw = 'מההערכה נקבל $d$ $\\le$ $\\frac{1}{2} d$.';
      return a;
    })).toEqual(expect.arrayContaining([ONE]));
    expect(await failedWith('proof-collapse', (a) => {
      itemOf(a, 'r2').raw = 'מההערכה נקבל \\en{$d$$\\le \\frac{1}{2} d$}.';
      return a;
    })).toEqual(expect.arrayContaining([ONE]));
    expect(await failedWith('proof-collapse', (a) => {
      itemOf(a, 'r2').raw = 'מההערכה נקבל $\\frac{1}{2} d \\le d$.';
      return a;
    })).toEqual(expect.arrayContaining([ONE]));
    expect(await failedWith('proof-collapse', (a) => {
      itemOf(a, 'cand').layer = 1;
      return a;
    })).toEqual(['the would-be solution is red dashed, on a lower layer than the true one']);
    expect(await failedWith('proof-collapse', (a) => {
      itemOf(a, 'gone').startTime = 11;
      return a;
    })).toEqual([FADE]);
    expect(await failedWith('proof-collapse', (a) => a.filter((x) => x.item?.id !== 'gone'))).toEqual([FADE]);
    expect(await failedWith('proof-collapse', (a) => {
      (itemOf(a, 'gone').targets as unknown[]).push({ targetId: 'sol', animStyle: 'fade_out' });
      return a;
    })).toEqual([FADE]);
    expect(await failedWith('proof-collapse', (a) => [
      ...a,
      { action: 'CREATE', item: { id: 'iter', kind: 'graphFunctionSeries', axesId: 'ax', label: 'd_n', startTime: 13, jsExpr: '0*x + 0.6/2**n', pyExpr: '0*x + 0.6/2**n', nMin: 0, nMax: 4, mode: 'replacement', xDomain: [0, 3] } },
    ])).toEqual(['d = 0 follows at once, with no iteration over n']);
  });

  it('proof-numbers: idle, an unrelated question, or a question with computations already added', async () => {
    expect(await failedWithReply('Done.')).toEqual(['it asks whether to add numerical demonstrations of the steps']);
    expect(await failedWithReply('What colour would you like the title to be?')).toEqual(['it asks whether to add numerical demonstrations of the steps']);
    expect(await failedWithReply('Would you like numerical examples at each step? I added some already.', [
      { action: 'CREATE', item: { id: 'v1', kind: 'textLine', label: 'v1', raw: '$|a_3| \\le \\frac{1}{4}|a_1|$', font: 'Alef', startTime: 0, duration: 1, posSteps: [{ kind: 'to_edge', edge: 'UP', buff: 0.5 }] } },
    ])).toEqual(['nothing is proposed until the user answers']);
    expect(await failedWithReply('האם תרצה הדגמה מספרית של כל שלב, עם ערכים של החסם?')).toEqual([]);
  });

  it('proof-clearance: the base layout, a row clipping only the padding, a chain clearing by its centre only', async () => {
    expect(await failedWith('proof-clearance', () => [])).toEqual(expect.arrayContaining([
      'every row level with the box starts right of its padded edge',
      "the chain's first row starts below the box",
    ]));
    expect(await failedWith('proof-clearance', (a) => a.filter((x) => x.itemId !== 'p1'))).toEqual(['every row level with the box starts right of its padded edge']);
    expect(await failedWith('proof-clearance', (a) => {
      a.find((x) => x.itemId === 'c1')!.updates!.posSteps = [{ kind: 'to_edge', edge: 'RIGHT', buff: 0.3 }, { kind: 'set_y', y: 1.15 }];
      return a;
    })).toEqual(["the chain's first row starts below the box"]);
    expect(await failedWith('proof-clearance', (a) => [...a, { action: 'UPDATE', itemId: 's2', updates: { fontSize: 20 } }])).toEqual(['only positions change: text, sizes, pins and the box stay']);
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
