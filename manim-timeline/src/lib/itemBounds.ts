import { matrixGeometry } from '@/lib/matrix';
import { shapeLocalBounds, shapeOutlinePoints, usesPoints } from '@/lib/shapeGeometry';
import { measuredInkBox, type SnapBox } from '@/lib/textSnap';
import type { SceneItem, ShapeItem } from '@/types/scene';

/** The shape's outline (or the corners of its box), scaled, before rotation and placement. */
function shapeExtentPoints(item: ShapeItem): { x: number; y: number }[] {
  const outline = usesPoints(item) ? item.points : shapeOutlinePoints(item);
  if (outline) return outline.map((p) => ({ x: p.x * item.scale, y: p.y * item.scale }));
  if (item.shapeType === 'line' || item.shapeType === 'arrow' || item.shapeType === 'doubleArrow') {
    return [
      { x: (-item.endX * item.scale) / 2, y: (item.endY * item.scale) / 2 },
      { x: (item.endX * item.scale) / 2, y: (-item.endY * item.scale) / 2 },
    ];
  }
  const b = shapeLocalBounds(item);
  const hw = ((b.right - b.left) / 2) * item.scale;
  const hh = ((b.top - b.bottom) / 2) * item.scale;
  return [{ x: -hw, y: -hh }, { x: -hw, y: hh }, { x: hw, y: -hh }, { x: hw, y: hh }];
}

/**
 * Visible box of an object placed at (x, y), for snapping and aligning: text and matrices by their
 * measured ink, axes by their plotting area, images and shapes with their rotation. Null for text
 * that is not measured yet and for kinds without a box of their own.
 */
export function itemBoundsAt(item: SceneItem, x: number, y: number): SnapBox | null {
  switch (item.kind) {
    case 'textLine':
      return measuredInkBox(item.id, x, y, item.measure, item.scale);
    case 'matrix':
      return measuredInkBox(item.id, x, y, matrixGeometry(item), item.scale);
    case 'axes': {
      const w = (item.xRange[1] - item.xRange[0]) * item.scaleX;
      const h = (item.yRange[1] - item.yRange[0]) * item.scaleY;
      return { id: item.id, left: x - w / 2, right: x + w / 2, bottom: y - h / 2, top: y + h / 2 };
    }
    case 'image': {
      const w = item.width * item.scale;
      const h = item.height * item.scale;
      const a = (item.rotationDeg * Math.PI) / 180;
      const hw = (Math.abs(w * Math.cos(a)) + Math.abs(h * Math.sin(a))) / 2;
      const hh = (Math.abs(w * Math.sin(a)) + Math.abs(h * Math.cos(a))) / 2;
      return { id: item.id, left: x - hw, right: x + hw, bottom: y - hh, top: y + hh };
    }
    case 'shape': {
      const a = (item.rotationDeg * Math.PI) / 180;
      const pts = shapeExtentPoints(item).map((p) => ({
        x: x + p.x * Math.cos(a) - p.y * Math.sin(a),
        y: y + p.x * Math.sin(a) + p.y * Math.cos(a),
      }));
      if (pts.length === 0) return null;
      return {
        id: item.id,
        left: Math.min(...pts.map((p) => p.x)),
        right: Math.max(...pts.map((p) => p.x)),
        bottom: Math.min(...pts.map((p) => p.y)),
        top: Math.max(...pts.map((p) => p.y)),
      };
    }
    default:
      return null;
  }
}
