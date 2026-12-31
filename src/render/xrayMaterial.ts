import * as THREE from 'three';

export interface XRayMaterialOptions {
  /** Base translucent pale-violet interior tint. */
  coreColor?: THREE.ColorRepresentation;
  /** Bright radiographic edge / Fresnel contour color. */
  rimColor?: THREE.ColorRepresentation;
  /** Core alpha so the live webcam remains clearly visible through bones. */
  coreAlpha?: number;
  /** Fresnel exponent controlling contour sharpness (higher = finer edge lines). */
  rimPower?: number;
  /** Multiplier for bright edge intensity. */
  rimIntensity?: number;
  /** Overall opacity multiplier. */
  opacity?: number;
  /** Render both sides to reveal overlapping internal X-ray contours. */
  doubleSide?: boolean;
}

/**
 * Custom GLSL radiographic Fresnel shader producing translucent pale-violet
 * bone interiors with crisp, glowing white-lavender contours so the camera
 * feed shows clearly through the skeleton.
 */
export function createXRayMaterial(options: XRayMaterialOptions = {}): THREE.ShaderMaterial {
  const {
    coreColor = 0x8f74d8,
    rimColor = 0xf6efff,
    coreAlpha = 0.04,
    rimPower = 2.6,
    rimIntensity = 1.35,
    opacity = 0.92,
    doubleSide = true,
  } = options;

  return new THREE.ShaderMaterial({
    uniforms: {
      uCoreColor: { value: new THREE.Color(coreColor) },
      uRimColor: { value: new THREE.Color(rimColor) },
      uCoreAlpha: { value: coreAlpha },
      uRimPower: { value: rimPower },
      uRimIntensity: { value: rimIntensity },
      uOpacity: { value: opacity },
    },
    vertexShader: /* glsl */ `
      varying vec3 vNormalView;
      varying vec3 vViewPos;

      void main() {
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        vViewPos = -mvPosition.xyz;
        vNormalView = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uCoreColor;
      uniform vec3 uRimColor;
      uniform float uCoreAlpha;
      uniform float uRimPower;
      uniform float uRimIntensity;
      uniform float uOpacity;

      varying vec3 vNormalView;
      varying vec3 vViewPos;

      void main() {
        vec3 n = normalize(vNormalView);
        vec3 v = normalize(vViewPos);
        float ndotv = abs(dot(n, v));

        // Main broad X-ray silhouette falloff
        float rim = pow(clamp(1.0 - ndotv, 0.0, 1.0), uRimPower);
        // Ultra-fine crisp radiographic contour line
        float sharpRim = pow(clamp(1.0 - ndotv, 0.0, 1.0), uRimPower * 2.4);

        vec3 color = mix(uCoreColor, uRimColor, clamp(rim * 0.85 + sharpRim * 0.95, 0.0, 1.0));
        color *= (0.65 + rim * uRimIntensity + sharpRim * 0.85);

        float alpha = (uCoreAlpha + rim * 0.44 + sharpRim * 0.58) * uOpacity;
        gl_FragColor = vec4(color, clamp(alpha, 0.0, 0.95));
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: doubleSide ? THREE.DoubleSide : THREE.FrontSide,
  });
}

/**
 * Fine line material for cranial sutures, nasal septum hints, and subtle
 * radiographic structural contours.
 */
export function createXRayLineMaterial(
  color: THREE.ColorRepresentation = 0xf2e9ff,
  opacity = 0.52
): THREE.LineBasicMaterial {
  return new THREE.LineBasicMaterial({
    color,
    transparent: true,
    opacity,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
}
