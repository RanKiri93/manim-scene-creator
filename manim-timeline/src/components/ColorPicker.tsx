import { useState } from 'react';
import ProjectColorSwatches from '@/components/ProjectColorSwatches';
import { TextInput } from '@/components/ui';
import { parseHexColor } from '@/lib/projectColors';

interface ColorPickerProps {
  value: string;
  onChange: (hex: string) => void;
  label?: string;
}

/**
 * Native color swatch, an editable hex field and the colours already used in the project.
 * The hex field only passes on complete colours (`#abc` or `#aabbcc`), so a half-typed code never
 * reaches the preview or the exported Manim code; leaving the field shows the colour in use.
 */
export default function ColorPicker({ value, onChange, label }: ColorPickerProps) {
  const [draft, setDraft] = useState<string | null>(null);
  const invalid = draft !== null && parseHexColor(draft) === null;
  const pick = (hex: string) => {
    setDraft(null);
    if (hex !== value) onChange(hex);
  };
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-ctl text-chalk-dim">
      {label && <span>{label}</span>}
      <input
        type="color"
        value={parseHexColor(value) ?? '#000000'}
        onChange={(e) => pick(e.target.value)}
        aria-label={label ? `${label} swatch` : 'Color swatch'}
        className="size-6 shrink-0 cursor-pointer rounded-ctl border border-rule bg-transparent p-0.5"
      />
      <div className="w-24 shrink-0">
        <TextInput
          code
          size="sm"
          value={draft ?? value}
          onChange={(e) => {
            const text = e.target.value;
            setDraft(text);
            const hex = parseHexColor(text);
            if (hex && hex !== parseHexColor(value)) onChange(hex);
          }}
          onBlur={() => setDraft(null)}
          onKeyDown={(e) => {
            if (e.key === 'Escape' || e.key === 'Enter') {
              setDraft(null);
              e.currentTarget.blur();
            }
          }}
          aria-invalid={invalid || undefined}
          title={invalid ? 'Not a colour yet: type #rgb or #rrggbb' : undefined}
          aria-label={label ? `${label} hex value` : 'Hex color'}
        />
      </div>
      <ProjectColorSwatches value={value} onPick={pick} />
    </div>
  );
}
