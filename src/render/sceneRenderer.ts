import * as THREE from 'three';
import { videoNormToView, videoNormToWorld, viewToWorld } from '../core/coordinateMap';
import { LandmarkArraySmoother, ScalarSmoother } from '../core/smoothing';
import type { Landmark3D, TelemetryData, TrackedFace, TrackedHand, ViewportMap } from '../types';
import { createHandSkeletonRig, type HandSkeletonRig } from './handRig';
import { createSkullRig, type SkullRig } from './skullBuilder';

export interface FaceAnchorOverlay {
  leftEye: { x: number; y: number };
  rightEye: { x: number; y: number };
  noseTip: { x: number; y: number };
  leftMouth: { x: number; y: number };
  rightMouth: { x: number; y: number };
  chin: { x: number; y: number };
  forehead: { x: number; y: number };
  leftCheek: { x: number; y: number };
  rightCheek: { x: number; y: number };
}

/**
 * Single transparent Three.js layer rendering the skull and both distinct hands.
 * Uses an orthographic camera mapped 1:1 to CSS viewport pixels so the rendered
 * bones align identically with the video background and scan-window masks.
 */
export class XRaySceneRenderer {
  readonly canvas: HTMLCanvasElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.OrthographicCamera;
  private readonly skull: SkullRig;
  private readonly leftHand: HandSkeletonRig;
  private readonly rightHand: HandSkeletonRig;

  // Smoothers for jitter-free, responsive motion
  private readonly smoothPosX = new ScalarSmoother(9);
  private readonly smoothPosY = new ScalarSmoother(9);
  private readonly smoothScale = new ScalarSmoother(8);
  private readonly smoothJaw = new ScalarSmoother(12);
  private readonly smoothQuat = new THREE.Quaternion();
  private hasSmoothQuat = false;
  private readonly handSmoothers: Record<'Left' | 'Right', LandmarkArraySmoother> = {
    Left: new LandmarkArraySmoother(21, 9, 0.18),
    Right: new LandmarkArraySmoother(21, 9, 0.18),
  };

  // Scratch math objects (avoid per-frame allocations)
  private readonly mat4 = new THREE.Matrix4();
  private readonly posVec = new THREE.Vector3();
  private readonly rawQuat = new THREE.Quaternion();
  private readonly sclVec = new THREE.Vector3();
  private readonly euler = new THREE.Euler(0, 0, 0, 'YXZ');
  private readonly rotatedEyeLocal = new THREE.Vector3();
  private readonly rotatedTeethLocal = new THREE.Vector3();

  private lastWidth = 0;
  private lastHeight = 0;
  private lastDpr = 0;
  private lastFaceAnchors: FaceAnchorOverlay | null = null;
  private lastTelemetry: TelemetryData = {
    hasFace: false,
    yawDeg: 0,
    pitchDeg: 0,
    rollDeg: 0,
    jawPercent: 0,
    rangeCm: 0,
    handCount: 0,
    activeWindowSize: null,
    pinchState: 'idle',
  };

  constructor() {
    this.canvas = document.createElement('canvas');
    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      alpha: true,
      antialias: true,
      powerPreference: 'high-performance',
      premultipliedAlpha: true,
    });
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.autoClear = true;

    this.scene = new THREE.Scene();
    this.camera = new THREE.OrthographicCamera(-640, 640, 360, -360, -2400, 2400);
    this.camera.position.set(0, 0, 1000);
    this.camera.lookAt(0, 0, 0);

    this.skull = createSkullRig();
    this.skull.root.visible = false;
    this.scene.add(this.skull.root);

    this.leftHand = createHandSkeletonRig('Left');
    this.rightHand = createHandSkeletonRig('Right');
    this.scene.add(this.leftHand.group);
    this.scene.add(this.rightHand.group);
  }

  get faceAnchors(): FaceAnchorOverlay | null {
    return this.lastFaceAnchors;
  }

  get telemetry(): TelemetryData {
    return this.lastTelemetry;
  }

  resize(map: ViewportMap): void {
    if (map.viewW === this.lastWidth && map.viewH === this.lastHeight && map.dpr === this.lastDpr) {
      return;
    }
    this.lastWidth = map.viewW;
    this.lastHeight = map.viewH;
    this.lastDpr = map.dpr;

    this.renderer.setPixelRatio(map.dpr);
    this.renderer.setSize(map.viewW, map.viewH, false);

    this.camera.left = -map.viewW * 0.5;
    this.camera.right = map.viewW * 0.5;
    this.camera.top = map.viewH * 0.5;
    this.camera.bottom = -map.viewH * 0.5;
    this.camera.updateProjectionMatrix();
  }

  /**
   * Updates skull and hand rigs from the latest tracking result and renders
   * one transparent frame into `this.canvas`.
   */
  updateAndRender(
    face: TrackedFace | null,
    hands: TrackedHand[],
    map: ViewportMap,
    dtMs: number
  ): void {
    this.resize(map);
    this.updateSkull(face, map, dtMs);
    this.updateHands(hands, map, dtMs);
    this.renderer.render(this.scene, this.camera);
  }

  private updateSkull(face: TrackedFace | null, map: ViewportMap, dtMs: number): void {
    if (!face || face.landmarks.length < 468) {
      this.skull.root.visible = false;
      this.lastFaceAnchors = null;
      this.lastTelemetry.hasFace = false;
      this.smoothPosX.reset();
      this.smoothPosY.reset();
      this.smoothScale.reset();
      this.smoothJaw.reset();
      this.hasSmoothQuat = false;
      return;
    }

    const lm = face.landmarks;
    this.skull.root.visible = true;

    // Project key anatomical landmarks through the SINGLE shared coordinate map
    const leftEyeOuter = videoNormToView(lm[33].x, lm[33].y, map);
    const leftEyeInner = videoNormToView(lm[133].x, lm[133].y, map);
    const rightEyeInner = videoNormToView(lm[362].x, lm[362].y, map);
    const rightEyeOuter = videoNormToView(lm[263].x, lm[263].y, map);

    const eyeL = { x: (leftEyeOuter.x + leftEyeInner.x) * 0.5, y: (leftEyeOuter.y + leftEyeInner.y) * 0.5 };
    const eyeR = { x: (rightEyeOuter.x + rightEyeInner.x) * 0.5, y: (rightEyeOuter.y + rightEyeInner.y) * 0.5 };
    const eyeMidScreen = { x: (eyeL.x + eyeR.x) * 0.5, y: (eyeL.y + eyeR.y) * 0.5 };

    // Upper teeth anchor sits just above the upper inner lip (#13) / philtrum base (#164)
    const upperLip = videoNormToView(lm[13].x, lm[13].y, map);
    const philtrum = videoNormToView(lm[164].x, lm[164].y, map);
    const upperTeethScreen = {
      x: philtrum.x * 0.35 + upperLip.x * 0.65,
      y: philtrum.y * 0.35 + upperLip.y * 0.65,
    };

    const noseTip = videoNormToView(lm[1].x, lm[1].y, map);
    const leftMouth = videoNormToView(lm[61].x, lm[61].y, map);
    const rightMouth = videoNormToView(lm[291].x, lm[291].y, map);
    const chin = videoNormToView(lm[152].x, lm[152].y, map);
    const forehead = videoNormToView(lm[10].x, lm[10].y, map);
    const leftCheek = videoNormToView(lm[234].x, lm[234].y, map);
    const rightCheek = videoNormToView(lm[454].x, lm[454].y, map);

    this.lastFaceAnchors = {
      leftEye: eyeL,
      rightEye: eyeR,
      noseTip,
      leftMouth,
      rightMouth,
      chin,
      forehead,
      leftCheek,
      rightCheek,
    };

    // --- 1. Extract 3D head rotation from MediaPipe facial transformation matrix ---
    let rangeCm = 48;
    if (face.transformationMatrix && face.transformationMatrix.length === 16) {
      this.mat4.fromArray(face.transformationMatrix);
      this.mat4.decompose(this.posVec, this.rawQuat, this.sclVec);
      rangeCm = Math.max(15, Math.min(180, Math.abs(this.posVec.z)));

      this.euler.setFromQuaternion(this.rawQuat, 'YXZ');
      // Mirror yaw & roll once for selfie view so the skull turns naturally with the user
      if (map.mirrored) {
        this.euler.y = -this.euler.y;
        this.euler.z = -this.euler.z;
      }
      this.rawQuat.setFromEuler(this.euler);
    } else {
      // Landmark-only fallback if matrix is unavailable
      const eyeDx = eyeR.x - eyeL.x;
      const eyeDy = eyeR.y - eyeL.y;
      const roll = Math.atan2(-eyeDy, map.mirrored ? -eyeDx : eyeDx);
      this.euler.set(0, 0, roll, 'YXZ');
      this.rawQuat.setFromEuler(this.euler);
    }

    if (!this.hasSmoothQuat) {
      this.smoothQuat.copy(this.rawQuat);
      this.hasSmoothQuat = true;
    } else {
      const alpha = Math.min(1, dtMs / 48);
      this.smoothQuat.slerp(this.rawQuat, Math.max(0.18, alpha));
    }

    // --- 2. Compute scale from eye-to-upper-teeth & inter-ocular span ---
    const eyeToTeethPx = Math.max(16, Math.hypot(upperTeethScreen.x - eyeMidScreen.x, upperTeethScreen.y - eyeMidScreen.y));
    const eyeSpanPx = Math.max(18, Math.hypot(eyeR.x - eyeL.x, eyeR.y - eyeL.y));
    const faceHeightPx = Math.max(40, Math.hypot(chin.x - forehead.x, chin.y - forehead.y));
    const faceWidthPx = Math.max(36, Math.hypot(rightCheek.x - leftCheek.x, rightCheek.y - leftCheek.y));

    // Blend vertical eye-to-teeth distance with horizontal eye-span (foreshortening-safe at yaw angles!)
    const scaleByTeeth = eyeToTeethPx / this.skull.eyeToTeethLocal;
    const scaleByEyes = eyeSpanPx / this.skull.eyeSpanLocal;
    const scaleByFace = (faceHeightPx * 0.56 + faceWidthPx * 0.44) / 1.56;
    const cosYaw = Math.max(0.35, Math.abs(Math.cos(this.euler.y)));
    const targetScale = scaleByTeeth * 0.52 + (scaleByEyes / cosYaw) * 0.22 + scaleByFace * 0.26;
    const s = this.smoothScale.update(targetScale, dtMs);

    // --- 3. Solve skull root translation so eye sockets & upper teeth lock onto the face ---
    this.rotatedEyeLocal.copy(this.skull.eyeMidLocal).applyQuaternion(this.smoothQuat).multiplyScalar(s);
    this.rotatedTeethLocal.copy(this.skull.upperTeethLocal).applyQuaternion(this.smoothQuat).multiplyScalar(s);

    const eyeMidWorld = viewToWorld(eyeMidScreen.x, eyeMidScreen.y, 0, map);
    const teethWorld = viewToWorld(upperTeethScreen.x, upperTeethScreen.y, 0, map);

    const solveFromEyesX = eyeMidWorld.x - this.rotatedEyeLocal.x;
    const solveFromEyesY = eyeMidWorld.y - this.rotatedEyeLocal.y;
    const solveFromTeethX = teethWorld.x - this.rotatedTeethLocal.x;
    const solveFromTeethY = teethWorld.y - this.rotatedTeethLocal.y;

    // Weight both anchors equally so sockets AND teeth remain locked during head turns
    const targetX = solveFromEyesX * 0.5 + solveFromTeethX * 0.5;
    const targetY = solveFromEyesY * 0.5 + solveFromTeethY * 0.5;

    const px = this.smoothPosX.update(targetX, dtMs);
    const py = this.smoothPosY.update(targetY, dtMs);

    this.skull.root.position.set(px, py, 0);
    this.skull.root.quaternion.copy(this.smoothQuat);
    this.skull.root.scale.setScalar(s);

    // --- 4. Articulate mandible (lower jaw) ---
    const jawVal = this.smoothJaw.update(face.jawOpen, dtMs);
    this.skull.jaw.rotation.x = jawVal * 0.42;

    // --- 5. Update telemetry ---
    this.euler.setFromQuaternion(this.smoothQuat, 'YXZ');
    this.lastTelemetry.hasFace = true;
    this.lastTelemetry.yawDeg = THREE.MathUtils.radToDeg(this.euler.y);
    this.lastTelemetry.pitchDeg = THREE.MathUtils.radToDeg(this.euler.x);
    this.lastTelemetry.rollDeg = THREE.MathUtils.radToDeg(this.euler.z);
    this.lastTelemetry.jawPercent = Math.round(jawVal * 100);
    this.lastTelemetry.rangeCm = Math.round(rangeCm);
  }

  private updateHands(hands: TrackedHand[], map: ViewportMap, dtMs: number): void {
    const seen = new Set<'Left' | 'Right'>();

    for (const hand of hands) {
      seen.add(hand.handedness);
      const rig = hand.handedness === 'Left' ? this.leftHand : this.rightHand;
      const smoothed: Landmark3D[] = this.handSmoothers[hand.handedness].update(hand.landmarks, dtMs);
      const worldPts = smoothed.map((lm) => videoNormToWorld(lm.x, lm.y, lm.z, map, 0.85));
      rig.update(worldPts);
    }

    if (!seen.has('Left')) {
      this.leftHand.setVisible(false);
      this.handSmoothers.Left.reset();
    }
    if (!seen.has('Right')) {
      this.rightHand.setVisible(false);
      this.handSmoothers.Right.reset();
    }

    this.lastTelemetry.handCount = hands.length;
  }

  dispose(): void {
    this.skull.dispose();
    this.leftHand.dispose();
    this.rightHand.dispose();
    this.renderer.dispose();
  }
}
