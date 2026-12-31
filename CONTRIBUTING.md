# Contributing

Thanks for helping improve **AR X-Ray Playground**!

## Development Setup

```bash
npm install
npm run dev
```

## Before Opening a Pull Request

Make sure tests, type-checking, and the production build all pass:

```bash
npm test
npm run build
```

## Code Organization

Keep camera capture, ML tracking, 3D rendering, coordinate mapping, and window interaction cleanly decoupled:

- `src/core/coordinateMap.ts` — Single source of truth for cover-crop, DPR, resize, and mirroring. Apply selfie mirroring strictly once here.
- `src/interaction/windowManager.ts` — Pure state & hit-testing logic (easy to unit test in Vitest without DOM/WebGL).
- `src/render/` — Custom GLSL X-ray shader, procedural skull & hand rigs, Three.js scene renderer, and 2D union-clipped compositor.
- `src/tracking/` — MediaPipe Tasks Vision wrapper using locally bundled models under `public/models/` and `public/wasm/`.
