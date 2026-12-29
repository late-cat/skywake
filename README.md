# Skywake

**Play it on VibeDock:** https://vibedock-games.vercel.app/#/play/1

A 3D electric hydrofoil (eFoil) racing game built with Three.js and Vite. Ride across Palm Bay, Glacier Lake, and Sunset Point through changing sea states — from glass calm to big swell — while carving arches, managing foil flight, and dodging buoys, sandbars, ice floes, and harbour traffic.

![Skywake swell chase view](docs/img/swell_chase.jpg)

## Features

- **Hydrofoil flight physics:** lift, drag, pitch/carve balance, breach recovery, and pumping (`src/board/flight.js`, `src/rider/balance.js`).
- **Dynamic ocean & atmosphere:** multi-wave spectrum surface with spray, wake, bow wave, volumetric clouds, and HDRI skies across sessions (`src/water/`, `src/world/sky.js`, `src/world/clouds.js`).
- **Three coastal venues:** Palm Bay, Glacier Lake, and Sunset Point with eroded mountain terrain bakes, coastal props, sea life, water traffic, and aircraft.
- **Rigged rider & animations:** two-bone IK surf stance layered with retargeted motion clips (`src/rider/rider.js`, `public/assets/anim/rider_moves.json`).
- **Audio & voice:** ambient waves, gulls, splashes, music loops, synthesised motor/wind sound, and voiced coaching lines from Mara (`src/audio/audio.js`).
- **Standalone water prototype:** included under `proto/water/`.

## Getting Started

```bash
npm install
npm run dev
```

Open the local URL printed by Vite (defaults to `http://127.0.0.1:5291`).

To build for production:

```bash
npm run build
```

## Tools

- `node tools/simflight.mjs [wing] [mast] [secs]` — headless check of flight physics, takeoff speed, falls, and battery across sea states.
- `node tools/checkcourse.mjs` — verifies course arches and checkpoints sit in open water.
- `node tools/erode.mjs [seed]` — generates eroded mountain terrain heightmap, normal, mask, and occlusion bakes.
- `node tools/glbinfo.mjs` — prints triangle/mesh stats for GLB models.

## Screenshots

| Glass calm | Reef | Big swell |
| --- | --- | --- |
| ![Glass calm](docs/img/glass_chase.jpg) | ![Reef](docs/img/reef_chase.jpg) | ![Big swell](docs/img/big_chase.jpg) |

## Assets & Licences

Third-party 3D models, HDRI skies, textures, fonts, audio, and animation packs are documented with their full licences and attributions in [ASSETS.md](ASSETS.md) and credited inside the game's Controls screen.
