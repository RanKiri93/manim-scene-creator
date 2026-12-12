import { describe, expect, it } from 'vitest';
import {
  createCameraMove, createFrame, createSegmentStyle, createSurroundingRect, createTextLine,
  defaultFrames, defaultSceneDefaults,
} from '@/store/factories';
import { FRAME_W } from '@/lib/constants';
import { exportManimCode } from './manimExporter';

function scene(pinned: boolean) {
  const defaults = defaultSceneDefaults();
  const { frames, startFrameId } = defaultFrames();
  const left = createFrame(-1, 0, 'Frame 2');
  const statement = createTextLine(defaults, 0);
  statement.raw = 'משפט';
  statement.segments = [createSegmentStyle('משפט', false, defaults)];
  statement.duration = 1;
  if (pinned) statement.pinnedToScreen = true;
  const box = createSurroundingRect([statement.id], 1);
  const proof = createTextLine(defaults, 3);
  proof.raw = 'הוכחה';
  proof.segments = [createSegmentStyle('הוכחה', false, defaults)];
  proof.frameId = left.id;
  const cam = createCameraMove(left.id, 2, 1);
  const code = exportManimCode([statement, box, cam, proof], {
    fullFile: true, defaults, frames: [...frames, left], startFrameId,
  });
  return code;
}

describe('pinned to screen', () => {
  it('carries pinned objects, and a box around them, with the camera', () => {
    const code = scene(true);
    expect(code).toContain('class _ScreenPins(Mobject):');
    expect(code).toContain('import numpy as np');
    const setup = code.match(/_screen_pins = _ScreenPins\(self\.camera\.frame, \[(.*)\]\)/);
    expect(setup).not.toBeNull();
    // The statement and its box, both at home on the starting frame.
    expect(setup![1]).toMatch(new RegExp(`^\\(line_\\d+, 0\\.000000, 0\\.000000, ${FRAME_W.toFixed(6).replace('.', '\\.')}\\), \\(sr_\\d+, 0\\.000000, 0\\.000000, `));
    expect(code.indexOf('_screen_pins = ')).toBeGreaterThan(code.indexOf('self.camera.frame.move_to('));
    expect(code).toContain('self.add(_screen_pins)\n');
  });

  it('emits nothing when nothing is pinned', () => {
    const code = scene(false);
    expect(code).not.toContain('_ScreenPins');
  });
});
