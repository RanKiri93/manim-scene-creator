export interface RenderProgressState {
  label: string;
  detail?: string;
  percent: number | null;
}

function clampPercent(n: number): number {
  return Math.max(0, Math.min(100, Math.round(n)));
}

export default function RenderProgressBar({ progress }: { progress: RenderProgressState }) {
  const percent = progress.percent == null ? null : clampPercent(progress.percent);
  return (
    <div className="rounded-ctl border border-rule bg-ink/70 p-2 flex flex-col gap-1">
      <div className="flex items-center gap-2 text-meta">
        <span className="text-chalk-dim flex-1">{progress.label}</span>
        <span className="text-chalk-faint tabular-nums">
          {percent == null ? 'working' : `${percent}%`}
        </span>
      </div>
      {progress.detail && (
        <p className="text-meta text-chalk-faint leading-relaxed">{progress.detail}</p>
      )}
      <div className="h-2 rounded-ctl bg-raised overflow-hidden">
        {percent == null ? (
          <div className="h-full w-1/2 rounded-ctl bg-highlight animate-pulse" />
        ) : (
          <div
            className="h-full rounded-ctl bg-highlight transition-[width] duration-300"
            style={{ width: `${percent}%` }}
          />
        )}
      </div>
    </div>
  );
}
