import { useMemo, useState } from 'react';
import { Button, Select } from '@/components/ui';
import { computeSceneDurationSec } from '@/codegen/manimExporter';
import { triggerFileDownload } from '@/codegen/scriptExport';
import {
  buildProjectSubtitles,
  buildSceneSubtitles,
  formatSubtitles,
  type SubtitleCue,
  type SubtitleFormat,
} from '@/codegen/subtitles';
import { safeSceneClassName } from '@/lib/pythonIdent';
import { useProjectScenesStore } from '@/store/useProjectScenesStore';
import { useSceneStore } from '@/store/useSceneStore';

function cueTime(sec: number): string {
  const tenths = Math.round(sec * 10);
  return `${Math.floor(tenths / 600)}:${((tenths % 600) / 10).toFixed(1).padStart(4, '0')}`;
}

/** Export panel: subtitle files from the narration's word times, for this scene or the whole project. */
export default function SubtitlesSection() {
  const audioItems = useSceneStore((s) => s.audioItems);
  const sceneName = useSceneStore((s) => s.defaults.sceneName);
  const setCurrentTime = useSceneStore((s) => s.setCurrentTime);
  const sceneCount = useProjectScenesStore((s) => s.sceneIds.length);
  const [format, setFormat] = useState<SubtitleFormat>('srt');
  const [projectEmpty, setProjectEmpty] = useState(false);
  const subtitles = useMemo(() => buildSceneSubtitles(audioItems), [audioItems]);
  const { cues, estimatedClips, silentClips } = subtitles;

  const download = (list: readonly SubtitleCue[], name: string) => {
    const type = format === 'srt' ? 'application/x-subrip' : 'text/vtt';
    triggerFileDownload(
      new Blob([formatSubtitles(list, format)], { type: `${type};charset=utf-8` }),
      `${name}.${format}`,
    );
  };

  const downloadProject = () => {
    const file = useProjectScenesStore.getState().toMultiSceneProjectFile();
    const all = buildProjectSubtitles(
      file.scenes.map((sc) => ({
        audioItems: sc.audioItems ?? [],
        durationSec: computeSceneDurationSec(sc.items ?? [], {
          audioItems: sc.audioItems,
          frames: sc.frames,
          startFrameId: sc.startFrameId,
        }),
      })),
    );
    setProjectEmpty(all.cues.length === 0);
    if (all.cues.length > 0) download(all.cues, 'full_project');
  };

  return (
    <div className="rounded-ctl border border-rule bg-ink/50 p-3 flex flex-col gap-2">
      <h4 className="text-ctl font-semibold text-chalk">Subtitles</h4>
      <p className="text-meta text-chalk-faint leading-relaxed">
        Made from the words in your narration. The file has the same name as the video, so a player that finds both
        in one folder shows them together.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Select
          aria-label="Subtitle file type"
          size="sm"
          value={format}
          onChange={(e) => setFormat(e.target.value as SubtitleFormat)}
        >
          <option value="srt">SRT (YouTube, players)</option>
          <option value="vtt">VTT (web pages)</option>
        </Select>
        <Button size="sm" disabled={cues.length === 0} onClick={() => download(cues, safeSceneClassName(sceneName ?? ''))}>
          Download this scene
        </Button>
        {sceneCount > 1 && (
          <Button size="sm" onClick={downloadProject}>
            Download all scenes
          </Button>
        )}
      </div>
      {projectEmpty && (
        <p className="text-meta text-warn" role="alert">
          No scene has narration with words yet.
        </p>
      )}
      {cues.length === 0 && (
        <p className="text-meta text-chalk-faint">
          This scene has no narration with words. Record, upload or generate narration first.
        </p>
      )}
      {cues.length > 0 && silentClips > 0 && (
        <p className="text-meta text-warn">
          {silentClips === 1 ? 'One narration clip has' : `${silentClips} narration clips have`} no words and no script,
          so {silentClips === 1 ? 'it gets' : 'they get'} no subtitles.
        </p>
      )}
      {estimatedClips > 0 && (
        <p className="text-meta text-warn">
          {estimatedClips === 1 ? 'One narration clip has' : `${estimatedClips} narration clips have`} a script but no
          word times, so {estimatedClips === 1 ? 'its' : 'their'} subtitle times are estimated.
        </p>
      )}
      {cues.length > 0 && (
        <ol aria-label="Subtitles in this scene" className="max-h-44 overflow-auto rounded-ctl bg-panel py-1">
          {cues.map((cue, i) => (
            <li key={i}>
              <button
                type="button"
                title="Move the playhead here"
                onClick={() => setCurrentTime(cue.start)}
                className="flex w-full items-baseline gap-2 px-2 py-1 text-start text-ctl text-chalk hover:bg-raised focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-highlight"
              >
                <span className="w-10 shrink-0 text-meta tabular-nums text-chalk-faint">{cueTime(cue.start)}</span>
                <span className="min-w-0 flex-1">
                  {cue.lines.map((line, n) => (
                    <span key={n} dir="auto" className="block">
                      {line}
                    </span>
                  ))}
                </span>
              </button>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
