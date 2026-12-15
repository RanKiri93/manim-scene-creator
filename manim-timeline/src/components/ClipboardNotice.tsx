import { useEffect } from 'react';
import { showClipboardNotice, useObjectClipboard } from '@/store/objectClipboard';

const VISIBLE_MS = 6000;

/** A short line over the stage that says what a copy, cut or paste did. */
export default function ClipboardNotice() {
  const notice = useObjectClipboard((s) => s.notice);
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => showClipboardNotice(null), VISIBLE_MS);
    return () => window.clearTimeout(timer);
  }, [notice]);

  return (
    <div role="status" className="pointer-events-none absolute inset-x-3 bottom-6 z-20 flex justify-center">
      {notice ? (
        <p className="m-0 max-w-[52ch] rounded-pop border border-rule bg-panel px-3 py-1.5 text-center text-ctl text-chalk shadow-lg">
          {notice.text}
        </p>
      ) : null}
    </div>
  );
}
