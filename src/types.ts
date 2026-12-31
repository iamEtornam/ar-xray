export interface Point2D {
  x: number;
  y: number;
}

export interface Point3D {
  x: number;
  y: number;
  z: number;
}

/**
 * Axis-aligned rectangle stored in normalized viewport coordinates [0, 1]
 * so windows stay proportionally positioned across viewport resizes.
 */
export interface NormalizedRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Axis-aligned rectangle in CSS viewport pixels. */
export interface PixelRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface ScanWindow {
  id: string;
  rect: NormalizedRect;
  source: 'default' | 'pointer' | 'pinch';
  createdAt: number;
}

export interface Landmark3D {
  x: number;
  y: number;
  z: number;
}

export interface TrackedFace {
  landmarks: Landmark3D[];
  /** Column-major 4x4 facial transformation matrix from MediaPipe, if available. */
  transformationMatrix: Float32Array | null;
  /** Jaw open amount in [0, 1] from blendshapes or lip distance fallback. */
  jawOpen: number;
  timestamp: number;
}

export interface TrackedHand {
  handedness: 'Left' | 'Right';
  landmarks: Landmark3D[];
  worldLandmarks: Landmark3D[];
  timestamp: number;
}

export interface TrackingResult {
  face: TrackedFace | null;
  hands: TrackedHand[];
  timestamp: number;
}

export interface TelemetryData {
  hasFace: boolean;
  yawDeg: number;
  pitchDeg: number;
  rollDeg: number;
  jawPercent: number;
  rangeCm: number;
  handCount: number;
  activeWindowSize: { w: number; h: number } | null;
  pinchState: 'idle' | 'hover' | 'dragging';
}

export interface ViewportMap {
  videoW: number;
  videoH: number;
  viewW: number;
  viewH: number;
  dpr: number;
  mirrored: boolean;
  /** Cover-crop scale from video pixels to CSS viewport pixels. */
  scale: number;
  /** Rendered video width in CSS pixels. */
  drawW: number;
  /** Rendered video height in CSS pixels. */
  drawH: number;
  /** Horizontal crop offset in CSS pixels (usually <= 0). */
  offsetX: number;
  /** Vertical crop offset in CSS pixels (usually <= 0). */
  offsetY: number;
}

export interface PinchPreview {
  start: Point2D;
  current: Point2D;
  handedness: 'Left' | 'Right';
  source: 'pointer' | 'pinch';
}
