import { useMemo, useState } from 'react';
import { Button, SectionLabel, Segmented } from '@/components/ui';
import { lineGlyphCount, PACE_CHARS_PER_SEC, planWritingPace, type WritingPace } from '@/lib/writingPace';
import { applyWritingPace } from '@/store/applyWritingPace';
import { useSceneStore } from '@/store/useSceneStore';
import type { ItemId } from '@/types/scene';

const PACE_OPTIONS = [
  { value: 'calm', label: 'Calm' },
  { value: 'normal', label: 'Normal' },
  { value: 'brisk', label: 'Brisk' },
] as const;

/** Remembered per browser: the pace last chosen. */
const PACE_KEY = 'manim-timeline.writingPace';

function readPace(): WritingPace {
  try {
    const v = localStorage.getItem(PACE_KEY);
    return v === 'calm' || v === 'brisk' ? v : 'normal';
  } catch {
    return 'normal';
  }
}

const plural = (n: number) => `${n} ${n === 1 ? 'line' : 'lines'}`;

interface WritingPaceSectionProps {
  /** Lines to look at; the whole scene when omitted. */
  ids?: readonly ItemId[];
  className?: string;
}

/**
 * Gives text lines a write time that fits their length: one line (Animation / Audio tab), the
 * selected lines, or the whole scene when nothing is selected. Shows nothing without written lines.
 */
export default function WritingPaceSection({ ids, className }: WritingPaceSectionProps) {
  const items = useSceneStore((s) => s.items);
  const audioItems = useSceneStore((s) => s.audioItems);
  const isPlaying = useSceneStore((s) => s.isPlaying);
  const [pace, setPace] = useState(readPace);
  const plan = useMemo(() => planWritingPace(items, audioItems, pace, ids), [items, audioItems, pace, ids]);
  if (plan.lineCount + plan.narratedCount === 0) return null;

  const choosePace = (next: WritingPace) => {
    setPace(next);
    try {
      localStorage.setItem(PACE_KEY, next);
    } catch {
      /* storage unavailable: keep the in-memory choice */
    }
  };

  const changes = plan.durations.size;
  const only = ids?.length === 1 ? items.get(ids[0]!) : undefined;
  const line = only?.kind === 'textLine' ? only : undefined;
  const fit = line && plan.durations.get(line.id);

  let status: string;
  if (plan.lineCount === 0) {
    status = line ? 'Narration sets the timing of this line.' : 'Narration sets the timing of these lines.';
  } else if (line) {
    const rate = Math.max(1, Math.round(lineGlyphCount(line) / line.duration));
    status = `Writes ${rate} ${rate === 1 ? 'character' : 'characters'} a second${fit == null ? ', which fits this pace.' : '.'}`;
  } else {
    status =
      changes === 0
        ? `${plan.lineCount === 1 ? 'The line fits' : `All ${plural(plan.lineCount)} fit`} this pace.`
        : `${changes} of ${plural(plan.lineCount)} ${changes === 1 ? 'is' : 'are'} well off this pace.`;
    if (plan.narratedCount > 0) status += ` ${plural(plan.narratedCount)} timed by narration will not change.`;
  }

  const delta = Math.abs(plan.lengthDelta);
  const effect =
    changes === 0
      ? null
      : delta < 0.05
        ? 'The scene keeps its length.'
        : `Later clips move with ${changes === 1 ? 'it' : 'them'}; the scene gets ${delta.toFixed(1)} s ${plan.lengthDelta > 0 ? 'longer' : 'shorter'}.`;

  return (
    <section aria-label="Writing pace" className={className}>
      <SectionLabel className="mb-1">
        {line ? 'Writing pace' : ids ? `Writing pace of ${plural(plan.lineCount + plan.narratedCount)}` : 'Writing pace in this scene'}
      </SectionLabel>
      <Segmented
        aria-label="Pace"
        size="sm"
        options={PACE_OPTIONS.map((o) => ({
          ...o,
          label: <span title={`About ${PACE_CHARS_PER_SEC[o.value]} characters a second`}>{o.label}</span>,
        }))}
        value={pace}
        onChange={choosePace}
      />
      <p className="m-0 mt-1.5 text-ctl text-chalk-dim">{status}</p>
      {changes > 0 && (
        <>
          <Button size="sm" className="mt-1.5" disabled={isPlaying} onClick={() => applyWritingPace(pace, ids)}>
            {fit != null ? `Write in ${Number(fit.toFixed(2))} s` : `Fit ${plural(changes)}`}
          </Button>
          <p className="m-0 mt-1 text-meta text-chalk-faint">{effect}</p>
        </>
      )}
    </section>
  );
}
