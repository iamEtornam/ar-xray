import { FaceLandmarker, FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision';
import type { Landmark3D, TrackedFace, TrackedHand, TrackingResult } from '../types';

export interface TrackerOptions {
  wasmBasePath?: string;
  faceModelPath?: string;
  handModelPath?: string;
  staleTimeoutMs?: number;
}

/**
 * Wraps MediaPipe FaceLandmarker (1 face with facial transformation matrix &
 * blendshapes) and HandLandmarker (up to 2 distinct hands).
 *
 * Uses local WASM & model files bundled in `public/` with GPU->CPU fallback.
 */
export class VisionTracker {
  private faceLandmarker: FaceLandmarker | null = null;
  private handLandmarker: HandLandmarker | null = null;
  private lastVideoTime = -1;
  private lastTimestampMs = 0;
  private lastFaceTime = -Infinity;
  private lastHandTime: Record<'Left' | 'Right', number> = { Left: -Infinity, Right: -Infinity };
  private staleTimeoutMs: number;
  private _ready = false;
  private _delegate: 'GPU' | 'CPU' | null = null;

  constructor(private readonly options: TrackerOptions = {}) {
    this.staleTimeoutMs = options.staleTimeoutMs ?? 120;
  }

  get ready(): boolean {
    return this._ready;
  }

  get delegate(): 'GPU' | 'CPU' | null {
    return this._delegate;
  }

  async init(): Promise<void> {
    this.dispose();

    const wasmBasePath = this.options.wasmBasePath ?? '/wasm';
    const faceModelPath = this.options.faceModelPath ?? '/models/face_landmarker.task';
    const handModelPath = this.options.handModelPath ?? '/models/hand_landmarker.task';

    const vision = await FilesetResolver.forVisionTasks(wasmBasePath);

    try {
      this.faceLandmarker = await FaceLandmarker.createFromOptions(vision, {
        baseOptions: { modelAssetPath: faceModelPath, delegate: 'GPU' },
        runningMode: 'VIDEO',
        numFaces: 1,
        outputFaceBlendshapes: true,
        outputFacialTransformationMatrixes: true,
        minFaceDetectionConfidence: 0.45,
        minFacePresenceConfidence: 0.45,
        minTrackingConfidence: 0.45,
      });

      this.handLandmarker = await HandLandmarker.createFromOptions(vision, {
        baseOptions: { modelAssetPath: handModelPath, delegate: 'GPU' },
        runningMode: 'VIDEO',
        numHands: 2,
        minHandDetectionConfidence: 0.45,
        minHandPresenceConfidence: 0.45,
        minTrackingConfidence: 0.45,
      });
      this._delegate = 'GPU';
    } catch {
      // Automatic CPU fallback for devices / headless browsers without WebGL delegate
      this.dispose();
      this.faceLandmarker = await FaceLandmarker.createFromOptions(vision, {
        baseOptions: { modelAssetPath: faceModelPath, delegate: 'CPU' },
        runningMode: 'VIDEO',
        numFaces: 1,
        outputFaceBlendshapes: true,
        outputFacialTransformationMatrixes: true,
        minFaceDetectionConfidence: 0.45,
        minFacePresenceConfidence: 0.45,
        minTrackingConfidence: 0.45,
      });

      this.handLandmarker = await HandLandmarker.createFromOptions(vision, {
        baseOptions: { modelAssetPath: handModelPath, delegate: 'CPU' },
        runningMode: 'VIDEO',
        numHands: 2,
        minHandDetectionConfidence: 0.45,
        minHandPresenceConfidence: 0.45,
        minTrackingConfidence: 0.45,
      });
      this._delegate = 'CPU';
    }

    this._ready = true;
    this.lastVideoTime = -1;
  }

  /**
   * Runs face and hand inference on the current video frame.
   * Returns null if the video frame has not advanced since the last call.
   */
  detect(video: HTMLVideoElement, nowMs: number): TrackingResult | null {
    if (!this._ready || !this.faceLandmarker || !this.handLandmarker) return null;
    if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return null;

    if (video.currentTime === this.lastVideoTime) {
      return null;
    }
    this.lastVideoTime = video.currentTime;

    // MediaPipe requires strictly monotonically increasing timestamps
    const ts = Math.max(nowMs, this.lastTimestampMs + 1);
    this.lastTimestampMs = ts;

    let face: TrackedFace | null = null;
    const faceRes = this.faceLandmarker.detectForVideo(video, ts);
    if (faceRes.faceLandmarks && faceRes.faceLandmarks.length > 0) {
      const landmarks: Landmark3D[] = faceRes.faceLandmarks[0].map((lm) => ({
        x: lm.x,
        y: lm.y,
        z: lm.z,
      }));
      const rawMatrix = faceRes.facialTransformationMatrixes?.[0]?.data;
      const transformationMatrix = rawMatrix ? new Float32Array(rawMatrix) : null;

      // Prefer MediaPipe jawOpen blendshape; fall back to lip separation ratio
      let jawOpen = 0;
      const cats = faceRes.faceBlendshapes?.[0]?.categories;
      const jawCat = cats?.find((c) => c.categoryName === 'jawOpen');
      if (jawCat) {
        jawOpen = Math.max(0, Math.min(1, jawCat.score));
      } else if (landmarks.length > 17) {
        const lipGap = Math.hypot(landmarks[14].x - landmarks[13].x, landmarks[14].y - landmarks[13].y);
        const faceSpan = Math.max(0.01, Math.hypot(landmarks[152].x - landmarks[10].x, landmarks[152].y - landmarks[10].y));
        jawOpen = Math.max(0, Math.min(1, (lipGap / faceSpan - 0.015) / 0.14));
      }

      this.lastFaceTime = ts;
      face = { landmarks, transformationMatrix, jawOpen, timestamp: ts };
    } else if (ts - this.lastFaceTime > this.staleTimeoutMs) {
      face = null;
    }

    const hands: TrackedHand[] = [];
    const handRes = this.handLandmarker.detectForVideo(video, ts);
    const usedLabels = new Set<'Left' | 'Right'>();

    if (handRes.landmarks && handRes.landmarks.length > 0) {
      for (let i = 0; i < Math.min(2, handRes.landmarks.length); i++) {
        const lmList = handRes.landmarks[i];
        const worldList = handRes.worldLandmarks?.[i] ?? lmList;
        const cat = handRes.handednesses?.[i]?.[0]?.categoryName;
        let label: 'Left' | 'Right' = cat === 'Left' ? 'Left' : 'Right';

        // Guarantee distinct Left/Right slots even if MediaPipe briefly duplicates a label
        if (usedLabels.has(label)) {
          label = label === 'Left' ? 'Right' : 'Left';
        }
        usedLabels.add(label);
        this.lastHandTime[label] = ts;

        hands.push({
          handedness: label,
          landmarks: lmList.map((lm) => ({ x: lm.x, y: lm.y, z: lm.z })),
          worldLandmarks: worldList.map((lm) => ({ x: lm.x, y: lm.y, z: lm.z })),
          timestamp: ts,
        });
      }
    }

    return { face, hands, timestamp: ts };
  }

  dispose(): void {
    this.faceLandmarker?.close();
    this.faceLandmarker = null;
    this.handLandmarker?.close();
    this.handLandmarker = null;
    this._ready = false;
    this._delegate = null;
  }
}
