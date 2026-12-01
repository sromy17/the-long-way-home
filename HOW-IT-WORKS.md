# How phone-fps works

A plain-English tour of the whole system. If you can read this file, you can
start changing the game — that's the point of it.

## The 3 pieces

**1. `server.js` — the middleman.**
A tiny Node server with two jobs: serve the web pages, and relay messages.
It doesn't know anything about the game. It just notices "this connection is
the game, this one is a phone" and forwards phone messages to the game.

**2. `game.html` + `game.js` — the game itself.**
Runs in the browser on the computer, fullscreen on the monitor. This is
where the 3D world, bots, shooting, and HUD live (Three.js does the 3D).

**3. `controller.html` + `controller.js` — the phone page.**
Runs in Safari on the iPhone. It renders a joystick and buttons, reads the
phone's motion sensors, and streams everything to the server.

```
 iPhone                server.js               game page
 joystick ─┐           (relay)                ┌─ movement
 gyro ─────┼─ WebSocket ─► forward ─ WebSocket ─► bots, shooting
 buttons ──┘                                    └─ HUD
```

## How one button press travels

You hold **FIRE** on the phone. Here's the trip it takes:

1. `controller.js` sees the touch and sets `buttons.fire = true` in a small
   JSON packet it rebuilds ~30 times a second:
   `{ type:'input', joy:{x,y}, look:{dyaw,dpitch}, buttons:{fire,jump,reload} }`
2. The packet rides a **WebSocket** — a persistent two-way connection over
   your Wi-Fi — to `server.js`. (A normal web request would be like mailing
   a letter per packet; a WebSocket is an open phone line.)
3. The server forwards the packet, untouched, to the game page's WebSocket.
4. In `game.js`, the `ws.onmessage` handler unpacks it. Button *edges*
   (pressed this packet, not last packet) become one-shot events like
   "start reload"; held buttons like FIRE just stay `true`.
5. The game loop notices `phone.fire` is true and, if enough time passed
   since the last shot, fires the gun.

The whole trip is usually 10–30 ms on home Wi-Fi — fast enough that aiming
feels direct.

**Gyro aim** works the same way, but instead of absolute angles the phone
sends *deltas* — "since my last packet, I turned this much." The game adds
each delta straight onto the camera's yaw/pitch the moment it arrives,
which is why there's no aim lag or drift correction needed. iOS only hands
out motion data after you tap **Enable Gyro Aim** and approve the prompt.

## The game loop

`game.js` ends with `requestAnimationFrame(frame)` — the browser calls
`frame()` ~60 times a second. Each call:

1. Works out `dt` — seconds since the last frame — so movement is smooth
   regardless of frame rate.
2. Reads input (phone joystick *or* WASD), moves the player, resolves
   collisions.
3. Handles jumping/gravity, reload timers, and firing.
4. Updates every bot's little brain (walk to a cover point, strafe, repeat).
5. Updates effects: tracers fade, impact particles fall, shell casings
   tumble, the gun bobs and sways.
6. Points the camera at the player's head and calls `renderer.render()`.

Everything you see is rebuilt from scratch 60 times a second. "Animation"
in games is just "change the numbers a little, redraw, repeat."

## Controls (keyboard + mouse test rig)

| Input | Action |
|---|---|
| WASD | move |
| Mouse | aim (pointer lock) |
| Left click (hold) | shoot — rifle is full-auto; pistol is semi-auto (one shot per click) |
| Right mouse (hold) | ADS — aim down sights (FOV 75 → 42 + scope vignette) |
| **Left Ctrl (hold)** | **crouch** — camera sinks 1.62 → 1.02, speed × 0.55 |
| **Left Ctrl (tap while sprinting)** | **slide** — 0.75 s momentum slide, camera drops fast; hip-fire works mid-slide, ADS doesn't |
| **Left Shift (hold)** | **sprint** — 6.2 m/s forward-ish; gun drops to the sprint carry, but pull the trigger and it rises into a run-and-gun pose: hip-fire works at 2.2× spread (2.8× at tac-sprint). ADS stays blocked, and for 0.25 s after the sprint ends |
| **Left Shift (re-press while sprinting)** | **tac-sprint** — 7.3 m/s burst on the stamina sliver under the health bar |
| **T** | **swap weapon** — rifle ↔ pistol (0.35 s lower/raise) |
| **C** | **melee** — knife strike (see "Melee" below) |
| R | reload |
| Space | jump (also slide-cancels mid-slide) |
| **Esc** | **pause** — freezes the game and opens the pause menu (see "Menu flow") |

The phone controller covers fire / jump / reload / look, plus
**SPRINT** (toggle), **SLIDE** (momentary) and **CROUCH** (toggle)
buttons since Movement v2 — they merge into the same `phone` input
object in `game.js` as the keyboard reads. **Swap and melee still
have no phone buttons** — the actions exist as one-shot edges
(`swapEdge`, `meleeEdge`), so wiring them later is controller-side only.

## Menu flow: HOME → PLAYING ⇄ PAUSED

The game boots to a **HOME** overlay ("THE LONG WAY HOME — Training
Mode") with one big **PLAY** button. Behind it is **not** the
training arena: HOME renders a **dedicated menu scene** — a temple
at dusk built from flat silhouette boxes (wide steps, a columned
platform, a broken flanking pillar) against the same Qwantani
sunset HDRI the game world uses, with low warm fog and ~140
drifting ember particles. The menu camera drifts in a very slow
cinematic pan (±3.2 m lateral slide, gentle height breath), and
**letterbox bars** top and bottom complete the movie feel; the
home overlay itself is translucent so the diorama reads through
it. PLAY switches rendering back to the game scene and hides the
bars. PAUSE keeps the frozen game behind its overlay, as before. That click does two things at
once: it starts the round *and* requests pointer lock, so the gun
follows the mouse from the first frame — no dead first click.
Pressing **Esc** force-releases the pointer lock (a browser rule),
and `game.js` treats losing the lock mid-round as **PAUSED**: the
frame loop renders the frozen scene only (bots, timers and regen all
stop), and a pause overlay offers **RESUME** (re-locks and resumes —
if Chrome's post-Esc cooldown rejects the lock request, the overlay
stays up with a "click again" hint instead of erroring) and **HOME**
(ends the round, back to the home overlay). The round-end screen
also offers HOME next to PLAY AGAIN. Phone-controller sessions skip
the lock entirely: PLAY starts the game regardless, and RESUME
doesn't wait for a lock when a phone is connected.

## Movement v2: sprint, tac-sprint, slide

One speed table, resolved fresh every frame in `frame()` (constants
in the MOVEMENT block at the top of `game.js`): base **4.7**, sprint
**6.2**, tac-sprint **7.3**, ADS walk **2.6**, strafe **3.6**,
backpedal **3.4** m/s. The directional cap blends by input direction
(forward tier ↔ strafe ↔ backpedal), then toward ADS speed by the
ADS blend, then the weapon's `moveMult` (pistol × 1.05) and the
crouch × 0.55. Sprint needs forward-ish input (within ~60° of
facing), ground contact, no crouch, weapon down; crouch input
cancels sprint and vice versa. Ending a sprint (any way except into
a slide) keeps **ADS** locked for 250 ms while the gun comes back
up — the trigger no longer waits (see run-and-gun below).

**Run-and-gun** (Shravan's call after the v2 playtest): hip-fire is
allowed while sprinting and tac-sprinting, rifle and pistol, mouse
or phone. The cost is accuracy, not a locked trigger: hip-fire has
a small base cone (`HIP_SPREAD_RAD`), and an eased multiplier
(`move.spreadMult`) scales it — **2.2×** sprinting, **2.8×**
tac-sprinting — chasing its target at `SPREAD_RECOVER`/s, so when a
sprint ends the spread *eases* back to normal over ~250 ms instead
of snapping. ADS still collapses the cone to zero, and ADS itself
stays blocked mid-sprint and through the 250 ms sprint-out window.
While you fire mid-sprint the viewmodel blends out of the low
carry into a muzzle-forward firing pose (`SPRINT_FIRE_POSE` of the
carry is given back, bob swells a touch) — gun up, legs visibly
still working. The HUD crosshair blooms with the live multiplier
so the cost is readable at a glance.

**Tac-sprint** is a re-press: release Shift and press it again
inside a 280 ms grace window (or just double-tap) while sprinting.
It drains a stamina meter — 3.0 s of tac, draining 1.0/s, regening
0.55/s whenever you're not tac-sprinting; you need ≥ 0.6 s in the
tank to engage it, and an empty tank drops you back to normal
sprint. The thin blue sliver under the health bar is the meter. FOV
kicks +2.5 sprinting, +4 tac-sprinting; the viewmodel drops to a
low-left sprint carry, higher for tac.

**Slide**: tap Ctrl (or the phone SLIDE button) while sprinting with
real speed above 4.9 m/s. The slide captures last frame's actual
velocity as momentum and decays it with friction (2.2/s) for up to
0.75 s; the camera drops to near-crouch height fast. You can
hip-fire mid-slide; ADS is blocked. **Slide-cancel**: jump or
re-press sprint mid-slide and ~80% of the slide's momentum pops into
a momentum vector that rides on top of your input velocity (a
natural slide end keeps only ~35%); that same momentum vector is
what carries sprint speed through a jump (it decays slowly in the
air, fast on the ground). Slide cooldown is 0.2 s. The whoosh is
`AudioSys.slide()` — a sample named `slide` in `assets/audio/` will
override the synth sweep automatically. Still NOT in the kit:
mantle/vault — parked, not part of this pass.

## Shooting: raycasting (hitscan)

There's no simulated bullet. When you fire, `shoot()` asks Three.js:

> "Draw an invisible line from the centre of the camera, straight forward.
> What's the first thing it hits?"

That's a **raycast**. `shootables` is the list of things a bullet can hit:
bot body parts, crates, walls, the ground. If the first hit is a bot part,
`part.userData.bot` says *which* bot, and `part.userData.isHead` decides
whether it's a headshot. Damage, hitmarkers, the kill feed — all just
bookkeeping after that one question.

The tracer line, impact dust, and muzzle flash are pure cosmetics layered
on top of the same answer: the game knows exactly where the bullet "landed"
(the hit point) and which way the surface faces (the hit normal), so it can
burst particles in the right direction.

**Bullet holes (feel pass).** When a player shot hits the *world* (wall,
crate, ground, barrel — anything that isn't a soldier), two things spawn
at the hit point: a **bullet-hole decal** — a small dark radial-gradient
disc (canvas texture), oriented to the face normal, nudged 0.01 along it,
randomly rolled and sized 0.06–0.10 m — and a **dust puff** of particles
biased along the normal. Decals are pooled (120, oldest recycled), live
~20 s and fade out over their last 2 s. Ground hits work too: the normal
points up, so the disc lies flat. Soldier hits keep the old behaviour —
orange sparks, no decal on a body.

## Collision: AABB push-out (+ player verticality)

Every solid prop registers an **AABB** — an axis-aligned bounding box:
`{minX, maxX, minZ, maxZ, base, top}`. The prop builders in `game.js`
register the collider from the *same numbers* they build the mesh from,
so what you see is exactly what you collide with. `base` is where the
solid span starts (0 for ground props, deck height for parapets) and
`top` is the standable surface.

Moving is optimistic: the mover first steps to the new position, then
a resolver checks every box and pushes out along whichever face is
closest. Bots use the flat `resolveCollisions()` — every box blocks,
full stop, so soldiers stay on the ground floor forever.

**The player climbs** (Training Map v1). Two extra rules:
`groundHeightAt(x, z, feetY)` returns the highest collider top that is
no more than `STEP_TOLERANCE` (0.55 m) above the feet — that top *is*
the floor. Stair steps (0.5 m rises) read as floor, crate tops become
floor mid-jump, the platform deck becomes floor from the top step.
While grounded, the eye snaps to floor + eye height (stairs up and
down just work); walking off an edge drops the floor by more than the
tolerance, gravity takes over, and landing checks the same function.
And `resolvePlayerCollisions()` only pushes the player out of boxes
whose solid span actually intersects his body — standable tops are
floor, not walls, and overhead spans (the deck slab, parapets seen
from below) are skipped entirely, so he can walk *under* the platform.
Crouch is untouched by all of this: it just subtracts its drop from
whatever eye height the floor gave, on the ground or on the deck.

## The map: Training Map v1

The old arena was one open field with props sprinkled on it; the
playtest verdict was "too open — I want a closed feel and vantage
points." Map v1 keeps the same 60×60 footprint, sky and ground, but:
two **partition-wall** runs (2.6 m, no roofs) split it into **three
lanes** with staggered gaps, so crossing the map is an S-curve
through cross-passages; a **central platform** (deck at 3 m, solid
core underneath you can shelter behind, stairs on the south *and*
north faces, a 1 m parapet around the top so standing up there still
has crouch cover); and a **corner tower** in the NE (deck at 3.5 m,
its own stair, parapets on three sides). Cover comes in heights on
purpose now: full crates and hescos, 1.1 m concrete barriers and
0.85 m sandbag walls that the new crouch actually hides behind, plus
barrels and tires as clutter. Sightlines still exist — the lanes are
long — but there's always something within a couple of metres to
break line of sight with.

## The graphics: procedural textures + primitives

There are **no image files** in this project. Every texture is painted at
startup by the canvas code at the top of `game.js`:

- **Ground** — a 512×512 canvas: brown-grey base, random speckles, soft
  dark patches, crack polylines, and two faded painted lines, tiled 5×5
  across the arena.
- **Crates** — horizontal planks with wavy grain lines, a darker frame
  border, and nail dots.
- **Concrete, camo, barrels, Hesco mesh, building windows** — same trick:
  noise + a few shapes that sell the material.
- The result becomes a `THREE.CanvasTexture` — a texture that lives in
  memory instead of a file.

Models are the same philosophy: a "soldier" is ~14 boxes, cylinders, and
one half-sphere helmet arranged in a group. The rifle is ~17 parts. Nobody
modelled anything; it's all arithmetic.

The *look* comes mostly from lighting: a warm low sun with soft shadows, a
hemisphere light (blue sky bounce from above, brown ground bounce from
below), distance haze (fog), and **ACES tone mapping** — the same kind of
film colour curve real shooters use, which is why the v2 build looks
"graded" instead of plasticky.

Effects are **pooled**: tracers, particle bursts, and casings are fixed
sets of objects created once and recycled. Firing 30 rounds doesn't create
30 rounds of garbage for the browser to clean up mid-fight.

## How real model packs plug in

Procedural building got us this far, but the free packs in `RESEARCH.md`
(real rifles, soldiers, props) ship as **model files** — and loading those
is what the ES-module switch in `game.html` was for. The import map at the
top of that file points the names `three` and `three/addons/` at the CDN,
which is how `game.js` can `import { GLTFLoader }` — there is no script-tag
version of that loader in modern three.js.

**Where files go:** downloaded `.glb` files live in the **`assets/`**
folder next to `game.js`. The server serves them like everything else, and
the game fetches them over http from the same origin. (This is also why
the game must be opened through the server: GLB loading fails from
`file://`.)

**Loading one is three lines** — there's a ready-made helper in `game.js`,
`loadExternalModel()`:

```js
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
const loader = new GLTFLoader();
loader.load('assets/rifle.glb', (gltf) => scene.add(gltf.scene));
```

`gltf.scene` is just a Three.js group, like the groups our primitive
builders return — position it, scale it, parent it to the camera for a
viewmodel, done. The helper version additionally turns on shadows and
registers the meshes in `shootables`, and quietly does nothing if the
file is missing, so an absent pack can never crash the game. There's a
live example right after the `shootables` list is created in `game.js`:
`assets/test.glb` is the Khronos sample Duck, there purely to prove this
pipeline works.

**One catch:** some packs (the Quaternius guns, notably) ship **FBX
only**, no GLB. Two ways in: convert the one file you want in Blender
(import FBX → export glTF/GLB, two minutes), or skip converting and use
the `FBXLoader` addon the same way — `three/addons/` makes it available
for free now that the import map exists. GLB is the better default: one
file, textures embedded, nothing else to wire up.

## The viewmodel: gun, arms, reload, ADS

The **viewmodel** is everything glued to the camera: the rifle, your
arms, the muzzle flash. It all lives in one group called `gun`, parented
to the camera, so wherever you look, it follows. Every bit of weapon
"feel" is just numbers added to that group's position and rotation each
frame, in layers:

1. **Base pose** — `GUN_POS`, down and to the right like a carried rifle.
2. **Bob + sway** — a gentle bounce while you move, and the gun lagging
   a fraction behind your aim as you turn.
3. **Recoil** — a quick kick per shot that decays back to zero.
4. **ADS pose** — lerped in while you aim (see below).
5. **Reload pose** — keyframed offsets while reloading (see below).

Because the layers just add up, they never fight each other: you can
reload while aiming and both poses show at once.

**The rifle itself** is the downloaded Quaternius model (OBJ file — see
the packs section above). A raw model file arrives in arbitrary units,
in an arbitrary spot, facing an arbitrary way, so on load the game
*normalizes* it: measure it with a `Box3`, scale it so its longest side
is `RIFLE_LEN` (1.15 units, about the size of the old box gun), and
recenter it on the gun group's origin. Its materials are also swapped
for `MeshStandardMaterial`s that keep the original colours — the
file's own materials rendered almost black under this scene's light.
If the model ever points the wrong way, `RIFLE_ROT_Y` at the top of
that block is the knob: it's a rotation, in radians, applied to the
model and nothing else. If the file fails to load, the old box-built
rifle simply stays — the real one only replaces it on success.

**The arms** are built the same way as everything else here: cylinders
stretched between two points for the sleeves (using the same camo
canvas texture as the crates), boxes for the glove hands. One hand
grips the pistol grip, the other cups the handguard. They're children
of `gun`, so they inherit every layer above for free.

**The reload is posed in code** — there are no animation files.
`reloadPose(t)` takes `t` from 0 to 1 across the 1.1-second reload and
returns offsets: the gun dips and rolls, a loose magazine prop drops
out of the mag well and fades, a fresh one rises in, then a quick
"charge" jerk settles it. Each phase is just a slice of `t` with an
easing curve (smoothstep — slow at both ends, fast in the middle) so
the motion doesn't look robotic.

**ADS (aim down sights)** is one number: `adsBlend`, eased toward 1
while you hold right mouse and back to 0 when you let go. Everything
aiming-related reads that one number — the gun slides toward the
centre of the screen, the camera's field of view zooms 75 → 42
(deepened in the feel pass; it was 55), mouse sensitivity drops to
55%, the bob halves, and a **scope vignette** (a fullscreen
radial-gradient overlay div in `game.html`) fades in with the square
of the blend, so the edges only really close in once you're fully
scoped. One knob, six effects, and because it's a blend instead of a
switch, letting go mid-transition just reverses smoothly. Two things
now **cancel ADS**: starting a reload, and swapping weapons — the
blend is forced to 0 for both. The pistol aims with the same system
but its own knobs (`PISTOL_ADS_GUN_Y`, `PISTOL_ADS_DZ`) and a faster
blend rate.

**The rifle's scope picture (fix pass).** The rifle carries a real
telescopic scope model on its top rail — matte tube, two ring mounts,
a wider objective bell, glass at both ends — built as its own group
*after* the rifle loader, so it sits on the box gun and the real
Quaternius rifle alike (`SCOPE_AXIS_Y` is its height knob). Its ADS
is a different sight picture from the pistol's: the rifle settles
**low and slightly right** (`ADS_GUN_Y` −0.178, `ADS_GX` 0.035) so the
receiver drops *below* the view, the scope tube rides to the centre —
and a **scope-lens overlay** (`#scope-lens` in `game.html`, rifle
only) takes over: the screen goes near-black outside a circular lens,
inside it there's a faint glass tint, a sheen, thin crosshair lines
and a centre dot. The HUD crosshair fades out as the lens fades in so
the two never double up, and the scope *model* fades out over the
last stretch of the blend — at full ADS you're looking *through* the
optic, not at the back of it. The pistol's ADS is unchanged: plain
move-in, no lens, no fade.

**Crouch (feel pass).** Hold **Left Ctrl**. One eased number again —
`crouchBlend` — drives everything: the camera sinks from the standing
eye height 1.62 to 1.02 (`CROUCH_DROP`), movement speed multiplies by
0.55 (`CROUCH_SPEED_MULT`), and the viewmodel drops a touch
(`CROUCH_GUN_DROP`). It's a camera-space crouch (the player's collision
is XZ-only), so there's no floor clipping and jumping still works.
Sprint doesn't exist yet — Left Shift is deliberately unbound, reserved
for Movement v2 — and when sprint lands it will be disabled while
crouched. The phone controller gets a crouch button later.

**Two weapons (feel pass).** **T** swaps rifle ↔ pistol. Each weapon is
a def in `WEAPON_DEFS` (group, pose knobs, mag size, fire interval,
damage, move-speed multiplier, reload pitch…) and keeps **its own
magazine** in `weaponAmmo` — swap away and back and your half-empty
mag is still half-empty. The swap takes 0.35 s: the carried weapon
drops and tilts away, visibility flips at the midpoint, the new one
rises. Firing is locked mid-swap, and swapping cancels ADS and any
reload in progress. The **pistol**: semi-auto (one shot per fresh
click, ~380 RPM cap), 12-round mag, 50 body damage (the rifle does
100) with headshots always lethal for both weapons, a shorter 900 ms reload with a
higher-pitched version of the reload sound, faster ADS, and you move
×1.05 while it's out. Its viewmodel is a second camera group built
like the rifle's: a procedural pistol by default, replaced by the
Quaternius `Pistol_1` model (same pack as the rifle) if that file
loads — one hand on the grip is all it gets.

**Gun audio: samples first, synth as the safety net (fix pass).**
`AudioSys` now prefers **recorded CC0 samples** from `assets/audio/`:
at startup it fetches and decodes `rifle-shot`, `pistol-shot`,
`rifle-reload`, `pistol-reload`, `dry-fire` and `knife-whoosh`
(mp3 first, then wav). A recorded reload is one full take, so it's
played back stretched/compressed (`playbackRate`) to match the
weapon's reload duration exactly. Any file that's missing or fails
to decode quietly falls back to the synthesized version — the
sequenced reload (mag-out clack ~15%, mag-in thock ~55%,
charging-handle rack ~85%, in `AudioSys.reload(pitch, durMs, kind)`),
the noise-burst gunshot, the bandpass whoosh, the dry-fire blips —
so the game is never silent. Pulling the trigger on an empty mag
plays the dry-fire click *and* starts the reload automatically.

**Melee (feel pass; knife rebuilt in the fix pass).** **C** swings a
knife: its own camera group, pivoting at the wrist, carving a ~0.32 s
arc across the lower-right of the screen while your gun ducks
down-left out of the way. The first knife read as a bare stick, so it
was rebuilt properly: the blade is an extruded clip-point *profile*
(wide at the base, swept tip) with a lighter sharpened-edge strip
that catches the light, a brass crossguard and pommel, and — the
important part — a **gloved fist actually gripping the handle**
(palm, curled fingers, thumb, camo forearm running off-screen), so
it enters the swing already in hand. Whoosh is a recorded sample if
present, else the synthesized bandpass sweep. Mid-swing, every
living soldier within 1.9 m and a ~60° frontal cone takes 100 damage
— lethal on a standard bot, a nasty wound on a 250 hp Vanguard.
0.65 s cooldown; it works with either weapon out, and a whiff still
plays the full swing. All the numbers are `MELEE_*` constants at the
top.

## Soldiers (the box bots are gone)

Enemies used to be soldiers stacked out of boxes. They were deleted —
enemies are now real animated people from Mixamo (Adobe's free motion-
capture library). Here's how that works:

**One skeleton, every character.** All Mixamo characters share the same
bone names, so an animation downloaded once works on every character.
The character file (FBX, *With Skin*) is the body; each animation file
(FBX, *Without Skin*) holds a single clip. In code, `SkeletonUtils.clone`
copies the body per soldier (skeleton included), and each soldier gets
its own `AnimationMixer` — the thing that plays and crossfades clips.
Mixamo files are in centimetres, so models are scaled by 0.01.

**File discovery.** The loader can't list a folder, so it *tries*
candidate filenames in `assets/packs/mixamo/` and logs every hit and
miss to the console as `[soldiers] ...`. Whatever loads gets mapped to
roles — the classic set (idle, walk, run, fire, reload, hit, death,
strafeL, strafeR) plus, since the feel pass, a **directional set**:
walk/run in all 8 directions (`walkF`, `runFL`, …), `sprintF`, crouch
roles (`crouchIdle`, `crouchAim`, `crouchWalkF`…) and turn-in-place
(`turnL`, `turnR`) — and the final role map is printed too. Missing
roles degrade politely through fallback *chains* (`resolveRole`):
directional → generic → idle, so no strafe clip → walk sideways; no
reload clip → idle while reloading; no character at all → no enemies
spawn (the boxes do **not** come back).
Bodies and clips both come in multiples now: every troop character that
loads (`soldier-a.fbx`, `soldier-b.fbx`, `Swat.fbx`) becomes a template,
and each spawned soldier randomly wears one, so a squad can mix skins.
Clips are collected into a *pool* per role (`Rifle Idle.fbx`,
`Rifle Idle (1).fbx`, …), each soldier picks its own clip from each pool,
and it re-rolls its idle pick after firing or reloading — so no two
troops move in sync.

**Animation packs.** A Mixamo *pack* download (like the Pro Rifle Pack)
is a single FBX holding dozens of clips at once instead of one clip per
file. The loader opens every clip inside a pack and sorts each into a
role pool by keywords in its name — "dying" → death, "reload" → reload,
"strafe" + "left" → strafeL, crouch idles → idle, crouch walks → walk,
and so on, with the specific words checked before the generic ones.
Pack clips and loose-file clips land in the same pools, so a pack is
just a very efficient way to make every pool deeper; anything whose
name matches no rule is skipped and counted in the console log. The
classifier reads direction words too ("run forward left" → `runFL`,
"walk crouching backward" → `crouchWalkB`); jump clips are the one
family deliberately left unused — bots never jump.

**Direction-matched animation (feel pass).** The state machine used to
pick clips by *state* (advancing = run, strafing = strafe clip). Now
`updateLocomotion()` picks by **measured motion**: every frame,
`moveBot()` records the bot's actual velocity, the locomotion brain
expresses it in the bot's own frame (forward + lateral components),
and plays the clip whose direction (8-way, 22.5° sectors) and speed
tier match — distant bots sprint straight in (`sprintF`), closers run
the diagonals when their path has both components (`runFL`/`runBR`),
in-range repositioning walks/strafes sideways, retreats use the
backward clips. Clip playback rate scales toward the bot's real speed
so feet don't skate. Facing is no longer snapped either: bots rotate
toward their target at a finite rate, and a bot that must swing more
than ~75° while nearly stationary plays the matching **turn-in-place
clip** while it rotates. Two state overrides remain: FIRE poses aimed
(`aimIdle`), RELOAD reloads — and about a third of bots have a
**crouch profile**: at range they fight low (`crouchAim`,
`crouchWalk*`) for tactical variety.

**The brain (a state machine).** Each soldier is always in one state:
- **ADVANCE** — run at you until it reaches its own combat range (10–16 m)
- **STRAFE** — drift sideways around you, flipping direction every 1.5–3 s
- **FIRE** — bursts of 3–5 shots; each bullet rolls a hit chance that
  shrinks with distance, and hits call `damagePlayer()` (yes, the
  health bar is real now — at 0 the round ends)
- **RELOAD** — after 10 shots, a 1.8 s pause. That's your window.
- **HIT** — a non-lethal hit freezes it in the flinch clip for a beat
- **DEATH** — the death clip plays once, the body stays ~2 s, then sinks
  and fades, respawning 3 s after the kill (the old bots' timing)

**Getting shot.** Raycasts hit the skinned mesh itself. There's no
separate "head part" anymore, so a headshot is *measured*: a hit in the
top ~14% of the model's height. Damage (Shravan's numbers, Nov 22):
rifle 100 body, pistol 50 body, and **a headshot is always lethal
with either weapon — Vanguard included**. Troopers are 100 HP,
except the black-masked variant at 150 HP (per-template, currently
mapped to `soldier-b.fbx`), and ~1 in 4 soldiers is a **Vanguard**
elite if that file is present: 250 HP, worth more points.

**Adding a character:** download it from Mixamo (With Skin), drop the
FBX in `assets/packs/mixamo/`, and add its filename to
`TROOP_CANDIDATES` in `game.js`. It works with every clip already
there. New animation = same idea via `ANIM_CANDIDATES`.

**Root motion, handled with care (fix pass).** Mixamo clips carry
their travel in the hips position track; the state machine moves the
body itself, so at load every clip's hips track is *rewritten*, not
deleted: X/Z frozen at the first keyframe (travel dies, no more
rubber-banding), **Y preserved as authored**. The Y matters — a
crouch clip's lowered hip height lives in it, and the first version
of this fix deleted the whole track, which left crouching soldiers
floating at standing height. If a future clip family stores crouch
height somewhere else, that's the first place to look.

## Survival: regen, attack tokens, accuracy ramp, spawns

Built after the Nov 22 playtest verdict "loves it, dies too fast".
All constants sit in the Survival block in `game.js`:

- **Health regen** — take no damage for **4.5 s** and health regens
  at **22 HP/s** back to 100 (`REGEN_DELAY_S` / `REGEN_RATE`). Below
  **35 HP** (`LOW_HP`) a red vignette pulses at the screen edges; it
  clears by itself as regen lifts you past the threshold. There are
  no medkits — regen is the only healing, by design.
- **Attack tokens** — at most **3 bots** (`ATTACK_TOKENS`) may be in
  the FIRE state at once. The token is implicit: the strafe→fire
  transition counts bots currently firing, and a bot that can't get
  a token keeps strafing into position and re-checks every
  ~0.3–0.6 s. This is the single biggest survivability lever.
- **Accuracy ramp** — a bot's hit chance starts at **25%** of normal
  (`ACC_RAMP_FLOOR`) when it first engages and ramps to full over
  **1.2 s** (`ACC_RAMP_S`) of continuous combat (strafe/fire states).
  Disengage for more than **2 s** (`ACC_LOSE_S`) and its ramp resets
  — re-peeking is safe again. Peeking is no longer instantly punished.
- **Dispersed, staggered spawns** — bots spawn from `SPAWN_POINTS`
  (8 spots: lanes, corners, map edges), never the same point twice
  back-to-back, always ≥ 12 m from the player, validated against
  colliders with the old random scatter as fallback. At round start
  bots enter in **waves of 2, ~1.5 s apart** (`SPAWN_WAVE_SIZE` /
  `SPAWN_WAVE_GAP_MS`) instead of all 6 at once; respawns after a
  kill keep the existing 3 s flow but use the same spawn points.
- **Damage falloff** — bot bullets do full damage inside **25 m**,
  tapering to **45%** at **45 m** (`DMG_FALLOFF_*`). Sniping back at
  range is survivable now; point-blank is not.
- **Damage feedback** — the damage flash now eases out (CSS
  transition) instead of snapping off, and every hit lights a red
  **arc on the HUD ring** pointing toward the shooter (bearing
  relative to your camera, ~0.6 s fade) so you know which way to turn.
- **Line of sight (playtest-fix pass)** — cover actually blocks bot
  fire now. Before a bot's shot can roll damage, `botShoot()` tests
  two segments — muzzle → your **torso** and muzzle → your **head**
  (the head point is your live camera height, so crouching behind a
  parapet genuinely ducks you) — against every collider's 3D AABB
  (`segAABB`, slab method; deck slabs and parapets count at their
  real heights). If **both** segments hit cover, no damage roll
  happens: the tracer dies in the wall with a dust puff so you can
  see the cover working, and the bot consumes **no** burst or ammo.
  After **4** straight blocked checks (`LOS_BLOCKED_MAX`) the bot
  gives up the angle and strafes off to find a new one.
- **Shields (playtest-fix pass)** — a second pool that absorbs
  damage **before** health, 100% until depleted. No regen: the
  only refill is **4 shield pads** (west lane, centre lane, east
  lane, one beside the platform) — walk over one for **+25**
  (`SHIELD_PER_PICKUP`), cap **100** (`SHIELD_MAX`), and the pad
  comes back **20 s** later (`SHIELD_PAD_RESPAWN_S`). A steel-blue
  bar sits above the health bar whenever shield > 0. Shield hits
  still flash the screen and light the directional arc, but they do
  **not** reset the health-regen clock — only health damage does.
- **Blood screen (playtest-fix pass)** — the low-health vignette is
  now a layered, uneven blood-red gradient (pooling at the corners
  and bottom edge) whose opacity rides a severity curve: faint at
  35 HP, heavy and closing in below ~15 HP, clearing as regen lifts
  you back over the threshold.
- **Round-end reasons (playtest-fix pass)** — `endGame(reason)`:
  dying shows **YOU DIED**, the clock running out shows **TIME UP**,
  both over the same score/kills/shots stats. (Before this, the
  headline was hardcoded "TIME UP" in the HTML, so a death with
  4:45 left on the clock still read as a timeout — the 5:00 timer
  itself was never wrong.)
- **Scope reticle** — inside the rifle's scope lens: a small glowing
  **red centre dot**, mil-hash ticks along both crosshair lines, and
  **10 / 20 / 30** numerals beside the horizontal ticks, all thin and
  dark like a real riflescope (pure CSS in `game.html`).

## Where to tweak things

All in `game.js` unless noted:

| Want to change | Where |
|---|---|
| Gyro aim speed | "Aim speed" slider on the phone page |
| Gyro pitch feels inverted | flip the sign of `pitchDelta` in `controller.js` |
| Bot count | `BOT_COUNT` at the top of `game.js` |
| Round length | `ROUND_SECONDS` |
| Rifle body damage | `BODY_DAMAGE` (100 = 1 shot on a normal trooper, 2 on the masked variant) |
| Headshot damage (either weapon) | `RIFLE_HEADSHOT_DAMAGE` / `PISTOL_HEADSHOT_DAMAGE` — 9999: a headshot is always lethal, Vanguard included |
| Pistol body damage | `PISTOL_DAMAGE` (50 = 2 shots on a normal, 3 on the masked variant) |
| Shield pool / pickup / pad respawn | `SHIELD_MAX` / `SHIELD_PER_PICKUP` / `SHIELD_PAD_RESPAWN_S` in the Survival block |
| Bot blocked-shot patience before repositioning | `LOS_BLOCKED_MAX` in the Survival block |
| Crate health | `CRATE_HP` in the Survival block |
| Magazine size / fire rate | `MAG_SIZE` / `FIRE_INTERVAL` |
| Rifle size / facing / position | `RIFLE_LEN` / `RIFLE_ROT_Y` / `RIFLE_POS` in the rifle loader block |
| Reload length | `RELOAD_MS` (the pose phases scale with it) |
| ADS zoom / aim speed | `ADS_FOV` / `ADS_SENS` in the mouse-input section |
| Rifle ADS settle (how low / how far right under the lens) | `ADS_GUN_Y` / `ADS_GX` / `ADS_DZ` in the mouse-input section |
| Rifle scope height on the rail / fore-aft spot | `SCOPE_AXIS_Y` / `SCOPE_Z` in the scope block |
| Stair steepness / step-up feel | `STEP_TOLERANCE` at the top (stair rise is 0.5; tolerance must stay above it) |
| Crouch depth / speed | `CROUCH_EYE` / `CROUCH_SPEED_MULT` / `CROUCH_GUN_DROP` at the top of `game.js` |
| Pistol stats / pose | `PISTOL_MAG` / `PISTOL_DAMAGE` / `PISTOL_RELOAD_MS` at the top; `PISTOL_POS` / `PISTOL_ADS_GUN_Y` / `PISTOL_ROT_Y` in the pistol block |
| Weapon swap time | `SWAP_MS` at the top of `game.js` |
| Melee damage / range / cone / cooldown | `MELEE_DAMAGE` / `MELEE_RANGE` / `MELEE_CONE_COS` / `MELEE_COOLDOWN_MS` at the top |
| Bullet-hole count / lifetime | `DECAL_MAX` / `DECAL_LIFE_MS` in the FX section |
| Bot turn-in-place trigger | `TURN_MIN` / `TURN_MS` above `updateBot()` |
| Bot locomotion speed tiers | `LOCO_RUN_TIER` / `LOCO_SPRINT_TIER` / `LOCO_NOMINAL` above `updateLocomotion()` |
| Player run speed | `speed` inside `frame()` (5.2) |
| Sprint / tac / slide speeds + stamina | the MOVEMENT block at the top of `game.js` (`MOVE_*`, `TAC_*`, `SLIDE_*`) |
| Sprint-fire spread cost / base hip spread | `SPRINT_SPREAD_MULT` / `TAC_SPREAD_MULT` / `HIP_SPREAD_RAD` in the MOVEMENT block (`SPREAD_RECOVER` = how fast it eases back) |
| Regen delay / rate / low-HP threshold | `REGEN_DELAY_S` / `REGEN_RATE` / `LOW_HP` in the Survival block |
| How many bots may shoot at once | `ATTACK_TOKENS` in the Survival block |
| Bot accuracy ramp (grace window) | `ACC_RAMP_S` / `ACC_RAMP_FLOOR` / `ACC_LOSE_S` in the Survival block |
| Bot spawn spread / wave pacing | `SPAWN_POINTS` / `SPAWN_WAVE_SIZE` / `SPAWN_WAVE_GAP_MS` in the Survival block |
| Bot damage falloff range | `DMG_FALLOFF_START` / `DMG_FALLOFF_END` / `DMG_FALLOFF_MIN` in the Survival block |
| Soldier advance speed | `speed` in `makeSoldier()` |
| Soldier health / masked-variant / elite health | `BOT_HP` (100) / `MASKED_HP` (150, per-template via `TROOP_HP` — currently on `soldier-b.fbx`) / `ELITE_HP` (250) in the soldiers section |
| How hard soldiers hit you | `BOT_SHOT_DAMAGE` (and the hit-chance curve in `botShoot()`) |
| Add/move a prop | the layout calls under "Training Map v1" — use `crate()`, `sandbagWall()`, `concreteBarrier()`, `hesco()`, `barrelCluster()`, `tireStack()`, `partitionWall()`, `staircase()`, `parapet()`; the collider registers itself |
| Sun angle / time of day | `sun.position` and `sun.color` in the scene section |
| Fog distance | `scene.fog` near/far values |
| Score per kill | `scoreValue` per soldier in `makeSoldier()` (100, elite 150; +50 headshot) |

## Destructibles (playtest-fix pass)

- **Glass panes** — 7 framed panes: 2 set into the platform core's
  south face, 2 into the NE tower (south + west faces), and 3
  free-standing in the lanes. A **player** bullet shatters one in a
  single hit — pane gone, a triple burst of pale-blue shard
  particles, and the `glass` sound (sample if present, synth shard
  cluster otherwise). Bot bullets never break glass (their fire is
  dice-based, not raycast). Panes never blocked movement or sight
  (no collider), and broken glass stays broken until round restart.
- **Breakable crates** — every crate built by `crate()` (the 1.2 m
  and 2.4 m cover crates, wood and camo) has **50 HP**
  (`CRATE_HP`). Past half health its tint darkens (damage stage);
  at zero it breaks: mesh removed, **collider removed too** — so
  the cover genuinely disappears for movement, player collision
  *and* bot line-of-sight, which all read the same collider list.
  Debris burst + the `crate` thud. With the current weapon numbers
  (rifle 100 / pistol 50 body) a crate goes in one hit from either
  gun; the HP is there for future tuning. Respawn on round restart
  only.
- **Still indestructible** in this pass: barrels, tires, hescos,
  sandbags, barriers, walls — parked as future work.

## Known v1 limits

- Soldiers shoot back now (see "Soldiers" above), and their fire is
  gated by line-of-sight (see "Survival" above) — but they still
  don't *choose* cover; a blocked bot just repositions after a few
  wasted checks.
- Soldiers never leave the ground floor: the platform deck and the
  corner tower are player-only high ground (they can't path up the
  stairs). Shooting down at them is safe; they will still shoot up
  at you — but only with a clear line of sight, so the deck edge,
  the parapets and the tower walls are real protection now.
- No mantle or vaulting. Movement v2 (sprint / tac-sprint / slide +
  slide-cancel) is in; climbing over obstacles is a separate system
  and stays parked until a map actually needs it.
- The phone controller has sprint / slide / crouch buttons (Movement
  v2) but no swap / melee buttons yet — those two stay keyboard-only
  until the controller UI catches up.
- Soldier hit-chance is a dice roll, not a real aim simulation — no
  leading, no spread cone, no suppression.

## Nov 22 late — PLAY-button bug + countdown
- ROOT CAUSE of "PLAY stays on the home screen": `const CRATE_HP` was declared in the playtest-fix constants block (~line 1926) but `crate()` reads it during the top-level map build (~line 839) — a temporal-dead-zone ReferenceError killed the whole module at init: home overlay (static HTML) showed, PLAY had no listener. Fixed by moving CRATE_HP to the top constants. Lesson: this class of bug is invisible to syntax checks — the game now gets a headless smoke test (load page, click PLAY, assert overlay hides + timer ticks) before a zip ships.
- COUNTDOWN: PLAY (and PLAY AGAIN) now run a 3-2-1 countdown (COUNTDOWN_MS 2400): world renders from the player's eyes, mouse-look live, sim frozen; then the round goes live and the spawn waves start. Esc during countdown pauses (resume skips the rest of the count).
