import { focusRing } from '@/components/ui';
import { useProjectColors } from '@/hooks/useProjectColors';
import { cx } from '@/lib/cx';
import { parseHexColor } from '@/lib/projectColors';

interface ProjectColorSwatchesProps {
  /** The picker's current colour; its swatch is ringed. */
  value: string | undefined;
  onPick: (hex: string) => void;
  className?: string;
}

/** One-click swatches of the colours already used in the project (all scenes). */
export default function ProjectColorSwatches(props: ProjectColorSwatchesProps) {
  return <ColorSwatchRow colors={useProjectColors()} {...props} />;
}

/** The swatch row itself, for a given list of colours. */
export function ColorSwatchRow({
  colors,
  value,
  onPick,
  className,
}: ProjectColorSwatchesProps & { colors: readonly string[] }) {
  const current = value ? parseHexColor(value) : null;
  if (colors.length === 0) return null;
  return (
    <div role="group" aria-label="Colours in this project" className={cx('flex flex-wrap items-center gap-1', className)}>
      {colors.map((hex) => {
        const on = hex === current;
        return (
          <button
            key={hex}
            type="button"
            title={`${hex} (used in this project)`}
            aria-label={`Use ${hex}`}
            aria-pressed={on}
            onClick={() => onPick(hex)}
            style={{ backgroundColor: hex }}
            className={cx(
              'size-4 shrink-0 cursor-pointer rounded-ctl border border-rule',
              on && 'ring-2 ring-highlight ring-offset-1 ring-offset-panel',
              focusRing,
            )}
          />
        );
      })}
    </div>
  );
}
