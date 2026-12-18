import { Fragment, useEffect, useRef, useState } from 'react';
import FloatingPanel from '@/components/FloatingPanel';
import { IconButton, KeyboardIcon, SectionLabel, TextInput } from '@/components/ui';
import { comboText, filterShortcuts, isShortcutsKey, SHORTCUT_GROUPS, type KeyCombo } from '@/lib/shortcuts';
import { isTypingTarget } from './insertSearchKeys';

const SIZE = { w: 460, h: 560 };

function Combo({ combo }: { combo: KeyCombo }) {
  return (
    <span className="inline-flex items-center gap-0.5" aria-label={comboText(combo)}>
      {combo.map((k, i) => (
        <Fragment key={i}>
          {i > 0 && (
            <span aria-hidden className="text-chalk-faint">
              +
            </span>
          )}
          <kbd
            aria-hidden
            className="min-w-[20px] rounded-ctl border border-rule bg-raised px-1.5 py-px text-center font-sans text-meta whitespace-nowrap text-chalk"
          >
            {k}
          </kbd>
        </Fragment>
      ))}
    </span>
  );
}

/** The header button and the list of every shortcut; `?` or F1 opens it from anywhere but a text field. */
export default function ShortcutsPanel() {
  /** Counts up on every open so an open panel takes the focus again; 0 = closed. */
  const [opened, setOpened] = useState(0);
  const [query, setQuery] = useState('');
  const searchRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    // Capture phase, so "?" is taken before insert search sees the "/" key under it.
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.repeat || !isShortcutsKey(e)) return;
      if (isTypingTarget(e.target)) return;
      e.preventDefault();
      setOpened((n) => n + 1);
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, []);

  useEffect(() => {
    if (opened > 0) searchRef.current?.querySelector('input')?.focus();
  }, [opened]);

  const close = () => {
    setOpened(0);
    setQuery('');
  };

  const groups = filterShortcuts(SHORTCUT_GROUPS, query);

  return (
    <>
      <IconButton label="Keyboard shortcuts" title="Keyboard shortcuts (? or F1)" pressed={opened > 0} onClick={() => (opened > 0 ? close() : setOpened(1))}>
        <KeyboardIcon />
      </IconButton>
      {opened > 0 && (
        <FloatingPanel title="Keyboard shortcuts" onClose={close} defaultSize={SIZE}>
          <div
            className="flex flex-col gap-3"
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.stopPropagation();
                close();
              }
            }}
          >
            <div ref={searchRef}>
            <TextInput
              size="sm"
              aria-label="Search shortcuts"
              placeholder="Search, e.g. split or Ctrl…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              spellCheck={false}
            />
            </div>
            {groups.length === 0 && <p className="m-0 text-chalk-dim">No shortcut matches “{query}”.</p>}
            {groups.map((g) => (
              <section key={g.title} className="flex flex-col gap-1">
                <SectionLabel>{g.title}</SectionLabel>
                <dl className="m-0 grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1.5">
                  {g.items.map((s, i) => (
                    <Fragment key={i}>
                      <dt className="flex min-w-0 flex-col">
                        <span className="text-chalk">{s.does}</span>
                        {s.when && <span className="text-meta text-chalk-faint">{s.when}</span>}
                      </dt>
                      <dd className="m-0 flex flex-wrap items-start justify-end gap-x-1.5 gap-y-1">
                        {s.keys.map((c, j) => (
                          <Fragment key={j}>
                            {j > 0 && <span className="text-meta text-chalk-faint">or</span>}
                            <Combo combo={c} />
                          </Fragment>
                        ))}
                      </dd>
                    </Fragment>
                  ))}
                </dl>
              </section>
            ))}
            <p className="m-0 text-meta text-chalk-faint">On a Mac, ⌘ works wherever Ctrl is shown.</p>
          </div>
        </FloatingPanel>
      )}
    </>
  );
}
