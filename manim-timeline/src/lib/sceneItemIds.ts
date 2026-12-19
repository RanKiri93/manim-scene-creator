import type {
  AnyDiskProjectFile,
  ProjectFragmentFile,
} from '@/types/scene';
import { isMultiSceneProjectFile, isProjectFragmentFile } from '@/types/scene';

/*
 * Item IDs must be unique within one scene: the store keys items by ID, fragment import remaps by
 * ID, and the exporter names Python variables after them. A second item with the same ID silently
 * replaces the first, so files with duplicates are rejected before anything is loaded or remapped.
 * Only `SceneItem.id` values of one scene are compared (effects included); references, nested
 * data, audio clips and other scenes are not.
 */

/** Where the checked items came from, for the error message. */
export interface ItemIdContext {
  /** Scene (tab) name, when the items belong to one scene of a project. */
  sceneName?: string | null;
  /** Scene (tab) id. */
  sceneId?: string | null;
  /** What is being read, e.g. `fragment`. Defaults to a scene. */
  source?: 'scene' | 'fragment' | null;
}

/** NEL, LINE SEPARATOR and PARAGRAPH SEPARATOR: JSON leaves them raw, some readers break lines on them. */
const LINE_SEPARATORS = new RegExp(`[${String.fromCharCode(0x85, 0x2028, 0x2029)}]`, 'g');

/** Quote a value on one line: JSON-escaped, with Unicode line/paragraph separators escaped too. */
export function quoteOneLine(value: string): string {
  return JSON.stringify(value).replace(LINE_SEPARATORS, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
}

function where(context: ItemIdContext | undefined): string {
  if (context?.source === 'fragment') return ' in the imported fragment';
  const name = context?.sceneName?.trim();
  const id = context?.sceneId?.trim();
  if (name && id) return ` in scene ${quoteOneLine(name)} (id ${quoteOneLine(id)})`;
  if (name) return ` in scene ${quoteOneLine(name)}`;
  if (id) return ` in scene id ${quoteOneLine(id)}`;
  return '';
}

/**
 * Two items of one scene share an ID. The message is one line, safe in a Python comment, and
 * does not say what happens next (the caller does: "Can't open this file: …").
 */
export class DuplicateItemIdError extends Error {
  readonly itemId: string;
  /** 0-based position of the first item with this ID in the checked list. */
  readonly firstIndex: number;
  /** 0-based position of the second one. */
  readonly secondIndex: number;
  readonly sceneName: string | null;
  readonly sceneId: string | null;
  readonly source: 'scene' | 'fragment';

  constructor(itemId: string, firstIndex: number, secondIndex: number, context?: ItemIdContext) {
    // No "nothing was opened" here: the exporter reuses this message; the open dialog adds it.
    super(
      `Two items${where(context)} have the ID ${quoteOneLine(itemId)} ` +
        `(items[${firstIndex}] and items[${secondIndex}], counting from 0). Rename one of them, and check ` +
        'which one other items (exits, transforms, morphs) refer to by that ID.',
    );
    this.name = 'DuplicateItemIdError';
    this.itemId = itemId;
    this.firstIndex = firstIndex;
    this.secondIndex = secondIndex;
    this.sceneName = context?.sceneName ?? null;
    this.sceneId = context?.sceneId ?? null;
    this.source = context?.source ?? 'scene';
  }
}

/**
 * Throw {@link DuplicateItemIdError} for the first ID that occurs twice in `items` (one scene's
 * items). Items without a string ID are not compared.
 */
export function assertUniqueSceneItemIds(
  items: readonly unknown[],
  context?: ItemIdContext,
): void {
  const firstAt = new Map<string, number>();
  items.forEach((item, index) => {
    const id = item && typeof item === 'object' ? (item as { id?: unknown }).id : undefined;
    if (typeof id !== 'string') return;
    const first = firstAt.get(id);
    if (first !== undefined) throw new DuplicateItemIdError(id, first, index, context);
    firstAt.set(id, index);
  });
}

/**
 * {@link assertUniqueSceneItemIds} for every scene of a disk document: each scene of a multi-scene
 * project on its own (the same ID in two tabs is fine), a single-scene project, or a fragment.
 */
export function assertUniqueDocumentItemIds(doc: AnyDiskProjectFile | ProjectFragmentFile): void {
  if (isProjectFragmentFile(doc)) {
    assertUniqueSceneItemIds(doc.items, { source: 'fragment' });
    return;
  }
  if (isMultiSceneProjectFile(doc)) {
    for (const sc of doc.scenes) {
      assertUniqueSceneItemIds(sc.items, { sceneName: sc.name, sceneId: sc.id });
    }
    return;
  }
  if (Array.isArray(doc.items)) {
    assertUniqueSceneItemIds(doc.items, { sceneName: doc.defaults?.sceneName ?? null });
  }
}
