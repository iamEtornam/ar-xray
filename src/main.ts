import './style.css';
import { CameraManager, type CameraError } from './camera/cameraManager';
import { computeViewportMap } from './core/coordinateMap';
import { WindowManager } from './interaction/windowManager';
import { XRayCompositor } from './render/compositor';
import { XRaySceneRenderer } from './render/sceneRenderer';
import { VisionTracker } from './tracking/tracker';
import type { TrackingResult, ViewportMap } from './types';

function requireEl<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing required element #${id}`);
  return el as T;
}

const videoEl = requireEl<HTMLVideoElement>('webcam');
const compositeCanvas = requireEl<HTMLCanvasElement>('composite');
const overlay = requireEl<HTMLDivElement>('overlay');
const overlayError = requireEl<HTMLDivElement>('overlay-error');
const btnStart = requireEl<HTMLButtonElement>('btn-start');
const statusBar = requireEl<HTMLDivElement>('status-bar');
const statusDot = requireEl<HTMLSpanElement>('status-dot');
const statusText = requireEl<HTMLSpanElement>('status-text');
const controlsBar = requireEl<HTMLDivElement>('controls');
const btnDelete = requireEl<HTMLButtonElement>('btn-delete');
const btnUndo = requireEl<HTMLButtonElement>('btn-undo');
const btnClear = requireEl<HTMLButtonElement>('btn-clear');
const btnReset = requireEl<HTMLButtonElement>('btn-reset');
const btnHud = requireEl<HTMLButtonElement>('btn-hud');
const windowCountEl = requireEl<HTMLSpanElement>('window-count');
const errorBanner = requireEl<HTMLDivElement>('error-banner');
const errorBannerText = requireEl<HTMLSpanElement>('error-banner-text');
const btnRetryModels = requireEl<HTMLButtonElement>('btn-retry-models');

const camera = new CameraManager(videoEl);
const tracker = new VisionTracker();
const sceneRenderer = new XRaySceneRenderer();
const compositor = new XRayCompositor(compositeCanvas);

let showHud = true;
let activeTracking: TrackingResult = { face: null, hands: [], timestamp: 0 };
let modelLoading = false;
let modelError: string | null = null;
let rafId: number | null = null;
let lastFrameTime = performance.now();

const windows = new WindowManager({}, () => updateWindowUi());

function getViewportMap(): ViewportMap {
  return computeViewportMap(
    videoEl.videoWidth || 1280,
    videoEl.videoHeight || 720,
    window.innerWidth,
    window.innerHeight,
    window.devicePixelRatio || 1,
    camera.isMirrored
  );
}

function setStatus(state: 'loading' | 'ready' | 'error', text: string): void {
  statusDot.className = `status-dot ${state}`;
  statusText.textContent = text;
}

function updateWindowUi(): void {
  const n = windows.count;
  windowCountEl.textContent = `${n} ${n === 1 ? 'win' : 'wins'}`;
  btnDelete.disabled = windows.selectedId === null;
  btnUndo.disabled = !windows.canUndo;
  btnClear.disabled = n === 0;
}

function showActiveHud(): void {
  overlay.hidden = true;
  statusBar.classList.remove('hud-hidden');
  controlsBar.classList.remove('hud-hidden');
  updateWindowUi();
}

function showOverlayError(message: string): void {
  overlayError.textContent = message;
  overlayError.hidden = false;
  btnStart.textContent = 'Retry Camera';
}

async function ensureModelsLoaded(): Promise<void> {
  if (tracker.ready || modelLoading) return;
  modelLoading = true;
  modelError = null;
  errorBanner.hidden = true;
  setStatus('loading', 'Loading tracking models...');

  try {
    await tracker.init();
    setStatus('ready', `Ready · ${tracker.delegate ?? 'CPU'}`);
  } catch (err) {
    modelError =
      err instanceof Error
        ? `Tracking model failed to load: ${err.message}`
        : 'Tracking models failed to load. Check network/assets and retry.';
    errorBannerText.textContent = modelError;
    errorBanner.hidden = false;
    setStatus('error', 'Model error');
  } finally {
    modelLoading = false;
  }
}

function startLoop(): void {
  if (rafId !== null) return;
  lastFrameTime = performance.now();

  const tick = (now: number) => {
    const dtMs = Math.max(1, Math.min(80, now - lastFrameTime));
    lastFrameTime = now;

    const map = getViewportMap();

    if (camera.isReady && tracker.ready) {
      const detected = tracker.detect(videoEl, now);
      if (detected) {
        activeTracking = detected;
        windows.updatePinch(activeTracking.hands, map);
      }
      if (!modelLoading && !modelError) {
        const faceTag = activeTracking.face ? 'Face' : 'No face';
        const handTag = activeTracking.hands.length > 0 ? `${activeTracking.hands.length}H` : '0H';
        setStatus('ready', `${faceTag} · ${handTag} · ${tracker.delegate ?? ''}`);
      }
    }

    sceneRenderer.updateAndRender(activeTracking.face, activeTracking.hands, map, dtMs);
    sceneRenderer.telemetry.pinchState = windows.pinchState;

    compositor.render({
      video: videoEl,
      xrayCanvas: sceneRenderer.canvas,
      windowItems: windows.list,
      windows: windows.getPixelRects(map),
      selectedId: windows.selectedId,
      hoveredId: windows.hoveredId,
      hoveredHandle: windows.hoveredHandle,
      hoveredDelete: windows.hoveredDelete,
      preview: windows.activePreview,
      map,
      showHud,
      faceAnchors: sceneRenderer.faceAnchors,
      telemetry: sceneRenderer.telemetry,
    });

    rafId = requestAnimationFrame(tick);
  };

  rafId = requestAnimationFrame(tick);
}

async function activateWebcam(): Promise<void> {
  overlayError.hidden = true;
  btnStart.disabled = true;
  btnStart.textContent = 'Requesting camera...';
  try {
    await camera.start();
    showActiveHud();
    startLoop();
    void ensureModelsLoaded();
  } catch (err) {
    const ce = err as CameraError;
    showOverlayError(ce.message || 'Unable to access camera.');
  } finally {
    btnStart.disabled = false;
    if (!camera.active) {
      btnStart.textContent = 'Retry Camera';
    }
  }
}

// --- Pointer interactions (select, move, 8-handle resize, delete badge, or draw on empty space) ---
compositeCanvas.addEventListener('pointerdown', (e) => {
  if (e.button !== 0 && e.pointerType === 'mouse') return;
  const map = getViewportMap();
  const cursor = windows.startPointerDrag(e.pointerId, { x: e.clientX, y: e.clientY }, map);
  compositeCanvas.style.cursor = cursor;
  compositeCanvas.setPointerCapture(e.pointerId);
});

compositeCanvas.addEventListener('pointermove', (e) => {
  const map = getViewportMap();
  const pt = { x: e.clientX, y: e.clientY };
  windows.movePointerDrag(e.pointerId, pt, map);
  compositeCanvas.style.cursor = windows.hoverPointer(pt, map);
});

const finishPointer = (e: PointerEvent) => {
  if (compositeCanvas.hasPointerCapture(e.pointerId)) {
    compositeCanvas.releasePointerCapture(e.pointerId);
  }
  const map = getViewportMap();
  const pt = { x: e.clientX, y: e.clientY };
  windows.endPointerDrag(e.pointerId, pt, map);
  compositeCanvas.style.cursor = windows.hoverPointer(pt, map);
};
compositeCanvas.addEventListener('pointerup', finishPointer);
compositeCanvas.addEventListener('pointercancel', (e) => {
  windows.cancelPointerDrag(e.pointerId);
  compositeCanvas.style.cursor = 'crosshair';
});

// --- UI buttons & keyboard shortcuts ---
btnStart.addEventListener('click', () => {
  void activateWebcam();
});

btnDelete.addEventListener('click', () => windows.deleteSelected());
btnUndo.addEventListener('click', () => windows.undo());
btnClear.addEventListener('click', () => windows.clear());
btnReset.addEventListener('click', () => windows.reset());

btnHud.addEventListener('click', () => {
  showHud = !showHud;
  btnHud.classList.toggle('active', showHud);
});

btnRetryModels.addEventListener('click', () => {
  void ensureModelsLoaded();
});

window.addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
    e.preventDefault();
    windows.undo();
    return;
  }
  if ((e.key === 'Delete' || e.key === 'Backspace') && windows.selectedId) {
    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
    e.preventDefault();
    windows.deleteSelected();
  }
});

window.addEventListener('beforeunload', () => {
  if (rafId !== null) cancelAnimationFrame(rafId);
  camera.stop();
  tracker.dispose();
  sceneRenderer.dispose();
});

// Expose compact diagnostic handle for automated testing & inspection
(window as unknown as Record<string, unknown>).__arXray = {
  getState: () => ({
    cameraActive: camera.active,
    mirrored: camera.isMirrored,
    modelsReady: tracker.ready,
    delegate: tracker.delegate,
    windowCount: windows.count,
    windows: windows.list,
    hasFace: Boolean(activeTracking.face),
    handCount: activeTracking.hands.length,
    handLabels: activeTracking.hands.map((h) => h.handedness),
    telemetry: sceneRenderer.telemetry,
  }),
  undo: () => windows.undo(),
  clear: () => windows.clear(),
  reset: () => windows.reset(),
  setHud: (visible: boolean) => {
    showHud = visible;
    btnHud.classList.toggle('active', showHud);
  },
};
