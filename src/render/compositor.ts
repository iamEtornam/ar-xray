import { cornersToPixelRect, drawVideoCover } from '../core/coordinateMap';
import { getDeleteButtonCenter, type ResizeHandle } from '../interaction/windowManager';
import type { PinchPreview, PixelRect, ScanWindow, TelemetryData, ViewportMap } from '../types';
import type { FaceAnchorOverlay } from './sceneRenderer';

export interface CompositeFrameInput {
  video: HTMLVideoElement;
  xrayCanvas: HTMLCanvasElement;
  windowItems: ReadonlyArray<ScanWindow>;
  windows: PixelRect[];
  selectedId: string | null;
  hoveredId: string | null;
  hoveredHandle: ResizeHandle | null;
  hoveredDelete: boolean;
  preview: PinchPreview | null;
  map: ViewportMap;
  showHud: boolean;
  faceAnchors: FaceAnchorOverlay | null;
  telemetry: TelemetryData;
}

/**
 * Composites the final AR X-ray viewport onto a single 2D canvas:
 * 1. Mirrored live webcam feed (cover-cropped via shared ViewportMap).
 * 2. Single union-clipped pass of the dark X-ray vignette + Three.js bone layer
 *    so overlapping scan windows NEVER double the glow or tint.
 * 3. Architectural window borders, ruler ticks, and L-shaped corner brackets.
 * 4. Optional subtle tracking reticle & compact telemetry readout.
 */
export class XRayCompositor {
  private readonly ctx: CanvasRenderingContext2D;
  private lastW = 0;
  private lastH = 0;
  private lastDpr = 0;

  constructor(private readonly canvas: HTMLCanvasElement) {
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Could not acquire 2D canvas context for compositor.');
    }
    this.ctx = ctx;
  }

  resize(map: ViewportMap): void {
    if (map.viewW === this.lastW && map.viewH === this.lastH && map.dpr === this.lastDpr) {
      return;
    }
    this.lastW = map.viewW;
    this.lastH = map.viewH;
    this.lastDpr = map.dpr;

    this.canvas.width = Math.round(map.viewW * map.dpr);
    this.canvas.height = Math.round(map.viewH * map.dpr);
    this.canvas.style.width = `${map.viewW}px`;
    this.canvas.style.height = `${map.viewH}px`;
  }

  render(input: CompositeFrameInput): void {
    const {
      video,
      xrayCanvas,
      windowItems,
      windows,
      selectedId,
      hoveredId,
      hoveredHandle,
      hoveredDelete,
      preview,
      map,
      showHud,
      faceAnchors,
      telemetry,
    } = input;
    this.resize(map);

    const ctx = this.ctx;
    ctx.setTransform(map.dpr, 0, 0, map.dpr, 0, 0);
    ctx.clearRect(0, 0, map.viewW, map.viewH);

    // 1. Base live video feed (mirrored strictly once for webcam)
    if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
      drawVideoCover(ctx, video, map);
    } else {
      ctx.fillStyle = '#09090d';
      ctx.fillRect(0, 0, map.viewW, map.viewH);
    }

    // 2. Union-clipped X-ray layer (zero double-glow on overlapping rectangles!)
    if (windows.length > 0) {
      ctx.save();
      ctx.beginPath();
      for (const r of windows) {
        if (r.w > 0 && r.h > 0) {
          ctx.rect(r.x, r.y, r.w, r.h);
        }
      }
      // Using nonzero fill over same-winding rectangles creates their exact union clip region
      ctx.clip('nonzero');

      // Subtle cool radiographic contrast tint inside the union window area
      ctx.fillStyle = 'rgba(18, 12, 34, 0.30)';
      ctx.fillRect(0, 0, map.viewW, map.viewH);

      // Draw the single transparent Three.js X-ray layer ONCE
      ctx.drawImage(xrayCanvas, 0, 0, map.viewW, map.viewH);
      ctx.restore();
    }

    // 3. Window chrome: crisp hairline border, inner ruler ticks, L-shaped corner brackets, handles & delete badge
    for (let i = 0; i < windows.length; i++) {
      const r = windows[i];
      const id = windowItems[i]?.id ?? null;
      const isSelected = id !== null && id === selectedId;
      const isHovered = id !== null && id === hoveredId;
      this.drawScanWindowFrame(ctx, r, false, isSelected, isHovered);

      if (isSelected || isHovered) {
        this.drawWindowHandles(ctx, r, isSelected, isHovered ? hoveredHandle : null);
        this.drawDeleteBadge(ctx, r, map, isHovered && hoveredDelete);
      }
    }

    // 4. Active drag / pinch preview rectangle
    if (preview) {
      const pr = cornersToPixelRect(preview.start, preview.current, map.viewW, map.viewH);
      if (pr.w >= 2 && pr.h >= 2) {
        this.drawScanWindowFrame(ctx, pr, true);
      }
      // Small pinch/cursor anchor indicator
      this.drawPinchReticle(ctx, preview.current.x, preview.current.y, preview.source === 'pinch');
    }

    // 5. Optional face anchor reticle & telemetry block
    if (showHud) {
      if (faceAnchors) {
        this.drawFaceReticle(ctx, faceAnchors);
      }
      const refWindow = windows[windows.length - 1] ?? null;
      if (refWindow && (telemetry.hasFace || telemetry.handCount > 0)) {
        this.drawTelemetry(ctx, refWindow, telemetry, map);
      }
    }
  }

  private drawScanWindowFrame(
    ctx: CanvasRenderingContext2D,
    r: PixelRect,
    isPreview: boolean,
    isSelected = false,
    isHovered = false
  ): void {
    const x = Math.round(r.x) + 0.5;
    const y = Math.round(r.y) + 0.5;
    const w = Math.max(0, Math.round(r.w) - 1);
    const h = Math.max(0, Math.round(r.h) - 1);

    ctx.save();

    // Hairline border (brighter lavender accent when selected)
    ctx.strokeStyle = isPreview
      ? 'rgba(235, 224, 255, 0.9)'
      : isSelected
        ? 'rgba(220, 196, 255, 0.95)'
        : isHovered
          ? 'rgba(245, 240, 255, 0.85)'
          : 'rgba(245, 240, 255, 0.62)';
    ctx.lineWidth = isSelected ? 1.5 : 1;
    if (isPreview) {
      ctx.setLineDash([5, 4]);
    }
    ctx.strokeRect(x, y, w, h);
    ctx.setLineDash([]);

    // Ruler ticks inside all four edges (matching reference aesthetic)
    if (w >= 48 && h >= 48) {
      ctx.strokeStyle = isPreview ? 'rgba(235, 224, 255, 0.45)' : 'rgba(245, 240, 255, 0.42)';
      ctx.lineWidth = 1;
      ctx.beginPath();

      const minorStep = 10;
      const majorEvery = 5;

      // Top & bottom ticks
      for (let i = minorStep, count = 1; i < w - 4; i += minorStep, count++) {
        const len = count % majorEvery === 0 ? 7 : 3.5;
        ctx.moveTo(x + i, y);
        ctx.lineTo(x + i, y + len);
        ctx.moveTo(x + i, y + h);
        ctx.lineTo(x + i, y + h - len);
      }
      // Left & right ticks
      for (let i = minorStep, count = 1; i < h - 4; i += minorStep, count++) {
        const len = count % majorEvery === 0 ? 7 : 3.5;
        ctx.moveTo(x, y + i);
        ctx.lineTo(x + len, y + i);
        ctx.moveTo(x + w, y + i);
        ctx.lineTo(x + w - len, y + i);
      }
      ctx.stroke();
    }

    // L-shaped corner brackets slightly offset outward
    const pad = 5;
    const arm = Math.max(8, Math.min(20, Math.min(w, h) * 0.24));
    ctx.strokeStyle = isPreview ? 'rgba(240, 232, 255, 0.95)' : 'rgba(255, 255, 255, 0.92)';
    ctx.lineWidth = 1.75;
    ctx.beginPath();

    // Top-left
    ctx.moveTo(x - pad, y - pad + arm);
    ctx.lineTo(x - pad, y - pad);
    ctx.lineTo(x - pad + arm, y - pad);
    // Top-right
    ctx.moveTo(x + w + pad - arm, y - pad);
    ctx.lineTo(x + w + pad, y - pad);
    ctx.lineTo(x + w + pad, y - pad + arm);
    // Bottom-right
    ctx.moveTo(x + w + pad, y + h + pad - arm);
    ctx.lineTo(x + w + pad, y + h + pad);
    ctx.lineTo(x + w + pad - arm, y + h + pad);
    // Bottom-left
    ctx.moveTo(x - pad + arm, y + h + pad);
    ctx.lineTo(x - pad, y + h + pad);
    ctx.lineTo(x - pad, y + h + pad - arm);

    ctx.stroke();
    ctx.restore();
  }

  private drawWindowHandles(
    ctx: CanvasRenderingContext2D,
    r: PixelRect,
    isSelected: boolean,
    activeHandle: ResizeHandle | null
  ): void {
    const cx = r.x + r.w * 0.5;
    const cy = r.y + r.h * 0.5;
    const points: Array<{ key: ResizeHandle; x: number; y: number; corner: boolean }> = [
      { key: 'nw', x: r.x, y: r.y, corner: true },
      { key: 'ne', x: r.x + r.w, y: r.y, corner: true },
      { key: 'se', x: r.x + r.w, y: r.y + r.h, corner: true },
      { key: 'sw', x: r.x, y: r.y + r.h, corner: true },
      { key: 'n', x: cx, y: r.y, corner: false },
      { key: 's', x: cx, y: r.y + r.h, corner: false },
      { key: 'w', x: r.x, y: cy, corner: false },
      { key: 'e', x: r.x + r.w, y: cy, corner: false },
    ];

    ctx.save();
    for (const p of points) {
      const hot = activeHandle === p.key;
      const size = hot ? 8 : p.corner ? 6 : 5;
      ctx.fillStyle = hot ? '#ffffff' : isSelected ? '#dfd0ff' : 'rgba(245, 240, 255, 0.85)';
      ctx.strokeStyle = 'rgba(20, 14, 36, 0.9)';
      ctx.lineWidth = 1.25;
      if (p.corner) {
        ctx.fillRect(p.x - size * 0.5, p.y - size * 0.5, size, size);
        ctx.strokeRect(p.x - size * 0.5, p.y - size * 0.5, size, size);
      } else {
        ctx.beginPath();
        ctx.arc(p.x, p.y, size * 0.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  private drawDeleteBadge(
    ctx: CanvasRenderingContext2D,
    r: PixelRect,
    map: ViewportMap,
    isHot: boolean
  ): void {
    const c = getDeleteButtonCenter(r, map.viewW, map.viewH);
    ctx.save();
    ctx.beginPath();
    ctx.arc(c.x, c.y, 10, 0, Math.PI * 2);
    ctx.fillStyle = isHot ? 'rgba(225, 68, 98, 0.95)' : 'rgba(18, 14, 30, 0.85)';
    ctx.fill();
    ctx.strokeStyle = isHot ? '#ffffff' : 'rgba(245, 240, 255, 0.72)';
    ctx.lineWidth = 1.25;
    ctx.stroke();

    // Crisp X glyph
    const d = 3.5;
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(c.x - d, c.y - d);
    ctx.lineTo(c.x + d, c.y + d);
    ctx.moveTo(c.x + d, c.y - d);
    ctx.lineTo(c.x - d, c.y + d);
    ctx.stroke();
    ctx.restore();
  }

  private drawPinchReticle(ctx: CanvasRenderingContext2D, x: number, y: number, isPinch: boolean): void {
    ctx.save();
    ctx.strokeStyle = isPinch ? 'rgba(224, 198, 255, 0.95)' : 'rgba(255, 255, 255, 0.85)';
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.arc(x, y, 8, 0, Math.PI * 2);
    ctx.moveTo(x - 12, y);
    ctx.lineTo(x - 5, y);
    ctx.moveTo(x + 5, y);
    ctx.lineTo(x + 12, y);
    ctx.moveTo(x, y - 12);
    ctx.lineTo(x, y - 5);
    ctx.moveTo(x, y + 5);
    ctx.lineTo(x, y + 12);
    ctx.stroke();
    ctx.restore();
  }

  private drawFaceReticle(ctx: CanvasRenderingContext2D, f: FaceAnchorOverlay): void {
    ctx.save();

    // Fine midline axis (extended slightly above forehead and below chin)
    const dx = f.forehead.x - f.chin.x;
    const dy = f.forehead.y - f.chin.y;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.34)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.setLineDash([4, 4]);
    ctx.moveTo(f.chin.x - dx * 0.25, f.chin.y - dy * 0.25);
    ctx.lineTo(f.forehead.x + dx * 0.28, f.forehead.y + dy * 0.28);
    ctx.stroke();
    ctx.setLineDash([]);

    // Eye line & mouth line
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.48)';
    ctx.beginPath();
    ctx.moveTo(f.leftEye.x, f.leftEye.y);
    ctx.lineTo(f.rightEye.x, f.rightEye.y);
    ctx.moveTo(f.leftMouth.x, f.leftMouth.y);
    ctx.lineTo(f.rightMouth.x, f.rightMouth.y);
    ctx.stroke();

    // Minimal square anchor markers
    const pts = [f.leftEye, f.rightEye, f.noseTip, f.leftMouth, f.rightMouth, f.chin, f.forehead];
    ctx.fillStyle = 'rgba(18, 12, 34, 0.45)';
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
    ctx.lineWidth = 1.25;
    for (const p of pts) {
      ctx.fillRect(p.x - 3.5, p.y - 3.5, 7, 7);
      ctx.strokeRect(p.x - 3.5, p.y - 3.5, 7, 7);
    }

    ctx.restore();
  }

  private drawTelemetry(
    ctx: CanvasRenderingContext2D,
    win: PixelRect,
    t: TelemetryData,
    map: ViewportMap
  ): void {
    const pad = 12;
    const panelW = 104;
    let x = win.x + win.w + pad;
    if (x + panelW > map.viewW - 8) {
      x = Math.max(10, win.x - panelW - pad);
    }
    const y = Math.max(52, Math.min(map.viewH - 120, win.y + 8));

    const fmtSigned = (n: number) => `${n >= 0 ? '+' : '-'}${Math.abs(n).toFixed(1).padStart(4, '0')}`;
    const rows: Array<[string, string]> = [
      ['YAW', t.hasFace ? fmtSigned(t.yawDeg) : '  --'],
      ['PITCH', t.hasFace ? fmtSigned(t.pitchDeg) : '  --'],
      ['ROLL', t.hasFace ? fmtSigned(t.rollDeg) : '  --'],
      ['JAW', t.hasFace ? `${t.jawPercent}%` : '--'],
      ['RANGE', t.hasFace ? `${t.rangeCm} CM` : '--'],
      ['SIZE', `${Math.round(win.w)}×${Math.round(win.h)}`],
    ];

    ctx.save();
    ctx.font = '500 10px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace';
    ctx.textBaseline = 'top';
    ctx.shadowColor = 'rgba(0, 0, 0, 0.72)';
    ctx.shadowBlur = 4;

    for (let i = 0; i < rows.length; i++) {
      const [label, value] = rows[i];
      const ry = y + i * 14;
      ctx.fillStyle = 'rgba(255, 255, 255, 0.62)';
      ctx.textAlign = 'left';
      ctx.fillText(label, x, ry);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.94)';
      ctx.textAlign = 'right';
      ctx.fillText(value, x + panelW - 4, ry);
    }

    ctx.restore();
  }
}
