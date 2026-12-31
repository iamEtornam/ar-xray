import { describe, expect, it } from 'vitest';
import {
  computeViewportMap,
  cornersToPixelRect,
  normRectToPixel,
  pixelRectToNorm,
  videoNormToView,
} from './coordinateMap';
import { computePinchRatio, getDeleteButtonCenter, WindowManager } from '../interaction/windowManager';
import type { Landmark3D, TrackedHand } from '../types';

function makeHand(thumb: Landmark3D, index: Landmark3D, palmWidth = 0.2): TrackedHand {
  const landmarks: Landmark3D[] = Array.from({ length: 21 }, () => ({ x: 0.5, y: 0.5, z: 0 }));
  landmarks[4] = thumb;
  landmarks[8] = index;
  landmarks[5] = { x: 0.5 - palmWidth / 2, y: 0.5, z: 0 };
  landmarks[17] = { x: 0.5 + palmWidth / 2, y: 0.5, z: 0 };
  return { handedness: 'Right', landmarks, worldLandmarks: landmarks, timestamp: 1 };
}

describe('coordinateMap', () => {
  it('applies cover-crop and selfie mirroring exactly once', () => {
    const map = computeViewportMap(1280, 720, 800, 800, 2, true);
    expect(map.scale).toBeCloseTo(800 / 720, 5);
    expect(map.offsetX).toBeLessThan(0);

    // Left edge in unmirrored video maps to right side when mirrored
    const leftEdge = videoNormToView(0.2, 0.5, map);
    const rightEdge = videoNormToView(0.8, 0.5, map);
    expect(leftEdge.x).toBeGreaterThan(rightEdge.x);
    expect(leftEdge.y).toBeCloseTo(400, 3);
    expect(rightEdge.y).toBeCloseTo(400, 3);
  });

  it('normalizes all four drag directions identically', () => {
    const a = { x: 100, y: 200 };
    const b = { x: 350, y: 420 };
    const r1 = cornersToPixelRect(a, b, 1000, 800);
    const r2 = cornersToPixelRect(b, a, 1000, 800);
    const r3 = cornersToPixelRect({ x: b.x, y: a.y }, { x: a.x, y: b.y }, 1000, 800);
    const r4 = cornersToPixelRect({ x: a.x, y: b.y }, { x: b.x, y: a.y }, 1000, 800);

    expect(r1).toEqual({ x: 100, y: 200, w: 250, h: 220 });
    expect(r2).toEqual(r1);
    expect(r3).toEqual(r1);
    expect(r4).toEqual(r1);
  });

  it('preserves proportional window position across resizes', () => {
    const map1 = computeViewportMap(1280, 720, 1280, 720, 1, true);
    const map2 = computeViewportMap(1280, 720, 640, 360, 2, true);
    const norm = pixelRectToNorm({ x: 320, y: 180, w: 640, h: 360 }, map1);
    const resized = normRectToPixel(norm, map2);
    expect(resized).toEqual({ x: 160, y: 90, w: 320, h: 180 });
  });
});

describe('WindowManager', () => {
  const map = computeViewportMap(1280, 720, 1280, 720, 1, false);

  it('starts with one default horizontal window and supports undo/clear/reset', () => {
    const wm = new WindowManager();
    expect(wm.count).toBe(1);
    wm.startPointerDrag(1, { x: 100, y: 100 });
    wm.endPointerDrag(1, { x: 300, y: 220 }, map);
    expect(wm.count).toBe(2);
    wm.undo();
    expect(wm.count).toBe(1);
    wm.clear();
    expect(wm.count).toBe(0);
    wm.reset();
    expect(wm.count).toBe(1);
  });

  it('discards tiny accidental rectangles', () => {
    const wm = new WindowManager({ minSizePx: 32 });
    wm.startPointerDrag(1, { x: 100, y: 100 });
    const committed = wm.endPointerDrag(1, { x: 112, y: 115 }, map);
    expect(committed).toBe(false);
    expect(wm.count).toBe(1);
  });

  it('supports pinch start/release hysteresis and cancels on tracking loss', () => {
    const wm = new WindowManager({ pinchStartRatio: 0.38, pinchReleaseRatio: 0.54, minSizePx: 30 });
    // Normalized distance = 0.04 / 0.2 = 0.20 (< 0.38 -> enter)
    const pinched = makeHand({ x: 0.20, y: 0.20, z: 0 }, { x: 0.24, y: 0.20, z: 0 }, 0.2);
    expect(computePinchRatio(pinched)).toBeCloseTo(0.2, 3);
    wm.updatePinch([pinched], map);
    expect(wm.activePreview).not.toBeNull();

    // Hysteresis zone: 0.09 / 0.2 = 0.45 (between 0.38 and 0.54 -> stays dragging)
    const moved = makeHand({ x: 0.50, y: 0.50, z: 0 }, { x: 0.59, y: 0.50, z: 0 }, 0.2);
    wm.updatePinch([moved], map);
    expect(wm.activePreview).not.toBeNull();
    expect(wm.count).toBe(1);

    // Tracking loss cancels unfinished rectangle without committing
    wm.updatePinch([], map);
    expect(wm.activePreview).toBeNull();
    expect(wm.count).toBe(1);

    // Full pinch -> drag -> release commits window
    wm.updatePinch([pinched], map);
    const released = makeHand({ x: 0.50, y: 0.50, z: 0 }, { x: 0.64, y: 0.50, z: 0 }, 0.2);
    wm.updatePinch([released], map);
    expect(wm.activePreview).toBeNull();
    expect(wm.count).toBe(2);
  });

  it('supports selecting, moving, resizing from corners/edges, deleting, and undo', () => {
    const wm = new WindowManager({ minSizePx: 40 });
    const orig = wm.getPixelRects(map)[0];

    // Move interior by (+50, +30)
    const cx = orig.x + orig.w * 0.5;
    const cy = orig.y + orig.h * 0.5;
    expect(wm.startPointerDrag(1, { x: cx, y: cy }, map)).toBe('grabbing');
    wm.movePointerDrag(1, { x: cx + 50, y: cy + 30 }, map);
    wm.endPointerDrag(1, { x: cx + 50, y: cy + 30 }, map);

    const moved = wm.getPixelRects(map)[0];
    expect(moved.x).toBeCloseTo(orig.x + 50, 1);
    expect(moved.y).toBeCloseTo(orig.y + 30, 1);
    expect(moved.w).toBeCloseTo(orig.w, 1);

    // Resize SE corner by (+40, +25)
    expect(wm.startPointerDrag(2, { x: moved.x + moved.w, y: moved.y + moved.h }, map)).toBe('nwse-resize');
    wm.movePointerDrag(2, { x: moved.x + moved.w + 40, y: moved.y + moved.h + 25 }, map);
    wm.endPointerDrag(2, { x: moved.x + moved.w + 40, y: moved.y + moved.h + 25 }, map);

    const resized = wm.getPixelRects(map)[0];
    expect(resized.w).toBeCloseTo(moved.w + 40, 1);
    expect(resized.h).toBeCloseTo(moved.h + 25, 1);

    // Delete via top-right badge click
    const del = getDeleteButtonCenter(resized, map.viewW, map.viewH);
    wm.startPointerDrag(3, del, map);
    expect(wm.count).toBe(0);

    // Undo restores resized window, then moved window, then original window
    wm.undo();
    expect(wm.count).toBe(1);
    expect(wm.getPixelRects(map)[0].w).toBeCloseTo(resized.w, 1);
    wm.undo();
    expect(wm.getPixelRects(map)[0].w).toBeCloseTo(moved.w, 1);
    wm.undo();
    expect(wm.getPixelRects(map)[0].x).toBeCloseTo(orig.x, 1);
  });
});
