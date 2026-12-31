import * as THREE from 'three';
import { createXRayLineMaterial, createXRayMaterial } from './xrayMaterial';

export interface SkullRig {
  root: THREE.Group;
  jaw: THREE.Group;
  /** Local anchor between left and right eye socket centers. */
  eyeMidLocal: THREE.Vector3;
  /** Local distance between left and right eye socket centers. */
  eyeSpanLocal: number;
  /** Local anchor at the center of the upper incisor tips/gumline. */
  upperTeethLocal: THREE.Vector3;
  /** Local vertical distance from eye midpoint to upper teeth. */
  eyeToTeethLocal: number;
  /** Disposes all GPU geometries and materials created for the skull. */
  dispose: () => void;
}

/**
 * Helper to create a curved tooth crown geometry arranged along a dental arch.
 */
function createToothGeometry(width: number, height: number, depth: number, roundTop = true): THREE.BufferGeometry {
  const geo = new THREE.CapsuleGeometry(width * 0.48, Math.max(0.01, height - width * 0.92), 5, 10);
  geo.scale(1, 1, depth / Math.max(0.001, width));
  if (roundTop) {
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i);
      const x = pos.getX(i);
      // Slightly square off biting edge
      if (y < -height * 0.25) {
        pos.setX(i, x * 1.12);
      }
    }
    pos.needsUpdate = true;
    geo.computeVertexNormals();
  }
  return geo;
}

/**
 * Builds an anatomical, X-ray-ready procedural 3D human skull + articulated
 * mandible (lower jaw) with recessed eye sockets, zygomatic arches, triangular
 * nasal aperture, cranial suture highlights, and individual upper & lower teeth.
 *
 * Local coordinate convention (matches right-handed Three.js):
 * - Origin: roughly center of the face between nose bridge and upper cheeks
 * - +X: viewer's right (anatomical left)
 * - +Y: up (toward cranium)
 * - +Z: forward (toward camera)
 * - Approximate overall height: ~2.15 units, width: ~1.48 units
 */
export function createSkullRig(): SkullRig {
  const root = new THREE.Group();
  root.name = 'xray_skull_root';

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];

  const boneMat = createXRayMaterial({
    coreColor: 0x7c5fd1,
    rimColor: 0xf4edff,
    coreAlpha: 0.026,
    rimPower: 2.6,
    rimIntensity: 1.25,
    opacity: 0.85,
  });
  const detailMat = createXRayMaterial({
    coreColor: 0x9b82e0,
    rimColor: 0xffffff,
    coreAlpha: 0.04,
    rimPower: 2.25,
    rimIntensity: 1.38,
    opacity: 0.88,
  });
  const toothMat = createXRayMaterial({
    coreColor: 0xc8b8f8,
    rimColor: 0xffffff,
    coreAlpha: 0.16,
    rimPower: 1.5,
    rimIntensity: 1.65,
    opacity: 0.98,
  });
  const socketRimMat = createXRayMaterial({
    coreColor: 0x997ee8,
    rimColor: 0xf9f5ff,
    coreAlpha: 0.03,
    rimPower: 2.35,
    rimIntensity: 1.48,
    opacity: 0.9,
  });
  const sutureMat = createXRayLineMaterial(0xf5edff, 0.45);
  materials.push(boneMat, detailMat, toothMat, socketRimMat, sutureMat);

  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    geometries.push(g);
    return g;
  };

  // --- 1. Cranial vault (sculpted sphere with realistic parietal/occipital shape) ---
  const craniumGeo = trackGeo(new THREE.SphereGeometry(0.76, 40, 32));
  const cPos = craniumGeo.attributes.position;
  for (let i = 0; i < cPos.count; i++) {
    let x = cPos.getX(i);
    let y = cPos.getY(i);
    let z = cPos.getZ(i);

    // Narrow slightly at temples, widen at parietals
    const tempFactor = 1 - 0.1 * Math.max(0, 1 - Math.abs(y - 0.05) * 1.6) * Math.max(0, z + 0.15);
    x *= 0.94 * tempFactor;
    // Slight tall oval vault
    y *= 1.07;
    // Deeper back-to-front cranium
    z *= 1.15;

    // Flatten inferior skull base
    if (y < -0.25) {
      const t = Math.min(1, (-0.25 - y) / 0.55);
      y += t * 0.16;
      z -= t * 0.08;
      x *= 1 - t * 0.18;
    }
    // Slight frontal bossing (forehead)
    if (z > 0.25 && y > -0.1) {
      z += 0.05 * Math.cos(Math.min(1.5, Math.abs(x) * 1.8));
    }
    // Occipital rounding in back
    if (z < -0.45 && y < 0.2 && y > -0.4) {
      z -= 0.07 * (1 - Math.abs(y + 0.05) * 1.4);
    }

    cPos.setXYZ(i, x, y, z);
  }
  cPos.needsUpdate = true;
  craniumGeo.computeVertexNormals();
  const cranium = new THREE.Mesh(craniumGeo, boneMat);
  cranium.position.set(0, 0.43, -0.32);
  root.add(cranium);

  // Subtle cranial suture contour lines (coronal & sagittal)
  const coronalPts: THREE.Vector3[] = [];
  for (let i = -24; i <= 24; i++) {
    const a = (i / 24) * 1.25;
    coronalPts.push(new THREE.Vector3(Math.sin(a) * 0.72, 0.45 + Math.cos(a) * 0.79, -0.12 - Math.abs(Math.sin(a)) * 0.06));
  }
  root.add(new THREE.Line(trackGeo(new THREE.BufferGeometry().setFromPoints(coronalPts)), sutureMat));

  const sagittalPts: THREE.Vector3[] = [];
  for (let i = 0; i <= 24; i++) {
    const a = -0.35 + (i / 24) * 2.15;
    sagittalPts.push(new THREE.Vector3(0, 0.43 + Math.cos(a) * 0.81, -0.32 - Math.sin(a) * 0.86));
  }
  root.add(new THREE.Line(trackGeo(new THREE.BufferGeometry().setFromPoints(sagittalPts)), sutureMat));

  // --- 2. Supraorbital brow ridge ---
  const browPts = [
    new THREE.Vector3(-0.52, 0.26, 0.24),
    new THREE.Vector3(-0.34, 0.32, 0.39),
    new THREE.Vector3(-0.14, 0.29, 0.44),
    new THREE.Vector3(0.0, 0.27, 0.46),
    new THREE.Vector3(0.14, 0.29, 0.44),
    new THREE.Vector3(0.34, 0.32, 0.39),
    new THREE.Vector3(0.52, 0.26, 0.24),
  ];
  const browCurve = new THREE.CatmullRomCurve3(browPts);
  const browGeo = trackGeo(new THREE.TubeGeometry(browCurve, 32, 0.055, 10, false));
  browGeo.scale(1, 0.85, 1.1);
  root.add(new THREE.Mesh(browGeo, detailMat));

  // --- 3. Eye sockets (orbits) — deep rounded cavities with glowing rims ---
  const eyeX = 0.295;
  const eyeY = 0.14;
  const eyeZ = 0.35;

  for (const side of [-1, 1] as const) {
    // Orbital rim torus (slightly squared anatomical orbit)
    const rimGeo = trackGeo(new THREE.TorusGeometry(0.175, 0.026, 12, 32));
    const rPos = rimGeo.attributes.position;
    for (let i = 0; i < rPos.count; i++) {
      const px = rPos.getX(i);
      const py = rPos.getY(i);
      // Slight superomedial & inferolateral squaring
      const angle = Math.atan2(py, px);
      const square = 1 + 0.09 * Math.cos(4 * angle);
      rPos.setX(i, px * 1.12 * square);
      rPos.setY(i, py * 0.94 * square);
      // Slight backward curve laterally to follow face curvature
      rPos.setZ(i, rPos.getZ(i) - Math.abs(px) * 0.18);
    }
    rPos.needsUpdate = true;
    rimGeo.computeVertexNormals();
    const rim = new THREE.Mesh(rimGeo, socketRimMat);
    rim.position.set(side * eyeX, eyeY, eyeZ);
    rim.rotation.y = side * 0.24;
    rim.rotation.z = side * -0.06;
    root.add(rim);

    // Recessed inner orbital cone (creates crisp dark radiographic eye cavity)
    const cavityGeo = trackGeo(new THREE.CylinderGeometry(0.185, 0.055, 0.28, 22, 1, true));
    cavityGeo.rotateX(Math.PI * 0.5);
    cavityGeo.scale(1.08, 0.9, 1);
    const cavity = new THREE.Mesh(cavityGeo, boneMat);
    cavity.position.set(side * (eyeX - 0.02), eyeY + 0.005, eyeZ - 0.15);
    cavity.rotation.y = side * 0.18;
    root.add(cavity);
  }

  // --- 4. Nasal bridge & triangular nasal opening (piriform aperture) ---
  const nasalBridgeGeo = trackGeo(new THREE.CylinderGeometry(0.055, 0.085, 0.22, 10));
  const nbPos = nasalBridgeGeo.attributes.position;
  for (let i = 0; i < nbPos.count; i++) {
    const z = nbPos.getZ(i);
    if (z > 0) nbPos.setZ(i, z * 1.25);
  }
  nasalBridgeGeo.computeVertexNormals();
  const nasalBridge = new THREE.Mesh(nasalBridgeGeo, detailMat);
  nasalBridge.position.set(0, 0.13, 0.42);
  nasalBridge.rotation.x = -0.35;
  root.add(nasalBridge);

  // Pear-shaped nasal aperture rim
  const nasalRimCurve = new THREE.CatmullRomCurve3(
    [
      new THREE.Vector3(0, 0.07, 0.45),
      new THREE.Vector3(0.085, -0.06, 0.43),
      new THREE.Vector3(0.115, -0.18, 0.41),
      new THREE.Vector3(0.04, -0.22, 0.42),
      new THREE.Vector3(0, -0.20, 0.44),
      new THREE.Vector3(-0.04, -0.22, 0.42),
      new THREE.Vector3(-0.115, -0.18, 0.41),
      new THREE.Vector3(-0.085, -0.06, 0.43),
    ],
    true
  );
  root.add(new THREE.Mesh(trackGeo(new THREE.TubeGeometry(nasalRimCurve, 28, 0.021, 8, true)), socketRimMat));

  // Nasal septum (vomer) inside aperture
  const septumPts = [
    new THREE.Vector3(0, 0.06, 0.41),
    new THREE.Vector3(0, -0.20, 0.40),
  ];
  root.add(new THREE.Line(trackGeo(new THREE.BufferGeometry().setFromPoints(septumPts)), sutureMat));

  // --- 5. Cheekbones (zygomatic bones & arches) ---
  for (const side of [-1, 1] as const) {
    // Zygomatic arch sweeping back to temporal bone / ear with smoothly tapered closed ends
    const archCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(side * 0.34, -0.09, 0.30),
      new THREE.Vector3(side * 0.50, -0.075, 0.18),
      new THREE.Vector3(side * 0.63, -0.065, -0.02),
      new THREE.Vector3(side * 0.65, -0.055, -0.24),
      new THREE.Vector3(side * 0.53, -0.045, -0.44),
    ]);
    const archGeo = trackGeo(new THREE.TubeGeometry(archCurve, 28, 0.034, 10, false));
    const aPos = archGeo.attributes.position;
    for (let i = 0; i < aPos.count; i++) {
      const ringIdx = Math.floor(i / 11);
      const t = ringIdx / 28;
      // Smoothly taper tube radius to near-zero at both endpoints so there are no bright flat rings
      const taper = Math.sin(Math.min(1, Math.max(0, t)) * Math.PI);
      const c = archCurve.getPointAt(Math.min(1, Math.max(0, t)));
      const dx = aPos.getX(i) - c.x;
      const dy = (aPos.getY(i) - c.y) * 1.25;
      const dz = aPos.getZ(i) - c.z;
      aPos.setXYZ(i, c.x + dx * (0.15 + taper * 0.95), c.y + dy * (0.15 + taper * 0.95), c.z + dz * (0.15 + taper * 0.95));
    }
    aPos.needsUpdate = true;
    archGeo.computeVertexNormals();
    root.add(new THREE.Mesh(archGeo, boneMat));
  }

  // --- 6. Maxilla (sculpted rounded upper jaw, no flat cylinder caps) ---
  const maxillaGeo = trackGeo(new THREE.SphereGeometry(0.37, 28, 20, -Math.PI * 0.15, Math.PI * 1.3, Math.PI * 0.25, Math.PI * 0.6));
  maxillaGeo.scale(1.04, 0.86, 0.96);
  const maxilla = new THREE.Mesh(maxillaGeo, boneMat);
  maxilla.position.set(0, -0.22, 0.12);
  root.add(maxilla);

  // Alveolar horse-shoe arch supporting upper teeth (tapered smoothly at rear molars)
  const upperArchCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.275, -0.395, 0.06),
    new THREE.Vector3(-0.255, -0.40, 0.21),
    new THREE.Vector3(-0.185, -0.405, 0.35),
    new THREE.Vector3(-0.085, -0.41, 0.425),
    new THREE.Vector3(0.0, -0.41, 0.445),
    new THREE.Vector3(0.085, -0.41, 0.425),
    new THREE.Vector3(0.185, -0.405, 0.35),
    new THREE.Vector3(0.255, -0.40, 0.21),
    new THREE.Vector3(0.275, -0.395, 0.06),
  ]);
  root.add(new THREE.Mesh(trackGeo(new THREE.TubeGeometry(upperArchCurve, 28, 0.036, 8, false)), boneMat));

  // --- 7. Upper teeth (14 individual sculpted crowns) ---
  const toothCountHalf = 7;
  for (let i = -toothCountHalf; i < toothCountHalf; i++) {
    const idx = i + 0.5;
    const t = (idx + toothCountHalf) / (toothCountHalf * 2);
    const p = upperArchCurve.getPointAt(Math.max(0.02, Math.min(0.98, t)));
    const tangent = upperArchCurve.getTangentAt(Math.max(0.02, Math.min(0.98, t)));
    const absPos = Math.abs(idx);

    const isIncisor = absPos < 2;
    const isCanine = absPos >= 2 && absPos < 3;
    const width = isIncisor ? 0.052 : isCanine ? 0.048 : 0.055;
    const height = isIncisor ? 0.115 : isCanine ? 0.125 : 0.095;
    const depth = isIncisor ? 0.038 : 0.05;

    const geo = trackGeo(createToothGeometry(width, height, depth));
    const tooth = new THREE.Mesh(geo, toothMat);
    tooth.position.set(p.x, p.y - height * 0.45, p.z);
    tooth.rotation.y = Math.atan2(-tangent.z, tangent.x);
    root.add(tooth);
  }

  // --- 8. Articulated mandible (lower jaw + 14 lower teeth) ---
  const jaw = new THREE.Group();
  jaw.name = 'xray_mandible';
  // TMJ pivot location (near ear / condyle)
  const jawPivotY = -0.14;
  const jawPivotZ = -0.22;
  jaw.position.set(0, jawPivotY, jawPivotZ);
  root.add(jaw);

  // Local helper inside jaw space
  const jv = (x: number, y: number, z: number) => new THREE.Vector3(x, y - jawPivotY, z - jawPivotZ);

  // U-shaped mandibular body sweeping from left condyle -> ramus -> angle -> chin -> right condyle
  const mandibleCurve = new THREE.CatmullRomCurve3([
    jv(-0.46, -0.14, -0.20),
    jv(-0.47, -0.38, -0.21),
    jv(-0.44, -0.60, -0.16), // Left gonial angle
    jv(-0.34, -0.71, 0.08),
    jv(-0.22, -0.77, 0.28),
    jv(-0.08, -0.80, 0.41),
    jv(0.0, -0.81, 0.44), // Chin (mentum)
    jv(0.08, -0.80, 0.41),
    jv(0.22, -0.77, 0.28),
    jv(0.34, -0.71, 0.08),
    jv(0.44, -0.60, -0.16), // Right gonial angle
    jv(0.47, -0.38, -0.21),
    jv(0.46, -0.14, -0.20),
  ]);
  const mandibleGeo = trackGeo(new THREE.TubeGeometry(mandibleCurve, 44, 0.078, 12, false));
  const mPos = mandibleGeo.attributes.position;
  for (let i = 0; i < mPos.count; i++) {
    // Flatten slightly laterally on rami for authentic flat jaw silhouette
    const mx = mPos.getX(i);
    if (Math.abs(mx) > 0.34) {
      mPos.setX(i, mx * 0.96);
    }
  }
  mandibleGeo.computeVertexNormals();
  jaw.add(new THREE.Mesh(mandibleGeo, detailMat));

  // Chin prominence plate
  const chinGeo = trackGeo(new THREE.SphereGeometry(0.145, 16, 12));
  chinGeo.scale(1.15, 0.85, 0.72);
  const chin = new THREE.Mesh(chinGeo, boneMat);
  chin.position.copy(jv(0, -0.78, 0.39));
  jaw.add(chin);

  // Lower teeth arch
  const lowerArchCurve = new THREE.CatmullRomCurve3([
    jv(-0.255, -0.57, 0.07),
    jv(-0.235, -0.565, 0.22),
    jv(-0.17, -0.56, 0.35),
    jv(-0.078, -0.555, 0.415),
    jv(0.0, -0.555, 0.43),
    jv(0.078, -0.555, 0.415),
    jv(0.17, -0.56, 0.35),
    jv(0.235, -0.565, 0.22),
    jv(0.255, -0.57, 0.07),
  ]);
  jaw.add(new THREE.Mesh(trackGeo(new THREE.TubeGeometry(lowerArchCurve, 26, 0.036, 8, false)), detailMat));

  for (let i = -toothCountHalf; i < toothCountHalf; i++) {
    const idx = i + 0.5;
    const t = (idx + toothCountHalf) / (toothCountHalf * 2);
    const p = lowerArchCurve.getPointAt(Math.max(0.02, Math.min(0.98, t)));
    const tangent = lowerArchCurve.getTangentAt(Math.max(0.02, Math.min(0.98, t)));
    const absPos = Math.abs(idx);

    const isIncisor = absPos < 2;
    const width = isIncisor ? 0.039 : 0.046;
    const height = isIncisor ? 0.082 : 0.074;
    const depth = isIncisor ? 0.034 : 0.044;

    const geo = trackGeo(createToothGeometry(width, height, depth));
    const tooth = new THREE.Mesh(geo, toothMat);
    tooth.position.set(p.x, p.y + height * 0.44, p.z);
    tooth.rotation.y = Math.atan2(-tangent.z, tangent.x);
    jaw.add(tooth);
  }

  // Exact alignment anchors in local skull coordinates
  const eyeMidLocal = new THREE.Vector3(0, eyeY, eyeZ);
  const eyeSpanLocal = eyeX * 2;
  const upperTeethLocal = new THREE.Vector3(0, -0.47, 0.445);
  const eyeToTeethLocal = eyeMidLocal.y - upperTeethLocal.y;

  const dispose = () => {
    for (const g of geometries) g.dispose();
    for (const m of materials) m.dispose();
  };

  return {
    root,
    jaw,
    eyeMidLocal,
    eyeSpanLocal,
    upperTeethLocal,
    eyeToTeethLocal,
    dispose,
  };
}
