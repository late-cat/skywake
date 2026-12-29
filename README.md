<div align="center">

# Skywake

**A 3D electric hydrofoil (eFoil) racing game built with Three.js and Vite.**

Carve across coastal bays, alpine lakes, and open-ocean swells — balancing lift, drag, pitch, and battery charge through changing sea states.

[![Play on VibeDock](https://img.shields.io/badge/Play%20on-VibeDock-0ea5e9?style=for-the-badge)](https://vibedock-games.vercel.app/#/play/1)
[![Three.js](https://img.shields.io/badge/Three.js-0.187-000000?style=for-the-badge&logo=three.js)](https://threejs.org/)
[![Vite](https://img.shields.io/badge/Vite-8.4-646cff?style=for-the-badge&logo=vite&logoColor=white)](https://vite.dev/)
[![JavaScript](https://img.shields.io/badge/JavaScript-ESM-f7df1e?style=for-the-badge&logo=javascript&logoColor=black)](https://developer.mozilla.org/en-US/docs/Web/JavaScript)

[**Play on VibeDock →**](https://vibedock-games.vercel.app/#/play/1) · [Features](#features) · [Venues & Stages](#venues--stages) · [Controls](#controls) · [Getting Started](#getting-started) · [Licences](#assets--licences)

<br>

![Skywake swell chase view](docs/img/swell_chase.jpg)

</div>

---

## Features

- **Real hydrofoil flight model:** Lift, drag, wing depth, breach recovery, foil pumping, balance decay, and battery management across selectable boards, masts, wings, and propellers (`src/board/flight.js`, `src/rider/balance.js`).
- **Dynamic ocean & atmosphere:** Multi-wave spectrum surface with spray, wake, bow wave, volumetric clouds, and 16 Poly Haven 2K HDRI skies (`src/water/`, `src/world/sky.js`, `src/world/clouds.js`).
- **Living coastal worlds:** Eroded mountain heightmap bakes, instanced foliage, beach crowds, boats, jet skis, kayaks, seaplanes, airliners, hot-air balloons, dolphins, sea turtles, manta rays, and patrolling sharks (`src/world/`).
- **Rigged rider & animation:** Two-bone IK surf stance solver layered over retargeted motion clips (`src/rider/rider.js`, `public/assets/anim/rider_moves.json`).
- **Audio & voiced coaching:** Ambient waves, gulls, splashes, looping music, synthesised motor/wind sound, and voiced coaching lines from Mara (`src/audio/audio.js`).
- **Keyboard, mouse & gamepad support:** Full controller mappings alongside keyboard/mouse controls.

## Venues & Stages

| Venue | Setting | Sea State | Stages |
| --- | --- | --- | --- |
| **Palm Bay** | Tropics · Morning | Glass → Lagoon → Reef | Take-off · Sandbar run · Harbour · Beach show |
| **Glacier Lake** | Mountains · Afternoon | Glass → Lake → Chop | Islet slalom · Pump lane · Race Kai · Seaplane run |
| **Sunset Point** | Rocky coast · Golden hour | Swell → Shark reef → Big swell | Swell glide · Shark reef · Yacht party · The Big One |

Progression unlocks faster boards (`Cruiser 5'4"`, `Carbon Sport 4'10"`, `Pro Racer 4'6"`), wings, masts, propellers, batteries, and liveries.

## Controls

| Action | Keyboard & Mouse | Gamepad |
| --- | --- | --- |
| Throttle (hold) | `Left Mouse` / `Space` | `RT` |
| Fly lower / higher | `W` / `S` | Left stick ↑ / ↓ |
| Carve left / right | `A` / `D` | Left stick ← / → |
| Boost (with throttle) | `Shift` | `X` / `LB` |
| Pump the foil | `E` (in rhythm) | `A` |
| Jump (at speed) | `F` | `B` |
| Mid-air spin / grab | `A` `D` spin · `W` nose · `S` tail | Left stick |
| Camera view | `C` | `Y` |
| Retry stage | `R` | `Back` |
| Hide / show HUD hints | `H` | — |
| Pause | `Esc` | `Start` |

## Screenshots

<table>
  <tr>
    <td align="center"><img src="docs/img/glass_chase.jpg" alt="Glass calm"><br><sub><b>Glass calm</b></sub></td>
    <td align="center"><img src="docs/img/chop_chase.jpg" alt="Chop"><br><sub><b>Harbour chop</b></sub></td>
  </tr>
  <tr>
    <td align="center"><img src="docs/img/reef_chase.jpg" alt="Reef"><br><sub><b>Reef run</b></sub></td>
    <td align="center"><img src="docs/img/big_chase.jpg" alt="Big swell"><br><sub><b>Big swell</b></sub></td>
  </tr>
</table>

## Getting Started

```bash
git clone https://github.com/late-cat/skywake.git
cd skywake
npm install
npm run dev
```

Open **`http://127.0.0.1:5291`** in your browser.

To create a production build:

```bash
npm run build
```

## Project Structure

```text
skywake/
├── index.html          # Game shell, menus, HUD and in-game credits
├── src/
│   ├── audio/          # SFX, music, motor/wind synth and voice playback
│   ├── board/          # Hydrofoil physics, procedural eFoil model and input
│   ├── game/           # Camera controller, run loop and story beats
│   ├── render/         # Post-processing render pipeline
│   ├── rider/          # Balance simulation and IK rider solver
│   ├── water/          # Wave spectrum, ocean shader, spray and wake
│   └── world/          # Skies, clouds, terrain, course, props, traffic & sea life
├── public/
│   ├── assets/         # GLB models, HDRIs, terrain bakes, textures, audio, voice
│   └── fonts/          # Self-hosted Barlow & Barlow Condensed (woff2)
├── proto/water/        # Standalone water surface prototype
├── tools/              # Flight physics check, course validator, terrain baker
└── ASSETS.md           # Full asset sources and licences
```

## Utility Scripts

| Command | Purpose |
| --- | --- |
| `node tools/simflight.mjs [wing] [mast] [secs]` | Headless flight check for ride height, takeoff speed, falls, and battery |
| `node tools/checkcourse.mjs` | Verifies arches and checkpoints sit in open water |
| `node tools/erode.mjs [seed]` | Generates eroded mountain heightmap, normal, mask, and occlusion bakes |
| `node tools/glbinfo.mjs` | Prints triangle and mesh statistics for GLB assets |

## Assets & Licences

All third-party 3D models (**Sketchfab CC BY 4.0**), skies and surface textures (**Poly Haven CC0**), sound effects and music (**OpenGameArt CC0**), animations (**Quaternius CC0**), voice synthesis (**Kokoro-82M Apache-2.0 / MIT**), and self-hosted fonts (**Google Fonts SIL OFL 1.1**) are documented in [ASSETS.md](ASSETS.md) and credited on the in-game Controls screen.

---

<div align="center"><sub>Created by <b>Bapi Mondal</b></sub></div>
