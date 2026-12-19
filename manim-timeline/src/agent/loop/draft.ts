import type { AudioTrackItem, FrameDef, ItemId, MeasureResult, SceneDefaults, SceneItem, TextLineItem } from '@/types/scene';
import { textMeasureIssue, textMeasureSourceKey, withoutTextMeasure } from '@/lib/textMeasure';
import type { AgentAction } from '../types';
import { validateAgentResponse, virtualStateAfter } from '../validate';
import { resolveCameraRequests } from '../cameraRequests';
import { framesAfterActions, planFrameEdits } from '../frameEdits';

/** Scene snapshot the loop works against (frozen at request time). */
export interface DraftBase {
  items: Map<ItemId, SceneItem>;
  frames: FrameDef[];
  startFrameId: ItemId | null;
  activeFrameId: ItemId | null;
  defaults: SceneDefaults;
  audioItems: AudioTrackItem[];
  currentTimeSec: number;
}

export type ProposeResult =
  | { ok: true; added: AgentAction[]; warnings: string[] }
  | { ok: false; errors: string[] };

/** Measures one text line with the measure server (null when it could not be measured). */
export type MeasureText = (item: TextLineItem) => Promise<MeasureResult | null>;

/**
 * A text line of the virtual scene with the geometry inspect may use: a provably stale measure
 * (`textMeasureIssue`) is dropped first, then a draft measurement of the same source is filled in.
 * A draft result replaces the measure and both box sets and drops any older preview picture.
 */
function withDraftMeasure(item: TextLineItem, measures: ReadonlyMap<string, MeasureResult | null>): TextLineItem {
  const line = textMeasureIssue(item) ? withoutTextMeasure(item) : item;
  if (line.measure) return line;
  const key = textMeasureSourceKey(line);
  const measure = measures.get(key);
  if (!measure) return line;
  return {
    ...line,
    measure: { ...measure, measureKey: key },
    segmentMeasures: measure.segmentMeasures,
    mathChildMeasures: measure.mathChildMeasures,
    previewDataUrl: null,
    measureError: null,
  };
}

/**
 * The Copilot's working draft for one turn: an ordered action list that always validates as a
 * whole against the base scene. A failed proposal leaves the draft unchanged.
 */
export class DraftSession {
  readonly base: DraftBase;
  private raw: unknown[] = [];
  private normalized: AgentAction[] = [];
  private lastWarnings: string[] = [];
  /** Measures of draft text lines, by `textMeasureSourceKey`. Kept across proposals and resets. */
  private measures = new Map<string, MeasureResult | null>();

  constructor(base: DraftBase) {
    this.base = base;
  }

  get actions(): AgentAction[] {
    return this.normalized;
  }

  get warnings(): string[] {
    return this.lastWarnings;
  }

  /**
   * Items as they would be after the draft. Text lines carry only geometry that matches their
   * source (see `withDraftMeasure`); the base snapshot is never changed.
   */
  scene(): Map<ItemId, SceneItem> {
    const scene = virtualStateAfter(this.base.items, this.base.audioItems, this.normalized, this.base.defaults).items;
    for (const [id, item] of scene) {
      if (item.kind !== 'textLine') continue;
      const line = withDraftMeasure(item, this.measures);
      if (line !== item) scene.set(id, line);
    }
    return scene;
  }

  /** Camera-grid frames as they would be after the draft (FRAME actions add or rename them). */
  frames(): FrameDef[] {
    return framesAfterActions(this.base.frames, this.normalized);
  }

  /** Narration tracks as they would be after the draft (TIMELINE edits move them). */
  audio(): AudioTrackItem[] {
    return virtualStateAfter(this.base.items, this.base.audioItems, this.normalized, this.base.defaults).audio;
  }

  /**
   * Measure the draft's text lines that have no measure yet (new lines, changed source), so
   * positions and sizes are real. Returns how many still have none.
   */
  async measureText(measure: MeasureText): Promise<number> {
    const pending = new Map<string, TextLineItem>();
    for (const item of this.scene().values()) {
      if (item.kind !== 'textLine' || item.measure || !item.raw.trim()) continue;
      const key = textMeasureSourceKey(item);
      if (!this.measures.has(key)) pending.set(key, item);
    }
    await Promise.all(
      [...pending].map(async ([key, item]) => {
        let result: MeasureResult | null = null;
        try {
          result = await measure(item);
        } catch {
          result = null;
        }
        this.measures.set(key, result);
      }),
    );
    let unmeasured = 0;
    for (const item of this.scene().values()) if (item.kind === 'textLine' && !item.measure) unmeasured += 1;
    return unmeasured;
  }

  propose(rawActions: unknown[]): ProposeResult {
    const candidate = [...this.raw, ...rawActions];
    // Camera moves may target frames added in this draft; the validator reports bad FRAME edits.
    const plannedFrames = planFrameEdits(candidate, this.base.frames, {
      activeFrameId: this.base.activeFrameId,
      isItemId: (id) => this.base.items.has(id),
    }).frames;
    const resolved = resolveCameraRequests(
      { reply: 'draft', actions: structuredClone(candidate) },
      {
        currentTimeSec: this.base.currentTimeSec,
        items: this.base.items,
        frames: plannedFrames,
        startFrameId: this.base.startFrameId,
        activeFrameId: this.base.activeFrameId,
      },
    ) as { reply: string; actions: unknown[] };
    if (resolved.reply !== 'draft') return { ok: false, errors: [resolved.reply] };
    const result = validateAgentResponse(resolved, this.base.items, {
      frameIds: this.base.frames.map((f) => f.id),
      frames: this.base.frames,
      activeFrameId: this.base.activeFrameId,
      startFrameId: this.base.startFrameId,
    }, { allowStyleAfterCreate: true, audioItems: this.base.audioItems });
    if (!result.ok) {
      const offset = this.raw.length;
      return {
        ok: false,
        errors: offset
          ? [`The draft already holds ${offset} action(s) (actions[0..${offset - 1}]); your new actions start at actions[${offset}].`, ...result.errors]
          : result.errors,
      };
    }
    const before = this.normalized.length;
    this.raw = candidate;
    this.normalized = result.response.actions;
    this.lastWarnings = result.warnings;
    return { ok: true, added: this.normalized.slice(before), warnings: result.warnings };
  }

  reset(): void {
    this.raw = [];
    this.normalized = [];
    this.lastWarnings = [];
  }
}
