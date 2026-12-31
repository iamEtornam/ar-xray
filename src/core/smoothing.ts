import type { Landmark3D } from '../types';

/**
 * Adaptive exponential smoothing factor based on frame delta time.
 * Keeps motion responsive at varying framerates while reducing jitter.
 */
export function smoothAlpha(dtMs: number, cutoffHz: number): number {
  const dt = Math.max(0.001, Math.min(0.1, dtMs / 1000));
  const tau = 1 / (2 * Math.PI * Math.max(0.1, cutoffHz));
  return 1 - Math.exp(-dt / tau);
}

export class ScalarSmoother {
  private value: number | null = null;

  constructor(private readonly cutoffHz = 8) {}

  update(next: number, dtMs: number): number {
    if (this.value === null) {
      this.value = next;
      return next;
    }
    const a = smoothAlpha(dtMs, this.cutoffHz);
    this.value += (next - this.value) * a;
    return this.value;
  }

  reset(): void {
    this.value = null;
  }
}

export class Vec3Smoother {
  private value: Landmark3D | null = null;

  constructor(private readonly minCutoffHz = 6, private readonly speedGain = 0.08) {}

  update(next: Landmark3D, dtMs: number): Landmark3D {
    if (this.value === null) {
      this.value = { x: next.x, y: next.y, z: next.z };
      return { ...this.value };
    }
    const dx = next.x - this.value.x;
    const dy = next.y - this.value.y;
    const dz = next.z - this.value.z;
    const dist = Math.hypot(dx, dy, dz);
    const cutoff = this.minCutoffHz + dist * this.speedGain;
    const a = smoothAlpha(dtMs, Math.min(30, cutoff));
    this.value.x += dx * a;
    this.value.y += dy * a;
    this.value.z += dz * a;
    return { ...this.value };
  }

  reset(): void {
    this.value = null;
  }
}

/**
 * Smooths an array of 3D landmarks with velocity-adaptive cutoff so slow holds
 * are rock-steady while fast curls/turns stay snappy.
 */
export class LandmarkArraySmoother {
  private smoothers: Vec3Smoother[] = [];

  constructor(
    count: number,
    private readonly minCutoffHz = 7,
    private readonly speedGain = 0.12
  ) {
    this.smoothers = Array.from(
      { length: count },
      () => new Vec3Smoother(this.minCutoffHz, this.speedGain)
    );
  }

  update(landmarks: Landmark3D[], dtMs: number): Landmark3D[] {
    if (landmarks.length !== this.smoothers.length) {
      this.smoothers = Array.from(
        { length: landmarks.length },
        () => new Vec3Smoother(this.minCutoffHz, this.speedGain)
      );
    }
    return landmarks.map((lm, i) => this.smoothers[i].update(lm, dtMs));
  }

  reset(): void {
    for (const s of this.smoothers) {
      s.reset();
    }
  }
}
