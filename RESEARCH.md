# Phone-FPS Asset Research — How the Vibecoders Do It + Free Packs That Actually Work

Researched 2026-11-22. Every pack below was checked on its own page (or the creator's own
listing) for existence, price, format, and license. Where a page didn't state something
(e.g. file size), that is said plainly instead of guessed.

---

## 1. How people do it

The viral "vibecoding a random game" Mario Kart clone is, architecturally, **the same
project we're building**. Post breakdowns of Pat's / WankerClanker's "Day 2 of vibecoding
a random video game" reel (the Mario Kart one) describe: built from scratch with an AI
coding tool, **Three.js** for graphics, and a **phone as controller over Wi-Fi via
Node.js + Socket.IO** feeding the game — then iterated: early prototype with basic
drift/glide physics, then a graphics pass that added a character model and a polished
stadium track, played on a big monitor with the phone held sideways.
Sources: instagram.com/reel/Ddj9-ITOfJ3/ and instagram.com/reel/Df-z9h3MaXN/ (post
summaries). A second documented example ("Turbo Kart GP") was one big prompt to an AI
agent with Three.js, ~5 hours, no hand-written code (omo.space/workflows/opus-5-5-game-turbo-kart-gp-mario-kart-style-racer).

The pattern across all of these, and across Three.js FPS tutorials/repos:

- **Nobody models the good-looking stuff by hand during the jam.** The "wow, it looks
  like the real game" gap is almost entirely **downloaded CC0 asset packs + lighting**,
  not better code. AI writes the game loop; humans (or the AI, prompted) drop in real
  models, real PBR textures, and an HDRI sky.
- **The standard FPS recipe** (official three.js example lineage, e.g. the classic
  `webgl_pointerlock_controls` FPS example, and modern single-file tutorials like
  shanebrumback.com's Tommy Gun FPS): PointerLockControls or a custom yaw/pitch rig,
  WASD velocity movement, a GLB gun parented to the camera, hitscan via
  `raycaster.setFromCamera(new THREE.Vector2(0,0), camera)`, octree/AABB collision,
  and **pooled effects** (muzzle flash, bullet holes, sparks, ejected brass, recoil,
  screen shake) so firing never stutters. The Tommy Gun tutorial is a good reference
  build: one HTML file, ES modules + import map, GLB room + GLB gun, touch controls.
- **Phone-as-controller is a solved, boring pattern** (i.e. good news): phone browser
  page reads `devicemotion`/`deviceorientation`, streams tilt ~60×/sec over a
  **WebSocket** to a small Node server, which relays it to the game page. Examples:
  GyroWheel (github.com/huzefarana/GyroWheel — browser gravity vector → WebSocket →
  virtual gamepad), the Art+Logic HexGL phone-controller write-up (Node + Socket.io,
  game/controller client roles, pairing code), and hackathon projects doing
  Godot ←WebSocket→ Node ←Socket.IO→ phone. Two gotchas they all hit:
  1. **iOS Safari requires a secure context (HTTPS) + a user-gesture permission call**
     (`DeviceOrientationEvent.requestPermission()`) before gyro data flows. On a LAN
     that means a self-signed cert or an HTTPS tunnel — budget 20 minutes for this.
  2. Use fire-and-forget/volatile sends for input; queued stale tilt packets feel like lag.
- **The look comes from a stack of cheap tricks on top of the models:** HDRI
  environment lighting (one Poly Haven sky does 80% of the "realism"), PBR textures
  with normal/roughness maps on floors/walls, ACES tone mapping, shadows from one
  directional light, fog for depth, and post-processing (bloom via UnrealBloomPass is
  the common one). All of those ship as three.js addons — see §3 for the loading catch.

**Bottom line for us:** our architecture already matches the viral setup. What's missing
isn't code, it's assets: one good gun pack, one character pack, PBR ground/wall
textures, and an HDRI sky.

---

## 2. Recommended packs (verified free, license checked)

### Weapons

| Pack | Contains | Format | License | URL |
|---|---|---|---|---|
| **Quaternius — Ultimate Guns Pack** | 40 models: pistols, assault rifles, revolvers, shotguns, bullpup, etc.; animated, textured (verified on the pack page) | FBX, OBJ, Blend | **CC0** (stated on quaternius.com and in multiple project credits files) | https://quaternius.com/packs/ultimategun.html |
| **Quaternius — 50+ LowPoly Guns (itch.io)** | 50+ guns incl. AK47, M4, sniper, shotgun (tags on page) | FBX, OBJ, Blend | **CC0** — page: "Free for everyone to use in any project, even commercially! (CC0)" | https://quaternius.itch.io/50-lowpoly-guns |
| **Quaternius — Low Poly Animated Guns (OpenGameArt)** | 6 animated guns (P90, revolver, pistol, shotgun, sniper…), fire/reload motion on the weapon | FBX, OBJ, Blend (zip: "FPS Pack.zip") | **CC0** (license shown on the OGA page) | https://opengameart.org/content/low-poly-animated-guns |
| **Kenney — Blaster Kit** | 40 files: sci-fi blasters + crates, silencer, throwables, smoke (v2.1 notes on page) | FBX, OBJ, glTF | **CC0** (license shown on the pack page) | https://kenney.nl/assets/blaster-kit |

Caveat on Quaternius: his site distributes via Google Drive links and his packs are
**FBX/OBJ/Blend — no native glTF**. For Three.js that means FBXLoader (same importmap,
works fine) or a 2-minute Blender FBX→GLB conversion. Kenney's Blaster Kit is the only
gun pack here that ships glTF directly, but it's sci-fi styled, not MW-style.

### Characters / soldiers

| Pack | Contains | Format | License | URL |
|---|---|---|---|---|
| **Quaternius — Ultimate Animated Character Pack** | 52 models, animated, textured (verified on pack page) — generic low-poly people, easily the enemy/player bodies | FBX, OBJ, Blend | **CC0** | https://quaternius.com/packs/ultimatedanimatedcharacter.html |
| **Kenney — Animated Characters: Survivors** | 8 animated 3D characters (survivor/zombie set, verified on pack page) | FBX, OBJ, glTF (Kenney 3D packs ship all three) | **CC0** (shown on page) | https://kenney.nl/assets/animated-characters-survivors |
| **Cole the Soldier (itch.io, Grigory Petrov)** | One rigged modern soldier, 5 animations (idle/walk/run/jump/death), 2K PBR textures | FBX, **GLB** | Page says "royalty-free for games" — **not a formal CC license**; fine for a hobby project, re-check the page before anything commercial | https://grigory-petrov.itch.io/soldier-cole |

Honest note: there is **no big-name CC0 "modern soldier squad" pack** equivalent to what
Kenney/Quaternius do for other genres. The realistic options are: Quaternius characters
(stylized), one-off itch.io soldiers like Cole (GLB, informal license), or Poly Pizza
singles (below). A true MW look will come more from textures/lighting than from the
character models at this price point (free).

### Environment / props

| Pack | Contains | Format | License | URL |
|---|---|---|---|---|
| **Kenney — Mini Arena** | Small arena kit with props + character rig (2024, v1.1) — closest thing to a ready-made FPS map shell | FBX, OBJ, glTF | **CC0** (Kenney's standard license, shown across his pack pages) | https://kenney.nl/assets/mini-arena |
| **KayKit — Prototype Bits (itch.io)** | 64+ low-poly props (barriers, crates, ramps, targets-style bits), single gradient atlas texture | OBJ, FBX, glTF | **CC0** — page: "Free for personal and commercial use, no attribution required" | https://kaylousberg.itch.io/prototype-bits |
| **Poly Pizza (site, not a pack)** | 10,700+ individual low-poly models (verified on homepage) — search "barrel", "crate", "barrier", "soldier"; direct **GLB** download, **no login** | GLB, FBX | **Per-model: CC0 or CC-BY 3.0** — the model page states which; CC-BY ones need a credit line | https://poly.pizza |

### Textures & skies (this is where the MW look actually comes from)

| Source | Contains | Format | License | URL |
|---|---|---|---|---|
| **ambientCG** | 2,000+ PBR materials (concrete, asphalt, metal, ground…), 400+ HDRIs, some 3D assets; up to 8K, use 1K–2K for web | JPG/PNG map sets (color/normal/roughness/AO), EXR HDRIs | **CC0 1.0** — site license page: copy/modify/commercial, no permission, credit optional. No account needed | https://ambientcg.com (license: https://docs.ambientcg.com/license/) |
| **Poly Haven** | 850+ PBR textures, 980+ HDRIs, 520+ models | JPG/PNG maps, EXR/HDR, glTF/Blend models | **CC0** — verified on their license page: any purpose incl. commercial, no credit required, redistribution allowed | https://polyhaven.com/license (assets at https://polyhaven.com) |

For Three.js: a Poly Haven HDRI (e.g. an outdoor/industrial sky at 1K–2K) loaded with
RGBELoader and set as `scene.environment` + `scene.background` is the single biggest
visual upgrade available to this project. ambientCG concrete/asphalt sets
(color + normal + roughness) on the ground and barriers do the rest.

### Sound

| Pack | Contains | Format | License | URL |
|---|---|---|---|---|
| **Kenney — Sci-fi Sounds** | ~70 OGG: laser/energy shots, explosions (`explosionCrunch`, `lowFrequency_explosion`), thrusters | OGG | **CC0 1.0** | https://kenney.nl/assets/sci-fi-sounds |
| **Kenney — Impact Sounds** | ~130 OGG: metal/tin impacts (good bullet-hit ticks), footsteps incl. `footstep_concrete_*` | OGG | **CC0 1.0** | https://kenney.nl/assets/impact-sounds |
| **Kenney — RPG Audio** | ~50 OGG: metal clicks/latches (reload foley), swings, hits | OGG | **CC0 1.0** | https://kenney.nl/assets/rpg-audio |
| **Freesound (site)** | 700k+ individual recordings — the place for a *real* rifle shot | WAV/MP3/OGG as uploaded | **Per-sound: CC0, CC-BY (credit required), or CC-BY-NC (no commercial)** — check each sound's page; **free account required to download** | https://freesound.org |

Kenney's audio is stylized (energy weapons, not real gunfire). If we want an actual
rifle crack, Freesound filtered to CC0 is the move — but it's per-sound homework, not a
one-zip fix. File sizes: none of the Kenney/Quaternius pack pages display download
sizes; expect small (low-poly packs are typically a few MB to a few tens of MB), but
that figure is **not verified on-page** for any pack above.

### Sketchfab — flagged, not recommended as a primary source
Tons of realistic FPS models, but: downloads require a free Sketchfab account, every
model carries its own license (many CC-BY, some NC), and quality/format vary wildly.
Fine for one hero asset later; wrong place to build the base kit from.

---

## 3. Loading models in our setup — the GLTFLoader situation

**The problem is real, and it's worse than "r152 has no UMD loader":**

- The old non-module builds are gone entirely. Per the official three.js Migration
  Guide, the `examples/js` directory (the UMD scripts that attached `THREE.GLTFLoader`
  to the global) was **removed in r148** ("Addons like GLTFLoader or OrbitControls are
  now only available as ES6 modules in examples/jsm"), and the UMD core build
  `three.min.js` itself was removed in r161. Our pinned three@0.152.2 therefore has
  **no script-tag GLTFLoader at all** — the cdnjs 0.152.2 `three.min.js` core works,
  but there is no matching UMD loader file to pair with it.
- Since r137, the `examples/jsm` modules import the bare specifier `'three'`, which a
  browser can only resolve via an **import map** (or a bundler).

**The three practical options:**

1. **Import map + ES modules (RECOMMENDED).** Keep no-build-step, change how three is
   loaded: one `<script type="importmap">` pinning `three` and `three/addons/` to a
   CDN (jsdelivr or unpkg), then `<script type="module">` with
   `import * as THREE from 'three'` and
   `import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'`.
   This is the officially documented installation path, it's what every current
   tutorial uses, it unlocks *all* addons at once (GLTFLoader, FBXLoader for the
   Quaternius packs, PointerLockControls, RGBELoader for Poly Haven HDRIs,
   EffectComposer/UnrealBloomPass for post), and Safari on the user's iPhone supports
   import maps (iOS 16.4+). Cost: our existing game code converts from global `THREE`
   script-tag style to module imports — a mechanical change, mostly the top of the file.
   Pin the exact version in both map entries (e.g. three@0.152.2 to stay on our current
   version, or a newer pin if we ever bump).
2. **Downgrade to r128 UMD.** cdnjs three@0.128 + `examples/js/loaders/GLTFLoader.js`
   gives the old `THREE.GLTFLoader` global with plain script tags — zero code changes
   to the loading pattern. But r128 is from 2020: no `outputColorSpace` (old
   encoding API), worse color management, no modern addon fixes, and we'd be building
   new work on a dead branch. Only sensible as a 10-minute stopgap.
3. **Stay procedural / textures-only.** Keep r152 UMD core, skip model loading, and get
   the visual jump from ambientCG/Poly Haven *textures* (TextureLoader is in core —
   works today) + an HDRI… except RGBELoader is also an addon, so the sky would have
   to be a plain equirect JPG/PNG texture (works in core via TextureLoader with
   EquirectangularReflectionMapping — acceptable, slightly worse than true HDR).

**Recommendation:** Option 1, import map with pinned three@0.152.2 from jsdelivr:

```html
<script type="importmap">
{
  "imports": {
    "three": "https://cdn.jsdelivr.net/npm/three@0.152.2/build/three.module.min.js",
    "three/addons/": "https://cdn.jsdelivr.net/npm/three@0.152.2/examples/jsm/"
  }
}
</script>
```

Then GLB/GLTF, FBX, HDRIs, and bloom all become available with no build step and no
server changes (our Node server just keeps serving static files; models load over HTTP
from the same origin, which also satisfies the browser rule that GLB loading fails from
`file://`).

---

## 4. Top 3 downloads for tonight, in order

1. **Quaternius — Ultimate Guns Pack** (https://quaternius.com/packs/ultimategun.html)
   CC0, 40 modern weapons — the MW-style rifle for the viewmodel and bot hands.
   FBX format means we use FBXLoader via the new import map (or Blender-convert the
   one rifle we pick to GLB). This is the single most visible upgrade.
2. **Poly Haven — one outdoor HDRI, 1K or 2K** (https://polyhaven.com/hdris)
   CC0. Load with RGBELoader as `scene.environment`/`scene.background`. Ten minutes of
   work, transforms the lighting of everything already in the scene. Pair it with one
   **ambientCG concrete or asphalt PBR set** (https://ambientcg.com, CC0) for the
   ground/barriers if there's time — together they're the "graphics pass" the viral
   clones do.
3. **Kenney — Blaster Kit** (https://kenney.nl/assets/blaster-kit)
   CC0 and — uniquely here — ships **glTF natively**, so it loads the moment the import
   map lands, no conversion step. Sci-fi styling, but it gives us crates/props and a
   working end-to-end GLB pipeline test tonight; swap in the Quaternius rifle as the
   hero weapon. (Runner-up if we prefer people over props: Quaternius Ultimate
   Animated Character Pack for enemy bodies, FBX, CC0.)

**Before tonight's session:** do the import-map switch first (§3, Option 1) — every
download above depends on it. And keep the iOS gyro HTTPS gotcha in mind for the phone
controller test.
