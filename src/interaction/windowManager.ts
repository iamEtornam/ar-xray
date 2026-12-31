import { cornersToPixelRect, normRectToPixel, pixelRectToNorm, videoNormToView } from '../core/coordinateMap';
import type { PinchPreview, PixelRect, Point2D, ScanWindow, TrackedHand, ViewportMap } from '../types';

export type ResizeHandle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';

export type HitResult =
  | { kind: 'delete'; windowId: string }
  | { kind: 'resize'; windowId: string; handle: ResizeHandle }
  | { kind: 'move'; windowId: string }
  | { kind: 'none' };

export interface WindowManagerOptions {
  /** Normalized thumb-index distance to start a pinch (relative to palm width). */
  pinchStartRatio?: number;
  /** Normalized thumb-index distance to release a pinch (hysteresis > pinchStartRatio). */
  pinchReleaseRatio?: number;
  /** Minimum width/height in CSS pixels required to commit or resize a rectangle. */
  minSizePx?: number;
}

const DEFAULT_WINDOW: ScanWindow = {
  id: 'win-default',
  rect: { x: 0.22, y: 0.44, w: 0.56, h: 0.16 },
  source: 'default',
  createdAt: 0,
};

const HANDLE_HIT_PX = 10;
const EDGE_HIT_PX = 8;
const DELETE_BTN_RADIUS = 11;
const MAX_HISTORY = 40;

let nextId = 1;

/**
 * Returns the center point of the circular delete badge for a window.
 */
export function getDeleteButtonCenter(r: PixelRect, viewW: number, viewH: number): Point2D {
  // Position cleanly at the top-right corner, tucked inside if near viewport bounds
  const preferX = r.x + r.w - 14;
  const preferY = r.y - 16;
  const x = Math.max(DELETE_BTN_RADIUS + 4, Math.min(viewW - DELETE_BTN_RADIUS - 4, preferX));
  const y =
    preferY < DELETE_BTN_RADIUS + 4
      ? Math.min(viewH - DELETE_BTN_RADIUS - 4, r.y + 16)
      : preferY;
  return { x, y };
}

/**
 * Returns the CSS cursor name corresponding to a hit-test result.
 */
export function cursorForHit(hit: HitResult, isDraggingMove = false): string {
  if (isDraggingMove) return 'grabbing';
  switch (hit.kind) {
    case 'delete':
      return 'pointer';
    case 'move':
      return 'grab';
    case 'resize':
      if (hit.handle === 'nw' || hit.handle === 'se') return 'nwse-resize';
      if (hit.handle === 'ne' || hit.handle === 'sw') return 'nesw-resize';
      if (hit.handle === 'n' || hit.handle === 's') return 'ns-resize';
      return 'ew-resize';
    default:
      return 'crosshair';
  }
}

/**
 * Computes normalized pinch distance between thumb tip (#4) and index tip (#8),
 * divided by palm width (#5 to #17) for camera-distance invariance.
 */
export function computePinchRatio(hand: TrackedHand): number | null {
  const lm = hand.landmarks;
  if (lm.length < 21) return null;
  const palmW = Math.hypot(lm[17].x - lm[5].x, lm[17].y - lm[5].y, lm[17].z - lm[5].z);
  if (palmW < 1e-4) return null;
  const pinchDist = Math.hypot(lm[8].x - lm[4].x, lm[8].y - lm[4].y, lm[8].z - lm[4].z);
  return pinchDist / palmW;
}

type PointerDragState =
  | { mode: 'create'; id: number; start: Point2D; current: Point2D }
  | { mode: 'move'; id: number; windowId: string; startPt: Point2D; origRect: PixelRect; snapshotSaved: boolean }
  | {
      mode: 'resize';
      id: number;
      windowId: string;
      handle: ResizeHandle;
      startPt: Point2D;
      origRect: PixelRect;
      snapshotSaved: boolean;
    };

function cloneWindows(list: ReadonlyArray<ScanWindow>): ScanWindow[] {
  return list.map((w) => ({ ...w, rect: { ...w.rect } }));
}

/**
 * Manages placed scan windows: selection, moving, 8-handle resizing, deletion,
 * pointer creation on empty space, pinch creation with hysteresis, and full
 * snapshot-based Undo history.
 */
export class WindowManager {
  private windows: ScanWindow[] = [{ ...DEFAULT_WINDOW, rect: { ...DEFAULT_WINDOW.rect } }];
  private history: ScanWindow[][] = [];
  private _selectedId: string | null = DEFAULT_WINDOW.id;
  private _hoveredId: string | null = null;
  private _hoveredHandle: ResizeHandle | null = null;
  private _hoveredDelete = false;
  private pointerDrag: PointerDragState | null = null;
  private pinchDrag: { handedness: 'Left' | 'Right'; start: Point2D; current: Point2D } | null = null;
  private onChange?: () => void;

  private readonly pinchStartRatio: number;
  private readonly pinchReleaseRatio: number;
  private readonly minSizePx: number;

  constructor(options: WindowManagerOptions = {}, onChange?: () => void) {
    this.pinchStartRatio = options.pinchStartRatio ?? 0.38;
    this.pinchReleaseRatio = options.pinchReleaseRatio ?? 0.54;
    this.minSizePx = options.minSizePx ?? 36;
    this.onChange = onChange;
  }

  get list(): ReadonlyArray<ScanWindow> {
    return this.windows;
  }

  get count(): number {
    return this.windows.length;
  }

  get selectedId(): string | null {
    return this._selectedId;
  }

  get hoveredId(): string | null {
    return this._hoveredId;
  }

  get hoveredHandle(): ResizeHandle | null {
    return this._hoveredHandle;
  }

  get hoveredDelete(): boolean {
    return this._hoveredDelete;
  }

  get canUndo(): boolean {
    return this.history.length > 0;
  }

  get isMoving(): boolean {
    return this.pointerDrag?.mode === 'move';
  }

  getPixelRects(map: ViewportMap): PixelRect[] {
    return this.windows.map((w) => normRectToPixel(w.rect, map));
  }

  get activePreview(): PinchPreview | null {
    if (this.pointerDrag?.mode === 'create') {
      return {
        start: this.pointerDrag.start,
        current: this.pointerDrag.current,
        handedness: 'Right',
        source: 'pointer',
      };
    }
    if (this.pinchDrag) {
      return {
        start: this.pinchDrag.start,
        current: this.pinchDrag.current,
        handedness: this.pinchDrag.handedness,
        source: 'pinch',
      };
    }
    return null;
  }

  get pinchState(): 'idle' | 'hover' | 'dragging' {
    if (this.pinchDrag || this.pointerDrag) return 'dragging';
    return 'idle';
  }

  private pushHistory(): void {
    this.history.push(cloneWindows(this.windows));
    if (this.history.length > MAX_HISTORY) {
      this.history.shift();
    }
  }

  undo(): boolean {
    const prev = this.history.pop();
    if (!prev) return false;
    this.windows = prev;
    if (this._selectedId && !this.windows.some((w) => w.id === this._selectedId)) {
      this._selectedId = this.windows[this.windows.length - 1]?.id ?? null;
    }
    this.pointerDrag = null;
    this.onChange?.();
    return true;
  }

  clear(): void {
    if (this.windows.length === 0) return;
    this.pushHistory();
    this.windows = [];
    this._selectedId = null;
    this._hoveredId = null;
    this.pointerDrag = null;
    this.pinchDrag = null;
    this.onChange?.();
  }

  reset(): void {
    this.pushHistory();
    const fresh = { ...DEFAULT_WINDOW, rect: { ...DEFAULT_WINDOW.rect } };
    this.windows = [fresh];
    this._selectedId = fresh.id;
    this._hoveredId = null;
    this.pointerDrag = null;
    this.pinchDrag = null;
    this.onChange?.();
  }

  deleteWindow(id: string): boolean {
    const idx = this.windows.findIndex((w) => w.id === id);
    if (idx === -1) return false;
    this.pushHistory();
    this.windows.splice(idx, 1);
    if (this._selectedId === id) {
      this._selectedId = this.windows[this.windows.length - 1]?.id ?? null;
    }
    if (this._hoveredId === id) {
      this._hoveredId = null;
      this._hoveredHandle = null;
      this._hoveredDelete = false;
    }
    this.onChange?.();
    return true;
  }

  deleteSelected(): boolean {
    if (!this._selectedId) return false;
    return this.deleteWindow(this._selectedId);
  }

  selectWindow(id: string | null): void {
    if (this._selectedId === id) return;
    this._selectedId = id;
    if (id) {
      // Bring selected window to front for clean layering & picking
      const idx = this.windows.findIndex((w) => w.id === id);
      if (idx !== -1 && idx < this.windows.length - 1) {
        const [win] = this.windows.splice(idx, 1);
        this.windows.push(win);
      }
    }
    this.onChange?.();
  }

  /**
   * Hit-tests delete badge (selected window first), 8 resize handles, and
   * window interiors in reverse draw order (topmost window wins).
   */
  hitTest(pt: Point2D, map: ViewportMap): HitResult {
    // 1. Check delete badge on selected window (or hovered window)
    const activeIds = [this._selectedId, this._hoveredId].filter(
      (id, i, arr): id is string => Boolean(id) && arr.indexOf(id) === i
    );
    for (const id of activeIds) {
      const win = this.windows.find((w) => w.id === id);
      if (!win) continue;
      const r = normRectToPixel(win.rect, map);
      const del = getDeleteButtonCenter(r, map.viewW, map.viewH);
      if (Math.hypot(pt.x - del.x, pt.y - del.y) <= DELETE_BTN_RADIUS + 4) {
        return { kind: 'delete', windowId: win.id };
      }
    }

    // 2. Check resize handles and interiors from topmost to bottommost
    for (let i = this.windows.length - 1; i >= 0; i--) {
      const win = this.windows[i];
      const r = normRectToPixel(win.rect, map);
      const handle = this.hitTestHandle(pt, r);
      if (handle) {
        return { kind: 'resize', windowId: win.id, handle };
      }
      if (pt.x >= r.x && pt.x <= r.x + r.w && pt.y >= r.y && pt.y <= r.y + r.h) {
        return { kind: 'move', windowId: win.id };
      }
    }

    return { kind: 'none' };
  }

  private hitTestHandle(pt: Point2D, r: PixelRect): ResizeHandle | null {
    const left = r.x;
    const right = r.x + r.w;
    const top = r.y;
    const bottom = r.y + r.h;

    const nearL = Math.abs(pt.x - left) <= HANDLE_HIT_PX;
    const nearR = Math.abs(pt.x - right) <= HANDLE_HIT_PX;
    const nearT = Math.abs(pt.y - top) <= HANDLE_HIT_PX;
    const nearB = Math.abs(pt.y - bottom) <= HANDLE_HIT_PX;

    // Corners take priority
    if (nearL && nearT) return 'nw';
    if (nearR && nearT) return 'ne';
    if (nearR && nearB) return 'se';
    if (nearL && nearB) return 'sw';

    const withinX = pt.x >= left + EDGE_HIT_PX && pt.x <= right - EDGE_HIT_PX;
    const withinY = pt.y >= top + EDGE_HIT_PX && pt.y <= bottom - EDGE_HIT_PX;

    if (nearT && withinX) return 'n';
    if (nearB && withinX) return 's';
    if (nearL && withinY) return 'w';
    if (nearR && withinY) return 'e';
    return null;
  }

  /**
   * Updates hover state and returns the recommended CSS cursor.
   */
  hoverPointer(pt: Point2D, map: ViewportMap): string {
    if (this.pointerDrag) {
      if (this.pointerDrag.mode === 'move') return 'grabbing';
      if (this.pointerDrag.mode === 'resize') {
        return cursorForHit({ kind: 'resize', windowId: this.pointerDrag.windowId, handle: this.pointerDrag.handle });
      }
      return 'crosshair';
    }
    const hit = this.hitTest(pt, map);
    this._hoveredId = hit.kind === 'none' ? null : hit.windowId;
    this._hoveredHandle = hit.kind === 'resize' ? hit.handle : null;
    this._hoveredDelete = hit.kind === 'delete';
    return cursorForHit(hit, false);
  }

  /**
   * Starts a pointer interaction: delete badge click, resize handle drag,
   * move window drag, or draw new rectangle on empty space.
   */
  startPointerDrag(pointerId: number, pt: Point2D, map?: ViewportMap): string {
    if (this.pointerDrag) return 'grabbing';

    if (map) {
      const hit = this.hitTest(pt, map);
      if (hit.kind === 'delete') {
        this.deleteWindow(hit.windowId);
        return 'crosshair';
      }
      if (hit.kind === 'resize') {
        const win = this.windows.find((w) => w.id === hit.windowId);
        if (win) {
          this.selectWindow(win.id);
          this.pointerDrag = {
            mode: 'resize',
            id: pointerId,
            windowId: win.id,
            handle: hit.handle,
            startPt: { ...pt },
            origRect: normRectToPixel(win.rect, map),
            snapshotSaved: false,
          };
          return cursorForHit(hit);
        }
      }
      if (hit.kind === 'move') {
        const win = this.windows.find((w) => w.id === hit.windowId);
        if (win) {
          this.selectWindow(win.id);
          this.pointerDrag = {
            mode: 'move',
            id: pointerId,
            windowId: win.id,
            startPt: { ...pt },
            origRect: normRectToPixel(win.rect, map),
            snapshotSaved: false,
          };
          return 'grabbing';
        }
      }
    }

    // Empty space: deselect and draw a new rectangle
    this._selectedId = null;
    this.pointerDrag = { mode: 'create', id: pointerId, start: { ...pt }, current: { ...pt } };
    this.onChange?.();
    return 'crosshair';
  }

  /** Updates an active create, move, or resize drag. */
  movePointerDrag(pointerId: number, pt: Point2D, map?: ViewportMap): void {
    const drag = this.pointerDrag;
    if (!drag || drag.id !== pointerId) return;

    if (drag.mode === 'create') {
      drag.current = { ...pt };
      return;
    }

    if (!map) return;
    const win = this.windows.find((w) => w.id === drag.windowId);
    if (!win) return;

    const dx = pt.x - drag.startPt.x;
    const dy = pt.y - drag.startPt.y;
    if (!drag.snapshotSaved && Math.hypot(dx, dy) >= 2) {
      this.pushHistory();
      drag.snapshotSaved = true;
    }

    if (drag.mode === 'move') {
      const nextX = Math.max(0, Math.min(map.viewW - drag.origRect.w, drag.origRect.x + dx));
      const nextY = Math.max(0, Math.min(map.viewH - drag.origRect.h, drag.origRect.y + dy));
      win.rect = pixelRectToNorm({ x: nextX, y: nextY, w: drag.origRect.w, h: drag.origRect.h }, map);
      this.onChange?.();
      return;
    }

    // Resize from any of the 8 handles with viewport clamping and minimum size
    let left = drag.origRect.x;
    let right = drag.origRect.x + drag.origRect.w;
    let top = drag.origRect.y;
    let bottom = drag.origRect.y + drag.origRect.h;

    if (drag.handle.includes('w')) {
      left = Math.max(0, Math.min(right - this.minSizePx, drag.origRect.x + dx));
    }
    if (drag.handle.includes('e')) {
      right = Math.min(map.viewW, Math.max(left + this.minSizePx, drag.origRect.x + drag.origRect.w + dx));
    }
    if (drag.handle.includes('n')) {
      top = Math.max(0, Math.min(bottom - this.minSizePx, drag.origRect.y + dy));
    }
    if (drag.handle.includes('s')) {
      bottom = Math.min(map.viewH, Math.max(top + this.minSizePx, drag.origRect.y + drag.origRect.h + dy));
    }

    win.rect = pixelRectToNorm({ x: left, y: top, w: right - left, h: bottom - top }, map);
    this.onChange?.();
  }

  /** Completes the active pointer interaction. */
  endPointerDrag(pointerId: number, pt: Point2D, map: ViewportMap): boolean {
    const drag = this.pointerDrag;
    if (!drag || drag.id !== pointerId) return false;
    this.pointerDrag = null;

    if (drag.mode === 'create') {
      const rect = cornersToPixelRect(drag.start, pt, map.viewW, map.viewH);
      return this.commitPixelRect(rect, map, 'pointer');
    }

    return drag.snapshotSaved;
  }

  cancelPointerDrag(pointerId?: number): void {
    if (pointerId !== undefined && this.pointerDrag?.id !== pointerId) return;
    this.pointerDrag = null;
  }

  /**
   * Updates pinch-to-create state from the latest tracked hands.
   * Uses separate enter/release thresholds and cancels unfinished drags if the
   * pinching hand disappears from the frame.
   */
  updatePinch(hands: TrackedHand[], map: ViewportMap): void {
    // Do not hijack an active mouse/touch drag
    if (this.pointerDrag) {
      this.pinchDrag = null;
      return;
    }

    if (this.pinchDrag) {
      const hand = hands.find((h) => h.handedness === this.pinchDrag?.handedness);
      if (!hand) {
        this.pinchDrag = null;
        return;
      }
      const ratio = computePinchRatio(hand);
      if (ratio === null) {
        this.pinchDrag = null;
        return;
      }

      const midpoint = this.getPinchMidpoint(hand, map);
      this.pinchDrag.current = midpoint;

      if (ratio > this.pinchReleaseRatio) {
        const rect = cornersToPixelRect(this.pinchDrag.start, this.pinchDrag.current, map.viewW, map.viewH);
        this.pinchDrag = null;
        this.commitPixelRect(rect, map, 'pinch');
      }
      return;
    }

    for (const hand of hands) {
      const ratio = computePinchRatio(hand);
      if (ratio !== null && ratio < this.pinchStartRatio) {
        const midpoint = this.getPinchMidpoint(hand, map);
        this.pinchDrag = {
          handedness: hand.handedness,
          start: midpoint,
          current: midpoint,
        };
        break;
      }
    }
  }

  private getPinchMidpoint(hand: TrackedHand, map: ViewportMap): Point2D {
    const t = hand.landmarks[4];
    const i = hand.landmarks[8];
    const pt = videoNormToView((t.x + i.x) * 0.5, (t.y + i.y) * 0.5, map);
    return {
      x: Math.max(0, Math.min(map.viewW, pt.x)),
      y: Math.max(0, Math.min(map.viewH, pt.y)),
    };
  }

  private commitPixelRect(rect: PixelRect, map: ViewportMap, source: 'pointer' | 'pinch'): boolean {
    if (rect.w < this.minSizePx || rect.h < this.minSizePx) {
      return false;
    }
    this.pushHistory();
    const id = `win-${nextId++}`;
    this.windows.push({
      id,
      rect: pixelRectToNorm(rect, map),
      source,
      createdAt: performance.now(),
    });
    this._selectedId = id;
    this.onChange?.();
    return true;
  }
}
