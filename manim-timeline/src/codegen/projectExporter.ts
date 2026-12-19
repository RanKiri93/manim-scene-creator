import { exportManimCode } from '@/codegen/manimExporter';
import type { SceneDefaults, SceneItem, AudioTrackItem, FrameDef, ItemId } from '@/types/scene';

export interface SceneExportInput {
  items: SceneItem[];
  defaults: SceneDefaults;
  frames?: FrameDef[];
  startFrameId?: ItemId;
  audioItems?: AudioTrackItem[];
}

/**
 * Concatenate multiple full-file `exportManimCode` snippets into one module:
 * merges import-style headers incrementally then appends each `class …(Scene):` body.
 */
export function combineMultiScenePythonExports(snips: string[]): string {
  if (snips.length === 0) {
    return 'from manim import *\n\nclass EmptyProject(Scene):\n    def construct(self):\n        pass\n';
  }
  const splits = snips.map((code) => {
    const idx = code.search(/\nclass\s+\w+/);
    if (idx <= 0) {
      return { head: code.trimEnd(), body: '' };
    }
    return {
      head: code.slice(0, idx).trimEnd(),
      body: code.slice(idx).trim(),
    };
  });

  // Merge whole top-level statements, not single lines: a helper whose body differs between
  // scenes (e.g. the graph-dot helpers with and without the coordinate glyphs) would otherwise
  // gain stray lines outside its function, depending on scene order.
  const merged = headBlocks(splits[0]!.head);
  for (let i = 1; i < splits.length; i++) {
    for (const block of headBlocks(splits[i]!.head)) {
      if (merged.includes(block)) continue;
      const name = definedName(block);
      const at = name ? merged.findIndex((b) => definedName(b) === name) : -1;
      if (at < 0) {
        merged.push(block);
      } else if (isLineSuperset(block, merged[at]!)) {
        // Same helper, richer variant (it does everything the kept one does): use it instead.
        merged[at] = block;
      }
      // Otherwise keep the first definition (a later one would silently replace it).
    }
  }
  // Two blank lines around functions and classes, as in a single-scene file.
  const mergedHead = merged
    .map((b, i) => (i === 0 ? b : (definedName(b) || definedName(merged[i - 1]!) ? '\n\n' : '') + b))
    .join('\n');

  const bodies = splits.map((s) => s.body).filter(Boolean).join('\n\n');
  return `${mergedHead}\n\n${bodies}\n`;
}

/** Top-level statements of a header: a line at column 0 plus its indented / blank continuation. */
function headBlocks(head: string): string[] {
  const blocks: string[][] = [];
  for (const line of head.split('\n')) {
    const top = line.trim() !== '' && !/^\s/.test(line);
    if (top || blocks.length === 0) blocks.push([line]);
    else blocks[blocks.length - 1]!.push(line);
  }
  return blocks.map((b) => b.join('\n').trimEnd()).filter((b) => b.trim() !== '');
}

/** `def name(` / `class name` defined by a top-level block, or null. */
function definedName(block: string): string | null {
  const m = /^(?:def|class)\s+(\w+)/.exec(block);
  return m ? m[1]! : null;
}

/** Every line of `small` occurs in `big` (so `big` is the same helper with additions). */
function isLineSuperset(big: string, small: string): boolean {
  const lines = new Set(big.split('\n'));
  return small.split('\n').every((l) => lines.has(l));
}

export function exportMultiSceneCombinedPython(scenes: SceneExportInput[]): string {
  const parts = scenes.map((sc) =>
    exportManimCode(sc.items, {
      fullFile: true,
      defaults: sc.defaults,
      frames: sc.frames,
      startFrameId: sc.startFrameId,
      audioItems: sc.audioItems,
    }));
  return combineMultiScenePythonExports(parts);
}
