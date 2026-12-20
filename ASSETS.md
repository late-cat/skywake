# Skywake assets: source and licence

## Code & Procedural Assets

| Asset | Source | Licence | Notes |
|---|---|---|---|
| eFoil board, mast, wings, pod, propeller | Code (`src/board/efoilModel.js`) | Own work | |
| Hand remote | Code (`src/rider/rider.js`, `createRemote`) | Own work | |
| Ocean, foam, wake | Code (`src/water/`) | Own work | |
| Buoys, spray, bow wave, holograms, clouds, stars, islands, arches, pickups, lighthouse, contrails, ice floes, kayak paddle, kite, synthesised motor and wind sounds | Code | Own work | |
| Eroded mountain bakes (`public/assets/terrain/<seed>_h.png`, `_n.webp`, `_m.webp`, `_a.webp`, `manifest.json`) | Code (`tools/erode.mjs`) | Own work | Gradient ridged noise + hydraulic droplet erosion + thermal talus + horizon occlusion |
| Level card pictures (`public/assets/levels/`) | In-game captures | Own work | |

## Custom Character, Sea Life & Beach Assets

| Asset | Source | Licence | Notes |
|---|---|---|---|
| `rider_a` (`public/assets/models/rider_a_rig.glb`, `rider_a_lo.glb`) | Custom rigged wetsuit rider model (mixamo-compatible 22-joint skeleton) | Project asset | Simplified LOD copy in `rider_a_lo.glb` |
| Sea life (`public/assets/models/`): `shark_a`, `dolphin_a`, `turtle_a`, `manta_a` | Custom 3D models | Project asset | Swimming animated in vertex shader (`src/world/sealife.js`) |
| Beach people (`public/assets/models/`): `beach_stand`, `beach_wave`, `beach_lie`, `beach_kid`, `beach_sit2`, `beach_couple` | Custom 3D models | Project asset | 9k–12k triangles; cheer and sway in code (`src/world/props.js`) |
| `beach_bar`, `race_arch`, `coach` (portrait `public/assets/ui/coach.webp`) | Custom 3D models | Project asset | `race_arch` kept as spare (course arches are built in code) |

## Poly Haven (CC0)

| Asset | Source | Licence | Notes |
|---|---|---|---|
| Skies (12 HDRIs, 2k, `public/assets/hdri/`): `kloppenheim_06`, `syferfontein_1d_clear`, `kloofendal_43d_clear`, `autumn_field`, `kloofendal_48d_partly_cloudy`, `sunflowers`, `rustig_koppie`, `lonely_road_afternoon`, `belfast_sunset`, `industrial_sunset`, `table_mountain_2`, `evening_road_01` (all `_puresky`) | Poly Haven | CC0 | 2k HDRIs |
| Additional skies (`public/assets/hdri/`): `pizzo_pernice` (Alpine Lake), `qwantani_noon` (Turquoise Lagoon), `kloppenheim_05` (Shark Reef), `qwantani_moonrise` (Night Glow), all `_puresky` | Poly Haven | CC0 | 2k HDRIs |
| Cliff & reef rocks: `coastal_cliff_04`, `coast_rocks_05`, `coast_rocks_03`, `coast_land_rocks_04` (`public/assets/models/`) | Poly Haven | CC0 | Simplified to 24k–70k triangles, WebP 1k textures, meshopt |
| Reef floor texture `coast_sand_rocks_02` (`public/assets/tex/`) | Poly Haven | CC0 | 1k WebP |
| Session card pictures (`public/assets/thumbs/`) | Poly Haven sky previews (top 60%) | CC0 | |
| Terrain textures (`public/assets/tex/`): `aerial_rocks_02`, `aerial_grass_rock`, `aerial_beach_01` (diffuse + normal), `snow_field_aerial` (diffuse) | Poly Haven | CC0 | 2k WebP (`snow_field_aerial` 1k) |
| Cliff rock (`public/assets/tex/cliff_side_diff.webp`, `cliff_side_nor.webp`) | Poly Haven "Cliff Side", https://polyhaven.com/a/cliff_side | CC0 | 2k WebP; Sunset Point cliff walls |
| Driftwood bark (`public/assets/tex/bark_willow_02_*.webp`) | Poly Haven "Bark Willow 02", https://polyhaven.com/a/bark_willow_02 | CC0 | 1k WebP |
| Drifting logs (`public/assets/models/log_a.glb`, `log_b.glb`) | Poly Haven "Dead Tree Trunk 02" https://polyhaven.com/a/dead_tree_trunk_02 and "Dead Tree Trunk" https://polyhaven.com/a/dead_tree_trunk | CC0 | Simplified, 1k WebP textures |

## Sketchfab (CC BY 4.0)

All Sketchfab models below are credited inside the game's Controls screen. Simplified, converted to WebP textures, and meshopt-compressed.

| Asset | Source | Licence | Notes |
|---|---|---|---|
| `boat_fast`, `boat_fast_lo` (`public/assets/models/`) | Sketchfab: "Fast Boat 13" by agt14032013, https://sketchfab.com/3d-models/fast-boat-13-103ea93e5f6f4d8b95af626c08e60421 | CC BY 4.0 | Includes simplified LOD copy |
| `jetski_a`, `jetski_a_lo` (`public/assets/models/`) | Sketchfab: "Jet-ski" by COCO-3001, https://sketchfab.com/3d-models/jet-ski-09cf3ad623e24e96ba7067e7f65a3fc0 | CC BY 4.0 | Includes simplified LOD copy |
| `jetski_b`, `jetski_b_lo` (`public/assets/models/`) | Sketchfab: "Jet Ski (RWB)" by knightowl26, https://sketchfab.com/3d-models/jet-ski-rwb-5091bd9321cc420cabad353e98178c69 | CC BY 4.0 | Includes simplified LOD copy |
| `sailboat` (`public/assets/models/sailboat.glb`) | Sketchfab: "Sailboat" by sergeif, https://sketchfab.com/3d-models/sailboat-76d0b1e24be14d2f9a524bfce3001aeb | CC BY 4.0 | |
| `balloons_a` (`public/assets/models/balloons_a.glb`) | Sketchfab: "UNDERPOLY: Free Hot-Air Balloons" by underpolyproject, https://sketchfab.com/3d-models/underpoly-free-hot-air-balloons-e57c211493db4b4fba6474e608a6e696 | CC BY 4.0 | |
| `balloon_b` (`public/assets/models/balloon_b.glb`) | Sketchfab: "Hot Air Balloon" by volbergd, https://sketchfab.com/3d-models/hot-air-balloon-a0fe31afa2274bd78a13bbbf06f30aaa | CC BY 4.0 | |
| `airliner` (`public/assets/models/airliner.glb`) | Sketchfab: "Boeing787" by manilov.ap, https://sketchfab.com/3d-models/boeing787-b6984cf34f894d3d9ca3b696dca1c77a | CC BY 4.0 | |
| `seaplane` (`public/assets/models/seaplane.glb`) | Sketchfab: "SeaPlane Cessna 172" by ioai25312, https://sketchfab.com/3d-models/seaplane-cessna-172-3924196d2ccf42c0ac8458d8f16a7910 | CC BY 4.0 | |
| `palm` (`public/assets/models/palm.glb`) | Sketchfab: "Coconut Palm" by evolveduk, https://sketchfab.com/3d-models/coconut-palm-26e787f2ff2e4c0fb004c3b0210805a3 | CC BY 4.0 | |
| `pines` (`public/assets/models/pines.glb`) | Sketchfab: "Pine trees pack (lowpoly, game ready, LODs)" by lolipop_1707, https://sketchfab.com/3d-models/pine-trees-pack-lowpoly-game-ready-lods-e1e9c07b8e2e445c943fec660beefba2 | CC BY 4.0 | |
| `beach_kit` (`public/assets/models/beach_kit.glb`) | Sketchfab: "Beach kit" by jungle_jim, https://sketchfab.com/3d-models/beach-kit-6e0e5cc33a1542679f8383e9e260eb90 | CC BY 4.0 | |
| `lifeguard` (`public/assets/models/lifeguard.glb`) | Sketchfab: "Lifeguard tower" by Chenchanchong, https://sketchfab.com/3d-models/lifeguard-tower-81c4b045b52045dcae34dfa89d5b1e94 | CC BY 4.0 | |
| `pier` (`public/assets/models/pier.glb`) | Sketchfab: "Simple Wooden Pier or Dock" by jungle_jim, https://sketchfab.com/3d-models/simple-wooden-pier-or-dock-5bf117cb734a46559d10971c3098165c | CC BY 4.0 | |
| `palms`, `palms_lod` (`public/assets/models/palms*.glb`) | Sketchfab: "Realistic Palm Tree 2 Free" by NextSpring, https://sketchfab.com/3d-models/realistic-palm-tree-2-free-d05c8ffb6ec64a7184c4b673e21f7224 | CC BY 4.0 | 7 palms from pack; `_lod` simplified to 30% |
| `palm_tall`, `palm_tall_lod` (`public/assets/models/`) | Sketchfab: "Realistic Palm Tree 4 Free" by NextSpring, https://sketchfab.com/3d-models/realistic-palm-tree-4-free-917c18d6b2d04d33950dea6e20bc074f | CC BY 4.0 | |
| `firs`, `firs_lod`, `firs_far` (`public/assets/models/`) | Sketchfab: "Realistic fir trees pack (LODS, gameready)" by lolipop_1707, https://sketchfab.com/3d-models/realistic-fir-trees-pack-lods-gameready-f58e8b6d733e4b0586e5b7db847b89e7 | CC BY 4.0 | Artist LOD1, LOD2, and LOD3 billboards |
| `spruce`, `spruce_lod` (`public/assets/models/`) | Sketchfab: "Spruce tree" by intice184, https://sketchfab.com/3d-models/spruce-tree-7a5db417827244d98827459bce0cc944 | CC BY 4.0 | |
| `boulders`, `boulders_lod`, `boulders_lo` (`public/assets/models/`) | Sketchfab: "Coniferous Forest Assets Pack" by dariiiii, https://sketchfab.com/3d-models/coniferous-forest-assets-pack-240ce9cf0ad3474f809a59f9446e63cd | CC BY 4.0 | Rocks only; cliff-foot boulders |
| `runabout` (`public/assets/models/runabout.glb`) | Sketchfab: "Riva aquarama lamborghini" by AntonKovalev, https://sketchfab.com/3d-models/riva-aquarama-lamborghini-9d5716a2ab6645b9a1452f1d6b0372ef | CC BY 4.0 | Varnished mahogany runabout |
| `dockhouse` (`public/assets/models/dockhouse.glb`) | Sketchfab: "Dock Pier" by pixol3d, https://sketchfab.com/3d-models/dock-pier-9528bbe1ecb04ea8bae283c773e1fcb5 | CC BY 4.0 | Weathered stilt house with jetty; simplified |
| `fishboat` (`public/assets/models/fishboat.glb`) | Sketchfab: "Fishing Ship game-ready asset" by crazyyuan, https://sketchfab.com/3d-models/fishing-ship-game-ready-asset-f791868a8b5f4996a49a3c8cd99336f6 | CC BY 4.0 | Fishing boat traffic |
| `logcabin` (`public/assets/models/logcabin.glb`) | Sketchfab: "Scandinavian Log Cabin" by rivetech, https://sketchfab.com/3d-models/scandinavian-log-cabin-e89718f746484189902162a91ae0b504 | CC BY 4.0 | Glacier Lake shore cabins |
| `cottage` (`public/assets/models/cottage.glb`) | Sketchfab: "GameReady Cottage FREE" by Gerhald, https://sketchfab.com/3d-models/gameready-cottage-free-9203e8f4b67b4d9e8b32c10b2d5e6a57 | CC BY 4.0 | Sunset cliff-top cottages |
| `wakeboat` (`public/assets/models/wakeboat.glb`) | Sketchfab: "2008 212X Yamaha Wakeboard Boat" by boatusfoundation, https://sketchfab.com/3d-models/2008-212x-yamaha-wakeboard-boat-df598113531f4c74ac48c6e0a530b6c0 | CC BY 4.0 | Simplified wake boat traffic |
| `steamer` (`public/assets/models/steamer.glb`) | Sketchfab: "Paddle Steamer Searadia" by martyn169, https://sketchfab.com/3d-models/paddle-steamer-searadia-52b4108f27cf4b7aa211295b8bdd2189 | CC BY 4.0 | Paddle steamer on Glacier Lake |
| `kayak` (`public/assets/models/kayak.glb`) | Sketchfab: "Kayak with Paddle" by nayangway, https://sketchfab.com/3d-models/kayak-with-paddle-cda3354816af4a0aa1ca5cfee6c5dcd7 | CC BY 4.0 | Code-built paddle |
| `rocklight` (`public/assets/models/rocklight.glb`) | Sketchfab: "Tillamook Rock Lighthouse" by lama99, https://sketchfab.com/3d-models/tillamook-rock-lighthouse-b28848015b134700ac9cfb8b94ee962f | CC BY 4.0 | Sea stack with lighthouse |

## Animations, Fonts, Audio & Voice

| Asset | Source | Licence | Notes |
|---|---|---|---|
| Rider moves (`public/assets/anim/rider_moves.json`): tread water, swim, thrown off, tuck, kneel down/up, get up | Quaternius "Universal Animation Library" and "Universal Animation Library 2" (Standard), https://opengameart.org/content/universal-animation-library , https://opengameart.org/content/universal-animation-library-2 | CC0 | Retargeted onto `rider_a`'s skeleton by `tools/retarget.html` |
| Fonts Barlow and Barlow Condensed (`public/fonts/`) | Google Fonts | SIL OFL 1.1 | woff2, self-hosted |
| Sounds (`public/assets/sfx/`): `wave_01–04`, `lap_loop` | OpenGameArt: jasinski "Beach ocean waves", RandomMind "Sea and river wave sounds" | CC0 | mp3 |
| Sounds (`public/assets/sfx/`): `gull_1–7` | OpenGameArt: "Solo seagull sound effects" | CC0 | mp3 |
| Sounds (`public/assets/sfx/`): `splash_1–7` | OpenGameArt: "6 short water splashes" | CC0 | mp3 |
| `public/assets/music/menu.mp3` | OpenGameArt: "Mysterious Winds" | CC0 1.0 | mp3 |
| `public/assets/music/ride1.mp3` | OpenGameArt: "Plains of Luminescence" by vitalezzz | CC0 1.0 | mp3 loop |
| `public/assets/music/ride2.mp3` | OpenGameArt: "A Chill Fever" (loopable) | CC0 1.0 | mp3 |
| Coach voice (`public/assets/voice/*.mp3`, `lines.json`) | Kokoro-82M (`hexgrad`), ONNX build via `kokoro-onnx` (voice `af_heart`, speed 1.08) | Apache-2.0 / MIT | 24 lines, -16 LUFS mono mp3 |
