import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import FloatingPanel from '@/components/FloatingPanel';
import { Button, Checkbox, Field, IconButton, KindSwatch, SearchIcon, SectionLabel, TextInput, focusRing } from '@/components/ui';
import { cx } from '@/lib/cx';
import { mathSpans, replaceSpans, searchScenes, type TextHit, type TextSpan } from '@/lib/textSearch';
import { goToHit, replaceHits, undoLastReplace, useFindReplace } from '@/store/findReplace';
import { useProjectScenesStore } from '@/store/useProjectScenesStore';
import { useSceneStore } from '@/store/useSceneStore';
import type { SceneItem } from '@/types/scene';

const PANEL_SIZE = { w: 292, h: 580 };
/** Over the item list and the insert rail, so the stage and the inspector stay in view. */
const PANEL_POSITION = { x: 8, y: 52 };
const MAX_ROWS = 200;
const CONTEXT_CHARS = 28;

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Text marked in the field or on the page, when it is a short single line. */
function markedText(): string {
  const el = document.activeElement;
  const text =
    el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && el.type === 'text')
      ? el.value.slice(el.selectionStart ?? 0, el.selectionEnd ?? 0)
      : (window.getSelection()?.toString() ?? '');
  return text.length <= 80 && !text.includes('\n') ? text : '';
}

/** Find and replace for the text of every scene: the button in the item list, Ctrl+F, and the panel. */
export default function FindReplace() {
  /** Counts up on every Ctrl+F so an open panel takes the focus again; 0 = closed. */
  const [opened, setOpened] = useState(0);
  const [seed, setSeed] = useState('');

  useEffect(() => {
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.code !== 'KeyF') return;
      e.preventDefault();
      // Marked text becomes the new search, unless it is marked in the panel itself.
      const text = document.activeElement?.closest('[data-find-replace]') ? '' : markedText();
      if (text) setSeed(text);
      setOpened((n) => n + 1);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const close = () => {
    setOpened(0);
    setSeed('');
  };

  return (
    <>
      <IconButton
        size="sm"
        label="Find and replace"
        title="Find and replace text in all scenes (Ctrl+F)"
        pressed={opened > 0}
        onClick={() => (opened > 0 ? close() : setOpened(1))}
      >
        <SearchIcon />
      </IconButton>
      {opened > 0 &&
        createPortal(
          <FloatingPanel
            title="Find and replace"
            onClose={close}
            defaultSize={PANEL_SIZE}
            initialPosition={PANEL_POSITION}
          >
            <FindReplacePanel key={seed} seed={seed} focusToken={opened} onClose={close} />
          </FloatingPanel>,
          document.body,
        )}
    </>
  );
}

/** Source text around its matches, with the matches marked. */
function Snippet({ text, spans, dir, tone }: { text: string; spans: readonly TextSpan[]; dir: 'auto' | 'ltr' | 'rtl'; tone: 'old' | 'new' }) {
  const from = Math.max(0, (spans[0]?.start ?? 0) - CONTEXT_CHARS);
  const to = Math.min(text.length, (spans.at(-1)?.end ?? 0) + CONTEXT_CHARS);
  return (
    <span dir={dir} className={cx('block text-start font-mono break-words', tone === 'old' ? 'text-chalk-dim' : 'text-chalk')}>
      {from > 0 && '…'}
      {spans.map((s, i) => (
        <span key={s.start}>
          {text.slice(i === 0 ? from : spans[i - 1]!.end, s.start)}
          <mark className="rounded-[2px] bg-highlight/25 text-chalk">{text.slice(s.start, s.end)}</mark>
        </span>
      ))}
      {text.slice(spans.at(-1)?.end ?? 0, to)}
      {to < text.length && '…'}
    </span>
  );
}

function FindReplacePanel({ seed, focusToken, onClose }: { seed: string; focusToken: number; onClose: () => void }) {
  const [query, setQuery] = useState(seed);
  const [replacement, setReplacement] = useState('');
  const [matchCase, setMatchCase] = useState(true);
  const [mathOnly, setMathOnly] = useState(false);
  const [excluded, setExcluded] = useState<ReadonlySet<string>>(new Set());
  const [current, setCurrent] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const findRef = useRef<HTMLDivElement>(null);

  const items = useSceneStore((s) => s.items);
  const sceneIds = useProjectScenesStore((s) => s.sceneIds);
  const sceneNames = useProjectScenesStore((s) => s.sceneTabNames);
  const idleScenes = useProjectScenesStore((s) => s.idleScenes);
  const activeSceneId = useProjectScenesStore((s) => s.activeSceneId);
  const canUndo = useFindReplace((s) => s.last !== null);

  useEffect(() => {
    const input = findRef.current?.querySelector('input');
    input?.focus();
    input?.select();
  }, [focusToken]);

  const opts = useMemo(() => ({ matchCase, mathOnly }), [matchCase, mathOnly]);
  const { hits, itemOf } = useMemo(() => {
    const scenes = sceneIds.map((id) => ({
      id,
      items: id === activeSceneId ? [...items.values()] : (idleScenes[id]?.items ?? []),
    }));
    const byId = new Map<string, SceneItem>();
    for (const sc of scenes) for (const it of sc.items) byId.set(`${sc.id}/${it.id}`, it);
    return { hits: searchScenes(scenes, query, opts), itemOf: (h: TextHit) => byId.get(`${h.sceneId}/${h.itemId}`) };
  }, [sceneIds, activeSceneId, items, idleScenes, query, opts]);

  const chosen = hits.filter((h) => !excluded.has(h.id));
  const matchCount = (list: readonly TextHit[]) => list.reduce((n, h) => n + h.matches.length, 0);
  const total = matchCount(hits);
  const chosenCount = matchCount(chosen);
  const sceneCount = new Set(hits.map((h) => h.sceneId)).size;
  const sameText = replacement === query;

  const search = (change: () => void) => {
    change();
    setExcluded(new Set());
    setCurrent(null);
    setMessage(null);
  };

  const goTo = (hit: TextHit) => {
    setCurrent(hit.id);
    goToHit(hit);
  };

  const onFindKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Enter' || hits.length === 0) return;
    e.preventDefault();
    const at = hits.findIndex((h) => h.id === current);
    const next = hits[(at + (e.shiftKey ? -1 : 1) + (at < 0 && e.shiftKey ? 1 : 0) + hits.length) % hits.length]!;
    goTo(next);
    document.getElementById(`find-${next.id}`)?.scrollIntoView({ block: 'nearest' });
  };

  const replace = () => {
    const scenes = new Set(chosen.map((h) => h.sceneId)).size;
    replaceHits(chosen, query, replacement, opts);
    setExcluded(new Set());
    setCurrent(null);
    setMessage(`${replacement ? 'Replaced' : 'Deleted'} ${count(chosenCount, 'match', 'matches')} in ${count(scenes, 'scene')}.`);
  };

  const undo = () => {
    const { editedSince } = undoLastReplace();
    setMessage(
      editedSince > 0
        ? `${count(editedSince, 'scene')} changed after the replace and stayed as ${editedSince === 1 ? 'it is' : 'they are'}. The rest is back as before.`
        : 'The replace was undone.',
    );
  };

  return (
    <div
      data-find-replace
      className="flex min-h-full flex-col gap-3"
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return;
        e.stopPropagation();
        onClose();
      }}
    >
      <div ref={findRef}>
        <Field label="Find">
          <TextInput value={query} onChange={(e) => search(() => setQuery(e.target.value))} onKeyDown={onFindKeyDown} spellCheck={false} />
        </Field>
      </div>
      <Field label="Replace with">
        <TextInput
          value={replacement}
          onChange={(e) => {
            setReplacement(e.target.value);
            setMessage(null);
          }}
          spellCheck={false}
        />
      </Field>
      <div className="flex flex-wrap gap-x-4 gap-y-1.5">
        <Checkbox checked={matchCase} onChange={(v) => search(() => setMatchCase(v))}>
          Match case
        </Checkbox>
        <Checkbox
          checked={mathOnly}
          onChange={(v) => search(() => setMathOnly(v))}
          title="Only inside $…$ and in matrix entries"
        >
          Only in math
        </Checkbox>
      </div>

      <div className="flex items-center gap-2">
        <Button variant="primary" disabled={chosenCount === 0 || sameText} onClick={replace}>
          {replacement || chosenCount === 0
            ? `Replace ${chosenCount || ''}`.trim()
            : `Delete ${count(chosenCount, 'match', 'matches')}`}
        </Button>
        {canUndo && (
          <Button onClick={undo} title="Bring back the text of every scene the last replace changed">
            Undo replace
          </Button>
        )}
        <span className="ml-auto text-meta text-chalk-faint tabular-nums">
          {query && total > 0 ? `${count(total, 'match', 'matches')} in ${count(sceneCount, 'scene')}` : ''}
        </span>
      </div>
      <p role="status" className={cx('m-0 text-ctl text-chalk-dim', !message && 'sr-only')}>
        {message}
      </p>

      {query === '' ? (
        <p className="m-0 text-ctl text-chalk-faint">
          Searches text lines, matrices and labels in every scene. Write LaTeX commands with their backslash, like \alpha.
        </p>
      ) : total === 0 ? (
        !message && (
          <p className="m-0 text-ctl text-chalk-faint">
            Nothing found. {/^[A-Za-z]+$/.test(query) ? `For the LaTeX command, search for \\${query}.` : 'Check the spelling, or turn off Match case.'}
          </p>
        )
      ) : null}

      <div className="flex flex-col gap-3">
        {sceneIds.map((sceneId) => {
          const own = hits.slice(0, MAX_ROWS).filter((h) => h.sceneId === sceneId);
          if (own.length === 0) return null;
          return (
            <section key={sceneId} className="flex flex-col gap-px">
              <SectionLabel className="pb-1">
                <span dir="auto">{sceneNames[sceneId] ?? 'Scene'}</span>
              </SectionLabel>
              {own.map((hit) => {
                const item = itemOf(hit);
                const dir = hit.field.isMath ? 'ltr' : item?.kind === 'textLine' ? (item.baseDir ?? 'rtl') : 'auto';
                const after = replacement && !sameText ? replaceSpans(hit.field.value, hit.matches, replacement) : null;
                const breaksMath =
                  after && !hit.field.isMath && mathSpans(hit.field.value).balanced && !mathSpans(after.text).balanced;
                return (
                  <div
                    key={hit.id}
                    id={`find-${hit.id}`}
                    className={cx(
                      'flex items-start gap-2 rounded-[4px] px-1.5 py-1.5',
                      hit.id === current ? 'bg-raised ring-1 ring-highlight/45 ring-inset' : 'hover:bg-raised',
                    )}
                  >
                    <Checkbox
                      className="pt-0.5"
                      aria-label="Replace here"
                      checked={!excluded.has(hit.id)}
                      onChange={(on) => {
                        const next = new Set(excluded);
                        if (on) next.delete(hit.id);
                        else next.add(hit.id);
                        setExcluded(next);
                      }}
                    >
                      {null}
                    </Checkbox>
                    <button
                      type="button"
                      title="Show it on the stage"
                      onClick={() => goTo(hit)}
                      className={cx('flex min-w-0 flex-1 flex-col gap-0.5 rounded-ctl text-left text-ctl', focusRing)}
                    >
                      <span className="flex items-center gap-1.5 text-meta text-chalk-faint">
                        {item && <KindSwatch kind={item.kind} size="sm" />}
                        {hit.field.label}
                      </span>
                      <Snippet text={hit.field.value} spans={hit.matches} dir={dir} tone={after ? 'old' : 'new'} />
                      {after && <Snippet text={after.text} spans={after.spans} dir={dir} tone="new" />}
                      {breaksMath && <span className="text-meta text-warn">A $ would be left without its partner.</span>}
                    </button>
                  </div>
                );
              })}
            </section>
          );
        })}
        {hits.length > MAX_ROWS && (
          <p className="m-0 text-meta text-chalk-faint">
            {count(hits.length - MAX_ROWS, 'more place', 'more places')} not listed. Replace changes them too.
          </p>
        )}
      </div>
    </div>
  );
}
