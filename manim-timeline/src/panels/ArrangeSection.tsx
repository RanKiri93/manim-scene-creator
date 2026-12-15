import { useMemo, type ReactNode } from 'react';
import {
  AlignBottomIcon,
  AlignCenterXIcon,
  AlignCenterYIcon,
  AlignLeftIcon,
  AlignRightIcon,
  AlignTopIcon,
  IconButton,
  SectionLabel,
  SpaceXIcon,
  SpaceYIcon,
} from '@/components/ui';
import { arrangeSelection, type ArrangeAction } from '@/lib/arrange';
import { arrangeSelected } from '@/store/arrangeSelection';
import { useSceneStore } from '@/store/useSceneStore';

const GROUPS: readonly (readonly { action: ArrangeAction; label: string; icon: ReactNode }[])[] = [
  [
    { action: 'left', label: 'Align left edges', icon: <AlignLeftIcon /> },
    { action: 'centerX', label: 'Align centers in a column', icon: <AlignCenterXIcon /> },
    { action: 'right', label: 'Align right edges', icon: <AlignRightIcon /> },
  ],
  [
    { action: 'top', label: 'Align top edges', icon: <AlignTopIcon /> },
    { action: 'centerY', label: 'Align centers in a row', icon: <AlignCenterYIcon /> },
    { action: 'bottom', label: 'Align bottom edges', icon: <AlignBottomIcon /> },
  ],
  [
    { action: 'spaceY', label: 'Equal gaps, top to bottom', icon: <SpaceYIcon /> },
    { action: 'spaceX', label: 'Equal gaps, left to right', icon: <SpaceXIcon /> },
  ],
];

/** Align and space buttons, shown while two or more objects on the stage are selected. */
export default function ArrangeSection() {
  const selectedIds = useSceneStore((s) => s.selectedIds);
  const items = useSceneStore((s) => s.items);
  const startFrameId = useSceneStore((s) => s.startFrameId);
  const isPlaying = useSceneStore((s) => s.isPlaying);
  // Only the count and the reason are shown, and neither depends on the time.
  const { ids, blocked } = useMemo(
    () => arrangeSelection(selectedIds, items, 0, startFrameId),
    [selectedIds, items, startFrameId],
  );
  if (ids.length < 2) return null;

  return (
    <section aria-label="Arrange" data-stage-keys className="shrink-0 border-b border-rule px-4 pt-2 pb-3">
      <SectionLabel className="mb-1">Arrange {ids.length} objects</SectionLabel>
      <div className="flex items-center gap-2">
        {GROUPS.map((group, i) => (
          <div key={i} className="flex items-center gap-0.5">
            {group.map(({ action, label, icon }) => {
              const needsThree = (action === 'spaceX' || action === 'spaceY') && ids.length < 3;
              return (
                <IconButton
                  key={action}
                  label={label}
                  title={blocked ?? (needsThree ? `${label} (select three or more)` : label)}
                  disabled={isPlaying || blocked !== null || needsThree}
                  onClick={() => arrangeSelected(action)}
                >
                  {icon}
                </IconButton>
              );
            })}
          </div>
        ))}
      </div>
      <p className="m-0 mt-1 text-meta text-chalk-faint">
        {blocked ?? 'Arrow keys move the selection on the stage; Shift for bigger steps.'}
      </p>
    </section>
  );
}
