import { useMemo } from 'react';
import { Button, Checkbox, Select } from '@/components/ui';
import { useSceneFingerprints } from '@/hooks/useSceneFingerprints';
import { cx } from '@/lib/cx';
import { useProjectRenderStore, isCurrentVideo, type SceneRunState } from '@/store/useProjectRenderStore';
import { useProjectScenesStore } from '@/store/useProjectScenesStore';
import { RENDER_QUALITIES } from './renderQualities';
import RenderProgressBar from './RenderProgressBar';

const RUN_STATE_TEXT: Record<SceneRunState, string> = {
  waiting: 'Waiting',
  reused: 'Unchanged, reused',
  rendering: 'Rendering…',
  done: 'Done',
};

/** Export panel: one MP4 of all scenes, rendering only the scenes that changed. */
export default function ProjectVideoSection({ blocked }: { blocked: string | null }) {
  const sceneIds = useProjectScenesStore((s) => s.sceneIds);
  const names = useProjectScenesStore((s) => s.sceneTabNames);
  const { quality, renderUnchanged, videos, run, outcome, setQuality, setRenderUnchanged, start, stop } =
    useProjectRenderStore();
  const fingerprints = useSceneFingerprints(true);

  const current = useMemo(
    () => new Set(sceneIds.filter((id) => isCurrentVideo(videos[id], fingerprints[id] ?? '', quality))),
    [sceneIds, videos, fingerprints, quality],
  );
  const reuse = renderUnchanged ? 0 : current.size;
  const toRender = sceneIds.length - reuse;

  const stateText = (id: string): string => {
    if (run) return RUN_STATE_TEXT[run.scenes[id] ?? 'waiting'];
    if (current.has(id) && !renderUnchanged) return 'Unchanged, will be reused';
    return videos[id] && !current.has(id) && videos[id].quality === quality ? 'Changed, will render' : 'Will render';
  };

  return (
    <div className="rounded-ctl border border-rule bg-ink/50 p-3 flex flex-col gap-2">
      <h4 className="text-ctl font-semibold text-chalk">Project video</h4>
      <p className="text-meta text-chalk-faint leading-relaxed">
        All scenes in tab order, joined into one MP4. A scene that has not changed since its last render in this
        session is reused.
      </p>
      <ol aria-label="Scenes in the project video" className="max-h-44 overflow-auto rounded-ctl bg-panel py-1">
        {sceneIds.map((id, i) => {
          const ready = run ? run.scenes[id] === 'done' || run.scenes[id] === 'reused' : current.has(id) && !renderUnchanged;
          return (
            <li key={id} className="flex items-baseline gap-2 px-2 py-1 text-ctl text-chalk">
              <span className="w-5 shrink-0 text-meta tabular-nums text-chalk-faint">{i + 1}</span>
              <span className="min-w-0 flex-1 truncate">
                <bdi>{names[id] ?? 'Scene'}</bdi>
              </span>
              <span className={cx('shrink-0 text-meta', ready ? 'text-chalk-faint' : 'text-chalk-dim')}>
                {ready && <span aria-hidden="true">✓ </span>}
                {stateText(id)}
              </span>
            </li>
          );
        })}
      </ol>
      {run ? (
        <>
          <RenderProgressBar progress={run} />
          <Button size="sm" danger className="self-start" onClick={stop}>
            Stop
          </Button>
        </>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <Select
              size="sm"
              aria-label="Project video quality"
              value={quality}
              onChange={(e) => setQuality(e.target.value)}
            >
              {RENDER_QUALITIES.map((q) => (
                <option key={q.value} value={q.value}>
                  {q.label}
                </option>
              ))}
            </Select>
            <Button size="sm" disabled={!!blocked} title={blocked ?? undefined} onClick={() => void start()}>
              {toRender === 0
                ? 'Download project video'
                : reuse > 0
                  ? `Render ${toRender} ${toRender === 1 ? 'scene' : 'scenes'} and join`
                  : 'Render project video'}
            </Button>
          </div>
          {current.size > 0 && (
            <Checkbox checked={renderUnchanged} onChange={setRenderUnchanged}>
              Render unchanged scenes again too
            </Checkbox>
          )}
        </>
      )}
      {outcome && !run && (
        <p
          role={outcome.kind === 'failed' ? 'alert' : 'status'}
          className={cx(
            'text-meta whitespace-pre-wrap break-words max-h-24 overflow-auto',
            outcome.kind === 'failed' ? 'text-danger' : 'text-chalk-dim',
          )}
        >
          {outcome.message}
          {outcome.kind === 'failed' && current.size > 0 && '\nThe finished scenes are kept for the next time.'}
        </p>
      )}
      {outcome?.log && !run && (
        <details className="text-meta text-chalk-dim">
          <summary className="cursor-pointer select-none">Full message from Manim</summary>
          <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap break-words rounded-ctl bg-panel p-2 font-mono">
            {outcome.log}
          </pre>
        </details>
      )}
    </div>
  );
}
