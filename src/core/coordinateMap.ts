import type { NormalizedRect, PixelRect, Point2D, ViewportMap } from '../types';

/**
 * Computes the single shared coordinate mapping used by the video background,
 * MediaPipe landmark projection, Three.js overlay, and scan window masks.
 *
 * Uses `object-fit: cover` semantics so the video fills the entire viewport
 * while preserving aspect ratio.
 */
export function computeViewportMap(
  videoW: number,
  videoH: number,
  viewW: number,
  viewH: number,
  dpr: number,
  mirrored: boolean
): ViewportMap {
  const safeVW = Math.max(1, videoW);
  const safeVH = Math.max(1, videoH);
  const safeW = Math.max(1, viewW);
  const safeH = Math.max(1, viewH);
  const safeDpr = Math.max(1, Math.min(3, dpr || 1));

  const scale = Math.max(safeW / safeVW, safeH / safeVH);
  const drawW = safeVW * scale;
  const drawH = safeVH * scale;
  const offsetX = (safeW - drawW) * 0.5;
  const offsetY = (safeH - drawH) * 0.5;

  return {
    videoW: safeVW,
    videoH: safeVH,
    viewW: safeW,
    viewH: safeH,
    dpr: safeDpr,
    mirrored,
    scale,
    drawW,
    drawH,
    offsetX,
    offsetY,
  };
}

/**
 * Projects a normalized video landmark (u, v in [0, 1]) into CSS viewport pixels.
 * Selfie mirroring is applied strictly ONCE here.
 */
export function videoNormToView(u: number, v: number, map: ViewportMap): Point2D {
  const mx = map.mirrored ? 1 - u : u;
  return {
    x: map.offsetX + mx * map.drawW,
    y: map.offsetY + v * map.drawH,
  };
}

/**
 * Converts a CSS viewport point into right-handed Three.js world coordinates
 * centered on the viewport (X right, Y up, Z toward camera).
 */
export function viewToWorld(x: number, y: number, z: number, map: ViewportMap): { x: number; y: number; z: number } {
  return {
    x: x - map.viewW * 0.5,
    y: map.viewH * 0.5 - y,
    z,
  };
}

/**
 * Projects a normalized video landmark directly to Three.js world space.
 * `depthScale` converts MediaPipe normalized Z into viewport-pixel depth units.
 */
export function videoNormToWorld(
  u: number,
  v: number,
  z: number,
  map: ViewportMap,
  depthScale = 1
): { x: number; y: number; z: number } {
  const p = videoNormToView(u, v, map);
  return viewToWorld(p.x, p.y, -z * map.drawW * depthScale, map);
}

/**
 * Converts a CSS pixel rectangle into a normalized viewport rectangle [0, 1].
 */
export function pixelRectToNorm(rect: PixelRect, map: ViewportMap): NormalizedRect {
  return {
    x: rect.x / map.viewW,
    y: rect.y / map.viewH,
    w: rect.w / map.viewW,
    h: rect.h / map.viewH,
  };
}

/**
 * Converts a normalized viewport rectangle [0, 1] into CSS viewport pixels.
 */
export function normRectToPixel(rect: NormalizedRect, map: ViewportMap): PixelRect {
  return {
    x: rect.x * map.viewW,
    y: rect.y * map.viewH,
    w: rect.w * map.viewW,
    h: rect.h * map.viewH,
  };
}

/**
 * Normalizes any two drag corners (supports all four drag directions)
 * and clamps the rectangle to the viewport bounds.
 */
export function cornersToPixelRect(
  a: Point2D,
  b: Point2D,
  viewW: number,
  viewH: number
): PixelRect {
  const minX = Math.max(0, Math.min(a.x, b.x));
  const minY = Math.max(0, Math.min(a.y, b.y));
  const maxX = Math.min(viewW, Math.max(a.x, b.x));
  const maxY = Math.min(viewH, Math.max(a.y, b.y));
  return {
    x: minX,
    y: minY,
    w: Math.max(0, maxX - minX),
    h: Math.max(0, maxY - minY),
  };
}

/**
 * Draws the live video element into a 2D canvas using the exact cover-crop
 * and mirroring defined by `map`. Assumes the canvas transform is already scaled by `dpr`.
 */
export function drawVideoCover(
  ctx: CanvasRenderingContext2D,
  video: HTMLVideoElement,
  map: ViewportMap
): void {
  ctx.save();
  if (map.mirrored) {
    ctx.translate(map.viewW, 0);
    ctx.scale(-1, 1);
    const mirroredOffsetX = map.viewW - map.offsetX - map.drawW;
    ctx.drawImage(video, mirroredOffsetX, map.offsetY, map.drawW, map.drawH);
  } else {
    ctx.drawImage(video, map.offsetX, map.offsetY, map.drawW, map.drawH);
  }
  ctx.restore();
}
