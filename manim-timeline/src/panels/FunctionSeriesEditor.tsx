import { useCallback, useState } from 'react';
import { useSceneStore } from '@/store/useSceneStore';
import type {
  GraphFunctionSeriesItem,
  FunctionLineStyle,
  FunctionSeriesMode,
  FunctionSeriesDefaults,
  FunctionSeriesDisplayMode,
} from '@/types/scene';
import {
  functionSeriesIndices,
  functionSeriesHasErrors,
  resolveFunctionSeriesDisplayMode,
} from '@/types/scene';
import NumberInput from '@/components/NumberInput';
import ColorPicker from '@/components/ColorPicker';
import AxesIdSelect from './AxesIdSelect';
import AudioBindingSelect from './AudioBindingSelect';
import FunctionSeriesIndividualPanel from './FunctionSeriesIndividualPanel';
import PropertyTabs from './PropertyTabs';
import VisibleAtSceneStartRow from './VisibleAtSceneStartRow';
import MathExpressionEditor from './MathExpressionEditor';
import { SERIES_NX_PROFILE } from './mathExpressionPresets';

interface FunctionSeriesEditorProps {
  item: GraphFunctionSeriesItem;
}

const LINE_STYLES: FunctionLineStyle[] = ['solid', 'dashed', 'dotted'];

export default function FunctionSeriesEditor({
  item,
}: FunctionSeriesEditorProps) {
  const updateItem = useSceneStore((s) => s.updateItem);
  const setItemAudioBinding = useSceneStore((s) => s.setItemAudioBinding);
  const axesForSeries = useSceneStore((s) => s.items.get(item.axesId));

  const [individualOpen, setIndividualOpen] = useState(false);
  const [focusedN, setFocusedN] = useState<number | null>(null);

  const set = useCallback(
    (patch: Partial<GraphFunctionSeriesItem>) => updateItem(item.id, patch),
    [item.id, updateItem],
  );

  const patchDefaults = useCallback(
    (patch: Partial<FunctionSeriesDefaults>) =>
      set({ defaults: { ...item.defaults, ...patch } }),
    [item.defaults, set],
  );

  const customXDomain = item.xDomain != null;
  const [dxLo, dxHi] = item.xDomain ?? [0, 1];

  const enableCustomXDomain = () => {
    if (axesForSeries?.kind === 'axes') {
      const [a, b] = axesForSeries.xRange;
      set({ xDomain: [Math.min(a, b), Math.max(a, b)] });
    } else {
      set({ xDomain: [-1, 1] });
    }
  };

  const indices = functionSeriesIndices(item);
  const hasErrors = functionSeriesHasErrors(item);
  const displayMode = resolveFunctionSeriesDisplayMode(item);

  const setDisplayMode = (next: FunctionSeriesDisplayMode) => {
    if (next === displayMode) return;
    if (next === 'partialSum' && item.mode === 'accumulation') {
      set({
        displayMode: next,
        mode: 'replacement',
        visibleAtSceneStart: undefined,
      });
    } else {
      set({ displayMode: next });
    }
  };
  const perNErrorEntries = item.perNErrors
    ? Object.entries(item.perNErrors).filter(([, v]) => v)
    : [];

  const openIndividualFor = (n: number | null) => {
    setFocusedN(n);
    setIndividualOpen(true);
  };

  const baseContent = (
    <div className="flex flex-col gap-3">
      <h3 className="text-body font-semibold text-chalk">Function series</h3>

      <label className="text-ctl text-chalk-dim block">
        Clip name
        <input
          type="text"
          value={item.label}
          onChange={(e) => set({ label: e.target.value })}
          placeholder="e.g. sin family"
          className="mt-1 w-full max-w-md bg-raised border border-rule rounded-ctl px-2 py-1 text-ctl text-chalk"
        />
      </label>

      <AxesIdSelect value={item.axesId} onChange={(axesId) => set({ axesId })} />

      {hasErrors && (
        <div className="rounded-ctl border border-danger/50 bg-danger/10 px-2 py-2 text-ctl text-danger space-y-1">
          <div className="font-semibold">
            Playback of this object is disabled until errors are resolved.
          </div>
          {item.topLevelError && (
            <div className="text-danger">• {item.topLevelError}</div>
          )}
          {perNErrorEntries.length > 0 && (
            <div className="text-danger">
              {perNErrorEntries.length} per-n issue
              {perNErrorEntries.length === 1 ? '' : 's'} — open the Graph tab to review and fix.
            </div>
          )}
        </div>
      )}
    </div>
  );

  const graphContent = (
    <div className="flex flex-col gap-3">
      <MathExpressionEditor
        label="Formula f(n, x) — one curve per integer n in [n_min, n_max]"
        jsExpr={item.jsExpr}
        pyExpr={item.pyExpr}
        onChange={(p) => set({ jsExpr: p.jsExpr, pyExpr: p.pyExpr })}
        profile={SERIES_NX_PROFILE}
        dialogTitle="Function series — expression helper"
      />

      <div className="rounded-ctl border border-rule bg-ink/40 px-2 py-2 space-y-2">
        <div className="text-meta text-chalk-faint font-medium">
          Curve
        </div>
        <div
          role="radiogroup"
          aria-label="Curve geometry"
          className="inline-flex rounded-ctl border border-rule overflow-hidden text-ctl"
        >
          <button
            type="button"
            role="radio"
            aria-checked={displayMode === 'individual'}
            onClick={() => setDisplayMode('individual')}
            className={
              'px-2 py-1 font-mono transition-colors ' +
              (displayMode === 'individual'
                ? 'bg-chalk text-ink'
                : 'bg-raised text-chalk-dim hover:bg-rule')
            }
            title="Each curve is the single term f(n, x)"
          >
            f_n(x)
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={displayMode === 'partialSum'}
            onClick={() => setDisplayMode('partialSum')}
            className={
              'px-2 py-1 font-mono transition-colors ' +
              (displayMode === 'partialSum'
                ? 'bg-chalk text-ink'
                : 'bg-raised text-chalk-dim hover:bg-rule')
            }
            title="Each curve is the partial sum S_k(x) = Σ_{n=n_min}^{k} f(n, x)"
          >
            Σ f_n(x)
          </button>
        </div>
        <p className="text-meta text-chalk-faint leading-snug">
          {displayMode === 'partialSum'
            ? 'Each step draws the partial sum S_k(x) = Σ f_n(x). Pair with Replacement mode for a Taylor / Fourier–style morph between successive partial sums.'
            : 'Each step draws a single term f(n, x).'}
        </p>
      </div>

      <div className="rounded-ctl border border-rule bg-ink/40 px-2 py-2 space-y-2">
        <div className="text-meta text-chalk-faint font-medium">
          Range (integers)
        </div>
        <div className="flex items-end gap-3 flex-wrap">
          <NumberInput
            label="n min"
            value={item.nMin}
            onChange={(v) => set({ nMin: Math.trunc(v) })}
            step={1}
          />
          <NumberInput
            label="n max"
            value={item.nMax}
            onChange={(v) => set({ nMax: Math.trunc(v) })}
            step={1}
          />
          <span className="text-meta text-chalk-faint">
            {indices.length} {indices.length === 1 ? 'curve' : 'curves'}
          </span>
        </div>
        <p className="text-meta text-chalk-faint leading-snug">
          Negative integers allowed; must satisfy n_min &lt; n_max. Per-n style
          settings are retained when the range shrinks and restored on expand.
        </p>
      </div>

      <div className="rounded-ctl border border-rule bg-ink/40 px-2 py-2 space-y-2">
        <div className="text-meta text-chalk-faint font-medium">
          Playback mode
        </div>
        <label className="flex items-center gap-2 text-ctl text-chalk-dim cursor-pointer">
          <input
            type="checkbox"
            checked={item.mode === 'accumulation'}
            onChange={(e) => {
              const mode = (e.target.checked
                ? 'accumulation'
                : 'replacement') as FunctionSeriesMode;
              set({
                mode,
                ...(mode === 'replacement'
                  ? { visibleAtSceneStart: undefined }
                  : {}),
              });
            }}
            className="rounded-ctl border-rule"
          />
          Accumulation (each f_n is drawn and stays on screen)
        </label>
        <p className="text-meta text-chalk-faint leading-snug pl-5">
          When off (Replacement): the first curve is Created; each subsequent
          curve is ReplacementTransform&apos;d from the previous one, which
          hides it automatically at end of transform.
        </p>
        <label className="flex items-center gap-2 text-ctl text-chalk-dim cursor-pointer">
          <input
            type="checkbox"
            checked={item.showIndexLabel === true}
            onChange={(e) => set({ showIndexLabel: e.target.checked })}
            className="rounded-ctl border-rule"
          />
          Show index
        </label>
        <p className="text-meta text-chalk-faint leading-snug pl-5">
          Shows “n = k” for the latest curve, inside the top-right corner of the axes. It changes
          when each curve starts and does not change any timing.
        </p>
      </div>

      <div className="rounded-ctl border border-rule bg-ink/40 px-2 py-2 space-y-2">
        <div className="text-meta text-chalk-faint font-medium">
          Apply to all (defaults)
        </div>
        <div className="flex items-end gap-3 flex-wrap">
          <ColorPicker
            value={item.defaults.color}
            onChange={(c) => patchDefaults({ color: c })}
          />
          <NumberInput
            label="Stroke"
            value={item.defaults.strokeWidth}
            onChange={(v) => patchDefaults({ strokeWidth: Math.max(0, v) })}
            min={0}
            step={0.25}
          />
          <label className="flex items-center gap-2 text-ctl text-chalk-dim">
            <span>Line style</span>
            <select
              value={item.defaults.lineStyle}
              onChange={(e) =>
                patchDefaults({
                  lineStyle: e.target.value as FunctionLineStyle,
                })
              }
              className="bg-raised border border-rule rounded-ctl px-1.5 py-0.5 text-ctl text-chalk"
            >
              {LINE_STYLES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="flex items-end gap-3 flex-wrap">
          <NumberInput
            label="Anim (s)"
            value={item.defaults.animDuration}
            onChange={(v) =>
              patchDefaults({ animDuration: Math.max(0.01, v) })
            }
            min={0.01}
            step={0.1}
          />
          <NumberInput
            label="Wait (s)"
            value={item.defaults.waitAfter}
            onChange={(v) => patchDefaults({ waitAfter: Math.max(0, v) })}
            min={0}
            step={0.1}
          />
        </div>
        <button
          type="button"
          onClick={() => openIndividualFor(null)}
          className="mt-1 px-2 py-1 text-ctl bg-raised hover:bg-rule rounded-ctl text-chalk"
          title="Edit each curve's color / stroke / style / wait individually"
        >
          Individual curve editing…
        </button>
      </div>

      <div className="rounded-ctl border border-rule bg-ink/40 px-2 py-2 space-y-2">
        <label className="flex items-center gap-2 text-ctl text-chalk-dim cursor-pointer">
          <input
            type="checkbox"
            checked={customXDomain}
            onChange={(e) => {
              if (e.target.checked) enableCustomXDomain();
              else set({ xDomain: null });
            }}
            className="rounded-ctl border-rule"
          />
          Custom x domain (sample curves only on this interval)
        </label>
        {customXDomain && (
          <div className="flex items-end gap-3 flex-wrap pl-5">
            <NumberInput
              label="x min"
              value={dxLo}
              onChange={(v) => set({ xDomain: [v, dxHi] })}
            />
            <NumberInput
              label="x max"
              value={dxHi}
              onChange={(v) => set({ xDomain: [dxLo, v] })}
            />
          </div>
        )}
      </div>

      {hasErrors && (
        <div className="rounded-ctl border border-danger/50 bg-danger/10 px-2 py-2 text-ctl text-danger space-y-1">
          <div className="font-semibold">
            Playback of this object is disabled until errors are resolved.
          </div>
          {item.topLevelError && (
            <div className="text-danger">• {item.topLevelError}</div>
          )}
          {perNErrorEntries.length > 0 && (
            <div className="space-y-0.5">
              {perNErrorEntries.slice(0, 6).map(([n, msg]) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => openIndividualFor(Number(n))}
                  className="block text-left text-danger hover:text-danger"
                  title="Open in Individual panel"
                >
                  • n = {n}: {msg}
                </button>
              ))}
              {perNErrorEntries.length > 6 && (
                <div className="text-danger">
                  …and {perNErrorEntries.length - 6} more.
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );

  const animationContent = (
    <div className="flex flex-col gap-3">
      <VisibleAtSceneStartRow
        checked={item.visibleAtSceneStart === true}
        disabled={item.mode !== 'accumulation'}
        disabledReason="Only accumulation mode supports scene-start visibility (replacement uses animated morphs)."
        note="Shows every curve from t=0. Intro audio is not synchronized."
        onChange={(next) =>
          set(
            next
              ? { visibleAtSceneStart: true, startTime: 0 }
              : { visibleAtSceneStart: undefined },
          )
        }
      />
      <div className="flex items-end gap-3 flex-wrap">
        <NumberInput
          label="Start (s)"
          value={item.startTime}
          onChange={(v) => set({ startTime: v })}
          min={0}
          disabled={item.visibleAtSceneStart === true}
        />
        <div className="flex flex-col text-meta text-chalk-dim">
          <span className="text-meta text-chalk-faint">
            Duration (computed)
          </span>
          <span className="font-mono text-chalk-dim">
            {item.duration.toFixed(2)}s
          </span>
        </div>
        <NumberInput
          label="Layer"
          value={item.layer}
          onChange={(v) => set({ layer: Math.round(v) })}
          min={0}
          step={1}
        />
      </div>

      <AudioBindingSelect
        value={item.audioTrackId}
        currentItemId={item.id}
        onChange={(audioTrackId) => setItemAudioBinding(item.id, audioTrackId)}
      />
    </div>
  );

  return (
    <>
      <PropertyTabs
        key={item.id}
        defaultTabId="base"
        tabs={[
          { id: 'base', label: 'Base', content: baseContent },
          { id: 'graph', label: 'Graph', content: graphContent },
          { id: 'animation', label: 'Animation / Audio', content: animationContent },
        ]}
      />
      {individualOpen && (
        <FunctionSeriesIndividualPanel
          item={item}
          focusedN={focusedN}
          onClose={() => setIndividualOpen(false)}
        />
      )}
    </>
  );
}
