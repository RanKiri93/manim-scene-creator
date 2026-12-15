import { useState } from 'react';
import { Button, CloseIcon, IconButton } from '@/components/ui';
import { discardCopy, postponeRecovery, restoreCopy, useRecoveryStore } from '@/services/recovery';

function formatWhen(iso: string): string {
  const d = new Date(iso);
  const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return d.toDateString() === new Date().toDateString() ? `today at ${time}` : `${d.toLocaleDateString()} at ${time}`;
}

/** Offers unsaved work left by a window that was closed, reloaded or crashed. */
export default function RecoveryBanner({ isDirty }: { isDirty: boolean }) {
  const found = useRecoveryStore((s) => s.found);
  const [busy, setBusy] = useState(false);
  const copy = found[0];
  if (!copy) return null;

  const name = copy.fileName ?? 'Untitled project';
  const when = formatWhen(copy.savedAt);
  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    try {
      await action();
    } catch (e) {
      window.alert(`That did not work: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  };
  const restore = () => {
    if (isDirty && !window.confirm('The open project has unsaved changes. Replace it with the recovered work?')) return;
    void run(() => restoreCopy(copy));
  };
  const discard = () => {
    if (!window.confirm(`Delete the unsaved work in "${name}" from ${when}? This cannot be undone.`)) return;
    void run(() => discardCopy(copy));
  };

  return (
    <div
      role="region"
      aria-label="Unsaved work found"
      className="flex shrink-0 items-center gap-3 border-b border-rule bg-raised py-1.5 pr-3 pl-4 text-ctl"
    >
      <span aria-hidden="true" className="size-[7px] shrink-0 rounded-full bg-warn" />
      <p className="m-0 min-w-0 flex-1 truncate">
        Unsaved work found: <bdi>{name}</bdi>, last changed {when}.
        {copy.missingAssets > 0 && (
          <span className="text-warn"> {copy.missingAssets} sound or picture files could not be kept.</span>
        )}
        {found.length > 1 && <span className="text-chalk-dim"> {found.length - 1} more after this one.</span>}
      </p>
      <Button size="sm" onClick={restore} disabled={busy}>
        Restore
      </Button>
      <Button size="sm" variant="ghost" danger onClick={discard} disabled={busy}>
        Discard…
      </Button>
      <IconButton size="sm" label="Not now (ask again next time)" onClick={postponeRecovery} disabled={busy}>
        <CloseIcon />
      </IconButton>
    </div>
  );
}
