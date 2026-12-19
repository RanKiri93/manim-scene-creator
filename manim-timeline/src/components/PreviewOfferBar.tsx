import { useEffect, useRef } from 'react';
import { Button, CloseIcon, IconButton } from '@/components/ui';
import type { PreviewOffer, PreviewOfferAnswer } from '@/lib/previewOffer';

/**
 * Asks whether to turn previews back on for a project whose file switched them off. Nothing
 * changes until **Enable previews**; **Keep off**, Escape and closing keep the file's settings.
 * Takes focus when it appears and gives it back when it closes: to where it was, or to
 * `fallbackFocus` (the header's Open button) when that element is gone.
 */
export default function PreviewOfferBar({
  offer,
  onAnswer,
  fallbackFocus,
}: {
  offer: PreviewOffer;
  onAnswer: (answer: PreviewOfferAnswer) => void;
  fallbackFocus?: () => HTMLElement | null;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const previous = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const active = document.activeElement;
    if (active instanceof HTMLElement && active !== document.body && !ref.current?.contains(active)) {
      previous.current = active;
    }
    ref.current?.focus();
  }, [offer]);

  const answer = (a: PreviewOfferAnswer) => {
    // Only move focus if it is in the bar; a mouse click elsewhere keeps its own focus.
    const hadFocus = !!ref.current?.contains(document.activeElement);
    const back = previous.current;
    onAnswer(a);
    if (!hadFocus) return;
    const target = back && back.isConnected ? back : fallbackFocus?.() ?? null;
    target?.focus();
  };

  return (
    <div
      ref={ref}
      role="region"
      aria-label={offer.title}
      tabIndex={-1}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          answer('dismiss');
        }
      }}
      className="flex shrink-0 items-start gap-3 border-b border-rule bg-raised py-1.5 pr-3 pl-4 text-ctl focus-visible:outline-2 focus-visible:outline-highlight focus-visible:-outline-offset-2"
    >
      <span aria-hidden="true" className="mt-1.5 size-[7px] shrink-0 rounded-full bg-warn" />
      <p className="m-0 min-w-0 flex-1" dir="ltr">
        <span className="font-semibold">{offer.title}.</span> {offer.message}
      </p>
      <Button size="sm" onClick={() => answer('enable')}>
        Enable previews
      </Button>
      <Button size="sm" variant="ghost" onClick={() => answer('keepOff')}>
        Keep off
      </Button>
      <IconButton size="sm" label="Close (keeps previews off)" onClick={() => answer('dismiss')}>
        <CloseIcon />
      </IconButton>
    </div>
  );
}
