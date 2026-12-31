export interface CameraError {
  code: 'permission-denied' | 'not-found' | 'in-use' | 'unsupported' | 'unknown';
  message: string;
}

/**
 * Manages live front-facing webcam capture into a single HTMLVideoElement.
 * All camera frames stay strictly in the browser.
 */
export class CameraManager {
  private stream: MediaStream | null = null;
  private _active = false;

  constructor(private readonly video: HTMLVideoElement) {
    this.video.playsInline = true;
    this.video.muted = true;
    this.video.autoplay = true;
  }

  get active(): boolean {
    return this._active;
  }

  get isMirrored(): boolean {
    return true;
  }

  get isReady(): boolean {
    return (
      this.video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA &&
      this.video.videoWidth > 0 &&
      this.video.videoHeight > 0
    );
  }

  async start(): Promise<void> {
    this.stop();

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw {
        code: 'unsupported',
        message: 'Camera access is not supported in this browser. Try a modern version of Chrome, Edge, Firefox, or Safari.',
      } satisfies CameraError;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: 'user',
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
        audio: false,
      });

      this.stream = stream;
      this.video.srcObject = stream;
      this._active = true;
      await this.video.play();
    } catch (err) {
      this.stop();
      throw this.normalizeError(err);
    }
  }

  stop(): void {
    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        track.stop();
      }
      this.stream = null;
    }
    this.video.srcObject = null;
    this._active = false;
  }

  private normalizeError(err: unknown): CameraError {
    if (err instanceof DOMException) {
      if (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError') {
        return {
          code: 'permission-denied',
          message:
            'Camera permission was denied. Allow camera access in your browser site settings, then click Retry.',
        };
      }
      if (err.name === 'NotFoundError' || err.name === 'DevicesNotFoundError') {
        return {
          code: 'not-found',
          message: 'No camera was detected on this device. Connect a webcam and click Retry.',
        };
      }
      if (err.name === 'NotReadableError' || err.name === 'TrackStartError') {
        return {
          code: 'in-use',
          message: 'Your camera is already in use by another app or tab. Close it and click Retry.',
        };
      }
    }
    return {
      code: 'unknown',
      message: 'Could not start the camera. Check your browser permissions and click Retry.',
    };
  }
}
