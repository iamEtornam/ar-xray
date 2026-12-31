import * as THREE from 'three';
import type { Point3D } from '../types';
import { createXRayMaterial } from './xrayMaterial';

/**
 * MediaPipe 21-landmark hand bone topology:
 * 0: WRIST
 * 1-4: THUMB (CMC, MCP, IP, TIP)
 * 5-8: INDEX (MCP, PIP, DIP, TIP)
 * 9-12: MIDDLE (MCP, PIP, DIP, TIP)
 * 13-16: RING (MCP, PIP, DIP, TIP)
 * 17-20: PINKY (MCP, PIP, DIP, TIP)
 */
const HAND_SEGMENTS: ReadonlyArray<{
  a: number;
  b: number;
  kind: 'metacarpal' | 'proximal' | 'middle' | 'distal';
  thickness: number;
}> = [
  // Metacarpals (palm)
  { a: 0, b: 1, kind: 'metacarpal', thickness: 1.08 },
  { a: 0, b: 5, kind: 'metacarpal', thickness: 1.05 },
  { a: 0, b: 9, kind: 'metacarpal', thickness: 1.02 },
  { a: 0, b: 13, kind: 'metacarpal', thickness: 0.96 },
  { a: 0, b: 17, kind: 'metacarpal', thickness: 0.94 },

  // Thumb phalanges
  { a: 1, b: 2, kind: 'proximal', thickness: 1.04 },
  { a: 2, b: 3, kind: 'middle', thickness: 0.96 },
  { a: 3, b: 4, kind: 'distal', thickness: 0.84 },

  // Index finger
  { a: 5, b: 6, kind: 'proximal', thickness: 0.96 },
  { a: 6, b: 7, kind: 'middle', thickness: 0.82 },
  { a: 7, b: 8, kind: 'distal', thickness: 0.68 },

  // Middle finger
  { a: 9, b: 10, kind: 'proximal', thickness: 1.0 },
  { a: 10, b: 11, kind: 'middle', thickness: 0.86 },
  { a: 11, b: 12, kind: 'distal', thickness: 0.72 },

  // Ring finger
  { a: 13, b: 14, kind: 'proximal', thickness: 0.92 },
  { a: 14, b: 15, kind: 'middle', thickness: 0.78 },
  { a: 15, b: 16, kind: 'distal', thickness: 0.65 },

  // Pinky finger
  { a: 17, b: 18, kind: 'proximal', thickness: 0.82 },
  { a: 18, b: 19, kind: 'middle', thickness: 0.7 },
  { a: 19, b: 20, kind: 'distal', thickness: 0.58 },
];

/**
 * Generates an anatomical long-bone LatheGeometry aligned along +Y from y=0 to y=1.
 * Features flared proximal/distal epiphyses (knuckle heads) and a slender concave shaft.
 */
function createPhalanxGeometry(distalTaper = 0.86): THREE.LatheGeometry {
  const pts: THREE.Vector2[] = [
    new THREE.Vector2(0.0, 0.0),
    new THREE.Vector2(0.095, 0.02),
    new THREE.Vector2(0.145, 0.08),
    new THREE.Vector2(0.135, 0.16),
    new THREE.Vector2(0.075, 0.30),
    new THREE.Vector2(0.062, 0.50),
    new THREE.Vector2(0.068, 0.72),
    new THREE.Vector2(0.125 * distalTaper, 0.86),
    new THREE.Vector2(0.12 * distalTaper, 0.94),
    new THREE.Vector2(0.075 * distalTaper, 0.985),
    new THREE.Vector2(0.0, 1.0),
  ];
  return new THREE.LatheGeometry(pts, 14);
}

/**
 * Creates a rounded distal fingertip tuft bone aligned along +Y from y=0 to y=1.
 */
function createDistalGeometry(): THREE.LatheGeometry {
  const pts: THREE.Vector2[] = [
    new THREE.Vector2(0.0, 0.0),
    new THREE.Vector2(0.09, 0.03),
    new THREE.Vector2(0.125, 0.12),
    new THREE.Vector2(0.07, 0.34),
    new THREE.Vector2(0.056, 0.58),
    new THREE.Vector2(0.082, 0.80),
    new THREE.Vector2(0.072, 0.92),
    new THREE.Vector2(0.04, 0.98),
    new THREE.Vector2(0.0, 1.0),
  ];
  return new THREE.LatheGeometry(pts, 14);
}

export interface HandSkeletonRig {
  readonly handedness: 'Left' | 'Right';
  readonly group: THREE.Group;
  update(worldLandmarks: Point3D[]): void;
  setVisible(visible: boolean): void;
  dispose(): void;
}

const UP = new THREE.Vector3(0, 1, 0);
const tmpA = new THREE.Vector3();
const tmpB = new THREE.Vector3();
const tmpDir = new THREE.Vector3();
const tmpQuat = new THREE.Quaternion();
const tmpPalmX = new THREE.Vector3();
const tmpPalmY = new THREE.Vector3();
const tmpPalmZ = new THREE.Vector3();
const tmpWrist = new THREE.Vector3();
const tmpMat = new THREE.Matrix4();

/**
 * Articulated procedural hand skeleton for either the Left or Right hand.
 * Distinct rig instances ensure left and right hands never swap or merge state.
 */
export function createHandSkeletonRig(handedness: 'Left' | 'Right'): HandSkeletonRig {
  const group = new THREE.Group();
  group.name = `xray_hand_${handedness.toLowerCase()}`;
  group.visible = false;

  const isLeft = handedness === 'Left';
  const boneMat = createXRayMaterial({
    coreColor: isLeft ? 0x8268db : 0x8e6ee0,
    rimColor: isLeft ? 0xf3ecff : 0xfaf0ff,
    coreAlpha: 0.055,
    rimPower: 2.05,
    rimIntensity: 1.5,
    opacity: 0.93,
  });
  const knuckleMat = createXRayMaterial({
    coreColor: 0xa992eb,
    rimColor: 0xffffff,
    coreAlpha: 0.085,
    rimPower: 1.65,
    rimIntensity: 1.6,
    opacity: 0.96,
  });

  const metacarpalGeo = createPhalanxGeometry(0.92);
  const proximalGeo = createPhalanxGeometry(0.84);
  const middleGeo = createPhalanxGeometry(0.8);
  const distalGeo = createDistalGeometry();
  const jointGeo = new THREE.SphereGeometry(0.115, 12, 10);
  const carpalGeo = new THREE.IcosahedronGeometry(0.115, 1);

  const segmentMeshes = HAND_SEGMENTS.map((seg) => {
    const geo =
      seg.kind === 'metacarpal'
        ? metacarpalGeo
        : seg.kind === 'proximal'
          ? proximalGeo
          : seg.kind === 'middle'
            ? middleGeo
            : distalGeo;
    const mesh = new THREE.Mesh(geo, boneMat);
    group.add(mesh);
    return { mesh, seg };
  });

  // Knuckle / joint epiphysis orbs at landmarks 1..19 (skip wrist and tips)
  const jointIndices = [1, 2, 3, 5, 6, 7, 9, 10, 11, 13, 14, 15, 17, 18, 19];
  const jointMeshes = jointIndices.map((idx) => {
    const mesh = new THREE.Mesh(jointGeo, knuckleMat);
    group.add(mesh);
    return { idx, mesh };
  });

  // 7 small carpal ossicles clustered at the wrist base (inspired by reference frame 00:16)
  const carpalOffsets = [
    new THREE.Vector3(-0.34, 0.02, 0.02),
    new THREE.Vector3(-0.14, 0.09, -0.02),
    new THREE.Vector3(0.08, 0.11, 0.02),
    new THREE.Vector3(0.30, 0.04, -0.01),
    new THREE.Vector3(-0.24, -0.14, 0.01),
    new THREE.Vector3(0.0, -0.15, -0.02),
    new THREE.Vector3(0.22, -0.13, 0.01),
  ];
  const carpalGroup = new THREE.Group();
  for (let i = 0; i < carpalOffsets.length; i++) {
    const c = new THREE.Mesh(carpalGeo, knuckleMat);
    c.position.copy(carpalOffsets[i]);
    const sx = 1.0 + (i % 3) * 0.14;
    const sy = 0.8 + ((i + 1) % 2) * 0.18;
    c.scale.set(sx, sy, 0.85);
    carpalGroup.add(c);
  }
  group.add(carpalGroup);

  function update(worldLandmarks: Point3D[]): void {
    if (worldLandmarks.length < 21) {
      group.visible = false;
      return;
    }
    group.visible = true;

    // Estimate palm width in world units for proportional bone thickness
    const iMcp = worldLandmarks[5];
    const pMcp = worldLandmarks[17];
    const palmWidth = Math.max(
      12,
      Math.hypot(pMcp.x - iMcp.x, pMcp.y - iMcp.y, pMcp.z - iMcp.z)
    );
    const baseRadius = palmWidth * 0.82;

    // Update each bone segment
    for (const { mesh, seg } of segmentMeshes) {
      const a = worldLandmarks[seg.a];
      const b = worldLandmarks[seg.b];
      tmpA.set(a.x, a.y, a.z);
      tmpB.set(b.x, b.y, b.z);
      tmpDir.subVectors(tmpB, tmpA);
      const len = tmpDir.length();
      if (len < 1e-3) {
        mesh.visible = false;
        continue;
      }
      mesh.visible = true;
      tmpDir.divideScalar(len);
      tmpQuat.setFromUnitVectors(UP, tmpDir);

      mesh.position.copy(tmpA);
      mesh.quaternion.copy(tmpQuat);
      // Slight radial taper for realistic slender phalanges & metacarpals
      const rScale = baseRadius * seg.thickness * (seg.kind === 'metacarpal' ? 0.62 : 0.66);
      const cappedR = Math.min(rScale, len * 0.9);
      mesh.scale.set(cappedR, len, cappedR * 0.88);
    }

    // Update knuckle joint spheres
    for (const { idx, mesh } of jointMeshes) {
      const lm = worldLandmarks[idx];
      mesh.position.set(lm.x, lm.y, lm.z);
      const isMcp = idx === 1 || idx === 5 || idx === 9 || idx === 13 || idx === 17;
      const s = palmWidth * (isMcp ? 0.56 : 0.42);
      mesh.scale.set(s, s * 0.92, s * 0.82);
    }

    // Position and orient the wrist carpal cluster using palm frame
    const w = worldLandmarks[0];
    const mMcp = worldLandmarks[9];
    tmpWrist.set(w.x, w.y, w.z);
    tmpPalmX.set(pMcp.x - iMcp.x, pMcp.y - iMcp.y, pMcp.z - iMcp.z).normalize();
    tmpPalmY.set(mMcp.x - w.x, mMcp.y - w.y, mMcp.z - w.z).normalize();
    tmpPalmZ.crossVectors(tmpPalmX, tmpPalmY).normalize();
    tmpPalmY.crossVectors(tmpPalmZ, tmpPalmX).normalize();

    tmpMat.makeBasis(tmpPalmX, tmpPalmY, tmpPalmZ);
    carpalGroup.position.copy(tmpWrist);
    carpalGroup.quaternion.setFromRotationMatrix(tmpMat);
    carpalGroup.scale.setScalar(palmWidth * 0.72);
  }

  function setVisible(visible: boolean): void {
    group.visible = visible;
  }

  function dispose(): void {
    metacarpalGeo.dispose();
    proximalGeo.dispose();
    middleGeo.dispose();
    distalGeo.dispose();
    jointGeo.dispose();
    carpalGeo.dispose();
    boneMat.dispose();
    knuckleMat.dispose();
  }

  return { handedness, group, update, setVisible, dispose };
}
