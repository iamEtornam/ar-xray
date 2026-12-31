<div align="center">

# AR X-Ray Playground

**Real-time, privacy-first browser AR X-ray lens powered by MediaPipe & Three.js.**

Reveal a glowing translucent 3D skull and articulated hand bones inside interactive scan windows — with zero server uploads and zero double-glow overlaps.

<p>
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-5.8-3178C6?logo=typescript&logoColor=white" />
  <img alt="Vite" src="https://img.shields.io/badge/Vite-6-646CFF?logo=vite&logoColor=white" />
  <img alt="Three.js" src="https://img.shields.io/badge/Three.js-WebGL-000000?logo=threedotjs&logoColor=white" />
  <img alt="MediaPipe" src="https://img.shields.io/badge/MediaPipe-Tasks%20Vision-0097A7" />
  <img alt="License: MIT" src="https://img.shields.io/badge/License-MIT-8F74D8" />
</p>

</div>

---

## Preview

<p align="center">
  <img src="docs/screenshots/xray-tracking.png" alt="AR X-Ray Playground live skull and hand tracking inside a horizontal scan window" width="85%" />
</p>

---

## Highlights

- **100% In-Browser & Private** — Camera frames, ML inference, and 3D rendering never leave your device. Both MediaPipe task models and the WASM runtime are bundled locally under `public/`.
- **Union-Clipped X-Ray Compositing** — The skull and both hands render once into a transparent Three.js layer and are clipped to the mathematical union of all scan rectangles (`ctx.clip('nonzero')`). Overlapping windows never double the glow or tint.
- **Interactive Scan Windows** — Draw new windows by pinching thumb & index finger or dragging on empty space. Click to **select**, drag to **move**, drag any of the **8 corner/edge handles** to **resize**, and click the **`×` badge** (or press `Delete` / `Backspace`) to **delete**.
- **Anatomical 3D Skull & Articulated Hands** — A custom GLSL Fresnel shader produces translucent pale-violet bone interiors with crisp white-lavender contours:
  - **Skull & Mandible**: Cranial vault, suture lines, recessed eye sockets, tapered zygomatic arches, triangular nasal opening, smooth rounded maxilla, and 28 sculpted upper & lower teeth driven by live jaw-open tracking.
  - **Distinct Left & Right Hands**: Wrist carpal clusters, 5 metacarpals, tapered phalanges, and knuckle epiphyses aligned to all 21 landmarks.
- **Single Shared Coordinate Pipeline** — Cover-crop math, DPR scaling, viewport resize, and selfie mirroring (applied strictly once) all live in one module so video, landmarks, 3D bones, and masks stay locked together.

---

## Quick Start

### Prerequisites

- **Node.js 18+**
- A modern browser with WebGL and camera access (Chrome, Edge, Firefox, or Safari)

### Install & Run

```bash
npm install
npm run dev
```

Open the local URL printed by Vite (default: `http://localhost:5173/`).

### Test & Build

```bash
# Run unit tests (coordinate math, mirroring, drag directions, move/resize/delete, pinch hysteresis)
npm test

# Type-check and build for production
npm run build

# Preview the production bundle locally
npm run preview
```

---

## Controls

| Action | Gesture / Input |
| --- | --- |
| **Draw new window** | Pinch thumb & index finger, drag, and release — or drag on empty space with mouse/touch |
| **Select window** | Click or tap inside any scan window (brings it to the front) |
| **Move window** | Drag the interior of any scan window |
| **Resize window** | Drag any of the **8 handles** (4 corners + 4 edge midpoints) |
| **Delete window** | Click the **`×` badge** on the selected window, press `Delete` / `Backspace`, or click `Delete` |
| **Undo** | Click `Undo` or press `Ctrl / Cmd + Z` (full snapshot history for create, move, resize, delete, clear) |
| **Clear / Reset** | Remove all windows or restore the default center horizontal window |
| **Toggle HUD** | Show or hide the face tracking reticle and telemetry readout |

---

## Architecture

```mermaid
flowchart LR
  A["Live Webcam"] --> B["Shared ViewportMap<br/>(crop · resize · DPR · single mirror)"]
  A --> C["MediaPipe Tasks Vision<br/>FaceLandmarker + HandLandmarker"]
  C --> D["Adaptive Smoothing"]
  B --> E["Three.js Transparent Layer<br/>Skull + Left/Right Hands"]
  D --> E
  B --> F["2D Union-Clipped Compositor<br/>(zero double-glow)"]
  E --> F
  G["WindowManager<br/>select · move · resize · delete · pinch"] --> F
```

```text
src/
  camera/cameraManager.ts       # Live webcam capture & error recovery
  core/coordinateMap.ts         # Single source of truth for crop, resize, DPR, and mirroring
  core/coordinateMap.test.ts    # Vitest unit tests for math & window interactions
  core/smoothing.ts             # Velocity-adaptive exponential smoothing
  interaction/windowManager.ts  # Select, move, 8-handle resize, delete, pinch hysteresis, undo
  render/xrayMaterial.ts        # Custom GLSL Fresnel pale-violet X-ray shader
  render/skullBuilder.ts        # Procedural anatomical skull + articulated mandible
  render/handRig.ts             # Distinct Left/Right 21-landmark hand skeleton rigs
  render/sceneRenderer.ts       # Single transparent Three.js orthographic layer
  render/compositor.ts          # Union-clipped compositor, ruler ticks, brackets, handles, HUD
  tracking/tracker.ts           # Local MediaPipe Face & Hand Landmarker wrapper (GPU → CPU)
  main.ts                       # Bootstrap, UI controls, animation loop
```

---

## Privacy

All video capture, landmark inference, and WebGL rendering execute locally inside your browser. No frames, landmarks, or telemetry are sent to any server.

## Assets & Attribution

- **MediaPipe Tasks Vision** (`public/models/face_landmarker.task`, `public/models/hand_landmarker.task`, `public/wasm/*`) — Google MediaPipe, licensed under the [Apache License 2.0](https://github.com/google-ai-edge/mediapipe/blob/master/LICENSE).
- **Skull & Hand 3D Geometry** — Procedurally generated in TypeScript (`src/render/skullBuilder.ts`, `src/render/handRig.ts`) using [Three.js](https://threejs.org/) (MIT License).

## Contributing

Contributions are welcome! See [CONTRIBUTING.md](CONTRIBUTING.md) for local setup and guidelines.

## License

Released under the [MIT License](LICENSE).
