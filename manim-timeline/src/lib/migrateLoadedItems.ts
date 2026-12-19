import { migrateSceneItems } from '@/lib/migrateSceneItems';
import { migrateItemsFromPreV10 } from '@/lib/migrateProjectToV10';
import { migrateItemsToV11 } from '@/lib/migrateProjectToV11';
import { migrateItemsToV13 } from '@/lib/migrateProjectToV13';
import { migrateItemsToV14 } from '@/lib/migrateProjectToV14';
import {
  migrateItemsToV16,
  type PreV16SceneItem,
} from '@/lib/migrateProjectToV16';
import { migrateItemsToV17 } from '@/lib/migrateProjectToV17';
import { migrateItemsToV18 } from '@/lib/migrateProjectToV18';
import { migrateItemsToV19 } from '@/lib/migrateProjectToV19';
import { migrateItemsToV20 } from '@/lib/migrateProjectToV20';
import { migrateItemsToV21 } from '@/lib/migrateProjectToV21';
import { migrateItemsToV22 } from '@/lib/migrateProjectToV22';
import { migrateItemsToV23 } from '@/lib/migrateProjectToV23';
import { migrateItemsToV24 } from '@/lib/migrateProjectToV24';
import { migrateItemsToV25 } from '@/lib/migrateProjectToV25';
import { migrateItemsToV26 } from '@/lib/migrateProjectToV26';
import { migrateItemsToV27 } from '@/lib/migrateProjectToV27';
import { migrateItemsToV28 } from '@/lib/migrateProjectToV28';
import { migrateItemsToV29 } from '@/lib/migrateProjectToV29';
import { migrateItemsToV30 } from '@/lib/migrateProjectToV30';
import { migrateItemsToV31 } from '@/lib/migrateProjectToV31';
import { migrateItemsToV32 } from '@/lib/migrateProjectToV32';
import { migrateItemsToV33 } from '@/lib/migrateProjectToV33';
import { migrateItemsToV34 } from '@/lib/migrateProjectToV34';
import { migrateItemsToV35 } from '@/lib/migrateProjectToV35';
import { migrateItemsToV36 } from '@/lib/migrateProjectToV36';
import { migrateItemsToV40 } from '@/lib/migrateProjectToV40';
import { migrateItemsToV41 } from '@/lib/migrateProjectToV41';
import { migrateItemsToV42 } from '@/lib/migrateProjectToV42';
import { migrateItemsToV43 } from '@/lib/migrateProjectToV43';
import { migrateItemsToV44 } from '@/lib/migrateProjectToV44';
import { migrateItemsToV47 } from '@/lib/migrateProjectToV47';
import { migrateItemsToV48 } from '@/lib/migrateProjectToV48';
import { migrateItemsToV49 } from '@/lib/migrateProjectToV49';
import { assertUniqueSceneItemIds, type ItemIdContext } from '@/lib/sceneItemIds';
import { dropStaleTextMeasures } from '@/lib/textMeasure';
import type { SceneItem } from '@/types/scene';

/**
 * Run the same item migrations as full project load, up to current schema.
 * @throws DuplicateItemIdError before any migration when two items share an ID.
 */
export function migrateItemsToCurrentVersion(
  items: SceneItem[],
  fileVersion: number,
  context?: ItemIdContext,
): SceneItem[] {
  assertUniqueSceneItemIds(items, context);
  let migrated = migrateSceneItems(items as SceneItem[]);
  if (fileVersion < 10) {
    migrated = migrateItemsFromPreV10(migrated);
  }
  if (fileVersion < 11) {
    migrated = migrateItemsToV11(migrated);
  }
  if (fileVersion < 13) {
    migrated = migrateItemsToV13(migrated);
  }
  if (fileVersion < 14) {
    migrated = migrateItemsToV14(migrated);
  }
  if (fileVersion < 16) {
    migrated = migrateItemsToV16(migrated as PreV16SceneItem[]);
  }
  if (fileVersion < 17) {
    migrated = migrateItemsToV17(migrated);
  }
  if (fileVersion < 18) {
    migrated = migrateItemsToV18(migrated);
  }
  if (fileVersion < 19) {
    migrated = migrateItemsToV19(migrated);
  }
  if (fileVersion < 20) {
    migrated = migrateItemsToV20(migrated);
  }
  if (fileVersion < 21) {
    migrated = migrateItemsToV21(migrated);
  }
  if (fileVersion < 22) {
    migrated = migrateItemsToV22(migrated);
  }
  if (fileVersion < 23) {
    migrated = migrateItemsToV23(migrated);
  }
  if (fileVersion < 24) {
    migrated = migrateItemsToV24(migrated);
  }
  if (fileVersion < 25) {
    migrated = migrateItemsToV25(migrated);
  }
  if (fileVersion < 26) {
    migrated = migrateItemsToV26(migrated);
  }
  if (fileVersion < 27) {
    migrated = migrateItemsToV27(migrated);
  }
  if (fileVersion < 28) {
    migrated = migrateItemsToV28(migrated);
  }
  if (fileVersion < 29) {
    migrated = migrateItemsToV29(migrated);
  }
  if (fileVersion < 30) {
    migrated = migrateItemsToV30(migrated);
  }
  if (fileVersion < 31) {
    migrated = migrateItemsToV31(migrated);
  }
  if (fileVersion < 32) {
    migrated = migrateItemsToV32(migrated);
  }
  if (fileVersion < 33) {
    migrated = migrateItemsToV33(migrated);
  }
  if (fileVersion < 34) {
    migrated = migrateItemsToV34(migrated);
  }
  if (fileVersion < 35) {
    migrated = migrateItemsToV35(migrated);
  }
  if (fileVersion < 36) {
    migrated = migrateItemsToV36(migrated);
  }
  if (fileVersion < 40) {
    migrated = migrateItemsToV40(migrated);
  }
  if (fileVersion < 41) {
    migrated = migrateItemsToV41(migrated);
  }
  if (fileVersion < 42) {
    migrated = migrateItemsToV42(migrated);
  }
  if (fileVersion < 43) {
    migrated = migrateItemsToV43(migrated);
  }
  if (fileVersion < 44) {
    migrated = migrateItemsToV44(migrated);
  }
  if (fileVersion < 47) {
    migrated = migrateItemsToV47(migrated);
  }
  if (fileVersion < 48) {
    migrated = migrateItemsToV48(migrated);
  }
  if (fileVersion < 49) {
    migrated = migrateItemsToV49(migrated);
  }
  // Not a version step: a text cache that contradicts its source is dropped in every file,
  // including current ones, fragments and inactive scenes, so it is measured again.
  return dropStaleTextMeasures(migrated);
}
