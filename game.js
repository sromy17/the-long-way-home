// phone-fps — game logic (Three.js ES module, loaded via the import map
// in game.html — still no build step, but the page must be served over
// http by server.js; module scripts do not run from file://).
// Input comes from the phone controller over WebSocket, with a
// keyboard + mouse (pointer lock) fallback for testing without a phone.
//
// VISUAL UPGRADE NOTES (v2):
// - All textures are PROCEDURAL: painted at runtime on <canvas> elements and
//   handed to Three.js as CanvasTextures. No image files are downloaded.
// - Props (crates, barriers, sandbags) and the rifle are built from
//   Three.js primitives — boxes, cylinders, spheres — arranged in groups.
//   Enemy soldiers are real animated Mixamo models (see the soldiers
//   section below); the old primitive box bots were removed for good.
// - Lighting is a warm late-afternoon sun + hemisphere sky light, with
//   ACES tone mapping so colours grade like a modern shooter instead of
//   looking like flat plastic.

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RGBELoader } from 'three/addons/loaders/RGBELoader.js';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { MTLLoader } from 'three/addons/loaders/MTLLoader.js';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';

/* ============================== config ============================== */
const ARENA = 60;               // arena is ARENA x ARENA metres, centred on 0
const EYE = 1.62;                // standing eye height (crouch drops it to CROUCH_EYE)
const PLAYER_RADIUS = 0.45;
const STEP_TOLERANCE = 0.55;   // tallest ledge the player steps onto without jumping (stair rise is 0.5)
const PLAYER_HEIGHT = 1.7;     // body span for overhead collision checks (walking under the platform deck)
const MAG_SIZE = 30;
const ROUND_SECONDS = 5 * 60;
/* ---- Target Practice (mode 1, Nov 29): bullseye targets on the
   Training lanes instead of bots. Ring scoring by radial distance
   from the disc centre; a hit tips the target over and it stands
   back up after TARGET_RESPAWN_MS. Movers slide side-to-side. ---- */
const TARGET_RESPAWN_MS = 1400;  // down-time before a hit target resets
const TARGET_BULL_R = 0.18;      // metres from centre = bullseye (100)
const TARGET_MID_R = 0.38;       // metres from centre = inner ring (50); else 25
const BODY_DAMAGE = 100;         // rifle body damage (Shravan's final numbers, Nov 22): one-shot on a 100 HP trooper
const RIFLE_HEADSHOT_DAMAGE = 9999;  // "a headshot is a headshot: 1 tap either way" — always lethal, even the 250 HP Vanguard
const BOT_COUNT = 6;
const CRATE_HP = 50;             // destructible crate health — MUST live up top: the map build (crate()) runs at module init, long before the playtest-fix block below (TDZ bug, Nov 22: PLAY died on the home screen because this was declared at line ~1926)

/* --- feel pass (Nov 22): crouch / pistol / melee / swap knobs --- */
const CROUCH_EYE = 1.02;         // crouched camera height (hold Left Ctrl)
const CROUCH_DROP = EYE - CROUCH_EYE;   // 0.60 — how far the camera lerps down
const CROUCH_SPEED_MULT = 0.55;  // move-speed multiplier while crouched
const CROUCH_LERP = 10;          // crouch blend chase rate (per second)
const CROUCH_GUN_DROP = 0.05;    // viewmodel lowers this much at full crouch
/* --- Movement v2 (Nov 22): sprint / tac-sprint / slide ---
   Speed table from RESEARCH-MOVEMENT-LEVELS.md §1.5 (MW4-era M4).
   The frame loop turns these into ONE directional cap per frame:
   forward tier (base/sprint/tac) blended toward strafe/backpedal by
   input direction, then toward ADS speed by adsBlend, then weapon
   and crouch multipliers on top. Momentum (slide, slide-cancel,
   sprint jumps) rides as a separate decaying vector. */
const MOVE_BASE = 4.7;           // base move speed, m/s
const MOVE_SPRINT = 6.2;         // sprint (Shift hold, forward-ish)
const MOVE_TAC = 7.3;            // tactical sprint (Shift re-press)
const MOVE_ADS = 2.6;            // move speed at full ADS
const MOVE_STRAFE = 3.6;         // pure-strafe cap
const MOVE_BACK = 3.4;           // backpedal cap
const SPRINT_FWD_DOT = 0.5;      // sprint needs input within ~60° of facing (cos 60°)
const SPRINT_REPRESS_GRACE = 280; // ms after releasing Shift where a re-press still counts (→ tac)
const SPRINT_OUT_MS = 250;       // after a sprint ends, ADS stays locked this long (firing no longer waits)
const SPRINT_FOV_KICK = 2.5;     // +FOV while sprinting (hip FOV is 75, not CoD's 80)
const TAC_FOV_KICK = 4;          // +FOV while tac-sprinting
const TAC_STAMINA_MAX = 3.0;     // seconds of tac-sprint in the tank
const TAC_DRAIN = 1.0;           // stamina seconds burned per second of tac
const TAC_REGEN = 0.55;          // stamina seconds regained per second NOT tac-sprinting
const TAC_MIN_START = 0.6;       // stamina needed to engage tac at all
const SLIDE_MS = 750;            // slide duration
const SLIDE_COOLDOWN_MS = 200;   // between slides
const SLIDE_MIN_SPEED = 4.9;     // entry speed must beat walk (sprint/tac only, in practice)
const SLIDE_FRICTION = 2.2;      // slide velocity decay (exp, per second)
const SLIDE_END_SPEED = 1.0;     // slide dies early below this speed
const SLIDE_CANCEL_KEEP = 0.8;   // momentum kept when slide-CANCELLING (jump / sprint re-press)
const SLIDE_END_KEEP = 0.35;     // momentum kept when a slide ends naturally
const SLIDE_EYE = 1.0;           // camera height mid-slide (near crouch's 1.02)
const SLIDE_LERP = 16;           // slide camera-drop chase rate (fast — slides snap low)
const SPRINT_POSE_DROP = 0.10;   // viewmodel lowers while sprinting
const SPRINT_POSE_LEFT = 0.07;   // viewmodel shifts left while sprinting
const SPRINT_POSE_ROLL = 0.45;   // viewmodel roll (rad) — the classic sprint carry tilt
const SPRINT_POSE_PITCH = 0.18;  // viewmodel muzzle dip while sprinting
const TAC_POSE_RAISE = 0.05;     // tac-sprint carries the gun a touch higher than sprint
const TAC_POSE_ROLL = 0.12;      // extra roll at tac-sprint
const SPRINT_SPREAD_MULT = 2.2;  // hip-fire spread × while sprinting — run-and-gun costs accuracy, not the trigger
const TAC_SPREAD_MULT = 2.8;     // hip-fire spread × while tac-sprinting
const HIP_SPREAD_RAD = 0.011;    // base hip-fire cone half-angle (rad) the multipliers scale; ADS collapses it to 0
const SPREAD_RECOVER = 10;       // spread-mult chase rate (/s) — eases back to normal ~250 ms after a sprint ends
const SPRINT_FIRE_POSE = 0.8;    // fraction of the sprint carry the run-and-gun pose gives back while firing
/* --- Mantle / vault (Movement, Nov 29): the one Movement v2 item
   left out of that pass. Press JUMP (Space / phone JUMP) while
   pushing INTO a ledge whose top is above step-up height
   (STEP_TOLERANCE) but no higher than MANTLE_MAX_HEIGHT and the
   player climbs it: a short eased lift+forward arc onto the top,
   instead of a plain jump that bonks the face. Lower ledges still
   step up automatically; higher walls still block. During the
   climb, movement input and gravity are held (it's ~0.4 s) and
   the player lands grounded on the top. Firing stays live —
   run-and-gun is allowed in every movement state (his call).
   Fail-soft: no climbable top in the
   probe = the normal jump happens, byte-for-byte as before. --- */
const MANTLE_MIN_HEIGHT = 0.56;  // ledge top must be at least this far above the feet (just over STEP_TOLERANCE)
const MANTLE_MAX_HEIGHT = 1.35;  // tallest ledge the player can climb (chest height)
const MANTLE_MS = 380;           // climb duration
const MANTLE_PROBE = 0.30;       // probe point reaches this far past the player's radius, into the ledge face
const MANTLE_INSET = 0.35;       // landing centre sits this far past the probe point, on top of the ledge
const MANTLE_ARC = 0.07;         // small upward arc (m) added mid-climb so it reads as a lift, not a slide
/* --- Landing dip (game feel, Nov 29): falls used to end with a hard
   eye snap — the camera stopped dead the frame gravity did. Now a
   real landing (fall speed at/above LAND_MIN_FALL) dips the camera
   by an amount scaled to the fall and eases it back out, so jumps
   and drops off the platform/tower land with weight. Pure camera:
   player.pos, collision, gunplay, story and Training behaviour are
   untouched, and there is NO fall damage. Small step-downs and
   mantle landings (the climb owns its own arc) get no dip. --- */
const LAND_MIN_FALL = 2.0;       // m/s downward at touchdown before any dip (flat jump lands ~4.6)
const LAND_FULL_FALL = 9.0;      // m/s downward that earns the full dip (a tower/platform drop)
const LAND_DIP_MAX = 0.14;       // metres of camera dip at LAND_FULL_FALL
const LAND_RECOVER = 10;         // exp decay rate (/s) — dip is ~gone in 300 ms
function landDipFor(fallSpeed) {
  if (fallSpeed < LAND_MIN_FALL) return 0;
  const t = Math.max(0, Math.min(1, (fallSpeed - LAND_MIN_FALL) / (LAND_FULL_FALL - LAND_MIN_FALL)));
  return LAND_DIP_MAX * t;
}
/* --- Landing thud (Audio v2, Nov 30): the landing dip gave falls
   camera weight but no SOUND — the touchdown was silent. Now the
   same gravity-branch touchdown that sets the dip plays a thud
   scaled to the same fall speed: a flat jump (~4.6 m/s) lands
   light, a tower/platform drop at LAND_FULL_FALL lands full.
   Pure audio: movement, collision, the dip maths and Training
   behaviour are untouched, and there is still NO fall damage.
   Step-downs (grounded snap path) and mantle landings (climb owns
   its arc) get no thud, exactly as they get no dip. Sample-first:
   a recording at assets/audio/land.mp3 takes over. --- */
const LAND_SND_VOL_MAX = 0.32;   // thud volume at LAND_FULL_FALL and beyond
function landVolFor(fallSpeed) {
  if (fallSpeed < LAND_MIN_FALL) return 0;
  const t = Math.max(0, Math.min(1, (fallSpeed - LAND_MIN_FALL) / (LAND_FULL_FALL - LAND_MIN_FALL)));
  return LAND_SND_VOL_MAX * (0.4 + 0.6 * t);
}
/* --- Forest trunk colliders (realism fix, Nov 30): the Temple
   forest ring (the ~90 vinish oak/pine/acacia GLBs at r 36-98)
   shipped with NO colliders — the build log noted it plainly:
   "walk-through trunks in the woods". The 4 courtyard oaks have
   always had a 0.6 m trunk collider; the forest now gets the same
   treatment, registered from the same seeded mount numbers the
   meshes are placed from, so the two can never drift apart.
   Trunk-only: a FOREST_TRUNK_H solid span, so the canopy never
   blocks, the top (3 m) is above MANTLE_MAX_HEIGHT (no climbing
   trees) and above STEP_TOLERANCE (never reads as floor).
   isProp=false: bots never seek forest trees as cover (they hold
   the temple), but the collider IS in the main list, so player
   push-out and bot LOS / bullet segment checks treat trunks as
   solid. Temple-only — Training map behaviour is untouched. --- */
/* --- Shell casing landing (realism fix + Audio v2, Nov 30): spent
   casings ejected on every shot VISIBLY tumbled away but landed in
   silence, and worse, they fell to a hardcoded y=0.02 — fire from
   the Training deck/tower or a Temple terrace and your brass fell
   THROUGH the floor you stood on to the ground below. Now each
   casing computes its floor at spawn (casingFloorFor: the highest
   collider top at/below its spawn height, else open ground), rests
   on that surface, bounces ONCE if it hits hard enough, and ticks
   — a short metallic ping, sample-first like every AudioSys sound
   (assets/audio/casing.mp3 takes over). A global tick cooldown
   keeps full-auto bursts from stacking pings. Pure presentation:
   gunplay, damage and Training behaviour are untouched. --- */
const CASING_TICK_VOL = 0.07;    // casing tick volume (quiet — it is a 13 mm brass shell)
const CASING_TICK_COOLDOWN_MS = 45;  // global gap between ticks under automatic fire
const CASING_BOUNCE_MIN = 0.8;   // impact speed (m/s) needed to bounce + tick at all
const CASING_BOUNCE_KEEP = 0.35; // fraction of impact speed kept on the single bounce
const CASING_REST_Y = 0.02;      // rest offset above the floor surface (shell half-height)
function casingFloorFor(x, z, spawnY) {
  let g = 0;
  for (const c of colliders) {
    if (x < c.minX || x > c.maxX || z < c.minZ || z > c.maxZ) continue;
    if (c.top <= spawnY + CASING_REST_Y && c.top > g) g = c.top;
  }
  return g + CASING_REST_Y;
}
const FOREST_TRUNK_W = 0.65;     // trunk collider width/depth (m) — courtyard oaks use 0.6
const FOREST_TRUNK_H = 3.0;      // trunk collider height (m) — solid trunk span only, canopy stays open
/* --- Layer 8: SURFACE IMPACTS + MATERIAL FEEDBACK (all-day layered
   session, Dec 1): until now EVERY world hit answered identically —
   one generic dark hole + one puff of concrete dust, whether the
   round struck sandstone, a plank crate, a steel barrel or open
   dirt. Real games answer PER MATERIAL. This layer classifies the
   struck surface from the identity the code ALREADY carries — no
   parallel registry:
     1. an explicit userData.surface tag where a builder knows its
        surface outright (Training asphalt, Temple dirt, barrels,
        the sedan);
     2. the ambientCG / Poly Haven set id embedded in the hit
        material's map URL (pbrMat clones share the source image,
        so the set id survives material cloning);
     3. shared MAT instance identity (barrels / sandbags / hesco);
     4. the crate registry tag, then a metalness read;
     5. fallbacks: an up-facing hit at ground level is dirt,
        anything else stone (yesterday's default read).
   Each kind drives its own particle recipe (stone chips + pale
   dust / wood splinters + warm dust / metal sparks / dirt soft
   puff / fabric fibre), its own decal art (chip crater / splinter
   hole / bright dent / soft depression / puncture) and a quiet
   sample-first impact sound ('impact-<kind>'; synth fallback).
   Metal at a grazing angle also throws a RICOCHET: the round
   skips off as a pooled-tracer streak + a descending zip.
   Known limit, stated plainly: BOT bullets stay generic — their
   cover check runs on collider segments, which carry no material
   identity (same honesty as bot footsteps' missing occlusion). --- */
const IMPACT_SND_VOL = 0.13;         // per-material impact sound at point blank
const IMPACT_SND_RANGE = 42;         // metres: impact sound fades to zero by here
const IMPACT_SND_COOLDOWN_MS = 50;   // global gap (full-auto must not stack thuds)
const RICOCHET_MAX_DOT = 0.55;       // |ray·normal| below this on metal = grazing → ricochet
const RICOCHET_LEN = 7;              // metres of ricochet streak
const SURFACE_SET_KIND = {           // texture-set id (found in the map URL) -> impact kind
  Planks037A: 'wood', Ground054: 'dirt', Bricks113A: 'stone', Concrete034: 'stone',
  PavingStones153: 'stone', Rock030: 'stone', Road008C: 'stone', green_metal_rust: 'metal',
};
// Per-kind impact recipe: chip burst + dust burst as spawnBurst
// argument tails [color, speed, life, gravity, size] (dust null =
// none), the decal art name and the decal size range (metres).
const IMPACT_FX = {
  stone:  { chip: [0xd8d2c4, 3.2, 0.22, 9, 0.05],   dust: [0xb0a58e, 1.6, 0.34, 5, 0.16],   tex: 'chip',     scale: [0.07, 0.12] },
  wood:   { chip: [0x9a7443, 3.4, 0.26, 10, 0.045], dust: [0xa8895c, 1.5, 0.30, 5, 0.13],   tex: 'splinter', scale: [0.06, 0.10] },
  metal:  { chip: [0xffc873, 4.4, 0.16, 7, 0.032],  dust: null,                              tex: 'dent',     scale: [0.035, 0.06] },
  dirt:   { chip: [0x77603c, 1.5, 0.40, 4, 0.07],   dust: [0x8a6b42, 1.1, 0.50, 2.2, 0.22], tex: 'dirt',     scale: [0.10, 0.18] },
  fabric: { chip: [0xcbbfa5, 1.8, 0.25, 6, 0.05],   dust: [0xb8a888, 1.2, 0.30, 4, 0.12],   tex: 'hole',     scale: [0.045, 0.07] },
};
function surfaceKindFor(hit, worldNormal) {
  const o = hit.object;
  if (o.userData.surface) return o.userData.surface;
  if (o.userData.crate) return 'wood';
  let mat = o.material;
  if (Array.isArray(mat)) mat = mat[(hit.face && hit.face.materialIndex) || 0] || mat[0];
  if (mat) {
    if (mat === MAT.barrelOlive || mat === MAT.barrelRust) return 'metal';
    if (mat === MAT.sandbag || mat === MAT.hesco) return 'fabric';
    if (mat === MAT.camo) return 'wood';
    const img = mat.map && mat.map.image;
    const src = img ? (img.currentSrc || img.src || '') : '';
    for (const id in SURFACE_SET_KIND) if (src.includes(id)) return SURFACE_SET_KIND[id];
    if ((mat.metalness || 0) >= 0.35) return 'metal';
  }
  if (worldNormal && worldNormal.y > 0.9 && hit.point.y < 0.12) return 'dirt';
  return 'stone';
}
/* --- Footsteps (Audio v2, Nov 27): a step fires per STRIDE of ACTUAL
   travelled distance (post-collision displacement), so stride length
   stays constant while cadence rises naturally with speed. Crouch
   steps are quieter + slightly shorter; sliding/airborne = no steps
   (the slide has its own sound). Sample-first: drop a CC0 recording
   as assets/audio/footstep.mp3 and it replaces the synth scuff. --- */
const STEP_STRIDE = 2.1;         // metres travelled per footstep at walk/sprint
const STEP_STRIDE_CROUCH = 1.5;  // metres per step while crouched
const STEP_VOL = 0.16;           // synth step volume (walk); sprint ×1.3, crouch ×0.5
/* --- Bot footsteps (Audio v2, Dec 1): the PLAYER's steps have
   sounded since Nov 27, but soldiers moved in total silence —
   you could only hear a bot when it shot. Now each living bot
   accumulates ACTUAL travelled distance in moveBot (post-collision,
   exactly like the player's stepAcc) and a step sounds per stride
   when it is within BOT_STEP_RANGE, volume falling linearly to
   zero at the rim (botStepVolFor). A global cooldown keeps a
   whole wave advancing together from stacking into one loud
   drumroll, and crouch-profile bots step quieter. Pure audio:
   bot speed, AI states, damage and Training behaviour are
   untouched — this only makes existing movement audible, the
   way CoD lets you hear a push coming. No occlusion model:
   a bot behind a wall still steps (noted as a known limit).
   Sample-first: a recording at assets/audio/bot-footstep.mp3
   takes over; the synth fallback is a lower, heavier boot than
   the player's own step so the two never read as the same feet. --- */
const BOT_STEP_RANGE = 16;       // metres: beyond this a bot's steps are inaudible
const BOT_STEP_STRIDE = 2.0;     // metres travelled per bot footstep
const BOT_STEP_VOL_MAX = 0.20;   // step volume at point-blank range
const BOT_STEP_COOLDOWN_MS = 90; // global gap between bot steps (a wave must not stack)
function botStepVolFor(dist) {
  if (dist >= BOT_STEP_RANGE) return 0;
  return BOT_STEP_VOL_MAX * (1 - dist / BOT_STEP_RANGE);
}
/* --- Ambience (Audio v2, Nov 28): a continuous outdoor bed under play.
   Synth-first here (opposite of footsteps): looped filtered noise =
   wind, with an LFO breathing on its gain/filter so it never sits
   still, plus sparse randomised bird chirps on the Temple only
   (Training is an indoor-feel range — wind only, no birds). A recorded
   loop dropped at assets/audio/ambience.mp3 takes over the wind bed
   when present (birds stay synth). Pausing ducks the bed; round end /
   going home stops it. All volumes are deliberately under the SFX. --- */
const AMB_VOL = 0.11;            // wind bed volume while playing
const AMB_VOL_PAUSED = 0.03;     // ducked volume while paused
const AMB_WIND_HZ = 420;         // wind lowpass centre (LFO sweeps ±160)
const AMB_BIRD_MIN_S = 5;        // Temple bird chirps: randomised gap
const AMB_BIRD_MAX_S = 13;       //   between AMB_BIRD_MIN_S..MAX_S seconds
const AMB_BIRD_VOL = 0.05;       // chirp volume (quiet, distant)
/* --- Low-health heartbeat (Audio v2, Nov 30): below LOW_HP the
   survival pass already pulses a red edge vignette, but the player
   got no SOUND cue — easy to miss mid-fight. Now a heartbeat thumps
   while hp is in (0, HEART_HP): the interval tightens and the volume
   rises as hp falls (severity = 1 - hp/HEART_HP, same curve family
   as the vignette). Pure audio: no health, regen, damage or HUD
   numbers change, and the beat simply stops on regen past the
   threshold, on death, on pause and on round end (the frame-loop
   hook only runs in the playing branch). Sample-first like every
   AudioSys sound: a recording at assets/audio/heartbeat.mp3 takes
   over when present. HEART_HP mirrors LOW_HP (35, defined in the
   survival block below) — keep the two in sync. --- */
const HEART_HP = 35;             // heartbeat sounds only below this hp (mirrors LOW_HP)
const HEART_INTERVAL_SLOW_MS = 1100;  // beat interval at the threshold (calm-ish)
const HEART_INTERVAL_FAST_MS = 550;   // beat interval at 1 hp (urgent)
const HEART_VOL_MAX = 0.24;      // thump volume at 1 hp; scales down with severity
function heartIntervalFor(hp) {
  const sev = Math.max(0, Math.min(1, 1 - hp / HEART_HP));
  return HEART_INTERVAL_SLOW_MS - (HEART_INTERVAL_SLOW_MS - HEART_INTERVAL_FAST_MS) * sev;
}
function heartVolFor(hp) {
  const sev = Math.max(0, Math.min(1, 1 - hp / HEART_HP));
  return HEART_VOL_MAX * (0.45 + 0.55 * sev);
}
/* --- Near-miss bullet crack (Audio v2, Nov 30): a bot shot that
   MISSES but passes within WHIZZ_RANGE of the player's torso now
   cracks past the ear — the classic supersonic snap that tells you
   how close that was. Proximity = distance from the torso point to
   the bullet's actual segment (bot muzzle -> miss endpoint), not
   just the endpoint, so a round that clips past your shoulder on
   its way to a far wall still counts. Volume scales with closeness;
   a global cooldown keeps full-auto bursts from machine-gunning
   the effect. Pure audio: hit chances, damage, tracers and bot
   behaviour are untouched — hits still land silently into the
   damage cue, cover-blocked shots still return before this code.
   Sample-first: a recording at assets/audio/whizz.mp3 takes over. --- */
const WHIZZ_RANGE = 1.5;         // metres from torso to bullet path that count as a near miss
const WHIZZ_COOLDOWN_MS = 160;   // global gap between cracks (bursts fire every ~130 ms)
const WHIZZ_VOL_MAX = 0.30;      // crack volume at point-blank proximity
function whizzVolFor(dist) {
  const closeness = Math.max(0, Math.min(1, 1 - dist / WHIZZ_RANGE));
  return WHIZZ_VOL_MAX * (0.35 + 0.65 * closeness);
}
/* --- Layer 17 (Dec 1): PLAYER SUPPRESSION FEEL — the mirror of
   Layer 5. Enemy rounds that crack past you (the same proximity the
   whizz measures) and rounds slamming into cover right beside you
   build a short-lived suppression state on the PLAYER: a small aim
   punch at the moment of the crack, a tightening neutral vignette
   while it lasts, and a fine tremor in the gun. FAIR BY DESIGN: the
   punch is a decaying camera offset in the same family as camKick
   (it never touches player.yaw/pitch, spread, or hit maths), the
   tremor rides the VIEWMODEL only, and nothing takes control away —
   it sells danger, it never steals aim. Damage/HP/token numbers
   untouched. Mirrors the bot model: per-event adds scaled by
   proximity, a cap of 1, steady decay — faster than the bots'
   (SUPPRESS_DECAY 0.22/s), a ~1 s tail. --- */
/* LAYER17-CORE-START */
const SUPPRESS_P_RANGE = WHIZZ_RANGE;   // near-miss radius feeding suppression (the whizz's own)
const SUPPRESS_P_PER_CRACK = 0.38;      // suppression from a point-blank crack (scaled by closeness)
const SUPPRESS_P_COVER_RANGE = 2.2;     // m: a cover impact this close to you also suppresses
const SUPPRESS_P_PER_COVER = 0.30;      // suppression from a point-blank cover impact
const SUPPRESS_P_DECAY = 0.55;          // suppression shed per second (~1 s tail)
const SUPPRESS_PUNCH_RAD = 0.011;       // aim punch (rad) from a point-blank crack
const SUPPRESS_PUNCH_MAX = 0.02;        // punch accumulation cap (rad)
const SUPPRESS_PUNCH_DECAY = 16;        // punch decay rate (gone in ~200 ms)
const SUPPRESS_VIG_MAX = 0.34;          // vignette opacity at full suppression
const SUPPRESS_SWAY_AMP = 0.006;        // gun tremor (rad) at full suppression
function suppressAmtFor(prox) {
  if (prox >= SUPPRESS_P_RANGE) return 0;
  return SUPPRESS_P_PER_CRACK * (1 - prox / SUPPRESS_P_RANGE);
}
function suppressCoverAmtFor(d) {
  if (d >= SUPPRESS_P_COVER_RANGE) return 0;
  return SUPPRESS_P_PER_COVER * (1 - d / SUPPRESS_P_COVER_RANGE);
}
function suppressDecayFor(level, dt) {
  return Math.max(0, level - SUPPRESS_P_DECAY * dt);
}
function suppressPunchFor(closeness) {
  const c = Math.max(0, Math.min(1, closeness));
  return SUPPRESS_PUNCH_RAD * c;
}
/* LAYER17-CORE-END */
let playerSuppress = 0;   // 0..1 suppression level (decays in the frame loop)
let suppressPunch = 0;    // current flinch punch (rad), decays beside dmgShake
let suppressRoll = 0;     // the punch's roll component (rad), random sign per crack
function addPlayerSuppression(amt) {
  if (amt > 0 && player.hp > 0) playerSuppress = Math.min(1, playerSuppress + amt);
}
function suppressFlinch(closeness) {
  const c = Math.max(0, Math.min(1, closeness));
  suppressPunch = Math.min(SUPPRESS_PUNCH_MAX, suppressPunch + suppressPunchFor(c));
  suppressRoll = Math.max(-SUPPRESS_PUNCH_MAX, Math.min(SUPPRESS_PUNCH_MAX,
    suppressRoll + (Math.random() * 2 - 1) * SUPPRESS_PUNCH_RAD * 0.7 * c));
}
// Distance from point P to segment A->B (all plain numbers, no allocs).
function segPointDist(px, py, pz, ax, ay, az, bx, by, bz) {
  const abx = bx - ax, aby = by - ay, abz = bz - az;
  const len2 = abx * abx + aby * aby + abz * abz;
  let t = len2 > 0 ? ((px - ax) * abx + (py - ay) * aby + (pz - az) * abz) / len2 : 0;
  t = Math.max(0, Math.min(1, t));
  const dx = px - (ax + abx * t), dy = py - (ay + aby * t), dz = pz - (az + abz * t);
  return Math.hypot(dx, dy, dz);
}
/* --- Countdown audio (Audio v2, Nov 30): the 3-2-1 after PLAY was
   visual-only — the big centre number changed in silence. Now each
   step ticks and the flip to 'playing' gets a higher, longer GO
   tone, so the round start can be heard with eyes on the arena.
   Pure audio: COUNTDOWN_MS, the countdown state flow, the sim
   freeze and Training map behaviour are untouched; the ticks fire
   only on a step CHANGE inside the countdown branch, so pausing
   mid-countdown (frame loop leaves that branch) plays nothing.
   Sample-first: recordings at assets/audio/count-tick.mp3 and
   assets/audio/count-go.mp3 take over when present. --- */
const COUNT_TICK_HZ = 660;       // pitch of the 3/2/1 ticks
const COUNT_GO_HZ = 990;         // pitch of the GO tone (a fifth up)
const COUNT_TICK_VOL = 0.16;     // tick volume
const COUNT_GO_VOL = 0.20;       // GO volume (a touch louder)
const COUNT_TICK_MS = 90;        // tick length
const COUNT_GO_MS = 200;         // GO length (longer = "go", not another tick)
function countdownStepFor(remainMs, totalMs) {
  // 3/2/1 while time remains (same maths as the centre number's
  // display), 0 once elapsed = GO. totalMs<=0 reads as already gone.
  if (!(totalMs > 0) || remainMs <= 0) return 0;
  return Math.min(3, Math.ceil(remainMs / (totalMs / 3)));
}
/* --- Hitmarker + kill-confirm audio (Audio v2, Dec 1): every other
   AudioSys sound got the sample-first + layered-synth upgrade, but
   hit() and kill() — the two sounds that fire MOST often, on every
   bullet that lands — were still the original one-line square /
   sawtooth blips from the first audio pass. Now: a hit is a short
   crisp tick (high bandpass noise snap + a sine tick under it),
   a headshot / bullseye is the same tick pitched up and a touch
   louder, and a kill layers a low thock + a short confirm tone on
   top of the hit tick (applyBotHit already calls hit() then kill()
   on a kill, so the layering is automatic). Pure audio: damage,
   hitmarker visuals, hit-stop, scoring, story and Training map
   behaviour are untouched. Sample-first like every AudioSys sound:
   recordings at assets/audio/hitmarker.mp3 and
   assets/audio/kill-confirm.mp3 take over when present (the
   hitmarker sample plays at a higher rate for headshots). --- */
const HIT_VOL = 0.16;            // hitmarker tick volume (body hit)
const HIT_HEADSHOT_VOL = 0.20;   // hitmarker tick volume (headshot / bullseye)
const KILL_VOL = 0.20;           // kill-confirm volume
function hitFreqFor(headshot) {
  // Pitch pair for a hit tick: [noise snap Hz, sine tick Hz].
  return headshot ? [2600, 1500] : [1900, 1050];
}
/* --- Hit-stop (game feel, Nov 28): a micro-freeze on a KILL only —
   the sim's dt is scaled to HITSTOP_SCALE for a few real milliseconds
   so a kill lands with weight (CoD-style juice, realism gap #6).
   Hits that don't kill get NO freeze (would stutter automatic fire).
   Timestamp-based systems (respawns, reload deadlines) keep real
   time; only dt-driven motion/timers slow, which is the point.
   Never stacks: a multi-kill just takes the longest single freeze. --- */
const HITSTOP_KILL_MS = 45;      // freeze length on a normal kill
const HITSTOP_HEADSHOT_MS = 70;  // headshot kills freeze a touch longer
const HITSTOP_SCALE = 0.05;      // dt multiplier during the freeze
/* --- Film grain (presentation, Nov 28): a subtle animated noise
   overlay from realism gap #4 — the cheap, fail-soft half of the
   post-processing item (bloom followed in its own slice — see
   BLOOM_* below). Pure DOM:
   a JS-painted noise tile on #grain, re-offset every GRAIN_STEP_MS
   so it shimmers like film instead of sitting static. No imports,
   no renderer changes — if the element is missing, nothing breaks. --- */
const GRAIN_TILE = 128;          // noise tile size, px (tiled over the screen)
const GRAIN_OPACITY = 0.05;      // overlay opacity — subtle, never a snowstorm
const GRAIN_STEP_MS = 110;       // tile re-offset cadence (~9 fps shimmer)
/* --- Bloom (presentation, Nov 28): the second half of realism gap
   #4 — UnrealBloom via EffectComposer so muzzle flashes, shield
   beacons, the gold cutscene ring and the low sun GLOW instead of
   sitting flat. FAIL-SOFT BY DESIGN: the post chain is loaded with
   dynamic import() in a try/catch (never static imports, which
   would black-screen the whole module if a CDN path broke), and
   OutputPass is REQUIRED — without it the composer output skips
   tone mapping / sRGB and washes the grade out, so if any piece
   is missing the game keeps direct renderer.render, byte-for-byte
   today's look. High threshold: only genuinely bright things bloom,
   the sunset sky and PBR surfaces stay under it. --- */
const BLOOM_ENABLED = true;      // master switch — false = direct rendering
const BLOOM_STRENGTH = 0.35;     // glow intensity (CoD-subtle, not neon)
const BLOOM_RADIUS = 0.55;       // glow spread
const BLOOM_THRESHOLD = 0.82;    // luminance floor — only brights bloom
/* --- Adaptive quality (Layer 13, Dec 1): twelve layers of graphics
   landed today — bloom, HDRI, 2048 shadows, particles, instanced
   far trees, motes. On a strong machine they ALL stay on; on a
   weaker one the frame rate is what makes every other layer FEEL
   bad, so quality now scales itself to protect the gains. Real
   frame times are sampled only while playing/countdown and judged
   in windows: sustained overload steps DOWN the ladder, sustained
   headroom steps back UP. Hysteresis is asymmetric — 2 bad windows
   to drop, a growing streak of good windows to climb — so it never
   oscillates visibly. Starts at FULL: byte-for-byte today's look
   whenever the machine can hold it. The decision core below is
   pure logic (no THREE/DOM) and node-unit-checked. Debug handle
   in the console: __quality.rung() / __quality.step(n). --- */
/* QUALITY-CORE-BEGIN (pure logic — no THREE/DOM) */
const QUALITY_WINDOW = 90;       // frames per evaluation window (~1.5 s at 60 fps)
const QUALITY_WARMUP = 120;      // frames ignored after play starts (shader-compile jank)
const QUALITY_DOWN_MS = 21;      // absolute backstop: avg frame worse than this = overload
const QUALITY_DOWN_RATIO = 1.18; // or avg this far over the window's best frame (dropped frames)
const QUALITY_UP_RATIO = 1.05;   // avg within this of best frame = holding the display cadence
const QUALITY_UP_MS = 17.5;      // and faster than this in absolute terms
const QUALITY_DOWN_VOTES = 2;    // consecutive bad windows before stepping down
const QUALITY_UP_VOTES = 5;      // consecutive good windows before stepping up (grows per drop)
// Ladder rungs — index 0 is FULL (today's look, unchanged).
// pr: pixel-ratio cap · shadow: sun shadow-map px · shadowEvery:
// shadow re-render cadence (1 = every frame) · bloom on/off ·
// motes/bursts: density multipliers read by buildMotes/spawnBurst ·
// fire: Layer 18 firelight mode read by tickWorldLife
// (2 = flicker · 1 = steady · 0 = off).
const QUALITY_RUNGS = [
  { name: 'FULL',    pr: 2,    shadow: 2048, shadowEvery: 1, bloom: true,  motes: 1,    bursts: 1,    fire: 2 },
  { name: 'HIGH',    pr: 1.5,  shadow: 2048, shadowEvery: 1, bloom: true,  motes: 0.7,  bursts: 0.85, fire: 2 },
  { name: 'MEDIUM',  pr: 1.25, shadow: 1024, shadowEvery: 1, bloom: true,  motes: 0.45, bursts: 0.65, fire: 1 },
  { name: 'LOW',     pr: 1,    shadow: 1024, shadowEvery: 2, bloom: false, motes: 0.25, bursts: 0.5,  fire: 0 },
  { name: 'MINIMAL', pr: 1,    shadow: 512,  shadowEvery: 3, bloom: false, motes: 0,    bursts: 0.35, fire: 0 },
];
function qualityNewState() {
  return { rung: 0, warm: 0, sum: 0, best: Infinity, count: 0, bad: 0, good: 0, upVotes: QUALITY_UP_VOTES };
}
// Judge one finished window; returns the new rung index or -1.
// avgMs: mean frame time in the window. bestMs: fastest frame in
// the window (≈ the display's vsync interval when vsync-bound, so
// the ratio tests read dropped frames at any refresh rate).
function qualityDecide(q, avgMs, bestMs) {
  const over = avgMs > QUALITY_DOWN_MS || (bestMs > 0 && avgMs > bestMs * QUALITY_DOWN_RATIO);
  if (over) {
    q.good = 0;
    if (q.rung >= QUALITY_RUNGS.length - 1) { q.bad = 0; return -1; }
    q.bad++;
    if (q.bad >= QUALITY_DOWN_VOTES) {
      q.bad = 0;
      q.upVotes = Math.min(12, q.upVotes + 3);   // each drop makes the climb back more conservative
      return q.rung + 1;
    }
    return -1;
  }
  const holding = bestMs > 0 && avgMs < bestMs * QUALITY_UP_RATIO && avgMs < QUALITY_UP_MS;
  if (holding) {
    q.bad = 0;
    if (q.rung <= 0) { q.good = 0; return -1; }
    q.good++;
    if (q.good >= q.upVotes) { q.good = 0; return q.rung - 1; }
    return -1;
  }
  q.bad = 0; q.good = 0;   // middle band: neither drowning nor clearly holding
  return -1;
}
// Feed one raw frame time (ms). Gaps > 100 ms are tab-switches and
// clock noise, not load — ignored. onRung(newRung, avgMs) fires on
// an actual ladder change.
function qualitySample(q, ms, onRung) {
  if (!(ms > 0) || ms > 100) return;
  if (q.warm < QUALITY_WARMUP) { q.warm++; return; }
  q.sum += ms; if (ms < q.best) q.best = ms; q.count++;
  if (q.count < QUALITY_WINDOW) return;
  const avg = q.sum / q.count, best = Math.max(q.best, 4);
  q.sum = 0; q.best = Infinity; q.count = 0;
  const next = qualityDecide(q, avg, best);
  if (next >= 0) { q.rung = next; if (onRung) onRung(next, avg); }
}
/* QUALITY-CORE-END */
// Live switches the ladder flips (read by renderFrame/buildMotes/spawnBurst):
let qualityBloom = true;         // false at LOW/MINIMAL — direct rendering
let qualityMoteDensity = 1;      // mote draw-range multiplier
let qualityBurstDensity = 1;     // active particles per impact burst
let qualityShadowEvery = 1;      // shadow re-render cadence (frames)
let qualityShadowTick = 0;       // renderFrame's cadence counter
let qualityFireMode = 2;         // Layer 18 firelight: 2 flicker · 1 steady · 0 off
/* --- Light + atmosphere (Layer 2, Dec 1): one photographic dusk rig
   for both maps. The Qwantani HDRI photo is the sky + ambient source;
   these knobs shape everything around it — a lower, warmer, stronger
   sun for long dusk shadows and real modeling, warm haze matched to
   the photo's horizon so distance melts instead of clipping, a warm
   bounce fill so shadow sides stay amber instead of dead gray, and a
   slightly deeper exposure for richer colour. Every value is a
   one-number tune from a screenshot. --- */
const EXPOSURE = 1.06;           // ACES exposure (was 1.12 — deeper dusk)
const SKY_INTENSITY = 1.15;      // HDRI background brightness, both scenes (was 1.25)
const FOG_COLOR = 0xd9b48f;      // warm peach haze, matched to the sunset horizon
const FOG_NEAR = 42;             // aerial depth starts a touch sooner (was 50)
const FOG_FAR = 150;             // and completes well before the far plane (was 165)
const SUN_COLOR = 0xffc184;      // deeper amber (was pale 0xffd7a8)
const SUN_INTENSITY = 1.4;       // stronger key light = stronger modeling (was 1.25)
const SUN_POS = [32, 16, -22];   // lower sun, ~22° elevation = long dusk shadows (was [28, 24, -20], ~35°)
const SUN_BIAS = -0.0002;        // tighter contact shadows (was -0.0004)
const SUN_NORMAL_BIAS = 0.02;    // (was 0.03)
const HEMI_SKY = 0xcfe0ea;       // cool sky fill in the hemisphere light
const HEMI_GROUND = 0x8a6a42;    // warm dirt bounce (was 0x77683f)
const HEMI_INTENSITY = 0.55;     // before the HDRI lands
const HEMI_HDRI_INTENSITY = 0.25; // after: the HDRI does most of the ambient work
const BOUNCE_COLOR = 0xff9e57;   // sunset light bouncing off ground/walls
const BOUNCE_INTENSITY = 0.22;   // shadow sides stay warm, never dead gray
const BOUNCE_POS = [-18, 5, 22]; // low and opposite the sun, no shadows
/* --- Firelight (Layer 18, Dec 1): Layers 6 + 10 dressed the Temple
   with braziers, an offering flame and lanterns — all emissive
   boxes and glow sprites. They GLOWED but lit nothing: no light
   fell on the stone around them, which reads fake the moment you
   stand beside one. The Temple's real flame sources now carry
   real PointLights — NO shadow maps (the perf law keeps exactly
   one shadow-casting light: the sun). Five lights, all distance-
   limited with physical decay so the pools stay local and kiss
   the nearest stone instead of washing the terrace. Flicker
   rides the Layer 10 menu glow's two-sine recipe on the world-
   life clock (lifeT), each light phased apart so they never
   pulse in sync. The Layer 13 ladder owns the mode via
   qualityFireMode: 2 flicker (FULL/HIGH) · 1 steady (MEDIUM) ·
   0 off (LOW/MINIMAL). The menu diorama keeps its sprite-only
   flames — it's a silhouette by design. Every value below is a
   one-number tune from a screenshot. --- */
const FIRE_COLOR = 0xff9040;          // open flame — deep warm orange
const FIRE_COLOR_LANTERN = 0xffb45e;  // lantern glass — a touch paler
const FIRE_BRAZIER_I = 26;            // hall-door braziers: the terrace's key practicals
const FIRE_BRAZIER_DIST = 11;         // reach (m) — door apron + colonnade bases
const FIRE_OFFERING_I = 13;           // offering-table flame: smaller fire, smaller pool
const FIRE_OFFERING_DIST = 8;         // hall floor + runner + altar wall
const FIRE_LANTERN_I = 9;             // stair-head lantern posts
const FIRE_LANTERN_DIST = 7;          // a pool on the top steps, nothing more
const FIRE_FLICK_AMP = 0.18;          // ±18% two-sine intensity swing at mode 2
const FIRE_DECAY = 2;                 // physical falloff — pools stay local
/* --- Distant world / depth (Layer 11, Dec 1): the forest ring ends
   at r 98 and the fog completes at 150, so the band between read as
   empty washed ground against the sky — the world just stopped.
   Two unlit ridge rings now sit INSIDE the fog's reach and let
   scene.fog do the aerial perspective, plus an instanced far-tree
   band thickening the woodland edge out to the near ridge. HARD
   LESSON (game-hands build): the old pale ridge ring read as a
   WHITE WALL and was deleted — these silhouettes are DARK warm
   umber, lighter only with distance, fog always ON. Never pale,
   never fog:false. Every value is a one-number tune. --- */
const RIDGE1_R = 118;          // near ridge ring radius (m) — inside fog reach on purpose
const RIDGE1_H = 17;           // near ridge peak height (m)
const RIDGE1_COLOR = 0x4f3a26; // dark warm umber — NEVER pale (white-wall lesson)
const RIDGE2_R = 142;          // far ridge ring radius (m), still < FOG_FAR so fog can't erase it flat
const RIDGE2_H = 27;           // far ridge peak height (m) — higher line behind the near ridge
const RIDGE2_COLOR = 0x77603f; // lighter than ridge 1 (aerial perspective), still darker than sky
const FAR_TREE_RMIN = 97;      // far woodland band inner radius (forest ring ends at 98)
const FAR_TREE_RMAX = 130;     // outer radius — meets the near ridge's base
const FAR_TREE_COUNT = 170;    // placement attempts across both silhouette types
const FAR_TREE_COLOR = 0x39432c; // dark desaturated green — silhouette mass, not a model
/* --- World life + soldier variety (Layer 7, Dec 1): scenes breathe
   and squads stop reading as clones. Cloth hangs and sways in the
   wind, ferns rock, dust motes drift in the dusk light; every soldier
   gets his own height/build, a uniform dye wash, and a random draw
   of field gear (pack / helmet / hip pouch). All animation runs off
   one accumulated clock in tickWorldLife — no per-frame allocations.
   Every value is a one-number tune from a screenshot. --- */
const LIFE_WIND_HZ = 0.55;       // gusts-per-second base rate for cloth + flora sway
const LIFE_BANNER_AMP = 0.15;    // rad — hall banner swing (pivots at the top edge)
const LIFE_CLOTH_AMP = 0.045;    // rad — flat cloth wobble (altar canopy, crate tarp)
const LIFE_FERN_AMP = 0.06;      // rad — fern rock
const LIFE_BUSH_AMP = 0.02;      // rad — bush shiver (heavier plant, smaller motion)
const MOTE_OPACITY = 0.5;        // dust-mote visibility in the light
const MOTE_SIZE = 0.05;          // world-space mote sprite size (m)
const BOT_H_VAR = 0.035;         // soldier height jitter ±3.5%
const BOT_B_VAR = 0.03;          // soldier build (width/depth) jitter ±3%
const BOT_TINTS = [0xffffff, 0xf2e9d8, 0xe3e8da, 0xdfe5ea, 0xead9c2, 0xe8e4da, 0xf5efe2]; // uniform dye washes (multiplied over the kit)
const BOT_ELITE_TINT = 0xcfd8e2; // vanguard slate wash — elites read colder than the squad
const MOM_DECAY_GROUND = 7;      // momentum decay/s on the ground (a transient, gone fast)
const MOM_DECAY_AIR = 1.0;       // momentum decay/s in the air (jumps keep their speed)
const PISTOL_MAG = 12;
const PISTOL_DAMAGE = 50;        // pistol body damage (Shravan's call, Nov 22): 2 body on a normal, 3 on the masked variant
const PISTOL_HEADSHOT_DAMAGE = 9999; // headshots are always lethal, either weapon (his rule)
const PISTOL_FIRE_INTERVAL = 158; // ms — semi-auto cap, ~380 RPM
const PISTOL_RELOAD_MS = 900;
const SMG_MAG = 32;
const SMG_DAMAGE = 34;           // MAC-10: 3 body on a normal trooper, 5 on the masked — the fire rate IS the weapon
const SMG_HEADSHOT_DAMAGE = 120; // one-taps a normal trooper, two for the masked
const SMG_FIRE_INTERVAL = 55;    // ms — ~1090 RPM, the real MAC-10's party trick
const SMG_RELOAD_MS = 1200;
const SWAP_MS = 350;             // weapon-swap lower/raise duration
const MELEE_DAMAGE = 100;        // kills a standard bot (100 hp), wounds an elite (250)
const MELEE_RANGE = 1.9;         // metres, centre-to-centre
const MELEE_CONE_COS = 0.866;    // cos(30°) — a ~60° frontal cone
const MELEE_MS = 320;            // knife slash duration
const MELEE_COOLDOWN_MS = 650;
const MELEE_HIT_T = 0.35;        // swing fraction where the hit check lands

/* ============================== audio =============================== */
// WebAudio SFX with two layers: RECORDED samples (CC0) from
// assets/audio/ are preferred wherever one exists; the synthesized
// sounds below remain as the fallback when a file is absent, so the
// game never goes silent. Sample files (mp3 tried first, then wav):
// rifle-shot, pistol-shot, rifle-reload, pistol-reload, dry-fire,
// knife-whoosh, slide, footstep, heartbeat, land, hitmarker,
// kill-confirm. Loading is async + fail-soft (see loadSamples).
const AudioSys = {
  ctx: null,
  ensure() {
    if (!this.ctx) this.ctx = new (window.AudioContext || window.webkitAudioContext)();
    if (this.ctx.state === 'suspended') this.ctx.resume();
    this.loadSamples();
  },
  blip(freq, dur, type, gain, slideTo) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g).connect(this.ctx.destination);
    o.start(t); o.stop(t + dur);
  },
  shoot(kind) {
    if (!this.ctx) return;
    if (kind === 'smg') { if (this.playSample('rifle-shot', 0.85, 1.35)) return; }
    else if (this.playSample(kind === 'pistol' ? 'pistol-shot' : 'rifle-shot', 0.9)) return;
    // Synth fallback: noise burst = gunshot body, plus a low thump.
    const t = this.ctx.currentTime;
    const len = Math.floor(this.ctx.sampleRate * 0.12);
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const src = this.ctx.createBufferSource(); src.buffer = buf;
    const f = this.ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 1800;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.5, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.12);
    src.connect(f).connect(g).connect(this.ctx.destination);
    src.start(t);
    this.blip(120, 0.1, 'triangle', 0.25, 40);
  },
  clack() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime, out = this.master || this.ctx.destination;
    const len = Math.floor(this.ctx.sampleRate * 0.09);
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const click = (at, freq, vol, dur) => {
      const src = this.ctx.createBufferSource(); src.buffer = buf;
      const bp = this.ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = freq; bp.Q.value = 0.9;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(vol, at); g.gain.exponentialRampToValueAtTime(0.001, at + dur);
      src.connect(bp); bp.connect(g); g.connect(out); src.start(at);
    };
    click(t, 2100, 0.20, 0.07);            // metal contact
    click(t + 0.07, 1400, 0.13, 0.06);     // bolt seats
    const o = this.ctx.createOscillator(), og = this.ctx.createGain();
    o.type = 'triangle'; o.frequency.setValueAtTime(165, t); o.frequency.exponentialRampToValueAtTime(70, t + 0.07);
    og.gain.setValueAtTime(0.14, t); og.gain.exponentialRampToValueAtTime(0.001, t + 0.08);
    o.connect(og); og.connect(out); o.start(t); o.stop(t + 0.09);
  },
  hit(headshot) {   // hitmarker tick: recorded 'hitmarker' sample if present (pitched up for headshots), else a layered synth tick — a short high bandpass noise snap + a sine tick under it; see HIT_* constants
    if (!this.ctx) return;
    const vol = headshot ? HIT_HEADSHOT_VOL : HIT_VOL;
    if (this.playSample('hitmarker', vol, headshot ? 1.3 : 1)) return;
    const t = this.ctx.currentTime, [noiseHz, toneHz] = hitFreqFor(headshot);
    this.noiseHit(t, 0.035, noiseHz, 2.0, vol);
    this.toneAt(t, toneHz, 0.05, 'sine', vol * 0.8, toneHz * 0.7);
  },
  kill() {   // kill confirm: recorded 'kill-confirm' sample if present, else a layered synth — a low thock + a short confirm tone a fifth up; layers over the hit() tick applyBotHit just played
    if (!this.ctx) return;
    if (this.playSample('kill-confirm', KILL_VOL)) return;
    const t = this.ctx.currentTime;
    this.toneAt(t, 180, 0.13, 'triangle', KILL_VOL, 70);
    this.noiseHit(t, 0.05, 900, 1.2, KILL_VOL * 0.6, 300);
    this.toneAt(t + 0.055, 740, 0.09, 'sine', KILL_VOL * 0.7, 620);
  },
  // --- timed one-shots (absolute ctx time, so sequences stay tight) ---
  _noiseBuf: null,
  noiseHit(when, dur, freq, q, gain, slideTo) {
    if (!this.ctx) return;
    if (!this._noiseBuf) {
      const len = Math.floor(this.ctx.sampleRate * 0.3);
      this._noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const d = this._noiseBuf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    }
    const src = this.ctx.createBufferSource(); src.buffer = this._noiseBuf; src.loop = true;
    const f = this.ctx.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = q;
    f.frequency.setValueAtTime(freq, when);
    if (slideTo) f.frequency.exponentialRampToValueAtTime(slideTo, when + dur);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(gain, when);
    g.gain.exponentialRampToValueAtTime(0.001, when + dur);
    src.connect(f).connect(g).connect(this.ctx.destination);
    src.start(when); src.stop(when + dur + 0.02);
  },
  toneAt(when, freq, dur, type, gain, slideTo) {
    if (!this.ctx) return;
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, when);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, when + dur);
    g.gain.setValueAtTime(gain, when);
    g.gain.exponentialRampToValueAtTime(0.001, when + dur);
    o.connect(g).connect(this.ctx.destination);
    o.start(when); o.stop(when + dur + 0.02);
  },
  // Sequenced reload, matched to reloadPose()'s phases (fractions of
  // the reload's duration): mag-out clack ~0.15, mag-in thock ~0.55,
  // charging-handle rack ~0.85. Filtered noise bursts + short square
  // blips at distinct pitches per beat. pitch > 1 = a weapon's
  // higher-pitched variant (the pistol uses 1.35).
  reload(pitch = 1, durMs = 1100, kind = 'rifle') {
    if (!this.ctx) return;
    // A recorded reload is ONE full take: stretch/compress it to the
    // weapon's reload duration so it lands with the animation.
    const sampleName = kind === 'pistol' ? 'pistol-reload' : 'rifle-reload';
    const buf = this.samples[sampleName];
    if (buf) { this.playSample(sampleName, 0.65, buf.duration / (durMs / 1000)); return; }
    const t = this.ctx.currentTime, s = durMs / 1000;
    // mag out: metallic clack + a lower catch click just after
    this.noiseHit(t + 0.15 * s, 0.05, 950 * pitch, 1.1, 0.28);
    this.toneAt(t + 0.15 * s, 210 * pitch, 0.05, 'square', 0.12);
    this.noiseHit(t + 0.21 * s, 0.04, 640 * pitch, 1.1, 0.16);
    // mag in: deep thock (low thump) + seat click
    this.toneAt(t + 0.55 * s, 130 * pitch, 0.1, 'triangle', 0.32, 65 * pitch);
    this.noiseHit(t + 0.55 * s, 0.045, 480 * pitch, 1.0, 0.22);
    this.toneAt(t + 0.58 * s, 260 * pitch, 0.04, 'square', 0.1);
    // rack: slide back then forward — two bright noise scrapes + tick
    this.noiseHit(t + 0.85 * s, 0.055, 1700 * pitch, 1.4, 0.2);
    this.noiseHit(t + 0.93 * s, 0.055, 1250 * pitch, 1.4, 0.27);
    this.toneAt(t + 0.93 * s, 330 * pitch, 0.045, 'square', 0.11);
  },
  whoosh() {   // knife swing: recorded whoosh if present, else a bandpass noise sweep down
    if (!this.ctx) return;
    if (this.playSample('knife-whoosh', 0.6)) return;
    this.noiseHit(this.ctx.currentTime, 0.18, 1500, 1.6, 0.16, 320);
  },
  _stepAlt: false,
  step(crouched, sprinting) {   // footstep: recorded 'footstep' sample if present, else synth — a low boot thud + a short grit scuff; feet alternate pitch so it doesn't machine-gun the same note
    if (!this.ctx) return;
    const vol = STEP_VOL * (crouched ? 0.5 : sprinting ? 1.3 : 1);
    if (this.playSample('footstep', vol, this._stepAlt ? 0.94 : 1.03)) { this._stepAlt = !this._stepAlt; return; }
    const t = this.ctx.currentTime;
    this.toneAt(t, this._stepAlt ? 82 : 92, 0.09, 'triangle', vol * 1.6, 42);
    this.noiseHit(t, 0.055, this._stepAlt ? 620 : 700, 0.8, vol, 260);
    this._stepAlt = !this._stepAlt;
  },
  _botStepAlt: false,
  botStep(vol) {   // bot footstep: recorded 'bot-footstep' sample if present, else a synth boot — lower + heavier than the player's step() so enemy feet never read as your own; feet alternate pitch
    if (!this.ctx || vol <= 0) return;
    if (this.playSample('bot-footstep', vol, this._botStepAlt ? 0.9 : 0.98)) { this._botStepAlt = !this._botStepAlt; return; }
    const t = this.ctx.currentTime;
    this.toneAt(t, this._botStepAlt ? 62 : 70, 0.10, 'triangle', vol * 1.7, 34);
    this.noiseHit(t, 0.06, this._botStepAlt ? 480 : 540, 0.8, vol * 0.9, 200);
    this._botStepAlt = !this._botStepAlt;
  },
  whizz(vol) {   // near-miss bullet crack: recorded 'whizz' sample if present, else a synth supersonic snap — a very short high bandpass noise burst sweeping down
    if (!this.ctx) return;
    if (this.playSample('whizz', vol)) return;
    const t = this.ctx.currentTime;
    this.noiseHit(t, 0.09, 3400, 2.2, vol, 850);
    this.noiseHit(t + 0.02, 0.05, 1900, 2.0, vol * 0.5, 700);
  },
  _panNode(pan) {   // layer 14: a stereo panner aimed at a sound's source; falls back to plain output where the API is missing
    if (!this.ctx || typeof this.ctx.createStereoPanner !== 'function') return this.ctx ? this.ctx.destination : null;
    const p = this.ctx.createStereoPanner();
    p.pan.value = Math.max(-1, Math.min(1, pan || 0));
    p.connect(this.ctx.destination);
    return p;
  },
  playSamplePan(name, gain = 0.8, rate = 1, pan = 0) {   // playSample through a panner: same fail-soft contract (false = no sample, caller synths)
    const buf = this.samples[name];
    if (!buf || !this.ctx) return false;
    const src = this.ctx.createBufferSource();
    src.buffer = buf; src.playbackRate.value = rate;
    const g = this.ctx.createGain(); g.gain.value = gain;
    src.connect(g).connect(this._panNode(pan));
    src.start();
    return true;
  },
  botShoot(role, dist, pan) {   // layer 14: an enemy shot with the role's voice — recorded 'enemy-smg'/'enemy-rifle' if present, else a synth crack + thump through the role's filter (FIRE_ID); distance-faded, stereo-panned toward the shooter so incoming fire localises by ear
    if (!this.ctx) return;
    const f = FIRE_ID[role] || FIRE_ID.flank;
    const vol = ENEMY_SND_VOL * Math.max(0, 1 - dist / ENEMY_SND_RANGE);
    if (vol <= 0.01) return;
    if (this.playSamplePan(f.sample, vol, f.rate * (0.94 + Math.random() * 0.12), pan)) return;
    const t = this.ctx.currentTime, out = this._panNode(pan);
    if (!this._noiseBuf) {
      const len = Math.floor(this.ctx.sampleRate * 0.3);
      this._noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const d = this._noiseBuf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    }
    const src = this.ctx.createBufferSource(); src.buffer = this._noiseBuf; src.loop = true;
    const flt = this.ctx.createBiquadFilter(); flt.type = 'lowpass'; flt.frequency.value = f.lp;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.11);
    src.connect(flt).connect(g).connect(out);
    src.start(t); src.stop(t + 0.13);
    const o = this.ctx.createOscillator(); o.type = 'triangle';
    o.frequency.setValueAtTime(f.thump, t);
    o.frequency.exponentialRampToValueAtTime(45, t + 0.09);
    const og = this.ctx.createGain();
    og.gain.setValueAtTime(vol * 0.7, t);
    og.gain.exponentialRampToValueAtTime(0.001, t + 0.1);
    o.connect(og).connect(out);
    o.start(t); o.stop(t + 0.11);
  },
  countTick(isGo) {   // countdown step: recorded 'count-go'/'count-tick' sample if present, else a clean sine blip — GO is higher, louder and longer than a tick
    if (!this.ctx) return;
    if (this.playSample(isGo ? 'count-go' : 'count-tick', isGo ? COUNT_GO_VOL : COUNT_TICK_VOL)) return;
    this.toneAt(this.ctx.currentTime, isGo ? COUNT_GO_HZ : COUNT_TICK_HZ,
      (isGo ? COUNT_GO_MS : COUNT_TICK_MS) / 1000, 'sine', isGo ? COUNT_GO_VOL : COUNT_TICK_VOL);
  },
  land(fallSpeed) {   // landing thud: recorded 'land' sample if present, else a synth boot/gear thud — a low sine drop + a short low noise scuff; volume from landVolFor(fallSpeed)
    if (!this.ctx) return;
    const vol = landVolFor(fallSpeed);
    if (vol <= 0) return;
    if (this.playSample('land', vol)) return;
    const t = this.ctx.currentTime;
    this.toneAt(t, 88, 0.14, 'sine', vol, 38);
    this.noiseHit(t, 0.08, 380, 0.8, vol * 0.7, 140);
  },
  casingTick() {   // spent casing hitting the floor: recorded 'casing' sample if present, else a synth metallic ping — a very short high bandpass tick + a fainter second contact just after
    if (!this.ctx) return;
    if (this.playSample('casing', CASING_TICK_VOL)) return;
    const t = this.ctx.currentTime;
    this.noiseHit(t, 0.03, 3900, 2.6, CASING_TICK_VOL);
    this.noiseHit(t + 0.028, 0.02, 2900, 2.6, CASING_TICK_VOL * 0.55);
  },
  gunClatter(vol) {   // layer 16: a dropped rifle hitting the ground — recorded 'gun-clatter' sample if present, else a synth clatter: a low polymer thock + two bright metal contacts, the second as it settles
    if (!this.ctx || vol <= 0) return;
    if (this.playSample('gun-clatter', vol)) return;
    const t = this.ctx.currentTime;
    this.toneAt(t, 150, 0.09, 'triangle', vol * 0.9, 80);
    this.noiseHit(t, 0.05, 1500, 1.4, vol * 0.8, 700);
    this.noiseHit(t + 0.055, 0.04, 2300, 2.2, vol * 0.5, 1200);
  },
  _impT: 0,
  impact(kind, vol) {   // layer 8: per-material bullet impact — recorded 'impact-<kind>' sample if present, else a small synth recipe per material; global cooldown so full-auto doesn't stack thuds; deliberately quiet (the VISUAL carries the read)
    if (!this.ctx || vol <= 0) return;
    const nowMs = Date.now();
    if (nowMs - this._impT < IMPACT_SND_COOLDOWN_MS) return;
    this._impT = nowMs;
    if (this.playSample('impact-' + kind, vol)) return;
    const t = this.ctx.currentTime;
    if (kind === 'metal') {          // ping: two bright partials + a tick of noise
      this.toneAt(t, 2350, 0.09, 'sine', vol * 0.8, 1900);
      this.toneAt(t, 3170, 0.06, 'sine', vol * 0.45, 2600);
      this.noiseHit(t, 0.03, 3200, 2.4, vol * 0.6);
    } else if (kind === 'wood') {    // knock: low triangle thump + a short crack
      this.toneAt(t, 205, 0.07, 'triangle', vol * 1.1, 120);
      this.noiseHit(t, 0.05, 750, 1.1, vol * 0.7, 300);
    } else if (kind === 'dirt') {    // soft thud: one low noise bloom
      this.noiseHit(t, 0.09, 300, 0.8, vol, 130);
    } else if (kind === 'fabric') {  // muffled pat
      this.noiseHit(t, 0.06, 520, 0.9, vol * 0.8, 220);
    } else {                         // stone: gritty snap + a low settle
      this.noiseHit(t, 0.05, 1350, 1.1, vol * 0.8, 500);
      this.toneAt(t, 150, 0.06, 'sine', vol * 0.7, 80);
    }
  },
  ricochet() {   // layer 8: a round skipping off metal — recorded 'ricochet' sample if present, else a descending synth zip
    if (!this.ctx) return;
    if (this.playSample('ricochet', 0.16)) return;
    this.noiseHit(this.ctx.currentTime, 0.14, 2600, 2.6, 0.13, 640);
  },
  heartbeat(hp) {   // low-health heartbeat: recorded 'heartbeat' sample if present, else a synth lub-dub (two low thumps, second softer + later); volume from heartVolFor(hp)
    if (!this.ctx) return;
    const vol = heartVolFor(hp);
    if (this.playSample('heartbeat', vol)) return;
    const t = this.ctx.currentTime;
    this.toneAt(t, 74, 0.13, 'sine', vol, 38);          // lub
    this.toneAt(t + 0.17, 64, 0.11, 'sine', vol * 0.65, 34);  // dub
  },
  // --- ambience bed: wind loop (+ Temple birds); see AMB_* constants ---
  _amb: null,
  ambStart(withBirds) {
    if (!this.ctx || this._amb) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(AMB_VOL, t + 1.2);   // fade in, never a click
    gain.connect(ctx.destination);
    const amb = { gain, nodes: [], timer: null, withBirds: !!withBirds };
    const buf = this.samples['ambience'];
    if (buf) {   // recorded loop takes over the wind bed
      const src = ctx.createBufferSource(); src.buffer = buf; src.loop = true;
      src.connect(gain); src.start(t); amb.nodes.push(src);
    } else {     // synth wind: looped noise through a breathing lowpass
      if (!this._noiseBuf) {
        const len = Math.floor(ctx.sampleRate * 0.3);
        this._noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
        const d = this._noiseBuf.getChannelData(0);
        for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      }
      const src = ctx.createBufferSource(); src.buffer = this._noiseBuf; src.loop = true;
      const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = AMB_WIND_HZ; f.Q.value = 0.4;
      const lfo = ctx.createOscillator(); lfo.frequency.value = 0.13;   // ~8 s breath
      const lfoF = ctx.createGain(); lfoF.gain.value = 160;
      lfo.connect(lfoF); lfoF.connect(f.frequency);
      const lfoG = ctx.createGain(); lfoG.gain.value = AMB_VOL * 0.35;
      const lfo2 = ctx.createOscillator(); lfo2.frequency.value = 0.07;
      lfo2.connect(lfoG); lfoG.connect(gain.gain);
      src.connect(f); f.connect(gain); src.start(t); lfo.start(t); lfo2.start(t);
      amb.nodes.push(src, lfo, lfo2);
    }
    this._amb = amb;
    if (amb.withBirds) this._ambBird();
  },
  _ambBird() {   // one distant chirp (2-3 descending sine notes), then re-arm at a random gap
    const amb = this._amb; if (!amb) return;
    const gap = AMB_BIRD_MIN_S + Math.random() * (AMB_BIRD_MAX_S - AMB_BIRD_MIN_S);
    amb.timer = setTimeout(() => {
      if (this._amb !== amb || !this.ctx) return;
      if (typeof gameState !== 'undefined' && gameState === 'paused') { this._ambBird(); return; }   // no chirps over the pause menu
      const t = this.ctx.currentTime, base = 2300 + Math.random() * 900, notes = 2 + (Math.random() < 0.5 ? 1 : 0);
      for (let i = 0; i < notes; i++)
        this.toneAt(t + i * 0.14, base * (1 - i * 0.12), 0.09, 'sine', AMB_BIRD_VOL, base * (0.82 - i * 0.1));
      this._ambBird();
    }, gap * 1000);
  },
  ambDuck(paused) {
    if (!this._amb || !this.ctx) return;
    const t = this.ctx.currentTime;
    this._amb.gain.gain.cancelScheduledValues(t);
    this._amb.gain.gain.setTargetAtTime(paused ? AMB_VOL_PAUSED : AMB_VOL, t, 0.25);
  },
  ambStop() {
    const amb = this._amb; if (!amb) return;
    this._amb = null;
    if (amb.timer) clearTimeout(amb.timer);
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    amb.gain.gain.cancelScheduledValues(t);
    amb.gain.gain.setTargetAtTime(0.0001, t, 0.3);   // fade, then stop nodes once quiet
    const nodes = amb.nodes;
    setTimeout(() => { for (const n of nodes) { try { n.stop(); } catch (e) {} } try { amb.gain.disconnect(); } catch (e) {} }, 900);
  },
  slide() {   // slide: recorded sample if a 'slide' file ever lands in assets/audio, else a long noise sweep down (boots on concrete)
    if (!this.ctx) return;
    if (this.playSample('slide', 0.5)) return;
    this.noiseHit(this.ctx.currentTime, 0.45, 900, 0.8, 0.22, 240);
  },
  pickup() {   // shield pad pickup: recorded 'pickup' sample if present, else a bright two-tone chirp up
    if (!this.ctx) return;
    if (this.playSample('pickup', 0.6)) return;
    const t = this.ctx.currentTime;
    this.toneAt(t, 660, 0.09, 'sine', 0.2);
    this.toneAt(t + 0.07, 990, 0.12, 'sine', 0.2);
  },
  glass() {   // glass shatter: recorded 'glass' sample if present, else a cluster of short high noise bursts (falling shards)
    if (!this.ctx) return;
    if (this.playSample('glass', 0.7)) return;
    const t = this.ctx.currentTime;
    this.noiseHit(t, 0.06, 3200, 2.5, 0.3);
    this.noiseHit(t + 0.03, 0.05, 2600, 2.5, 0.22);
    this.noiseHit(t + 0.08, 0.07, 2100, 2.5, 0.16, 1200);
    this.blip(1900, 0.05, 'triangle', 0.1, 900);
  },
  crateBreak() {   // crate destruction: recorded 'crate' sample if present, else a low wood thud + splinter crack
    if (!this.ctx) return;
    if (this.playSample('crate', 0.7)) return;
    const t = this.ctx.currentTime;
    this.toneAt(t, 88, 0.16, 'triangle', 0.4, 45);
    this.noiseHit(t, 0.09, 420, 0.9, 0.3, 160);
    this.noiseHit(t + 0.05, 0.06, 700, 1.1, 0.18, 240);
  },
  empty() {
    if (this.playSample('dry-fire', 0.55)) return;
    this.blip(1800, 0.04, 'square', 0.09); this.blip(1200, 0.03, 'square', 0.05);
  },
  // --- recorded samples (CC0): fetched + decoded once, fail-soft ---
  samples: {},
  _samplesStarted: false,
  loadSamples() {
    if (this._samplesStarted || !this.ctx) return;
    this._samplesStarted = true;
    for (const name of ['rifle-shot', 'pistol-shot', 'rifle-reload', 'pistol-reload', 'dry-fire', 'knife-whoosh', 'slide', 'pickup', 'glass', 'crate', 'footstep', 'ambience', 'heartbeat', 'whizz', 'count-tick', 'count-go', 'land', 'casing', 'gun-clatter', 'bot-footstep', 'hitmarker', 'kill-confirm', 'impact-stone', 'impact-wood', 'impact-metal', 'impact-dirt', 'impact-fabric', 'ricochet', 'enemy-smg', 'enemy-rifle'])
      this._loadSample(name);
  },
  async _loadSample(name) {
    for (const ext of ['mp3', 'wav']) {
      try {
        const res = await fetch(`assets/audio/${name}.${ext}`);
        if (!res.ok) continue;
        this.samples[name] = await this.ctx.decodeAudioData(await res.arrayBuffer());
        console.log(`[audio] sample loaded: ${name}.${ext}`);
        return;
      } catch (e) { /* missing/undecodable: the synth fallback covers it */ }
    }
  },
  playSample(name, gain = 0.8, rate = 1) {
    const buf = this.samples[name];
    if (!buf || !this.ctx) return false;
    const src = this.ctx.createBufferSource();
    src.buffer = buf; src.playbackRate.value = rate;
    const g = this.ctx.createGain(); g.gain.value = gain;
    src.connect(g).connect(this.ctx.destination);
    src.start();
    return true;
  },
};

/* ====================== procedural textures ========================= */
// Every texture in the game is drawn here with canvas 2D: noise speckles,
// planks, concrete stains, camo blobs, painted markings. Cheap, tiny, and
// it means the project ships zero image assets.
function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h || w;
  return [c, c.getContext('2d')];
}
function toTex(canvas, rx, ry) {
  const t = new THREE.CanvasTexture(canvas);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  if (rx) t.repeat.set(rx, ry);
  t.colorSpace = THREE.SRGBColorSpace;   // colour maps live in sRGB
  t.anisotropy = 8;
  return t;
}
function speckle(g, w, h, n, alpha) {
  for (let i = 0; i < n; i++) {
    const v = Math.random();
    g.fillStyle = v < 0.5 ? `rgba(0,0,0,${alpha})` : `rgba(255,255,255,${alpha * 0.8})`;
    g.fillRect(Math.random() * w, Math.random() * h, 1.6, 1.6);
  }
}
function cracks(g, w, h, n, alpha) {
  g.strokeStyle = `rgba(20,18,14,${alpha})`; g.lineWidth = 1.2;
  for (let i = 0; i < n; i++) {
    let x = Math.random() * w, y = Math.random() * h;
    g.beginPath(); g.moveTo(x, y);
    for (let s = 0; s < 5; s++) { x += (Math.random() - 0.5) * 42; y += (Math.random() - 0.5) * 42; g.lineTo(x, y); }
    g.stroke();
  }
}

// --- ground: worn asphalt/dirt with patches, cracks, faded paint ---
const groundTex = (() => {
  const [c, g] = makeCanvas(512);
  g.fillStyle = '#6e685a'; g.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 16; i++) {                       // soft tonal patches
    g.fillStyle = Math.random() < 0.5 ? 'rgba(0,0,0,0.13)' : 'rgba(255,246,220,0.07)';
    g.beginPath();
    g.ellipse(Math.random() * 512, Math.random() * 512, 40 + Math.random() * 110, 30 + Math.random() * 80, Math.random() * 3, 0, 7);
    g.fill();
  }
  speckle(g, 512, 512, 5200, 0.16);
  cracks(g, 512, 512, 9, 0.28);
  g.fillStyle = 'rgba(232,232,222,0.15)'; g.fillRect(0, 250, 512, 7);      // faded white line
  g.fillStyle = 'rgba(226,178,60,0.13)'; g.fillRect(300, 0, 6, 190);       // faded yellow line
  speckle(g, 512, 512, 900, 0.2);                      // wear over the paint
  return toTex(c, 5, 5);
})();

// --- sky: vertical gradient, warm at the horizon ---
const skyTex = (() => {
  const [c, g] = makeCanvas(16, 512);
  const grad = g.createLinearGradient(0, 0, 0, 512);
  grad.addColorStop(0.0, '#5d84a6');
  grad.addColorStop(0.45, '#93b4c6');
  grad.addColorStop(0.72, '#c9bfa5');
  grad.addColorStop(0.9, '#e6c69c');
  grad.addColorStop(1.0, '#eccfa5');
  g.fillStyle = grad; g.fillRect(0, 0, 16, 512);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
})();

// --- wooden crate: planks + frame beams + nails ---
const woodTex = (() => {
  const [c, g] = makeCanvas(256);
  g.fillStyle = '#8f7350'; g.fillRect(0, 0, 256, 256);
  for (let row = 0; row < 4; row++) {
    const y = row * 64, shade = (Math.random() - 0.5) * 22;
    g.fillStyle = `rgba(${120 + shade},${95 + shade * 0.8},${58 + shade * 0.6},0.35)`;
    g.fillRect(0, y, 256, 64);
    for (let i = 0; i < 22; i++) {                     // grain streaks
      g.strokeStyle = `rgba(70,52,28,${0.08 + Math.random() * 0.1})`;
      g.lineWidth = 1 + Math.random();
      const gy = y + 6 + Math.random() * 52;
      g.beginPath(); g.moveTo(0, gy);
      g.quadraticCurveTo(128, gy + (Math.random() - 0.5) * 7, 256, gy);
      g.stroke();
    }
    g.fillStyle = '#5d4830'; g.fillRect(0, y, 256, 3);  // plank gap
    g.fillRect(((row % 2) * 128 + 64) % 256, y, 3, 64); // butt joint
  }
  g.strokeStyle = '#77572f'; g.lineWidth = 26; g.strokeRect(13, 13, 230, 230);  // frame
  g.strokeStyle = 'rgba(0,0,0,0.3)'; g.lineWidth = 2; g.strokeRect(27, 27, 202, 202);
  g.fillStyle = '#3d2f1e';
  for (const [nx, ny] of [[26, 26], [230, 26], [26, 230], [230, 230]]) {
    g.beginPath(); g.arc(nx, ny, 3.4, 0, 7); g.fill();
  }
  speckle(g, 256, 256, 500, 0.1);
  return toTex(c);
})();

// --- concrete: form lines, streak stains, grime at the base ---
function concreteCanvas() {
  const [c, g] = makeCanvas(256);
  g.fillStyle = '#8f8f89'; g.fillRect(0, 0, 256, 256);
  speckle(g, 256, 256, 3400, 0.13);
  for (let i = 0; i < 12; i++) {                       // rain streaks
    const x = Math.random() * 256;
    const grad = g.createLinearGradient(x, 0, x + 9, 0);
    grad.addColorStop(0, 'rgba(40,38,32,0)');
    grad.addColorStop(0.5, 'rgba(40,38,32,0.1)');
    grad.addColorStop(1, 'rgba(40,38,32,0)');
    g.fillStyle = grad; g.fillRect(x, 0, 9, 256);
  }
  g.fillStyle = 'rgba(0,0,0,0.16)'; g.fillRect(0, 84, 256, 2); g.fillRect(0, 170, 256, 2);
  const base = g.createLinearGradient(0, 190, 0, 256);
  base.addColorStop(0, 'rgba(30,28,22,0)'); base.addColorStop(1, 'rgba(30,28,22,0.3)');
  g.fillStyle = base; g.fillRect(0, 190, 256, 66);
  cracks(g, 256, 256, 4, 0.2);
  return c;
}
const concreteTex = toTex(concreteCanvas());
const concreteTexWide = toTex(concreteCanvas(), 7, 1);   // boundary walls stretch it

// --- camo netting / tarp: olive blobs ---
const camoTex = (() => {
  const [c, g] = makeCanvas(256);
  g.fillStyle = '#66683f'; g.fillRect(0, 0, 256, 256);
  const cols = ['#565a34', '#757350', '#484a2e', '#83805c'];
  for (let i = 0; i < 48; i++) {
    g.fillStyle = cols[i % cols.length];
    g.save();
    g.translate(Math.random() * 256, Math.random() * 256);
    g.rotate(Math.random() * 3); g.scale(1, 0.45 + Math.random() * 0.3);
    g.beginPath(); g.arc(0, 0, 14 + Math.random() * 26, 0, 7); g.fill();
    g.restore();
  }
  speckle(g, 256, 256, 700, 0.1);
  return toTex(c);
})();

// --- building wall: window grid + door, drawn on one canvas ---
const buildingTex = (() => {
  const [c, g] = makeCanvas(512);
  g.fillStyle = '#7d7a72'; g.fillRect(0, 0, 512, 512);
  speckle(g, 512, 512, 4200, 0.11);
  for (let r = 0; r < 3; r++) for (let col = 0; col < 4; col++) {
    const x = 40 + col * 118, y = 46 + r * 128, w = 64, h = 84;
    const broken = Math.random() < 0.25;
    g.fillStyle = broken ? '#14181a' : '#232a2e'; g.fillRect(x, y, w, h);
    if (!broken) { g.fillStyle = 'rgba(150,180,190,0.22)'; g.fillRect(x, y, w, h * 0.42); }
    else { g.strokeStyle = 'rgba(200,210,215,0.35)'; g.lineWidth = 1;
      g.beginPath(); g.moveTo(x + 8, y + 10); g.lineTo(x + w - 12, y + h - 14);
      g.moveTo(x + w - 8, y + 16); g.lineTo(x + 14, y + h - 8); g.stroke(); }
    g.fillStyle = 'rgba(0,0,0,0.28)'; g.fillRect(x - 3, y + h, w + 6, 6);         // sill
    g.fillStyle = 'rgba(35,32,26,0.12)'; g.fillRect(x, y + h + 6, w, 26);          // grime drip
  }
  g.fillStyle = '#2e2a24'; g.fillRect(216, 392, 80, 120);                          // door
  g.strokeStyle = 'rgba(0,0,0,0.4)'; g.lineWidth = 4; g.strokeRect(216, 392, 80, 120);
  g.fillStyle = 'rgba(0,0,0,0.3)'; g.fillRect(0, 472, 512, 40);                    // base band
  return toTex(c);
})();

// --- barrel: painted steel with rust bands (two colour variants) ---
function barrelCanvas(base) {
  const [c, g] = makeCanvas(128, 256);
  g.fillStyle = base; g.fillRect(0, 0, 128, 256);
  speckle(g, 128, 256, 650, 0.16);
  g.fillStyle = 'rgba(0,0,0,0.3)'; g.fillRect(0, 58, 128, 13); g.fillRect(0, 182, 128, 13);
  g.fillStyle = 'rgba(255,255,255,0.1)'; g.fillRect(0, 6, 128, 5);
  for (let i = 0; i < 16; i++) {                       // rust streaks
    g.fillStyle = `rgba(74,42,20,${0.12 + Math.random() * 0.2})`;
    const x = Math.random() * 128;
    g.fillRect(x, Math.random() * 90, 2.4, 50 + Math.random() * 120);
  }
  return c;
}
const barrelTexOlive = toTex(barrelCanvas('#5a6136'));
const barrelTexRust = toTex(barrelCanvas('#77502f'));

// --- Hesco barrier: sand fill behind a wire-mesh grid ---
const hescoTex = (() => {
  const [c, g] = makeCanvas(256);
  g.fillStyle = '#a08c62'; g.fillRect(0, 0, 256, 256);
  speckle(g, 256, 256, 2600, 0.15);
  g.strokeStyle = 'rgba(80,66,44,0.55)'; g.lineWidth = 3;
  for (let i = 0; i <= 256; i += 32) {
    g.beginPath(); g.moveTo(i, 0); g.lineTo(i, 256); g.stroke();
    g.beginPath(); g.moveTo(0, i); g.lineTo(256, i); g.stroke();
  }
  g.strokeStyle = 'rgba(80,66,44,0.22)'; g.lineWidth = 1;
  for (let i = 16; i < 256; i += 32) {
    g.beginPath(); g.moveTo(i, 0); g.lineTo(i, 256); g.stroke();
    g.beginPath(); g.moveTo(0, i); g.lineTo(256, i); g.stroke();
  }
  return toTex(c);
})();

// --- ground decals: a worn painted circle + oil stains ---
const circleDecalTex = (() => {
  const [c, g] = makeCanvas(256);
  g.clearRect(0, 0, 256, 256);
  g.strokeStyle = 'rgba(236,230,212,0.5)'; g.lineWidth = 10;
  g.beginPath(); g.arc(128, 128, 108, 0, 7); g.stroke();
  g.strokeStyle = 'rgba(236,230,212,0.32)'; g.lineWidth = 4;
  g.beginPath(); g.arc(128, 128, 68, 0, 7); g.stroke();
  g.fillStyle = 'rgba(236,230,212,0.4)';
  g.beginPath(); g.arc(128, 128, 7, 0, 7); g.fill();
  g.globalCompositeOperation = 'destination-out';      // wear: punch holes in the paint
  for (let i = 0; i < 260; i++) g.fillRect(Math.random() * 256, Math.random() * 256, 5, 3);
  g.globalCompositeOperation = 'source-over';
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
})();
const stainTex = (() => {
  const [c, g] = makeCanvas(128);
  const grad = g.createRadialGradient(64, 64, 4, 64, 64, 62);
  grad.addColorStop(0, 'rgba(12,10,8,0.55)');
  grad.addColorStop(0.7, 'rgba(12,10,8,0.28)');
  grad.addColorStop(1, 'rgba(12,10,8,0)');
  g.fillStyle = grad; g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  return t;
})();

/* ============================== scene =============================== */
const scene = new THREE.Scene();
scene.background = skyTex;                              // gradient sky (HDRI fallback)
// Warm haze for depth (Layer 2): colour matched to the HDRI horizon
// so distance melts into the sunset instead of clipping against it.
scene.fog = new THREE.Fog(FOG_COLOR, FOG_NEAR, FOG_FAR);

/* Menu scene (follow-up, Nov 22): the HOME screen gets its own
   backdrop — a dedicated THREE.Scene with a temple-at-dusk
   silhouette diorama, NOT the training arena behind a menu. It
   shares the game's Qwantani HDRI (assigned in the loader callback
   below) so the two worlds match. See buildMenuBackdrop(). */
const menuScene = new THREE.Scene();
menuScene.background = skyTex;
menuScene.fog = new THREE.Fog(0x2e1f14, 15, 58);        // low warm fog for depth
const menuCamera = new THREE.PerspectiveCamera(55, innerWidth / innerHeight, 0.1, 260);

const camera = new THREE.PerspectiveCamera(75, innerWidth / innerHeight, 0.1, 220);

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(innerWidth, innerHeight);
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;     // filmic colour grade
renderer.toneMappingExposure = EXPOSURE;
document.getElementById('game-canvas').appendChild(renderer.domElement);

/* Bloom composer (see BLOOM_* knobs up top). Built async; until —
   and unless — it is ready, renderFrame() below is exactly the old
   renderer.render call. One composer serves both scenes: the
   RenderPass scene/camera are swapped per renderFrame call. */
let bloomComposer = null, bloomRenderPass = null;
async function initBloom() {
  if (!BLOOM_ENABLED) return;
  try {
    const [{ EffectComposer }, { RenderPass }, { UnrealBloomPass }, { OutputPass }] =
      await Promise.all([
        import('three/addons/postprocessing/EffectComposer.js'),
        import('three/addons/postprocessing/RenderPass.js'),
        import('three/addons/postprocessing/UnrealBloomPass.js'),
        import('three/addons/postprocessing/OutputPass.js'),
      ]);
    if (!EffectComposer || !RenderPass || !UnrealBloomPass || !OutputPass) {
      console.warn('[bloom] a postprocessing module was empty — direct rendering kept');
      return;
    }
    bloomRenderPass = new RenderPass(scene, camera);
    const bloomPass = new UnrealBloomPass(
      new THREE.Vector2(innerWidth, innerHeight),
      BLOOM_STRENGTH, BLOOM_RADIUS, BLOOM_THRESHOLD);
    bloomComposer = new EffectComposer(renderer);
    bloomComposer.setPixelRatio(Math.min(devicePixelRatio, 2));
    bloomComposer.setSize(innerWidth, innerHeight);
    bloomComposer.addPass(bloomRenderPass);
    bloomComposer.addPass(bloomPass);
    bloomComposer.addPass(new OutputPass());
    applyQualityRung(quality.rung);   // layer 13: sync the composer with wherever the ladder already is
  } catch (e) {
    console.warn('[bloom] unavailable — direct rendering kept:', e);
    bloomComposer = null; bloomRenderPass = null;
  }
}
initBloom();
function renderFrame(s, c) {
  // Layer 13: at the ladder's lower rungs the shadow map re-renders
  // on a cadence instead of every frame (autoUpdate is off there).
  if (qualityShadowEvery > 1) {
    qualityShadowTick++;
    if (qualityShadowTick % qualityShadowEvery === 0) renderer.shadowMap.needsUpdate = true;
  }
  if (bloomComposer && bloomRenderPass && qualityBloom) {
    bloomRenderPass.scene = s;
    bloomRenderPass.camera = c;
    bloomComposer.render();
  } else {
    renderer.render(s, c);
  }
}

/* --- Adaptive quality: live state + rung application (Layer 13).
   The decision core lives with the QUALITY_* knobs up top; this is
   the part that touches the renderer. applyQualityRung is only
   ever called after the whole module has loaded (frame loop,
   bloom-init sync, console handle), so the later-declared sun /
   moteClouds it reaches for are always live by then. --- */
const quality = qualityNewState();
function applyQualityRung(n, avgMs) {
  const r = QUALITY_RUNGS[n];
  if (!r) return;
  qualityBloom = r.bloom;
  qualityMoteDensity = r.motes;
  qualityBurstDensity = r.bursts;
  qualityShadowEvery = r.shadowEvery;
  qualityFireMode = r.fire;
  const pr = Math.min(devicePixelRatio || 1, r.pr);
  renderer.setPixelRatio(pr);
  renderer.setSize(innerWidth, innerHeight);
  if (bloomComposer) { bloomComposer.setPixelRatio(pr); bloomComposer.setSize(innerWidth, innerHeight); }
  if (sun.shadow.mapSize.x !== r.shadow) {
    sun.shadow.mapSize.set(r.shadow, r.shadow);
    if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; }   // force realloc at the new size
  }
  renderer.shadowMap.autoUpdate = r.shadowEvery <= 1;
  renderer.shadowMap.needsUpdate = true;
  for (const c of moteClouds) c.pts.geometry.setDrawRange(0, Math.floor(c.n * r.motes));
  console.info('[quality] rung ' + n + ' (' + r.name + ')' + (avgMs ? ' — window avg frame ' + avgMs.toFixed(1) + ' ms' : ''));
}
function qualityTick(ms) { qualitySample(quality, ms, applyQualityRung); }
// Console handle: read the rung, or force one (auto-scaling keeps
// running afterwards, with its usual dwell/vote rules).
window.__quality = {
  rung: () => quality.rung,
  step: (n) => {
    const t = Math.max(0, Math.min(QUALITY_RUNGS.length - 1, n | 0));
    quality.rung = t; quality.bad = 0; quality.good = 0;
    applyQualityRung(t);
  },
};

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  menuCamera.aspect = innerWidth / innerHeight;
  menuCamera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
  if (bloomComposer) bloomComposer.setSize(innerWidth, innerHeight);
});

// Dusk sun + sky/ground bounce light (Layer 2 — see LIGHT knobs up top)
const hemi = new THREE.HemisphereLight(HEMI_SKY, HEMI_GROUND, HEMI_INTENSITY);
scene.add(hemi);
const sun = new THREE.DirectionalLight(SUN_COLOR, SUN_INTENSITY);
sun.position.set(SUN_POS[0], SUN_POS[1], SUN_POS[2]);
sun.castShadow = true;
sun.shadow.camera.left = -42; sun.shadow.camera.right = 42;
sun.shadow.camera.top = 42; sun.shadow.camera.bottom = -42;
sun.shadow.camera.far = 120;
sun.shadow.bias = SUN_BIAS;
sun.shadow.normalBias = SUN_NORMAL_BIAS;   // cleaner shadow edges on PBR surfaces (realism pass 2)
sun.shadow.mapSize.set(2048, 2048);
scene.add(sun);
// Warm bounce fill: sunset light bouncing off the ground and walls
// back into the shadow sides. No shadow map (the sun owns shadows);
// this just keeps shade amber and readable instead of dead gray.
const bounce = new THREE.DirectionalLight(BOUNCE_COLOR, BOUNCE_INTENSITY);
bounce.position.set(BOUNCE_POS[0], BOUNCE_POS[1], BOUNCE_POS[2]);
scene.add(bounce);

// --- real sky: Qwantani sunset HDRI (Poly Haven, CC0) ---
// One photo does two jobs: it is the visible sky (scene.background) and
// the light source for every PBR material (scene.environment), so metal,
// plastic and concrete all pick up real sunset reflections. The gradient
// sky stays as the fallback if the file is missing.
new RGBELoader().load('assets/hdri/qwantani_sunset_puresky_2k.hdr', tex => {
  tex.mapping = THREE.EquirectangularReflectionMapping;
  scene.background = tex;
  scene.environment = tex;
  scene.backgroundIntensity = SKY_INTENSITY;
  menuScene.background = tex;      // the home backdrop lives in the same world
  menuScene.environment = tex;
  menuScene.backgroundIntensity = SKY_INTENSITY;
  hemi.intensity = HEMI_HDRI_INTENSITY;   // the HDRI now does most of the ambient work
}, undefined, () => console.warn('[sky] HDRI not found — keeping gradient sky'));

/* --- the menu diorama: a temple at dusk, built from silhouette
   boxes. One flat near-black basic material for everything — the
   shapes read against the sunset HDRI, which is the whole point.
   Wide steps climb to a columned platform; two broken pillars
   flank the approach; embers drift up through the fog. Cheap by
   design: ~25 boxes + one Points cloud, no lights, no shadows. */
const menuEmbers = { pts: null, base: null, phase: null };
const menuGlow = { flick: [] };   // Layer 10: brazier/door glow sprites { s, ph, base, op }
{
  const sil = new THREE.MeshBasicMaterial({ color: 0x17110b });
  const silFar = new THREE.MeshBasicMaterial({ color: 0x241a10 });
  const box = (mat, w, h, d, x, y, z) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    menuScene.add(m);
    return m;
  };
  // Ground sheet the temple stands on.
  const gnd = new THREE.Mesh(new THREE.PlaneGeometry(160, 160), new THREE.MeshBasicMaterial({ color: 0x120d08 }));
  gnd.rotation.x = -Math.PI / 2;
  menuScene.add(gnd);
  // Wide steps climbing from the approach to the platform (top 2.25).
  for (let i = 0; i < 5; i++) {
    const h = 0.45 * (i + 1);
    box(sil, 17 - i * 0.7, h, 1.7, 0, h / 2, -12.6 - i * 1.55);
  }
  // Platform + sanctum block + roof tiers.
  box(sil, 19, 2.25, 11, 0, 1.125, -21.5);
  box(sil, 11, 3.1, 1.2, 0, 2.25 + 1.55, -24.6);            // back wall of the sanctum
  box(sil, 13, 0.6, 7, 0, 2.25 + 3.1 + 0.3, -22.6);         // lower roof slab
  box(sil, 5, 1.3, 3.4, 0, 2.25 + 3.1 + 0.6 + 0.65, -22.8); // crown block
  // Colonnade across the platform's front edge + its lintel.
  for (let i = 0; i < 6; i++) box(sil, 0.75, 3.4, 0.75, -7.5 + i * 3, 2.25 + 1.7, -17.6);
  box(sil, 17.5, 0.85, 1.7, 0, 2.25 + 3.4 + 0.42, -17.6);
  // Flanking pillars (one broken) + scattered ruin stubs.
  box(sil, 1.3, 5.6, 1.3, -10.8, 2.8, -13.5);
  box(silFar, 1.3, 3.1, 1.3, 10.8, 1.55, -13.5);            // the broken one
  box(silFar, 1.1, 1.1, 1.1, 10.8, 0.55, -11.2);            // its fallen capital
  box(sil, 0.9, 1.4, 0.9, -6.5, 0.7, -8.5);
  box(silFar, 0.9, 0.8, 0.9, 7.8, 0.4, -9.6);
  /* Layer 10 — first-impression pass: foreground pillars frame the
     shot (parallax against the camera drift), and warm glow sells
     "inhabited temple at dusk" — braziers flanking the colonnade
     and light spilling from the sanctum door. Glow = additive
     sprites on a soft radial sprite; flicker lives in
     updateMenuBackdrop. Still no scene lights, still cheap. */
  box(sil, 1.6, 7.5, 1.6, -9.3, 3.75, -1.0);              // foreground pillar L
  box(silFar, 1.6, 5.2, 1.6, 9.3, 2.6, -3.0);             // foreground pillar R (broken)
  box(silFar, 0.8, 0.5, 0.8, -6.8, 0.25, -5.5);           // foreground rubble stub
  const drum = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.55, 1.6, 10), sil);
  drum.rotation.z = Math.PI / 2; drum.position.set(6.2, 0.55, -4.2);
  menuScene.add(drum);                                   // fallen column drum, foreground
  const glowCv = document.createElement('canvas'); glowCv.width = glowCv.height = 128;
  const gx = glowCv.getContext('2d');
  const gg = gx.createRadialGradient(64, 64, 2, 64, 64, 64);
  gg.addColorStop(0, 'rgba(255,214,150,1)'); gg.addColorStop(0.35, 'rgba(255,160,70,0.55)');
  gg.addColorStop(1, 'rgba(255,120,40,0)');
  gx.fillStyle = gg; gx.fillRect(0, 0, 128, 128);
  const glowTex = new THREE.CanvasTexture(glowCv);
  const mkGlow = (x, y, z, scale, op) => {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({
      map: glowTex, color: 0xffa050, transparent: true, opacity: op,
      blending: THREE.AdditiveBlending, depthWrite: false }));
    s.position.set(x, y, z); s.scale.set(scale, scale, 1);
    menuScene.add(s);
    menuGlow.flick.push({ s, ph: Math.random() * 6.28, base: scale, op });
    return s;
  };
  for (const bx of [-5.6, 5.6]) {                        // braziers on the platform front
    box(sil, 0.5, 0.9, 0.5, bx, 2.25 + 0.45, -16.9);
    box(silFar, 0.68, 0.18, 0.68, bx, 2.25 + 0.99, -16.9);
    mkGlow(bx, 3.62, -16.9, 1.5, 0.8);
  }
  const doorGlow = new THREE.Mesh(new THREE.PlaneGeometry(3.4, 2.5),
    new THREE.MeshBasicMaterial({ map: glowTex, color: 0xff8f3f, transparent: true, opacity: 0.38, blending: THREE.AdditiveBlending, depthWrite: false }));
  doorGlow.position.set(0, 3.6, -23.9);
  menuScene.add(doorGlow);
  mkGlow(0, 3.8, -23.6, 3.6, 0.5);                       // sanctum door spill
  // Drifting embers: points rising slowly through the scene.
  const N = 140;
  const pos = new Float32Array(N * 3);
  menuEmbers.base = new Float32Array(N * 3);
  menuEmbers.phase = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    menuEmbers.base[i * 3] = (Math.random() - 0.5) * 34;
    menuEmbers.base[i * 3 + 1] = Math.random() * 7.5;
    menuEmbers.base[i * 3 + 2] = -4 - Math.random() * 22;
    menuEmbers.phase[i] = Math.random() * 6.28;
    pos.set(menuEmbers.base.subarray(i * 3, i * 3 + 3), i * 3);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  menuEmbers.pts = new THREE.Points(geo, new THREE.PointsMaterial({
    color: 0xffa050, size: 0.13, transparent: true, opacity: 0.75,
    blending: THREE.AdditiveBlending, depthWrite: false,
  }));
  menuEmbers.pts.frustumCulled = false;
  menuScene.add(menuEmbers.pts);
}
// Per-frame while on HOME: a very slow cinematic drift (a ±3.2 m
// lateral slide with a gentle height breath, ~2-minute cycle) and
// the embers rising/wrapping. Look target stays on the temple.
function updateMenuBackdrop(now) {
  const t = now * 0.001;
  // Layer 10: a slow push-in rides under the lateral drift (z eases
  // 7.5 -> 6.6 over a ~6-minute cycle) so the first screen breathes
  // toward the temple instead of only sliding past it.
  const push = 0.5 + 0.5 * Math.sin(t * 0.017 + 1.3);
  menuCamera.position.set(Math.sin(t * 0.045) * 3.2, 2.15 + Math.sin(t * 0.03) * 0.35, 7.5 - push * 0.9);
  menuCamera.lookAt(0, 3.6, -20);
  for (const f of menuGlow.flick) {                      // brazier/door flicker
    const w = 0.9 + 0.07 * Math.sin(t * 11 + f.ph) + 0.04 * Math.sin(t * 23 + f.ph * 1.7);
    f.s.scale.set(f.base * w, f.base * w, 1);
    f.s.material.opacity = f.op * (0.85 + 0.15 * Math.sin(t * 9 + f.ph));
  }
  if (menuEmbers.pts) {
    const p = menuEmbers.pts.geometry.attributes.position;
    const b = menuEmbers.base, ph = menuEmbers.phase;
    for (let i = 0; i < ph.length; i++) {
      p.setXYZ(i,
        b[i * 3] + Math.sin(t * 0.35 + ph[i]) * 0.7,
        (b[i * 3 + 1] + t * 0.22 * (0.6 + 0.4 * Math.sin(ph[i]))) % 7.5,
        b[i * 3 + 2]);
    }
    p.needsUpdate = true;
  }
}

// Ground — real PBR asphalt/road scan (ambientCG Road008C, CC0): colour +
// normal + roughness + AO maps, tiled. This is what kills the "flat
// plastic" look: light now breaks across real surface detail.
const roadMap = (file, srgb) => {
  const t = new THREE.TextureLoader().load('assets/packs/road008/' + file);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(7, 7);
  t.anisotropy = 8;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
};
const ground = new THREE.Mesh(
  new THREE.PlaneGeometry(ARENA, ARENA),
  new THREE.MeshStandardMaterial({
    map: roadMap('Road008C_2K-JPG_Color.jpg', true),
    normalMap: roadMap('Road008C_2K-JPG_NormalGL.jpg'),
    roughnessMap: roadMap('Road008C_2K-JPG_Roughness.jpg'),
    aoMap: roadMap('Road008C_2K-JPG_AmbientOcclusion.jpg'),
    normalScale: new THREE.Vector2(1.25, 1.25),
    roughness: 1, metalness: 0,
  })
);
ground.rotation.x = -Math.PI / 2;
ground.receiveShadow = true;
ground.userData.surface = 'stone';   // layer 8: Road008C asphalt answers as stone (chips + grey dust)
scene.add(ground);

// Flat painted decals on the ground (no collision, purely cosmetic).
// decalMeshes lets the map system hide them off their home map.
const decalMeshes = [];
function groundDecal(tex, size, x, z, opacity) {
  const m = new THREE.Mesh(
    new THREE.PlaneGeometry(size, size),
    new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity, depthWrite: false })
  );
  m.rotation.x = -Math.PI / 2;
  m.rotation.z = Math.random() * Math.PI;
  m.position.set(x, 0.012, z);
  m.renderOrder = 1;
  scene.add(m);
  decalMeshes.push(m);
}
groundDecal(circleDecalTex, 13, 2, -4, 0.9);
groundDecal(stainTex, 3.4, -13, -13, 1);
groundDecal(stainTex, 2.6, 15, 11, 1);
groundDecal(stainTex, 4.2, -4, 24, 1);

/* ================= PBR material library (ambientCG) =================
   Real scanned PBR sets (CC0, assets/packs/ambientcg/<SetId>/):
   Color + NormalGL + Roughness + AmbientOcclusion per set. This is
   the anti-"blocky" system: surfaces get real light response —
   mortar grooves shadow, stone grain catches the sun — instead of
   flat procedural paint. ONE call per surface: pbrMat(setId, rx, ry),
   rx/ry = texture tiles across the face.

   FAIL-SOFT LAW: a map is assigned only when its file actually
   loads. A missing set leaves a plain tinted standard material
   (that surface just looks like the old game), never a black box,
   and logs one [pbr] line per missing file so a playtest report
   names exactly what's absent. Source textures are cached per set;
   each material clones them so repeats stay independent. */
const PBR_DIR = 'assets/packs/ambientcg/';
const _pbrLoader = new THREE.TextureLoader();
const _pbrSets = {};   // setId -> { texs, pending, done }

function _pbrSet(setId) {
  if (_pbrSets[setId]) return _pbrSets[setId];
  const entry = { texs: {}, pending: [], done: false };
  _pbrSets[setId] = entry;
  const files = { map: 'Color', normalMap: 'NormalGL', roughnessMap: 'Roughness', aoMap: 'AmbientOcclusion' };
  let settled = 0;
  const settle = () => {
    if (++settled < 4) return;
    entry.done = true;
    for (const fn of entry.pending) fn();
    entry.pending.length = 0;
  };
  for (const [slot, suffix] of Object.entries(files)) {
    const file = `${setId}_2K-JPG_${suffix}.jpg`;
    _pbrLoader.load(PBR_DIR + setId + '/' + file,
      (t) => {
        t.wrapS = t.wrapT = THREE.RepeatWrapping;
        t.anisotropy = 8;
        if (slot === 'map') t.colorSpace = THREE.SRGBColorSpace;
        entry.texs[slot] = t;
        settle();
      },
      undefined,
      () => { console.log(`[pbr] missing ${setId}/${file}`); settle(); });
  }
  return entry;
}

// pbrMat('Bricks113A', 2, 2) — a MeshStandardMaterial skinned with
// the set's maps, tiled rx × ry. opts: { tint, normalScale }.
function pbrMat(setId, rx = 1, ry = 1, opts = {}) {
  const mat = new THREE.MeshStandardMaterial({
    color: opts.tint ?? 0xffffff, roughness: 1, metalness: 0,
  });
  if (opts.normalScale) mat.normalScale = new THREE.Vector2(opts.normalScale, opts.normalScale);
  const entry = _pbrSet(setId);
  const apply = () => {
    for (const slot of ['map', 'normalMap', 'roughnessMap', 'aoMap']) {
      const src = entry.texs[slot];
      if (!src) continue;                 // missing map: slot stays empty, never black
      const c = src.clone();
      c.repeat.set(rx, ry);
      // Anisotropic filtering: without it, ground/wall textures smear
      // into mush at grazing view angles — a classic "browser game"
      // tell. 8x (or the GPU max, if lower) keeps detail to the horizon.
      c.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
      c.needsUpdate = true;
      mat[slot] = c;
    }
    mat.needsUpdate = true;
  };
  if (entry.done || Object.keys(entry.texs).length) apply();
  if (!entry.done) entry.pending.push(apply);
  return mat;
}

/* ==================== external models (GLB/glTF) ==================== */
// ASSET TEST HOOK: everything in the game above is built from primitives,
// but real model packs (see RESEARCH.md) ship as .glb files. Drop a .glb
// into the assets/ folder and load it with loadExternalModel(). The file
// is fetched from the same server, so this only works over http (which is
// how server.js serves the game anyway).
const gltfLoader = new GLTFLoader();

// Loads a .glb/.gltf from `url`, drops it in the scene at (x, z) scaled by
// `scale`, and makes its meshes cast shadows and be shootable. A missing
// or broken file is NOT an error: the promise just resolves to null and
// the game carries on without it.
// Example:
//   loadExternalModel('assets/rifle.glb', { x: 3, z: -6, scale: 1.5 });
function loadExternalModel(url, opts = {}) {
  const { x = 0, z = 0, scale = 1 } = opts;
  return new Promise((resolve) => {
    gltfLoader.load(url,
      (gltf) => {
        const model = gltf.scene;
        model.position.set(x, 0, z);
        model.scale.setScalar(scale);
        model.traverse(m => {
          if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; shootables.push(m); }
        });
        scene.add(model);
        console.log(`[assets] loaded ${url}`);
        resolve(model);
      },
      undefined,
      () => { console.log(`[assets] optional model not loaded: ${url}`); resolve(null); }
    );
  });
}

// (The test.glb load itself is kicked off below, once `shootables` exists.)

/* ========================= colliders & cover ======================== */
// Every solid thing registers an AABB: {minX,maxX,minZ,maxZ,height}.
// The visual builders below ALWAYS register their collider from the same
// numbers they build the mesh from, so the two can never drift apart.
const colliders = [];
const propColliders = [];   // props only (not boundary walls) — bots use these for cover points
const shootables = [];      // meshes the raycast can hit (props, walls, bots, ground)
shootables.push(ground);

// (The Khronos Duck pipeline test that lived here was retired Nov 27:
// the GLB pipeline is long proven — soldiers, packs and PBR all ride
// it. loadExternalModel above stays for future pack models.)

// `base` is the height the collider's solid span STARTS at (0 for
// everything sitting on the ground; deck height for parapets, slab
// underside for the platform deck). `top` = base + h is the standable
// surface. The player's height-aware collision + groundHeightAt()
// read base/top; bots use the flat XZ push-out as always.
function regCollider(x, z, w, d, h, isProp, base = 0) {
  const c = { minX: x - w / 2, maxX: x + w / 2, minZ: z - d / 2, maxZ: z + d / 2, height: h, base, top: base + h };
  (buildSink ? buildSink.colliders : colliders).push(c);
  if (isProp) (buildSink ? buildSink.propColliders : propColliders).push(c);
  return c;
}

/* ==================== map system ====================
   Every map builds into its own THREE.Group with its OWN collider /
   shootable / destructible lists, captured by a build sink that is
   non-null ONLY while that map's build code runs at load. All the
   world-building helpers (solidBox, regCollider, crate, glassPane,
   shield pads, the prop builders) route through worldAdd /
   worldShoot / the sink-aware pushes, so at runtime (sink null)
   they behave exactly as before. activateMap() swaps the captured
   lists INTO the live global arrays (contents, never the array
   objects — collision, LOS, the spawn director and the destructible
   systems all hold references to the globals) and toggles group
   visibility. Training Map is the default and the fallback: if the
   temple build ever failed, training still plays. */
const MAPS = {};
let currentMap = 'training';
let buildSink = null;
const baseShootables = [ground];   // the road ground: raycast floor for every map (temple ground sits 2 cm above it)

function worldAdd(obj) { (buildSink ? buildSink.group : scene).add(obj); }
function worldShoot(m) { (buildSink ? buildSink.shootables : shootables).push(m); }

function beginMapBuild(id, opts = {}) {
  const group = new THREE.Group();
  group.visible = false;
  scene.add(group);
  buildSink = {
    id, group,
    colliders: [], propColliders: [], shootables: [],
    crates: [], panes: [], pads: [],
    playerSpawn: opts.playerSpawn || { x: 0, z: 22, yaw: 0 },
    spawnPoints: opts.spawnPoints || null,
  };
  MAPS[id] = buildSink;
}
function endMapBuild() { buildSink = null; }

function activateMap(id) {
  if (!MAPS[id]) return;
  const prevId = currentMap;
  currentMap = id;
  const m = MAPS[id];
  for (const other of Object.values(MAPS)) other.group.visible = other === m;
  ground.visible = id === 'training';
  for (const d of decalMeshes) d.visible = id === 'training';
  const swap = (live, saved) => { live.length = 0; live.push(...saved); };
  swap(colliders, m.colliders);
  swap(propColliders, m.propColliders);
  // shootables is special: runtime entries (soldier meshes, loaded
  // models) are pushed into it while playing and must SURVIVE a map
  // switch — only the previous map's own items come out, only the
  // new map's items go in. (The first version replaced the whole
  // list, which silently made soldiers unshootable in the temple.)
  const prevItems = new Set((MAPS[prevId] || {}).shootables || []);
  for (let i = shootables.length - 1; i >= 0; i--)
    if (prevItems.has(shootables[i])) shootables.splice(i, 1);
  for (const s of m.shootables) if (!shootables.includes(s)) shootables.push(s);
  swap(destructibleCrates, m.crates);
  swap(glassPanes, m.panes);
  swap(shieldPads, m.pads);
  if (m.spawnPoints) SPAWN_POINTS = m.spawnPoints;
  console.log(`[map] active: ${id}`);
}

const MAT = {
  crate:    pbrMat('Planks037A', 1, 1),
  camo:     new THREE.MeshStandardMaterial({ map: camoTex, roughness: 0.9 }),
  concrete: pbrMat('Concrete034', 2, 2),
  wall:     pbrMat('Concrete034', 4, 1),
  building: pbrMat('Bricks113A', 2, 2),
  barrelOlive: new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.62, metalness: 0.55 }),
  barrelRust:  new THREE.MeshStandardMaterial({ color: 0xdd9a68, roughness: 0.68, metalness: 0.45 }),
  hesco:    new THREE.MeshStandardMaterial({ map: hescoTex, roughness: 1 }),
  sandbag:  new THREE.MeshStandardMaterial({ color: 0x8a7a52, roughness: 1 }),
  roof:     new THREE.MeshStandardMaterial({ color: 0x44443f, roughness: 0.95 }),
  tire:     new THREE.MeshStandardMaterial({ color: 0x1d1d1f, roughness: 0.95 }),
  rock:     pbrMat('Rock030', 3, 2),
  woodDark: new THREE.MeshStandardMaterial({ color: 0x6e5636, roughness: 0.9 }),
};

function solidBox(w, h, d, mat, x, y, z, shootable = true) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z);
  m.castShadow = true; m.receiveShadow = true;
  worldAdd(m);
  if (shootable) worldShoot(m);
  return m;
}

/* ======================== destructibles ==========================
   Crates built by crate() are BREAKABLE (CRATE_HP): a hit past
   half health darkens the tint (damage stage), and destruction
   removes the mesh AND its collider — cover genuinely disappears,
   and because bot LOS + movement read the same collider list, the
   world updates everywhere at once. Glass panes (below, after the
   layout) shatter in one player hit. Barrels, tires, hescos and
   sandbags stay indestructible in this pass. Everything restores
   on round restart (startGame calls resetDestructibles()). */
const destructibleCrates = [];   // { mesh, collider, hp, broken }
const glassPanes = [];           // { group, pane, broken }

function damageCrate(rec, dmg, point, normal) {
  if (rec.broken) return;
  rec.hp -= dmg;
  if (rec.hp <= 0) {
    rec.broken = true;
    scene.remove(rec.mesh);
    const si = shootables.indexOf(rec.mesh);
    if (si >= 0) shootables.splice(si, 1);
    const ci = colliders.indexOf(rec.collider);
    if (ci >= 0) colliders.splice(ci, 1);
    const pi = propColliders.indexOf(rec.collider);
    if (pi >= 0) propColliders.splice(pi, 1);
    spawnBurst(point, normal, 0x8a6b42, 2.2, 0.45, 6);
    spawnBurst(point, normal, 0x6e5636, 1.6, 0.4, 6);
    AudioSys.crateBreak();
  } else if (rec.hp <= CRATE_HP / 2) {
    rec.mesh.material.color.setHex(0x8f7a5e);   // damage stage: darker, cracked-looking tint
  }
}

function shatterGlass(rec, point, normal) {
  if (rec.broken) return;
  rec.broken = true;
  scene.remove(rec.group);
  const si = shootables.indexOf(rec.pane);
  if (si >= 0) shootables.splice(si, 1);
  // Shards: three bursts of the pooled impact particles, pale blue.
  spawnBurst(point, normal, 0xcfeaf5, 2.6, 0.5, 7);
  spawnBurst(point, normal, 0x9fc8dd, 1.9, 0.42, 7);
  spawnBurst(point, normal, 0xe8f6fb, 3.1, 0.36, 7);
  AudioSys.glass();
}

// Round restart: every broken crate and pane comes back (mesh,
// shootable entry, collider, full HP, clean tint).
function resetDestructibles() {
  for (const rec of destructibleCrates) {
    if (!rec.broken) { rec.hp = CRATE_HP; rec.mesh.material.color.setHex(0xffffff); continue; }
    rec.broken = false; rec.hp = CRATE_HP;
    rec.mesh.material.color.setHex(0xffffff);
    scene.add(rec.mesh);
    shootables.push(rec.mesh);
    colliders.push(rec.collider);
    propColliders.push(rec.collider);
  }
  for (const rec of glassPanes) {
    if (!rec.broken) continue;
    rec.broken = false;
    scene.add(rec.group);
    shootables.push(rec.pane);
  }
}

// A wooden (or camo) crate — one solid box, w × d footprint, h tall.
// DESTRUCTIBLE: per-crate material clone (so the damage tint is its
// own) and a registry entry linking mesh <-> collider.
function crate(x, z, w, d, h, mat = MAT.crate) {
  // Default crates get a FRESH pbrMat each, not a clone of MAT.crate:
  // PBR maps arrive async and a build-time clone never receives them
  // (the white-crate bug). A fresh pbrMat registers for the maps
  // itself, and the per-crate material still takes the damage tint.
  // Other materials (camo) are canvas-based and clone fine.
  const m = solidBox(w, h, d, mat === MAT.crate ? pbrMat('Planks037A', 1, 1) : mat.clone(), x, h / 2, z);
  const c = regCollider(x, z, w, d, h, true);
  const rec = { mesh: m, collider: c, hp: CRATE_HP, broken: false };
  m.userData.crate = rec;
  (buildSink ? buildSink.crates : destructibleCrates).push(rec);
}

// Jersey-style concrete barrier: wide base, narrower top.
function concreteBarrier(x, z, len, alongZ = false) {
  const g = new THREE.Group();
  const base = new THREE.Mesh(new THREE.BoxGeometry(len, 0.35, 0.78), MAT.concrete);
  base.position.y = 0.175;
  const top = new THREE.Mesh(new THREE.BoxGeometry(len, 0.75, 0.48), MAT.concrete);
  top.position.y = 0.35 + 0.375;
  g.add(base, top);
  g.traverse(m => { if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; worldShoot(m); } });
  g.position.set(x, 0, z);
  if (alongZ) g.rotation.y = Math.PI / 2;
  worldAdd(g);
  regCollider(x, z, alongZ ? 0.78 : len, alongZ ? len : 0.78, 1.1, true);
}

// Sandbag wall: rows of squashed spheres sharing one geometry/material.
const bagGeo = new THREE.SphereGeometry(0.34, 10, 8);
function sandbagWall(x, z, len, alongZ = false) {
  const g = new THREE.Group();
  const perRow = Math.max(2, Math.round(len / 0.62));
  for (let row = 0; row < 3; row++) {
    for (let i = 0; i < perRow; i++) {
      const bag = new THREE.Mesh(bagGeo, MAT.sandbag);
      bag.scale.set(0.95, 0.42, 0.62);
      bag.position.set((i - (perRow - 1) / 2) * 0.6 + (row % 2) * 0.3, 0.14 + row * 0.23, 0);
      bag.castShadow = true; bag.receiveShadow = true;
      g.add(bag); worldShoot(bag);
    }
  }
  g.position.set(x, 0, z);
  if (alongZ) g.rotation.y = Math.PI / 2;
  worldAdd(g);
  regCollider(x, z, alongZ ? 0.75 : len, alongZ ? len : 0.75, 0.85, true);
}

// Real PBR barrel skin (Poly Haven green_metal_rust, CC0) — replaces
// the painted canvas look. Fail-soft: flat colors until the maps land;
// the rust variant is the same maps under a warm tint.
{
  const tl = new THREE.TextureLoader();
  const base = 'assets/packs/polyhaven/green_metal_rust/';
  const wrap = t => { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(2, 1); return t; };
  tl.load(base + 'Diffuse.jpg', t => { wrap(t); t.colorSpace = THREE.SRGBColorSpace; MAT.barrelOlive.map = t; MAT.barrelRust.map = t; MAT.barrelOlive.needsUpdate = MAT.barrelRust.needsUpdate = true; });
  tl.load(base + 'nor_gl.jpg', t => { wrap(t); MAT.barrelOlive.normalMap = t; MAT.barrelRust.normalMap = t; MAT.barrelOlive.needsUpdate = MAT.barrelRust.needsUpdate = true; });
  tl.load(base + 'Rough.jpg', t => { wrap(t); MAT.barrelOlive.roughnessMap = t; MAT.barrelRust.roughnessMap = t; MAT.barrelOlive.needsUpdate = MAT.barrelRust.needsUpdate = true; });
}

// Procedural water normal map: layered-sine heightfield -> Sobel.
// Shared by the reflecting pool and the fountain; offset animated.
const rippleGeo = new THREE.RingGeometry(0.16, 0.3, 26);
const rippleMatBase = new THREE.MeshBasicMaterial({ color: 0xcfe9f5, transparent: true, opacity: 0.5, depthWrite: false });
const waterRipples = [];
let lastRipplePos = null;
function spawnRipple(x, z, y) {
  const m = new THREE.Mesh(rippleGeo, rippleMatBase.clone());
  m.rotation.x = -Math.PI / 2;
  m.position.set(x, y, z);
  scene.add(m);
  waterRipples.push({ m, t: 0 });
}
const RIPPLE_NOR = (() => {
  const S = 256, h = new Float32Array(S * S);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    h[y * S + x] = Math.sin(x * 0.11 + Math.sin(y * 0.05) * 2.1) * 0.5
      + Math.sin(y * 0.13 + Math.sin(x * 0.04) * 1.7) * 0.35
      + Math.sin((x + y) * 0.045) * 0.45;
  }
  const cv = document.createElement('canvas'); cv.width = cv.height = S;
  const cx2 = cv.getContext('2d'); const img = cx2.createImageData(S, S);
  const H = (x, y) => h[((y + S) % S) * S + ((x + S) % S)];
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const dx = (H(x - 1, y) - H(x + 1, y)) * 1.4, dy = (H(x, y - 1) - H(x, y + 1)) * 1.4;
    const inv = 1 / Math.hypot(dx, dy, 1), i = (y * S + x) * 4;
    img.data[i] = (dx * inv * 0.5 + 0.5) * 255; img.data[i + 1] = (dy * inv * 0.5 + 0.5) * 255; img.data[i + 2] = inv * 255; img.data[i + 3] = 255;
  }
  cx2.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(cv);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
})();

// Barrel cluster: collider is the exact bounding box of the barrels.
const barrelGeo = new THREE.CylinderGeometry(0.45, 0.45, 1.15, 20);
const barrelRingGeo = new THREE.TorusGeometry(0.452, 0.02, 8, 24);
function barrelCluster(x, z, offsets) {
  let minX = 1e9, maxX = -1e9, minZ = 1e9, maxZ = -1e9;
  offsets.forEach(([dx, dz], i) => {
    const m = new THREE.Mesh(barrelGeo, i % 2 ? MAT.barrelRust : MAT.barrelOlive);
    m.userData.surface = 'metal';   // layer 8: steel drums spark + ricochet
    m.position.set(x + dx, 0.575, z + dz);
    for (const ry of [-0.42, 0.42]) {           // rolled rim rings — a bare cylinder reads fake
      const ring = new THREE.Mesh(barrelRingGeo, m.material);
      ring.rotation.x = Math.PI / 2; ring.position.y = ry;
      m.add(ring);
    }
    m.castShadow = true; m.receiveShadow = true;
    worldAdd(m); worldShoot(m);
    minX = Math.min(minX, dx - 0.45); maxX = Math.max(maxX, dx + 0.45);
    minZ = Math.min(minZ, dz - 0.45); maxZ = Math.max(maxZ, dz + 0.45);
  });
  regCollider(x + (minX + maxX) / 2, z + (minZ + maxZ) / 2, maxX - minX, maxZ - minZ, 1.15, true);
}

// Hesco barrier: gabion box with a sand top.
function hesco(x, z, len, alongZ = false) {
  const g = new THREE.Group();
  const body = new THREE.Mesh(new THREE.BoxGeometry(len, 1.35, 1.1), MAT.hesco);
  body.position.y = 0.675;
  const top = new THREE.Mesh(new THREE.BoxGeometry(len - 0.1, 0.09, 0.95), MAT.sandbag);
  top.position.y = 1.39;
  g.add(body, top);
  g.traverse(m => { if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; worldShoot(m); } });
  g.position.set(x, 0, z);
  if (alongZ) g.rotation.y = Math.PI / 2;
  worldAdd(g);
  regCollider(x, z, alongZ ? 1.1 : len, alongZ ? len : 1.1, 1.44, true);
}

/* ================= DETAIL KIT (Layer 1 — environment detail) =====
   The reel rule: a scene reads "real" layer by layer, not from one
   hero texture. Bare boxes fail at their EDGES — where a wall meets
   the ground (a razor-clean line no real place has), and where a
   floor runs unbroken (real floors wear where feet and wheels go).
   This kit attacks exactly those tells:
   - grimeStrip(): a streaky dirt band hugging a wall's base.
   - wearPatch(): soft blotchy ground wear (traffic polish + dirt).
   - rubbleCluster()/debrisScatter(): broken rock + grit at bases.
   All seeded (same layout every load), all fail-soft, no colliders
   (chunks stay under step height visually) — pure set dressing. */
function mulberry(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const GRIME_H = 0.85;        // height of the dirt band at a wall base
const grimeTex = (() => {
  const cv = document.createElement('canvas'); cv.width = 256; cv.height = 128;
  const c = cv.getContext('2d');
  const img = c.createImageData(256, 128);
  const rnd = mulberry(1337);
  const streak = new Float32Array(256);
  for (let x = 0; x < 256; x++) streak[x] = 0.55 + rnd() * 0.45;
  for (let y = 0; y < 128; y++) for (let x = 0; x < 256; x++) {
    const v = y / 127;                       // 0 at the floor line, 1 at the top
    let a = Math.pow(1 - v, 1.7) * 0.62 * streak[x];
    a += Math.max(0, (1 - v) - 0.82) * 1.9 * streak[(x * 7) % 256] * 0.5;  // splash rim
    const n = (rnd() - 0.5) * 0.07;
    const i = (y * 256 + x) * 4;
    img.data[i] = 38; img.data[i + 1] = 32; img.data[i + 2] = 24;
    img.data[i + 3] = Math.max(0, Math.min(1, a + n)) * 255;
  }
  c.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(cv);
  t.wrapS = THREE.RepeatWrapping;
  return t;
})();
// A dirt band along a wall face. (x, z) = centre of the face, rotY =
// the direction the face looks, len = run length, baseY = floor height
// the wall stands on (0 ground, deck height on platforms).
function grimeStrip(len, x, z, rotY, baseY = 0, h = GRIME_H) {
  const rep = Math.max(1, Math.round(len / 3));
  const tex = grimeTex.clone(); tex.needsUpdate = true; tex.repeat.x = rep;
  const m = new THREE.Mesh(new THREE.PlaneGeometry(len, h),
    new THREE.MeshStandardMaterial({ map: tex, transparent: true, roughness: 1, metalness: 0, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }));
  m.position.set(x, baseY + h / 2 - 0.02, z);
  m.rotation.y = rotY;
  m.receiveShadow = true;
  worldAdd(m);
  return m;
}
// Soft irregular ground-wear texture: overlapping blotches, darker
// traffic dirt with a lighter polished centre — reads as "walked on".
const wearTex = (() => {
  const cv = document.createElement('canvas'); cv.width = cv.height = 256;
  const c = cv.getContext('2d');
  const rnd = mulberry(4242);
  for (let i = 0; i < 46; i++) {
    const x = 40 + rnd() * 176, y = 40 + rnd() * 176, r = 18 + rnd() * 52;
    const dark = rnd() > 0.38;
    const g = c.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, dark ? 'rgba(30,26,20,0.20)' : 'rgba(196,182,150,0.13)');
    g.addColorStop(1, 'rgba(30,26,20,0)');
    c.fillStyle = g; c.beginPath(); c.arc(x, y, r, 0, 6.29); c.fill();
  }
  const t = new THREE.CanvasTexture(cv);
  return t;
})();
function wearPatch(size, x, z, y, opacity = 0.85, seed = 1) {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(size, size),
    new THREE.MeshStandardMaterial({ map: wearTex, transparent: true, opacity, roughness: 1, metalness: 0, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1 }));
  m.rotation.x = -Math.PI / 2;
  m.rotation.z = mulberry(seed)() * Math.PI * 2;
  m.position.set(x, y, z);
  m.renderOrder = 1;
  m.receiveShadow = true;
  worldAdd(m);
  return m;
}
// One broken rock: displaced icosahedron, watertight (vertex hash),
// Rock030 PBR skin — the same trick as the temple's rockBlob, shared.
function rockChunk(r, seed) {
  const geo = new THREE.IcosahedronGeometry(r, 1);
  const pa = geo.attributes.position; const v = new THREE.Vector3();
  const rnd = mulberry(seed);
  const ph = [rnd() * 9, rnd() * 9, rnd() * 9];
  for (let i = 0; i < pa.count; i++) {
    v.fromBufferAttribute(pa, i);
    const n = 1 + 0.24 * Math.sin(v.x * 12.9 + ph[0]) * Math.sin(v.y * 11.3 + ph[1]) * Math.sin(v.z * 13.7 + ph[2]);
    v.multiplyScalar(n); v.y *= 0.62;
    pa.setXYZ(i, v.x, v.y, v.z);
  }
  geo.computeVertexNormals();
  const mat = pbrMat('Rock030', 1, 1); mat.flatShading = true;
  const m = new THREE.Mesh(geo, mat);
  m.castShadow = true; m.receiveShadow = true;
  return m;
}
// A spill of broken rock at a wall base / corner.
function rubbleCluster(x, z, seed = 1, n = 5, spread = 1.15, baseY = 0) {
  const rnd = mulberry(seed);
  for (let i = 0; i < n; i++) {
    const r = 0.13 + rnd() * 0.24;
    const m = rockChunk(r, seed * 100 + i);
    m.position.set(x + (rnd() - 0.5) * spread * 2, baseY + r * 0.3, z + (rnd() - 0.5) * spread * 2);
    m.rotation.y = rnd() * Math.PI * 2;
    worldAdd(m); worldShoot(m);
  }
}
// Fine grit: dozens of pebble-sized stones over an area — kills the
// "clean floor" read at close range for almost no cost.
const pebbleGeo = new THREE.IcosahedronGeometry(1, 0);
function debrisScatter(cx, cz, w, d, n, seed = 1, baseY = 0) {
  const rnd = mulberry(seed);
  const mat = pbrMat('Rock030', 1, 1); mat.flatShading = true;
  for (let i = 0; i < n; i++) {
    const s = 0.045 + rnd() * 0.1;
    const m = new THREE.Mesh(pebbleGeo, mat);
    m.scale.set(s * (0.8 + rnd() * 0.7), s * 0.55, s * (0.8 + rnd() * 0.7));
    m.position.set(cx + (rnd() - 0.5) * w, baseY + s * 0.22, cz + (rnd() - 0.5) * d);
    m.rotation.y = rnd() * Math.PI * 2;
    m.receiveShadow = true;
    worldAdd(m);
  }
}

// Simple building: textured walls (windows/door baked in) + a roof slab.
function building(x, z) {
  solidBox(5, 3.4, 5, MAT.building, x, 1.7, z);
  solidBox(5.5, 0.22, 5.5, MAT.roof, x, 3.51, z);
  regCollider(x, z, 5, 5, 3.4, true);
}

// Watchtower: 4 legs, platform, railing, a crate up top.
function watchtower(x, z) {
  for (const [lx, lz] of [[-1.15, -1.15], [1.15, -1.15], [-1.15, 1.15], [1.15, 1.15]])
    solidBox(0.18, 3, 0.18, MAT.woodDark, x + lx, 1.5, z + lz);
  solidBox(3, 0.16, 3, MAT.crate, x, 3.05, z);
  for (const [rx, rz, rw, rd] of [[0, -1.45, 3, 0.08], [0, 1.45, 3, 0.08], [-1.45, 0, 0.08, 3], [1.45, 0, 0.08, 3]])
    solidBox(rw, 0.08, rd, MAT.woodDark, x + rx, 3.95, z + rz);
  for (const [px, pz] of [[-1.45, -1.45], [1.45, -1.45], [-1.45, 1.45], [1.45, 1.45]])
    solidBox(0.07, 0.85, 0.07, MAT.woodDark, x + px, 3.55, z + pz);
  solidBox(0.9, 0.9, 0.9, MAT.camo, x + 0.7, 3.58, z - 0.6);
  regCollider(x, z, 3, 3, 3, true);
}

// Tire stack.
const tireGeo = new THREE.TorusGeometry(0.36, 0.15, 10, 20);
function tireStack(x, z, n = 3) {
  for (let i = 0; i < n; i++) {
    const m = new THREE.Mesh(tireGeo, MAT.tire);
    m.rotation.x = Math.PI / 2;
    m.position.set(x, 0.16 + i * 0.29, z);
    m.castShadow = true; m.receiveShadow = true;
    worldAdd(m); worldShoot(m);
  }
  regCollider(x, z, 1.0, 1.0, 0.16 + n * 0.29, true);
}

// Partition wall: a 2.6 m interior wall segment (NO roof — the sun
// still gets in). Breaks the arena into lanes/rooms. A bot cover prop.
function partitionWall(x, z, len, alongZ = false) {
  if (alongZ) { solidBox(0.4, 2.6, len, MAT.wall, x, 1.3, z); regCollider(x, z, 0.4, len, 2.6, true); }
  else { solidBox(len, 2.6, 0.4, MAT.wall, x, 1.3, z); regCollider(x, z, len, 0.4, 2.6, true); }
}

// A solid staircase: `steps` boxes from the ground up, each `rise`
// taller than the last, marching (dirX, dirZ) from the bottom step's
// centre. Solid to the ground, so bots treat it as a wall; the player
// walks up it via groundHeightAt (each rise ≤ STEP_TOLERANCE).
function staircase(cx, cz, dirX, dirZ, steps, width, rise, tread) {
  for (let i = 0; i < steps; i++) {
    const top = rise * (i + 1);
    const sx = cx + dirX * tread * i, sz = cz + dirZ * tread * i;
    const w = dirX !== 0 ? tread : width, d = dirZ !== 0 ? tread : width;
    solidBox(w, top, d, MAT.concrete, sx, top / 2, sz);
    regCollider(sx, sz, w, d, top, false);
  }
}

// A parapet on a platform edge: 1 m of cover ABOVE deck level, so a
// player standing up top still has something to crouch behind. Its
// collider starts at deck height (base), so ground-level players walk
// under the platform without ever touching it.
function parapet(cx, cz, len, alongZ, deckTop) {
  if (alongZ) { solidBox(0.25, 1.0, len, MAT.concrete, cx, deckTop + 0.5, cz); regCollider(cx, cz, 0.25, len, 1.0, false, deckTop); }
  else { solidBox(len, 1.0, 0.25, MAT.concrete, cx, deckTop + 0.5, cz); regCollider(cx, cz, len, 0.25, 1.0, false, deckTop); }
}

// Boundary walls (concrete) — colliders, but not bot cover points.
const WALL_H = 3, WALL_T = 1;
for (const [x, z, w, d] of [
  [0, -ARENA / 2, ARENA + 2, WALL_T], [0, ARENA / 2, ARENA + 2, WALL_T],
  [-ARENA / 2, 0, WALL_T, ARENA + 2], [ARENA / 2, 0, WALL_T, ARENA + 2],
]) {
  solidBox(w, WALL_H, d, MAT.wall, x, WALL_H / 2, z);
  regCollider(x, z, w, d, WALL_H, false);
}

beginMapBuild('training', { playerSpawn: { x: 0, z: 22, yaw: 0 } });

// ==================== THE LAYOUT — Training Map v1 ==================
// Playtest verdict on the old open field: "too open, want a more
// closed feel, with vantage points we can go up and be above people."
// So: two partition-wall runs split the arena into 3 lanes with
// staggered cross-passages, a two-level central platform (deck at
// 3 m, stairs south + north, parapet cover on top), a corner tower
// (3.5 m) in the NE, and cover of every height scattered through the
// lanes — 1.1 m barriers and 0.85 m sandbags are crouch cover now.
// Bots stay on the ground floor: every structure is a plain obstacle
// to their flat collision, and stairs/deck/parapets are NOT bot cover
// props. The player climbs via groundHeightAt (see the player
// section). Lane widths stay ≥ 3 m so bot strafing still works.

// --- lane dividers (gaps staggered so crossing lanes is an S-curve) ---
partitionWall(-10, -20, 12, true);    // west divider: z -26..-14
partitionWall(-10, -2, 12, true);     //               z -8..4    (gap z -14..-8)
partitionWall(-10, 17, 14, true);     //               z 10..24   (gap z 4..10)
partitionWall(10, -16, 12, true);     // east divider: z -22..-10
partitionWall(10, 2, 12, true);       //               z -4..8    (gap z -10..-4)
partitionWall(10, 21, 10, true);      //               z 16..26   (gap z 8..16)

// --- central platform: core + deck at 3.0 + parapets + 2 stairs ---
solidBox(6, 2.7, 4, MAT.building, 0, 1.35, -2);                 // core block (the "room" under the deck)
regCollider(0, -2, 6, 4, 2.7, true);
solidBox(10.4, 0.3, 8.4, MAT.concrete, 0, 2.85, -2);            // deck slab: top = 3.0
regCollider(0, -2, 10.4, 8.4, 0.3, false, 2.7);
for (const [px, pz] of [[-4.9, -5.9], [4.9, -5.9], [-4.9, 1.9], [4.9, 1.9]]) {
  solidBox(0.28, 2.7, 0.28, MAT.concrete, px, 1.35, pz);        // corner posts under the deck rim
  regCollider(px, pz, 0.28, 0.28, 2.7, false);
}
parapet(-1.6, -6.07, 7.2, false, 3.0);   // north edge (gap at the north stair landing, x 2..4.5)
parapet(1.6, 2.07, 7.2, false, 3.0);     // south edge (gap at the south stair landing, x -4.5..-2)
parapet(-5.07, -2, 8.4, true, 3.0);      // west edge
parapet(5.07, -2, 8.4, true, 3.0);       // east edge
staircase(-3.25, 9.35, 0, -1, 6, 2.5, 0.5, 1.3);   // south stair: ground z~10 up to the deck's south edge
staircase(3.25, -13.35, 0, 1, 6, 2.5, 0.5, 1.3);   // north stair: ground z~-14 up to the north edge

// --- corner tower (NE): block + deck at 3.5 + parapets + stair ---
solidBox(4.2, 3.2, 4.2, MAT.building, 22, 1.6, -22);
regCollider(22, -22, 4.2, 4.2, 3.2, true);
solidBox(4.8, 0.3, 4.8, MAT.concrete, 22, 3.35, -22);           // deck slab: top = 3.5
regCollider(22, -22, 4.8, 4.8, 0.3, false, 3.2);
parapet(22, -24.27, 4.8, false, 3.5);    // north edge
parapet(19.73, -22, 4.8, true, 3.5);     // west edge
parapet(24.27, -22, 4.8, true, 3.5);     // east edge
parapet(20.2, -19.93, 1.2, false, 3.5);  // south edge, west of the stair landing
parapet(23.8, -19.93, 1.2, false, 3.5);  // south edge, east of the stair landing
staircase(22, -13.4, 0, -1, 7, 2.4, 0.5, 1.0);   // stair up the tower's south face

// --- lane cover: full height, crouch height, and clutter ---
// centre lane
concreteBarrier(0, 12, 4.8);
crate(-7, 8, 2.4, 2.2, 1.2);
sandbagWall(7, -12, 3.2);
hesco(-6, -14, 3.6);
barrelCluster(6, 18, [[0, 0], [0.95, 0.2]]);
tireStack(-4, 18);
// west lane
building(-20, -20);
crate(-16, -6, 2.4, 2.2, 2.4);
concreteBarrier(-20, 6, 3.2, true);
sandbagWall(-24, -12, 3.2, true);
barrelCluster(-14, 14, [[0, 0], [0.95, 0.2], [-0.9, 0.25]]);
tireStack(-26, 20);
crate(-18, 22, 2.2, 2.2, 1.2, MAT.camo);
concreteBarrier(-16, 26, 4.8);
// east lane
building(20, 16);
crate(16, 4, 2.4, 2.2, 1.2);
concreteBarrier(20, -6, 3.2, true);
hesco(14, -16, 3.6, true);
sandbagWall(26, 8, 2.4, true);
barrelCluster(16, 22, [[0, 0], [0.95, 0.2]]);
tireStack(26, -14);
crate(14, 26, 2.4, 2.2, 2.4);

/* ---- Layer 1 set dressing (Training): grime at every wall base,
   wear where traffic runs, rubble + grit scattered. Seeded, so the
   layout is identical every load. Pure visuals — no colliders. ---- */
// Partition walls (0.4 thick, alongZ at x=±10): both faces.
for (const wx of [-10, 10]) for (const [wz, wl] of wx < 0 ? [[-20, 12], [-2, 12], [17, 14]] : [[-16, 12], [2, 12], [21, 10]]) {
  grimeStrip(wl, wx - 0.21, wz, -Math.PI / 2);
  grimeStrip(wl, wx + 0.21, wz, Math.PI / 2);
}
// Platform core (6×4 at (0,-2)) + NE tower (4.2² at (22,-22)).
grimeStrip(6, 0, 0.02, 0); grimeStrip(6, 0, -4.02, Math.PI);
grimeStrip(4, -3.02, -2, -Math.PI / 2); grimeStrip(4, 3.02, -2, Math.PI / 2);
grimeStrip(4.2, 22, -19.88, 0); grimeStrip(4.2, 22, -24.32, Math.PI);
grimeStrip(4.2, 19.88, -22, -Math.PI / 2); grimeStrip(4.2, 24.32, -22, Math.PI / 2);
// The two lane buildings (5²).
for (const [bx, bz] of [[-20, -20], [20, 16]]) {
  grimeStrip(5, bx, bz + 2.52, 0); grimeStrip(5, bx, bz - 2.52, Math.PI);
  grimeStrip(5, bx - 2.52, bz, -Math.PI / 2); grimeStrip(5, bx + 2.52, bz, Math.PI / 2);
}
// Boundary walls, inner faces.
grimeStrip(58, 0, -29.49, 0); grimeStrip(58, 0, 29.49, Math.PI);
grimeStrip(58, -29.49, 0, Math.PI / 2); grimeStrip(58, 29.49, 0, -Math.PI / 2);
// Ground wear: spawn, lane runs, structure aprons.
wearPatch(9, 0, 22, 0.025, 0.85, 51);
wearPatch(7, 0, 12, 0.025, 0.8, 52);
wearPatch(8, -7, -2, 0.025, 0.8, 53);
wearPatch(8, 7, -8, 0.025, 0.8, 54);
wearPatch(11, 0, -2, 0.025, 0.75, 55);
wearPatch(7, 22, -16, 0.025, 0.8, 56);
wearPatch(8, -20, -14, 0.025, 0.8, 57);
wearPatch(8, 20, 10, 0.025, 0.8, 58);
wearPatch(7, -16, 20, 0.025, 0.75, 59);
wearPatch(7, 16, -20, 0.025, 0.75, 60);
wearPatch(8, 0, -20, 0.025, 0.8, 61);
wearPatch(6, -24, 4, 0.025, 0.7, 62);
// Rubble at wall ends + structure corners.
rubbleCluster(-10.9, -13.6, 11); rubbleCluster(10.9, -9.6, 12);
rubbleCluster(-9.1, 4.4, 13); rubbleCluster(3.4, 0.6, 14);
rubbleCluster(-3.4, -4.6, 15); rubbleCluster(19.6, -19.6, 16);
rubbleCluster(-17.4, -17.4, 17); rubbleCluster(22.6, 18.6, 18);
// Grit across the lanes.
debrisScatter(0, 6, 16, 18, 26, 21);
debrisScatter(-18, -8, 12, 26, 22, 22);
debrisScatter(18, 2, 12, 26, 22, 23);

/* ---- Layer 10 set dressing (Training parity): Layer 6 raised the
   Temple to lived-in density; Training — the map every player meets
   first — still read as geometry + grime. This pass gives it RANGE
   furniture: paper target stands along the back walls, stencilled
   lane numbers, kit stacks at spawn and on both decks, wind flags
   in the south corners, a worn firing line, and grime at the bases
   of the barriers/hescos Layer 1 missed. PURE DRESSING: no new
   colliders, no layout or cover geometry touched — every piece sits
   against a wall, in a dead corner, or flat on the ground. ---- */
const L10_FLAG_AMP = 0.18;   // rad — range-flag flutter (Layer 7 cloth system)
// Weathered paper target: scoring rings + head/shoulders silhouette.
const l10PaperTex = (() => {
  const cv = document.createElement('canvas'); cv.width = 256; cv.height = 320;
  const c = cv.getContext('2d');
  const rnd = mulberry(1010);
  c.fillStyle = '#d9d2bd'; c.fillRect(0, 0, 256, 320);
  for (let i = 0; i < 26; i++) {                       // age stains
    const x = rnd() * 256, y = rnd() * 320, r = 14 + rnd() * 46;
    const g = c.createRadialGradient(x, y, 1, x, y, r);
    g.addColorStop(0, `rgba(148,128,92,${0.05 + rnd() * 0.1})`); g.addColorStop(1, 'rgba(148,128,92,0)');
    c.fillStyle = g; c.beginPath(); c.arc(x, y, r, 0, 6.29); c.fill();
  }
  c.strokeStyle = 'rgba(70,64,52,0.55)'; c.lineWidth = 3; c.strokeRect(9, 9, 238, 302);
  c.fillStyle = '#3c3a38';                             // silhouette
  c.beginPath(); c.arc(128, 92, 34, 0, 6.29); c.fill();
  c.beginPath(); c.moveTo(62, 300); c.quadraticCurveTo(70, 168, 128, 158);
  c.quadraticCurveTo(186, 168, 194, 300); c.closePath(); c.fill();
  c.strokeStyle = 'rgba(226,220,200,0.85)'; c.lineWidth = 2.5;
  for (const r of [52, 34, 17]) { c.beginPath(); c.arc(128, 226, r, 0, 6.29); c.stroke(); }
  c.fillStyle = 'rgba(226,220,200,0.9)'; c.beginPath(); c.arc(128, 226, 5, 0, 6.29); c.fill();
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace;
  return t;
})();
const l10PaperMat = new THREE.MeshStandardMaterial({ map: l10PaperTex, roughness: 0.92 });
const l10FlagMat = new THREE.MeshStandardMaterial({ color: 0xa33327, roughness: 0.95, side: THREE.DoubleSide });
// A-frame paper target stand, card facing local +Z. Dressing only.
function rangeStand(x, z, rotY) {
  const g = new THREE.Group();
  for (const s of [-1, 1]) {
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.07, 1.55, 0.07), MAT.woodDark);
    leg.position.set(s * 0.42, 0.74, 0); leg.rotation.z = s * 0.27;
    leg.userData.surface = 'wood'; g.add(leg);
    const foot = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.07, 0.72), MAT.woodDark);
    foot.position.set(s * 0.62, 0.04, 0); foot.userData.surface = 'wood'; g.add(foot);
  }
  const bar = new THREE.Mesh(new THREE.BoxGeometry(1.02, 0.06, 0.06), MAT.woodDark);
  bar.position.y = 1.3; bar.userData.surface = 'wood'; g.add(bar);
  const board = new THREE.Mesh(new THREE.BoxGeometry(1.06, 1.34, 0.03), MAT.woodDark);
  board.position.set(0, 1.06, -0.035); board.rotation.x = -0.06;
  board.userData.surface = 'wood'; g.add(board);
  const card = new THREE.Mesh(new THREE.PlaneGeometry(0.92, 1.18), l10PaperMat);
  card.position.set(0, 1.06, -0.012); card.rotation.x = -0.06;
  card.userData.surface = 'fabric';                    // paper tears, thin wisp (Layer 8)
  g.add(card);
  g.traverse(m => { if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; worldShoot(m); } });
  g.position.set(x, 0, z); g.rotation.y = rotY;
  worldAdd(g);
}
// Worn stencil lane number, painted flat on the asphalt.
const l10NumTex = {};
function laneStencil(x, z, digit, rot) {
  if (!l10NumTex[digit]) {
    const cv = document.createElement('canvas'); cv.width = cv.height = 128;
    const c = cv.getContext('2d');
    c.font = '900 96px Arial, sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillStyle = 'rgba(224,216,192,0.92)'; c.fillText(digit, 64, 70);
    c.globalCompositeOperation = 'destination-out';    // erode the paint
    const rnd = mulberry(710 + digit.charCodeAt(0));
    for (let i = 0; i < 260; i++) { c.beginPath(); c.arc(rnd() * 128, rnd() * 128, 1 + rnd() * 3.4, 0, 6.29); c.fill(); }
    l10NumTex[digit] = new THREE.CanvasTexture(cv);
  }
  const m = new THREE.Mesh(new THREE.PlaneGeometry(2.3, 2.3),
    new THREE.MeshStandardMaterial({ map: l10NumTex[digit], transparent: true, opacity: 0.62, roughness: 1, metalness: 0, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1 }));
  m.rotation.x = -Math.PI / 2; m.rotation.z = rot;
  m.position.set(x, 0.028, z); m.renderOrder = 1; m.receiveShadow = true;
  worldAdd(m);
}
// Kit stack: camo bag + ammo box + rope coil. baseY = floor it stands on.
function kitStack(x, z, baseY, rotY) {
  const g = new THREE.Group();
  const bag = new THREE.Mesh(new THREE.BoxGeometry(0.74, 0.46, 0.5), MAT.camo);
  bag.position.y = 0.23; g.add(bag);
  const ammo = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.3, 0.36), MAT.woodDark);
  ammo.position.set(0.05, 0.61, 0); ammo.rotation.y = 0.24; ammo.userData.surface = 'wood'; g.add(ammo);
  const rope = new THREE.Mesh(new THREE.TorusGeometry(0.24, 0.06, 8, 20), MAT.roof);
  rope.rotation.x = Math.PI / 2; rope.position.set(0.58, 0.06, 0.18); g.add(rope);
  g.traverse(m => { if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; worldShoot(m); } });
  g.position.set(x, baseY, z); g.rotation.y = rotY;
  worldAdd(g);
}
// Range flag on a pole — red means the range is hot. Sways (Layer 7).
function rangeFlag(x, z) {
  const base = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.26, 0.42), MAT.concrete);
  base.position.set(x, 0.13, z); base.castShadow = true; base.receiveShadow = true;
  worldAdd(base); worldShoot(base);
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.045, 4.6, 8), MAT.woodDark);
  pole.position.set(x, 2.3, z); pole.castShadow = true; pole.userData.surface = 'wood';
  worldAdd(pole); worldShoot(pole);
  const flagGeo = new THREE.BoxGeometry(0.95, 0.55, 0.02);
  flagGeo.translate(0.5, 0, 0);                        // pivot at the hoist edge
  const flag = new THREE.Mesh(flagGeo, l10FlagMat);
  flag.position.set(x + 0.04, 4.32, z); flag.castShadow = true;
  worldAdd(flag);
  regSwayCloth(flag, L10_FLAG_AMP);
}
// Backstop line along the north wall + flank walls (cards face in).
rangeStand(-18, -28.8, 0); rangeStand(-6, -28.8, 0);
rangeStand(6, -28.8, 0); rangeStand(17.5, -28.8, 0);
rangeStand(-28.8, 4, Math.PI / 2); rangeStand(-28.8, -18, Math.PI / 2);
rangeStand(28.8, -22, -Math.PI / 2);
// Lane numbers just inside each lane's south entrance.
laneStencil(-20, 18.5, '1', 0.2); laneStencil(0, 18.5, '2', -0.15); laneStencil(20, 24.5, '3', 0.1);
// Kit at spawn (against the south wall) + on both decks.
kitStack(-5.2, 27.9, 0, 0.3); kitStack(5.8, 28.2, 0, -0.4);
kitStack(-4.35, -5.3, 3.0, 0.8);                       // platform deck, NW corner
kitStack(20.2, -23.55, 3.5, -0.5);                     // tower deck, NW corner
// Range flags, south corners.
rangeFlag(-27.5, 27.5); rangeFlag(27.5, 27.5);
// Worn firing line across the lanes, south of the centre cover.
{
  const line = new THREE.Mesh(new THREE.PlaneGeometry(57, 0.4),
    new THREE.MeshStandardMaterial({ color: 0xcfc39a, transparent: true, opacity: 0.26, roughness: 1, metalness: 0, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1 }));
  line.rotation.x = -Math.PI / 2; line.position.set(0, 0.024, 20.5);
  line.renderOrder = 1; line.receiveShadow = true;
  worldAdd(line);
}
// Grime for the barriers + hescos Layer 1 missed (their bases were clean).
grimeStrip(4.8, 0, 11.59, Math.PI); grimeStrip(4.8, 0, 12.41, 0);
grimeStrip(4.8, -16, 25.59, Math.PI); grimeStrip(4.8, -16, 26.41, 0);
grimeStrip(3.2, -20.41, 6, -Math.PI / 2); grimeStrip(3.2, -19.59, 6, Math.PI / 2);
grimeStrip(3.2, 19.59, -6, Math.PI / 2); grimeStrip(3.2, 20.41, -6, -Math.PI / 2);
grimeStrip(3.6, -6, -14.56, Math.PI); grimeStrip(3.6, -6, -13.44, 0);
grimeStrip(3.6, 13.44, -16, -Math.PI / 2); grimeStrip(3.6, 14.56, -16, Math.PI / 2);
// Wear at the firing spots behind favourite cover + on both decks.
wearPatch(6, 0, 13.9, 0.025, 0.75, 101);
wearPatch(5, -18.3, 6, 0.025, 0.7, 102);
wearPatch(5, 18.3, -6, 0.025, 0.7, 103);
wearPatch(5, -6, -12.1, 0.025, 0.7, 104);
wearPatch(3.6, 22, -22, 3.53, 0.65, 105);
wearPatch(6.5, 0, -2, 3.03, 0.55, 106);
// Rubble + grit in the two dead corners Layer 1 didn't reach.
rubbleCluster(-27.7, -27.7, 107, 4, 0.9); rubbleCluster(27.7, 27.7, 108, 4, 0.9);
debrisScatter(-24, 24.5, 8, 5, 14, 109); debrisScatter(24, -26.5, 8, 5, 12, 110);

// Bots pick cover points just outside each prop's faces.
const coverPoints = [];
for (const c of propColliders) {
  const cx = (c.minX + c.maxX) / 2, cz = (c.minZ + c.maxZ) / 2;
  const hw = (c.maxX - c.minX) / 2, hd = (c.maxZ - c.minZ) / 2;
  for (const [px, pz] of [[cx + hw + 1.3, cz], [cx - hw - 1.3, cz], [cx, cz + hd + 1.3], [cx, cz - hd - 1.3]]) {
    const lim = ARENA / 2 - 2;
    coverPoints.push(new THREE.Vector3(
      Math.max(-lim, Math.min(lim, px)), 0, Math.max(-lim, Math.min(lim, pz))));
  }
}

/* ==================== glass panes (destructible) ================= */
// Thin translucent panes with a dark wood frame. Panes are in
// `shootables` (a PLAYER bullet shatters them — bot bullets don't,
// by design) but NEVER register a collider: glass blocks nothing,
// movement or sight. Frames are visual only.
const glassMat = new THREE.MeshStandardMaterial({
  color: 0xbfe3ef, transparent: true, opacity: 0.25, roughness: 0.08, metalness: 0.15,
});
function glassPane(x, y, z, w, h, rotY = 0, legs = false) {
  const g = new THREE.Group();
  const pane = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.04), glassMat);
  pane.castShadow = false; pane.receiveShadow = false;
  g.add(pane);
  const ft = 0.07;
  const strip = (bw, bh, px, py) => {
    const s = new THREE.Mesh(new THREE.BoxGeometry(bw, bh, 0.08), MAT.woodDark);
    s.position.set(px, py, 0); s.castShadow = true;
    g.add(s);
  };
  strip(w + ft, ft, 0, h / 2); strip(w + ft, ft, 0, -h / 2);
  strip(ft, h, -w / 2, 0); strip(ft, h, w / 2, 0);
  if (legs) {   // free-standing pane: two posts from the frame's bottom edge to the ground
    const legLen = y - h / 2;   // height of the pane's bottom edge above the floor
    if (legLen > 0.01) for (const s of [-1, 1]) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.09, legLen, 0.09), MAT.woodDark);
      leg.position.set(s * (w / 2 - 0.05), -h / 2 - legLen / 2, 0);
      leg.castShadow = true;
      g.add(leg);
    }
  }
  g.position.set(x, y, z);
  g.rotation.y = rotY;
  worldAdd(g);
  worldShoot(pane);
  const rec = { group: g, pane, broken: false };
  pane.userData.glassPane = rec;
  (buildSink ? buildSink.panes : glassPanes).push(rec);
  return rec;
}
// Window panes set into the structures' faces:
glassPane(-1.6, 1.55, 0.04, 1.3, 1.1);          // platform core, south face (left)
glassPane(1.6, 1.55, 0.04, 1.3, 1.1);           // platform core, south face (right)
glassPane(22, 1.9, -19.74, 1.4, 1.2);           // NE tower, south face (block face is z=-19.8; pane sits just proud)
glassPane(19.74, 1.9, -22, 1.4, 1.2, Math.PI / 2);   // NE tower, west face (block face is x=19.8)
// Free-standing panes out in the lanes:
glassPane(5.5, 1.05, 16, 1.5, 1.7, 0.5, true);   // centre lane
glassPane(-13, 1.05, 19, 1.5, 1.7, -0.35, true); // west lane
glassPane(18, 1.05, -12, 1.5, 1.7, 0.9, true);   // east lane

/* ======================= shield pads =============================
   Four pads (one per lane + one by the platform). Walk over one:
   +SHIELD_PER_PICKUP shield (cap SHIELD_MAX); the pad goes dark
   and comes back SHIELD_PAD_RESPAWN_S later. Visual: a dark base
   plate with a glowing steel-blue plate floating above it (bob +
   slow spin, driven by updateShieldPads in the frame loop). */
const SHIELD_PAD_POS = [
  [-20, 12],   // west lane
  [0, 20],     // centre lane
  [24, -2],    // east lane
  [8, 8],      // beside the platform (SE)
];
const shieldPads = [];
// Ballistic plate with a painted shield emblem (canvas) — replaces
// the floating Roblox-ish plate. The front face carries the icon.
const shieldPlateTex = (() => {
  const cv = document.createElement('canvas'); cv.width = 256; cv.height = 320;
  const c = cv.getContext('2d');
  c.fillStyle = '#22252a'; c.fillRect(0, 0, 256, 320);
  for (let i = 0; i < 260; i++) { c.fillStyle = `rgba(255,255,255,${Math.random() * 0.03})`; c.fillRect(Math.random() * 256, 0, 1.5, 320); }
  c.strokeStyle = 'rgba(160,180,200,.35)'; c.lineWidth = 5; c.strokeRect(10, 10, 236, 300);
  c.beginPath();
  c.moveTo(128, 52); c.lineTo(196, 76); c.lineTo(196, 150); c.quadraticCurveTo(196, 224, 128, 258); c.quadraticCurveTo(60, 224, 60, 150); c.lineTo(60, 76); c.closePath();
  c.fillStyle = 'rgba(84,168,240,.30)'; c.fill();
  c.strokeStyle = '#8fd8ff'; c.lineWidth = 9; c.stroke();
  c.beginPath(); c.moveTo(128, 96); c.lineTo(140, 138); c.lineTo(182, 140); c.lineTo(148, 166); c.lineTo(160, 208); c.lineTo(128, 184); c.lineTo(96, 208); c.lineTo(108, 166); c.lineTo(74, 140); c.lineTo(116, 138); c.closePath();
  c.fillStyle = '#cfeaff'; c.fill();
  c.fillStyle = '#9fb4c8'; c.font = '600 21px system-ui, sans-serif'; c.textAlign = 'center';
  c.fillText('A E G I S · 7', 128, 292);
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
})();
const shieldPlateGeo = new THREE.BoxGeometry(0.46, 0.62, 0.055);
const shieldPlateSide = new THREE.MeshStandardMaterial({ color: 0x1d1f24, roughness: 0.48, metalness: 0.6 });
const shieldPlateMats = [shieldPlateSide, shieldPlateSide, shieldPlateSide, shieldPlateSide,
  new THREE.MeshStandardMaterial({ map: shieldPlateTex, roughness: 0.42, metalness: 0.35, emissive: 0x1c4d73, emissiveMap: shieldPlateTex, emissiveIntensity: 0.55 }),
  shieldPlateSide];
const shieldBeamGeo = new THREE.CylinderGeometry(0.13, 0.21, 3.6, 10, 1, true);
const shieldBeamMat = new THREE.MeshBasicMaterial({ color: 0x6db9f2, transparent: true, opacity: 0.16, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false });
function buildShieldPads(positions) {
  const baseMat = new THREE.MeshStandardMaterial({ color: 0x23282e, roughness: 0.6, metalness: 0.5 });
  const glowMat = new THREE.MeshStandardMaterial({
    color: 0x33506e, emissive: 0x2f6db3, emissiveIntensity: 1.1, roughness: 0.3, metalness: 0.4,
  });
  for (const [px, pz] of positions) {
    const grp = new THREE.Group();
    const base = new THREE.Mesh(new THREE.BoxGeometry(0.85, 0.07, 0.85), baseMat);
    base.position.y = 0.035; base.receiveShadow = true;
    grp.add(base);
    const plate = new THREE.Mesh(shieldPlateGeo, shieldPlateMats);
    plate.position.set(0, 0.47, 0.02); plate.rotation.x = -0.22; plate.castShadow = true;
    grp.add(plate);
    const nub = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.09, 0.26), baseMat);
    nub.position.set(0, 0.1, 0.05);
    grp.add(nub);
    const beam = new THREE.Mesh(shieldBeamGeo, shieldBeamMat);
    beam.position.y = 1.9;
    grp.add(beam);
    grp.position.set(px, 0, pz);
    worldAdd(grp);
    (buildSink ? buildSink.pads : shieldPads).push({ group: grp, plate, nub, beam, x: px, z: pz, available: true, respawnAt: 0, phase: Math.random() * 6.28 });
  }
}
buildShieldPads(SHIELD_PAD_POS);
function updateShieldPads(now) {
  const feetY = player.pos.y - EYE;
  for (const pad of shieldPads) {
    if (!pad.available && now >= pad.respawnAt) {
      pad.available = true;
      pad.plate.visible = true; pad.nub.visible = true; if (pad.beam) pad.beam.visible = true;
    }
    if (pad.available) {
      pad.plate.rotation.y = pad.phase;
      pad.plate.position.y = 0.47 + Math.sin(now * 0.002 + pad.phase) * 0.03;
      if (pad.beam) { const bp = 1 + Math.sin(now * 0.003 + pad.phase) * 0.18; pad.beam.scale.set(bp, 1, bp); }
      if (running && player.hp > 0 && player.shield < SHIELD_MAX
          && Math.abs(feetY) < 1.6
          && Math.hypot(player.pos.x - pad.x, player.pos.z - pad.z) < 1.15) {
        player.shield = Math.min(SHIELD_MAX, player.shield + SHIELD_PER_PICKUP);
        updateShieldHUD();
        AudioSys.pickup();
        pad.available = false;
        pad.respawnAt = now + SHIELD_PAD_RESPAWN_S * 1000;
        pad.plate.visible = false; pad.nub.visible = false; if (pad.beam) pad.beam.visible = false;
      }
    }
  }
}
function resetShieldPads() {
  for (const pad of shieldPads) {
    pad.available = true; pad.respawnAt = 0;
    pad.plate.visible = true; pad.nub.visible = true; if (pad.beam) pad.beam.visible = true;
  }
}

endMapBuild();   // Training Map build complete (begun before THE LAYOUT)

/* ==================== THE TEMPLE — Prologue map ====================
   Design: MAP-TEMPLE.md. Stone temple grounds in a cliff valley:
   gate + courtyard + grand stairs up to a shrine terrace, keeper's
   quarters west, vehicle court east with THE CAR (extraction).
   Built entirely from the PBR library + the shared prop builders.
   Bots stay on the ground floor (their spawn points are all y=0);
   the terrace is the player's overwatch. */
let sedanMount = null;        // temple vehicle-court mount for the real sedan
let sedanPlaceholder = [];    // box-car meshes, hidden when the real one lands
let boulderMounts = [];       // temple mounts for the scanned boulders
let boulderFallbacks = [];    // procedural rocks, hidden when the scans land
let treeMounts = [], treeFallbacks = [];       // oaks: GLB in, procedural out
let hedgeMounts = [], hedgeFallbacks = [];     // planter hedges (box-hedge GLB)
let bushMounts = [], bushFallbacks = [];       // round-bush GLB + foliage fallbacks
let cypressMounts = [], acaciaMounts = [], fernMounts = [];   // GLB-only dressing
let forestMounts = [];       // the woodland ring (oak/pine/acacia GLBs)
let templeClouds = [];       // dusk-sky cloud sprites (drift in tickAmbient)
/* ---- World life registries (Layer 7): builders register, the
   frame loop animates. swayCloth entries pivot at their top edge
   when pivotTop is set (hanging banners — the geometry is re-based
   so the mesh origin sits on the hang line); flat cloth keeps its
   centre pivot and just wobbles. swayFlora entries are GLB clones
   rocking around their ground origin. Motes are built lazily on the
   first life tick (the shared puff sprite is born later in the
   file) and drift inside fixed boxes per map. ---- */
const swayCloth = [];   // { m, ph, amp, baseRX, baseRZ }
const swayFlora = [];   // { o, ph, amp }
const moteClouds = [];  // { pts, base, ph, n, mapId }
let motesBuilt = false;
function regSwayCloth(m, amp, pivotTop = false) {
  if (!m) return;
  if (pivotTop) {
    // Re-base: move the geometry down half its height and lift the
    // mesh by the same amount — world shape unchanged, but rotation
    // now swings the cloth from its hang line instead of its centre.
    const h = (m.geometry && m.geometry.parameters && m.geometry.parameters.height) || 0;
    if (h) { m.geometry.translate(0, -h / 2, 0); m.position.y += h / 2; }
  }
  swayCloth.push({ m, ph: m.position.x * 1.7 + m.position.z * 2.3, amp, baseRX: m.rotation.x, baseRZ: m.rotation.z });
}
function buildMotes() {
  motesBuilt = true;
  const mk = (parent, mapId, n, boxes, seed) => {
    if (!parent) return;
    const rnd = mulberry(seed);
    const base = new Float32Array(n * 3), ph = new Float32Array(n);
    const pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const b = boxes[Math.floor(rnd() * boxes.length)];
      base[i * 3] = b[0] + rnd() * (b[3] - b[0]);
      base[i * 3 + 1] = b[1] + rnd() * (b[4] - b[1]);
      base[i * 3 + 2] = b[2] + rnd() * (b[5] - b[2]);
      ph[i] = rnd() * Math.PI * 2;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const mat = new THREE.PointsMaterial({
      size: MOTE_SIZE, map: puffTex, color: 0xffe2b0, transparent: true,
      opacity: MOTE_OPACITY, depthWrite: false, blending: THREE.AdditiveBlending,
      sizeAttenuation: true,
    });
    const pts = new THREE.Points(geo, mat);
    pts.frustumCulled = false;
    geo.setDrawRange(0, Math.floor(n * qualityMoteDensity));   // layer 13: ladder density (applyQualityRung re-applies live)
    parent.add(pts);
    moteClouds.push({ pts, base, ph, n, mapId });
  };
  // Temple: courtyard air + the hall's light shafts. Training: lane dust.
  mk(MAPS.temple && MAPS.temple.group, 'temple', 130,
    [[-15, 0.3, -4, 15, 3.4, 25], [-5, 4.8, -20, 5, 7.4, -12.5]], 7007);
  mk(MAPS.training && MAPS.training.group, 'training', 80,
    [[-24, 0.3, -24, 24, 3.2, 24]], 7013);
}
/* Layer 18 firelight registry: buildTempleMap registers each real
   flame light here as it builds (the map builds exactly once, at
   load). { l, base, ph } — base is the light's steady intensity,
   ph its flicker phase (indexed apart so no two pulse together).
   The flicker/steady/off drive lives in tickWorldLife. Declared
   here, above the build, because the build runs at module load. */
const fireLights = [];
function regFireLight(l, base) {
  l.intensity = base;
  fireLights.push({ l, base, ph: 0.7 + fireLights.length * 1.93 });
  return l;
}
function buildTempleMap() {
  beginMapBuild('temple', {
    playerSpawn: { x: 0, z: 24, yaw: 0 },
    spawnPoints: [[-16, 22], [16, 22], [10, -2], [-20, 2], [20, -13], [-6, 24]],
  });
  const S = MAT.building;   // sandstone
  // W: a structural box + its collider (base derived from centre y).
  const W = (w, h, d, mat, x, y, z, prop = true) => {
    const m = solidBox(w, h, d, mat, x, y, z);
    regCollider(x, z, w, d, h, prop, y - h / 2);
    return m;
  };
  const lanternMat = new THREE.MeshStandardMaterial({ color: 0x3a2408, emissive: 0xffa845, emissiveIntensity: 2.2, roughness: 0.6 });
  const leafMat = new THREE.MeshStandardMaterial({ color: 0x445c2a, roughness: 1 });
  const waterMat = new THREE.MeshStandardMaterial({ color: 0x14303e, roughness: 0.12, metalness: 0, envMapIntensity: 1.1, normalMap: RIPPLE_NOR, normalScale: new THREE.Vector2(0.35, 0.35) });
  const clothMat = new THREE.MeshStandardMaterial({ color: 0x6e1f24, roughness: 0.95 });
  const carPaint = new THREE.MeshStandardMaterial({ color: 0x4a1d1d, roughness: 0.35, metalness: 0.6 });
  const carGlass = new THREE.MeshStandardMaterial({ color: 0x10151c, roughness: 0.1, metalness: 0.4 });

  // Ground: dirt everywhere, cobble plaza over the courtyard.
  const dirt = new THREE.Mesh(new THREE.PlaneGeometry(ARENA, ARENA), pbrMat('Ground054', 12, 12, { normalScale: 1.35 }));
  dirt.rotation.x = -Math.PI / 2; dirt.position.y = 0.02; dirt.receiveShadow = true;
  dirt.userData.surface = 'dirt';   // layer 8: temple earth answers soft (see surfaceKindFor)
  worldAdd(dirt); worldShoot(dirt);
  const cobble = new THREE.Mesh(new THREE.PlaneGeometry(38, 28), pbrMat('PavingStones153', 9, 7, { normalScale: 1.5 }));
  cobble.rotation.x = -Math.PI / 2; cobble.position.set(0, 0.045, 13); cobble.receiveShadow = true;
  worldAdd(cobble);

  // Cliff ring (rock) — the valley walls. Dedicated material with a
  // much denser repeat so the texture doesn't smear across 60 m.
  // No walls at all (his call): the valley is open — the horizon is
  // sky, a ridge silhouette and haze. The combat-area rule (tickOOB,
  // red Battlefront-style) is the only boundary.
  const outer = new THREE.Mesh(new THREE.PlaneGeometry(520, 520), pbrMat('Ground054', 110, 110, { normalScale: 1.2 }));
  outer.rotation.x = -Math.PI / 2; outer.position.y = -0.03; outer.receiveShadow = true;
  outer.userData.surface = 'dirt';   // layer 8
  worldAdd(outer);

  // The Gate (south): pillars + lintel + lanterns.
  W(1.3, 5.5, 1.3, S, -3.6, 2.75, 25);
  W(1.3, 5.5, 1.3, S, 3.6, 2.75, 25);
  solidBox(9.5, 1.1, 1.6, S, 0, 5.9, 25);
  regCollider(0, 25, 9.5, 1.6, 1.1, false, 5.35);         // overhead lintel
  solidBox(0.34, 0.34, 0.34, lanternMat, -3.6, 4.6, 24.1, false);
  solidBox(0.34, 0.34, 0.34, lanternMat, 3.6, 4.6, 24.1, false);

  // Courtyard: fountain (hard cover), market stalls (east), crates (west).
  W(4.4, 0.85, 4.4, S, 0, 0.425, 13);
  const water = new THREE.Mesh(new THREE.PlaneGeometry(3.7, 3.7), waterMat);
  water.rotation.x = -Math.PI / 2; water.position.set(0, 0.87, 13);
  worldAdd(water);
  solidBox(0.5, 1.7, 0.5, S, 0, 0.85, 13, false);
  for (const z of [5.5, 12.5, 19.5]) {                    // stalls
    W(1.3, 1.05, 3.6, MAT.crate, 12.5, 0.525, z);
    for (const [px, pz] of [[11.7, z - 1.6], [13.3, z - 1.6], [11.7, z + 1.6], [13.3, z + 1.6]])
      solidBox(0.12, 2.3, 0.12, MAT.woodDark, px, 1.15, pz, false);
    solidBox(2.6, 0.09, 4.2, MAT.crate, 12.5, 2.35, z, false);
  }
  crate(-11, 6, 1.6, 1.6, 1.6);
  crate(-12.5, 12, 2, 2, 1.1);
  crate(-10.5, 18.5, 1.4, 1.4, 1.4);
  crate(-13, 19.8, 1.2, 1.2, 1.2, MAT.camo);
  barrelCluster(-14.5, 3.5, [[0, 0], [0.95, 0.3], [0.3, 0.95]]);
  // Foliage: displaced-icosahedron clusters, flat-shaded, three
  // greens. The displacement is a hash of position, so the surface
  // stays watertight; it reads as a leafy mass, not a balloon —
  // the old sphere trees were the #1 "Roblox" tell.
  const foliageMats = [0x3f5a24, 0x49682c, 0x354d1f].map(c => new THREE.MeshStandardMaterial({ color: c, roughness: 1, flatShading: true }));
  const foliage = (x, y, z, r, mi, seed) => {
    const geo = new THREE.IcosahedronGeometry(r, 1);
    const pa = geo.attributes.position; const v = new THREE.Vector3();
    for (let i = 0; i < pa.count; i++) {
      v.fromBufferAttribute(pa, i);
      const n = 1 + 0.15 * Math.sin(v.x * 4.3 + seed) * Math.sin(v.y * 5.1 + seed * 1.7) * Math.sin(v.z * 4.7 + seed * 0.6);
      v.multiplyScalar(n);
      pa.setXYZ(i, v.x, v.y * 0.8, v.z);
    }
    geo.computeVertexNormals();
    const m = new THREE.Mesh(geo, foliageMats[mi % foliageMats.length]);
    m.position.set(x, y, z); m.castShadow = true;
    worldAdd(m); worldShoot(m);
    return m;
  };
  // Procedural rock blob (fallback if the scanned boulder fails).
  const rockBlob = (r) => {
    const geo = new THREE.IcosahedronGeometry(r, 1);
    const pa = geo.attributes.position; const v = new THREE.Vector3();
    for (let i = 0; i < pa.count; i++) {
      v.fromBufferAttribute(pa, i);
      const n = 1 + 0.16 * Math.sin(v.x * 5.1 + r) * Math.sin(v.y * 6.3 + r * 2.0) * Math.sin(v.z * 4.7 + r * 0.7);
      v.multiplyScalar(n);
      pa.setXYZ(i, v.x, v.y * 0.72, v.z);
    }
    geo.computeVertexNormals();
    const m = new THREE.Mesh(geo, MAT.rock);
    m.castShadow = true; m.receiveShadow = true;
    return m;
  };
  // Photoscanned boulders (Poly Haven CC0) at the cliff bases —
  // real scanned rock breaks up the smooth valley walls.
  for (const [bx, bz, bs] of [[-24, -24, 1.7], [24, -20, 2.2], [-26, 8, 1.3], [26, 14, 1.9], [-22, 26, 1.1], [21, -24, 1.5], [-20, -16, 0.9], [23, 21, 0.85], [-44, -30, 2.4], [40, -44, 2.8], [-46, 18, 2.2], [30, 46, 2.6], [46, 30, 2.0], [-28, 45, 2.3]]) {
    const mnt = new THREE.Group();
    mnt.position.set(bx, 0, bz);
    worldAdd(mnt);
    boulderMounts.push({ mnt, s: bs, rot: bx * 1.71 + bz * 0.37 });
    const fb = rockBlob(bs * 0.95);
    fb.position.set(bx, bs * 0.2, bz);
    worldAdd(fb); worldShoot(fb);
    boulderFallbacks.push(fb);
  }
  // Gate planters: stone + hedge. (Sandbags were training-map kit —
  // military props in a temple broke the look; coherence pass.)
  const planter = (x, z) => {
    W(3.6, 0.95, 1.0, S, x, 0.475, z, true);
    const h = foliage(x, 1.32, z, 1.02, 1, x * 0.7);
    h.scale.set(1.75, 0.55, 0.52);
    hedgeFallbacks.push(h);
    hedgeMounts.push({ x, z, y: 0.9, s: 1, rot: 0 });
  };
  planter(-8, 24); planter(8, 24);
  const tree = (x, z, s = 1) => {
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.13 * s, 0.30 * s, 2.9 * s, 7), MAT.woodDark);
    trunk.position.set(x, 1.45 * s, z); trunk.castShadow = true;
    worldAdd(trunk); worldShoot(trunk);
    treeFallbacks.push(trunk);
    regCollider(x, z, 0.6, 0.6, 2.9, true);
    for (const [ang, tilt, len] of [[0.4, 0.65, 1.5], [2.5, 0.85, 1.25], [4.4, 0.55, 1.6]]) {
      const b = new THREE.Mesh(new THREE.CylinderGeometry(0.045 * s, 0.10 * s, len * s, 6), MAT.woodDark);
      b.position.set(x + Math.cos(ang) * 0.5 * s, (2.9 + len * 0.30) * s, z + Math.sin(ang) * 0.5 * s);
      b.rotation.set(Math.sin(ang) * tilt, 0, -Math.cos(ang) * tilt);
      b.castShadow = true;
      worldAdd(b); worldShoot(b);
      treeFallbacks.push(b);
    }
    treeFallbacks.push(foliage(x, 4.0 * s, z, 1.8 * s, 0, x + z));
    treeFallbacks.push(foliage(x + 1.05 * s, 3.35 * s, z + 0.4 * s, 1.18 * s, 1, x * 1.3));
    treeFallbacks.push(foliage(x - 0.95 * s, 3.45 * s, z - 0.5 * s, 1.08 * s, 2, z * 1.7));
    treeFallbacks.push(foliage(x + 0.2 * s, 4.75 * s, z - 0.3 * s, 1.12 * s, 1, x - z));
    treeMounts.push({ x, z, y: 0, s, rot: (x * 1.37 + z * 0.91) % 6.28 });
  };
  tree(-14, 23); tree(15.5, 22.5); tree(16, 3); tree(-23.5, 19.5, 0.9);
  // Real-model dressing (vinish.dev GLBs — loader below; bushes keep a
  // foliage fallback, the rest are pure dressing if a file fails).
  for (const [cx, cz, cy] of [[-5.4, 21.5, 0], [5.4, 21.5, 0], [-3.2, -10.6, 4.5], [3.2, -10.6, 4.5]]) {
    cypressMounts.push({ x: cx, z: cz, y: cy, s: 1, rot: cx * 0.7 + cz });
    if (cy === 0) regCollider(cx, cz, 0.55, 0.55, 3, true);
  }
  acaciaMounts.push({ x: -31, z: -14, y: 0, s: 1.15, rot: 0.8 }, { x: 28, z: 30, y: 0, s: 1.0, rot: 2.4 });
  for (const [bx, bz, bs] of [[10.8, 8.5, 1], [-17, 8, 1.15], [3.6, 16.9, 0.9], [-3.6, 16.9, 1.05], [-7.8, 0.6, 0.95], [14, -12, 1.1]]) {
    bushMounts.push({ x: bx, z: bz, y: 0, s: bs, rot: bx * 1.13 + bz * 0.53 });
    const fb = foliage(bx, 0.72 * bs, bz, 0.95 * bs, Math.abs(Math.round(bx + bz)) % 3, bx - bz);
    fb.scale.y = 0.78;
    bushFallbacks.push(fb);
  }
  for (const [fx, fz, fy] of [[2.8, -10.9, 4.5], [-2.8, -10.9, 4.5], [-16.5, 15.8, 0], [11.9, 20.9, 0], [-7.4, 22.6, 0]])
    fernMounts.push({ x: fx, z: fz, y: fy, s: 1, rot: fx * 0.9 + fz * 1.7 });
  // The forest ring: same vinish trees, dozens of them, so the
  // village sits in woodland instead of on a bare plain.
  {
    let seed = 1234567;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < 90; i++) {
      const ang = rnd() * Math.PI * 2;
      const rad = 36 + Math.pow(rnd(), 0.8) * 62;
      const x = Math.cos(ang) * rad, z = Math.sin(ang) * rad;
      if (z > 24 && Math.abs(x) < 8.5) continue;
      if (Math.hypot(x - 19.5, z + 7) < 8) continue;
      const kind = rnd();
      forestMounts.push({
        x, z, y: 0, s: 0.85 + rnd() * 0.5, rot: rnd() * 6.28,
        file: kind < 0.52 ? 'oak-tree.glb' : kind < 0.82 ? 'pine-tree.glb' : 'acacia-tree.glb',
        th: kind < 0.52 ? 9.5 : kind < 0.82 ? 13 : 8
      });
      // Trunk collider from the same mount numbers (see FOREST_TRUNK_*
      // up top). Runs inside the temple build, so regCollider routes
      // it into the temple map's own collider list via the build sink.
      regCollider(x, z, FOREST_TRUNK_W, FOREST_TRUNK_W, FOREST_TRUNK_H, false);
    }
  }

  // ---- Distant world (Layer 11, knobs up top): depth past the
  // treeline. Ridge rings are vertical silhouette bands whose top
  // edge undulates on seeded sines; MeshBasicMaterial + scene.fog
  // means distance itself paints the haze gradient — the colour
  // steps toward FOG_COLOR as the ring gets farther, and the far
  // ring never crosses FOG_FAR, so it can't flatten into a pale
  // band (the deleted white-wall ring was pale with no fog blend).
  // The far tree band is two InstancedMeshes (static matrices, no
  // per-frame cost, no colliders — it lives past the OOB line). ----
  {
    let dseed = 20261201;
    const drnd = () => (dseed = (dseed * 16807) % 2147483647) / 2147483647;
    const mkRidge = (radius, maxH, color) => {
      const SEG = 160;
      const ph = [drnd() * 6.283, drnd() * 6.283, drnd() * 6.283];
      const pos = [], idx = [];
      for (let i = 0; i <= SEG; i++) {
        const t = (i / SEG) * Math.PI * 2;
        // ~0.10..1.00 of maxH — smooth rolling crest, never a sawtooth
        const n = 0.55 + 0.24 * Math.sin(3 * t + ph[0]) + 0.13 * Math.sin(7 * t + ph[1]) + 0.08 * Math.sin(13 * t + ph[2]);
        const x = Math.cos(t) * radius, z = Math.sin(t) * radius;
        pos.push(x, -2, z, x, Math.max(2.5, maxH * n), z);
        if (i < SEG) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setIndex(idx);
      const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color, fog: true, side: THREE.DoubleSide }));
      worldAdd(m);
      return m;
    };
    mkRidge(RIDGE1_R, RIDGE1_H, RIDGE1_COLOR);
    mkRidge(RIDGE2_R, RIDGE2_H, RIDGE2_COLOR);

    // Far woodland band: clumped placement (angular density wave so
    // the line breathes — thickets and gaps, not a hedge), split
    // between pine cones and oak blobs by the same 52/30/18-ish
    // family mix as the near forest.
    const spots = [];
    const clumpPh = drnd() * 6.283;
    for (let i = 0; i < FAR_TREE_COUNT; i++) {
      const ang = drnd() * Math.PI * 2;
      const density = 0.55 + 0.45 * Math.sin(2 * ang + clumpPh) * Math.sin(ang * 0.5 + clumpPh * 2.0);
      if (drnd() > density + 0.25) continue;
      const rad = FAR_TREE_RMIN + Math.pow(drnd(), 0.9) * (FAR_TREE_RMAX - FAR_TREE_RMIN);
      const kind = drnd();
      spots.push({
        x: Math.cos(ang) * rad, z: Math.sin(ang) * rad,
        s: 0.8 + drnd() * 0.8, rot: drnd() * 6.28,
        pine: kind < 0.55
      });
    }
    const farMat = new THREE.MeshStandardMaterial({ color: FAR_TREE_COLOR, roughness: 1, flatShading: true });
    const dummy = new THREE.Object3D();
    const mkBand = (list, geo) => {
      if (!list.length) return;
      const im = new THREE.InstancedMesh(geo, farMat, list.length);
      list.forEach((sp, i) => {
        dummy.position.set(sp.x, 0, sp.z);
        dummy.rotation.set(0, sp.rot, 0);
        dummy.scale.setScalar(sp.s);
        dummy.updateMatrix();
        im.setMatrixAt(i, dummy.matrix);
      });
      im.instanceMatrix.needsUpdate = true;
      im.castShadow = false; im.receiveShadow = false;
      im.frustumCulled = false;   // instances ring the whole map; base-geometry bounds would cull wrong
      worldAdd(im);
    };
    const pineGeo = new THREE.ConeGeometry(2.3, 11.5, 7); pineGeo.translate(0, 5.1, 0);
    const oakGeo = new THREE.IcosahedronGeometry(3.4, 1); oakGeo.scale(1, 0.82, 1); oakGeo.translate(0, 6.4, 0);
    mkBand(spots.filter(s => s.pine), pineGeo);
    mkBand(spots.filter(s => !s.pine), oakGeo);
  }

  // ---- Dusk sky (Layer 2): the painted gradient dome + sprite sun
  // are GONE — they sat in front of the Qwantani HDRI and hid the
  // photograph, which is why Temple's sky read flat while Training's
  // read real. Temple now shows the same photographic sky as every
  // other scene (scene.background), and the drifting cloud sprites
  // stay on top of it at reduced opacity for parallax the static
  // photo can't give. (The forest carries the horizon, as before.) ----
  {
    const cloudCv = document.createElement('canvas'); cloudCv.width = 256; cloudCv.height = 128;
    const cc = cloudCv.getContext('2d');
    for (let i = 0; i < 16; i++) {
      const x = 30 + Math.random() * 196, y = 44 + Math.random() * 40, r = 16 + Math.random() * 30;
      const cg = cc.createRadialGradient(x, y, 2, x, y, r);
      cg.addColorStop(0, 'rgba(255,255,255,.5)'); cg.addColorStop(1, 'rgba(255,255,255,0)');
      cc.fillStyle = cg; cc.beginPath(); cc.arc(x, y, r, 0, 6.29); cc.fill();
    }
    const cloudTex = new THREE.CanvasTexture(cloudCv);
    for (let i = 0; i < 12; i++) {
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: cloudTex, color: 0xf5d9bd, fog: false, depthWrite: false, transparent: true, opacity: (0.45 + Math.random() * 0.3) * 0.7 }));
      const ang = Math.random() * Math.PI * 2, rad = 130 + Math.random() * 60;
      sp.position.set(Math.cos(ang) * rad, 46 + Math.random() * 38, Math.sin(ang) * rad);
      sp.scale.set(46 + Math.random() * 44, 15 + Math.random() * 10, 1);
      sp.userData.v = 0.5 + Math.random() * 0.7;
      worldAdd(sp);
      templeClouds.push(sp);
    }
    // (The pale ridge ring that read as a white wall is gone — the
    // forest and the HDRI sky carry the horizon now.)
  }

  // ---- Reflecting pool down the plaza axis + moss on the stone ----
  {
    W(0.55, 0.32, 8.95, S, -2.05, 0.16, 6.5, true);
    W(0.55, 0.32, 8.95, S, 2.05, 0.16, 6.5, true);
    W(4.7, 0.32, 0.55, S, 0, 0.16, 2.3, true);
    W(4.7, 0.32, 0.55, S, 0, 0.16, 10.7, true);
    const bed = new THREE.Mesh(new THREE.PlaneGeometry(3.6, 7.9), new THREE.MeshStandardMaterial({ color: 0x08131a, roughness: 0.95 }));
    bed.rotation.x = -Math.PI / 2; bed.position.set(0, 0.02, 6.5); bed.receiveShadow = true;
    worldAdd(bed);
    const pool = new THREE.Mesh(new THREE.PlaneGeometry(3.6, 7.9),
      new THREE.MeshStandardMaterial({ color: 0x1b3542, roughness: 0.045, metalness: 0, envMapIntensity: 1.55, normalMap: RIPPLE_NOR, normalScale: new THREE.Vector2(0.4, 0.4), transparent: true, opacity: 0.96 }));
    pool.rotation.x = -Math.PI / 2; pool.position.set(0, 0.17, 6.5);
    worldAdd(pool);
    const mossCv = document.createElement('canvas'); mossCv.width = mossCv.height = 256;
    const mc = mossCv.getContext('2d');
    for (let i = 0; i < 120; i++) {
      const x = Math.random() * 256, y = 90 + Math.pow(Math.random(), 0.6) * 166, r = 6 + Math.random() * 22;
      const g = mc.createRadialGradient(x, y, 1, x, y, r);
      const col = ['74,96,44', '93,122,56', '60,82,38'][i % 3];
      g.addColorStop(0, `rgba(${col},${0.28 + Math.random() * 0.3})`); g.addColorStop(1, `rgba(${col},0)`);
      mc.fillStyle = g; mc.beginPath(); mc.arc(x, y, r, 0, 6.29); mc.fill();
    }
    const mossTex = new THREE.CanvasTexture(mossCv);
    const mossMat = new THREE.MeshStandardMaterial({ map: mossTex, transparent: true, roughness: 1, metalness: 0, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
    const moss = (x, y, z, w, h, ry) => {
      const p = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mossMat);
      p.position.set(x, y, z); p.rotation.y = ry;
      worldAdd(p);
    };
    moss(-8, 0.5, 24.53, 3.3, 0.85, Math.PI);    // gate planters
    moss(8, 0.5, 24.53, 3.3, 0.85, Math.PI);
    moss(-3.6, 0.85, 24.32, 1.5, 1.7, Math.PI);  // gate pillars
    moss(3.6, 0.85, 24.32, 1.5, 1.7, Math.PI);
    moss(0, 0.28, 2.04, 3.4, 0.5, 0);            // bottom stair face
    moss(0, 0.18, 10.99, 4.4, 0.36, Math.PI);    // pool rim, south
    moss(0, 0.18, 2.01, 4.4, 0.36, 0);           // pool rim, north
  // Rustic pass: fallen column + capital on the terrace, rubble at
  // wall bases, vines hanging off the gate lintel, moss up the stairs.
  const colF = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 4.2, 12), S);
  colF.rotation.set(0, 0.4, Math.PI / 2);
  colF.position.set(-6.5, 4.92, -8.5);
  colF.castShadow = true; colF.receiveShadow = true;
  worldAdd(colF); worldShoot(colF);
  const capF = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.35, 1.15), S);
  capF.position.set(-4.15, 4.68, -9.35); capF.rotation.set(0.2, 0.5, 0.12);
  capF.castShadow = true;
  worldAdd(capF); worldShoot(capF);
  for (const [rx, rz] of [[-3.1, 22.8], [4.9, 23.0], [-4.9, 0.9], [5.3, 1.9], [-7.9, -3.2], [15.4, -13.6]]) {
    for (let i = 0; i < 4; i++) {
      const r = rockBlob(0.2 + Math.random() * 0.3);
      r.position.set(rx + (Math.random() - 0.5) * 1.4, 0.1, rz + (Math.random() - 0.5) * 1.4);
      r.rotation.y = Math.random() * 3;
      worldAdd(r); worldShoot(r);
    }
  }
  const vineTex = mossTex.clone();
  vineTex.wrapT = THREE.RepeatWrapping; vineTex.repeat.y = -1; vineTex.needsUpdate = true;
  const vineMat = new THREE.MeshStandardMaterial({ map: vineTex, transparent: true, roughness: 1, metalness: 0, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, side: THREE.DoubleSide });
  for (const vx of [-2.6, -0.9, 1.4, 2.9]) {
    const v = new THREE.Mesh(new THREE.PlaneGeometry(1.15, 2.4), vineMat);
    v.position.set(vx, 4.25, 24.16);
    v.rotation.y = Math.PI;
    worldAdd(v);
  }
  moss(1.2, 1.25, 0.14, 2.4, 0.5, 0);
  moss(-1.1, 2.75, -2.71, 2.4, 0.5, 0);
  moss(0.9, 3.75, -4.61, 2.4, 0.5, 0);
  }

  /* ---- Layer 1 set dressing (Temple): the same edge-killers as
     Training — grime at stone bases, wear on the walked paths,
     grit on the plaza. Cobble sits at y 0.045, dirt at 0.02. ---- */
  for (const px of [-3.6, 3.6]) {                    // gate pillars
    grimeStrip(1.3, px, 25.66, 0);
    grimeStrip(1.3, px, 24.34, Math.PI);
  }
  grimeStrip(1.3, -2.94, 25, Math.PI / 2);
  grimeStrip(1.3, 2.94, 25, -Math.PI / 2);
  grimeStrip(4.4, 0, 15.21, 0, 0, 0.55);             // fountain base
  grimeStrip(4.4, 0, 10.79, Math.PI, 0, 0.55);
  grimeStrip(4.4, -2.21, 13, -Math.PI / 2, 0, 0.55);
  grimeStrip(4.4, 2.21, 13, Math.PI / 2, 0, 0.55);
  for (const sz of [5.5, 12.5, 19.5])                // stall fronts
    grimeStrip(3.6, 11.84, sz, -Math.PI / 2);
  wearPatch(8, 0, 20.5, 0.065, 0.85, 71);            // gate path
  wearPatch(10, 0, 13, 0.065, 0.7, 72);              // fountain apron
  wearPatch(7, 9.5, 12.5, 0.065, 0.8, 73);           // stall front
  wearPatch(7, 0, 4, 0.065, 0.8, 74);                // stair base
  wearPatch(7, -11.5, 12, 0.04, 0.8, 75);            // dirt by the crates
  wearPatch(6, 0, 27.5, 0.04, 0.75, 76);             // outside the gate
  rubbleCluster(-5.2, 23.4, 33, 5, 1.15, 0.05);
  rubbleCluster(5.6, 21.8, 34, 5, 1.15, 0.05);
  debrisScatter(0, 13, 30, 22, 30, 31, 0.05);
  debrisScatter(-14, 10, 10, 18, 20, 32, 0.03);

  // Grand Stairs: 9 stone steps, 0.5 rise, courtyard -> terrace (top 4.5).
  for (let i = 0; i < 9; i++) {
    const top = (i + 1) * 0.5, zc = 1.55 - i * 0.95;
    W(11, top, 0.98, S, 0, top / 2, zc, false);
    solidBox(0.7, top + 0.55, 0.98, S, -5.85, (top + 0.55) / 2, zc);
    regCollider(-5.85, zc, 0.7, 0.98, top + 0.55, true);
    solidBox(0.7, top + 0.55, 0.98, S, 5.85, (top + 0.55) / 2, zc);
    regCollider(5.85, zc, 0.7, 0.98, top + 0.55, true);
  }

  // Shrine Terrace (top y=4.5): slab, parapets, colonnade.
  const terraceSlab = W(32, 4.5, 15, S, 0, 2.25, -13.5, false);
  // Layer 6: the shared MAT.building tiles 2x2 over ANY box — on a
  // 32x15 m slab that made door-sized bricks. The slab gets its own
  // footprint-scaled repeat (~2.5 m per tile) + deeper normals.
  terraceSlab.material = pbrMat('Bricks113A', 13, 6, { normalScale: 1.25 });
  W(0.5, 0.8, 15, S, -15.75, 4.9, -13.5, true);
  W(0.5, 0.8, 15, S, 15.75, 4.9, -13.5, true);
  W(9, 0.8, 0.5, S, -11.5, 4.9, -20.75, true);
  W(9, 0.8, 0.5, S, 11.5, 4.9, -20.75, true);
  for (const x of [-14, -7, 7, 14]) W(0.95, 4.2, 0.95, S, x, 6.6, -7.2, true);
  for (const z of [-11, -16]) { W(0.95, 4.2, 0.95, S, -14, 6.6, z, true); W(0.95, 4.2, 0.95, S, 14, 6.6, z, true); }
  solidBox(7.5, 0.5, 1.1, S, -10.5, 8.95, -7.2, false);
  solidBox(7.5, 0.5, 1.1, S, 10.5, 8.95, -7.2, false);

  // Shrine Hall (on the terrace): walls, door gap south, altar inside.
  W(5.3, 4, 0.5, S, -3.85, 6.5, -12, true);
  W(5.3, 4, 0.5, S, 3.85, 6.5, -12, true);
  solidBox(2.4, 1.2, 0.5, S, 0, 7.9, -12, false);
  regCollider(0, -12, 2.4, 0.5, 1.2, false, 7.3);         // door lintel
  W(13, 4, 0.5, S, 0, 6.5, -20.75, true);
  W(0.5, 4, 8.25, S, -6.25, 6.5, -16.4, true);
  W(0.5, 4, 8.25, S, 6.25, 6.5, -16.4, true);
  solidBox(14, 0.35, 10, MAT.roof, 0, 8.85, -16.4, false);
  regCollider(0, -16.4, 14, 10, 0.35, false, 8.7);        // roof slab (overhead)
  W(2.6, 1.05, 1.0, S, 0, 5.03, -19.3, true);
  regSwayCloth(solidBox(2.7, 0.12, 1.1, clothMat, 0, 5.6, -19.3, false), LIFE_CLOTH_AMP);   // altar canopy stirs
  for (const x of [-2.2, 2.2]) {                          // candle stands
    solidBox(0.12, 1.1, 0.12, MAT.woodDark, x, 5.05, -18.6, false);
    solidBox(0.16, 0.22, 0.16, lanternMat, x, 5.7, -18.6, false);
  }
  solidBox(0.3, 0.3, 0.3, lanternMat, -1.6, 7.4, -11.6, false);
  solidBox(0.3, 0.3, 0.3, lanternMat, 1.6, 7.4, -11.6, false);

  // Keeper's Quarters (west, ground floor): the Driver's room.
  W(0.4, 3, 6, S, -21.3, 1.5, 13, true);
  W(7, 3, 0.4, S, -18, 1.5, 10.2, true);
  W(7, 3, 0.4, S, -18, 1.5, 15.8, true);
  W(0.4, 3, 2.2, S, -14.7, 1.5, 11.3, true);
  W(0.4, 3, 2.2, S, -14.7, 1.5, 14.7, true);
  solidBox(0.4, 0.9, 1.6, S, -14.7, 2.55, 13, false);
  regCollider(-14.7, 13, 0.4, 1.6, 0.9, false, 2.1);      // quarters door lintel
  solidBox(7.6, 0.25, 6.6, MAT.crate, -18, 3.15, 13, false);
  regCollider(-18, 13, 7.6, 6.6, 0.25, false, 3.0);       // quarters roof
  W(2.0, 0.5, 0.9, clothMat, -20, 0.25, 11.5, true);      // cot
  W(0.6, 1.9, 1.2, MAT.woodDark, -21, 0.95, 14.8, true);  // locker (his old kit lives here)

  // Vehicle Court (east, ground floor): crates, hesco line, THE CAR.
  crate(15, -3, 1.8, 1.8, 1.2);
  crate(22, -13, 2, 2, 1.6);
  crate(23.5, -11.5, 1.2, 1.2, 1.2);
  barrelCluster(14, -12.5, [[0, 0], [0.9, -0.4], [0.2, -1]]);
  W(1.6, 1.1, 4.6, S, 20, 0.55, 1.5, true);               // low stone wall (was a hesco — same coherence pass)
  // THE CAR: the real Fab sedan loads async into sedanMount; the
  // box placeholder stands in until it lands and stays as fallback.
  sedanMount = new THREE.Group();
  sedanMount.position.set(19.5, 0, -7);
  worldAdd(sedanMount);
  const ph = [];
  ph.push(solidBox(1.8, 0.62, 4.5, carPaint, 19.5, 0.58, -7));
  regCollider(19.5, -7, 1.9, 4.6, 1.25, true);
  ph.push(solidBox(1.62, 0.55, 2.3, carGlass, 19.5, 1.16, -6.8, false));
  const wheelGeo = new THREE.CylinderGeometry(0.34, 0.34, 0.24, 14);
  for (const [wx, wz] of [[18.6, -8.45], [20.4, -8.45], [18.6, -5.55], [20.4, -5.55]]) {
    const wh = new THREE.Mesh(wheelGeo, MAT.tire);
    wh.rotation.z = Math.PI / 2;
    wh.position.set(wx, 0.34, wz); wh.castShadow = true;
    worldAdd(wh); worldShoot(wh);
    ph.push(wh);
  }
  ph.push(solidBox(0.34, 0.12, 0.06, lanternMat, 18.95, 0.62, -9.26, false));
  ph.push(solidBox(0.34, 0.12, 0.06, lanternMat, 20.05, 0.62, -9.26, false));
  sedanPlaceholder = ph;
  const ring = new THREE.Mesh(
    new THREE.TorusGeometry(1.6, 0.07, 8, 32),
    new THREE.MeshBasicMaterial({ color: 0xd8b25c, transparent: true, opacity: 0.85 })
  );
  ring.rotation.x = Math.PI / 2;
  ring.position.set(19.5, 0.15, -1.5);
  worldAdd(ring);                                          // extraction marker (story mode wires it up)

  /* ---- Layer 6 set dressing (Temple deepening): the terrace, hall
     interior, keeper's quarters, stairs and vehicle court get the
     density Layer 1 gave Training — grime at every base, wear where
     feet actually go, and props that say what each space IS.
     Terrace/hall floor is y=4.5; everything else stands on y=0.
     Pure dressing (no new colliders), no story beats touched. ---- */
  const L6 = mulberry(6006);
  // Moss decal (own canvas — the pool block's moss helper is scoped
  // inside its block): soft green blotches, heavier toward the base.
  const moss6Tex = (() => {
    const cv = document.createElement('canvas'); cv.width = cv.height = 256;
    const c = cv.getContext('2d');
    for (let i = 0; i < 130; i++) {
      const x = L6() * 256, y = 80 + Math.pow(L6(), 0.6) * 176, r = 6 + L6() * 22;
      const g = c.createRadialGradient(x, y, 1, x, y, r);
      const col = ['74,96,44', '93,122,56', '60,82,38'][i % 3];
      g.addColorStop(0, `rgba(${col},${0.26 + L6() * 0.3})`); g.addColorStop(1, `rgba(${col},0)`);
      c.fillStyle = g; c.beginPath(); c.arc(x, y, r, 0, 6.29); c.fill();
    }
    return new THREE.CanvasTexture(cv);
  })();
  const moss6Mat = new THREE.MeshStandardMaterial({ map: moss6Tex, transparent: true, roughness: 1, metalness: 0, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
  const moss6 = (x, y, z, w, h, ry) => {
    const p = new THREE.Mesh(new THREE.PlaneGeometry(w, h), moss6Mat);
    p.position.set(x, y, z); p.rotation.y = ry;
    worldAdd(p);
  };

  // -- SHRINE TERRACE (floor y 4.5): wear where the beats walk --
  wearPatch(8, 0, -9.6, 4.53, 0.8, 81);              // hall-door apron
  wearPatch(7, 0, -7.6, 4.53, 0.7, 82);              // stair-top landing
  wearPatch(9, -13.5, -13.5, 4.53, 0.65, 83);        // west colonnade walk
  wearPatch(9, 13.5, -13.5, 4.53, 0.65, 84);         // east colonnade walk
  wearPatch(6, -8, -18.5, 4.53, 0.6, 85);            // NW terrace corner
  wearPatch(6, 8, -18.5, 4.53, 0.6, 86);             // NE terrace corner
  grimeStrip(5.3, -3.85, -11.74, 0, 4.5);            // hall front, west of door
  grimeStrip(5.3, 3.85, -11.74, 0, 4.5);             // hall front, east of door
  grimeStrip(15, -15.49, -13.5, Math.PI / 2, 4.5);   // west parapet, inner face
  grimeStrip(15, 15.49, -13.5, -Math.PI / 2, 4.5);   // east parapet, inner face
  grimeStrip(9, -11.5, -20.49, 0, 4.5);              // north parapet, west run
  grimeStrip(9, 11.5, -20.49, 0, 4.5);               // north parapet, east run
  for (const px of [-14, -7, 7, 14]) grimeStrip(0.95, px, -6.71, 0, 4.5, 0.6);   // colonnade pillar bases
  for (const pz of [-11, -16]) for (const px of [-14, 14])
    grimeStrip(0.95, px + (px < 0 ? 0.49 : -0.49), pz, px < 0 ? Math.PI / 2 : -Math.PI / 2, 4.5, 0.6);
  // Braziers flanking the hall door: stone pedestal + cap + coals.
  for (const bx of [-1.95, 1.95]) {
    solidBox(0.52, 0.95, 0.52, S, bx, 4.98, -10.85, false);
    solidBox(0.62, 0.1, 0.62, MAT.woodDark, bx, 5.5, -10.85, false);
    solidBox(0.4, 0.16, 0.4, lanternMat, bx, 5.6, -10.85, false);
    // Layer 18: a real light at the coals (no shadows) — the fire
    // now lights the door apron and the hall front around it.
    const fl = new THREE.PointLight(FIRE_COLOR, 0, FIRE_BRAZIER_DIST, FIRE_DECAY);
    fl.position.set(bx, 5.85, -10.85);
    worldAdd(fl); regFireLight(fl, FIRE_BRAZIER_I);
  }
  // Broken column drums near the fallen column + toppled baluster.
  for (const [dx, dz, dr] of [[-8.6, -10.2, 0.5], [-9.8, -8.9, 1.9], [-7.6, -11.8, 2.8]]) {
    const drum = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 1.15, 12), S);
    drum.rotation.set(Math.PI / 2, 0, dr);
    drum.position.set(dx, 4.92, dz);
    drum.castShadow = true; drum.receiveShadow = true;
    worldAdd(drum); worldShoot(drum);
  }
  const bal = solidBox(0.32, 0.32, 1.5, S, 3.1, 4.66, -6.9, false);
  bal.rotation.y = 0.7;
  // Lantern posts at the stair head.
  for (const px of [-6.7, 6.7]) {
    solidBox(0.3, 1.15, 0.3, S, px, 5.08, -6.7, false);
    solidBox(0.34, 0.34, 0.34, lanternMat, px, 5.8, -6.7, false);
    // Layer 18: each post throws a small pool onto the top steps.
    const lfl = new THREE.PointLight(FIRE_COLOR_LANTERN, 0, FIRE_LANTERN_DIST, FIRE_DECAY);
    lfl.position.set(px, 5.95, -6.7);
    worldAdd(lfl); regFireLight(lfl, FIRE_LANTERN_I);
  }
  rubbleCluster(-13.6, -19.9, 91, 5, 1.0, 4.5);
  rubbleCluster(13.8, -7.9, 92, 4, 0.9, 4.5);
  rubbleCluster(-6.2, -18.9, 93, 4, 0.9, 4.5);
  debrisScatter(0, -13.5, 26, 12, 22, 94, 4.52);
  for (const [fx, fz] of [[-15.2, -20.1], [15.2, -20.1], [-15.1, -8.8], [15.1, -8.8], [-5.9, -11.3], [5.9, -11.3]])
    fernMounts.push({ x: fx, z: fz, y: 4.5, s: 1, rot: fx * 0.9 + fz * 1.7 });
  moss6(-11, 1.6, -5.98, 8, 2.8, 0);                 // terrace south face, west
  moss6(11, 1.6, -5.98, 8, 2.8, 0);                  // terrace south face, east
  grimeStrip(9.6, -11.2, -5.98, 0);                  // terrace base, west of stairs
  grimeStrip(9.6, 11.2, -5.98, 0);                   // terrace base, east of stairs

  // -- GRAND STAIRS: moss creeping up the risers --
  moss6(1.4, 0.28, 2.06, 2.6, 0.5, 0);               // bottom riser
  moss6(-1.6, 2.28, -1.74, 2.6, 0.5, 0);             // mid riser
  moss6(1.1, 4.28, -5.54, 2.6, 0.5, 0);              // top riser

  // -- SHRINE HALL INTERIOR (floor y 4.5): a room, not a box --
  const hallFloor = new THREE.Mesh(new THREE.PlaneGeometry(12.4, 8.3), pbrMat('PavingStones153', 5, 3.5, { normalScale: 1.4 }));
  hallFloor.rotation.x = -Math.PI / 2; hallFloor.position.set(0, 4.53, -16.4);
  hallFloor.receiveShadow = true;
  worldAdd(hallFloor);
  solidBox(1.7, 0.03, 6.2, clothMat, 0, 4.56, -15.9, false);   // runner, door -> altar
  wearPatch(5, 0, -18.2, 4.6, 0.85, 87);             // before the altar
  wearPatch(4, 0, -12.9, 4.6, 0.8, 88);              // just inside the door
  grimeStrip(12.4, 0, -20.48, 0, 4.5);               // north wall base, inside
  grimeStrip(8.25, -5.98, -16.4, Math.PI / 2, 4.5);  // west wall base, inside
  grimeStrip(8.25, 5.98, -16.4, -Math.PI / 2, 4.5);  // east wall base, inside
  grimeStrip(5.3, -3.85, -12.27, Math.PI, 4.5);      // south wall base, inside W
  grimeStrip(5.3, 3.85, -12.27, Math.PI, 4.5);       // south wall base, inside E
  // Offering table before the altar.
  solidBox(1.9, 0.09, 0.65, MAT.woodDark, 0, 5.28, -18.1, false);
  for (const [lx, lz] of [[-0.85, -17.9], [0.85, -17.9], [-0.85, -18.3], [0.85, -18.3]])
    solidBox(0.09, 0.75, 0.09, MAT.woodDark, lx, 4.9, lz, false);
  solidBox(0.34, 0.12, 0.34, S, -0.45, 5.38, -18.1, false);    // offering bowl L
  solidBox(0.34, 0.12, 0.34, S, 0.45, 5.38, -18.1, false);     // offering bowl R
  solidBox(0.14, 0.2, 0.14, lanternMat, 0, 5.42, -18.1, false); // flame between them
  // Layer 18: the offering flame lights the hall — runner, bowls,
  // altar wall. Small fire, small pool (FIRE_OFFERING_*).
  const ofl = new THREE.PointLight(FIRE_COLOR, 0, FIRE_OFFERING_DIST, FIRE_DECAY);
  ofl.position.set(0, 5.72, -18.1);
  worldAdd(ofl); regFireLight(ofl, FIRE_OFFERING_I);
  for (const cx of [-4.6, 4.6]) {                    // back-corner candle stands
    solidBox(0.12, 1.1, 0.12, MAT.woodDark, cx, 5.05, -19.6, false);
    solidBox(0.16, 0.22, 0.16, lanternMat, cx, 5.7, -19.6, false);
  }
  const bannerW = solidBox(0.95, 2.3, 0.06, clothMat, -2.3, 6.85, -12.32, false);  // banner, inside door W
  const bannerE = solidBox(0.95, 2.3, 0.06, clothMat, 2.3, 6.85, -12.32, false);   // banner, inside door E
  regSwayCloth(bannerW, LIFE_BANNER_AMP, true);   // layer 7: they hang — and now they sway
  regSwayCloth(bannerE, LIFE_BANNER_AMP, true);
  for (const hx of [-3.2, 3.2]) {                    // lanterns hanging from the roof
    solidBox(0.05, 1.3, 0.05, MAT.woodDark, hx, 8.05, -16.4, false);
    solidBox(0.3, 0.3, 0.3, lanternMat, hx, 7.3, -16.4, false);
  }
  rubbleCluster(5.4, -19.7, 95, 4, 0.8, 4.5);
  debrisScatter(0, -16.4, 10, 6.5, 14, 96, 4.55);

  // -- KEEPER'S QUARTERS (floor y 0): a man lives here --
  const qFloor = new THREE.Mesh(new THREE.PlaneGeometry(6.5, 5.3), pbrMat('Planks037A', 3, 2.5, { normalScale: 1.2 }));
  qFloor.rotation.x = -Math.PI / 2; qFloor.position.set(-18, 0.045, 13);
  qFloor.receiveShadow = true;
  worldAdd(qFloor);
  solidBox(2.3, 0.03, 1.5, clothMat, -18.6, 0.07, 12.7, false);   // rug
  solidBox(1.15, 0.07, 0.65, MAT.woodDark, -16.1, 0.78, 15.1, false);  // table top
  for (const [lx, lz] of [[-16.6, 14.85], [-15.6, 14.85], [-16.6, 15.35], [-15.6, 15.35]])
    solidBox(0.08, 0.75, 0.08, MAT.woodDark, lx, 0.4, lz, false);
  solidBox(0.16, 0.22, 0.16, lanternMat, -16.35, 0.93, 15.1, false);   // lamp on the table
  solidBox(0.2, 0.12, 0.2, S, -15.85, 0.88, 15.05, false);             // cup on the table
  solidBox(0.55, 0.5, 0.55, MAT.woodDark, -17.3, 0.28, 15.2, false);   // stool block
  solidBox(1.9, 0.07, 0.4, MAT.woodDark, -21.02, 1.75, 13, false);     // wall shelf
  solidBox(0.32, 0.24, 0.26, MAT.crate, -21.02, 1.9, 12.3, false);     // box on shelf
  solidBox(0.26, 0.3, 0.22, clothMat, -21.02, 1.93, 13.4, false);      // folded cloth on shelf
  solidBox(0.24, 0.18, 0.24, S, -21.02, 1.87, 14.1, false);            // stone pot on shelf
  solidBox(0.72, 0.46, 0.5, MAT.camo, -20.3, 0.26, 13.7, false);       // kit bag by the locker
  const basin = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.26, 0.5, 12), S);
  basin.position.set(-15.5, 0.25, 10.95); basin.castShadow = true; basin.receiveShadow = true;
  worldAdd(basin); worldShoot(basin);
  const bWater = new THREE.Mesh(new THREE.CircleGeometry(0.29, 16), waterMat);
  bWater.rotation.x = -Math.PI / 2; bWater.position.set(-15.5, 0.47, 10.95);
  worldAdd(bWater);
  for (const bx of [-15.45, -15.1]) solidBox(0.16, 0.11, 0.38, MAT.woodDark, bx, 0.06, 12.35, false);  // boots by the door
  grimeStrip(6, -21.08, 13, Math.PI / 2);            // west wall base, inside
  grimeStrip(7, -18, 10.42, 0);                      // north wall base, inside
  grimeStrip(7, -18, 15.58, Math.PI);                // south wall base, inside
  grimeStrip(2.2, -14.92, 11.3, -Math.PI / 2);       // east wall base, inside N
  grimeStrip(2.2, -14.92, 14.7, -Math.PI / 2);       // east wall base, inside S
  grimeStrip(6, -21.52, 13, -Math.PI / 2);           // west wall base, outside
  grimeStrip(7, -18, 16.02, 0);                      // south wall base, outside
  wearPatch(4.5, -18, 13, 0.06, 0.8, 89);            // room centre
  wearPatch(3, -15.4, 13, 0.06, 0.75, 90);           // doorway
  wearPatch(4, -13.6, 13, 0.04, 0.75, 98);           // worn path at the door (dirt)
  debrisScatter(-18, 13, 5.5, 4.5, 8, 97, 0.05);

  // -- VEHICLE COURT (floor y 0): a working yard, not a parking lot --
  wearPatch(6.5, 19.5, -7, 0.04, 0.95, 99);          // oil-dark wear under THE CAR
  wearPatch(5, 14, -12.5, 0.04, 0.8, 100);           // by the fuel barrels
  wearPatch(6, 17.5, -1.8, 0.04, 0.7, 101);          // court path
  wearPatch(5, 21, -13.5, 0.04, 0.75, 102);          // by the big crates
  grimeStrip(15, 16.02, -13.5, Math.PI / 2);         // terrace east face base
  grimeStrip(15, -16.02, -13.5, -Math.PI / 2);       // terrace west face base
  grimeStrip(4.6, 19.18, 1.5, -Math.PI / 2);         // low wall, west face
  grimeStrip(4.6, 20.82, 1.5, Math.PI / 2);          // low wall, east face
  solidBox(2.4, 0.08, 0.75, MAT.woodDark, 16.55, 0.86, -10, false);   // work bench top
  for (const [lx, lz] of [[16.3, -10.3], [16.8, -10.3], [16.3, -9.7], [16.8, -9.7]])
    solidBox(0.08, 0.82, 0.08, MAT.woodDark, lx, 0.43, lz, false);
  solidBox(0.5, 0.18, 0.3, MAT.crate, 16.3, 0.99, -10.2, false);       // toolbox on bench
  solidBox(0.16, 0.22, 0.16, lanternMat, 17.3, 1.01, -9.85, false);    // work lamp
  solidBox(0.7, 0.35, 0.45, MAT.camo, 16.5, 0.18, -8.6, false);        // kit box under bench
  const tyreGeo = new THREE.CylinderGeometry(0.37, 0.37, 0.25, 16);
  for (let i = 0; i < 3; i++) {
    const t = new THREE.Mesh(tyreGeo, MAT.tire);
    t.position.set(24.3, 0.13 + i * 0.26, -4.2);
    t.castShadow = true; t.receiveShadow = true;
    worldAdd(t); worldShoot(t);
  }
  const leanTyre = new THREE.Mesh(tyreGeo, MAT.tire);
  leanTyre.position.set(18.9, 0.3, 0.6); leanTyre.rotation.z = 1.15;
  leanTyre.castShadow = true;
  worldAdd(leanTyre); worldShoot(leanTyre);
  const tarp = solidBox(2.9, 0.06, 2.9, clothMat, 22.6, 1.7, -12.4, false);  // tarp over the crates
  tarp.rotation.set(0.05, 0.3, -0.04);
  regSwayCloth(tarp, LIFE_CLOTH_AMP);   // layer 7: tarp edges breathe in the wind
  rubbleCluster(24.8, -14.5, 103, 5, 1.1, 0.03);
  rubbleCluster(15.2, 3.8, 104, 4, 0.9, 0.03);
  debrisScatter(19.5, -7, 14, 16, 20, 105, 0.03);

  // -- GROUND BLENDING: feather the cobble plaza into the dirt --
  wearPatch(9, -19.4, 13, 0.05, 0.8, 106);           // plaza west edge
  wearPatch(9, 19.4, 13, 0.05, 0.8, 107);            // plaza east edge
  wearPatch(10, 0, -1.2, 0.05, 0.8, 108);            // plaza north edge
  wearPatch(10, 0, 27.4, 0.05, 0.8, 109);            // plaza south edge
  for (const px of [-8, 8]) { grimeStrip(3.6, px, 24.52, 0); grimeStrip(3.6, px, 23.48, Math.PI); }  // gate planters
  // Stepping stones on the dirt paths to the quarters + court.
  for (const [sx, sz, sr] of [[-13.4, 14.6, 0.5], [-12.2, 16.8, 0.42], [-13.8, 11.2, 0.46], [13.9, 2.8, 0.48], [15.8, 5.2, 0.4]]) {
    const st = rockChunk(sr, 700 + sx * 10 + sz);
    st.scale.y = 0.32;
    st.position.set(sx, 0.03, sz);
    worldAdd(st); worldShoot(st);
  }

  buildShieldPads([[-8, 20], [16, -11]]);
  endMapBuild();
}
buildTempleMap();

/* ================= the getaway car: real Fab sedan ================= */
// The pack's textures live in ../Texture next to the FBX and the FBX
// doesn't embed them, so any material that arrives unmapped gets the
// pack's own sheets by name heuristic (glass / details / body color).
// SEDAN_ROT_Y is the knob if the nose ends up facing the wrong way.
const SEDAN_ROT_Y = 0;
function loadSedan() {
  new FBXLoader().load('assets/packs/fab-sedans/Assets/Car.fbx', (car) => {
    const tex = (n) => {
      const t = new THREE.TextureLoader().load('assets/packs/fab-sedans/Texture/' + n);
      t.colorSpace = THREE.SRGBColorSpace;
      return t;
    };
    const colorTex = tex('Car_color.png');
    const detailTex = tex('Car_details.png');
    const names = [];
    car.traverse((o) => {
      if (!o.isMesh) return;
      o.castShadow = true; o.receiveShadow = true;
      o.userData.surface = 'metal';   // layer 8: body panels + glass answer as metal
      names.push(o.name || '(unnamed)');
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      mats.forEach((mt, i) => {
        if (!mt) return;
        if (mt.map) { mt.envMapIntensity = 0.7; return; }
        const nm = ((mt.name || '') + ' ' + (o.name || '')).toLowerCase();
        const std = new THREE.MeshStandardMaterial({ color: 0xffffff, metalness: 0.35, roughness: 0.5, envMapIntensity: 0.7 });
        if (nm.includes('glass') || nm.includes('window')) { std.color.set(0x10151c); std.roughness = 0.12; std.metalness = 0.4; }
        else if (nm.includes('detail') || nm.includes('wheel') || nm.includes('tire') || nm.includes('trim')) std.map = detailTex;
        else std.map = colorTex;
        if (Array.isArray(o.material)) o.material[i] = std; else o.material = std;
      });
    });
    const bb = new THREE.Box3().setFromObject(car);
    const size = new THREE.Vector3(); bb.getSize(size);
    car.scale.setScalar(4.5 / Math.max(size.x, size.z));
    car.rotation.y = SEDAN_ROT_Y;
    car.updateMatrixWorld(true);
    const bb2 = new THREE.Box3().setFromObject(car);
    const c2 = new THREE.Vector3(); bb2.getCenter(c2);
    car.position.x -= c2.x; car.position.z -= c2.z; car.position.y -= bb2.min.y;
    if (sedanMount) {
      sedanMount.add(car);
      for (const m of sedanPlaceholder) m.visible = false;
      console.log('[assets] loaded real sedan (Fab) — meshes:', names.slice(0, 12).join(', '));
    }
  }, undefined, () => console.warn('[assets] Fab sedan failed to load — box car stays'));
}
loadSedan();

/* ============ photoscanned boulders (Poly Haven, CC0) ============ */
// One scanned boulder, cloned into every temple mount at its own
// scale/rotation. Procedural rock blobs stand in until it lands.
function loadBoulders() {
  gltfLoader.load('assets/packs/polyhaven/boulder_01/boulder_01_1k.gltf', (g) => {
    const proto = g.scene;
    const bb = new THREE.Box3().setFromObject(proto);
    const sz = bb.getSize(new THREE.Vector3());
    const base = 2 / Math.max(sz.x, sz.z);
    for (const b of boulderMounts) {
      const c = proto.clone(true);
      const sc = base * b.s;
      c.scale.setScalar(sc);
      c.rotation.y = b.rot;
      c.position.y = -bb.min.y * sc;
      c.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
      b.mnt.add(c);
    }
    for (const f of boulderFallbacks) f.visible = false;
    console.log('[assets] loaded photoscanned boulders (Poly Haven)');
  }, undefined, () => console.warn('[assets] boulder scan failed — procedural rocks stay'));
}
loadBoulders();

/* Real flora (vinish.dev, CC BY 4.0 — assets/packs/vinish/CREDITS.txt):
   GLB clones land in the mounts; procedural fallbacks hide per species. */
function loadFlora() {
  const put = (file, mounts, fallbacks, targetH, swayAmp = 0) => {
    gltfLoader.load('assets/packs/vinish/' + file, (g) => {
      const proto = g.scene;
      const bb = new THREE.Box3().setFromObject(proto);
      const sz = bb.getSize(new THREE.Vector3());
      const base = 1 / (sz.y || 1);
      const host = (MAPS.temple && MAPS.temple.group) || scene;
      for (const m of mounts) {
        const c = proto.clone(true);
        const sc = base * (m.th || targetH) * (m.s || 1);
        c.scale.setScalar(sc);
        c.rotation.y = m.rot || 0;
        c.position.set(m.x, (m.y || 0) - bb.min.y * sc, m.z);
        c.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
        host.add(c);
        // Layer 7: ground plants join the wind (rotation pivots at
        // the clone origin = the plant's base). Phase from position
        // so neighbours never rock in sync.
        if (swayAmp) swayFlora.push({ o: c, ph: m.x * 1.31 + m.z * 2.17, amp: swayAmp });
      }
      if (fallbacks) for (const f of fallbacks) f.visible = false;
      console.log('[assets] flora loaded: ' + file);
    }, undefined, () => console.warn('[assets] flora failed (fallbacks stay): ' + file));
  };
  put('oak-tree.glb', treeMounts, treeFallbacks, 8.6);
  put('box-hedge.glb', hedgeMounts, hedgeFallbacks, 1.05);
  put('italian-cypress.glb', cypressMounts, null, 8.2);
  put('acacia-tree.glb', acaciaMounts, null, 7.6);
  put('round-bush.glb', bushMounts, bushFallbacks, 1.5, LIFE_BUSH_AMP);
  put('fern.glb', fernMounts, null, 0.85, LIFE_FERN_AMP);
  for (const f of ['oak-tree.glb', 'pine-tree.glb', 'acacia-tree.glb'])
    put(f, forestMounts.filter(m => m.file === f), [], 10);
}
loadFlora();
activateMap('training');

/* =============================== player ============================= */
const player = {
  pos: new THREE.Vector3(0, EYE, 22),  // feet at y=0, camera at EYE
  velY: 0, grounded: true,
  yaw: 0,                           // face into the arena (-z)
  pitch: 0,
  hp: 100,
  shield: 0,                        // shield pool (playtest-fix pass): absorbs damage before health; pads only, no regen
  lastDamageAt: -1e9,               // ms of the last HEALTH hit taken (health-regen clock — shield hits don't reset it)
  reloading: false, reloadStart: 0, reloadEnd: 0, reloadWeapon: 'rifle',   // ammo lives in weaponAmmo (per weapon)
  recoil: 0,
  camKick: 0, camKickYaw: 0,   // recoverable recoil (realism pass 2): eases back once firing pauses
};

function resolveCollisions(x, z, r) {
  // Arena bounds
  const lim = ARENA / 2 - 0.6;
  x = Math.max(-lim, Math.min(lim, x));
  z = Math.max(-lim, Math.min(lim, z));
  // Box push-out (only for boxes shorter than ~step-up; all crates block)
  for (const c of colliders) {
    if (x > c.minX - r && x < c.maxX + r && z > c.minZ - r && z < c.maxZ + r) {
      const dxl = x - (c.minX - r), dxr = (c.maxX + r) - x;
      const dzl = z - (c.minZ - r), dzr = (c.maxZ + r) - z;
      const m = Math.min(dxl, dxr, dzl, dzr);
      if (m === dxl) x = c.minX - r;
      else if (m === dxr) x = c.maxX + r;
      else if (m === dzl) z = c.minZ - r;
      else z = c.maxZ + r;
    }
  }
  return { x, z };
}

/* ---------- player verticality (Training Map v1) ---------- */
// The player is the only climber; bots keep the flat push-out above.
// groundHeightAt: the floor under a point, given where the feet are
// now — the highest collider top that is reachable from feetY (no
// more than STEP_TOLERANCE above it). That one rule is the whole
// system: stairs (0.5 rises) read as floor, crate tops become floor
// mid-jump, the deck becomes floor from the top step, and walking off
// an edge makes the floor drop away so gravity takes over.
function groundHeightAt(x, z, feetY) {
  let g = 0;
  for (const c of colliders) {
    if (x < c.minX || x > c.maxX || z < c.minZ || z > c.maxZ) continue;
    if (c.top <= feetY + STEP_TOLERANCE && c.top > g) g = c.top;
  }
  return g;
}

// Mantle probe (see MANTLE_* knobs up top): the highest collider top
// at point (x, z) that is climbable from feetY — above step-up
// height, at or below chest height. Returns null when nothing at
// that point can be mantled (caller falls back to a normal jump).
function mantleTopAt(x, z, feetY) {
  let best = null;
  for (const c of colliders) {
    if (x < c.minX || x > c.maxX || z < c.minZ || z > c.maxZ) continue;
    const rise = c.top - feetY;
    if (rise < MANTLE_MIN_HEIGHT || rise > MANTLE_MAX_HEIGHT) continue;
    if (c.base >= c.top) continue;   // no standable top span
    if (best === null || c.top > best) best = c.top;
  }
  return best;
}

// Height-aware push-out for the player: a collider only blocks if
// its solid span actually intersects the player's body — standable
// tops (≤ feet + STEP_TOLERANCE) are skipped because groundHeightAt
// puts the player ON them, and overhead spans (deck slab, parapets
// seen from below) are skipped so he can walk under the platform.
function resolvePlayerCollisions(x, z, r, feetY) {
  const lim = currentMap === 'temple' ? 230 : ARENA / 2 - 0.6;   // temple: free roam — the red OOB rule is the boundary
  x = Math.max(-lim, Math.min(lim, x));
  z = Math.max(-lim, Math.min(lim, z));
  for (const c of colliders) {
    if (c.top <= feetY + STEP_TOLERANCE) continue;    // standable: it's floor, not a wall
    if (c.base >= feetY + PLAYER_HEIGHT) continue;    // overhead: walk under it
    if (x > c.minX - r && x < c.maxX + r && z > c.minZ - r && z < c.maxZ + r) {
      const dxl = x - (c.minX - r), dxr = (c.maxX + r) - x;
      const dzl = z - (c.minZ - r), dzr = (c.maxZ + r) - z;
      const m = Math.min(dxl, dxr, dzl, dzr);
      if (m === dxl) x = c.minX - r;
      else if (m === dxr) x = c.maxX + r;
      else if (m === dzl) z = c.minZ - r;
      else z = c.maxZ + r;
    }
  }
  return { x, z };
}

/* ============================ gun viewmodel ========================= */
// A rifle assembled from boxes/cylinders: receiver, railed handguard,
// barrel + muzzle brake, angled mag, stock. (The optic is the
// separate scope group added after the real-rifle loader below.)
const gun = new THREE.Group();
const GUN_POS = new THREE.Vector3(0.25, -0.235, -0.42);
{
  const metal = new THREE.MeshStandardMaterial({ color: 0x2f3033, roughness: 0.45, metalness: 0.65 });
  const polymer = new THREE.MeshStandardMaterial({ color: 0x19191b, roughness: 0.85, metalness: 0.1 });
  const part = (geo, mat, x, y, z, rx = 0) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z); m.rotation.x = rx;
    gun.add(m); return m;
  };
  const BOX = (w, h, d) => new THREE.BoxGeometry(w, h, d);
  const CYL = (r, len) => new THREE.CylinderGeometry(r, r, len, 12);

  part(BOX(0.085, 0.13, 0.4), metal, 0, 0, -0.05);                    // receiver
  part(BOX(0.03, 0.025, 0.52), metal, 0, 0.078, -0.18);               // top rail
  part(BOX(0.07, 0.085, 0.3), polymer, 0, -0.005, -0.42);             // handguard
  for (const rz of [-0.32, -0.42, -0.52])                             // rail rings
    part(BOX(0.078, 0.095, 0.03), metal, 0, -0.005, rz);
  part(CYL(0.014, 0.2), metal, 0, 0.01, -0.66, Math.PI / 2);          // barrel
  part(CYL(0.026, 0.08), metal, 0, 0.01, -0.78, Math.PI / 2);         // muzzle brake
  part(BOX(0.008, 0.05, 0.008), metal, 0, 0.06, -0.6);                // front post
  part(BOX(0.05, 0.2, 0.085), polymer, 0, -0.155, 0, 0.3);            // magazine (angled)
  part(BOX(0.05, 0.13, 0.07), polymer, 0, -0.115, 0.14, 0.45);        // grip
  part(BOX(0.06, 0.1, 0.24), polymer, 0, -0.01, 0.26);                // stock
  part(BOX(0.065, 0.13, 0.03), polymer, 0, -0.015, 0.39);             // butt pad
  part(BOX(0.05, 0.02, 0.04), metal, 0, 0.03, 0.16);                  // charging handle
  // (No sight on the box gun itself: the telescopic scope below is a
  // separate group added AFTER the real-rifle loader, so it survives
  // the box->real swap and sits on both rifles.)
  gun.position.copy(GUN_POS);
  camera.add(gun);
  scene.add(camera);
}
// --- real rifle: Quaternius AssaultRifle_1 (CC0) replaces the box gun ---
// Loaded as OBJ+MTL (the pack ships no glTF). On success the box-built
// parts hide and the real model takes their place inside the same gun
// group, so bob/sway/recoil all keep working. If the load fails, the
// box gun simply stays — nothing breaks.
//
// TUNING KNOBS (turn these from a screenshot, one at a time):
//   RIFLE_ROT_Y — which way the model faces. Math.PI = barrel flipped
//                 180° from how the file exports. If the rifle points
//                 AT the camera, set it to 0; if it's sideways, try
//                 ±Math.PI / 2.
//   RIFLE_LEN   — world-unit length of the rifle's longest axis after
//                 normalizing. The box gun spanned ~1.2, so 1.15 keeps
//                 it in the same visual footprint. Bigger = closer gun.
//   RIFLE_POS   — final nudge of the model's centre inside the gun
//                 group, applied AFTER recentring. (0,0,0) = model
//                 centre exactly on the gun origin (grip area).
const RIFLE_ROT_Y = Math.PI / 2;   // playtest Nov 22: barrel natively points +X, so +90° puts it forward (-Z)
const RIFLE_LEN = 1.0;
const RIFLE_POS = new THREE.Vector3(0, -0.02, -0.12);
const boxGunParts = [...gun.children];
function loadQuaterniusRifle() {
  const packPath = 'assets/packs/ultimate-guns/Ultimate%20Gun%20Pack%20-%20July%202019/OBJ/';
  const mtlLoader = new MTLLoader();
  mtlLoader.setPath(packPath);
  mtlLoader.load('AssaultRifle_1.mtl', mats => {
    mats.preload();
    const objLoader = new OBJLoader();
    objLoader.setMaterials(mats);
    objLoader.setPath(packPath);
    objLoader.load('AssaultRifle_1.obj', obj => {
      // 1) Materials: the MTL/Phong materials can render near-black
      //    under this scene's lighting, so swap every material for a
      //    MeshStandardMaterial that keeps the original colour (when
      //    the file provides one) and responds properly to the HDRI.
      obj.traverse(o => {
        if (!o.isMesh) return;
        const swap = (m) => new THREE.MeshStandardMaterial({
          color: (m && m.color) ? m.color.clone() : new THREE.Color(0x2e3134),
          metalness: 0.35,
          roughness: 0.55,
          envMapIntensity: 0.9,
        });
        o.material = Array.isArray(o.material) ? o.material.map(swap) : swap(o.material);
      });
      // 2) Normalize: measure the model, scale it uniformly so its
      //    longest axis is RIFLE_LEN, then recentre it on the gun
      //    origin. The raw export is in arbitrary units/position —
      //    without this it fills half the screen (the v1 blob bug).
      const box = new THREE.Box3().setFromObject(obj);
      const size = box.getSize(new THREE.Vector3());
      const center = box.getCenter(new THREE.Vector3());
      const longest = Math.max(size.x, size.y, size.z) || 1;
      const s = RIFLE_LEN / longest;
      obj.rotation.y = RIFLE_ROT_Y;
      obj.scale.setScalar(s);
      // Centre after scale+rotation lands at R*(center*s); subtract
      // that so the centre ends up exactly at RIFLE_POS.
      const rc = center.clone().applyEuler(obj.rotation).multiplyScalar(s);
      obj.position.copy(RIFLE_POS).sub(rc);
      gun.add(obj);
      for (const p of boxGunParts) p.visible = false;
      console.log('[assets] loaded real rifle (AssaultRifle_1.obj)');
    }, undefined, () => console.warn('[assets] real rifle failed to load — keeping box gun'));
  }, undefined, () => console.warn('[assets] rifle materials failed to load — keeping box gun'));
}
// --- primary rifle: Fab sm_rifle.fbx. Shravan's call (Nov 27): the
// new Fab guns have the nicer textures, so the whole lineup
// standardizes on them — Fab rifle + Fab M1911 + Fab MAC-10, with
// Quaternius kept only as this fallback. Same material treatment as
// the M1911: embedded textures stay, unmapped parts go gunmetal.
//   FAB_RIFLE_ROT_Y — facing knob, same idea as RIFLE_ROT_Y. PI/2
//                     was sideways in playtest; 0 pointed the
//                     barrel at the camera (backwards); PI is
//                     forward — the model's native axis is Z.
const FAB_RIFLE_ROT_Y = Math.PI;
// Layer 4: FBXLoader delivers MeshPhongMaterial, which answers the
// Layer-2 dusk rig + HDRI like plastic. Convert any Fab material to
// MeshStandardMaterial: a mapped material keeps its maps (colour
// map re-tagged sRGB + anisotropy so it stays crisp at grazing
// angles) over a white base; an unmapped one keeps its colour (or
// forceColor where a loader already knows the right finish).
function fabToStandard(m, metal = 0.55, rough = 0.42, forceColor = 0) {
  if (m && (m.map || m.normalMap)) {
    if (m.map) { m.map.colorSpace = THREE.SRGBColorSpace; m.map.anisotropy = VM_TEX_ANISO; }
    return new THREE.MeshStandardMaterial({
      map: m.map || null, normalMap: m.normalMap || null,
      color: 0xffffff, metalness: metal, roughness: rough, envMapIntensity: 0.95,
    });
  }
  return new THREE.MeshStandardMaterial({
    color: forceColor ? new THREE.Color(forceColor)
      : (m && m.color) ? m.color.clone() : new THREE.Color(0x33373c),
    metalness: metal, roughness: rough, envMapIntensity: 0.9,
  });
}
function loadFabRifle() {
  new FBXLoader().load('assets/packs/fab-rifle/sm_rifle.fbx', (obj) => {
    const partNames = [];
    obj.traverse(o => {
      if (!o.isMesh) return;
      partNames.push(o.name || '(unnamed)');
      // sm_rifle.fbx arrived textureless — whatever maps it names
      // never made it into the download, and its raw materials
      // render as a pure-black silhouette. So the finish is built
      // from part names instead: darkest steel on barrel/muzzle,
      // mid gunmetal on the receiver, polymer-dark furniture.
      const fix = (m) => {
        const nm = ((o.name || '') + ' ' + ((m && m.name) || '')).toLowerCase();
        // Layer 4: env response varies by part too — polymer
        // furniture must not mirror the sunset like the barrel does.
        let col = 0x3a3e44, rough = 0.45, metal = 0.6, env = 0.9;
        if (nm.includes('barrel') || nm.includes('muzzle') || nm.includes('supp')) { col = 0x232528; rough = 0.38; env = 1.05; }
        else if (nm.includes('grip') || nm.includes('stock') || nm.includes('poly') || nm.includes('hand')) { col = 0x1d1d20; rough = 0.8; metal = 0.15; env = 0.45; }
        else if (nm.includes('mag')) { col = 0x2c2f34; rough = 0.5; env = 0.8; }
        return new THREE.MeshStandardMaterial({ color: col, metalness: metal, roughness: rough, envMapIntensity: env });
      };
      o.material = Array.isArray(o.material) ? o.material.map(fix) : fix(o.material);
    });
    const box = new THREE.Box3().setFromObject(obj);
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    const longest = Math.max(size.x, size.y, size.z) || 1;
    const s = RIFLE_LEN / longest;
    obj.rotation.y = FAB_RIFLE_ROT_Y;
    obj.scale.setScalar(s);
    const rc = center.clone().applyEuler(obj.rotation).multiplyScalar(s);
    obj.position.copy(RIFLE_POS).sub(rc);
    gun.add(obj);
    for (const p of boxGunParts) p.visible = false;
    console.log('[assets] loaded real rifle (Fab sm_rifle) — parts:', partNames.slice(0, 14).join(', '));
  }, undefined, () => {
    console.warn('[assets] Fab rifle failed to load — falling back to Quaternius');
    loadQuaterniusRifle();
  });
}
loadFabRifle();
// Muzzle flash: a small glowing plane + light, shown for ~40ms per shot.
const flashMat = new THREE.MeshBasicMaterial({ color: 0xffd76a, transparent: true, opacity: 0 });
const flash = new THREE.Mesh(new THREE.PlaneGeometry(0.34, 0.34), flashMat);
flash.position.set(0, 0.01, -0.86);
gun.add(flash);
const flashLight = new THREE.PointLight(0xffc266, 0, 8);
flashLight.position.set(0, 0.01, -0.84);
gun.add(flashLight);

/* ================= viewmodel: rifle scope (ADS optic) =============== */
// A real telescopic sight on the rifle's top rail: matte tube, two
// ring mounts on posts, a wider objective bell at the front, glass at
// both ends. It's a SIBLING of the box gun and the real rifle (added
// after the loader, never in boxGunParts), so it sits on whichever
// rifle is live. In ADS the rifle drops low (see ADS_GUN_Y/ADS_GX) so
// the tube rides to the centre of the scope-lens overlay while the
// receiver sits BELOW the lens — and the scope model itself fades
// out over the last stretch of the blend (the standard trick: at full
// ADS you're looking THROUGH it, not at its back end).
//
// SCOPE TUNING KNOBS:
//   SCOPE_AXIS_Y — height of the tube's centre line in gun space.
//                  The box gun's rail top is ~0.09; the real rifle's
//                  rail height is unmeasured — if the scope floats or
//                  sinks into the real rifle, this is the one number.
//   SCOPE_Z      — fore/aft position of the tube's centre.
const SCOPE_AXIS_Y = 0.148;
const SCOPE_Z = -0.08;
const scopeGroup = new THREE.Group();
const scopeMats = [];   // every scope material, for the ADS fade
{
  const matte = new THREE.MeshStandardMaterial({ color: 0x17181a, roughness: 0.55, metalness: 0.45, transparent: true });
  const glassF = new THREE.MeshStandardMaterial({ color: 0x14424f, roughness: 0.12, metalness: 0.3, envMapIntensity: 1.6, transparent: true });
  const glassR = new THREE.MeshStandardMaterial({ color: 0x0a1a20, roughness: 0.15, metalness: 0.3, envMapIntensity: 1.2, transparent: true });
  scopeMats.push(matte, glassF, glassR);
  const CYL = (rt, rb, len, open = true) => new THREE.CylinderGeometry(rt, rb, len, 18, 1, open);
  const part = (geo, mat, x, y, z, rx = 0) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z); m.rotation.x = rx;
    scopeGroup.add(m); return m;
  };
  const A = SCOPE_AXIS_Y;
  part(CYL(0.021, 0.021, 0.26), matte, 0, A, SCOPE_Z, Math.PI / 2);                 // main tube
  part(CYL(0.024, 0.031, 0.055), matte, 0, A, SCOPE_Z - 0.148, Math.PI / 2);        // objective bell (wide end forward)
  part(CYL(0.027, 0.023, 0.045), matte, 0, A, SCOPE_Z + 0.148, Math.PI / 2);        // ocular bell (wide end toward the eye)
  part(new THREE.CircleGeometry(0.027, 18), glassF, 0, A, SCOPE_Z - 0.177, Math.PI); // front glass
  part(new THREE.CircleGeometry(0.02, 18), glassR, 0, A, SCOPE_Z + 0.172);         // rear glass
  for (const rz of [SCOPE_Z - 0.07, SCOPE_Z + 0.08]) {                             // ring mounts + posts
    part(new THREE.TorusGeometry(0.0245, 0.005, 8, 20), matte, 0, A, rz);
    part(new THREE.BoxGeometry(0.014, A - 0.1, 0.024), matte, 0, (A + 0.079) / 2 + 0.01, rz);
  }
  part(new THREE.BoxGeometry(0.03, 0.014, 0.24), matte, 0, 0.093, SCOPE_Z);        // rail riser
  gun.add(scopeGroup);
}
let scopeFadeCache = 1;   // last opacity applied to the scope materials

/* ===================== viewmodel: arms + mag prop =================== */
// Two low-poly arms, children of the gun group so every bob, sway,
// recoil and reload dip moves them together with the rifle. Camo
// sleeves reuse the crate camo canvas texture; hands are dark gloves.
//
// ARMS TUNING: all positions are gun-local (x right, y up, z BACK
// toward the camera — the barrel points at -z). If an arm looks
// detached, move its HAND point first; the limb helper stretches the
// sleeve segments between the points automatically. GRIP_HAND and
// SUPPORT_HAND are where the hands land: grip ≈ the box gun's grip at
// (0, -0.115, 0.14), support ≈ under the handguard at (0, -0.06, -0.40).
const GRIP_HAND = new THREE.Vector3(0, -0.115, 0.14);
const SUPPORT_HAND = new THREE.Vector3(0, -0.06, -0.40);
{
  const sleeveMat = new THREE.MeshStandardMaterial({ color: 0x232527, roughness: 1, metalness: 0, envMapIntensity: 0.35 });
  const gloveMat = new THREE.MeshStandardMaterial({ color: 0x232323, roughness: 0.9, metalness: 0.05, envMapIntensity: 0.3 });
  const arms = new THREE.Group();

  // A limb segment: a cylinder stretched between two points.
  const limb = (a, b, r, mat) => {
    const dir = new THREE.Vector3().subVectors(b, a);
    const len = dir.length();
    const m = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.88, r, len, 10), mat);
    m.position.copy(a).addScaledVector(dir, 0.5);
    m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
    arms.add(m); return m;
  };
  const lump = (mat, w, h, d, x, y, z, rx = 0, ry = 0, rz = 0) => {
    const m = new THREE.Mesh(new THREE.SphereGeometry(0.5, 12, 10), mat);
    m.scale.set(w, h, d);
    m.position.set(x, y, z); m.rotation.set(rx, ry, rz);
    arms.add(m); return m;
  };
  const V = (x, y, z) => new THREE.Vector3(x, y, z);
  const finger = (x, y, z, rx = 0, ry = 0, rz = 0) => {
    const m = new THREE.Mesh(new THREE.CapsuleGeometry(0.0125, 0.032, 3, 10), gloveMat);
    m.position.set(x, y, z); m.rotation.set(rx, ry, rz);
    arms.add(m); return m;
  };

  // --- right arm: shoulder off-screen bottom-right → grip hand ---
  limb(V(0.36, -0.46, 0.38), V(0.20, -0.30, 0.28), 0.052, sleeveMat);   // upper arm
  limb(V(0.20, -0.30, 0.28), V(0.03, -0.17, 0.17), 0.042, sleeveMat);   // forearm
  lump(sleeveMat, 0.085, 0.05, 0.085, 0.035, -0.155, 0.165, 0.4);        // cuff
  lump(gloveMat, 0.055, 0.075, 0.095, GRIP_HAND.x, GRIP_HAND.y, GRIP_HAND.z, 0.45); // palm on grip
  for (let i = 0; i < 4; i++)                                            // curled fingers
    finger(GRIP_HAND.x, GRIP_HAND.y + 0.034 - i * 0.024, GRIP_HAND.z - 0.048, 0.5, 0, Math.PI / 2);
  finger(GRIP_HAND.x - 0.045, GRIP_HAND.y + 0.014, GRIP_HAND.z + 0.002, 0.3, 0, 0.9); // thumb
  lump(gloveMat, 0.06, 0.02, 0.06, 0.10, -0.225, 0.225, 0.2, 0.4);       // knuckle pad / wrist strap

  // --- left arm: shoulder off-screen bottom-left → support hand ---
  limb(V(-0.34, -0.48, 0.34), V(-0.21, -0.33, 0.02), 0.052, sleeveMat);  // upper arm
  limb(V(-0.21, -0.33, 0.02), V(-0.03, -0.115, -0.33), 0.042, sleeveMat);// forearm
  lump(sleeveMat, 0.085, 0.05, 0.085, -0.028, -0.105, -0.345, -0.3);     // cuff
  lump(gloveMat, 0.075, 0.038, 0.13, SUPPORT_HAND.x, SUPPORT_HAND.y - 0.028, SUPPORT_HAND.z); // palm cupping handguard
  lump(gloveMat, 0.03, 0.055, 0.11, SUPPORT_HAND.x - 0.048, SUPPORT_HAND.y + 0.012, SUPPORT_HAND.z); // fingers, left side
  lump(gloveMat, 0.03, 0.055, 0.11, SUPPORT_HAND.x + 0.048, SUPPORT_HAND.y + 0.012, SUPPORT_HAND.z); // fingers, right side
  lump(gloveMat, 0.055, 0.03, 0.05, SUPPORT_HAND.x + 0.01, SUPPORT_HAND.y + 0.005, SUPPORT_HAND.z + 0.075, 0.5); // thumb
  lump(gloveMat, 0.062, 0.018, 0.062, -0.115, -0.20, -0.155, -0.2, 0.3); // wrist strap / watch

  gun.add(arms);
}

// Reload magazine prop: a loose mag that drops out of the well and a
// fresh one that rises in, driven by reloadPose(). Lives in gun space
// at the mag well; only visible mid-reload (phases 2–3).
const MAG_WELL = new THREE.Vector3(0, -0.16, 0);
const magProp = new THREE.Mesh(
  new THREE.BoxGeometry(0.05, 0.2, 0.085),
  // Layer 4: same finish as the Fab rifle's own mag part, so the
  // prop reads as the same magazine the model is holding.
  new THREE.MeshStandardMaterial({ color: 0x2c2f34, roughness: 0.5, metalness: 0.6, envMapIntensity: 0.8, transparent: true })
);
magProp.position.copy(MAG_WELL);
magProp.rotation.x = 0.3;      // matches the box gun's angled mag
magProp.visible = false;
magProp.userData.well = MAG_WELL;   // layer 4: magProps registry reads this
gun.add(magProp);

/* ================== viewmodel: pistol (secondary) =================== */
// T swaps rifle <-> pistol. The pistol lives in its OWN camera group
// (pistolGun), built exactly like the rifle: a procedural build that
// shows by default, replaced by the real Quaternius pistol model if
// that file loads (same pack + folder as AssaultRifle_1). One hand
// only — pistols read fine one-handed and it keeps the grip simple;
// the hand + forearm stay even when the real model replaces the
// procedural gun parts.
//
// PISTOL TUNING KNOBS:
//   PISTOL_ROT_Y — model facing, same idea as RIFLE_ROT_Y (the pack
//                  exports barrels along +X, hence PI/2).
//   PISTOL_LEN   — normalized longest-axis length.
//   PISTOL_POS   — hip pose of the pistol group (camera space).
//   PISTOL_ADS_GUN_Y / PISTOL_ADS_DZ — ADS pose, the rifle's knobs.
const PISTOL_ROT_Y = Math.PI / 2;
const PISTOL_LEN = 0.34;
const PISTOL_POS = new THREE.Vector3(0.22, -0.205, -0.38);
const PISTOL_ADS_GUN_Y = -0.088;
const PISTOL_ADS_DZ = -0.1;
const PISTOL_ADS_SPEED = 16;     // snappier than the rifle's ADS_SPEED (11)
const pistolGun = new THREE.Group();
pistolGun.position.copy(PISTOL_POS);
camera.add(pistolGun);
pistolGun.visible = false;
const pistolParts = [];   // procedural gun parts (hidden if the real model loads)
{
  const metal = new THREE.MeshStandardMaterial({ color: 0x2b2c2f, roughness: 0.4, metalness: 0.65 });
  const polymer = new THREE.MeshStandardMaterial({ color: 0x1a1a1c, roughness: 0.85, metalness: 0.1 });
  const BOX = (w, h, d) => new THREE.BoxGeometry(w, h, d);
  const part = (geo, mat, x, y, z, rx = 0) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z); m.rotation.x = rx;
    pistolGun.add(m); pistolParts.push(m); return m;
  };
  part(BOX(0.052, 0.045, 0.26), metal, 0, 0.045, -0.03);            // slide
  part(BOX(0.02, 0.02, 0.05), metal, 0, 0.045, -0.185);             // muzzle
  part(BOX(0.046, 0.035, 0.22), polymer, 0, 0.005, -0.02);          // frame
  part(BOX(0.042, 0.13, 0.055), polymer, 0, -0.075, 0.055, 0.28);   // grip (raked)
  part(BOX(0.012, 0.03, 0.012), metal, 0, 0.082, -0.145);           // front post
  part(BOX(0.014, 0.028, 0.014), metal, -0.016, 0.08, 0.085);       // rear sight L
  part(BOX(0.014, 0.028, 0.014), metal, 0.016, 0.08, 0.085);        // rear sight R
  part(BOX(0.016, 0.03, 0.02), metal, 0, 0.055, 0.105, -0.5);       // hammer
  // One hand: glove wrapped on the grip + a camo forearm running
  // off-screen bottom-right (same recipe as the rifle's arms).
  const gloveMat = new THREE.MeshStandardMaterial({ color: 0x232323, roughness: 0.9, metalness: 0.05, envMapIntensity: 0.3 });
  const sleeveMat = new THREE.MeshStandardMaterial({ color: 0x232527, roughness: 1, metalness: 0, envMapIntensity: 0.35 });
  const hand = new THREE.Mesh(new THREE.SphereGeometry(0.5, 12, 10), gloveMat);
  hand.scale.set(0.056, 0.088, 0.062);
  hand.position.set(0, -0.078, 0.055); hand.rotation.x = 0.28;
  pistolGun.add(hand);
  // Layer 4: fingers on the grip — the bare sphere read as a mitten
  // next to the rifle's capsule-fingered grip hand. Same recipe:
  // four capsules curled across the front of the grip (stacked down
  // its rake) + a thumb up the side. Direct adds (not pistolParts)
  // so they stay with the hand when the real M1911 replaces the
  // procedural parts.
  const pfinger = (x, y, z, rx = 0, ry = 0, rz = 0) => {
    const f = new THREE.Mesh(new THREE.CapsuleGeometry(0.011, 0.03, 3, 10), gloveMat);
    f.position.set(x, y, z); f.rotation.set(rx, ry, rz);
    pistolGun.add(f); return f;
  };
  for (let i = 0; i < 4; i++)
    pfinger(0, -0.048 - i * 0.023, 0.026, 0.5, 0, Math.PI / 2);
  pfinger(-0.034, -0.06, 0.048, 0.3, 0, 0.9);   // thumb
  const fore = new THREE.Mesh(new THREE.CylinderGeometry(0.037, 0.047, 0.36, 10), sleeveMat);
  fore.position.set(0.11, -0.25, 0.23); fore.rotation.set(0.95, 0, -0.5);
  pistolGun.add(fore);
}
// --- real pistol: Fab M1911 (Xeradev, free) replaces the box gun ---
// FBX, NonRigged (our viewmodel animation is code-driven, so the
// unrigged mesh is the right one). Same treatment as the rifle:
// keep the file's textures where it has them, standard-material
// swap where it doesn't, Box3-normalize to PISTOL_LEN. Fallback
// chain: M1911 -> Quaternius OBJ (below) -> procedural pistol.
// M1911_ROT_Y is the facing knob: if the pistol points AT the
// camera in playtest, add Math.PI; if sideways, ±Math.PI / 2.
const M1911_ROT_Y = -Math.PI / 2;   // flipped Nov 27 playtest: PI/2 pointed it at the camera
{
  const url = 'assets/packs/fab-m1911/FBX/NonRigged/NonRigged_M1911.fbx';
  new FBXLoader().load(url, obj => {
    obj.traverse(o => {
      if (!o.isMesh) return;
      // Layer 4: mapped parts convert to MeshStandardMaterial via
      // fabToStandard (the old code cloned the Phong material, so
      // the 1911's textures never got real PBR light response);
      // unmapped parts keep the known gunmetal finish (forceColor).
      const fix = (m) => fabToStandard(m, 0.55, 0.42, 0x33373c);
      o.material = Array.isArray(o.material) ? o.material.map(fix) : fix(o.material);
    });
    const box = new THREE.Box3().setFromObject(obj);
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    const s = PISTOL_LEN / (Math.max(size.x, size.y, size.z) || 1);
    obj.rotation.y = M1911_ROT_Y;
    obj.scale.setScalar(s);
    const rc = center.clone().applyEuler(obj.rotation).multiplyScalar(s);
    obj.position.set(0, -0.01, -0.02).sub(rc);
    pistolGun.add(obj);
    for (const p of pistolParts) p.visible = false;
    console.log('[assets] loaded real pistol (Fab M1911)');
  }, undefined, () => {
    console.warn('[assets] M1911 failed to load — trying Quaternius pistol');
    loadQuaterniusPistol();
  });
}
// Layer 4: pistol mag prop — the rifle had one since the reload was
// posed, but the pistol "just dipped", so its reload showed no mag
// leaving or seating. Same recipe, sized/raked to the grip; the
// frame loop drives it from reloadPose via the magProps registry.
const pistolMagProp = new THREE.Mesh(
  new THREE.BoxGeometry(0.036, 0.115, 0.05),
  new THREE.MeshStandardMaterial({ color: 0x2c2f34, roughness: 0.5, metalness: 0.6, envMapIntensity: 0.8, transparent: true })
);
pistolMagProp.position.set(0, -0.11, 0.052);
pistolMagProp.rotation.x = 0.28;      // matches the grip rake
pistolMagProp.visible = false;
pistolMagProp.userData.well = new THREE.Vector3(0, -0.11, 0.052);
pistolGun.add(pistolMagProp);
// --- fallback pistol: Quaternius Pistol_1 (CC0), same pack as the rifle ---
function loadQuaterniusPistol() {
  const packPath = 'assets/packs/ultimate-guns/Ultimate%20Gun%20Pack%20-%20July%202019/OBJ/';
  const tryPistol = (stem) => new Promise(resolve => {
    const mtlLoader = new MTLLoader();
    mtlLoader.setPath(packPath);
    mtlLoader.load(stem + '.mtl', mats => {
      mats.preload();
      const objLoader = new OBJLoader();
      objLoader.setMaterials(mats);
      objLoader.setPath(packPath);
      objLoader.load(stem + '.obj', obj => resolve(obj), undefined, () => resolve(null));
    }, undefined, () => resolve(null));
  });
  (async () => {
    for (const stem of ['Pistol_1', 'Pistol_2', 'Pistol_3']) {
      const obj = await tryPistol(stem);
      if (!obj) continue;
      // Same treatment as the rifle: standard materials (the file's
      // own can render near-black), then Box3-normalize to PISTOL_LEN.
      obj.traverse(o => {
        if (!o.isMesh) return;
        const swap = (m) => new THREE.MeshStandardMaterial({
          color: (m && m.color) ? m.color.clone() : new THREE.Color(0x2e3134),
          metalness: 0.35, roughness: 0.5, envMapIntensity: 0.9,
        });
        o.material = Array.isArray(o.material) ? o.material.map(swap) : swap(o.material);
      });
      const box = new THREE.Box3().setFromObject(obj);
      const size = box.getSize(new THREE.Vector3());
      const center = box.getCenter(new THREE.Vector3());
      const s = PISTOL_LEN / (Math.max(size.x, size.y, size.z) || 1);
      obj.rotation.y = PISTOL_ROT_Y;
      obj.scale.setScalar(s);
      const rc = center.clone().applyEuler(obj.rotation).multiplyScalar(s);
      obj.position.set(0, -0.01, -0.02).sub(rc);
      pistolGun.add(obj);
      for (const p of pistolParts) p.visible = false;
      console.log(`[assets] loaded real pistol (${stem}.obj)`);
      return;
    }
    console.log('[assets] no pistol model found — keeping procedural pistol');
  })();
}
// Pistol muzzle flash (own plane + light, mirrors the rifle's).
const pistolFlashMat = new THREE.MeshBasicMaterial({ color: 0xffd76a, transparent: true, opacity: 0 });
const pistolFlash = new THREE.Mesh(new THREE.PlaneGeometry(0.22, 0.22), pistolFlashMat);
pistolFlash.position.set(0, 0.045, -0.24);
pistolGun.add(pistolFlash);
const pistolFlashLight = new THREE.PointLight(0xffc266, 0, 7);
pistolFlashLight.position.set(0, 0.045, -0.22);
pistolGun.add(pistolFlashLight);

/* ===================== viewmodel: SMG (MAC-10) ====================== */
// Third weapon (key 3, or in the T cycle): the Fab MAC-10. Same
// recipe as the pistol — own camera group, procedural fallback
// build, real FBX on top. The pack ships the magazine as a SEPARATE
// FBX; both files share one export space, so they ride in a single
// holder and get Box3-normalized together (skip the mag and the
// grip looks hollow). The silencer file stays unused for now.
// SMG TUNING KNOBS: MAC10_ROT_Y facing, SMG_LEN size, SMG_POS pose.
const MAC10_ROT_Y = Math.PI / 2;
const SMG_LEN = 0.42;
const SMG_POS = new THREE.Vector3(0.23, -0.215, -0.40);
const SMG_ADS_GUN_Y = -0.078;
const SMG_ADS_DZ = -0.08;
const SMG_ADS_SPEED = 14;
const smgGun = new THREE.Group();
smgGun.position.copy(SMG_POS);
camera.add(smgGun);
smgGun.visible = false;
const smgParts = [];   // procedural parts (hidden if the real model loads)
{
  const metal = new THREE.MeshStandardMaterial({ color: 0x2b2c2f, roughness: 0.42, metalness: 0.62 });
  const polymer = new THREE.MeshStandardMaterial({ color: 0x1a1a1c, roughness: 0.85, metalness: 0.1 });
  const BOX = (w, h, d) => new THREE.BoxGeometry(w, h, d);
  const part = (geo, mat, x, y, z, rx = 0) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z); m.rotation.x = rx;
    smgGun.add(m); smgParts.push(m); return m;
  };
  // A MAC-10 is honestly a stamped-steel box with a stick mag — the
  // procedural build leans into that instead of faking curves.
  part(BOX(0.056, 0.078, 0.30), metal, 0, 0.03, -0.05);            // receiver
  part(BOX(0.024, 0.024, 0.10), metal, 0, 0.048, -0.245);          // barrel
  part(BOX(0.02, 0.018, 0.05), metal, 0, 0.082, -0.03);            // charging handle
  part(BOX(0.032, 0.17, 0.05), metal, 0, -0.078, -0.055, 0.06);    // the long mag
  part(BOX(0.042, 0.11, 0.052), polymer, 0, -0.062, 0.072, 0.25);  // grip (raked)
  part(BOX(0.04, 0.045, 0.07), metal, 0, 0.028, 0.135);            // wire-stock nub
  part(BOX(0.01, 0.026, 0.01), metal, 0, 0.082, -0.185);           // front post
  // One hand + camo forearm, same recipe as the pistol's.
  const gloveMat = new THREE.MeshStandardMaterial({ color: 0x232323, roughness: 0.9, metalness: 0.05, envMapIntensity: 0.3 });
  const sleeveMat = new THREE.MeshStandardMaterial({ color: 0x232527, roughness: 1, metalness: 0, envMapIntensity: 0.35 });
  // Layer 4: the hand was a literal BOX — the most Roblox read on
  // the whole viewmodel. Now the pistol's recipe: rounded lump on
  // the grip + capsule fingers curled across its front + thumb.
  const hand = new THREE.Mesh(new THREE.SphereGeometry(0.5, 12, 10), gloveMat);
  hand.scale.set(0.056, 0.088, 0.062);
  hand.position.set(0, -0.08, 0.072); hand.rotation.x = 0.25;
  smgGun.add(hand);
  const sfinger = (x, y, z, rx = 0, ry = 0, rz = 0) => {
    const f = new THREE.Mesh(new THREE.CapsuleGeometry(0.011, 0.03, 3, 10), gloveMat);
    f.position.set(x, y, z); f.rotation.set(rx, ry, rz);
    smgGun.add(f); return f;
  };
  for (let i = 0; i < 4; i++)
    sfinger(0, -0.05 - i * 0.023, 0.044, 0.5, 0, Math.PI / 2);
  sfinger(-0.034, -0.062, 0.066, 0.3, 0, 0.9);   // thumb
  const fore = new THREE.Mesh(new THREE.CylinderGeometry(0.037, 0.047, 0.36, 10), sleeveMat);
  fore.position.set(0.11, -0.25, 0.25); fore.rotation.set(0.95, 0, -0.5);
  smgGun.add(fore);
}
// --- real SMG: Fab MAC-10 (Xeradev, free), body + separate mag FBX ---
{
  const base = 'assets/packs/fab-mac10/FBX/NonRigged/';
  new FBXLoader().load(base + 'Mac10 Non Rigged.fbx', body => {
    new FBXLoader().load(base + 'Mac10 Mag Non Rigged.fbx',
      mag => mountMac10(body, mag),
      undefined,
      () => mountMac10(body, null));
  }, undefined, () => console.warn('[assets] MAC-10 failed to load — keeping procedural SMG'));
  function mountMac10(body, mag) {
    const holder = new THREE.Group();
    holder.add(body);
    if (mag) holder.add(mag);
    holder.traverse(o => {
      if (!o.isMesh) return;
      // Layer 4: same conversion as the M1911 — the embedded
      // textures stay, but as MeshStandardMaterial maps, so the
      // MAC-10's steel answers the dusk rig like metal, not Phong.
      const fix = (m) => fabToStandard(m, 0.55, 0.42);
      o.material = Array.isArray(o.material) ? o.material.map(fix) : fix(o.material);
    });
    const box = new THREE.Box3().setFromObject(holder);
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    const s = SMG_LEN / (Math.max(size.x, size.y, size.z) || 1);
    holder.rotation.y = MAC10_ROT_Y;
    holder.scale.setScalar(s);
    const rc = center.clone().applyEuler(holder.rotation).multiplyScalar(s);
    holder.position.set(0, -0.01, -0.02).sub(rc);
    smgGun.add(holder);
    for (const p of smgParts) p.visible = false;
    console.log('[assets] loaded real SMG (Fab MAC-10' + (mag ? ' + mag' : ', mag missing') + ')');
  }
}
// SMG muzzle flash (own plane + light, mirrors the pistol's).
const smgFlashMat = new THREE.MeshBasicMaterial({ color: 0xffd76a, transparent: true, opacity: 0 });
const smgFlash = new THREE.Mesh(new THREE.PlaneGeometry(0.26, 0.26), smgFlashMat);
smgFlash.position.set(0, 0.048, -0.33);
smgGun.add(smgFlash);
const smgFlashLight = new THREE.PointLight(0xffc266, 0, 7);
smgFlashLight.position.set(0, 0.048, -0.31);
smgGun.add(smgFlashLight);
// Layer 4: SMG mag prop — the long stick mag, seated where the
// procedural mag sits; a MAC-10 reload is mostly that mag travelling.
const smgMagProp = new THREE.Mesh(
  new THREE.BoxGeometry(0.032, 0.17, 0.05),
  new THREE.MeshStandardMaterial({ color: 0x2c2f34, roughness: 0.5, metalness: 0.6, envMapIntensity: 0.8, transparent: true })
);
smgMagProp.position.set(0, -0.078, -0.055);
smgMagProp.rotation.x = 0.06;      // matches the seated mag's tilt
smgMagProp.visible = false;
smgMagProp.userData.well = new THREE.Vector3(0, -0.078, -0.055);
smgGun.add(smgMagProp);

// Layer 4: every weapon's mag prop in one registry — the frame
// loop drives whichever belongs to the active weapon.
const magProps = { rifle: magProp, pistol: pistolMagProp, smg: smgMagProp };

/* ===================== viewmodel: melee knife ======================= */
// C = knife strike. The knife is its own camera group, hidden except
// mid-swing; the group origin is the WRIST, so the swing (meleePose)
// pivots there and the whole arm carves the arc. Rebuilt after the
// first version read as "a stick on an arm": the blade is now an
// extruded clip-point PROFILE (wide at the base, swept tip, lighter
// sharpened-edge strip along the bottom), and it is GRIPPED — a
// gloved fist (palm + curled fingers + thumb, same lump recipe as the
// gun arms) wraps the handle behind a brass crossguard, with a camo
// forearm running off-screen. It enters the swing already in hand.
const knife = new THREE.Group();
camera.add(knife);
knife.visible = false;
knife.scale.setScalar(1.18);   // slightly larger than the first build
{
  const steel = new THREE.MeshStandardMaterial({ color: 0xb9c0c7, roughness: 0.3, metalness: 0.9 });
  const edgeSteel = new THREE.MeshStandardMaterial({ color: 0xe9eef3, roughness: 0.18, metalness: 1.0 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x1c1c1e, roughness: 0.8, metalness: 0.2 });
  const brass = new THREE.MeshStandardMaterial({ color: 0x7d6435, roughness: 0.4, metalness: 0.85 });
  const glove = new THREE.MeshStandardMaterial({ color: 0x232323, roughness: 0.9, metalness: 0.05 });
  const sleeve = new THREE.MeshStandardMaterial({ color: 0x232527, roughness: 1, metalness: 0 });
  const BOX = (w, h, d) => new THREE.BoxGeometry(w, h, d);
  const BALL = (w, h, d) => { const g = new THREE.SphereGeometry(0.5, 10, 8); g.scale(w, h, d); return g; };
  const part = (geo, mat, x, y, z, rx = 0, ry = 0, rz = 0) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z); m.rotation.set(rx, ry, rz);
    knife.add(m); return m;
  };
  const lump = part;   // same helper, glove lumps below read better

  // --- blade: an extruded side profile (shape x = length, y = height,
  // edge along the bottom). Rotated so length runs forward (-z). ---
  const bladeShape = new THREE.Shape();
  bladeShape.moveTo(0, -0.026);                                   // edge at the guard
  bladeShape.lineTo(0.19, -0.021);                                // edge runs, rising slightly
  bladeShape.quadraticCurveTo(0.26, -0.015, 0.30, 0.028);         // clip point sweeps up to the tip
  bladeShape.lineTo(0.04, 0.032);                                 // spine
  bladeShape.lineTo(0, 0.032);
  bladeShape.closePath();
  const bladeGeo = new THREE.ExtrudeGeometry(bladeShape, { depth: 0.005, bevelEnabled: false });
  bladeGeo.translate(0, 0, -0.0025);                              // centre the thickness
  const blade = new THREE.Mesh(bladeGeo, steel);
  blade.rotation.y = Math.PI / 2;                                 // shape +x -> world -z
  blade.position.set(0, 0.01, -0.075);                            // base sits at the guard
  knife.add(blade);
  // Sharpened edge: a lighter, slightly thicker strip tracing the
  // edge line, so the cutting edge catches the light as it swings.
  const edgeShape = new THREE.Shape();
  edgeShape.moveTo(0, -0.026);
  edgeShape.lineTo(0.19, -0.021);
  edgeShape.quadraticCurveTo(0.26, -0.015, 0.30, 0.028);
  edgeShape.lineTo(0.295, 0.017);
  edgeShape.quadraticCurveTo(0.25, -0.007, 0.185, -0.012);
  edgeShape.lineTo(0, -0.016);
  edgeShape.closePath();
  const edgeGeo = new THREE.ExtrudeGeometry(edgeShape, { depth: 0.0068, bevelEnabled: false });
  edgeGeo.translate(0, 0, -0.0034);
  const edge = new THREE.Mesh(edgeGeo, edgeSteel);
  edge.rotation.y = Math.PI / 2;
  edge.position.copy(blade.position);
  knife.add(edge);

  // --- furniture: brass crossguard, gripped handle, pommel ---
  part(BOX(0.105, 0.02, 0.03), brass, 0, 0.008, -0.062);                    // crossguard
  part(new THREE.CylinderGeometry(0.017, 0.02, 0.12, 10), dark, 0, 0.005, 0.005, Math.PI / 2); // handle
  for (const rz of [-0.03, 0.005, 0.04])                                    // grip rings
    part(new THREE.TorusGeometry(0.0195, 0.0028, 8, 18), dark, 0, 0.005, rz);
  part(new THREE.CylinderGeometry(0.021, 0.021, 0.014, 10), brass, 0, 0.005, 0.072, Math.PI / 2); // pommel cap

  // --- the hand: fist wrapped on the handle (gun-arm lump recipe) ---
  lump(BALL(0.056, 0.07, 0.088), glove, 0, -0.014, 0.008, 0.15);             // palm under the handle
  for (let i = 0; i < 4; i++)                                               // fingers curled over the top
    lump(BALL(0.052, 0.026, 0.024), glove, 0, 0.03, -0.034 + i * 0.026, 0.35);
  lump(BALL(0.024, 0.026, 0.052), glove, -0.033, 0.012, -0.008, 0, 0, 0.4);  // thumb on the side
  lump(BALL(0.058, 0.045, 0.05), glove, 0.004, -0.032, 0.062, 0.3);          // wrist heel
  // Camo forearm: a sleeve segment from the wrist off-screen
  // down-right, stretched between two points like the gun arms.
  const fa = new THREE.Vector3(0.01, -0.03, 0.07), fb = new THREE.Vector3(0.16, -0.20, 0.31);
  const fdir = new THREE.Vector3().subVectors(fb, fa);
  const fore = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.048, fdir.length(), 10), sleeve);
  fore.position.copy(fa).addScaledVector(fdir, 0.5);
  fore.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), fdir.normalize());
  knife.add(fore);
}

/* ================== realism pass 2 (Dec 1, 2026) =================== */
// Shravan's call: graphics + gameplay are the drop-off vs real games.
// RECOIL_KEEP     fraction of a shot's pitch kick that STAYS in aim;
//                 the rest becomes camKick, which the camera recovers
// RECOIL_RECOVER  camKick decay rate once the trigger is quiet
// RECOIL_HOLD_MS  quiet time before recovery starts
// RECOIL_YAW      max random yaw jitter per shot (also recoverable)
// CAMKICK_MAX     cap on recoverable kick so mag-dumps stay sane
// STAGGER_*       bot knockback nudge (m) on a non-lethal hit
// FLINCH_HEAD_MS  headshot flinch freeze (body hits keep 350 ms)
// SHAKE_*         camera shake on taking damage (rad, per dmg point)
// FLASH_*         muzzle-flash light intensity range, random per shot
// VM_FILL_*       camera-rigged fill so the gun never crushes to black
const RECOIL_KEEP = 0.35;
const RECOIL_RECOVER = 7;
const RECOIL_HOLD_MS = 70;
const RECOIL_YAW = 0.0035;
const CAMKICK_MAX = 0.085;
const STAGGER_BODY = 0.09;
const STAGGER_HEAD = 0.16;
const FLINCH_HEAD_MS = 550;
const SHAKE_PER_DMG = 0.0016;
const SHAKE_MAX = 0.05;
const SHAKE_DECAY = 9;
const FLASH_MIN = 2.6, FLASH_MAX = 3.8;
const VM_FILL_INTENSITY = 0.5;
const VM_FILL_DIST = 2.0;
let dmgShake = 0;   // current damage-shake amplitude (rad), decays in the frame loop

/* ================== layer 3: character life (Dec 1, 2026) =================== */
// Deaths pick their clip by HOW the kill happened (headshot / back /
// front), the corpse settles + puffs dust as it lands instead of
// freezing at the clip's last frame, flinches re-roll their clip and
// vary their length, moving soldiers lean into their motion, and the
// cast NPCs re-roll their idles on human timescales (Samara fastest).
const DEATH_SETTLE_M = 0.05;   // extra metres the corpse eases down as it settles
const DEATH_DUST_T = 0.5;      // s after death: dust puff as the body lands
const DEATH_SINK_T = 2.1;      // s: corpse sink+fade starts (per-bot ± DEATH_SINK_VAR)
const DEATH_SINK_VAR = 0.45;
const FLINCH_BODY_MIN = 300, FLINCH_BODY_VAR = 140;   // body flinch freeze range (ms)
const FLINCH_HEAD_MIN = 480, FLINCH_HEAD_VAR = 180;   // headshot flinch freeze range (ms)
const STAGGER_VAR = 0.5;       // stagger distance spread: ×(1 − VAR/2 .. 1 + VAR/2)
const LEAN_PITCH_K = 0.013;    // body pitch (rad) per m/s of forward speed
const LEAN_ROLL_K = 0.013;     // body roll (rad) per m/s of lateral speed
const LEAN_MAX_P = 0.075, LEAN_MAX_R = 0.06;
const LEAN_EASE = 0.12;        // per-frame chase toward the lean target
// NPC idle re-roll intervals (ms): [base, spread] per cast member.
const NPC_ROLL_MS = { vane: [9000, 6000], samara: [4000, 3500], driver: [12000, 6000], npc: [8000, 5000] };

/* ================== layer 16: death detail — dropped weapons (Dec 1, 2026) =================== */
// A killed soldier's rifle used to vanish with the death clip (the
// rigs carry no weapon mesh — the muzzle has always been procedural).
// Now the rifle LEAVES HIS HANDS: a pooled prop (DROP_GUN_N slots,
// recycled round-robin like the casings) spawns at his hands, tumbles
// under gravity, bounces ONCE on the surface under it (the casing
// system's casingFloorFor — deck/crate/ground, never through the
// floor he died on), clatters (sample-first AudioSys.gunClatter,
// distance-faded), settles flat on its side, and then lies with the
// corpse — sinking and fading on the corpse's own Layer 3 timer,
// released when the bot respawns or the corpse is cleaned up.
// Pure presentation: damage, death timing and AI numbers untouched.
const DROP_GUN_N = 8;                // pooled dropped-rifle props
const DROP_GUN_REST_Y = 0.05;        // rest offset: half the receiver's thickness, lying on its side
const DROP_GUN_BOUNCE_MIN = 1.6;     // impact speed (m/s) needed for the one bounce
const DROP_GUN_BOUNCE_KEEP = 0.28;   // fraction of impact speed kept on the bounce
const DROP_GUN_SETTLE_S = 0.16;      // s: eased roll-flat once the fall ends
const DROP_GUN_CLATTER_VOL = 0.22;   // clatter volume at point-blank
const DROP_GUN_CLATTER_RANGE = 26;   // m: clatter fades to zero by here
const DROP_GUN_CLATTER_CD_MS = 90;   // global gap between clatters (multi-kills)

/* ================== layer 4: weapon feel (Dec 1, 2026) =================== */
// Materials first: the Fab M1911 / MAC-10 keep their EMBEDDED
// textures, but FBXLoader hands them over as MeshPhongMaterial —
// Phong doesn't take the Layer-2 dusk rig / HDRI environment the
// way real metal and polymer do, so textured parts read flat and
// plasticky next to the PBR world. fabToStandard() (declared with
// the rifle loader) converts them to MeshStandardMaterial carrying
// the same maps, sRGB-corrected and anisotropy-filtered.
// Handling second, all per-weapon in WEAPON_DEFS:
//   swapMs / swapDrop — draw weight: the pistol comes up fast and
//     shallow, the rifle slow and deep, the MAC-10 between.
//   reloadDip / reloadRoll — reload character: the pistol dips
//     least and barely rolls, the MAC-10 dips and rolls most (that
//     long stick mag has to clear the well).
// And every weapon now owns a mag prop (magProps), so pistol and
// SMG reloads show the mag leave and seat like the rifle's does.
const VM_TEX_ANISO = 8;   // gun texture filtering at grazing angles (matches pbrMat)

// Viewmodel fill: a soft camera-rigged light so the gun + hands keep
// readable PBR shading when the player faces away from the sun —
// without it the viewmodel crushes to flat black, the worst "cheap
// game" tell in first person. Short range, low intensity: it kisses
// the viewmodel, it doesn't light the room. (Declared here, beside
// its knobs — the camera itself exists from much earlier.)
const vmFill = new THREE.PointLight(0xffe6c4, VM_FILL_INTENSITY, VM_FILL_DIST);
vmFill.position.set(0.12, 0.1, 0.15);
camera.add(vmFill);

/* ================== layer 14: enemy fire identity (Dec 1, 2026) =================== */
// Incoming fire should READ the way real shooters communicate it:
// who is shooting, with what, and from where — before the damage
// lands. Three channels, all presentation only (bot damage, hit
// chance, HP and the attack-token cap are UNTOUCHED):
//   FIRE_ID — per-role weapon character. Rushers carry the SMG:
//     fast short bursts, small quick flash, snappy high voice.
//     Holders carry the aimed rifle: slow deliberate shots, the
//     biggest flash, a heavy low voice. Flankers sit between.
//     Expressed ONLY through burst size/interval, tracer, flash
//     and sound — the per-bullet maths never sees the role.
//   Tracers — enemy rounds burn hot orange (ENEMY_TRACER_COLOR)
//     and hang a beat longer than the player's pale gold, so fire
//     lanes read by colour at a glance: gold = yours, orange =
//     theirs, and the orange lane points back at the shooter.
//   Flash + sound — every bot shot gets a pooled muzzle-flash
//     sprite; ONE shared point light (perf law) is claimed by the
//     nearest shooter. Enemy shots are sample-first
//     ('enemy-smg' / 'enemy-rifle'), distance-faded and stereo-
//     panned toward the shooter, so ears localise fire too.
const FIRE_ID = {
  rush:  { burstMin: 5, burstVar: 3, interval: 0.075, flash: 0.46, sample: 'enemy-smg',   lp: 2600, thump: 150, rate: 1.12 },
  flank: { burstMin: 3, burstVar: 2, interval: 0.12,  flash: 0.58, sample: 'enemy-rifle', lp: 2100, thump: 120, rate: 1.0 },
  hold:  { burstMin: 2, burstVar: 1, interval: 0.21,  flash: 0.72, sample: 'enemy-rifle', lp: 1700, thump: 95,  rate: 0.92 },
};
const PLAYER_TRACER_COLOR = 0xffd9a0;   // the pool's original warm gold
const ENEMY_TRACER_COLOR = 0xff8f2e;    // hot orange: enemy fire only
const ENEMY_TRACER_LIFE_S = 0.09;       // enemy lanes linger vs the player's 0.06
const BOT_FLASH_N = 6;                  // pooled muzzle-flash sprites
const BOT_FLASH_LIFE_S = 0.05;          // sprite hang per shot (s)
const BOT_FLASH_LIGHT_DIST = 11;        // shared light reach (m)
const BOT_FLASH_LIGHT_MAX = 2.4;        // shared light peak intensity
const ENEMY_SND_RANGE = 46;             // m: enemy shots fade to nothing by here
const ENEMY_SND_VOL = 0.5;              // point-blank enemy shot volume
function fireIdFor(bot) { return FIRE_ID[bot.role] || FIRE_ID.flank; }
function roleBurstFor(bot) { const f = fireIdFor(bot); return f.burstMin + Math.floor(Math.random() * (f.burstVar + 1)); }

/* ============================ FX pools ============================== */
// Tracers, impact bursts and shell casings are POOLED: a fixed set of
// objects is recycled every shot, so firing never allocates garbage.
const _v1 = new THREE.Vector3(), _v2 = new THREE.Vector3();

// --- tracers: thin glowing lines from muzzle to impact point ---
const tracers = [];
for (let i = 0; i < 6; i++) {
  const geo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]);
  const line = new THREE.Line(geo, new THREE.LineBasicMaterial({
    color: 0xffd9a0, transparent: true, opacity: 0,
    blending: THREE.AdditiveBlending, depthWrite: false,
  }));
  line.frustumCulled = false; line.visible = false;
  scene.add(line);
  tracers.push({ line, life: 0, dur: 0.06 });
}
let tracerIdx = 0;
// Layer 14: colour + hang time are per-shot now — the player's
// rounds keep the pale-gold default, enemy rounds pass the orange
// + longer life so the two fire lanes never read alike.
function spawnTracer(from, to, color = PLAYER_TRACER_COLOR, durS = 0.06) {
  const t = tracers[tracerIdx++ % tracers.length];
  const p = t.line.geometry.attributes.position;
  p.setXYZ(0, from.x, from.y, from.z);
  p.setXYZ(1, to.x, to.y, to.z);
  p.needsUpdate = true;
  t.line.material.color.setHex(color);
  t.dur = durS;
  t.life = 1; t.line.visible = true;
}
function updateTracers(dt) {
  for (const t of tracers) {
    if (t.life <= 0) continue;
    t.life -= dt / (t.dur || 0.06);
    t.line.material.opacity = Math.max(0, t.life) * 0.55;
    if (t.life <= 0) t.line.visible = false;
  }
}

// --- impact bursts: a puff of dust (surfaces) or sparks (bots) ---
// Soft round sprite: without a map, THREE.Points renders hard SQUARES —
// the cheapest "not a real game" tell there is. One shared radial-
// gradient texture makes every burst read as dust/smoke instead.
const _puffCv = document.createElement('canvas'); _puffCv.width = _puffCv.height = 64;
{
  const g = _puffCv.getContext('2d');
  const gr = g.createRadialGradient(32, 32, 2, 32, 32, 30);
  gr.addColorStop(0, 'rgba(255,255,255,0.85)');
  gr.addColorStop(0.55, 'rgba(255,255,255,0.38)');
  gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
}
const puffTex = new THREE.CanvasTexture(_puffCv);
// Layer 4: muzzle flashes borrow the same soft radial sprite,
// additively blended — a brief ball of glowing gas instead of a
// hard-edged yellow card. (Assigned here because puffTex is born
// in this block, after the flash materials themselves.)
for (const fm of [flashMat, pistolFlashMat, smgFlashMat]) {
  fm.map = puffTex; fm.blending = THREE.AdditiveBlending; fm.depthWrite = false; fm.needsUpdate = true;
}
// --- layer 14: bot muzzle flashes — pooled sprites + ONE shared light ---
// Until now a firing bot showed only a tracer and a wisp of orange
// dust: you couldn't see WHERE a burst came from at dusk. Each shot
// now pops a soft additive flash sprite at the muzzle (scale carries
// the role: SMG small/quick, rifle big), and a single shared point
// light — claimed by whichever shooter is nearest the player —
// throws the shot's light onto nearby walls. Sprites are pooled,
// the light is one object: the perf law holds.
const botFlashes = [];
for (let i = 0; i < BOT_FLASH_N; i++) {
  const sm = new THREE.SpriteMaterial({
    map: puffTex, color: 0xffc873, transparent: true, opacity: 0,
    blending: THREE.AdditiveBlending, depthWrite: false,
  });
  const sp = new THREE.Sprite(sm);
  sp.visible = false; sp.frustumCulled = false;
  scene.add(sp);
  botFlashes.push({ sp, life: 0 });
}
let botFlashIdx = 0;
const botFlashLight = new THREE.PointLight(0xffb45e, 0, BOT_FLASH_LIGHT_DIST);
scene.add(botFlashLight);
let botFlashLightD = Infinity;   // range of the shooter currently owning the light
function spawnBotFlash(pos, bot) {
  const f = fireIdFor(bot);
  const bf = botFlashes[botFlashIdx++ % botFlashes.length];
  bf.sp.position.copy(pos);
  const s = f.flash * (0.85 + Math.random() * 0.35);
  bf.sp.scale.set(s, s, 1);
  bf.sp.material.rotation = Math.random() * Math.PI;
  bf.life = 1; bf.sp.visible = true;
  // Nearest shooter owns the light; a farther shot keeps its sprite
  // only. Intensity eases off with range so a distant holder still
  // winks light without strobing the whole map.
  const d = Math.hypot(player.pos.x - pos.x, player.pos.z - pos.z);
  if (botFlashLight.intensity <= 0.01 || d <= botFlashLightD) {
    botFlashLightD = d;
    botFlashLight.position.set(pos.x, pos.y, pos.z);
    botFlashLight.intensity = BOT_FLASH_LIGHT_MAX * Math.max(0.25, 1 - d / 40);
  }
}
function updateBotFlashes(dt) {
  for (const bf of botFlashes) {
    if (bf.life <= 0) continue;
    bf.life -= dt / BOT_FLASH_LIFE_S;
    bf.sp.material.opacity = Math.max(0, bf.life) * 0.9;
    if (bf.life <= 0) bf.sp.visible = false;
  }
  if (botFlashLight.intensity > 0) {
    botFlashLight.intensity = Math.max(0, botFlashLight.intensity - dt * 55);
    if (botFlashLight.intensity <= 0) botFlashLightD = Infinity;
  }
}
const BURST_N = 10;
const bursts = [];
for (let i = 0; i < 12; i++) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(BURST_N * 3), 3));
  const pts = new THREE.Points(geo, new THREE.PointsMaterial({
    size: 0.09, map: puffTex, transparent: true, opacity: 0, depthWrite: false,
  }));
  pts.frustumCulled = false; pts.visible = false;
  scene.add(pts);
  bursts.push({ pts, vel: new Float32Array(BURST_N * 3), life: 0, maxLife: 0.4, gravity: 6 });
}
let burstIdx = 0;
function spawnBurst(point, normal, color, speed = 2.4, life = 0.38, gravity = 6, size = 0.09, additive = false) {
  const b = bursts[burstIdx++ % bursts.length];
  // Layer 13: the quality ladder scales how many of the pooled
  // particles actually fly; the rest park far underground (and
  // updateBursts skips them via b.active).
  b.active = Math.max(2, Math.round(BURST_N * qualityBurstDensity));
  b.pts.material.size = size;
  // Layer 8: metal sparks burn ADDITIVE (they're light, not dust);
  // set per spawn because the pool is shared with every dust puff.
  b.pts.material.blending = additive ? THREE.AdditiveBlending : THREE.NormalBlending;
  const p = b.pts.geometry.attributes.position;
  for (let i = 0; i < BURST_N; i++) {
    if (i >= b.active) { p.setXYZ(i, point.x, -50, point.z); b.vel[i * 3] = 0; b.vel[i * 3 + 1] = 0; b.vel[i * 3 + 2] = 0; continue; }
    p.setXYZ(i, point.x, point.y, point.z);
    // Random cone of velocities around the surface normal.
    b.vel[i * 3] = normal.x * speed * (0.4 + Math.random() * 0.6) + (Math.random() - 0.5) * 1.6;
    b.vel[i * 3 + 1] = Math.abs(normal.y) * speed * Math.random() + Math.random() * 1.1;
    b.vel[i * 3 + 2] = normal.z * speed * (0.4 + Math.random() * 0.6) + (Math.random() - 0.5) * 1.6;
  }
  p.needsUpdate = true;
  b.pts.material.color.setHex(color);
  b.maxLife = life; b.life = life; b.gravity = gravity;
  b.pts.visible = true;
}
function updateBursts(dt) {
  for (const b of bursts) {
    if (b.life <= 0) continue;
    b.life -= dt;
    if (b.life <= 0) { b.pts.visible = false; b.pts.material.opacity = 0; continue; }
    const p = b.pts.geometry.attributes.position;
    const act = b.active === undefined ? BURST_N : b.active;   // layer 13: parked particles stay parked
    for (let i = 0; i < act; i++) {
      b.vel[i * 3 + 1] -= b.gravity * dt;
      p.setXYZ(i,
        p.getX(i) + b.vel[i * 3] * dt,
        Math.max(0.02, p.getY(i) + b.vel[i * 3 + 1] * dt),
        p.getZ(i) + b.vel[i * 3 + 2] * dt);
    }
    p.needsUpdate = true;
    b.pts.material.opacity = (b.life / b.maxLife) * 0.9;
  }
}

/* --- Layer 15: COMBAT ATMOSPHERE (all-day layered session, Dec 1) —
   gun smoke + movement dust. Until now a fired gun made a flash and
   (for the player) one quick grey burst that vanished in half a
   second; real barrels SMOKE — a thin wisp curls off the muzzle,
   drifts on the wind, and a gun that has been firing in bursts
   hangs a haze around itself that takes a second or two to clear.
   And fast feet on real ground kick dust: sprinting and sliding
   now answer per surface (Layer 8 kinds — dirt throws a plume,
   stone a thin scuff, wood and metal nothing).
   GUN SMOKE is a dedicated pool of soft sprites (the burst pool is
   Points — one size/opacity per burst can't grow a wisp). Each
   shooter's HEAT (0..1) rises per shot and decays over ~2 s; heat
   fattens the per-shot wisp and, past SMOKE_RESIDUAL_HEAT, keeps
   the player's barrel smoking between bursts. Wisps ride the
   Layer 7 wind clock: a base drift (SMOKE_WIND_X/Z) breathed on by
   the same slow gust sine that sways the cloth. MOVEMENT DUST
   rides the existing burst pool, so the Layer 13 ladder's burst
   density scales it for free; smoke wisp counts scale with the
   same knob. Pure presentation — no movement, damage, spread or
   Training numbers move. --- */
const SMOKE_N = 44;               // pooled smoke sprites (player + a whole squad's bursts)
const SMOKE_HEAT_PER_SHOT = 0.12; // barrel heat added per round fired
const SMOKE_HEAT_DECAY = 0.45;    // heat shed per second (a hot gun clears in ~2 s)
const SMOKE_RESIDUAL_HEAT = 0.45; // above this the player's barrel keeps smoking after a burst
const SMOKE_RESIDUAL_MS = 300;    // gap between residual barrel wisps
const SMOKE_WIND_X = 0.32;        // base breeze drift (m/s) the wisps ride
const SMOKE_WIND_Z = 0.18;
const SMOKE_RISE = 0.34;          // buoyant rise the wisp settles into (m/s)
const SMOKE_BOT_RANGE = 40;       // metres: bot muzzle smoke isn't spawned beyond this
const DUST_BY_KIND = { dirt: 1, stone: 0.4, fabric: 0.25, wood: 0, metal: 0 }; // foot-dust amount per Layer 8 kind
const SLIDE_DUST_MS = 80;         // gap between slide-plume puffs
const BOT_DUST_MIN_SPEED = 4.4;   // m/s: only a bot's fast advance (×1.7 gait) kicks dust
const BOT_DUST_RANGE = 30;        // metres: bot foot dust isn't spawned beyond this
const smokes = [];
for (let i = 0; i < SMOKE_N; i++) {
  const sm = new THREE.SpriteMaterial({
    map: puffTex, color: 0xb9bdc2, transparent: true, opacity: 0, depthWrite: false,
  });
  const sp = new THREE.Sprite(sm);
  sp.visible = false; sp.frustumCulled = false;
  scene.add(sp);
  smokes.push({ sp, life: 0, maxLife: 1, vx: 0, vy: 0, vz: 0, grow: 0.25, maxOp: 0.2, ph: Math.random() * 9 });
}
let smokeIdx = 0;
function spawnSmokePuff(x, y, z, vx, vy, vz, life, s0, grow, op) {
  const s = smokes[smokeIdx++ % smokes.length];
  s.sp.position.set(x, y, z);
  s.vx = vx; s.vy = vy; s.vz = vz;
  s.maxLife = life; s.life = life; s.grow = grow; s.maxOp = op;
  s.sp.scale.set(s0, s0, 1);
  s.sp.material.rotation = Math.random() * Math.PI * 2;
  s.sp.visible = true;
}
// One fired round's worth of muzzle smoke at (x,y,z) along the shot
// direction; `heat` is the shooter's barrel heat AFTER this shot.
function gunSmokeWisp(x, y, z, dx, dy, dz, heat) {
  const j = () => (Math.random() - 0.5) * 0.09;
  spawnSmokePuff(x, y, z,
    dx * 0.55 + j(), Math.max(0.16, dy * 0.55) + 0.2, dz * 0.55 + j(),
    0.8 + heat * 0.7 + Math.random() * 0.3,
    0.05 + heat * 0.035, 0.22 + heat * 0.16, 0.12 + heat * 0.13);
  // A hot gun sheds a second, lazier puff — the haze building up.
  if (heat > 0.5 && qualityBurstDensity >= 0.6) {
    spawnSmokePuff(x + j() * 2, y + 0.03, z + j() * 2,
      dx * 0.2 + j(), 0.26, dz * 0.2 + j(),
      1.5 + Math.random() * 0.5, 0.09, 0.3, 0.1 + heat * 0.1);
  }
}
let gunHeat = 0;              // the player's barrel heat (0..1)
let lastResidualSmokeAt = 0;  // wall-clock ms of the last residual barrel wisp
function notePlayerGunSmoke(now) {
  gunHeat = Math.min(1, gunHeat + SMOKE_HEAT_PER_SHOT);
  const d = raycaster.ray.direction;
  gunSmokeWisp(_v1.x, _v1.y, _v1.z, d.x, d.y, d.z, gunHeat);
}
function noteBotGunSmoke(bot, x, y, z, dx, dz) {
  bot.smokeHeat = Math.min(1, (bot.smokeHeat || 0) + SMOKE_HEAT_PER_SHOT);
  if (Math.hypot(player.pos.x - x, player.pos.z - z) > SMOKE_BOT_RANGE) return;
  gunSmokeWisp(x, y, z, dx, 0, dz, bot.smokeHeat);
}
const _smokePos = new THREE.Vector3(), _smokeDir = new THREE.Vector3();
function tickSmoke(dt, now) {
  // The breeze the wisps ride: Layer 7's slow gust sine, so smoke,
  // cloth and flora all breathe on the one clock.
  const gust = 0.55 + 0.45 * Math.sin(lifeT * LIFE_WIND_HZ * Math.PI * 2 * 0.37 + 1.7);
  const wx = SMOKE_WIND_X * gust, wz = SMOKE_WIND_Z * gust;
  for (const s of smokes) {
    if (s.life <= 0) continue;
    s.life -= dt;
    if (s.life <= 0) { s.sp.visible = false; s.sp.material.opacity = 0; continue; }
    const t = 1 - s.life / s.maxLife;   // 0 at birth, 1 at death
    // Velocity relaxes toward wind + buoyant rise; a slow sin
    // wobble on each puff's own phase is the curl.
    s.vx += (wx - s.vx) * Math.min(1, dt * 1.6) + Math.sin(lifeT * 2.7 + s.ph) * 0.1 * dt;
    s.vz += (wz - s.vz) * Math.min(1, dt * 1.6) + Math.cos(lifeT * 2.3 + s.ph) * 0.1 * dt;
    s.vy += (SMOKE_RISE - s.vy) * Math.min(1, dt * 1.2);
    const p = s.sp.position;
    p.x += s.vx * dt; p.y += s.vy * dt; p.z += s.vz * dt;
    const sc = s.sp.scale.x + s.grow * dt;
    s.sp.scale.set(sc, sc, 1);
    s.sp.material.opacity = s.maxOp * Math.min(1, t * 6) * Math.pow(1 - t, 1.15);
  }
  // Barrels cool: the player's here, each bot's on his own field.
  gunHeat = Math.max(0, gunHeat - SMOKE_HEAT_DECAY * dt);
  for (const b of bots) if (b.smokeHeat) b.smokeHeat = Math.max(0, b.smokeHeat - SMOKE_HEAT_DECAY * dt);
  // Residual barrel smoke: a hot player gun keeps breathing wisps
  // for a second or two after the burst ends.
  if (running && !cineMode && !cineOutro && gunHeat > SMOKE_RESIDUAL_HEAT
      && now - lastShotAt > 260 && now - lastResidualSmokeAt >= SMOKE_RESIDUAL_MS) {
    lastResidualSmokeAt = now;
    curWeapon().flash.getWorldPosition(_smokePos);
    camera.getWorldDirection(_smokeDir);
    spawnSmokePuff(_smokePos.x, _smokePos.y, _smokePos.z,
      _smokeDir.x * 0.18, 0.24, _smokeDir.z * 0.18,
      1.1 + Math.random() * 0.4, 0.045, 0.2, 0.1);
  }
}
/* Movement dust: the Layer 8 kind of the ground under a pair of
   feet, read with one downward ray against the same shootables the
   bullets use (stride-cadence calls only — a step, not a frame).
   A bot standing in the ray means no clean read: skip the dust. */
const dustRay = new THREE.Raycaster();
const _dustOrg = new THREE.Vector3(), _dustDown = new THREE.Vector3(0, -1, 0), _dustUp = new THREE.Vector3(0, 1, 0);
const _dustPt = new THREE.Vector3();
function groundKindAt(x, z, topY) {
  _dustOrg.set(x, topY + 1.2, z);
  dustRay.set(_dustOrg, _dustDown);
  dustRay.far = 3;
  const hits = dustRay.intersectObjects(shootables, false);
  if (!hits.length || hits[0].object.userData.bot) return null;
  return surfaceKindFor(hits[0], _dustUp);
}
function spawnFootDust(x, feetY, z, big) {
  const kind = groundKindAt(x, z, feetY);
  const amt = kind ? DUST_BY_KIND[kind] : 0;
  if (!amt) return;
  _dustPt.set(x, feetY + 0.05, z);
  const sizeMul = (kind === 'dirt' ? 1 : 0.6) * (0.6 + 0.4 * amt);
  spawnBurst(_dustPt, _dustUp, kind === 'dirt' ? 0x8a6b42 : 0xb0a58e,
    big ? 1.25 : 0.7, big ? 0.55 : 0.4, 2.2, (big ? 0.2 : 0.13) * sizeMul);
}
let lastSlideDustAt = 0;   // wall-clock ms of the last slide plume

// --- shell casings: tiny brass boxes that pop out and tumble away ---
const casings = [];
{
  const geo = new THREE.BoxGeometry(0.013, 0.013, 0.032);
  for (let i = 0; i < 10; i++) {
    const m = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({
      color: 0xc9a227, roughness: 0.35, metalness: 0.8, transparent: true,
    }));
    m.visible = false;
    scene.add(m);
    casings.push({ m, vel: new THREE.Vector3(), rot: new THREE.Vector3(), life: 0, floorY: CASING_REST_Y, bounced: false });
  }
}
let casingIdx = 0;
function spawnCasing() {
  const cs = casings[casingIdx++ % casings.length];
  curWeapon().group.localToWorld(cs.m.position.set(0.07, -0.02, 0.02));   // ejection port (active weapon)
  _v1.set(1, 0, 0).applyQuaternion(camera.quaternion);      // camera-right
  _v2.set(0, 0, 1).applyQuaternion(camera.quaternion);      // camera-back
  cs.vel.copy(_v1).multiplyScalar(0.8 + Math.random() * 0.5);
  cs.vel.y += 1.4 + Math.random() * 0.6;
  cs.vel.addScaledVector(_v2, 0.3);
  cs.rot.set(Math.random() * 9, Math.random() * 9, Math.random() * 9);
  cs.floorY = casingFloorFor(cs.m.position.x, cs.m.position.z, cs.m.position.y);   // the surface under the ejection port (deck/crate/ground)
  cs.bounced = false;
  cs.life = 0.8; cs.m.material.opacity = 1; cs.m.visible = true;
}
let lastCasingTickAt = 0;        // wall-clock ms of the last casing tick (see CASING_TICK_COOLDOWN_MS)
function updateCasings(dt) {
  for (const cs of casings) {
    if (cs.life <= 0) continue;
    cs.life -= dt;
    if (cs.life <= 0) { cs.m.visible = false; continue; }
    cs.vel.y -= 9.8 * dt;
    cs.m.position.addScaledVector(cs.vel, dt);
    if (cs.m.position.y < cs.floorY) {
      cs.m.position.y = cs.floorY;
      const impact = -cs.vel.y;
      if (!cs.bounced && impact > CASING_BOUNCE_MIN) {   // one bounce + tick, then it settles
        cs.bounced = true;
        cs.vel.y = impact * CASING_BOUNCE_KEEP;
        cs.vel.x *= 0.55; cs.vel.z *= 0.55;
        cs.rot.multiplyScalar(0.5);
        const nowMs = Date.now();
        if (nowMs - lastCasingTickAt >= CASING_TICK_COOLDOWN_MS) { lastCasingTickAt = nowMs; AudioSys.casingTick(); }
      } else { cs.vel.set(0, 0, 0); cs.rot.set(0, 0, 0); }   // settled: stop tumbling in place
    }
    cs.m.rotation.x += cs.rot.x * dt;
    cs.m.rotation.y += cs.rot.y * dt;
    cs.m.rotation.z += cs.rot.z * dt;
    if (cs.life < 0.25) cs.m.material.opacity = cs.life / 0.25;
  }
}

// --- dropped rifles (layer 16): when a soldier dies, his rifle
// leaves his hands. A fixed pool of props, recycled round-robin
// like the casings; each fall is integrated in updateDroppedGuns
// (frame loop), the floor comes from casingFloorFor (the same
// surface logic the brass uses), and the corpse's sink/fade drives
// the resting gun in updateBot. Built upright (barrel -Z, mag down)
// at world scale from the viewmodel box gun's proportions; it
// settles rolled onto its side. Per-slot material clones so each
// gun fades with its own corpse. ---
const droppedGuns = [];
let dropGunIdx = 0;
function buildDroppedRifle(metal, polymer) {
  const g = new THREE.Group();
  const part = (geo, mat, x, y, z, rx = 0) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z); m.rotation.x = rx;
    m.castShadow = true;
    g.add(m); return m;
  };
  const BOX = (w, h, d) => new THREE.BoxGeometry(w, h, d);
  const CYL = (r, len) => new THREE.CylinderGeometry(r, r, len, 10);
  part(BOX(0.07, 0.11, 0.36), metal, 0, 0, -0.04);               // receiver
  part(BOX(0.026, 0.02, 0.46), metal, 0, 0.066, -0.16);         // top rail
  part(BOX(0.06, 0.075, 0.27), polymer, 0, -0.004, -0.38);      // handguard
  part(CYL(0.012, 0.18), metal, 0, 0.008, -0.58, Math.PI / 2);  // barrel
  part(CYL(0.022, 0.07), metal, 0, 0.008, -0.68, Math.PI / 2);  // muzzle brake
  part(BOX(0.042, 0.17, 0.07), polymer, 0, -0.13, 0.01, 0.3);   // magazine (angled)
  part(BOX(0.042, 0.11, 0.06), polymer, 0, -0.1, 0.13, 0.45);   // grip
  part(BOX(0.052, 0.09, 0.22), polymer, 0, -0.008, 0.24);       // stock
  part(BOX(0.056, 0.11, 0.026), polymer, 0, -0.012, 0.36);      // butt pad
  return g;
}
{
  for (let i = 0; i < DROP_GUN_N; i++) {
    const metal = new THREE.MeshStandardMaterial({ color: 0x2f3033, roughness: 0.45, metalness: 0.65, transparent: true });
    const polymer = new THREE.MeshStandardMaterial({ color: 0x19191b, roughness: 0.85, metalness: 0.1, transparent: true });
    const g = buildDroppedRifle(metal, polymer);
    g.visible = false;
    scene.add(g);
    droppedGuns.push({ g, mats: [metal, polymer], vel: new THREE.Vector3(), rotVel: new THREE.Vector3(),
      mode: null, owner: null, bounced: false, restY: 0, settleT: 0,
      fromQ: new THREE.Quaternion(), toQ: new THREE.Quaternion() });
  }
}
function releaseDroppedGun(slot) {
  slot.mode = null; slot.owner = null; slot.g.visible = false;
}
function dropBotRifle(bot) {
  const slot = droppedGuns[dropGunIdx++ % droppedGuns.length];
  if (slot.owner && slot.owner.droppedGun === slot) slot.owner.droppedGun = null;   // stolen slot: old corpse loses its gun
  const p = bot.group.position;
  const ry = bot.group.rotation.y - SOLDIER_FACE_OFFSET;
  const fx = Math.sin(ry), fz = Math.cos(ry);   // the way he faces (playDeath's convention)
  slot.g.position.set(p.x + fx * 0.35, p.y + 1.12, p.z + fz * 0.35);   // at his hands
  slot.g.rotation.set(Math.random() * 0.6 - 0.3, ry + Math.PI, Math.random() * 0.6 - 0.3);
  slot.vel.set(fx * 0.55 + (Math.random() - 0.5) * 0.5, 0.55 + Math.random() * 0.3, fz * 0.55 + (Math.random() - 0.5) * 0.5);
  slot.rotVel.set((Math.random() - 0.5) * 11, (Math.random() - 0.5) * 7, (Math.random() - 0.5) * 11);
  slot.mode = 'fall'; slot.bounced = false; slot.owner = bot;
  for (const m of slot.mats) m.opacity = 1;
  slot.g.visible = true;
  bot.droppedGun = slot;
}
let lastGunClatterAt = 0;        // wall-clock ms of the last clatter (see DROP_GUN_CLATTER_CD_MS)
function gunClatterAt(x, z, impact) {
  const nowMs = Date.now();
  if (nowMs - lastGunClatterAt < DROP_GUN_CLATTER_CD_MS) return;
  const d = Math.hypot(player.pos.x - x, player.pos.z - z);
  const vol = DROP_GUN_CLATTER_VOL * Math.min(1, 0.35 + impact / 7) * Math.max(0, 1 - d / DROP_GUN_CLATTER_RANGE);
  if (vol <= 0.01) return;
  lastGunClatterAt = nowMs;
  AudioSys.gunClatter(vol);
}
const _dropPt = new THREE.Vector3(), _dropUp = new THREE.Vector3(0, 1, 0), _dropFwd = new THREE.Vector3();
function updateDroppedGuns(dt) {
  for (const s of droppedGuns) {
    if (!s.mode) continue;
    if (s.owner && (!s.owner.active || !s.owner.group.visible)) {   // corpse cleaned up (story deactivation / map reset): the gun goes with it
      if (s.owner.droppedGun === s) s.owner.droppedGun = null;
      releaseDroppedGun(s);
      continue;
    }
    const p = s.g.position;
    if (s.mode === 'fall') {
      s.vel.y -= 9.8 * dt;
      p.addScaledVector(s.vel, dt);
      s.g.rotation.x += s.rotVel.x * dt;
      s.g.rotation.y += s.rotVel.y * dt;
      s.g.rotation.z += s.rotVel.z * dt;
      const floorY = casingFloorFor(p.x, p.z, p.y) - CASING_REST_Y + DROP_GUN_REST_Y;   // the surface under the gun (deck/crate/ground)
      if (p.y <= floorY) {
        p.y = floorY;
        const impact = -s.vel.y;
        gunClatterAt(p.x, p.z, impact);
        spawnBurst(_dropPt.set(p.x, floorY + 0.05, p.z), _dropUp, 0xb0a58e, 0.8, 0.3, 3, 0.11);   // landing dust (Layer 13 density scales spawnBurst)
        if (!s.bounced && impact > DROP_GUN_BOUNCE_MIN) {   // one bounce, then it settles
          s.bounced = true;
          s.vel.y = impact * DROP_GUN_BOUNCE_KEEP;
          s.vel.x *= 0.45; s.vel.z *= 0.45;
          s.rotVel.multiplyScalar(0.4);
        } else {
          s.vel.set(0, 0, 0);
          s.mode = 'settle'; s.settleT = 0; s.restY = floorY;
          s.fromQ.copy(s.g.quaternion);
          _dropFwd.set(0, 0, -1).applyQuaternion(s.g.quaternion); _dropFwd.y = 0;
          if (_dropFwd.lengthSq() < 0.01) _dropFwd.set(0, 0, -1);
          _dropFwd.normalize();
          const yaw = Math.atan2(-_dropFwd.x, -_dropFwd.z);   // keep the heading it fell with
          s.toQ.setFromEuler(new THREE.Euler(0, yaw, (Math.random() < 0.5 ? 1 : -1) * Math.PI / 2, 'YXZ'));   // rolled onto its side
        }
      }
    } else if (s.mode === 'settle') {
      s.settleT += dt;
      const k = Math.min(1, s.settleT / DROP_GUN_SETTLE_S);
      s.g.quaternion.slerpQuaternions(s.fromQ, s.toQ, k * k * (3 - 2 * k));
      if (k >= 1) s.mode = 'rest';
    }
  }
}

// --- bullet holes: pooled decals where player shots hit the world ---
// A small dark radial-gradient disc (canvas texture), oriented to the
// hit face's normal and nudged 0.01 along it so it never z-fights.
// Pool of DECAL_MAX, recycled oldest-first; each hole lives ~20s and
// fades across its last 2s. One material clone per slot so the fades
// are independent. Bot hits don't get decals (they get sparks).
const DECAL_MAX = 120;
const DECAL_LIFE_MS = 20000;
const holeTex = (() => {
  const [c, g] = makeCanvas(128);
  const grad = g.createRadialGradient(64, 64, 2, 64, 64, 62);
  grad.addColorStop(0, 'rgba(6,5,4,0.96)');
  grad.addColorStop(0.35, 'rgba(8,6,5,0.88)');
  grad.addColorStop(0.7, 'rgba(12,10,8,0.45)');
  grad.addColorStop(1, 'rgba(12,10,8,0)');
  g.fillStyle = grad; g.fillRect(0, 0, 128, 128);
  g.strokeStyle = 'rgba(20,16,12,0.35)'; g.lineWidth = 2;   // chipped ring
  for (let i = 0; i < 7; i++) {
    g.beginPath();
    g.arc(64, 64, 16 + Math.random() * 26, Math.random() * 6, Math.random() * 2 + 0.4);
    g.stroke();
  }
  return new THREE.CanvasTexture(c);
})();
// Layer 8: the hole art varies by material — one generic scorch disc
// on everything was a "browser game" tell. Stone CHIPS (pale fresh
// crater + radiating cracks), wood SPLINTERS (dark puncture in a fan
// of torn fibres), metal DENTS (bright bare-metal strike in a dark
// dented ring — no scorch, bullets don't burn steel), dirt just
// dents softly (dark, feathered, low contrast). Fabric keeps the
// generic hole above, drawn small.
const chipTex = (() => {
  const [c, g] = makeCanvas(128);
  const grad = g.createRadialGradient(64, 64, 1, 64, 64, 60);
  grad.addColorStop(0, 'rgba(216,208,192,0.95)');
  grad.addColorStop(0.3, 'rgba(178,168,150,0.8)');
  grad.addColorStop(0.62, 'rgba(120,112,100,0.42)');
  grad.addColorStop(1, 'rgba(110,102,90,0)');
  g.fillStyle = grad; g.fillRect(0, 0, 128, 128);
  g.strokeStyle = 'rgba(52,46,38,0.55)';
  for (let i = 0; i < 8; i++) {                       // radiating cracks
    const a = Math.random() * Math.PI * 2, bend = (Math.random() - 0.5) * 0.3;
    g.lineWidth = 1 + Math.random();
    g.beginPath();
    g.moveTo(64 + Math.cos(a) * 7, 64 + Math.sin(a) * 7);
    g.lineTo(64 + Math.cos(a + bend) * (22 + Math.random() * 34), 64 + Math.sin(a + bend) * (22 + Math.random() * 34));
    g.stroke();
  }
  g.fillStyle = 'rgba(40,36,30,0.85)';               // the puncture itself
  g.beginPath(); g.arc(64, 64, 5, 0, 7); g.fill();
  return new THREE.CanvasTexture(c);
})();
const splinterTex = (() => {
  const [c, g] = makeCanvas(128);
  const cols = ['#6e5636', '#8a6b42', '#4a3517', '#a8895c'];
  for (let i = 0; i < 26; i++) {                     // torn fibres fanning out
    const a = Math.random() * Math.PI * 2, bend = (Math.random() - 0.5) * 0.22;
    g.strokeStyle = cols[i % cols.length];
    g.globalAlpha = 0.35 + Math.random() * 0.4;
    g.lineWidth = 1 + Math.random() * 1.6;
    g.beginPath();
    g.moveTo(64 + Math.cos(a) * 4, 64 + Math.sin(a) * 4);
    g.lineTo(64 + Math.cos(a + bend) * (18 + Math.random() * 44), 64 + Math.sin(a + bend) * (18 + Math.random() * 44));
    g.stroke();
  }
  g.globalAlpha = 1;
  const grad = g.createRadialGradient(64, 64, 1, 64, 64, 20);
  grad.addColorStop(0, 'rgba(16,10,4,0.97)');
  grad.addColorStop(0.7, 'rgba(24,16,7,0.85)');
  grad.addColorStop(1, 'rgba(24,16,7,0)');
  g.fillStyle = grad; g.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
})();
const dentTex = (() => {
  const [c, g] = makeCanvas(128);
  const grad = g.createRadialGradient(64, 64, 1, 64, 64, 44);
  grad.addColorStop(0, 'rgba(235,240,245,0.95)');    // bare metal flashing at the strike
  grad.addColorStop(0.18, 'rgba(150,155,160,0.75)');
  grad.addColorStop(0.45, 'rgba(38,40,44,0.8)');     // the dented ring
  grad.addColorStop(0.7, 'rgba(30,30,34,0.35)');
  grad.addColorStop(1, 'rgba(30,30,34,0)');
  g.fillStyle = grad; g.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
})();
const dirtDecalTex = (() => {
  const [c, g] = makeCanvas(128);
  const grad = g.createRadialGradient(64, 64, 2, 64, 64, 62);
  grad.addColorStop(0, 'rgba(30,22,12,0.8)');
  grad.addColorStop(0.55, 'rgba(38,29,16,0.5)');
  grad.addColorStop(1, 'rgba(38,29,16,0)');
  g.fillStyle = grad; g.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
})();
const DECAL_TEX_BY_NAME = { hole: holeTex, chip: chipTex, splinter: splinterTex, dent: dentTex, dirt: dirtDecalTex };
const decals = [];
{
  const geo = new THREE.PlaneGeometry(1, 1);
  for (let i = 0; i < DECAL_MAX; i++) {
    const mat = new THREE.MeshBasicMaterial({
      map: holeTex, transparent: true, opacity: 0, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    });
    const m = new THREE.Mesh(geo, mat);
    m.visible = false; m.renderOrder = 3;
    scene.add(m);
    decals.push({ m, bornAt: 0 });
  }
}
let decalIdx = 0;
function spawnHole(point, normal, now, kind = 'stone') {
  const d = decals[decalIdx++ % DECAL_MAX];
  // Layer 8: art + size come from the material's IMPACT_FX profile
  // (chip crater on stone, splinter fan on wood, small bright dent
  // on metal, big soft depression in dirt).
  const prof = IMPACT_FX[kind] || IMPACT_FX.stone;
  const tex = DECAL_TEX_BY_NAME[prof.tex] || holeTex;
  if (d.m.material.map !== tex) { d.m.material.map = tex; d.m.material.needsUpdate = true; }
  d.m.position.copy(point).addScaledVector(normal, 0.01);
  if (Math.abs(normal.y) > 0.99) {
    // Ground / ceiling: lookAt degenerates on a vertical normal, so
    // set the tilt directly (the z term is the random roll).
    d.m.rotation.set(normal.y > 0 ? -Math.PI / 2 : Math.PI / 2, 0, Math.random() * Math.PI * 2);
  } else {
    d.m.lookAt(_v1.copy(point).add(normal));
    d.m.rotateZ(Math.random() * Math.PI * 2);
  }
  d.m.scale.setScalar(prof.scale[0] + Math.random() * (prof.scale[1] - prof.scale[0]));
  d.m.material.opacity = 0.95;
  d.bornAt = now;
  d.m.visible = true;
}
function updateDecals(now) {
  for (const d of decals) {
    if (!d.m.visible) continue;
    const age = now - d.bornAt;
    if (age > DECAL_LIFE_MS + 2000) { d.m.visible = false; continue; }
    if (age > DECAL_LIFE_MS) d.m.material.opacity = 0.95 * (1 - (age - DECAL_LIFE_MS) / 2000);
  }
}

// --- layer 8: one call answers a world hit in its own material ---
// Decal (per-kind art) + chip burst (fast, small, gravity-pulled;
// additive sparks on metal) + dust burst (the soft billow, skipped
// on metal — struck steel doesn't puff) + the quiet impact sound,
// distance-faded. Metal at a grazing angle also ricochets: the
// reflected round streaks off on a pooled tracer with a zip.
const _ricoDir = new THREE.Vector3(), _ricoTo = new THREE.Vector3();
function spawnImpactFX(point, normal, kind, rayDir, now, dist) {
  const prof = IMPACT_FX[kind] || IMPACT_FX.stone;
  spawnHole(point, normal, now, kind);
  const c = prof.chip;
  spawnBurst(point, normal, c[0], c[1], c[2], c[3], c[4], kind === 'metal');
  if (prof.dust) { const du = prof.dust; spawnBurst(point, normal, du[0], du[1], du[2], du[3], du[4]); }
  if (kind === 'metal' && rayDir) {
    const d = rayDir.dot(normal);
    if (d > -RICOCHET_MAX_DOT && d < 0) {   // grazing (and actually inbound): the round skips off
      _ricoDir.copy(rayDir).addScaledVector(normal, -2 * d).normalize();
      _ricoTo.copy(point).addScaledVector(_ricoDir, RICOCHET_LEN);
      spawnTracer(point, _ricoTo);
      AudioSys.ricochet();
    }
  }
  const vol = IMPACT_SND_VOL * Math.max(0, 1 - (dist || 0) / IMPACT_SND_RANGE);
  if (vol > 0.01) AudioSys.impact(kind, vol);
}

/* ============================== soldiers ============================ */
// THE BOX BOTS ARE GONE. Enemies are now animated Mixamo soldiers:
// a skinned character (FBX, WITH skin) cloned per bot, driven by an
// AnimationMixer fed with clips from separate no-skin FBX files. All
// Mixamo characters share the same "mixamorig:" bone names, so any
// clip retargets onto any character with zero setup.
//
// Bodies and clips both come in multiples: every troop character
// that loads becomes a template (each bot randomly wears one), and
// every clip variant that loads joins its role's pool (each bot
// picks its own clip per role, re-rolling its idle after a fight).
//
// Files are discovered by TRYING candidate filenames in
// assets/packs/mixamo/ and logging every result — open the console
// after a playtest and the [soldiers] lines say exactly what loaded
// and which file filled which animation role.
//
// Fail-soft law: if no character file loads, NO enemies spawn (the
// boxes do not come back) and the console says so in plain words.
const MIXAMO_DIR = 'assets/packs/mixamo/';
const SOLDIER_SCALE = 0.01;        // Mixamo FBX units are centimetres
const SOLDIER_FACE_OFFSET = 0;     // if soldiers ever walk backwards, set Math.PI
const BOT_HP = 100;                // normal trooper health
const MASKED_HP = 150;             // black-masked / gas-mask variant health (per-template, see TROOP_HP below)
const ELITE_HP = 250;              // Vanguard: 2.5x
// Per-template HP by source file: the darker gas-mask skin is the
// tougher variant. MAPPING NOTE: soldier-b.fbx carries the 150 —
// flagged for Shravan to confirm/correct against what he sees.
const TROOP_HP = { 'soldier-b.fbx': MASKED_HP };
const BOT_MAG = 10;                // shots per bot before it must reload
const BOT_RELOAD_S = 1.8;
const BOT_SHOT_DAMAGE = 6;         // per bullet that connects with the player (tuned down Nov 22: bots melted the player)
const BOT_RESPAWN_MS = 3000;       // the old bots' respawn delay

/* --- Survival pass (Nov 22): regen / attack tokens / accuracy ramp /
   dispersed staggered spawns / damage falloff --- */
const REGEN_DELAY_S = 4.5;       // seconds without taking damage before regen starts
const REGEN_RATE = 22;           // HP per second while regenerating
const LOW_HP = 35;               // below this: pulsing red edge vignette
const ATTACK_TOKENS = 3;         // max bots allowed in FIRE state at once — the big survivability lever
const ACC_RAMP_S = 1.2;          // seconds of engagement for a bot's accuracy to ramp in
const ACC_RAMP_FLOOR = 0.25;     // hit chance starts at this fraction of normal on acquisition
const ACC_LOSE_S = 2.0;          // ramp resets after this long disengaged
const DMG_FALLOFF_START = 25;    // m: bot damage is full inside this range
const DMG_FALLOFF_END = 45;      // m: bot damage bottoms out at this range
const DMG_FALLOFF_MIN = 0.45;    // fraction of BOT_SHOT_DAMAGE at max range
const DMG_DIR_MS = 600;          // directional damage arc fade time
/* --- Playtest-fix pass (Nov 22): bot line-of-sight + shields ---
   LOS: a bot's shot can only damage the player if a segment from
   its muzzle to the player's torso OR head clears every collider's
   3D AABB (cover actually blocks bullets now). Blocked shots draw
   their tracer into the blocking cover and consume nothing; after
   LOS_BLOCKED_MAX consecutive blocked checks a bot drops back to
   strafe and repositions. Shields: a separate pool that absorbs
   damage BEFORE health, refilled only by floor pads (no regen). */
const LOS_BLOCKED_MAX = 4;       // blocked fire-checks before a bot repositions
const SHIELD_MAX = 100;          // shield pool cap
const SHIELD_PER_PICKUP = 25;    // shield granted per pad
const SHIELD_PAD_RESPAWN_S = 20; // seconds before a used pad comes back
// CRATE_HP is declared with the top constants (the map build reads it at init).
const SPAWN_WAVE_SIZE = 2;       // bots activated per wave at round start
const SPAWN_WAVE_GAP_MS = 1500;  // between activation waves
// Dispersed spawn points (ground floor): lanes, corners, map edges —
// never two active bots from the same point back-to-back (placeBot
// remembers the last point used). Points are validated against the
// collider list + player distance before use, with the old random
// scatter as fallback.
let SPAWN_POINTS = [
  [-22, -22], [17, -24], [-24, 4], [24, 6],
  [-6, -25], [12, -12], [-16, 20], [14, 24],
];
if (MAPS.training) MAPS.training.spawnPoints = SPAWN_POINTS;
let lastSpawnPoint = -1;
let nextWaveAt = 0;              // spawn director clock (round start waves)

/* --- Layer 5 (Dec 1): AI believability — cover, suppression, roles,
   pacing. Behaviour only: damage, HP, regen and the token cap are
   the locked survival-pass numbers and are NOT touched here. --- */
const COVER_OFF = 0.55;          // m: stand-off from a cover face
const COVER_TORSO_Y = 1.05;      // bot chest height cover must hide
const COVER_SEEK_RANGE = 16;     // m: farthest a bot will run for cover
const COVER_ARRIVE = 0.5;        // m: close enough counts as in cover
const COVER_TRAVEL_MAX_S = 4.5;  // give up reaching cover after this
const COVER_MAX_BOTS = 3;        // concurrent cover-users (fight never empties)
const COVER_MAX_CYCLES = 4;      // hide/peek cycles before moving on
const COVER_CD_MS = 7000;        // cooldown before a bot seeks cover again
const PEEK_STEPS = [0.8, 1.3, 1.8, 2.3]; // m: peek step sizes tried along the wall, smallest first
const PEEK_MAX_S = 2.4;          // longest a bot stands exposed waiting to fire
const SUPPRESS_NEAR = 1.9;       // m: a shot passing this close suppresses
const SUPPRESS_PER_SHOT = 0.34;  // suppression per near-miss shot
const SUPPRESS_HIT_ADD = 0.22;   // suppression from actually being hit
const SUPPRESS_COVER_AT = 0.65;  // level that sends a bot to cover
const SUPPRESS_RAMP_CAP = 0.45;  // accuracy-ramp cap at full suppression
const SUPPRESS_DECAY = 0.22;     // suppression shed per second
const MORALE_RADIUS = 9;         // m: witnesses react to a nearby death
const MORALE_SUPPRESS = 0.5;     // witness suppression spike
const ADV_WEAVE = 0.38;          // advance lateral weave (0 = straight charge)
const ADV_WEAVE_FREQ = 1.6;      // weave cycles per second-ish (phase rate)
const FLANK_ARC = 0.65;          // rad: flanker anchor swing around the player
const STRAFE_SPEED = 1.7;        // orbit speed (was hardcoded in strafe)
const RESPAWN_BATCH_MAX = 2;     // respawns released per pressure pulse
const RESPAWN_GAP_EARLY_MS = 3400; // pulse gap in the opening minute
const RESPAWN_GAP_LATE_MS = 1800;  // pulse gap as the round runs down
let respawnWaveAt = 0, respawnWaveUsed = 0;   // pressure-director state
// Pressure pulse gap from round progress: pulses tighten as the
// 5-minute round runs down, so late fights breathe harder than the
// opening without any single respawn feeling cheap.
function respawnGapMs() {
  const prog = Math.max(0, Math.min(1, 1 - timeLeft / ROUND_SECONDS));
  return RESPAWN_GAP_EARLY_MS + (RESPAWN_GAP_LATE_MS - RESPAWN_GAP_EARLY_MS) * prog;
}

// Troop bodies: EVERY candidate that loads becomes a template, and
// each spawned bot randomly wears one — two skins in the folder =
// two looks in the squad. (Names are deduped case-insensitively:
// on a case-insensitive disk 'Swat.fbx' and 'swat.fbx' are one file.)
const TROOP_CANDIDATES = ['soldier-a.fbx', 'soldier-b.fbx', 'Swat.fbx', 'SWAT.fbx', 'swat.fbx'];
// Elite body: first file that loads wins, as before.
const ELITE_CANDIDATES = ['Vanguard.fbx', 'vanguard.fbx', 'Vanguard By T. Choonyung.fbx', 'Vanguard by T. Choonyung.fbx'];
// Every file that loads joins the role's pool (no first-match any
// more). Candidates = the role's main name + its spelling variants,
// because extra downloads land as "Rifle Idle (1).fbx" /
// "Rifle Idle 2.fbx", then the role's other base names. Missing
// roles degrade: strafe -> walk, reload -> idle, hit -> no flinch,
// fire -> idle.
function animCandidates(main, others) {
  const stem = main.replace(/\.fbx$/i, '');
  return [main, `${stem} (1).fbx`, `${stem} (2).fbx`, `${stem} 2.fbx`, `${stem} 3.fbx`, ...others];
}
const ANIM_CANDIDATES = {
  idle:    animCandidates('Rifle Idle.fbx', ['Idle.fbx', 'Rifle Aiming Idle.fbx', 'idle.fbx', 'idle aiming.fbx', 'idle crouching.fbx', 'idle crouching aiming.fbx']),
  walk:    animCandidates('Rifle Walk.fbx', ['Walking.fbx', 'Walk.fbx', 'Rifle Walking.fbx', 'walk forward.fbx', 'walk backward.fbx', 'walk crouching forward.fbx']),
  run:     animCandidates('Rifle Run.fbx', ['Running.fbx', 'Run.fbx', 'Rifle Running.fbx', 'run forward.fbx', 'sprint forward.fbx', 'run backward.fbx']),
  fire:    animCandidates('Firing Rifle.fbx', ['Shoot Rifle.fbx', 'Rifle Firing.fbx', 'Shooting.fbx']),
  reload:  animCandidates('Reloading.fbx', ['Rifle Reload.fbx', 'Reload.fbx']),
  hit:     animCandidates('Reaction Hit.fbx', ['Hit Reaction.fbx', 'Hit.fbx']),
  death:   animCandidates('Dying.fbx', ['Death.fbx', 'Rifle Death.fbx', 'death from the front.fbx', 'death from the back.fbx', 'death from right.fbx', 'death from front headshot.fbx', 'death from back headshot.fbx', 'death crouching headshot front.fbx']),
  strafeL: animCandidates('Strafe Left.fbx', ['Rifle Strafe Left.fbx', 'Left Strafe.fbx', 'run left.fbx', 'walk left.fbx', 'sprint left.fbx']),
  strafeR: animCandidates('Strafe Right.fbx', ['Rifle Strafe Right.fbx', 'Right Strafe.fbx', 'run right.fbx', 'walk right.fbx', 'sprint right.fbx']),
  // --- directional roles (feel pass, Nov 22) ---
  // The Pro Rifle Pack's loose files are named by DIRECTION ("walk
  // forward left.fbx"), so each direction gets its own role and the
  // locomotion brain (updateLocomotion) picks the clip that matches
  // how the bot is actually moving. Plain single-file lists: these
  // names are exact, variant spellings would just spam the console.
  aimIdle: ['idle aiming.fbx'],
  walkF: ['walk forward.fbx'], walkB: ['walk backward.fbx'],
  walkL: ['walk left.fbx'], walkR: ['walk right.fbx'],
  walkFL: ['walk forward left.fbx'], walkFR: ['walk forward right.fbx'],
  walkBL: ['walk backward left.fbx'], walkBR: ['walk backward right.fbx'],
  runF: ['run forward.fbx'], runB: ['run backward.fbx'],
  runL: ['run left.fbx'], runR: ['run right.fbx'],
  runFL: ['run forward left.fbx'], runFR: ['run forward right.fbx'],
  runBL: ['run backward left.fbx'], runBR: ['run backward right.fbx'],
  sprintF: ['sprint forward.fbx'],
  crouchIdle: ['idle crouching.fbx'], crouchAim: ['idle crouching aiming.fbx'],
  crouchWalkF: ['walk crouching forward.fbx'], crouchWalkB: ['walk crouching backward.fbx'],
  crouchWalkL: ['walk crouching left.fbx'], crouchWalkR: ['walk crouching right.fbx'],
  crouchWalkFL: ['walk crouching forward left.fbx'], crouchWalkFR: ['walk crouching forward right.fbx'],
  crouchWalkBL: ['walk crouching backward left.fbx'], crouchWalkBR: ['walk crouching backward right.fbx'],
  turnL: ['turn 90 left.fbx'], turnR: ['turn 90 right.fbx'],
};
// Fallback CHAINS (resolveRole walks them): directional -> generic ->
// idle. null = "no fallback, skip the animation" (turns, hit flinch).
const ANIM_FALLBACK = {
  strafeL: 'walkL', strafeR: 'walkR',
  walkL: 'walk', walkR: 'walk', walkF: 'walk', walkB: 'walk',
  walkFL: 'walkF', walkFR: 'walkF', walkBL: 'walkB', walkBR: 'walkB',
  runF: 'run', runB: 'run', runL: 'strafeL', runR: 'strafeR',
  runFL: 'runF', runFR: 'runF', runBL: 'runB', runBR: 'runB',
  sprintF: 'runF',
  crouchWalkF: 'walkF', crouchWalkB: 'crouchWalkF', crouchWalkL: 'walkL', crouchWalkR: 'walkR',
  crouchWalkFL: 'crouchWalkF', crouchWalkFR: 'crouchWalkF', crouchWalkBL: 'crouchWalkB', crouchWalkBR: 'crouchWalkB',
  crouchIdle: 'idle', crouchAim: 'crouchIdle', aimIdle: 'fire',
  turnL: null, turnR: null,
  walk: 'idle', run: 'walk', reload: 'idle', fire: 'idle', hit: null,
};

// Animation PACKS: a Mixamo pack download (e.g. the Pro Rifle Pack)
// is ONE FBX holding ~49 clips in its animations array instead of one
// clip per file. Every clip inside gets classified by NAME into the
// same role pools the single-file loader fills — packs and loose
// files mix freely, and duplicate moves across sources are fine
// (variance is wanted; each bot picks its own clip from the pool).
const PACK_CANDIDATES = ['Pro Rifle Pack.fbx', 'Rifle Pack.fbx', 'Pro Rifle.fbx', 'Shooter Pack.fbx'];

// Keyword rules on the lowercased clip name, most specific first:
// death/hit/reload/fire/strafe/turn beat everything; then direction
// words (forward/backward/left/right, incl. diagonals) pick the
// directional role for the gait (sprint/run/walk), with crouch as a
// modifier family of its own. Jump clips are deliberately unused —
// bots never jump — and a name that matches nothing (or is empty /
// just 'mixamo.com') returns null: skipped, not guessed.
function classifyClip(rawName) {
  const name = (rawName || '').trim().toLowerCase();
  if (!name || name === 'mixamo.com') return null;
  const has = (...words) => words.some(w => name.includes(w));
  if (has('dying', 'death', 'die')) return 'death';
  if (has('hit')) return 'hit';
  if (has('reload')) return 'reload';
  if (has('firing', 'shoot', 'fire')) return 'fire';
  if (name.includes('strafe')) {
    if (name.includes('left')) return 'strafeL';
    if (name.includes('right')) return 'strafeR';
  }
  if (name.includes('turn')) {
    if (name.includes('left')) return 'turnL';
    if (name.includes('right')) return 'turnR';
    return null;
  }
  if (name.includes('jump')) return null;   // deliberately unused
  // 8-way direction suffix from the pack's naming ("run forward left")
  const dir = (name.includes('forward') ? 'F' : name.includes('backward') ? 'B' : '')
            + (name.includes('left') ? 'L' : name.includes('right') ? 'R' : '');
  if (name.includes('crouch')) {
    if (name.includes('walk')) return 'crouchWalk' + (dir || 'F');
    if (name.includes('aim')) return 'crouchAim';
    return 'crouchIdle';
  }
  if (name.includes('sprint')) return dir === 'F' ? 'sprintF' : 'run' + (dir || 'F');
  if (name.includes('run')) return dir ? 'run' + dir : 'run';
  if (name.includes('walk')) return dir ? 'walk' + dir : 'walk';
  if (has('idle', 'aim')) return 'idle';
  return null;
}

const bots = [];
const BOT_NAMES = ['VIPER', 'GHOST', 'HAVOC', 'REAPER', 'JACKAL', 'ORION'];
const soldierPools = {};       // role -> [AnimationClip] (shared pools; each bot picks its own)
const soldierTemplates = { troops: [], vanguard: null };   // troop skins + optional elite body

// The player-damage path (new: v1 bots never shot back). Bot bullets
// land here: hp down, health bar shrinks, screen flashes, 0 = down.
// Survival pass: also stamps the regen clock, eases the damage flash
// (CSS transition does the decay) and aims the directional damage
// arc at the shooter.
let dmgDirRot = 0, dmgDirT0 = -1e9;   // directional damage indicator state
function updateShieldHUD() {
  const wrap = el('shield-wrap'), bar = el('shield-bar');
  if (!wrap || !bar) return;
  wrap.style.display = player.shield > 0 ? 'block' : 'none';
  bar.style.width = (player.shield / SHIELD_MAX * 100) + '%';
}
function damagePlayer(dmg, srcBot, now) {
  if (!running || player.hp <= 0) return;
  dmgShake = Math.min(SHAKE_MAX, dmgShake + dmg * SHAKE_PER_DMG);   // camera shake (realism pass 2)
  // SHIELD FIRST: the shield pool absorbs 100% of a hit until it's
  // gone; only the overflow touches health. Shield hits still count
  // as "under fire" (flash + directional arc below), but they do NOT
  // reset the health-regen clock — only health damage does.
  let healthDmg = dmg;
  if (player.shield > 0) {
    const absorbed = Math.min(player.shield, dmg);
    player.shield -= absorbed;
    healthDmg = dmg - absorbed;
    updateShieldHUD();
  }
  if (healthDmg > 0) {
    player.hp = Math.max(0, player.hp - healthDmg);
    player.lastDamageAt = now || 0;
    const bar = el('health-bar');
    if (bar) bar.style.width = player.hp + '%';
  }
  const flash = el('damage-flash');
  if (flash) {
    flash.style.opacity = 0.85;
    clearTimeout(flash._t);
    flash._t = setTimeout(() => { flash.style.opacity = 0; }, 60);
  }
  if (srcBot) {
    // Bearing of the shooter relative to the camera's facing:
    // 0 = dead ahead, + = to the right (CSS rotate is clockwise).
    const dx = srcBot.group.position.x - player.pos.x;
    const dz = srcBot.group.position.z - player.pos.z;
    const fx = -Math.sin(player.yaw), fz = -Math.cos(player.yaw);
    const rx = Math.cos(player.yaw), rz = -Math.sin(player.yaw);
    dmgDirRot = Math.atan2(dx * rx + dz * rz, dx * fx + dz * fz);
    dmgDirT0 = now || 0;
  }
  if (player.hp <= 0) {
    killFeed('☠ You went down');
    endGame('death');
  }
}

async function tryLoadFBX(file) {
  try {
    const obj = await new FBXLoader().loadAsync(MIXAMO_DIR + file);
    console.log(`[soldiers] loaded ${file}`);
    return obj;
  } catch (e) {
    console.log(`[soldiers] missing ${file}`);
    return null;
  }
}

const loadedAnimFiles = {};    // role -> [filenames that actually loaded]

// Ingest every pack file that loads: walk its WHOLE animations
// array (not just [0]) and push each clip into its classified role
// pool. Pack clips ride the standard Mixamo skeleton, so they
// retarget onto the troop bodies exactly like the loose files.
async function loadAnimationPacks() {
  for (const f of PACK_CANDIDATES) {
    const obj = await tryLoadFBX(f);
    if (!obj || !obj.animations || !obj.animations.length) continue;
    const counts = {};
    let unclassified = 0;
    for (const clip of obj.animations) {
      const role = classifyClip(clip.name);
      if (!role) { unclassified++; continue; }
      (soldierPools[role] = soldierPools[role] || []).push(clip);
      counts[role] = (counts[role] || 0) + 1;
    }
    console.log(`[soldiers] pack ${f}: ${obj.animations.length} clips -> ` +
      `${JSON.stringify(counts)}, ${unclassified} unclassified`);
  }
}

// The two Mixamo character files are 115-142 MB, mostly 4K embedded
// textures. Capping maps at 1024px keeps the look at gameplay distance
// and takes a big bite out of load hitches and GPU memory.
function downscaleBigTextures(root) {
  root.traverse(o => {
    if (!o.isMesh) return;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    for (const m of mats) {
      const img = m && m.map && m.map.image;
      if (!img || !img.width || (img.width <= 1024 && img.height <= 1024)) continue;
      const s = 1024 / Math.max(img.width, img.height);
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(img.width * s));
      c.height = Math.max(1, Math.round(img.height * s));
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      m.map.image = c;
      m.map.needsUpdate = true;
    }
  });
}

async function loadSoldierAssets() {
  // Animation clips first (cheap, and the pool log reads better).
  // Every candidate that loads joins the role's pool; each file is
  // tried once even if two spellings name the same file on disk.
  for (const [role, files] of Object.entries(ANIM_CANDIDATES)) {
    const pool = [], filesLoaded = [], tried = new Set();
    for (const f of files) {
      const key = f.toLowerCase();
      if (tried.has(key)) continue;
      tried.add(key);
      const obj = await tryLoadFBX(f);
      if (obj && obj.animations && obj.animations.length) {
        // Stamp the clip with its source filename: a loose file's
        // internal clip name is usually just 'mixamo.com', but the
        // FILENAME says what the move is ('death from the back.fbx')
        // — layer 3's death picker reads this.
        obj.animations[0].userData.srcName = f;
        pool.push(obj.animations[0]);
        filesLoaded.push(f);
      }
    }
    if (pool.length) {
      soldierPools[role] = pool;
      loadedAnimFiles[role] = filesLoaded;
    }
  }
  // Packs join the same pools before the totals are printed, so the
  // '[soldiers] clip pools' line below counts pack clips too.
  await loadAnimationPacks();
  // Neutralize root motion in every pooled clip: Mixamo clips carry
  // their forward travel in the hips POSITION track, but our state
  // machine moves the body itself — with both, a soldier runs forward
  // on the clip, then snaps back when the clip loops (rubber-band
  // running, playtest Nov 22). The track is NOT deleted: its X/Z are
  // frozen at the first keyframe (travel dies) but Y is preserved as
  // authored — crouch clips carry their lowered hip height in that Y,
  // and deleting the whole track left crouched soldiers floating at
  // standing height (playtest Nov 22, second round). Hips ROTATION
  // and every non-hips track stay untouched.
  let strippedTracks = 0;
  for (const pool of Object.values(soldierPools)) {
    for (const clip of pool) {
      for (const track of clip.tracks) {
        const n = track.name.toLowerCase();
        if (!n.includes('hips') || !n.endsWith('.position')) continue;
        const v = track.values;              // stride 3: x, y, z per key
        const x0 = v[0], z0 = v[2];
        for (let i = 0; i < v.length; i += 3) { v[i] = x0; v[i + 2] = z0; }
        strippedTracks++;
      }
    }
  }
  console.log(`[soldiers] root motion neutralized (${strippedTracks} hips tracks: X/Z frozen, Y kept)`);
  const poolCounts = {};
  for (const role of Object.keys(ANIM_CANDIDATES)) {
    poolCounts[role] = soldierPools[role] ? soldierPools[role].length : 0;
  }
  console.log('[soldiers] clip pools:', JSON.stringify(poolCounts));
  console.log('[soldiers] clip files:', JSON.stringify(loadedAnimFiles));

  // Troop bodies: EVERY candidate that loads becomes a template.
  const triedChars = new Set();
  for (const f of TROOP_CANDIDATES) {
    const key = f.toLowerCase();
    if (triedChars.has(key)) continue;
    triedChars.add(key);
    const obj = await tryLoadFBX(f);
    if (obj) {
      downscaleBigTextures(obj);
      obj.scale.setScalar(SOLDIER_SCALE);
      const h = new THREE.Box3().setFromObject(obj).max.y;
      const tplHp = TROOP_HP[f.toLowerCase()] || BOT_HP;
      soldierTemplates.troops.push({ root: obj, height: h || 1.8, hp: tplHp });
      console.log(`[soldiers] troop template from ${f}, height ${h.toFixed(2)}m, hp ${tplHp}`);
    }
  }
  // Elite body: first file that loads wins, as before.
  for (const f of ELITE_CANDIDATES) {
    const obj = await tryLoadFBX(f);
    if (obj) {
      obj.scale.setScalar(SOLDIER_SCALE);
      const h = new THREE.Box3().setFromObject(obj).max.y;
      soldierTemplates.vanguard = { root: obj, height: h || 1.8 };
      console.log(`[soldiers] character 'vanguard' from ${f}, height ${h.toFixed(2)}m`);
      break;
    }
  }
  if (!soldierTemplates.troops.length) {
    console.error('[soldiers] no character file found — no enemies will spawn. ' +
      `Put a Mixamo character FBX (With Skin) in ${MIXAMO_DIR} (tried: ${TROOP_CANDIDATES.join(', ')}).`);
    return;
  }
  for (let i = 0; i < BOT_COUNT; i++) makeSoldier(i);
  console.log(`[soldiers] spawned ${bots.length} soldiers` +
    ` across ${soldierTemplates.troops.length} troop skin(s)` +
    (soldierTemplates.vanguard ? ' (Vanguard elites in the mix)' : ''));
}

// Resolve a requested role through the fallback chain (directional
// -> generic -> idle) until a role this bot actually has an action
// for. Returns null when nothing in the chain exists.
function resolveRole(bot, role) {
  let r = role, guard = 0;
  while (r && !bot.actions[r] && guard++ < 8) r = ANIM_FALLBACK[r];
  return r && bot.actions[r] ? r : null;
}

function playRole(bot, role, fade = 0.15) {
  const r = resolveRole(bot, role);
  if (!r) return;
  // One-shots (hit, death, turns) may re-trigger on the same role.
  if (bot.currentRole === r && r !== 'hit' && r !== 'death' && r !== 'turnL' && r !== 'turnR') return;
  const next = bot.actions[r];
  const prev = bot.currentRole ? bot.actions[bot.currentRole] : null;
  next.reset().setEffectiveWeight(1).fadeIn(fade).play();
  if (prev && prev !== next) prev.fadeOut(fade);
  bot.currentRole = r;
}

// Re-pick a bot's clip for a role from that role's pool. Called for
// 'idle' when a bot comes back from firing or reloading, so a squad
// that spawned moving in sync drifts out of sync over a fight.
function rerollClip(bot, role) {
  const pool = soldierPools[role];
  if (!pool || pool.length < 2) return;
  const clip = pool[Math.floor(Math.random() * pool.length)];
  const old = bot.actions[role];
  if (old && old.getClip() === clip) return;   // rolled the same clip: nothing to do
  const a = bot.mixer.clipAction(clip);
  if (role === 'death' || role === 'hit' || role === 'turnL' || role === 'turnR') {
    a.setLoop(THREE.LoopOnce);
    a.clampWhenFinished = role === 'death';
  }
  if (bot.currentRole === role && old) {
    // This role is on screen right now: crossfade to the new pick.
    a.reset().setEffectiveWeight(1).fadeIn(0.15).play();
    old.fadeOut(0.15);
  }
  bot.actions[role] = a;
}

// Which death a pooled clip depicts, from its source name (loose
// files are stamped with their filename at load; pack clips carry
// real names). Headshot beats direction; unmarked clips are 'any'.
function deathKindFor(clip) {
  const n = (((clip.userData && clip.userData.srcName) || clip.name || '') + '').toLowerCase();
  if (n.includes('headshot')) return 'head';
  if (n.includes('back')) return 'back';
  if (n.includes('front') || n.includes('right') || n.includes('left')) return 'front';
  return 'any';
}

// Layer 3: die LIKE the kill happened. Headshot kills take a
// headshot fall when one is pooled; a bullet landing in the back
// (travelling the way the bot faces) takes a back fall; otherwise a
// frontal/generic fall. Falls back through the kinds, then to the
// bot's standing 'death' action, so a thin pool can never strand a
// corpse on its feet.
const _deathPt = new THREE.Vector3(), _deathUp = new THREE.Vector3(0, 1, 0);
function playDeath(bot, headshot, dirX, dirZ) {
  bot.deathPlayed = true;
  bot.deathSinkAt = DEATH_SINK_T * 1000 + (Math.random() - 0.5) * 2 * DEATH_SINK_VAR * 1000;
  bot.deathDustDone = false;
  const kinds = bot.deathActs || { head: [], back: [], front: [], any: [] };
  let list = null;
  if (headshot && kinds.head.length) list = kinds.head;
  if (!list && (dirX || dirZ)) {
    const ry = bot.group.rotation.y - SOLDIER_FACE_OFFSET;
    const dot = dirX * Math.sin(ry) + dirZ * Math.cos(ry);   // bullet direction vs bot facing
    if (dot > 0.35 && kinds.back.length) list = kinds.back;
    else if (dot < -0.35 && kinds.front.length) list = kinds.front;
  }
  if (!list) list = kinds.front.length ? kinds.front
    : kinds.any.length ? kinds.any
    : kinds.back.length ? kinds.back : kinds.head;
  const act = list && list.length ? list[Math.floor(Math.random() * list.length)] : bot.actions.death;
  if (!act) return;
  const prev = bot.currentRole ? bot.actions[bot.currentRole] : null;
  act.reset().setEffectiveWeight(1).fadeIn(0.05).play();
  if (prev && prev !== act) prev.fadeOut(0.05);
  bot.actions.death = act;
  bot.currentRole = 'death';
}

/* ---- Layer 7 field gear: shared geometries, per-bot materials
   (they join bot.mats, so hit-flash and the death sink treat them
   as part of the soldier). Sized in Mixamo centimetres — the rig
   inside the SOLDIER_SCALE clone lives in cm bone-local space. ---- */
const GEAR_PACK_GEO = new THREE.BoxGeometry(34, 42, 17);
const GEAR_POUCH_GEO = new THREE.BoxGeometry(15, 19, 9);
const GEAR_HELMET_GEO = new THREE.SphereGeometry(12.5, 14, 10);
GEAR_HELMET_GEO.scale(1, 0.82, 1.06);   // dome, slightly long front-to-back

function makeSoldier(i) {
  const elite = !!soldierTemplates.vanguard && (i + 1) % 4 === 0;   // ~1 in 4
  const tpl = elite ? soldierTemplates.vanguard
    : soldierTemplates.troops[Math.floor(Math.random() * soldierTemplates.troops.length)];
  const model = SkeletonUtils.clone(tpl.root);
  // Layer 7: no two soldiers share a body — height/build jitter
  // (elites trend tall and broad). bot.height scales with hVar so
  // the headshot line tracks the visible head.
  const hVar = elite ? 1.005 + Math.random() * 0.03 : 1 + (Math.random() * 2 - 1) * BOT_H_VAR;
  const bVar = elite ? 1.01 + Math.random() * 0.03 : 1 + (Math.random() * 2 - 1) * BOT_B_VAR;
  model.scale.set(SOLDIER_SCALE * bVar, SOLDIER_SCALE * hVar, SOLDIER_SCALE * bVar);

  const g = new THREE.Group();
  g.add(model);
  scene.add(g);

  const bot = {
    group: g, model,
    name: elite ? 'VANGUARD' : BOT_NAMES[i % BOT_NAMES.length],
    elite, height: tpl.height,
    maxHp: elite ? ELITE_HP : (tpl.hp || BOT_HP),
    scoreValue: elite ? 150 : 100,       // normal bots: 100, +50 headshot (as before)
    hp: 100, alive: true, respawnAt: 0, deathStart: 0, flashUntil: 0,
    target: null, speed: 3.1 + Math.random() * 0.7,
    strafePhase: Math.random() * Math.PI * 2,
    state: 'advance', stateT: 0, fireTimer: 1 + Math.random(),
    burstLeft: 0, burstT: 0, shotsInMag: BOT_MAG,
    strafeDir: Math.random() < 0.5 ? -1 : 1,
    range: 10 + Math.random() * 6,       // each bot picks its own combat range
    // Layer 5: squad role + cover/suppression state. Roles are fixed
    // for the bot's life: rushers close, flankers swing wide to a
    // side anchor (crossfire instead of a conga line), holders stop
    // long and live in cover.
    role: Math.random() < 0.4 ? 'rush' : (Math.random() < 0.58 ? 'flank' : 'hold'),
    flankSide: Math.random() < 0.5 ? -1 : 1,
    flankPt: null, flankT: 0,
    suppression: 0,
    coverPt: null, peekPt: null, coverPhase: 'hide', coverCheckT: 0,
    coverCycles: 0, returnToCover: false, reloadToCover: false, coverCdUntil: 0,
    hitUntil: 0, deathPlayed: false, droppedGun: null,   // layer 16: this corpse's dropped-rifle pool slot
    ramp: 0, loseT: 0,                   // accuracy ramp (survival pass): 0 = just acquired you
    active: false,                       // dormant until the spawn director activates it
    // Feel-pass locomotion state: ~1 in 3 bots fights from a crouch
    // at range; moveVX/Z are refilled by moveBot() every frame;
    // facing is targeted (faceYawTarget) and rotated toward, with
    // turn-in-place clips for big slow turns.
    crouchProfile: Math.random() < 0.35,
    moveVX: 0, moveVZ: 0,
    stepAcc: 0,   // metres travelled toward the next audible step (see BOT_STEP_*)
    faceYawTarget: 0, turnAnimUntil: 0, turnCdUntil: 0, turnRate: 0,
    mixer: null, actions: {}, currentRole: null,
    mats: [], parts: [],
  };
  bot.hp = bot.maxHp;
  bot.height = tpl.height * hVar;   // layer 7: headshot line tracks the scaled body
  if (bot.role === 'hold') bot.range += 5;   // layer 5: holders fight from farther out

  // Per-bot material clones: hit-flash and death-fade must not bleed
  // across soldiers. Skinned meshes also get frustumCulled off (their
  // bind-pose bounds would make them vanish at screen edges).
  // Layer 7: each soldier's kit gets its own dye wash (multiplied
  // over texture and flat colour alike; the hit flash lives on
  // emissive, so the tint never fights it).
  const tintCol = new THREE.Color(elite ? BOT_ELITE_TINT : BOT_TINTS[Math.floor(Math.random() * BOT_TINTS.length)]);
  const seen = new Set();
  model.traverse(o => {
    if (!o.isMesh) return;
    o.castShadow = true;
    o.frustumCulled = false;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    const cloned = mats.map(m => {
      if (!m) return m;
      // Mixamo nonPBR FBX materials carry a black diffuse that multiplies
      // their own texture to pure black (soldiers rendered as silhouettes,
      // playtest Nov 22). Rebuild as MeshStandardMaterial: keep the map,
      // reset color to white when a map exists; if there is no map and the
      // color is near-black, fall back to a dark olive uniform color.
      const baseHex = m.color ? m.color.getHex() : 0;
      const c = new THREE.MeshStandardMaterial({
        map: m.map || null,
        color: m.map ? 0xffffff : (baseHex > 0x111111 ? baseHex : 0x4a4f45),
        roughness: 0.85,
        metalness: 0.0,
      });
      c.transparent = true;
      c.side = THREE.DoubleSide;         // raycast must connect from any angle
      c.userData.baseEmissive = 0x000000;
      c.color.multiply(tintCol);         // layer 7: this soldier's uniform dye
      if (!seen.has(c)) { seen.add(c); bot.mats.push(c); }
      return c;
    });
    o.material = Array.isArray(o.material) ? cloned : cloned[0];
    o.userData.bot = bot;
    bot.parts.push(o);
    shootables.push(o);
  });

  // Layer 7: field gear — a random draw per soldier, elites always
  // kitted. Bone-local offsets are centimetres; a rig missing a bone
  // simply skips that piece (fail-soft). Gear joins bot.mats +
  // bot.parts + shootables, so it flashes, fades and takes hits
  // exactly like the body it rides on.
  {
    const findBone = (re) => { let f = null; model.traverse(o => { if (!f && o.isBone && re.test(o.name)) f = o; }); return f; };
    const gearTones = [0x55583e, 0x6b6242, 0x3f4245];
    const gMat = new THREE.MeshStandardMaterial({ color: gearTones[Math.floor(Math.random() * gearTones.length)], roughness: 0.95, transparent: true });
    const gMat2 = new THREE.MeshStandardMaterial({ color: 0x2e2c28, roughness: 0.9, transparent: true });
    gMat.userData.baseEmissive = 0x000000; gMat2.userData.baseEmissive = 0x000000;
    bot.mats.push(gMat, gMat2);
    const kit = (bone, geo, mat, x, y, z) => {
      if (!bone) return;
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      m.castShadow = true;
      m.userData.bot = bot;
      bone.add(m);
      bot.parts.push(m);
      shootables.push(m);
    };
    const spine = findBone(/spine|chest/i);
    const head = findBone(/head/i);
    const hips = findBone(/hips|pelvis/i);
    if (elite || Math.random() < 0.5) kit(spine, GEAR_PACK_GEO, gMat, 0, 6, -15);   // pack (a chest-rig read if the rig faces the other way — kit either way)
    if (elite || Math.random() < 0.45) kit(head, GEAR_HELMET_GEO, gMat2, 0, 7, 0);  // helmet dome
    if (Math.random() < 0.5) kit(hips, GEAR_POUCH_GEO, gMat, 14, -3, 3);            // hip pouch
  }

  bot.mixer = new THREE.AnimationMixer(model);
  // Per-bot variance: this soldier picks its OWN clip from each
  // role's pool, so no two troops move exactly alike.
  for (const [role, pool] of Object.entries(soldierPools)) {
    const clip = pool[Math.floor(Math.random() * pool.length)];
    const a = bot.mixer.clipAction(clip);
    if (role === 'death' || role === 'hit' || role === 'turnL' || role === 'turnR') {
      a.setLoop(THREE.LoopOnce);
      a.clampWhenFinished = role === 'death';
    }
    bot.actions[role] = a;
  }
  // Layer 3: this bot's death clips, classified by kill geometry —
  // playDeath() picks from these so the fall matches the shot.
  // (clipAction() returns the same action instance per clip, so the
  // spawn-picked 'death' action simply appears in its kind list too.)
  bot.deathActs = { head: [], back: [], front: [], any: [] };
  for (const clip of soldierPools.death || []) {
    const a = bot.mixer.clipAction(clip);
    a.setLoop(THREE.LoopOnce);
    a.clampWhenFinished = true;
    bot.deathActs[deathKindFor(clip)].push(a);
  }

  placeBot(bot);
  playRole(bot, 'idle', 0);
  // Bots enter through the spawn director in staggered waves —
  // created dormant and invisible so the whole count never pops in
  // at once (and a late-loading soldier joins the next wave).
  bot.active = false;
  g.visible = false;
  bots.push(bot);
  return bot;
}

function placeBot(bot) {
  // Spawn away from the player so you don't get insta-camped — and
  // never inside a structure (Training Map v1 has a lot more of them).
  const insideSolid = (x, z) => colliders.some(c =>
    x > c.minX - 0.6 && x < c.maxX + 0.6 && z > c.minZ - 0.6 && z < c.maxZ + 0.6);
  // Survival pass: prefer the dispersed SPAWN_POINTS (shuffled, never
  // the point the previous spawn used, ≥12 m from the player) so bots
  // arrive spread across lanes and corners instead of clustered.
  const order = SPAWN_POINTS.map((_, i) => i).sort(() => Math.random() - 0.5);
  for (const i of order) {
    if (i === lastSpawnPoint) continue;
    const [sx, sz] = SPAWN_POINTS[i];
    if (Math.hypot(sx - player.pos.x, sz - player.pos.z) < 12 || insideSolid(sx, sz)) continue;
    lastSpawnPoint = i;
    bot.group.position.set(sx, 0, sz);
    bot.target = null;
    return;
  }
  // Fallback: the old random scatter.
  let x, z, tries = 0;
  do {
    x = (Math.random() - 0.5) * (ARENA - 10);
    z = (Math.random() - 0.5) * (ARENA - 10);
    tries++;
  } while (tries < 30 && (Math.hypot(x - player.pos.x, z - player.pos.z) < 12 || insideSolid(x, z)));
  bot.group.position.set(x, 0, z);
  bot.target = null;
}

function resetBot(bot) {
  bot.alive = true; bot.hp = bot.maxHp; bot.deathStart = 0; bot.flashUntil = 0;
  bot.state = 'advance'; bot.stateT = 0; bot.hitUntil = 0; bot.deathPlayed = false;
  bot.shotsInMag = BOT_MAG; bot.burstLeft = 0; bot.blockedChecks = 0;
  bot.stepAcc = 0;                     // footstep stride restarts on (re)spawn
  // Layer 5: every life starts unsuppressed and out of cover.
  bot.suppression = 0; bot.coverPt = null; bot.peekPt = null;
  bot.returnToCover = false; bot.reloadToCover = false;
  bot.coverCdUntil = 0; bot.coverCycles = 0; bot.flankPt = null; bot.flankT = 0;
  bot.active = true;                   // wave activation and respawn both land here
  bot.ramp = 0; bot.loseT = 0;         // accuracy ramp starts cold every (re)spawn
  bot.faceYawTarget = bot.group.rotation.y; bot.turnAnimUntil = 0;
  bot.group.visible = true;
  bot.group.position.y = 0;
  bot.group.rotation.x = 0;
  bot.group.rotation.z = 0;            // layer 3: lean fully reset
  bot.deathDustDone = false; bot.deathSinkAt = 0;
  if (bot.droppedGun) { releaseDroppedGun(bot.droppedGun); bot.droppedGun = null; }   // layer 16: the new life starts unarmed-corpse-free
  for (const m of bot.mats) {
    m.opacity = 1;
    if (m.emissive) m.emissive.setHex(m.userData.baseEmissive || 0);
  }
  if (bot.mixer) {
    bot.mixer.stopAllAction();   // kill the death pose so it can't blend into the new life
    bot.currentRole = null;
    playRole(bot, 'idle', 0);
  }
  placeBot(bot);
}

// Facing is TARGETED, not snapped: faceDir() records where the bot
// wants to face and updateBot() rotates toward it at a finite rate —
// big slow turns get a proper turn-in-place clip instead of a snap.
function faceDir(bot, dx, dz) {
  bot.faceYawTarget = Math.atan2(dx, dz) + SOLDIER_FACE_OFFSET;
}
const wrapAngle = a => Math.atan2(Math.sin(a), Math.cos(a));

function moveBot(bot, dx, dz, speed, dt) {
  const p = bot.group.position;
  const len = Math.hypot(dx, dz);
  if (len < 0.001) return;
  const vx = (dx / len) * speed, vz = (dz / len) * speed;
  bot.moveVX = vx; bot.moveVZ = vz;   // updateLocomotion() reads these
  const resolved = resolveCollisions(p.x + vx * dt, p.z + vz * dt, 0.4);
  bot.stepAcc += Math.hypot(resolved.x - p.x, resolved.z - p.z);   // ACTUAL travel only (see BOT_STEP_*)
  p.x = resolved.x; p.z = resolved.z;
}

// --- line of sight (playtest-fix pass): cover blocks bot fire ---
// Segment vs a collider's 3D AABB (slab method; the box is
// [minX..maxX] × [base..top] × [minZ..maxZ], so deck slabs and
// parapets count at their real heights). Returns the entry t along
// the segment in [0,1], or Infinity when the segment misses.
function segAABB(x0, y0, z0, x1, y1, z1, c) {
  let tmin = 0, tmax = 1;
  const dx = x1 - x0, dy = y1 - y0, dz = z1 - z0;
  if (Math.abs(dx) < 1e-9) { if (x0 < c.minX || x0 > c.maxX) return Infinity; }
  else {
    let t1 = (c.minX - x0) / dx, t2 = (c.maxX - x0) / dx;
    if (t1 > t2) { const tt = t1; t1 = t2; t2 = tt; }
    tmin = Math.max(tmin, t1); tmax = Math.min(tmax, t2);
    if (tmin > tmax) return Infinity;
  }
  if (Math.abs(dy) < 1e-9) { if (y0 < c.base || y0 > c.top) return Infinity; }
  else {
    let t1 = (c.base - y0) / dy, t2 = (c.top - y0) / dy;
    if (t1 > t2) { const tt = t1; t1 = t2; t2 = tt; }
    tmin = Math.max(tmin, t1); tmax = Math.min(tmax, t2);
    if (tmin > tmax) return Infinity;
  }
  if (Math.abs(dz) < 1e-9) { if (z0 < c.minZ || z0 > c.maxZ) return Infinity; }
  else {
    let t1 = (c.minZ - z0) / dz, t2 = (c.maxZ - z0) / dz;
    if (t1 > t2) { const tt = t1; t1 = t2; t2 = tt; }
    tmin = Math.max(tmin, t1); tmax = Math.min(tmax, t2);
    if (tmin > tmax) return Infinity;
  }
  return tmin;
}
// Nearest blocking t of a segment against the whole collider list
// (Infinity = clear line of sight).
function segBlocked(x0, y0, z0, x1, y1, z1) {
  let best = Infinity;
  for (const c of colliders) {
    const t = segAABB(x0, y0, z0, x1, y1, z1, c);
    if (t < best) best = t;
  }
  return best;
}
// The two points a shooter must reach: head (the live camera height,
// so crouch/slide genuinely duck you behind low cover) and torso.
function playerBodyPoints() {
  const feetY = player.pos.y - EYE;
  const eyeDrop = Math.max(CROUCH_DROP * crouchBlend, (EYE - SLIDE_EYE) * slideBlend);
  const headY = player.pos.y - eyeDrop;
  return { headY, torsoY: feetY + (headY - feetY) * 0.62 };
}

/* --- Layer 5: cover + suppression helpers ---
   Cover is REAL geometry, not a flag: a spot counts only if the
   segment from the player's eye to a chest at that spot actually
   hits a collider (the same segBlocked the bullets use), and a
   one-step sideways peek from it must come out clear. Spots are
   found on demand — when a bot gets hurt, suppressed, or watches a
   squadmate die — never per frame. */
function pointInSolid(x, z, m = 0.45) {
  return colliders.some(c => x > c.minX - m && x < c.maxX + m && z > c.minZ - m && z < c.maxZ + m);
}
function findCoverSpot(bot) {
  const p = bot.group.position;
  const ex = player.pos.x, ey = player.pos.y, ez = player.pos.z;
  let best = null, bestScore = Infinity;
  for (const c of colliders) {
    // Faces as (axis along the wall, fixed plane just off it, outward
    // normal sign). Anchors: face middle, plus near each END of a
    // long face — real cover play happens at corners, where a step
    // sideways actually clears the wall.
    const faces = [
      { axis: 'x', fixed: c.minZ - COVER_OFF, ns: -1, lo: c.minX, hi: c.maxX, zFace: true },
      { axis: 'x', fixed: c.maxZ + COVER_OFF, ns: 1, lo: c.minX, hi: c.maxX, zFace: true },
      { axis: 'z', fixed: c.minX - COVER_OFF, ns: -1, lo: c.minZ, hi: c.maxZ, zFace: false },
      { axis: 'z', fixed: c.maxX + COVER_OFF, ns: 1, lo: c.minZ, hi: c.maxZ, zFace: false },
    ];
    for (const f of faces) {
      const len = f.hi - f.lo;
      const anchors = [(f.lo + f.hi) / 2];
      if (len > 2.4) anchors.push(f.lo + 0.75, f.hi - 0.75);
      for (const a of anchors) {
        const fx = f.zFace ? a : f.fixed, fz = f.zFace ? f.fixed : a;
        // The face must turn AWAY from the player — he stands on
        // the other side of the box, or the spot hides nothing.
        const toPx = f.zFace ? 0 : (ex - fx) * f.ns, toPz = f.zFace ? (ez - fz) * f.ns : 0;
        if (toPx + toPz > 0) continue;
        const dBot = Math.hypot(fx - p.x, fz - p.z);
        if (dBot > COVER_SEEK_RANGE || dBot < 0.8) continue;
        if (pointInSolid(fx, fz)) continue;
        // Chest hidden from the player's eye = real cover.
        if (segBlocked(ex, ey, ez, fx, COVER_TORSO_Y, fz) === Infinity) continue;
        // PEEK: step along the wall toward the nearest end (then the
        // far one), growing the step until the chest comes clear —
        // wide walls from far away need a longer lean than a crate.
        const nearDir = (a - f.lo) <= (f.hi - a) ? -1 : 1;
        let peek = null, peekStep = 0;
        outer:
        for (const step of PEEK_STEPS) {
          for (const dir of [nearDir, -nearDir]) {
            const na = a + step * dir;
            const qx = f.zFace ? na : f.fixed, qz = f.zFace ? f.fixed : na;
            if (pointInSolid(qx, qz)) continue;
            if (segBlocked(ex, ey, ez, qx, COVER_TORSO_Y, qz) === Infinity) {
              peek = { x: qx, z: qz }; peekStep = step; break outer;
            }
          }
        }
        if (!peek) continue;
        const score = dBot + Math.hypot(fx - ex, fz - ez) * 0.15 + peekStep * 0.3;
        if (score < bestScore) { bestScore = score; best = { x: fx, z: fz, peek }; }
      }
    }
  }
  return best;
}
// Is the bot's current cover still hiding its chest from the player?
function coverStillValid(bot) {
  if (!bot.coverPt) return false;
  return segBlocked(player.pos.x, player.pos.y, player.pos.z,
    bot.coverPt.x, COVER_TORSO_Y, bot.coverPt.z) < Infinity;
}
function coverHideTime(bot) {
  // Suppressed soldiers stay down longer — reads as fear, buys the
  // player a real window for landing fire.
  return (0.9 + Math.random() * 0.9) * ((bot.suppression || 0) > 0.4 ? 1.5 : 1);
}
// Send a bot to cover if a usable spot exists and the squad cap
// leaves room. Returns true when the bot's state changed.
function trySeekCover(bot, now) {
  if (now < (bot.coverCdUntil || 0)) return false;
  if (bot.state === 'cover' || bot.state === 'holdcover' || bot.state === 'reload') return false;
  const inCover = bots.reduce((n, b) => n + (b !== bot && b.alive && (b.state === 'cover' || b.state === 'holdcover') ? 1 : 0), 0);
  if (inCover >= COVER_MAX_BOTS) return false;
  const spot = findCoverSpot(bot);
  if (!spot) return false;
  bot.coverPt = { x: spot.x, z: spot.z };
  bot.peekPt = spot.peek;
  bot.coverCycles = 0;
  bot.state = 'cover';
  bot.stateT = COVER_TRAVEL_MAX_S;
  return true;
}
// Suppression: incoming fire that nearly hits still does a job —
// it knocks the bot's aim ramp down (in updateBot) and, piled up,
// breaks him off his position into cover.
function addSuppression(bot, amt, now) {
  if (!bot.alive) return;
  bot.suppression = Math.min(1, (bot.suppression || 0) + amt);
  if (bot.suppression >= SUPPRESS_COVER_AT && (bot.state === 'strafe' || bot.state === 'advance')) {
    if (trySeekCover(bot, now)) bot.suppression *= 0.5;   // running for cover sheds some panic
  }
}

// One enemy bullet: tracer from the soldier's muzzle to the player,
// with the hit roll deciding whether it lands on the chest or whips
// past. Returns true when a shot was actually fired; false when
// cover blocked it (no damage roll, caller consumes no burst/ammo).
const _botFrom = new THREE.Vector3(), _botTo = new THREE.Vector3(), _losN = new THREE.Vector3();
function botShoot(bot, now) {
  const p = bot.group.position;
  const fwd = new THREE.Vector3(player.pos.x - p.x, 0, player.pos.z - p.z).normalize();
  _botFrom.set(p.x + fwd.x * 0.45, 1.38, p.z + fwd.z * 0.45);
  const dist = Math.hypot(player.pos.x - p.x, player.pos.z - p.z);
  // Layer 14: stereo pan of this shot — the shooter's direction
  // dotted onto the player's right vector (−1 hard left … +1 right).
  const pan = dist > 0.01
    ? ((p.x - player.pos.x) / dist) * Math.cos(player.yaw) + ((p.z - player.pos.z) / dist) * -Math.sin(player.yaw)
    : 0;
  // LOS GATE: if BOTH the torso and head segments hit cover, the
  // bullet dies in the wall — tracer to the blocking face + a dust
  // puff there so the player can SEE his cover working.
  const { headY, torsoY } = playerBodyPoints();
  const tTorso = segBlocked(_botFrom.x, _botFrom.y, _botFrom.z, player.pos.x, torsoY, player.pos.z);
  const tHead = segBlocked(_botFrom.x, _botFrom.y, _botFrom.z, player.pos.x, headY, player.pos.z);
  if (tTorso < Infinity && tHead < Infinity) {
    const t = Math.min(tTorso, tHead);
    const ty = tHead < tTorso ? headY : torsoY;
    _botTo.set(
      _botFrom.x + (player.pos.x - _botFrom.x) * t,
      _botFrom.y + (ty - _botFrom.y) * t,
      _botFrom.z + (player.pos.z - _botFrom.z) * t);
    spawnTracer(_botFrom, _botTo, ENEMY_TRACER_COLOR, ENEMY_TRACER_LIFE_S);
    spawnBurst(_botFrom, fwd, 0xffa040, 0.5, 0.25, -1);
    spawnBotFlash(_botFrom, bot);
    noteBotGunSmoke(bot, _botFrom.x, _botFrom.y, _botFrom.z, fwd.x, fwd.z);   // layer 15
    AudioSys.botShoot(bot.role, dist, pan);
    spawnBurst(_botTo, _losN.set(-fwd.x, 0.25, -fwd.z), 0xb0a58e, 1.4, 0.3, 5);
    // Layer 17: a round slamming into cover right beside you is
    // suppression too — fed by the block point's distance to your
    // torso (cover midway down the lane doesn't count).
    const coverD = Math.hypot(_botTo.x - player.pos.x, _botTo.y - (player.pos.y - 0.25), _botTo.z - player.pos.z);
    if (coverD < SUPPRESS_P_COVER_RANGE) {
      addPlayerSuppression(suppressCoverAmtFor(coverD));
      suppressFlinch(1 - coverD / SUPPRESS_P_COVER_RANGE);
    }
    return false;
  }
  // Accuracy ramp: a bot that just acquired you shoots at
  // ACC_RAMP_FLOOR of its normal chance; continuous engagement
  // ramps it to full over ACC_RAMP_S (see updateBot).
  const rampMult = ACC_RAMP_FLOOR + (1 - ACC_RAMP_FLOOR) * (bot.ramp || 0);
  const hitChance = Math.max(0.08, Math.min(0.28, 0.32 - dist * 0.006)) * rampMult;
  const hit = Math.random() < hitChance;
  _botTo.set(player.pos.x, player.pos.y - 0.25, player.pos.z);
  if (!hit) _botTo.x += (Math.random() - 0.5) * 2.4, _botTo.z += (Math.random() - 0.5) * 2.4, _botTo.y += (Math.random() - 0.5) * 0.8;
  spawnTracer(_botFrom, _botTo, ENEMY_TRACER_COLOR, ENEMY_TRACER_LIFE_S);
  spawnBurst(_botFrom, fwd, 0xffa040, 0.5, 0.25, -1);
  spawnBotFlash(_botFrom, bot);
  noteBotGunSmoke(bot, _botFrom.x, _botFrom.y, _botFrom.z, fwd.x, fwd.z);   // layer 15
  AudioSys.botShoot(bot.role, dist, pan);
  if (!hit) {
    // Near miss: proximity of the bullet's path to the torso. The
    // crack AUDIO stays cooldown-gated; Layer 17 suppression builds
    // per round, so the proximity is measured on every miss.
    const prox = segPointDist(player.pos.x, player.pos.y - 0.25, player.pos.z,
      _botFrom.x, _botFrom.y, _botFrom.z, _botTo.x, _botTo.y, _botTo.z);
    if (prox < WHIZZ_RANGE) {
      addPlayerSuppression(suppressAmtFor(prox));
      suppressFlinch(1 - prox / WHIZZ_RANGE);
      if (now - lastWhizzAt >= WHIZZ_COOLDOWN_MS) { lastWhizzAt = now; AudioSys.whizz(whizzVolFor(prox)); }
    }
  }
  if (hit) {
    // Distance falloff: full damage inside DMG_FALLOFF_START,
    // tapering to DMG_FALLOFF_MIN at DMG_FALLOFF_END.
    const fall = dist <= DMG_FALLOFF_START ? 1
      : dist >= DMG_FALLOFF_END ? DMG_FALLOFF_MIN
      : 1 - (1 - DMG_FALLOFF_MIN) * (dist - DMG_FALLOFF_START) / (DMG_FALLOFF_END - DMG_FALLOFF_START);
    damagePlayer(BOT_SHOT_DAMAGE * fall, bot, now);
  }
  return true;
}

// Turn-in-place tuning: a bot that must swing more than TURN_MIN
// radians while nearly stationary plays the matching 90° turn clip
// and rotates at the clip's pace instead of snapping. If playtests
// show turns mirrored (left clip on a right turn), the trigger's
// turnL/turnR pick is the one line to swap.
const TURN_MIN = 1.3;          // ~75°
const TURN_MS = 750;           // turn window; the rotation spreads across it
const TURN_RATE = 7;           // rad/s for ordinary facing corrections

function updateBot(bot, dt, now) {
  if (!bot.active) return;   // dormant: waiting for its spawn wave
  if (bot.mixer) bot.mixer.update(dt);
  bot.moveVX = 0; bot.moveVZ = 0;   // moveBot() refills these if the state moves

  if (!bot.alive) {
    if (now >= bot.respawnAt) {
      if (storyMode) { bot.active = false; bot.group.visible = false; return; }  // story: dead stays dead
      // Layer 5 pressure director: respawns release in small pulses
      // (RESPAWN_BATCH_MAX at a time) instead of a constant trickle,
      // and the pulse gap tightens as the round runs down.
      if (now >= respawnWaveAt) { respawnWaveAt = now + respawnGapMs(); respawnWaveUsed = 0; }
      if (respawnWaveUsed < RESPAWN_BATCH_MAX) { respawnWaveUsed++; resetBot(bot); }
      return;
    }
    // Death clip plays once and holds; the body stays ~2.1s, then
    // sinks + fades (the old bots' timing), respawning at 3s.
    if (!bot.deathPlayed) { bot.deathPlayed = true; playRole(bot, 'death', 0.05); }
    const t = (now - bot.deathStart) / 1000;
    // Layer 3: the corpse SETTLES instead of freezing at the clip's
    // last frame — movement lean bleeds off, the body eases a few cm
    // down as it lands, and one dust puff marks the landing.
    bot.group.rotation.x *= 0.82; bot.group.rotation.z *= 0.82;
    if (!bot.deathDustDone && t > DEATH_DUST_T) {
      bot.deathDustDone = true;
      const bp = bot.group.position;
      spawnBurst(_deathPt.set(bp.x, bp.y + 0.25, bp.z), _deathUp, 0xb0a58e, 1.1, 0.4, 5, 0.13);
    }
    const settle = DEATH_SETTLE_M * Math.min(1, Math.max(0, (t - 0.35) / 0.75));
    const sinkStart = (bot.deathSinkAt || DEATH_SINK_T * 1000) / 1000;
    let y = -settle;
    let sinkAmt = 0;
    if (t > sinkStart) {
      sinkAmt = Math.min((t - sinkStart) / 0.9, 1);
      y -= sinkAmt * 1.3;
      for (const m of bot.mats) m.opacity = 1 - sinkAmt;
    }
    bot.group.position.y = y;
    // Layer 16: the dropped rifle lies with the corpse — same sink,
    // same fade, driven from this one timer.
    const dg = bot.droppedGun;
    if (dg) {
      if (dg.mode === 'rest') dg.g.position.y = dg.restY - sinkAmt * 1.3;
      for (const m of dg.mats) m.opacity = 1 - sinkAmt;
    }
    return;
  }

  // Hit flinch: frozen mid-clip for a beat, then the state resumes.
  // (Start the clip once — restarting it every frame would pin it at frame 0.)
  if (now < bot.hitUntil) {
    if (bot.currentRole !== 'hit') playRole(bot, 'hit', 0.05);
    return;
  }

  const p = bot.group.position;
  const dxP = player.pos.x - p.x, dzP = player.pos.z - p.z;
  const distP = Math.hypot(dxP, dzP);

  // Layer 5: suppression decays steadily; while it lasts it caps
  // the accuracy ramp, so fire the player lays NEAR a soldier (not
  // just into him) measurably buys safety.
  bot.suppression = Math.max(0, (bot.suppression || 0) - SUPPRESS_DECAY * dt);

  // Accuracy ramp bookkeeping: time spent in combat states (strafe /
  // fire) builds aim from cold to full; time disengaged (advancing,
  // reloading, flinching) runs the lose clock — past ACC_LOSE_S the
  // ramp resets, so re-peeking a bot is safe again.
  if (bot.state === 'strafe' || bot.state === 'fire') {
    const rampCap = 1 - (bot.suppression || 0) * (1 - SUPPRESS_RAMP_CAP);
    bot.ramp = Math.min(rampCap, (bot.ramp || 0) + dt / ACC_RAMP_S);
    if (bot.ramp > rampCap) bot.ramp = Math.max(rampCap, bot.ramp - dt * 1.5);
    bot.loseT = 0;
  } else {
    bot.loseT = (bot.loseT || 0) + dt;
    if (bot.loseT > ACC_LOSE_S) bot.ramp = 0;
  }

  // NOTE: the states below only decide MOVEMENT + shooting now.
  // Which clip plays is updateLocomotion()'s job (end of this
  // function) — it reads the velocity moveBot() actually produced.
  switch (bot.state) {
    case 'advance': {
      faceDir(bot, dxP, dzP);
      // Layer 5: nobody charges in a straight line any more. The
      // advance aims at an anchor — flankers swing wide to a side
      // point around the player (crossfire, re-picked as he moves),
      // rushers/holders come straight-ish — and every path weaves
      // laterally so a advancing soldier is a moving problem, not a
      // target on rails.
      let ax = dxP, az = dzP, anchored = false;
      if (bot.role === 'flank') {
        bot.flankT -= dt;
        if (!bot.flankPt || bot.flankT <= 0) {
          const baseAng = Math.atan2(p.x - player.pos.x, p.z - player.pos.z);
          const a = baseAng + bot.flankSide * FLANK_ARC, r = bot.range + 3;
          bot.flankPt = { x: player.pos.x + Math.sin(a) * r, z: player.pos.z + Math.cos(a) * r };
          bot.flankT = 1.4;
        }
        ax = bot.flankPt.x - p.x; az = bot.flankPt.z - p.z;
        anchored = Math.hypot(ax, az) < 1.6;
      }
      const al = Math.hypot(ax, az) || 1;
      const weave = Math.sin(now * 0.001 * ADV_WEAVE_FREQ * Math.PI + bot.strafePhase * 3) * ADV_WEAVE;
      // Far away = sprint in; in the last stretch, settle to a run.
      const spd = distP > 26 ? bot.speed * 1.7 : bot.speed;
      moveBot(bot, ax / al + (-az / al) * weave, az / al + (ax / al) * weave, spd, dt);
      if (distP <= bot.range || anchored) {
        bot.state = 'strafe';
        bot.stateT = 1.5 + Math.random() * 1.5;
        bot.fireTimer = 0.6 + Math.random() * 1.2;
        // Holders live in cover: arriving in range, a holder with a
        // spot nearby skips the open-field strafe entirely.
        if (bot.role === 'hold') trySeekCover(bot, now);
      }
      break;
    }
    case 'strafe': {
      faceDir(bot, dxP, dzP);
      // Sideways drift around the player. Direction flips every 1.5–3s.
      // Layer 5: the orbit also HOLDS its range band — drift in when
      // too far, back off when crowded — instead of circling at
      // whatever distance the player's feet dictate.
      const rx = -dzP / (distP || 1), rz = dxP / (distP || 1);
      const radial = Math.max(-1.3, Math.min(1.3, (distP - bot.range) * 0.55));
      const svx = rx * bot.strafeDir * STRAFE_SPEED + (dxP / (distP || 1)) * radial;
      const svz = rz * bot.strafeDir * STRAFE_SPEED + (dzP / (distP || 1)) * radial;
      moveBot(bot, svx, svz, Math.min(Math.hypot(svx, svz), 2.6), dt);
      bot.stateT -= dt;
      if (bot.stateT <= 0) {
        bot.strafeDir *= -1;
        bot.stateT = 1.5 + Math.random() * 1.5;
      }
      if (distP > bot.range + 8) { bot.state = 'advance'; break; }
      bot.fireTimer -= dt;
      if (bot.fireTimer <= 0 && distP < 32) {
        // ATTACK TOKENS: at most ATTACK_TOKENS bots may be in FIRE
        // at once. No token free → keep strafing into position and
        // re-check shortly. The token is implicit (state count), so
        // a bot leaving FIRE frees its slot automatically.
        const firing = bots.reduce((n, b) => n + (b !== bot && b.alive && b.state === 'fire' ? 1 : 0), 0);
        if (firing < ATTACK_TOKENS) {
          bot.state = 'fire';
          bot.burstLeft = roleBurstFor(bot);   // layer 14: burst size carries the role's weapon
          bot.burstT = 0;
        } else bot.fireTimer = 0.3 + Math.random() * 0.3;
      }
      break;
    }
    case 'fire': {
      faceDir(bot, dxP, dzP);
      bot.burstT -= dt;
      if (bot.burstT <= 0 && bot.burstLeft > 0) {
        bot.burstT = fireIdFor(bot).interval;   // layer 14: SMG rushers cycle fast, rifle holders deliberate
        if (botShoot(bot, now)) {
          bot.burstLeft--;
          bot.shotsInMag--;
          bot.blockedChecks = 0;
        } else {
          // Cover ate the shot: burst and ammo are NOT consumed.
          // After LOS_BLOCKED_MAX straight blocked checks, abandon
          // this angle and strafe off to find a new one.
          bot.blockedChecks = (bot.blockedChecks || 0) + 1;
          if (bot.blockedChecks >= LOS_BLOCKED_MAX) {
            bot.blockedChecks = 0;
            rerollClip(bot, 'idle');
            bot.state = 'strafe';
            bot.stateT = 1.5 + Math.random() * 1.5;
            bot.fireTimer = 0.9 + Math.random() * 1.3;
          }
        }
      }
      if (bot.burstLeft <= 0) {
        if (bot.shotsInMag <= 0) {
          bot.state = 'reload'; bot.stateT = BOT_RELOAD_S;
          if (bot.returnToCover) { bot.reloadToCover = true; bot.returnToCover = false; }
        } else if (bot.returnToCover) {
          // Layer 5: burst fired from a peek — get back behind cover.
          bot.returnToCover = false;
          bot.coverCycles++;
          bot.state = 'cover'; bot.stateT = COVER_TRAVEL_MAX_S;
        } else {
          rerollClip(bot, 'idle');   // back to the loop: fresh idle pick
          bot.state = 'strafe';
          bot.stateT = 1.5 + Math.random() * 1.5;
          bot.fireTimer = 0.9 + Math.random() * 1.3;
        }
      }
      break;
    }
    case 'cover': {
      // Layer 5: run for the cover point, facing the run (a soldier
      // sprinting for a wall doesn't moonwalk backwards into it).
      if (!bot.coverPt || !bot.peekPt) { bot.state = 'strafe'; bot.stateT = 1.5; break; }
      const cx = bot.coverPt.x - p.x, cz = bot.coverPt.z - p.z;
      const cd = Math.hypot(cx, cz);
      faceDir(bot, cx, cz);
      bot.stateT -= dt;
      if (cd < COVER_ARRIVE) {
        if (bot.coverCycles >= COVER_MAX_CYCLES || !coverStillValid(bot)) {
          // Done with this wall (or the player already flanked it):
          // back to open fighting, with a cooldown on re-seeking.
          bot.coverPt = null; bot.coverCdUntil = now + COVER_CD_MS;
          bot.state = distP > bot.range + 8 ? 'advance' : 'strafe';
          bot.stateT = 1.5 + Math.random() * 1.5;
          bot.fireTimer = 0.7 + Math.random();
        } else {
          bot.state = 'holdcover';
          bot.coverPhase = 'hide';
          bot.coverCheckT = 0;
          bot.stateT = coverHideTime(bot);
        }
      } else if (bot.stateT <= 0) {
        bot.coverPt = null;   // never got there — give up gracefully
        bot.state = 'strafe';
        bot.stateT = 1.5 + Math.random() * 1.5;
        bot.fireTimer = 0.8 + Math.random();
      } else moveBot(bot, cx, cz, bot.speed * 1.25, dt);
      break;
    }
    case 'holdcover': {
      // Layer 5: the hide/peek loop. Hidden, the soldier can't fire
      // and his aim ramp bleeds off; peeking steps him sideways out
      // of the wall's shadow, where he must win an attack token like
      // anyone else before he can shoot.
      faceDir(bot, dxP, dzP);
      bot.coverCheckT -= dt;
      if (bot.coverCheckT <= 0) {
        bot.coverCheckT = 0.7;
        if (!coverStillValid(bot)) {
          // Flanked: the wall hides nothing now — abandon it.
          bot.coverPt = null; bot.coverCdUntil = now + COVER_CD_MS;
          bot.state = distP > bot.range + 8 ? 'advance' : 'strafe';
          bot.stateT = 1.5 + Math.random() * 1.5;
          bot.fireTimer = 0.6 + Math.random();
          break;
        }
      }
      if (bot.coverPhase === 'hide') {
        bot.stateT -= dt;
        if (bot.shotsInMag <= 0) {
          // Reload BEHIND the wall, then come back to it.
          bot.state = 'reload'; bot.stateT = BOT_RELOAD_S; bot.reloadToCover = true;
        } else if (bot.stateT <= 0) {
          bot.coverPhase = 'peek';
          bot.stateT = PEEK_MAX_S;
          bot.fireTimer = 0.25 + Math.random() * 0.4;
        }
      } else {
        const qx = bot.peekPt.x - p.x, qz = bot.peekPt.z - p.z;
        if (Math.hypot(qx, qz) > 0.25) {
          moveBot(bot, qx, qz, 1.9, dt);
        } else {
          bot.fireTimer -= dt;
          bot.stateT -= dt;
          if (bot.fireTimer <= 0 && distP < 34) {
            const firing = bots.reduce((n, b) => n + (b !== bot && b.alive && b.state === 'fire' ? 1 : 0), 0);
            if (firing < ATTACK_TOKENS) {
              bot.state = 'fire';
              bot.returnToCover = true;
              bot.burstLeft = roleBurstFor(bot);   // layer 14: peeks fire the role's burst too
              bot.burstT = 0;
            } else { bot.coverPhase = 'hide'; bot.coverCycles++; bot.stateT = coverHideTime(bot) * 0.7; }
          } else if (bot.stateT <= 0) {
            bot.coverPhase = 'hide'; bot.coverCycles++; bot.stateT = coverHideTime(bot);
          }
        }
      }
      break;
    }
    case 'reload': {
      faceDir(bot, dxP, dzP);
      bot.stateT -= dt;
      if (bot.stateT <= 0) {
        bot.shotsInMag = BOT_MAG;
        rerollClip(bot, 'idle');   // back to the loop: fresh idle pick
        if (bot.reloadToCover && bot.coverPt) {
          bot.reloadToCover = false;
          bot.state = 'cover'; bot.stateT = COVER_TRAVEL_MAX_S;
        } else {
          bot.reloadToCover = false;
          bot.state = distP > bot.range + 8 ? 'advance' : 'strafe';
          bot.stateT = 1.5 + Math.random() * 1.5;
          bot.fireTimer = 0.8 + Math.random();
        }
      }
      break;
    }
    default: bot.state = 'advance';
  }

  // ---- audible steps: one per stride of actual travel, in range only ----
  if (bot.stepAcc >= BOT_STEP_STRIDE) {
    bot.stepAcc %= BOT_STEP_STRIDE;
    const vol = botStepVolFor(distP);
    if (vol > 0 && now - lastBotStepAt >= BOT_STEP_COOLDOWN_MS) {
      lastBotStepAt = now;
      AudioSys.botStep(bot.crouchProfile ? vol * 0.6 : vol);
    }
    // Layer 15: a bot at his fast gait kicks foot dust, like the player.
    if (distP < BOT_DUST_RANGE && Math.hypot(bot.moveVX || 0, bot.moveVZ || 0) > BOT_DUST_MIN_SPEED) {
      spawnFootDust(bot.group.position.x, bot.group.position.y, bot.group.position.z, false);
    }
  }

  // ---- facing: rotate toward the target; big slow turns get a clip ----
  const dyaw = wrapAngle(bot.faceYawTarget - bot.group.rotation.y);
  const speedNow = Math.hypot(bot.moveVX, bot.moveVZ);
  if (Math.abs(dyaw) > TURN_MIN && speedNow < 0.6 && now > (bot.turnCdUntil || 0)
      && (soldierPools.turnL || soldierPools.turnR)) {
    const want = dyaw > 0 ? 'turnL' : 'turnR';
    playRole(bot, soldierPools[want] ? want : (want === 'turnL' ? 'turnR' : 'turnL'), 0.08);
    bot.turnAnimUntil = now + TURN_MS;
    bot.turnCdUntil = now + TURN_MS + 500;
    bot.turnRate = dyaw / (TURN_MS / 1000);
  }
  const turning = bot.turnAnimUntil && now < bot.turnAnimUntil;
  const rate = turning ? Math.abs(bot.turnRate) : TURN_RATE;
  const step = Math.max(-rate * dt, Math.min(rate * dt, dyaw));
  bot.group.rotation.y += step;

  updateLocomotion(bot, now);
}

// 8-way direction key from local-frame components (f = forward,
// l = lateral, both normalized). Sector half-angle is 22.5°, so the
// component threshold is sin(22.5°) ≈ 0.38.
function dirKey8(f, l) {
  const F = f > 0.38 ? 'F' : f < -0.38 ? 'B' : '';
  const L = l < -0.38 ? 'L' : l > 0.38 ? 'R' : '';
  return F + L;
}
const LOCO_RUN_TIER = 2.2;     // m/s: at/above this, run clips
const LOCO_SPRINT_TIER = 4.4;  // m/s: at/above this, sprint (forward only)
const LOCO_NOMINAL = [         // authored speeds: playback rate = speed / nominal
  ['sprint', 5.6], ['crouch', 1.3], ['strafe', 1.7], ['run', 3.4], ['walk', 1.7],
];

// THE ANIMATION BRAIN (feel pass). Every frame, each living bot's
// actual velocity (recorded by moveBot) is expressed in the bot's own
// frame — forward + lateral components — and the clip whose direction
// AND speed tier best matches is played:
//
//   speed >= 4.4, moving forward ......... sprintF
//   speed >= 2.2 ......................... run + direction (8-way)
//   0.15 < speed < 2.2 ................... walk + direction (8-way)
//   retreating ........................... runB / walkB (+ diagonals)
//   crouch-profile bot at range .......... crouchAim / crouchWalk + dir
//   FIRE state, stationary ............... aimIdle (idle aiming)
//   RELOAD state ......................... reload
//   stationary ........................... idle
//
// Missing clips degrade through ANIM_FALLBACK toward idle, so this
// can never strand a bot. Playback rate is scaled toward the bot's
// real speed so feet don't skate.
// Layer 3: procedural weight — the whole body leans into its own
// motion (pitch under forward speed, roll into a strafe) on top of
// the clips, eased so starts and stops carry anticipation instead
// of a snap. lvF/lvL are signed local-frame speeds (m/s). If a sign
// reads backwards in playtest, flip LEAN_PITCH_K / LEAN_ROLL_K.
function applyLean(bot, lvF, lvL) {
  const mute = bot.crouchProfile ? 0.55 : 1;
  const tx = Math.max(-LEAN_MAX_P, Math.min(LEAN_MAX_P, lvF * LEAN_PITCH_K)) * mute;
  const tz = Math.max(-LEAN_MAX_R, Math.min(LEAN_MAX_R, -lvL * LEAN_ROLL_K)) * mute;
  const g = bot.group;
  g.rotation.x += (tx - g.rotation.x) * LEAN_EASE;
  g.rotation.z += (tz - g.rotation.z) * LEAN_EASE;
}

function updateLocomotion(bot, now) {
  if (bot.turnAnimUntil && now < bot.turnAnimUntil) return;   // turn clip owns the body
  if (bot.state === 'reload') { playRole(bot, 'reload'); applyLean(bot, 0, 0); return; }
  const sp = Math.hypot(bot.moveVX, bot.moveVZ);
  if (bot.state === 'fire') { playRole(bot, bot.crouchProfile ? 'crouchAim' : 'aimIdle'); applyLean(bot, 0, 0); return; }
  if (sp < 0.15) {
    // Layer 5: a crouch-profile soldier HIDING behind cover ducks —
    // the duck is the tell that your fire is working on him.
    const ducking = bot.crouchProfile && (bot.state === 'strafe'
      || (bot.state === 'holdcover' && bot.coverPhase === 'hide'));
    playRole(bot, ducking ? 'crouchIdle' : 'idle');
    const a = bot.actions[bot.currentRole];
    if (a) a.timeScale += (1 - a.timeScale) * 0.2;
    applyLean(bot, 0, 0);
    return;
  }
  const ry = bot.group.rotation.y - SOLDIER_FACE_OFFSET;
  const fx = Math.sin(ry), fz = Math.cos(ry);
  const rx = -fz, rz = fx;   // right vector = facing × up
  const f = (bot.moveVX * fx + bot.moveVZ * fz) / sp;
  const l = (bot.moveVX * rx + bot.moveVZ * rz) / sp;
  const dk = dirKey8(f, l) || 'F';
  let role;
  if (bot.crouchProfile && bot.state === 'strafe') role = 'crouchWalk' + dk;
  else if (sp >= LOCO_SPRINT_TIER) role = dk === 'F' ? 'sprintF' : 'run' + dk;
  else if (sp >= LOCO_RUN_TIER) role = 'run' + dk;
  else role = 'walk' + dk;
  playRole(bot, role);
  const act = bot.actions[bot.currentRole];
  if (act) {
    let nom = 3.4;
    for (const [prefix, v] of LOCO_NOMINAL) {
      if (bot.currentRole.startsWith(prefix)) { nom = v; break; }
    }
    const ts = Math.max(0.65, Math.min(1.45, sp / nom));
    act.timeScale += (ts - act.timeScale) * 0.25;
  }
  applyLean(bot, f * sp, l * sp);   // layer 3: lean into the actual motion
}

// Kick the whole discovery + spawn pipeline off. Soldiers pop in
// when their files arrive; if the files aren't there yet, the
// console explains exactly what's missing and the arena stays empty.
loadSoldierAssets();

/* ============================ input: phone ========================== */
const phone = {
  connected: false,
  joy: { x: 0, y: 0 },
  fire: false, fireEdge: false,
  jumpEdge: false, reloadEdge: false, inspectEdge: false,
  // Movement v2: sprint + crouch are HELD states (the controller's
  // buttons toggle them), slide is a one-shot edge like jump.
  sprint: false, sprintEdge: false,
  crouch: false,
  slideEdge: false,
  lastButtons: { fire: false, jump: false, reload: false, sprint: false, slide: false, crouch: false, inspect: false },
};

function connectWS() {
  const ws = new WebSocket(`ws://${location.host}/?role=game`);
  ws.onopen = () => console.log('[game] ws connected');
  ws.onclose = () => setTimeout(connectWS, 1500);
  ws.onerror = () => ws.close();
  ws.onmessage = (ev) => {
    let msg;
    try { msg = JSON.parse(ev.data); } catch { return; }
    if (msg.type === 'controller-status') {
      phone.connected = msg.connected;
      const el = document.getElementById('controller-status');
      el.textContent = msg.connected ? 'connected ✓' : 'waiting…';
      el.className = msg.connected ? 'ok' : 'wait';
      return;
    }
    if (msg.type !== 'input') return;
    phone.joy = msg.joy || { x: 0, y: 0 };
    // Look deltas from the gyro (radians). Applied immediately for low latency.
    if (msg.look) {
      player.yaw -= msg.look.dyaw || 0;
      player.pitch -= msg.look.dpitch || 0;
      player.pitch = Math.max(-1.35, Math.min(1.35, player.pitch));
    }
    const b = msg.buttons || {};
    if (b.fire && !phone.lastButtons.fire) phone.fireEdge = true;
    if (b.jump && !phone.lastButtons.jump) phone.jumpEdge = true;
    if (b.reload && !phone.lastButtons.reload) phone.reloadEdge = true;
    if (b.sprint && !phone.lastButtons.sprint) phone.sprintEdge = true;
    if (b.slide && !phone.lastButtons.slide) phone.slideEdge = true;
    if (b.inspect && !phone.lastButtons.inspect) phone.inspectEdge = true;
    phone.fire = !!b.fire;
    phone.sprint = !!b.sprint;
    phone.crouch = !!b.crouch;
    phone.lastButtons = { fire: !!b.fire, jump: !!b.jump, reload: !!b.reload, sprint: !!b.sprint, slide: !!b.slide, crouch: !!b.crouch, inspect: !!b.inspect };
  };
}
connectWS();

/* ====================== input: keyboard + mouse ===================== */
const keys = {};
let mouseDown = false, mouseClicked = false, pointerLocked = false;
// ADS (aim down sights): hold RIGHT mouse while pointer-locked.
// adsBlend is the eased 0..1 value the frame loop animates; all ADS
// effects (gun pose, FOV, sensitivity, bob) read it, so the transition
// is smooth instead of a snap.
//
// ADS TUNING KNOBS:
//   ADS_FOV   — zoomed field of view (hip is 75; lower = more zoom).
//   ADS_SENS  — mouse sensitivity multiplier at full ADS.
//   ADS_GUN_Y — the RIFLE group's y at full ADS (absolute, camera
//               space). The rifle now carries a scope (SCOPE_AXIS_Y
//               0.148 in gun space): -0.178 parks the scope's centre
//               line a touch BELOW screen centre and drops the
//               receiver/body under the scope-lens overlay, so the
//               target stays fully visible through the lens while the
//               scope model fades out at full blend. If the sight
//               picture sits high/low in playtest, this is the number.
//   ADS_GX    — rifle x at full ADS: a slight right shift, so the
//               gun settles low-right under the lens (rifle only;
//               the pistol keeps its centred plain ADS, adsGx 0).
//   ADS_DZ    — gun z offset from GUN_POS at full ADS.
//   ADS_SPEED — how fast adsBlend chases the held/released state.
const ADS_FOV = 42;   // feel pass: deepened from 55 — a real scope-in feel
const ADS_SENS = 0.55;
const ADS_GUN_Y = -0.178;
const ADS_GX = 0.035;
const ADS_DZ = -0.10;
const ADS_SPEED = 11;
const HIP_FOV = 75;
let adsHeld = false, adsBlend = 0, adsToggle = false;
addEventListener('keydown', e => { keys[e.code] = true; });
addEventListener('keyup', e => { keys[e.code] = false; });
// One-shot action edges (T swap, C melee): keydown-driven so a held
// key can't re-trigger them from the frame loop. The frame loop
// consumes and clears them. (Crouch is NOT here — it's a hold:
// keys.ControlLeft, read directly by the movement code.)
let swapEdge = false, meleeEdge = false, inspectEdge = false;
let swapTarget = null;   // direct slot pick from the number keys (1/2/3)
let shiftTapEdge = false, ctrlTapEdge = false;   // Movement v2: fresh presses (tac-sprint re-press / slide trigger)
addEventListener('keydown', e => {
  if (e.repeat) return;
  if (cineMode) return;
  if (e.code === 'KeyT') swapEdge = true;
  if (e.code === 'Digit1') swapTarget = 'rifle';
  if (e.code === 'Digit2') swapTarget = 'smg';
  if (e.code === 'Digit3') swapTarget = 'pistol';
  if (e.code === 'KeyC') meleeEdge = true;
  if (e.code === 'KeyI') inspectEdge = true;
  if (e.code === 'KeyQ') adsToggle = !adsToggle;   // left-hand scope toggle (trackpad players have no RMB)
  if (e.code === 'ShiftLeft') shiftTapEdge = true;
  if (e.code === 'ControlLeft') ctrlTapEdge = true;
});
renderer.domElement.addEventListener('mousedown', e => {
  if (!pointerLocked) return;
  if (e.button === 0) { mouseDown = true; mouseClicked = true; }   // clicked = fresh press (semi-auto)
  if (e.button === 2) adsHeld = true;
});
addEventListener('mouseup', e => {
  if (e.button === 0) mouseDown = false;
  if (e.button === 2) adsHeld = false;
});
// Right-click must aim, never open the browser menu.
renderer.domElement.addEventListener('contextmenu', e => e.preventDefault());
document.addEventListener('pointerlockchange', () => {
  pointerLocked = document.pointerLockElement === renderer.domElement;
  if (!pointerLocked) { mouseDown = false; adsHeld = false; adsToggle = false; }
  // Browsers force-unlock on Esc: losing the lock mid-round = PAUSE.
  // (Round end sets gameState first, so its unlock never lands here.)
  if (!pointerLocked && (gameState === 'playing' || gameState === 'countdown')) enterPause();
  // A RESUME click resumes only once the lock actually lands.
  else if (pointerLocked && gameState === 'paused' && pendingResume) resumeGame();
});
// Re-grab the mouse when the player clicks the game after Esc unlocked it.
// Chrome enforces a ~1.25s cooldown after an Esc exit; a rejected request
// just means "click once more", so swallow the error quietly.
renderer.domElement.addEventListener('click', () => {
  if (running && !pointerLocked) {
    const p = renderer.domElement.requestPointerLock();
    if (p && p.catch) p.catch(() => {});
  }
});
addEventListener('mousemove', e => {
  if (!pointerLocked) return;
  // Aiming down sights slows the look speed (ADS_SENS at full blend).
  const sens = 0.0022 * (1 - (1 - ADS_SENS) * adsBlend);
  player.yaw -= e.movementX * sens;
  player.pitch -= e.movementY * sens;
  player.pitch = Math.max(-1.35, Math.min(1.35, player.pitch));
});

/* =============================== HUD ================================ */
const el = id => document.getElementById(id);
const ammoEl = el('ammo'), scoreEl = el('score'), timerEl = el('timer'),
      hitEl = el('hitmarker'), feedEl = el('killfeed'), reloadHintEl = el('reload-hint'),
      popupsEl = el('score-popups');
const scopeEl = el('scope-vignette');   // ADS soft-edge vignette (game.html); opacity driven by adsBlend
/* Film grain overlay (see GRAIN_* knobs up top): paint one noise tile
   once, tile it over #grain, then re-offset it on a slow interval so
   the grain shimmers. Fail-soft: no element, no grain, no error. */
const grainEl = el('grain');
if (grainEl) {
  const gc = document.createElement('canvas');
  gc.width = gc.height = GRAIN_TILE;
  const gctx = gc.getContext('2d');
  const gimg = gctx.createImageData(GRAIN_TILE, GRAIN_TILE);
  for (let i = 0; i < gimg.data.length; i += 4) {
    const v = (Math.random() * 255) | 0;
    gimg.data[i] = gimg.data[i + 1] = gimg.data[i + 2] = v;
    gimg.data[i + 3] = 255;
  }
  gctx.putImageData(gimg, 0, 0);
  grainEl.style.backgroundImage = `url(${gc.toDataURL()})`;
  grainEl.style.opacity = GRAIN_OPACITY;
  setInterval(() => {
    grainEl.style.backgroundPosition =
      `${(Math.random() * GRAIN_TILE) | 0}px ${(Math.random() * GRAIN_TILE) | 0}px`;
  }, GRAIN_STEP_MS);
}
const lensEl = el('scope-lens');        // RIFLE-ONLY scope lens overlay; opacity driven by adsBlend (rifle)
const crossEl = el('crosshair');        // HUD crosshair — fades out as the rifle lens takes over
const staminaEl = el('stamina-bar');    // tac-sprint stamina sliver under the health bar (Movement v2)
let staminaCache = -1;

/* ---- Compass bar (game-feel pass, realism gap #6) ----
   CoD-style heading strip under the timer. North is -Z (yaw 0);
   headingDeg = -yaw in degrees, wrapped to 0-359. The strip holds
   three copies of the 360° dial so the scroll wraps seamlessly;
   updateCompass() only touches the DOM when the heading moved at
   least COMPASS_STEP degrees since the last write. */
const COMPASS_PX_PER_DEG = 3;      // strip scroll speed (px per degree turned)
const COMPASS_STEP = 0.25;         // min heading change before a DOM write
const COMPASS_NAMES = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
const compassStripEl = el('compass-strip');
const compassDegEl = el('compass-deg');
let compassCache = -1;
(function buildCompassStrip() {
  if (!compassStripEl) return;
  const frag = document.createDocumentFragment();
  for (let copy = 0; copy < 3; copy++) {
    for (let deg = 0; deg < 360; deg += 15) {
      const x = (copy * 360 + deg) * COMPASS_PX_PER_DEG;
      const tick = document.createElement('div');
      tick.className = 'ctick' + (deg % 45 === 0 ? ' major' : '');
      tick.style.left = x + 'px';
      frag.appendChild(tick);
      if (deg % 45 === 0) {
        const lab = document.createElement('div');
        lab.className = 'clab' + (deg % 90 === 0 ? ' cardinal' : '');
        lab.style.left = x + 'px';
        lab.textContent = COMPASS_NAMES[deg / 45];
        frag.appendChild(lab);
      }
    }
  }
  compassStripEl.appendChild(frag);
})();
function updateCompass() {
  if (!compassStripEl) return;
  const heading = ((-player.yaw * 180 / Math.PI) % 360 + 360) % 360;
  if (Math.abs(heading - compassCache) < COMPASS_STEP && compassCache >= 0) return;
  compassCache = heading;
  // Middle copy of the dial sits under the centre marker.
  const centre = compassStripEl.parentElement.clientWidth / 2;
  compassStripEl.style.transform =
    `translateX(${centre - (360 + heading) * COMPASS_PX_PER_DEG}px)`;
  if (compassDegEl) {
    compassDegEl.textContent =
      `${String(Math.round(heading) % 360).padStart(3, '0')}° ${COMPASS_NAMES[Math.round(heading / 45) % 8]}`;
  }
}
/* ---- Minimap (game-feel pass, realism gap #6) ----
   North-up, player-centred canvas. World -Z is up (north, matching
   the compass), +X is right. Redrawn at MINIMAP_STEP_MS, not per
   frame. Live bots = red dots (in-range only); Vane/Samara = pale
   dots when their group is visible; the current story step's
   target (reach/extract point, or a cutscene ring) = a gold
   diamond, clamped to the rim so it still points the way when the
   target is beyond MINIMAP_RANGE. Player = gold arrow at centre,
   rotated to the live heading. */
const MINIMAP_RANGE = 34;          // metres from centre to the rim
const MINIMAP_STEP_MS = 100;       // redraw cadence (10 Hz is plenty)
const minimapEl = el('minimap');
const minimapCtx = minimapEl ? minimapEl.getContext('2d') : null;
let minimapLast = 0;
function minimapProject(wx, wz) {
  // Returns [px, py, distM] relative to the player, north-up.
  const c = minimapEl.width / 2;
  const scale = c / MINIMAP_RANGE;
  const dx = wx - player.pos.x, dz = wz - player.pos.z;
  return [c + dx * scale, c + dz * scale, Math.hypot(dx, dz)];
}
function updateMinimap(now) {
  if (!minimapCtx) return;
  if (now - minimapLast < MINIMAP_STEP_MS) return;
  minimapLast = now;
  const S = minimapEl.width, c = S / 2, ctx = minimapCtx;
  ctx.clearRect(0, 0, S, S);
  // Range rings + crosshair lines + north label.
  ctx.strokeStyle = 'rgba(255,255,255,.16)';
  ctx.lineWidth = 1;
  for (const f of [1 / 3, 2 / 3, 1]) {
    ctx.beginPath(); ctx.arc(c, c, c * f - 1, 0, Math.PI * 2); ctx.stroke();
  }
  ctx.beginPath();
  ctx.moveTo(c, 2); ctx.lineTo(c, S - 2); ctx.moveTo(2, c); ctx.lineTo(S - 2, c);
  ctx.stroke();
  ctx.fillStyle = 'rgba(255,213,79,.95)';
  ctx.font = '700 10px sans-serif'; ctx.textAlign = 'center';
  ctx.fillText('N', c, 11);
  // Story objective: gold diamond, edge-clamped.
  if (typeof storyMode !== 'undefined' && storyMode && typeof mission !== 'undefined' && mission) {
    const st = mission.steps && mission.steps[mission.idx];
    let tx = null, tz = null;
    if (st) {
      if (typeof st.x === 'number') { tx = st.x; tz = st.z; }
      else if (st.cine && st.cine.ring) { tx = st.cine.ring[0]; tz = st.cine.ring[1]; }
    }
    if (tx !== null) {
      let [px, py, dist] = minimapProject(tx, tz);
      if (dist > MINIMAP_RANGE) {
        const k = (c - 7) / Math.max(1, Math.hypot(px - c, py - c));
        px = c + (px - c) * k; py = c + (py - c) * k;
      }
      ctx.fillStyle = '#ffd54f';
      ctx.beginPath();
      ctx.moveTo(px, py - 5); ctx.lineTo(px + 5, py); ctx.lineTo(px, py + 5); ctx.lineTo(px - 5, py);
      ctx.closePath(); ctx.fill();
    }
  }
  // NPCs (Vane + Samara) when staged and visible.
  if (typeof npcGroup !== 'undefined' && npcGroup && npcGroup.visible &&
      typeof npcVane !== 'undefined' && npcVane) {
    ctx.fillStyle = 'rgba(190,225,255,.95)';
    for (const npc of [npcVane, npcSamara]) {
      if (!npc) continue;
      const [px, py, dist] = minimapProject(npc.position.x, npc.position.z);
      if (dist > MINIMAP_RANGE) continue;
      ctx.beginPath(); ctx.arc(px, py, 3, 0, Math.PI * 2); ctx.fill();
    }
  }
  // Live bots: red dots, in-range only.
  ctx.fillStyle = '#ff4747';
  for (const bot of bots) {
    if (!bot.alive || !bot.group) continue;
    const [px, py, dist] = minimapProject(bot.group.position.x, bot.group.position.z);
    if (dist > MINIMAP_RANGE) continue;
    ctx.beginPath(); ctx.arc(px, py, 3.2, 0, Math.PI * 2); ctx.fill();
  }
  // Player arrow at centre, rotated to heading (heading 0 = north/up).
  const heading = -player.yaw;
  ctx.save();
  ctx.translate(c, c); ctx.rotate(heading);
  ctx.fillStyle = '#ffd54f';
  ctx.strokeStyle = 'rgba(0,0,0,.7)'; ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, -7); ctx.lineTo(5, 6); ctx.lineTo(0, 3); ctx.lineTo(-5, 6);
  ctx.closePath(); ctx.fill(); ctx.stroke();
  ctx.restore();
}
let hitTimer = null;

function showHitmarker(headshot, kill = false) {
  hitEl.style.opacity = 1;
  hitEl.className = (headshot ? 'headshot' : '') + (kill ? ' kill' : '');
  hitEl.id = 'hitmarker';
  clearTimeout(hitTimer);
  hitTimer = setTimeout(() => hitEl.style.opacity = 0, kill ? 220 : 120);
}

function killFeed(text) {
  const d = document.createElement('div');
  d.textContent = text;
  feedEl.prepend(d);
  while (feedEl.children.length > 3) feedEl.lastChild.remove();
  setTimeout(() => { if (d.parentNode) d.remove(); }, 5000);
}

function scorePopup(points) {
  const d = document.createElement('div');
  d.className = 'pop';
  d.textContent = `+${points}`;
  popupsEl.appendChild(d);
  setTimeout(() => d.remove(), 950);
}

/* ============================= shooting ============================= */
const raycaster = new THREE.Raycaster();
let score = 0, kills = 0, shotsFired = 0, lastShotAt = 0;
const FIRE_INTERVAL = 110; // ms between auto shots while FIRE is held

const RELOAD_MS = 1100;   // total reload time; reloadPose() phases divide it up

/* ============================= weapons ============================== */
// Three carried weapons, one def each: the HUD, the reload timer and
// the firing rules all read the ACTIVE weapon's def, and each weapon
// keeps its own magazine across swaps (weaponAmmo). Swapping takes
// the incoming weapon's swapMs (layer 4; SWAP_MS is the fallback —
// lower, flip at the midpoint, raise), locks firing, cancels
// ADS and cancels any reload in progress.
const WEAPON_DEFS = {
  rifle: {
    name: 'RIFLE', group: gun, flash, flashMat, flashLight,
    pos: GUN_POS, adsGunY: ADS_GUN_Y, adsDz: ADS_DZ, adsSpeed: ADS_SPEED, adsGx: ADS_GX, scoped: true,
    magSize: MAG_SIZE, fireInterval: FIRE_INTERVAL, reloadMs: RELOAD_MS,
    auto: true, damage: BODY_DAMAGE, headshotDamage: RIFLE_HEADSHOT_DAMAGE, moveMult: 1.0,
    recoil: 1, pitchKick: 0.012, reloadPitch: 1,
    swapMs: 430, swapDrop: 0.44, reloadDip: 1.0, reloadRoll: 1.0,   // layer 4: heaviest draw, standard reload
  },
  pistol: {
    name: 'PISTOL', group: pistolGun, flash: pistolFlash, flashMat: pistolFlashMat, flashLight: pistolFlashLight,
    pos: PISTOL_POS, adsGunY: PISTOL_ADS_GUN_Y, adsDz: PISTOL_ADS_DZ, adsSpeed: PISTOL_ADS_SPEED,
    magSize: PISTOL_MAG, fireInterval: PISTOL_FIRE_INTERVAL, reloadMs: PISTOL_RELOAD_MS,
    auto: false, damage: PISTOL_DAMAGE, headshotDamage: PISTOL_HEADSHOT_DAMAGE, moveMult: 1.05,
    recoil: 0.65, pitchKick: 0.009, reloadPitch: 1.35,
    swapMs: 310, swapDrop: 0.33, reloadDip: 0.8, reloadRoll: 0.7,   // layer 4: fastest, shallowest draw; tidy reload
  },
  smg: {
    name: 'MAC-10', group: smgGun, flash: smgFlash, flashMat: smgFlashMat, flashLight: smgFlashLight,
    pos: SMG_POS, adsGunY: SMG_ADS_GUN_Y, adsDz: SMG_ADS_DZ, adsSpeed: SMG_ADS_SPEED,
    magSize: SMG_MAG, fireInterval: SMG_FIRE_INTERVAL, reloadMs: SMG_RELOAD_MS,
    auto: true, damage: SMG_DAMAGE, headshotDamage: SMG_HEADSHOT_DAMAGE, moveMult: 1.08,
    recoil: 0.45, pitchKick: 0.006, reloadPitch: 1.5, spreadMult: 1.6,
    swapMs: 390, swapDrop: 0.40, reloadDip: 1.15, reloadRoll: 1.2,   // layer 4: mid draw; biggest reload (long mag)
  },
};
let activeWeapon = 'rifle';
const weaponAmmo = { rifle: MAG_SIZE, pistol: PISTOL_MAG, smg: SMG_MAG };
const curWeapon = () => WEAPON_DEFS[activeWeapon];
let switching = null;   // { t0, from, to, flipped } while a swap animates

const WEAPON_ORDER = ['rifle', 'smg', 'pistol'];   // T cycles this order; 1/2/3 jump straight to a slot
function startSwap(now, to) {
  if (switching) return;
  const dest = to || WEAPON_ORDER[(WEAPON_ORDER.indexOf(activeWeapon) + 1) % WEAPON_ORDER.length];
  if (dest === activeWeapon || !WEAPON_DEFS[dest]) return;
  // Layer 4: the swap runs on the INCOMING weapon's draw weight
  // (its swapMs), so holstering for a pistol feels snappier than
  // hauling the rifle up. SWAP_MS stays as the fallback.
  switching = { t0: now, from: activeWeapon, to: dest, flipped: false, dur: WEAPON_DEFS[dest].swapMs || SWAP_MS };
  inspecting = null;
  player.reloading = false;   // swapping holsters the reload too
  AudioSys.clack();   // mechanical draw clack (the square blips read goofy)
}

function startReload(now) {
  const def = curWeapon();
  if (player.reloading || switching || weaponAmmo[activeWeapon] >= def.magSize) return;
  inspecting = null;
  player.reloading = true;
  player.reloadStart = now;
  player.reloadEnd = now + def.reloadMs;
  player.reloadWeapon = activeWeapon;
  AudioSys.reload(def.reloadPitch, def.reloadMs, activeWeapon);
}

function shoot(now) {
  if (player.reloading || switching || cineMode || cineOutro) return;   // firing is locked during both (and in cutscenes + the hand-off dive)
  const def = curWeapon();
  if (weaponAmmo[activeWeapon] <= 0) {
    // Dry fire: the click plays... and pulling the trigger on an
    // empty mag starts the reload (standard shooter behaviour).
    AudioSys.empty();
    lastShotAt = now;
    startReload(now);
    return;
  }
  weaponAmmo[activeWeapon]--;
  shotsFired++;
  lastShotAt = now;
  AudioSys.shoot(activeWeapon);

  // Recoil + muzzle flash + an ejected casing (active weapon's parts)
  // Recoil split (realism pass 2): a fraction of the kick STAYS in the
  // aim (you still have to pull down on a long spray); the rest is
  // camKick, which the camera recovers from once you stop firing —
  // before, 100% stayed and a mag-dump walked your aim to the sky.
  player.recoil = def.recoil;
  player.pitch += def.pitchKick * RECOIL_KEEP;
  player.camKick = Math.min(CAMKICK_MAX, player.camKick + def.pitchKick * (1 - RECOIL_KEEP));
  player.camKickYaw = Math.max(-CAMKICK_MAX / 2, Math.min(CAMKICK_MAX / 2,
    player.camKickYaw + (Math.random() * 2 - 1) * RECOIL_YAW));
  def.flashMat.opacity = 0.95;
  def.flash.rotation.z = Math.random() * Math.PI;
  def.flashLight.intensity = FLASH_MIN + Math.random() * (FLASH_MAX - FLASH_MIN);
  const fm = def.flashMat, fl = def.flashLight;
  setTimeout(() => { fm.opacity = 0; fl.intensity = 0; }, 45);
  spawnCasing();

  // Hitscan from camera centre, widened by hip-fire spread: the
  // base cone (HIP_SPREAD_RAD) scaled by the eased sprint
  // multiplier, collapsing to zero as ADS takes over. The random
  // offset is applied in NDC space (tan-corrected) so the cone is
  // a true angle at any FOV.
  const spreadRad = HIP_SPREAD_RAD * (def.spreadMult || 1) * move.spreadMult * (1 - adsBlend);
  const ndc = { x: 0, y: 0 };
  if (spreadRad > 0.0005) {
    const ang = Math.random() * Math.PI * 2;
    const rad = Math.sqrt(Math.random()) * spreadRad;   // uniform over the disc
    const tanV = Math.tan(THREE.MathUtils.degToRad(camera.fov * 0.5));
    ndc.x = Math.cos(ang) * rad / (tanV * camera.aspect);
    ndc.y = Math.sin(ang) * rad / tanV;
  }
  raycaster.setFromCamera(ndc, camera);
  raycaster.far = 120;
  const hits = raycaster.intersectObjects(shootables, false);

  // Tracer from the muzzle to wherever the bullet ended up.
  def.flash.getWorldPosition(_v1);
  if (hits.length) _v2.copy(hits[0].point); else raycaster.ray.at(80, _v2);
  spawnTracer(_v1, _v2);
  // Layer 15: gun smoke — a heat-tracked wisp curls off the muzzle
  // and drifts on the wind (replaces the old one-shot grey burst
  // that died in half a second). _v1 is the muzzle world position.
  notePlayerGunSmoke(now);
  // Layer 5: SUPPRESSION — rounds cracking past a soldier (or
  // chewing the wall beside him) pile pressure on him even when
  // they miss. The directly-hit bot is charged in applyBotHit.
  {
    const hitBot = hits.length ? hits[0].object.userData.bot : null;
    for (const b of bots) {
      if (!b.alive || !b.active || b === hitBot) continue;
      const bp = b.group.position;
      const d = segPointDist(bp.x, bp.y + 1.1, bp.z, _v1.x, _v1.y, _v1.z, _v2.x, _v2.y, _v2.z);
      if (d < SUPPRESS_NEAR) addSuppression(b, SUPPRESS_PER_SHOT * (1 - 0.5 * d / SUPPRESS_NEAR), now);
    }
  }
  if (!hits.length) return;

  const hit = hits[0];
  // The hit point + which way the surface faces there.
  const normal = hit.face
    ? hit.face.normal.clone().transformDirection(hit.object.matrixWorld)
    : new THREE.Vector3(0, 1, 0);
  const bot = hit.object.userData.bot;
  if (bot) {
    // Soldier hit (realism pass 2): a living soldier takes a dark red
    // impact puff — the old orange sparks read arcade. A corpse just
    // puffs dust. No decals on bodies either way.
    if (bot.alive) spawnBurst(hit.point, normal, 0x7a2018, 1.5, 0.34, 3, 0.17);
    else spawnBurst(hit.point, normal, 0xb8a888, 2.4, 0.38, 6, 0.11);
    if (!bot.alive) return;
    // Headshots are measured, not tagged: a hit in the top ~14% of
    // the soldier's height counts as a head hit (soldiers are skinned
    // meshes now, there are no separate head parts to tag).
    const headshot = (hit.point.y - bot.group.position.y) > bot.height * 0.86;
    // Shot direction (ground plane) for the stagger nudge in applyBotHit.
    const _rd = raycaster.ray.direction, _rh = Math.hypot(_rd.x, _rd.z) || 1;
    applyBotHit(bot, headshot ? def.headshotDamage : def.damage, headshot, now, undefined, _rd.x / _rh, _rd.z / _rh);
  } else if (hit.object.userData.target) {
    // Target Practice disc: ring-scored, tips over, respawns.
    hitPracticeTarget(hit.object.userData.target, hit.point, now);
    spawnBurst(hit.point, normal, 0xd8b25c, 1.2, 0.3, 4);
  } else if (hit.object.userData.glassPane) {
    // Glass pane: shatters in one hit (player bullets only — bot
    // fire is dice-based and never touches this path).
    shatterGlass(hit.object.userData.glassPane, hit.point, normal);
  } else if (hit.object.userData.crate) {
    // Breakable crate: takes weapon damage like anything else;
    // destruction removes its collider (see damageCrate). Layer 8:
    // the per-hit answer is the WOOD impact profile (splinters +
    // warm dust + splinter-fan decal); the break burst still fires
    // inside damageCrate when the crate actually gives way.
    damageCrate(hit.object.userData.crate, def.damage, hit.point, normal);
    spawnImpactFX(hit.point, normal, 'wood', raycaster.ray.direction, now, hit.distance);
  } else {
    // World hit — layer 8: the surface answers in its OWN material.
    // surfaceKindFor reads the identity the hit already carries
    // (tag / PBR set / MAT instance / metalness); spawnImpactFX
    // plays that kind's chips, dust, decal art and sound — stone
    // chips pale, wood splinters, steel sparks (+ a ricochet streak
    // at a grazing angle), dirt puffs soft and low.
    spawnImpactFX(hit.point, normal, surfaceKindFor(hit, normal), raycaster.ray.direction, now, hit.distance);
  }
}

// Shared bot-damage bookkeeping for bullets AND melee: red flash,
// flinch, hitmarker, kill feed, score. feedText overrides the
// kill message (melee uses it).
function applyBotHit(bot, dmg, headshot, now, feedText, dirX = 0, dirZ = 0) {
  bot.hp -= dmg;
  bot.flashUntil = now + 70;
  for (const m of bot.mats) if (m.emissive) m.emissive.setRGB(0.55, 0.08, 0.08);
  AudioSys.hit(headshot);
  if (bot.hp <= 0) {
    hitStopUntil = Math.max(hitStopUntil, now + (headshot ? HITSTOP_HEADSHOT_MS : HITSTOP_KILL_MS));
    kills++;
    const points = bot.scoreValue + (headshot ? 50 : 0);
    score += points;
    bot.alive = false;
    bot.deathStart = now;
    playDeath(bot, headshot, dirX, dirZ);   // layer 3: the fall matches the kill
    dropBotRifle(bot);   // layer 16: his rifle leaves his hands and hits the ground
    bot.respawnAt = now + BOT_RESPAWN_MS;
    // Layer 5: WITNESSES react — a soldier who watches a squadmate
    // drop nearby startles (a beat of the hit clip) and takes a
    // suppression spike; about half of those who can, break for
    // cover. Deaths now change the fight around them.
    for (const w of bots) {
      if (w === bot || !w.alive || !w.active) continue;
      const wp = w.group.position, vp = bot.group.position;
      if (Math.hypot(wp.x - vp.x, wp.z - vp.z) > MORALE_RADIUS) continue;
      if (now >= w.hitUntil) w.hitUntil = now + 140;
      addSuppression(w, MORALE_SUPPRESS, now);
      if (Math.random() < 0.5) trySeekCover(w, now);
    }
    showHitmarker(headshot, true);
    scorePopup(points);
    AudioSys.kill();
    killFeed(feedText || (headshot ? `💥 HEADSHOT — ${bot.name} down` : `✖ ${bot.name} eliminated`));
  } else {
    // Flinch freeze (headshots stagger longer) + a physical nudge
    // along the shot direction, so hits visibly MOVE the soldier —
    // before, only the animation clip reacted. (realism pass 2)
    // Layer 3: every hit re-rolls its flinch clip and varies its
    // freeze + stagger, so the same soldier never reacts identically
    // twice in a row.
    rerollClip(bot, 'hit');
    bot.hitUntil = now + (headshot
      ? FLINCH_HEAD_MIN + Math.random() * FLINCH_HEAD_VAR
      : FLINCH_BODY_MIN + Math.random() * FLINCH_BODY_VAR);
    if (dirX || dirZ) {
      const s = (headshot ? STAGGER_HEAD : STAGGER_BODY) * (1 - STAGGER_VAR / 2 + Math.random() * STAGGER_VAR);
      bot.group.position.x += dirX * s;
      bot.group.position.z += dirZ * s;
    }
    // Layer 5: being hit is itself suppressing, and a HURT soldier
    // (below his role's nerve threshold) with a wall nearby breaks
    // for it instead of trading shots in the open until he drops.
    // Holders break early, rushers late — temperament, not a switch.
    addSuppression(bot, SUPPRESS_HIT_ADD, now);
    const nerve = bot.role === 'hold' ? 0.6 : bot.role === 'flank' ? 0.45 : 0.3;
    if (bot.hp < bot.maxHp * nerve && bot.state !== 'cover' && bot.state !== 'holdcover') {
      trySeekCover(bot, now);
    }
    showHitmarker(headshot);
  }
}

/* ============================== melee =============================== */
let meleeSwing = null;   // { t0, hitDone } while the knife is out
let meleeReadyAt = 0;

function startMelee(now) {
  if (meleeSwing || now < meleeReadyAt) return;
  inspecting = null;
  meleeSwing = { t0: now, hitDone: false };
  meleeReadyAt = now + MELEE_COOLDOWN_MS;
  knife.visible = true;
  AudioSys.whoosh();
}

// The hit lands mid-swing: EVERY living bot inside MELEE_RANGE and
// the ~60° frontal cone takes MELEE_DAMAGE. Whiffing is fine — the
// swing animation and whoosh already played either way.
function meleeHitCheck(now) {
  const fx = -Math.sin(player.yaw), fz = -Math.cos(player.yaw);   // camera forward, ground plane
  for (const bot of bots) {
    if (!bot.alive) continue;
    const dx = bot.group.position.x - player.pos.x;
    const dz = bot.group.position.z - player.pos.z;
    const dist = Math.hypot(dx, dz);
    if (dist > MELEE_RANGE || dist < 0.001) continue;
    if ((dx * fx + dz * fz) / dist < MELEE_CONE_COS) continue;
    applyBotHit(bot, MELEE_DAMAGE, false, now, `🔪 ${bot.name} knifed`);
  }
}

// Knife pose across the swing (t = 0..1): the blade starts low-right,
// carves a fast arc across the lower screen, then drops away. `dip`
// is the gun's duck envelope — the carried weapon drops down-left
// out of the knife's path for the same beat.
function meleePose(t) {
  const arc = easeInOut(segT(t, 0, 0.55)) * (1 - easeInOut(segT(t, 0.62, 1)));
  return {
    kx: 0.36 - 0.62 * arc,
    ky: -0.34 + 0.13 * arc,
    kz: -0.52,
    krz: 0.7 - 2.5 * arc,
    kry: -0.35 + 0.5 * arc,
    dip: Math.sin(Math.min(1, t * 1.12) * Math.PI),
  };
}

/* ====================== reload animation (posed) ==================== */
// No animation files exist for the downloaded rifle, so the reload is
// POSED IN CODE: reloadPose(t) takes t = 0..1 across the reload and
// returns offsets that the frame loop adds ON TOP of the normal
// bob/sway/recoil transform. Four phases:
//   0.00–0.25  gun dips down + rolls (rotZ) as the hand leaves the grip
//   0.25–0.45  the spent mag drops out of the well and fades
//   0.55–0.75  a fresh mag rises into the well
//   0.85–1.00  charge jerk (gun snaps back a touch) and settle
// The dip is an ENVELOPE: up by 0.25, held through the mag work, back
// to neutral by 0.92 so the charge jerk reads as its own beat.
const clamp01 = v => Math.max(0, Math.min(1, v));
const segT = (t, a, b) => clamp01((t - a) / (b - a));          // progress inside one phase
const easeInOut = t => t * t * (3 - 2 * t);                    // smoothstep
const NEUTRAL_POSE = { dy: 0, dz: 0, drx: 0, drz: 0, magVisible: false, magY: 0, magOpacity: 0 };

function reloadPose(t) {
  const dip = easeInOut(segT(t, 0, 0.25)) * (1 - easeInOut(segT(t, 0.75, 0.92)));
  const jerk = Math.sin(segT(t, 0.85, 1) * Math.PI);           // 0 → 1 → 0 pulse
  const pose = {
    dy: -0.12 * dip,
    dz: 0.03 * jerk,
    drx: 0.10 * dip,
    drz: -0.5 * dip,
    magVisible: false, magY: 0, magOpacity: 0,
  };
  if (t >= 0.25 && t < 0.45) {          // spent mag: drops + fades out
    const p = segT(t, 0.25, 0.45);
    pose.magVisible = true;
    pose.magY = -0.24 * p * p;
    pose.magOpacity = 1 - segT(t, 0.36, 0.45);
  } else if (t >= 0.55 && t < 0.75) {   // fresh mag: fades in low, rises home
    const p = segT(t, 0.55, 0.75);
    pose.magVisible = true;
    pose.magY = -0.24 * (1 - p) * (1 - p);
    pose.magOpacity = Math.min(1, segT(t, 0.55, 0.62) + p);
  }
  return pose;
}

/* ====================== weapon inspect (posed) ====================== */
// I (keyboard) or the phone INSPECT button: the classic shooter
// flourish — the gun comes up to centre, rolls to show its side, tips
// to show the top, then settles back. Pure pose, composed ON TOP of
// the hip transform exactly like reloadPose: inspectPose(t) returns
// additive offsets and an envelope, so bob/sway keep working under it.
// It changes NO gameplay numbers; firing, reloading, swapping or
// knifing cancels it instantly (each start* clears `inspecting`, and
// a trigger press drops it before shoot() runs).
const INSPECT_MS = 2400;          // full flourish duration
const INSPECT_ROLL = -0.85;       // rotZ at the side-show beat (rad)
const INSPECT_YAW = 0.55;         // rotY at the side-show beat (rad)
const INSPECT_TIP = 0.30;         // rotX at the top-show beat (rad)
const INSPECT_LIFT = 0.045;       // gun rises this much at centre (m)
const INSPECT_IN = -0.10;         // gun pulls this much toward camera (z, m)
let inspecting = null;            // { t0 } while the flourish plays

function inspectPose(t) {
  const env = easeInOut(segT(t, 0, 0.16)) * (1 - easeInOut(segT(t, 0.84, 1)));
  const side = Math.sin(segT(t, 0.16, 0.52) * Math.PI);        // roll out and back
  const top = Math.sin(segT(t, 0.52, 0.84) * Math.PI);         // then tip forward
  return {
    env,
    dx: -0.09 * env,                                           // toward screen centre
    dy: INSPECT_LIFT * env,
    dz: INSPECT_IN * env,
    drx: INSPECT_TIP * top * env,
    dry: INSPECT_YAW * side * env,
    drz: INSPECT_ROLL * side * env,
  };
}
const NEUTRAL_INSPECT = { env: 0, dx: 0, dy: 0, dz: 0, drx: 0, dry: 0, drz: 0 };

/* ====================== idle breathing sway (posed) ====================== */
// The last piece of viewmodel life (realism gap #3): when the player
// stands still, the gun is never truly still — it rises and settles
// on a slow breath cycle, with a faint second harmonic so it reads
// organic rather than metronomic. Pure pose, composed additively
// like reload/inspect: breathPose(now, weight) returns small offsets
// and the caller scales the weight — full at a standstill, fading
// out as movement bob takes over (1 - bobAmt), steadier under ADS
// (x0.25), and off while inspecting or sprint-carrying. It changes
// NO gameplay numbers: the crosshair and raycast never move, only
// the gun model does.
const BREATHE_PERIOD_MS = 3800;   // one full breath cycle (~16/min, resting)
const BREATHE_RISE = 0.006;       // vertical rise at inhale peak (m)
const BREATHE_DRIFT = 0.003;      // lateral drift at inhale peak (m)
const BREATHE_ROLL = 0.008;       // roll at inhale peak (rad)
const NEUTRAL_BREATH = { dx: 0, dy: 0, drz: 0 };

function breathPose(now, weight) {
  if (weight <= 0.003) return NEUTRAL_BREATH;
  const ph = (now % BREATHE_PERIOD_MS) / BREATHE_PERIOD_MS * Math.PI * 2;
  const lift = Math.sin(ph);                                   // -1..1 inhale/exhale
  const roll = Math.sin(ph) * 0.7 + Math.sin(ph * 2 + 1.3) * 0.3;  // organic wobble
  return {
    dx: BREATHE_DRIFT * lift * weight,
    dy: BREATHE_RISE * lift * weight,
    drz: BREATHE_ROLL * roll * weight,
  };
}

function startInspect(now) {
  if (inspecting || player.reloading || switching || meleeSwing || cineMode || cineOutro) return;
  inspecting = { t0: now };
  adsToggle = false;   // inspecting and scoping never overlap
  AudioSys.clack();
}

/* ============================ STORY MODE — MISSION ENGINE ============================
   Story mode = the temple played as a mission: no round timer, no bot
   respawn, scripted steps. Step types: say (subtitle lines), reach
   (walk to a point), waves (scripted bot waves), extract (hold the
   car ring). Training keeps the arena rules untouched. */
let storyMode = false;
let mission = null;
const subQueue = [];
let subCurrent = null, subUntil = 0;

function say(who, text, ms) { subQueue.push({ who, text, ms: ms || 3600 }); }
function hideSub() { const s = el('subtitle'); if (s) s.style.display = 'none'; subCurrent = null; }
/* Subtitle pacing (layer 12): a line stays up for its authored time
   OR long enough to actually read it, whichever is longer — cuts and
   camera moves key off subCurrent.dur, so a rushed line can no
   longer yank the scene forward. */
const SUB_READ_BASE_MS = 1400, SUB_READ_PER_CHAR = 38, SUB_MAX_MS = 9000, SUB_GAP_MS = 350;
function tickSubs(now) {
  if (!subCurrent && subQueue.length && now >= subUntil) {
    subCurrent = subQueue.shift();
    const s = el('subtitle');
    if (s) { s.innerHTML = '<span class="sub-who">' + subCurrent.who + '</span>' + subCurrent.text; s.style.display = 'block'; }
    subCurrent.dur = Math.min(SUB_MAX_MS, Math.max(subCurrent.ms || 3600,
      SUB_READ_BASE_MS + subCurrent.text.length * SUB_READ_PER_CHAR));
    subCurrent.t0 = now;
    subUntil = now + subCurrent.dur;
  }
  if (subCurrent && now >= subUntil) {
    subCurrent = null;
    const s = el('subtitle'); if (s) s.style.display = 'none';
    subUntil = now + SUB_GAP_MS;
  }
}
function subsIdle(now) { return !subCurrent && !subQueue.length && now >= subUntil; }

function setObjective(txt) {
  const o = el('objective'); if (!o) return;
  if (txt) { o.textContent = txt; o.style.display = 'block'; } else o.style.display = 'none';
}

/* The Prologue script — temple-map coordinates. */
function prologueSteps() {
  return [
    { type: 'say', lines: [
      ['HANDLER — RADIO', "Keeper. Vehicle on the south road, moving fast. That's him.", 4200],
      ['HANDLER — RADIO', "Vane's burned. The syndicate is right behind him — and he's got the girl with him.", 4600],
      ['HANDLER — RADIO', 'Get to the shrine terrace. Eyes on the gate. Move.', 3800],
    ]},
    { type: 'reach', x: 0, z: -6, r: 3.6, text: 'REACH THE SHRINE TERRACE' },
    { type: 'say', ringText: 'MEET VANE AT THE SHRINE', cine: { ring: [0, -7.8], face: [1.6, -10.6], cam: [-3.9, 6.6, -4.6], look: [0.9, 5.1, -9.4], shots: [
      // Vane's plea: medium two-shot on Vane + Samara, slow push-in.
      { cam: [-2.6, 6.2, -6.4], look: [1.9, 5.3, -10.4], to: [-1.7, 6.0, -7.6], drift: 0.4 },
      // Handler on the radio: cut away to the gate — the threat he's naming.
      { cam: [3.6, 6.3, -7.4], look: [0.0, 3.4, 8.0], drift: 0 },
    ] }, lines: [
      ['VANE', 'Sanctuary! Please — we need sanctuary!', 3400],
      ['HANDLER — RADIO', 'He made it. Now keep him alive. Hostiles coming over the walls — weapons free.', 4400],
    ]},
    { type: 'waves', counts: [2, 2, 2], text: 'DEFEND THE PLAZA' },
    { type: 'say', ringText: 'JOIN THEM AT THE CAR', cine: { ring: [17.2, -3.0], face: [18.4, -5.2], cam: [14.6, 1.9, -0.6], look: [18.2, 1.0, -5.0], shots: [
      // Handler's order: wide on the car + group, easing in.
      { cam: [14.2, 2.1, -0.2], look: [18.4, 1.0, -4.9], to: [15.2, 1.9, -1.2], drift: 0 },
      // "Take care of her." — the line that matters gets the close-up (handheld).
      { cam: [16.9, 1.55, -3.9], look: [18.15, 1.5, -5.45], drift: 1 },
    ] }, lines: [
      ['HANDLER — RADIO', "That's the last of them. Keeper — get them to the car. NOW.", 4000],
      ['VANE', 'Take care of her. You have to. Please.', 3600],
    ]},
    { type: 'extract', x: 19.5, z: -1.5, r: 2.8, holdMs: 4000, text: 'GET TO THE CAR' },
  ];
}

function startMission() {
  mission = { steps: prologueSteps(), idx: -1, wave: 0, waitUntil: 0, holdT: 0 };
  showTitleCard('Prologue', 'The Temple', 2600);   // MW stamp: chapter + place, nothing invented
  advanceStep(performance.now());
}
function advanceStep(now) {
  mission.idx++;
  const st = mission.steps[mission.idx];
  mission.waitUntil = 0;
  mission.cineEndAt = 0;
  if (!st) { completeMission(); return; }
  if (st.type === 'say') {
    if (st.cine) {
      mission.phase = 'ring';
      showCineRing(st.cine);
      setObjective(st.ringText || 'STEP INTO THE LIGHT');
      setLetterbox(false);
    } else {
      mission.phase = 'talk';
      setLetterbox(true);
      for (const L of st.lines) say(L[0], L[1], L[2]);
      setObjective('');
    }
  } else setLetterbox(false);
  if (st.type === 'reach') setObjective(st.text);
  if (st.type === 'waves') { mission.wave = 0; spawnStoryWave(); }
  if (st.type === 'extract') { mission.holdT = 0; setObjective(st.text); }
  // NPC staging beats: Vane + Samara appear at the terrace for the
  // arrival lines, shelter at the shrine door during the fight, and
  // wait by the car for the extraction.
  if (st.type === 'say' && mission.idx === 2) npcPlace('terrace');
  if (st.type === 'waves') npcPlace('shelter');
  if (st.type === 'say' && mission.idx === 4) npcPlace('car');
}
function spawnStoryWave() {
  const st = mission.steps[mission.idx];
  const n = st.counts[mission.wave];
  let spawned = 0;
  for (const b of bots) {
    if (spawned >= n) break;
    if (!b.active) { resetBot(b); spawned++; }
  }
  setObjective(st.text + ' — WAVE ' + (mission.wave + 1) + '/' + st.counts.length);
}
function tickMission(now, dt) {
  if (!mission) startMission();
  ensureNPCs();
  for (const mx of npcMixers) mx.update(dt);
  tickNpcAnims(now);   // layer 3: cast idles re-roll on human timescales
  if (npcGroup && npcGroup.visible) {
    if (cineMode && driverBody && driverBody.visible) {
      // Scene blocking (layer 12): in a cutscene the cast plays to
      // the Driver's body, not the free-roam camera — Vane pleads to
      // HIM, Samara watches Vane.
      turnToward(npcVane, driverBody.position.x, driverBody.position.z, dt, 1.8);
      if (npcVane) turnToward(npcSamara, npcVane.position.x, npcVane.position.z, dt, 1.8);
    } else if (!cineMode) {
      turnToward(npcVane, player.pos.x, player.pos.z, dt, 2.4);
      if (npcVane) turnToward(npcSamara, npcVane.position.x, npcVane.position.z, dt, 2.4);
    }
  }
  tickSubs(now);
  const st = mission.steps[mission.idx];
  if (!st) return;
  if (st.type === 'say') {
    if (mission.phase === 'ring') {
      pulseCineRing(now);
      const rd = Math.hypot(player.pos.x - st.cine.ring[0], player.pos.z - st.cine.ring[1]);
      if (rd < 1.5) startCine(st);
      return;
    }
    if (subsIdle(now)) {
      if (mission.phase === 'cine') {
        // Silence rule (layer 12): the last line hangs in quiet for a
        // beat before the camera hands control back — no instant cut
        // on the final word.
        if (!mission.cineEndAt) mission.cineEndAt = now + CINE_TAIL_MS;
        if (now >= mission.cineEndAt) { endCine(); advanceStep(now); }
      } else advanceStep(now);
    }
    return;
  }
  if (st.type === 'reach') {
    const d = Math.hypot(player.pos.x - st.x, player.pos.z - st.z);
    setObjective(st.text + ' — ' + Math.max(0, Math.round(d)) + 'm');
    if (d <= st.r) advanceStep(now);
    return;
  }
  if (st.type === 'waves') {
    const aliveNow = bots.reduce((n, b) => n + (b.active && b.alive ? 1 : 0), 0);
    if (aliveNow === 0) {
      if (!mission.waitUntil) {
        mission.waitUntil = now + 1600;
        say('HANDLER — RADIO', mission.wave + 1 < st.counts.length ? 'Wave down. More coming — reload.' : 'Plaza clear.', 2200);
      }
      if (now >= mission.waitUntil) {
        mission.waitUntil = 0;
        mission.wave++;
        if (mission.wave >= st.counts.length) advanceStep(now); else spawnStoryWave();
      }
    }
    return;
  }
  if (st.type === 'extract') {
    const d = Math.hypot(player.pos.x - st.x, player.pos.z - st.z);
    if (d <= st.r) {
      mission.holdT += dt * 1000;
      setObjective('EXTRACTION — ' + Math.max(0, Math.ceil((st.holdMs - mission.holdT) / 1000)) + 's');
      if (mission.holdT >= st.holdMs) advanceStep(now);
    } else {
      mission.holdT = Math.max(0, mission.holdT - dt * 500);
      setObjective(st.text + ' — ' + Math.max(0, Math.round(d)) + 'm');
    }
    return;
  }
}
function completeMission() {
  gameState = 'ended';
  running = false;
  AudioSys.ambStop();
  if (document.pointerLockElement) document.exitPointerLock();
  setObjective(''); hideSub(); setLetterbox(true);
  const title = el('end-title');
  if (title) title.textContent = 'PROLOGUE COMPLETE';
  el('end-stats').innerHTML =
    'SCORE&nbsp;&nbsp;<b>' + score + '</b><br>KILLS&nbsp;&nbsp;<b>' + kills + '</b><br><br>' +
    '<span style="color:#ffd54f;letter-spacing:3px">NEXT — CHAPTER 1 · THE DESERT</span>';
  el('end-overlay').style.display = 'flex';
  mission = null;
}

/* ============================ OUT OF BOUNDS (temple) ============================
   The valley is open: stray past the play bounds and a 10-second
   countdown starts. Make it back inside or the run ends. */
const OOB_LIM = 58, OOB_SECONDS = 10;
let oobT = 0;
function tickOOB(now, dt) {
  const out = Math.abs(player.pos.x) > OOB_LIM || Math.abs(player.pos.z) > OOB_LIM;
  const o = el('oob'), vig = el('oobvig');
  if (!out) { oobT = 0; if (o) o.style.display = 'none'; if (vig) vig.style.opacity = '0'; return; }
  oobT += dt;
  if (o) { o.textContent = '⚠ RETURN TO COMBAT — ' + Math.max(0, Math.ceil(OOB_SECONDS - oobT)); o.style.display = 'block'; }
  if (vig) vig.style.opacity = String(Math.min(1, 0.3 + (oobT / OOB_SECONDS) * 0.75));
  if (oobT >= OOB_SECONDS) {
    oobT = 0;
    if (vig) vig.style.opacity = '0';
    endGame('death');
    const t = el('end-title'); if (t) t.textContent = 'YOU LEFT THE COMBAT AREA';
  }
}
/* ---- World life tick (Layer 7): one accumulated clock drives
   cloth, flora and dust motes. Runs inside tickAmbient on Temple
   and straight from frame() on Training (motes only there — the
   cloth and flora are Temple dressing). No per-frame allocations:
   mote positions write into pre-allocated buffers. ---- */
let lifeT = 0;
function tickWorldLife(dt) {
  lifeT += dt;
  const w = lifeT * LIFE_WIND_HZ * Math.PI * 2;
  if (currentMap === 'temple') {
    for (const s of swayCloth) {
      // Two crossed sines = a gust pattern, not a metronome.
      const g = Math.sin(w + s.ph) * 0.7 + Math.sin(w * 0.37 + s.ph * 1.3) * 0.5;
      s.m.rotation.x = s.baseRX + g * s.amp;
      s.m.rotation.z = s.baseRZ + Math.cos(w * 0.83 + s.ph) * s.amp * 0.45;
    }
    for (const f of swayFlora) {
      f.o.rotation.z = Math.sin(w * 1.35 + f.ph) * f.amp;
      f.o.rotation.x = Math.cos(w * 1.12 + f.ph * 1.4) * f.amp * 0.6;
    }
    // Layer 18: firelight drive — the Layer 10 menu glow's two-sine
    // flicker recipe on this same clock, per-light phase. The
    // quality ladder picks the mode: 2 flicker · 1 steady · 0 off.
    for (const f of fireLights) {
      if (qualityFireMode === 0) { if (f.l.intensity !== 0) f.l.intensity = 0; }
      else if (qualityFireMode === 1) { if (f.l.intensity !== f.base) f.l.intensity = f.base; }
      else {
        const fl = (0.7 * Math.sin(lifeT * 11 + f.ph) + 0.45 * Math.sin(lifeT * 23 + f.ph * 1.7)) / 1.15;
        f.l.intensity = f.base * (1 + FIRE_FLICK_AMP * fl);
      }
    }
  }
  if (!motesBuilt) buildMotes();
  for (const c of moteClouds) {
    if (c.mapId !== currentMap) continue;
    const arr = c.pts.geometry.attributes.position.array;
    for (let i = 0; i < c.n; i++) {
      const ph = c.ph[i], j = i * 3;
      arr[j] = c.base[j] + Math.sin(lifeT * 0.10 + ph) * 0.55 + Math.sin(lifeT * 0.041 + ph * 1.7) * 0.85;
      arr[j + 1] = c.base[j + 1] + Math.sin(lifeT * 0.15 + ph * 2.3) * 0.26;
      arr[j + 2] = c.base[j + 2] + Math.cos(lifeT * 0.08 + ph * 1.1) * 0.55;
    }
    c.pts.geometry.attributes.position.needsUpdate = true;
  }
}
let ambientRippleT = 2;   // layer 7: seconds between unattended water rings
function tickAmbient(dt) {
  tickWorldLife(dt);
  // Layer 7: the water lives even when nobody is wading — fountain
  // drips and pool insects raise a ring every couple of seconds.
  ambientRippleT -= dt;
  if (ambientRippleT <= 0) {
    ambientRippleT = 1.4 + Math.random() * 1.3;
    if (Math.random() < 0.5) spawnRipple((Math.random() * 2 - 1) * 1.2, 4 + Math.random() * 5.5, 0.19);   // pool
    else spawnRipple((Math.random() * 2 - 1) * 0.9, 13 + (Math.random() * 2 - 1) * 0.9, 0.9);              // fountain basin
  }
  for (const c of templeClouds) { c.position.x += c.userData.v * dt; if (c.position.x > 250) c.position.x = -250; }
  RIPPLE_NOR.offset.x += dt * 0.014;
  RIPPLE_NOR.offset.y += dt * 0.009;
  const feetY = player.pos.y - EYE;
  const inPool = Math.abs(player.pos.x) < 1.9 && player.pos.z > 2.2 && player.pos.z < 10.8 && feetY < 0.5;
  const inFountain = Math.hypot(player.pos.x, player.pos.z - 13) < 2.0 && feetY > 0.4 && feetY < 1.6;
  if (inPool || inFountain) {
    if (!lastRipplePos || Math.hypot(player.pos.x - lastRipplePos.x, player.pos.z - lastRipplePos.z) > 0.4) {
      spawnRipple(player.pos.x, player.pos.z, inPool ? 0.19 : 0.9);
      lastRipplePos = { x: player.pos.x, z: player.pos.z };
    }
  }
  for (let i = waterRipples.length - 1; i >= 0; i--) {
    const r = waterRipples[i];
    r.t += dt;
    const k = r.t / 0.9;
    r.m.scale.setScalar(1 + k * 2.6);
    r.m.material.opacity = 0.5 * (1 - k);
    if (k >= 1) { scene.remove(r.m); r.m.material.dispose(); waterRipples.splice(i, 1); }
  }
}

/* ============================ NPCs — VANE + SAMARA ============================
   Stand-in bodies cloned from the troop templates (warm tint for
   Vane, kid-scale for Samara) until Shravan's Mixamo cast lands —
   Swat / The Boss / Remy / Girlscout swap into these exact slots. */
let npcGroup = null, npcVane = null, npcSamara = null;
const npcMixers = [];
const npcAnimState = [];   // layer 3: { mixer, act, tag, nextRoll } per cast figure
/* ---- The real cast (Mixamo characters, same skeleton as the
   soldiers, so the pooled clips drive them). Until they land — or if
   a file fails — the SWAT stand-ins hold the roles. ---- */
let castState = 'loading';
const castRoots = {};
{
  const jobs = [['vane', 'assets/packs/mixamo/cast/remy.fbx'], ['samara', 'assets/packs/mixamo/cast/girlscout.fbx'], ['boss', 'assets/packs/mixamo/cast/james.fbx']];
  let settled = 0;
  for (const [key, url] of jobs) {
    new FBXLoader().load(url, obj => {
      downscaleBigTextures(obj);
      const h = new THREE.Box3().setFromObject(obj).getSize(new THREE.Vector3()).y || 180;
      castRoots[key] = { root: obj, h };
      if (++settled === jobs.length) { castState = 'ready'; console.log('[cast] settled:', Object.keys(castRoots).join(', ')); }
    }, undefined, () => {
      console.warn('[cast] failed to load', url);
      if (++settled === jobs.length) castState = Object.keys(castRoots).length ? 'ready' : 'failed';
    });
  }
}
// The cast's calm-idle pool: standing idles only — no crouch, aim
// or weapon-named clips (Vane arrives unarmed; a rifle idle on him
// reads wrong).
function calmIdlePool() {
  const allIdle = soldierPools.idle || [];
  const calm = allIdle.filter(c => { const n = (c.name || '').toLowerCase(); return !n.includes('crouch') && !n.includes('aim') && !n.includes('rifle') && !n.includes('pistol') && !n.includes('gun'); });
  return calm.length ? calm : allIdle;
}
// Start a cast figure on a calm idle: its OWN clip, a random start
// offset and a slightly different speed — two bodies in sync read
// as robots (playtest). Registers the figure for idle re-rolls.
function startNpcIdle(mixer, tag) {
  const pool = calmIdlePool();
  if (!pool.length) return;
  const clip = pool[npcAnimState.length % pool.length];
  const act = mixer.clipAction(clip);
  act.time = Math.random() * (clip.duration || 2);
  act.timeScale = 0.92 + Math.random() * 0.16;
  act.play();
  const iv = NPC_ROLL_MS[tag] || NPC_ROLL_MS.npc;
  npcAnimState.push({ mixer, act, tag, nextRoll: performance.now() + iv[0] + Math.random() * iv[1] });
}
// Layer 3: cast members don't loop one idle forever — each re-rolls
// to a DIFFERENT calm idle on a human timescale (Vane slow and
// heavy, Samara fidgety), crossfaded so the swap never pops.
function tickNpcAnims(now) {
  const pool = calmIdlePool();
  if (pool.length < 2) return;
  for (const st of npcAnimState) {
    if (now < st.nextRoll) continue;
    const iv = NPC_ROLL_MS[st.tag] || NPC_ROLL_MS.npc;
    st.nextRoll = now + iv[0] + Math.random() * iv[1];
    let clip = pool[Math.floor(Math.random() * pool.length)];
    if (st.act && clip === st.act.getClip()) clip = pool[(pool.indexOf(clip) + 1) % pool.length];
    const na = st.mixer.clipAction(clip);
    na.reset().setEffectiveWeight(1).fadeIn(0.45).play();
    na.time = Math.random() * (clip.duration || 2);
    na.timeScale = (st.tag === 'samara' ? 0.98 : 0.92) + Math.random() * 0.16;
    if (st.act) st.act.fadeOut(0.45);
    st.act = na;
  }
}
function buildFigure(root, targetH, knownH, tag = 'npc') {
  const model = SkeletonUtils.clone(root);
  const h = knownH || new THREE.Box3().setFromObject(model).getSize(new THREE.Vector3()).y || 1.8;
  model.scale.setScalar(targetH / h);
  model.traverse(o => {
    if (!o.isMesh) return;
    o.castShadow = true;
    o.frustumCulled = false;
    const fix = m => {
      if (!m) return m;
      const nm = new THREE.MeshStandardMaterial({ map: m.map || null, roughness: 0.92, metalness: 0 });
      if (!m.map && m.color) nm.color.copy(m.color);
      return nm;
    };
    o.material = Array.isArray(o.material) ? o.material.map(fix) : fix(o.material);
  });
  const mixer = new THREE.AnimationMixer(model);
  startNpcIdle(mixer, tag);
  npcMixers.push(mixer);
  const g = new THREE.Group();
  g.add(model);
  return g;
}
function makeNPC(tplIdx, scale, tint, tag = 'npc') {
  const tpl = soldierTemplates.troops[tplIdx % soldierTemplates.troops.length];
  const model = SkeletonUtils.clone(tpl.root);
  model.scale.setScalar(SOLDIER_SCALE * scale);
  model.traverse(o => {
    if (!o.isMesh) return;
    o.castShadow = true; o.frustumCulled = false;
    const fix = m => {
      if (!m) return m;
      const nm = new THREE.MeshStandardMaterial({ map: m.map || null, roughness: 0.9, metalness: 0 });
      nm.color.setHex(m.map ? tint : 0x6b6257);
      return nm;
    };
    o.material = Array.isArray(o.material) ? o.material.map(fix) : fix(o.material);
  });
  const mixer = new THREE.AnimationMixer(model);
  startNpcIdle(mixer, tag);   // own clip + offset + speed (see startNpcIdle)
  npcMixers.push(mixer);
  const g = new THREE.Group();
  g.add(model);
  return g;
}
function ensureNPCs() {
  if (npcGroup || castState === 'loading' || !soldierPools.idle) return;
  if (castRoots.vane && castRoots.samara) {
    npcVane = buildFigure(castRoots.vane.root, 1.78, castRoots.vane.h, 'vane');
    npcSamara = buildFigure(castRoots.samara.root, 1.24, castRoots.samara.h, 'samara');
    console.log('[cast] Vane + Samara are played by the real cast');
  } else {
    if (!soldierTemplates.troops.length) return;
    npcVane = makeNPC(0, 1.0, 0xd8c1a5, 'vane');
    npcSamara = makeNPC(1, 0.62, 0xe8d8ee, 'samara');
  }
  npcGroup = new THREE.Group();
  npcGroup.visible = false;
  scene.add(npcGroup);
  npcGroup.add(npcVane, npcSamara);
}
function turnToward(obj, tx, tz, dt, rate) {
  if (!obj) return;
  const want = Math.atan2(tx - obj.position.x, tz - obj.position.z);
  let d = want - obj.rotation.y;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  obj.rotation.y += Math.max(-rate * dt, Math.min(rate * dt, d));
}
function npcPlace(beat) {
  if (!npcGroup) return;
  const P = {
    terrace: [[1.6, 4.5, -10.6, -0.52], [2.5, 4.5, -10.1, -0.83]],
    shelter: [[-1.7, 4.5, -11.0, 0.4], [-0.7, 4.5, -11.2, -0.3]],
    car:     [[18.1, 0, -5.4, -1.0], [19.4, 0, -5.6, -0.6]],
  }[beat];
  if (!P) { npcGroup.visible = false; return; }
  npcGroup.visible = true;
  npcVane.position.set(P[0][0], P[0][1], P[0][2]); npcVane.rotation.y = P[0][3];
  npcSamara.position.set(P[1][0], P[1][1], P[1][2]); npcSamara.rotation.y = P[1][3];
}

/* ============================ CINEMATIC SCENES ============================
   His design: story beats wait at a glowing ring. Step in and the
   game takes the camera — movement locks, the Driver gets a body,
   and the scene plays in third person. Radio lines stay free-roam. */
let cineMode = false, cineCamPos = null, cineCamLook = null;
let driverBody = null, cineRing = null, cineHiddenGuns = [];
/* ---- Layer 12: the scene director --------------------------------
   A cine step now carries a SHOT LIST (see prologueSteps). Cuts are
   hard cuts that land ON dialogue beats: when a new subtitle line
   starts, the camera cuts to the next shot. Each shot dollies from
   its cam toward its `to` (or a default gentle push-in) across the
   line's full duration, and close shots (drift > 0) breathe with
   handheld micro-drift while wides stay dead still — CINEMATICS.md
   grammar. When the lines end, CINE_TAIL_MS of silence hangs before
   endCine starts the outro: a CINE_OUTRO_MS dive from the scene
   camera INTO the Driver's head (the MW hand-off). */
const CINE_TAIL_MS = 1000;        // quiet beat after the final line
const CINE_OUTRO_MS = 650;        // camera dive into first person
const CINE_DEFAULT_PUSH = 0.10;   // shots without `to` still push in this far toward their look target
const CINE_CAM_EASE = 2.4;        // camera chase rate toward the shot target (was a magic number in the frame loop)
let cineShots = [], cineShotIdx = -1, cineShotT0 = 0, cineShotDur = 4500;
let cineLastSub = null, cineSnap = false, cineOutro = null, cineT0 = 0;
const _shotFrom = new THREE.Vector3(), _shotTo = new THREE.Vector3(), _shotLook = new THREE.Vector3();
const _cinePosT = new THREE.Vector3(), _cineLookT = new THREE.Vector3();
const _outEye = new THREE.Vector3(), _outEuler = new THREE.Euler(0, 0, 0, 'YXZ'), _outQuat = new THREE.Quaternion();

function fadePulse(ms) {
  const f = el('fade'); if (!f) return;
  f.style.transitionDuration = (ms / 2) + 'ms';
  f.style.opacity = '1';
  setTimeout(() => { f.style.opacity = '0'; }, ms / 2);
}
function showTitleCard(chap, name, holdMs) {
  const tc = el('titlecard'); if (!tc) return;
  tc.querySelector('.tc-chap').textContent = chap;
  tc.querySelector('.tc-name').textContent = name;
  tc.style.display = 'block';
  requestAnimationFrame(() => { tc.style.opacity = '1'; });
  setTimeout(() => { tc.style.opacity = '0'; setTimeout(() => { tc.style.display = 'none'; }, 850); }, holdMs || 2600);
}
function cineBeginShot(idx, now, snap) {
  if (!cineShots.length) return;
  const clamped = Math.max(0, Math.min(idx, cineShots.length - 1));
  const sh = cineShots[clamped];
  cineShotIdx = clamped;
  cineShotT0 = now;
  cineShotDur = (subCurrent && (subCurrent.dur || subCurrent.ms)) || sh.dur || 4500;
  _shotFrom.set(sh.cam[0], sh.cam[1], sh.cam[2]);
  _shotLook.set(sh.look[0], sh.look[1], sh.look[2]);
  if (sh.to) _shotTo.set(sh.to[0], sh.to[1], sh.to[2]);
  else _shotTo.copy(_shotFrom).lerp(_shotLook, CINE_DEFAULT_PUSH);
  if (cineCamPos) cineCamPos.copy(_shotFrom);
  if (cineCamLook) cineCamLook.copy(_shotLook);
  if (snap) cineSnap = true;
}
function updateCineCam(now) {
  // A new subtitle line = a cut to the next shot (clamped: extra
  // lines retime the dolly on the last shot instead of cutting).
  // Lines already on screen when the scene began (a leftover radio
  // call) don't count — only lines stamped after cineT0 are beats.
  if (subCurrent && subCurrent !== cineLastSub && (subCurrent.t0 || 0) >= cineT0 - 50) {
    const isFirst = cineLastSub === null;
    cineLastSub = subCurrent;
    if (isFirst) { cineShotT0 = now; cineShotDur = subCurrent.dur || subCurrent.ms || cineShotDur; }
    else if (cineShotIdx + 1 < cineShots.length) cineBeginShot(cineShotIdx + 1, now, true);
    else { cineShotT0 = now; cineShotDur = subCurrent.dur || subCurrent.ms || cineShotDur; }
  }
  const sh = cineShots[cineShotIdx];
  const k = Math.min(1, Math.max(0, (now - cineShotT0) / Math.max(1, cineShotDur)));
  const e = 1 - Math.pow(1 - k, 2);   // ease-out push: moves early, settles as the line lands
  cineCamPos.lerpVectors(_shotFrom, _shotTo, e);
  cineCamLook.copy(_shotLook);
  _cinePosT.copy(cineCamPos);
  _cineLookT.copy(cineCamLook);
  const drift = sh ? (sh.drift || 0) : 0;
  if (drift > 0) {
    const t = now * 0.001;
    _cinePosT.x += (Math.sin(t * 0.9) + Math.sin(t * 0.53 + 1.7)) * 0.011 * drift;
    _cinePosT.y += (Math.sin(t * 0.74 + 0.6) + Math.sin(t * 1.13)) * 0.008 * drift;
    _cineLookT.x += Math.sin(t * 0.61 + 2.1) * 0.02 * drift;
    _cineLookT.y += Math.sin(t * 0.83 + 0.9) * 0.014 * drift;
  }
}
function buildCineRing() {
  const g = new THREE.Group();
  const ring = new THREE.Mesh(new THREE.RingGeometry(1.05, 1.42, 40),
    new THREE.MeshBasicMaterial({ color: 0xffc861, transparent: true, opacity: 0.9, side: THREE.DoubleSide, depthWrite: false, fog: false }));
  ring.rotation.x = -Math.PI / 2;
  g.add(ring);
  const beam = new THREE.Mesh(new THREE.CylinderGeometry(1.28, 1.28, 5, 32, 1, true),
    new THREE.MeshBasicMaterial({ color: 0xffbf6e, transparent: true, opacity: 0.13, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false }));
  beam.position.y = 2.5;
  g.add(beam);
  const light = new THREE.PointLight(0xffbf6e, 14, 11);
  light.position.y = 1.3;
  g.add(light);
  g.visible = false;
  scene.add(g);
  return g;
}
function showCineRing(cine) {
  if (!cineRing) cineRing = buildCineRing();
  const gy = groundHeightAt(cine.ring[0], cine.ring[1], 10);
  cineRing.position.set(cine.ring[0], gy + 0.07, cine.ring[1]);
  cineRing.visible = true;
}
function pulseCineRing(now) {
  if (!cineRing) return;
  const s = 1 + Math.sin(now * 0.004) * 0.05;
  cineRing.scale.set(s, 1, s);
}
function ensureDriverBody() {
  if (driverBody) return;
  if (castRoots.boss) {
    driverBody = buildFigure(castRoots.boss.root, 1.8, castRoots.boss.h, 'driver');
    console.log('[cast] the Driver is played by James (dark streetwear)');
  } else if (castState !== 'loading' && soldierTemplates.troops.length) {
    driverBody = makeNPC(2, 1.0, 0x8f959c, 'driver');
  } else return;
  driverBody.visible = false;
  scene.add(driverBody);
}
function startCine(st) {
  mission.phase = 'cine';
  cineMode = true;
  if (cineRing) cineRing.visible = false;
  setLetterbox(true);
  fadePulse(300);   // a breath of black as the game takes the camera
  for (const L of st.lines) say(L[0], L[1], L[2]);
  setObjective('');
  ensureDriverBody();
  if (driverBody) {
    driverBody.position.set(player.pos.x, player.pos.y - EYE, player.pos.z);
    driverBody.rotation.y = Math.atan2(st.cine.face[0] - player.pos.x, st.cine.face[1] - player.pos.z);
    driverBody.visible = true;
  }
  cineShots = (st.cine.shots && st.cine.shots.length) ? st.cine.shots : [{ cam: st.cine.cam, look: st.cine.look }];
  cineLastSub = null; cineShotIdx = -1; cineSnap = false; cineT0 = performance.now();
  cineCamPos = new THREE.Vector3();
  cineCamLook = new THREE.Vector3();
  cineBeginShot(0, performance.now(), false);
  camera.position.lerpVectors(new THREE.Vector3(player.pos.x, player.pos.y, player.pos.z), cineCamPos, 0.35);
  cineHiddenGuns = [gun, pistolGun, smgGun].filter(g => g.visible);
  for (const g of cineHiddenGuns) g.visible = false;
  document.body.classList.add('in-cine');
}
function endCine() {
  cineMode = false;
  // Don't snap back: capture the scene camera and dive into the
  // Driver's head over CINE_OUTRO_MS (finishCineOutro hands over).
  cineOutro = { t0: performance.now(), fromPos: camera.position.clone(), fromQuat: camera.quaternion.clone() };
}
function finishCineOutro() {
  cineOutro = null;
  if (driverBody) driverBody.visible = false;
  for (const g of cineHiddenGuns) g.visible = true;
  cineHiddenGuns = [];
  document.body.classList.remove('in-cine');
}

/* ===================== Target Practice (mode 1) =====================
   Procedural bullseye targets (pole + painted disc) staged on the
   Training lanes. Built once, hidden unless a practice round is
   live; their discs join `shootables` only while practiceActive, so
   bot-match and Temple rounds can never hit an invisible target.
   Training map behaviour is otherwise untouched. */
let practiceMode = false;        // home-screen mode toggle (Training only)
let practiceActive = false;      // true while a practice round is live
let targetsHit = 0;
const practiceTargets = [];
const practiceGroup = new THREE.Group();
practiceGroup.visible = false;
scene.add(practiceGroup);
function bullseyeTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const g = c.getContext('2d');
  const ring = (r, col) => { g.fillStyle = col; g.beginPath(); g.arc(128, 128, r, 0, Math.PI * 2); g.fill(); };
  ring(126, '#e8e2d4'); ring(96, '#b3312a'); ring(62, '#e8e2d4'); ring(30, '#b3312a'); ring(10, '#171307');
  const t = new THREE.CanvasTexture(c);
  return t;
}
function makePracticeTarget(x, z, mover) {
  const grp = new THREE.Group();
  const pole = new THREE.Mesh(new THREE.BoxGeometry(0.09, 1.05, 0.09),
    new THREE.MeshStandardMaterial({ color: 0x4a4238, roughness: 0.8 }));
  pole.position.y = 0.52; grp.add(pole);
  const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.6, 0.6, 0.08, 28),
    new THREE.MeshStandardMaterial({ map: bullseyeTexture(), roughness: 0.6 }));
  disc.rotation.x = Math.PI / 2;               // flat face toward the shooter (+Z side)
  disc.position.y = 1.45;
  grp.add(disc);
  grp.position.set(x, 0, z);
  practiceGroup.add(grp);
  const rec = { group: grp, disc, baseX: x, mover: !!mover,
    phase: Math.random() * Math.PI * 2, up: true, respawnAt: 0 };
  disc.userData.target = rec;
  practiceTargets.push(rec);
  return rec;
}
// Downrange of the Training spawn (0, 22) facing -Z: two static lanes,
// two movers mid-range, two statics deep.
makePracticeTarget(-6, -2, false);
makePracticeTarget(6, -2, false);
makePracticeTarget(-3, -12, true);
makePracticeTarget(3, -16, true);
makePracticeTarget(-7, -24, false);
makePracticeTarget(7, -24, false);
const _tc = new THREE.Vector3();
function setPracticeTargetsActive(on) {
  practiceGroup.visible = on;
  for (const rec of practiceTargets) {
    const si = shootables.indexOf(rec.disc);
    if (on && si < 0) shootables.push(rec.disc);
    if (!on && si >= 0) shootables.splice(si, 1);
    rec.up = true; rec.group.rotation.x = 0;
    rec.group.position.x = rec.baseX;
  }
}
function hitPracticeTarget(rec, point, now) {
  if (!practiceActive || !rec.up) return;
  rec.disc.getWorldPosition(_tc);
  const radial = point.distanceTo(_tc);
  const bull = radial <= TARGET_BULL_R;
  const points = bull ? 100 : (radial <= TARGET_MID_R ? 50 : 25);
  score += points; targetsHit++;
  scorePopup(points);
  killFeed(bull ? `◎ BULLSEYE +${points}` : `◎ Target hit +${points}`);
  AudioSys.hit(bull);
  rec.up = false;
  rec.respawnAt = now + TARGET_RESPAWN_MS;
}
function updatePracticeTargets(now, dt) {
  for (const rec of practiceTargets) {
    if (rec.mover && rec.up)
      rec.group.position.x = rec.baseX + Math.sin(now / 1000 * 0.9 + rec.phase) * 1.6;
    // Tip over when down, ease back up at respawn time.
    if (!rec.up && now >= rec.respawnAt) rec.up = true;
    const targetRot = rec.up ? 0 : -1.35;
    rec.group.rotation.x += (targetRot - rec.group.rotation.x) * Math.min(1, dt * 10);
  }
}

/* ============================ game state ============================ */
let running = false;
let timeLeft = ROUND_SECONDS;
let lastFrameAt = 0;
let hitStopUntil = 0;            // wall-clock ms until which dt is frozen (see HITSTOP_*)
let lastHeartAt = 0;             // wall-clock ms of the last low-health heartbeat (see HEART_*)
let lastWhizzAt = 0;             // wall-clock ms of the last near-miss crack (see WHIZZ_*)
let lastBotStepAt = 0;           // wall-clock ms of the last audible bot step (see BOT_STEP_*)
let lastCountStep = 0;           // last countdown step ticked (see COUNT_*); 0 = GO already played / none
/* Menu flow (Nov 22): HOME → PLAYING ⇄ PAUSED, round end → ENDED.
   `running` stays the sim switch (true exactly while PLAYING);
   gameState drives the overlays and the Esc-pause. pendingResume is
   set when RESUME is clicked and the game actually resumes when the
   pointer lock lands (pointerlockchange), so a Chrome cooldown
   rejection leaves the pause menu up instead of a dead mouse. */
let gameState = 'home';
let pendingResume = false;
let countdownEndsAt = 0;         // 3-2-1 countdown after PLAY (Shravan's ask, Nov 22)
const COUNTDOWN_MS = 2400;       // 3 steps x 800ms

// Letterbox bars show ONLY over the home backdrop (movie feel);
// every other state hides them. Layer 12: the bars SLIDE (CSS
// height transition) instead of snapping; a token guards the
// delayed hide so rapid on/off toggles can't race.
let lbToken = 0;
function setLetterbox(on) {
  const t = el('letterbox-top'), b = el('letterbox-bottom');
  if (!t || !b) return;
  const tok = ++lbToken;
  if (on) {
    t.style.display = 'block'; b.style.display = 'block';
    requestAnimationFrame(() => { if (tok === lbToken) { t.style.height = '7vh'; b.style.height = '7vh'; } });
  } else {
    t.style.height = '0'; b.style.height = '0';
    setTimeout(() => { if (tok === lbToken) { t.style.display = 'none'; b.style.display = 'none'; } }, 720);
  }
}

function startGame() {
  AudioSys.ensure();
  AudioSys.ambStop();   // clear any bed left from a previous round, then start fresh for this map
  AudioSys.ambStart(currentMap === 'temple');
  score = 0; kills = 0; shotsFired = 0; targetsHit = 0;
  timeLeft = ROUND_SECONDS;
  storyMode = (currentMap === 'temple');
  practiceActive = practiceMode && currentMap === 'training';
  setPracticeTargetsActive(practiceActive);
  if (timerEl) timerEl.style.display = storyMode ? 'none' : 'block';
  mission = null; subQueue.length = 0; hideSub();
  oobT = 0; const oo0 = el('oob'); if (oo0) oo0.style.display = 'none';
  if (npcGroup) npcGroup.visible = false;
  cineMode = false;
  cineOutro = null;   // layer 12: a restart mid-dive cancels the hand-off cleanly
  for (const g of cineHiddenGuns) g.visible = true;
  cineHiddenGuns = [];
  const tc0 = el('titlecard'); if (tc0) { tc0.style.display = 'none'; tc0.style.opacity = '0'; }
  if (cineRing) cineRing.visible = false;
  if (driverBody) driverBody.visible = false;
  document.body.classList.remove('in-cine');
  const vg0 = el('oobvig'); if (vg0) vg0.style.opacity = '0';
  const ob0 = el('objective'); if (ob0) ob0.style.display = 'none';
  player.reloading = false;
  weaponAmmo.rifle = MAG_SIZE; weaponAmmo.pistol = PISTOL_MAG; weaponAmmo.smg = SMG_MAG;
  activeWeapon = 'rifle'; switching = null; meleeSwing = null;
  gun.visible = true; pistolGun.visible = false; smgGun.visible = false; knife.visible = false;
  crouchBlend = 0; adsBlend = 0; mouseClicked = false; swapEdge = false; meleeEdge = false; swapTarget = null;
  // Movement v2 state reset
  move.sprinting = false; move.tac = false; move.tacRequested = false; move.sliding = null;
  move.stamina = TAC_STAMINA_MAX; move.sprintOutUntil = 0; move.sprintGraceUntil = 0;
  move.momX = 0; move.momZ = 0; move.lastVx = 0; move.lastVz = 0; move.mantling = null; move.landDip = 0;
  move.sprintBlend = 0; move.tacBlend = 0; move.fovKick = 0; move.prevShift = false;
  move.spreadMult = 1; move.fireBlend = 0;
  slideBlend = 0; shiftTapEdge = false; ctrlTapEdge = false;
  if (staminaEl) staminaEl.style.width = '100%';
  el('ammo-label').innerHTML = 'RIFLE &nbsp;·&nbsp; T / 1·2·3 SWAP · Q SCOPE · C KNIFE · R RELOAD · I INSPECT';
  player.hp = 100;
  player.shield = 0;
  updateShieldHUD();
  resetShieldPads();
  resetDestructibles();
  player.lastDamageAt = performance.now();
  const hb = el('health-bar'); if (hb) hb.style.width = '100%';
  setLetterbox(false);
  const sp = MAPS[currentMap].playerSpawn;
  player.pos.set(sp.x, EYE, sp.z); player.yaw = sp.yaw || 0; player.pitch = 0;
  player.camKick = 0; player.camKickYaw = 0; dmgShake = 0;   // fresh round, clean camera (realism pass 2)
  playerSuppress = 0; suppressPunch = 0; suppressRoll = 0;   // layer 17: clean nerves too
  // Spawn director setup: every bot goes dormant; the frame loop
  // activates them in staggered waves (SPAWN_WAVE_SIZE at a time).
  for (const b of bots) { b.active = false; b.alive = false; b.group.visible = false; }
  nextWaveAt = performance.now();
  feedEl.innerHTML = '';
  el('start-overlay').style.display = 'none';
  el('end-overlay').style.display = 'none';
  el('pause-overlay').style.display = 'none';
  // 3-2-1 countdown before the round goes live: the world renders and
  // the player can look around, but the sim (timer, bots, waves) holds
  // until the countdown branch in frame() flips state to 'playing'.
  gameState = 'countdown';
  pendingResume = false;
  running = false;
  countdownEndsAt = performance.now() + COUNTDOWN_MS;
  lastCountStep = 3; AudioSys.countTick(false);   // the "3" ticks as it appears
  const cd = el('countdown'); if (cd) { cd.textContent = '3'; cd.style.display = 'block'; }
}

function endGame(reason = 'time') {
  // State flips BEFORE the lock is released, so the pointerlockchange
  // handler doesn't mistake a round-end unlock for an Esc-pause.
  // `reason` drives the headline: 'death' (hp hit 0) vs 'time'
  // (the 5:00 clock ran out). Before this, the headline was the
  // hardcoded "TIME UP" from the HTML, so dying at 4:45 remaining
  // still read as a timeout — the timer itself was never wrong.
  gameState = 'ended';
  running = false;
  AudioSys.ambStop();
  if (document.pointerLockElement) document.exitPointerLock();
  const obE = el('objective'); if (obE) obE.style.display = 'none';
  hideSub();
  const title = el('end-title');
  if (title) title.textContent = reason === 'death' ? 'YOU DIED' : 'TIME UP';
  el('end-stats').innerHTML = practiceActive
    ? `SCORE&nbsp;&nbsp;<b>${score}</b><br>TARGETS&nbsp;&nbsp;<b>${targetsHit}</b><br>SHOTS&nbsp;&nbsp;<b>${shotsFired}</b>`
    : `SCORE&nbsp;&nbsp;<b>${score}</b><br>KILLS&nbsp;&nbsp;<b>${kills}</b><br>SHOTS&nbsp;&nbsp;<b>${shotsFired}</b>`;
  practiceActive = false; setPracticeTargetsActive(false);
  el('end-overlay').style.display = 'flex';
}

/* Menu flow wiring. The PLAY click IS the pointer-lock click, so the
   gun follows the mouse from the first frame — no dead first click.
   The lock request is guarded: on touch devices / phone-driven
   sessions it fails quietly and the game still starts. */
function lockPointer() {
  try {
    const p = renderer.domElement.requestPointerLock();
    if (p && p.catch) p.catch(() => {});   // Chrome cooldown after Esc rejects — never an error to the player
  } catch (e) { /* no pointer lock here (touch) — the phone drives */ }
}
el('start-btn').addEventListener('click', () => {
  startGame();
  if (!phone.connected) lockPointer();
});

/* Map select (home screen): Training is the default fallback; the
   Temple is the Prologue's ground. Switching re-skins the world and
   swaps its colliders/spawns — PLAY always starts the active map. */
function setMapUI(id) {
  activateMap(id);
  const sub = document.querySelector('#start-overlay .subtitle');
  if (sub) sub.textContent = id === 'temple' ? 'Prologue — The Temple'
    : (practiceMode ? 'Target Practice — Training' : 'Training Mode');
  for (const b of document.querySelectorAll('.map-btn[data-map]')) b.classList.toggle('active', b.dataset.map === id);
}
/* Mode toggle (Training only): Bot Match vs Target Practice.
   Temple always plays the Prologue story, whatever the toggle says. */
function setModeUI(practice) {
  practiceMode = practice;
  el('mode-botmatch-btn').classList.toggle('active', !practice);
  el('mode-practice-btn').classList.toggle('active', practice);
  if (currentMap === 'training') setMapUI('training');
}
el('mode-botmatch-btn').addEventListener('click', () => setModeUI(false));
el('mode-practice-btn').addEventListener('click', () => setModeUI(true));
el('map-training-btn').addEventListener('click', () => setMapUI('training'));
el('map-temple-btn').addEventListener('click', () => setMapUI('temple'));
el('restart-btn').addEventListener('click', () => {
  startGame();
  if (!phone.connected) lockPointer();
});

function enterPause() {
  if (gameState !== 'playing' && gameState !== 'countdown') return;
  const cdEl = el('countdown'); if (cdEl) cdEl.style.display = 'none';
  gameState = 'paused';
  running = false;                 // frame() renders the frozen scene only
  AudioSys.ambDuck(true);          // bed drops under the pause menu, doesn't cut
  pendingResume = false;
  el('pause-hint').style.display = 'none';
  el('pause-overlay').style.display = 'flex';
}
function resumeGame() {
  if (gameState !== 'paused') return;
  gameState = 'playing';
  running = true;
  AudioSys.ambDuck(false);
  pendingResume = false;
  el('pause-overlay').style.display = 'none';
}
function goHome() {
  gameState = 'home';
  running = false;
  practiceActive = false; setPracticeTargetsActive(false);
  AudioSys.ambStop();
  pendingResume = false;
  setLetterbox(true);
  el('pause-overlay').style.display = 'none';
  el('end-overlay').style.display = 'none';
  el('start-overlay').style.display = 'flex';
  // Calm arena behind the home screen; PLAY resets everything anyway.
  for (const b of bots) { b.active = false; b.alive = false; b.group.visible = false; }
  if (document.pointerLockElement) document.exitPointerLock();
}
el('resume-btn').addEventListener('click', () => {
  if (gameState !== 'paused') return;
  if (phone.connected) { resumeGame(); return; }   // phone session: no lock to wait for
  pendingResume = true;            // pointerlockchange resumes when the lock lands
  el('pause-hint').style.display = 'none';
  try {
    const p = renderer.domElement.requestPointerLock();
    if (p && p.catch) p.catch(() => {
      // Cooldown rejection: stay paused and ask for one more click.
      pendingResume = false;
      el('pause-hint').style.display = 'block';
    });
  } catch (e) { resumeGame(); }
});
el('pause-home-btn').addEventListener('click', goHome);
el('end-home-btn').addEventListener('click', goHome);

/* ============================== main loop =========================== */
// Weapon-feel state: view bob while moving + look sway (the gun lags a
// fraction behind your aim, then settles — sells the weight of the rifle).
let bobT = 0, bobAmt = 0;
let crouchBlend = 0;   // eased 0..1 toward Ctrl-held (camera + gun drop)
let slideBlend = 0;    // eased 0..1 toward sliding (camera drop, fast chase)

/* Movement v2 state — one object, owned by the frame loop's movement
   block. sprinting/tac are THIS frame's resolved states; stamina is
   in seconds; momX/momZ is the momentum vector (slide residue,
   slide-cancel pop, sprint-jump carry) that rides on top of input
   velocity and decays; lastVx/lastVz is last frame's ACTUAL velocity
   (post-collision displacement), which is what a slide captures. */
const move = {
  sprinting: false, tac: false, tacRequested: false,
  stamina: TAC_STAMINA_MAX,
  sprintOutUntil: 0, sprintGraceUntil: 0, prevShift: false,
  sliding: null, slideCdUntil: 0,
  momX: 0, momZ: 0, lastVx: 0, lastVz: 0,
  stepAcc: 0,   // metres travelled toward the next footstep (Audio v2)
  mantling: null,   // active mantle climb { t0, fromX, fromZ, fromY, toX, toZ, toY } or null (see MANTLE_*)
  landDip: 0,   // current landing-dip camera offset in metres (see LAND_*); set on touchdown, decays in the camera block
  sprintBlend: 0, tacBlend: 0, fovKick: 0,
  spreadMult: 1, fireBlend: 0,
};
function endSlide(now, cancelled) {
  if (!move.sliding) return;
  const keep = cancelled ? SLIDE_CANCEL_KEEP : SLIDE_END_KEEP;
  move.momX = move.sliding.vx * keep;
  move.momZ = move.sliding.vz * keep;
  move.sliding = null;
  move.slideCdUntil = now + SLIDE_COOLDOWN_MS;
}
let swayYaw = 0, swayPitch = 0, prevYaw = player.yaw, prevPitch = player.pitch;

/* ============ Layer 9: camera lean + weapon body lag ============
   The bots have leaned into their motion since Layer 3; the player's
   own camera never did — it stayed bolt-upright through every strafe,
   and the gun's body rode glued to the crosshair (only its ROTATION
   swayed). This layer gives the view a few degrees of roll into a
   strafe and a hard turn, and puts the gun's position on a slower
   spring than its rotation sway so the weapon carries visible weight
   through turns and strafes. Pure pose: composed additively into the
   camera.rotation.z and gun-group position the shake/sway systems
   already write, faded by ADS so the scoped picture stays steady.
   If a sign reads backwards in playtest, flip CAM_LEAN_K /
   CAM_TURN_K / GUN_LAG_K — one number each. */
const CAM_LEAN_K = 0.011;      // camera roll (rad) per m/s of lateral speed
const CAM_LEAN_MAX = 0.045;    // strafe roll cap (~2.6 deg)
const CAM_TURN_K = 0.5;        // camera roll per unit of smoothed look sway
const CAM_TURN_MAX = 0.028;    // turn roll cap (~1.6 deg)
const CAM_LEAN_EASE = 11;      // exp chase rate (1/s) — snappy, not a snap
const GUN_LAG_K = 0.5;         // gun positional trail (m) per unit of look sway
const GUN_LAG_MAX = 0.028;     // trail cap (m) per axis
const GUN_LAG_EASE = 9;        // slower than the rotation sway's 13 — the weight
const GUN_STRAFE_K = 0.006;    // gun drag (m) per m/s of lateral speed, against the strafe
let camLean = 0;               // eased camera roll from strafe + turn (rad)
let gunLagX = 0, gunLagY = 0;  // eased gun trail offsets (m)

function frame(now) {
  requestAnimationFrame(frame);
  const rawFrameMs = now - lastFrameAt;   // layer 13: the UNCLAMPED frame time is the real load signal
  let dt = Math.min(0.05, rawFrameMs / 1000 || 0.016);
  lastFrameAt = now;
  // Adaptive quality samples only live play — the menu is light and
  // pause is frozen, neither says anything about combat load.
  if (gameState === 'playing' || gameState === 'countdown') qualityTick(rawFrameMs);
  // Hit-stop: freeze dt-driven motion for a few ms after a kill.
  // Rendering, mouse-look (yaw/pitch are event-driven) and all
  // wall-clock deadlines keep running — only the sim slows.
  if (now < hitStopUntil) dt *= HITSTOP_SCALE;

  // PAUSED: render the frozen scene and nothing else — bots, timers
  // and regen all sit inside the sim below, so dt is effectively 0.
  // lastFrameAt still advances, so resume doesn't get a dt jump.
  if (gameState === 'paused') { renderFrame(scene, camera); return; }

  // HOME: render the dedicated menu backdrop (temple diorama +
  // drifting camera + embers) instead of the game scene.
  if (gameState === 'home') { updateMenuBackdrop(now); renderFrame(menuScene, menuCamera); return; }

  // COUNTDOWN: world renders from the player's eyes (mouse-look live),
  // big 3-2-1 in the centre; sim stays frozen until it elapses.
  if (gameState === 'countdown') {
    camera.position.set(player.pos.x, player.pos.y, player.pos.z);
    camera.rotation.order = 'YXZ';
    camera.rotation.y = player.yaw + player.camKickYaw;
    camera.rotation.x = player.pitch + player.camKick;
    camera.rotation.z = 0;
    updateCompass();
    updateMinimap(now);
    renderFrame(scene, camera);
    const remain = countdownEndsAt - now;
    const cd = el('countdown');
    if (remain <= 0) {
      if (cd) cd.style.display = 'none';
      if (lastCountStep !== 0) { AudioSys.countTick(true); lastCountStep = 0; }   // GO tone
      gameState = 'playing';
      running = true;
      nextWaveAt = now;
    } else if (cd) {
      const step = countdownStepFor(remain, COUNTDOWN_MS);
      cd.textContent = String(step);
      if (step !== lastCountStep) { AudioSys.countTick(false); lastCountStep = step; }
    }
    return;
  }

  if (running) {
    // Timer (story mode runs on objectives, not a clock)
    if (!storyMode) {
      timeLeft -= dt;
      if (timeLeft <= 0) { timeLeft = 0; endGame('time'); }
      const m = Math.floor(timeLeft / 60), s = Math.floor(timeLeft % 60);
      timerEl.textContent = `${m}:${String(s).padStart(2, '0')}`;
    }
    if (storyMode) tickMission(now, dt);
    if (currentMap === 'temple') { tickOOB(now, dt); tickAmbient(dt); }
    else tickWorldLife(dt);   // layer 7: Training gets its dust motes too

    // ---- movement: phone joystick OR WASD ----
    let mx = phone.joy.x, mz = phone.joy.y;
    if (keys.KeyW) mz -= 1; if (keys.KeyS) mz += 1;
    if (keys.KeyA) mx -= 1; if (keys.KeyD) mx += 1;
    const mag = Math.hypot(mx, mz);
    if (mag > 1) { mx /= mag; mz /= mag; }
    if (cineMode || cineOutro) { mx = 0; mz = 0; }
    // ---- mantle progress: an active climb owns the player's
    // position until it lands (input zeroed below, gravity held in
    // its own block). Ease-out on XZ, eye height lerps to the top
    // with a small arc. ----
    if (move.mantling) {
      const mt = Math.min(1, (now - move.mantling.t0) / MANTLE_MS);
      const me = 1 - (1 - mt) * (1 - mt);
      player.pos.x = move.mantling.fromX + (move.mantling.toX - move.mantling.fromX) * me;
      player.pos.z = move.mantling.fromZ + (move.mantling.toZ - move.mantling.fromZ) * me;
      player.pos.y = move.mantling.fromY + (move.mantling.toY - move.mantling.fromY) * me
        + Math.sin(mt * Math.PI) * MANTLE_ARC;
      if (mt >= 1) {
        player.pos.y = move.mantling.toY;
        move.mantling = null;
        player.velY = 0; player.grounded = true;
      }
      mx = 0; mz = 0;
    }
    const fwdIn = -mz;   // >0 = pushing forward (W / stick up)
    const sin = Math.sin(player.yaw), cos = Math.cos(player.yaw);
    // Camera forward on the ground plane is (-sin yaw, -cos yaw); right is (cos, -sin).
    const fwdX = -sin, fwdZ = -cos;
    const rightX = cos, rightZ = -sin;
    // Input direction in world space (length = mag, ≤ 1).
    const ix = rightX * mx + fwdX * fwdIn, iz = rightZ * mx + fwdZ * fwdIn;

    // ---- mantle trigger: JUMP pressed while pushing into a
    // climbable ledge. Probes ahead along the INPUT direction;
    // a hit starts the climb and consumes the jump (the gravity
    // block below sees grounded=false + mantling and stands
    // down). No hit = the jump edge falls through untouched. ----
    if (!move.mantling && !move.sliding && !cineMode && player.grounded
        && (phone.jumpEdge || keys.Space) && mag > 0.3) {
      const dl = Math.hypot(ix, iz) || 1;
      const dx = ix / dl, dz = iz / dl;
      const feetNow = player.pos.y - EYE;
      const px = player.pos.x + dx * (PLAYER_RADIUS + MANTLE_PROBE);
      const pz = player.pos.z + dz * (PLAYER_RADIUS + MANTLE_PROBE);
      const top = mantleTopAt(px, pz, feetNow);
      if (top !== null) {
        move.mantling = {
          t0: now,
          fromX: player.pos.x, fromZ: player.pos.z, fromY: player.pos.y,
          toX: px + dx * MANTLE_INSET, toZ: pz + dz * MANTLE_INSET, toY: top + EYE,
        };
        if (move.sprinting || move.tac) { move.sprinting = false; move.tac = false; move.tacRequested = false; }
        player.grounded = false; player.velY = 0;
        move.momX = 0; move.momZ = 0; move.stepAcc = 0;
      }
    }

    // ---- Movement v2: sprint / tac-sprint / slide state ----
    const crouchHeld = !!keys.ControlLeft || phone.crouch;
    const shiftHeld = !!keys.ShiftLeft || phone.sprint;
    const wasSprinting = move.sprinting || move.tac;
    // Sprint grace: releasing Shift doesn't kill the sprint for a
    // beat — that window is what turns a re-press into tac-sprint.
    if (move.prevShift && !shiftHeld && wasSprinting && !move.sliding)
      move.sprintGraceUntil = now + SPRINT_REPRESS_GRACE;
    move.prevShift = shiftHeld;
    // Slide trigger: a Ctrl tap (or the phone SLIDE button) while
    // sprinting. Captures last frame's actual velocity as momentum.
    if ((ctrlTapEdge || phone.slideEdge) && !move.sliding && wasSprinting && player.grounded
        && now >= move.slideCdUntil
        && Math.hypot(move.lastVx, move.lastVz) > SLIDE_MIN_SPEED) {
      move.sliding = { t0: now, vx: move.lastVx, vz: move.lastVz };
      move.sprinting = false; move.tac = false; move.tacRequested = false;
      move.momX = 0; move.momZ = 0;
      AudioSys.slide();
    }
    // Slide-cancel by re-pressing sprint mid-slide: pop out at 80%.
    if (move.sliding && (shiftTapEdge || phone.sprintEdge)) endSlide(now, true);
    // Tac-sprint trigger: a Shift re-press while sprinting (or inside
    // the grace window) with enough stamina in the tank.
    if ((shiftTapEdge || phone.sprintEdge) && !move.sliding
        && (wasSprinting || now < move.sprintGraceUntil)
        && move.stamina >= TAC_MIN_START) move.tacRequested = true;
    shiftTapEdge = false; ctrlTapEdge = false;
    phone.sprintEdge = false; phone.slideEdge = false;
    if (!shiftHeld) move.tacRequested = false;
    // Sprint resolution: forward-ish input, grounded, standing (a
    // crouch input cancels sprint), weapon not up in ADS.
    const fwdness = mag > 0.3 ? fwdIn / mag : 0;
    const sprintWanted = shiftHeld || now < move.sprintGraceUntil;
    move.sprinting = !move.sliding && sprintWanted && player.grounded && !crouchHeld
      && fwdness > SPRINT_FWD_DOT && adsBlend < 0.35;
    move.tac = move.sprinting && move.tacRequested && shiftHeld && move.stamina > 0;
    if (move.tac) {
      move.stamina = Math.max(0, move.stamina - TAC_DRAIN * dt);
      if (move.stamina <= 0) { move.tac = false; move.tacRequested = false; }   // drops back to normal sprint
    } else {
      move.stamina = Math.min(TAC_STAMINA_MAX, move.stamina + TAC_REGEN * dt);
    }
    // Sprint-out: a sprint that ends any way OTHER than into a
    // slide keeps ADS locked briefly while the gun comes back up.
    // (Firing no longer waits out this window — run-and-gun is
    // allowed mid-sprint; its accuracy cost eases back over the
    // same ~250 ms via the spread chase just below.)
    if (wasSprinting && !move.sprinting && !move.tac && !move.sliding)
      move.sprintOutUntil = now + SPRINT_OUT_MS;
    // Spread chase: the hip-fire multiplier eases toward the
    // current state's value (tac 2.8× / sprint 2.2× / else 1×)
    // instead of snapping, in both directions.
    const spreadTarget = move.tac ? TAC_SPREAD_MULT : move.sprinting ? SPRINT_SPREAD_MULT : 1;
    move.spreadMult += (spreadTarget - move.spreadMult) * Math.min(1, dt * SPREAD_RECOVER);

    crouchBlend += ((crouchHeld ? 1 : 0) - crouchBlend) * Math.min(1, dt * CROUCH_LERP);
    slideBlend += ((move.sliding ? 1 : 0) - slideBlend) * Math.min(1, dt * SLIDE_LERP);

    // ---- velocity: slide momentum, or the directional speed table ----
    let vx = 0, vz = 0;
    if (move.sliding) {
      const decay = Math.exp(-SLIDE_FRICTION * dt);
      move.sliding.vx *= decay; move.sliding.vz *= decay;
      vx = move.sliding.vx; vz = move.sliding.vz;
      if (now - move.sliding.t0 >= SLIDE_MS || Math.hypot(vx, vz) < SLIDE_END_SPEED) endSlide(now, false);
      // Layer 15: a slide drags a real plume behind it (surface-aware).
      if (now - lastSlideDustAt >= SLIDE_DUST_MS) {
        lastSlideDustAt = now;
        spawnFootDust(player.pos.x, player.pos.y - EYE, player.pos.z, true);
      }
    } else {
      // The speed table as one function of state: directional cap
      // (forward tier / strafe / backpedal by input direction),
      // blended toward ADS speed by adsBlend, then the weapon and
      // crouch multipliers. Momentum rides on top and decays —
      // slow in the air (sprint jumps keep their speed), fast on
      // the ground (it's just the slide-cancel pop).
      let cap = 0;
      if (mag > 0.001) {
        const d = fwdIn / mag;
        const fwdCap = move.tac ? MOVE_TAC : move.sprinting ? MOVE_SPRINT : MOVE_BASE;
        cap = d >= 0 ? MOVE_STRAFE + (fwdCap - MOVE_STRAFE) * d
                     : MOVE_STRAFE + (MOVE_BACK - MOVE_STRAFE) * (-d);
        cap += (MOVE_ADS - cap) * adsBlend;
        cap *= curWeapon().moveMult;
        if (crouchHeld) cap *= CROUCH_SPEED_MULT;
      }
      const momDecay = Math.exp(-(player.grounded ? MOM_DECAY_GROUND : MOM_DECAY_AIR) * dt);
      move.momX *= momDecay; move.momZ *= momDecay;
      vx = ix * cap + move.momX;
      vz = iz * cap + move.momZ;
    }
    const prevX = player.pos.x, prevZ = player.pos.z;
    const feetY = player.pos.y - EYE;
    // While mantling, the climb owns XZ too: the landing point is
    // INSIDE the ledge's XZ, so collision push-out would fight it.
    const res = move.mantling
      ? { x: player.pos.x, z: player.pos.z }
      : resolvePlayerCollisions(player.pos.x + vx * dt, player.pos.z + vz * dt, PLAYER_RADIUS, feetY);
    player.pos.x = res.x; player.pos.z = res.z;
    move.lastVx = (player.pos.x - prevX) / Math.max(dt, 0.001);
    move.lastVz = (player.pos.z - prevZ) / Math.max(dt, 0.001);

    // ---- footsteps: accumulate ACTUAL displacement; one step per
    // stride. Grounded + not sliding + not in a cutscene only. ----
    if (player.grounded && !move.sliding && !cineMode) {
      move.stepAcc += Math.hypot(player.pos.x - prevX, player.pos.z - prevZ);
      const stride = crouchHeld ? STEP_STRIDE_CROUCH : STEP_STRIDE;
      if (move.stepAcc >= stride) {
        move.stepAcc %= stride;
        AudioSys.step(crouchHeld, move.sprinting || move.tac);
        // Layer 15: sprinting feet kick dust (surface-aware; the
        // step stride is the cadence, so no extra timer is needed).
        if (move.sprinting || move.tac) spawnFootDust(player.pos.x, player.pos.y - EYE, player.pos.z, false);
      }
    } else move.stepAcc = 0;

    // ---- jumping / gravity, against the LOCAL ground height ----
    // player.pos.y is the EYE height; feet = pos.y - EYE. The floor
    // under the player comes from groundHeightAt (0 on open ground,
    // a crate top, the platform deck, a stair step...). While
    // grounded the eye snaps to floor + EYE (steps up AND down read
    // as stairs); walking off a ledge drops the floor by more than
    // STEP_TOLERANCE, which flips grounded off and gravity takes it.
    const groundEye = groundHeightAt(player.pos.x, player.pos.z, player.pos.y - EYE) + EYE;
    const wantJump = phone.jumpEdge || keys.Space;
    if (wantJump && player.grounded) {
      if (move.sliding) endSlide(now, true);   // slide-cancel: pop up, momentum kept at 80%
      else if (move.sprinting || move.tac) {
        // Jumping out of a sprint keeps its speed: stash the part of
        // the sprint velocity that base air speed would lose as
        // momentum (it decays slowly while airborne).
        const capNow = move.tac ? MOVE_TAC : MOVE_SPRINT;
        const keep = 1 - MOVE_BASE / capNow;
        move.momX = vx * keep; move.momZ = vz * keep;
      }
      player.velY = 4.6; player.grounded = false;
    }
    if (move.mantling) {
      // The mantle block above owns pos.y this frame; gravity and
      // the jump edge stand down (the edge is cleared below as usual).
    } else if (!player.grounded) {
      player.velY -= 12 * dt;
      player.pos.y += player.velY * dt;
      if (player.velY <= 0 && player.pos.y <= groundEye) {
        const fallSpeed = -player.velY;
        const dip = landDipFor(fallSpeed);
        if (dip > 0) AudioSys.land(fallSpeed);   // touchdown thud, scaled to the same fall (see LAND_SND_*)
        if (dip > move.landDip) move.landDip = dip;   // a landing only deepens the dip, never shallows it mid-recovery
        player.pos.y = groundEye; player.velY = 0; player.grounded = true;
      }
    } else if (player.pos.y > groundEye + STEP_TOLERANCE) {
      player.grounded = false; player.velY = 0;   // walked off an edge — fall from next frame
    } else {
      player.pos.y = groundEye;                   // step up / step down
    }
    phone.jumpEdge = false;

    // ---- weapon inspect (I / phone INSPECT): pure flourish ----
    if (inspectEdge || phone.inspectEdge) startInspect(now);
    inspectEdge = false; phone.inspectEdge = false;

    // ---- reload ----
    if (phone.reloadEdge || keys.KeyR) startReload(now);
    phone.reloadEdge = false;
    if (player.reloading && now >= player.reloadEnd) {
      weaponAmmo[player.reloadWeapon] = WEAPON_DEFS[player.reloadWeapon].magSize;
      player.reloading = false;
    }

    // ---- weapon swap (T) + melee (C): one-shot edges ----
    if (swapTarget) { startSwap(now, swapTarget); swapTarget = null; }
    else if (swapEdge) startSwap(now);
    swapEdge = false;
    if (meleeEdge) startMelee(now);
    meleeEdge = false;
    if (switching && !switching.flipped && now - switching.t0 >= (switching.dur || SWAP_MS) / 2) {
      // Midpoint: the old weapon holsters, the new one comes up.
      switching.flipped = true;
      activeWeapon = switching.to;
      WEAPON_DEFS[switching.from].group.visible = false;
      WEAPON_DEFS[switching.to].group.visible = true;
      adsBlend = 0;
      el('ammo-label').innerHTML = `${WEAPON_DEFS[switching.to].name} &nbsp;·&nbsp; T / 1·2·3 SWAP · Q SCOPE · C KNIFE · R RELOAD · I INSPECT`;
    }
    if (switching && now - switching.t0 >= (switching.dur || SWAP_MS)) switching = null;
    if (meleeSwing) {
      const mt = (now - meleeSwing.t0) / MELEE_MS;
      if (!meleeSwing.hitDone && mt >= MELEE_HIT_T) { meleeSwing.hitDone = true; meleeHitCheck(now); }
      if (mt >= 1) { meleeSwing = null; knife.visible = false; }
    }

    // ---- shooting: the rifle is full-auto (hold to fire); the
    // pistol is semi-auto — one shot per fresh press (mouse click
    // edge or phone fire edge), capped by its own fire interval.
    // Locked mid-swap; locked while reloading (shoot() also guards).
    const wdef0 = curWeapon();
    const pressEdge = mouseClicked || phone.fireEdge;
    // Run-and-gun (Shravan's call, Nov 22): hip-fire is allowed in
    // EVERY movement state — sprinting, tac-sprinting, sliding.
    // Firing on the move costs spread (move.spreadMult, applied in
    // shoot()), not a locked trigger. ADS is what stays locked
    // while sprinting (see adsTarget below).
    if (!switching) {
      if (inspecting && (mouseDown || phone.fire)) inspecting = null;   // trigger press drops the flourish, shot still fires
      if (wdef0.auto) {
        if ((phone.fire || mouseDown) && now - lastShotAt >= wdef0.fireInterval) shoot(now);
      } else if (pressEdge && now - lastShotAt >= wdef0.fireInterval) shoot(now);
    }
    phone.fireEdge = false;
    mouseClicked = false;

    // ---- health regen: out of combat for REGEN_DELAY_S → heal ----
    if (player.hp > 0 && player.hp < 100 && now - player.lastDamageAt > REGEN_DELAY_S * 1000) {
      player.hp = Math.min(100, player.hp + REGEN_RATE * dt);
      const hb2 = el('health-bar');
      if (hb2) hb2.style.width = player.hp + '%';
    }

    // ---- low-health heartbeat: thumps while hp is in (0, HEART_HP),
    // tightening + swelling as hp falls (see HEART_*). Playing branch
    // only, so pause/death/home stop it with no extra state. ----
    if (player.hp > 0 && player.hp < HEART_HP && now - lastHeartAt >= heartIntervalFor(player.hp)) {
      lastHeartAt = now;
      AudioSys.heartbeat(player.hp);
    }

    // ---- spawn director: bots enter in small staggered waves ----
    if (!storyMode && !practiceActive && now >= nextWaveAt) {
      const pending = bots.filter(b => !b.active);
      if (pending.length) {
        for (const b of pending.slice(0, SPAWN_WAVE_SIZE)) resetBot(b);
        nextWaveAt = now + SPAWN_WAVE_GAP_MS;
      }
    }

    // ---- shield pads: bob/spin + walk-over pickup ----
    updateShieldPads(now);

    // ---- target practice: movers slide, downed targets reset ----
    if (practiceActive) updatePracticeTargets(now, dt);

    // ---- bots ----
    for (const b of bots) updateBot(b, dt, now);

    // ---- weapon bob: builds up while moving on the ground ----
    const spd = Math.hypot(vx, vz);
    const target = (spd > 0.4 && player.grounded) ? 1 : 0;
    bobAmt += (target - bobAmt) * Math.min(1, dt * 8);
    bobT += dt * 9 * bobAmt;

    // HUD (ammo = the ACTIVE weapon's magazine)
    const hudAmmo = weaponAmmo[activeWeapon];
    ammoEl.textContent = player.reloading ? '--' : hudAmmo;
    ammoEl.className = (!player.reloading && hudAmmo <= Math.ceil(curWeapon().magSize / 4)) ? 'low' : '';
    ammoEl.id = 'ammo';
    reloadHintEl.textContent = player.reloading ? 'RELOADING…' : (hudAmmo === 0 ? 'PRESS RELOAD' : '');
    const stPct = Math.round(move.stamina / TAC_STAMINA_MAX * 100);
    if (stPct !== staminaCache) { staminaCache = stPct; staminaEl.style.width = stPct + '%'; }
    scoreEl.textContent = practiceActive ? `SCORE ${score}  ·  TARGETS ${targetsHit}` : `SCORE ${score}  ·  KILLS ${kills}`;
  }

  // Bot hit-flash expiry (cheap: 6 bots)
  for (const b of bots) {
    if (b.flashUntil && now > b.flashUntil) {
      b.flashUntil = 0;
      for (const m of b.mats) if (m.emissive) m.emissive.setHex(m.userData.baseEmissive || 0);
    }
  }

  // Survival HUD: low-health pulsing edge vignette (fades out on its
  // own as regen lifts hp past LOW_HP) + the directional damage arc,
  // rotated to the shooter's bearing and faded over DMG_DIR_MS.
  const lowHpEl = el('low-health'), dmgDirEl = el('dmg-dir');
  if (lowHpEl) {
    // Blood screen: intensity rides a severity curve — faint at the
    // LOW_HP threshold, heavy and closing in below ~15 HP. The
    // uneven layered gradient lives in the CSS (#low-health).
    const sev = 1 - player.hp / LOW_HP;   // 0 at 35 HP → 1 at 0 HP
    const lowOp = (running && player.hp > 0 && player.hp < LOW_HP)
      ? (0.16 + 0.84 * sev * sev) * (0.82 + 0.18 * Math.sin(now * 0.006)) : 0;
    if (Math.abs(lowOp - (lowHpEl._op || 0)) > 0.02) {
      lowHpEl._op = lowOp;
      lowHpEl.style.opacity = lowOp.toFixed(3);
    }
  }
  // Layer 17: suppression vignette — a neutral dark tightening (NOT
  // red; red is damage) riding the suppression level, so it pulses
  // as cracks land and breathes back out over ~1 s.
  const supEl = el('suppressed');
  if (supEl) {
    const supOp = running ? SUPPRESS_VIG_MAX * playerSuppress : 0;
    if (Math.abs(supOp - (supEl._op || 0)) > 0.02) {
      supEl._op = supOp;
      supEl.style.opacity = supOp.toFixed(3);
    }
  }
  if (dmgDirEl) {
    const dirA = 0.9 * Math.max(0, Math.min(1, 1 - (now - dmgDirT0) / DMG_DIR_MS));
    if (dirA > 0 || (dmgDirEl._op || 0) > 0) {
      dmgDirEl._op = dirA;
      dmgDirEl.style.opacity = dirA.toFixed(3);
      dmgDirEl.style.transform = `translate(-50%,-50%) rotate(${dmgDirRot}rad)`;
    }
  }

  // Look sway: how fast the aim is moving this frame, smoothed.
  const dYaw = player.yaw - prevYaw, dPitch = player.pitch - prevPitch;
  prevYaw = player.yaw; prevPitch = player.pitch;
  const clampSway = v => Math.max(-0.055, Math.min(0.055, v));
  swayYaw += (clampSway(dYaw * 1.6) - swayYaw) * Math.min(1, dt * 13);
  swayPitch += (clampSway(dPitch * 1.6) - swayPitch) * Math.min(1, dt * 13);

  // Layer 9: camera lean + gun body lag state. Lateral speed comes
  // from last frame's ACTUAL velocity (post-collision — the same
  // numbers a slide captures), projected on the camera's right.
  const latV = move.lastVx * Math.cos(player.yaw) - move.lastVz * Math.sin(player.yaw);
  const leanTarget = running
    ? Math.max(-CAM_LEAN_MAX, Math.min(CAM_LEAN_MAX, -latV * CAM_LEAN_K))
      + Math.max(-CAM_TURN_MAX, Math.min(CAM_TURN_MAX, swayYaw * CAM_TURN_K))
    : 0;
  camLean += (leanTarget - camLean) * Math.min(1, dt * CAM_LEAN_EASE);
  if (Math.abs(camLean) < 0.0004 && leanTarget === 0) camLean = 0;
  const lagTX = Math.max(-GUN_LAG_MAX, Math.min(GUN_LAG_MAX, -swayYaw * GUN_LAG_K - latV * GUN_STRAFE_K));
  const lagTY = Math.max(-GUN_LAG_MAX, Math.min(GUN_LAG_MAX, -swayPitch * GUN_LAG_K * 0.7));
  gunLagX += (lagTX - gunLagX) * Math.min(1, dt * GUN_LAG_EASE);
  gunLagY += (lagTY - gunLagY) * Math.min(1, dt * GUN_LAG_EASE);

  // Camera + gun feel (recoil recovery, bob, sway, ADS, reload pose).
  // Everything is composed additively: start from the hip pose, lerp
  // toward the ADS pose by adsBlend, then add the reload offsets.
  // Eye drop: crouch and slide both sink the camera; take whichever
  // is deeper this frame (they're near-identical depths by design).
  move.landDip *= Math.exp(-LAND_RECOVER * dt);   // landing dip eases back out (see LAND_*)
  if (move.landDip < 0.001) move.landDip = 0;
  // Recoil recovery + damage shake (realism pass 2): once the trigger
  // has been quiet for RECOIL_HOLD_MS, the recoverable kick eases back
  // to centre; the shake from the last hit taken decays every frame.
  if (now - lastShotAt > RECOIL_HOLD_MS) {
    const kd = Math.exp(-RECOIL_RECOVER * dt);
    player.camKick *= kd; player.camKickYaw *= kd;
    if (player.camKick < 0.0004) player.camKick = 0;
    if (Math.abs(player.camKickYaw) < 0.0004) player.camKickYaw = 0;
  }
  dmgShake *= Math.exp(-SHAKE_DECAY * dt);
  if (dmgShake < 0.0005) dmgShake = 0;
  // Layer 17: the suppression level sheds steadily (~1 s tail) and
  // the crack flinch punch decays faster still (~200 ms).
  playerSuppress = suppressDecayFor(playerSuppress, dt);
  const punchKd = Math.exp(-SUPPRESS_PUNCH_DECAY * dt);
  suppressPunch *= punchKd; suppressRoll *= punchKd;
  if (suppressPunch < 0.0003) suppressPunch = 0;
  if (Math.abs(suppressRoll) < 0.0003) suppressRoll = 0;
  const shX = dmgShake ? (Math.random() * 2 - 1) * dmgShake : 0;
  const shZ = dmgShake ? (Math.random() * 2 - 1) * dmgShake * 0.7 : 0;
  const eyeDrop = Math.max(CROUCH_DROP * crouchBlend, (EYE - SLIDE_EYE) * slideBlend) + move.landDip;
  if (cineOutro) {
    // Scene hand-off (layer 12): ease the camera from the last shot
    // into the Driver's eye and slerp to his view direction — you
    // land IN his head instead of snapping back to it.
    const k = Math.min(1, (now - cineOutro.t0) / CINE_OUTRO_MS);
    const e = 1 - Math.pow(1 - k, 3);
    _outEye.set(player.pos.x, player.pos.y - eyeDrop, player.pos.z);
    _outEuler.set(player.pitch + player.camKick, player.yaw + player.camKickYaw, 0);
    _outQuat.setFromEuler(_outEuler);
    camera.position.lerpVectors(cineOutro.fromPos, _outEye, e);
    camera.quaternion.slerpQuaternions(cineOutro.fromQuat, _outQuat, e);
    if (k >= 1) finishCineOutro();
  } else if (cineMode && cineCamPos) {
    updateCineCam(now);
    if (cineSnap) { camera.position.copy(_cinePosT); cineSnap = false; }
    else camera.position.lerp(_cinePosT, Math.min(1, dt * CINE_CAM_EASE));
    camera.lookAt(_cineLookT);
  } else {
    camera.position.set(player.pos.x, player.pos.y - eyeDrop, player.pos.z);
    camera.rotation.order = 'YXZ';
    camera.rotation.y = player.yaw + player.camKickYaw;
    camera.rotation.x = player.pitch + player.camKick + shX + suppressPunch;   // layer 17: crack flinch
    camera.rotation.z = shZ + camLean + suppressRoll;   // layer 9 lean + layer 17 flinch roll
  }
  player.recoil *= Math.pow(0.0001, dt); // fast decay

  // ADS blend eases toward held/released; FOV zooms with it. ADS is
  // CANCELLED by reloading and by swapping weapons, and the chase
  // rate is the active weapon's (the pistol aims faster).
  const adsTarget = ((adsHeld || adsToggle) && pointerLocked && running && !player.reloading && !switching && !inspecting
    && !move.sprinting && !move.tac && !move.sliding && now >= move.sprintOutUntil) ? 1 : 0;   // sprint + slide block ADS, and the 250 ms sprint-out window keeps it locked briefly after a sprint ends
  adsBlend += (adsTarget - adsBlend) * Math.min(1, dt * curWeapon().adsSpeed);
  if (adsBlend < 0.001 && adsTarget === 0) adsBlend = 0;
  // Sprint pose blends + FOV kick (Movement v2): the gun drops into
  // its carry pose and the view widens a touch — more at tac-sprint.
  move.sprintBlend += (((running && (move.sprinting || move.tac)) ? 1 : 0) - move.sprintBlend) * Math.min(1, dt * 11);
  move.tacBlend += (((running && move.tac) ? 1 : 0) - move.tacBlend) * Math.min(1, dt * 9);
  // Run-and-gun pose blend: while sprinting with the trigger held,
  // the gun comes UP out of the low carry into a muzzle-forward
  // firing pose — eased both ways, so it breathes instead of
  // snapping when you start/stop firing mid-sprint.
  const triggerHeld = phone.fire || mouseDown;
  move.fireBlend += (((running && (move.sprinting || move.tac) && triggerHeld) ? 1 : 0) - move.fireBlend) * Math.min(1, dt * 13);
  // Crosshair bloom: the HUD cross scales with the live spread so
  // sprint-fire visibly costs accuracy (and settles as the spread
  // eases back). The element is centred via its transform, so the
  // scale rides along with the translate.
  const bloomScale = 1 + Math.max(0, move.spreadMult * (1 - adsBlend) - 1) * 0.5;
  if (Math.abs(bloomScale - (crossEl._bloom || 1)) > 0.01) {
    crossEl._bloom = bloomScale;
    crossEl.style.transform = `translate(-50%,-50%) scale(${bloomScale.toFixed(3)})`;
  }
  const kickTarget = !running ? 0 : move.tac ? TAC_FOV_KICK : move.sprinting ? SPRINT_FOV_KICK : 0;
  move.fovKick += (kickTarget - move.fovKick) * Math.min(1, dt * 7);
  const fov = HIP_FOV + (ADS_FOV - HIP_FOV) * adsBlend + move.fovKick * (1 - adsBlend);
  if (Math.abs(camera.fov - fov) > 0.01) {
    camera.fov = fov;
    camera.updateProjectionMatrix();
  }
  // Scope vignette: fades in with the square of the ADS blend, so it
  // only really closes in once you're properly scoped.
  const scopeOp = adsBlend * adsBlend * 0.92;
  if (Math.abs(scopeOp - (scopeEl._op || 0)) > 0.01) {
    scopeEl._op = scopeOp;
    scopeEl.style.opacity = scopeOp.toFixed(3);
  }
  // Rifle scope lens: the circular lens is the star of the rifle's
  // ADS — screen dark outside the glass, crosshair inside it. It
  // replaces the HUD crosshair as it fades in (both are driven from
  // the same number so they never double up). The pistol has NO lens:
  // its ADS stays the plain move-in it was. The scope MODEL fades out
  // over the same last stretch, so at full blend you're looking
  // through the optic instead of at the back of it.
  const lensOp = (activeWeapon === 'rifle' && running) ? adsBlend * adsBlend : 0;
  if (Math.abs(lensOp - (lensEl._op || 0)) > 0.01) {
    lensEl._op = lensOp;
    lensEl.style.opacity = lensOp.toFixed(3);
    crossEl.style.opacity = (1 - lensOp).toFixed(3);
  }
  const scopeFade = activeWeapon === 'rifle' ? 1 - clamp01((adsBlend - 0.55) / 0.4) : 1;
  if (Math.abs(scopeFade - scopeFadeCache) > 0.01) {
    scopeFadeCache = scopeFade;
    for (const m of scopeMats) m.opacity = scopeFade;
    scopeGroup.visible = scopeFade > 0.02;
  }

  // Reload pose for this frame (neutral when not reloading). The
  // phase divisor is the ACTIVE reload's real duration (rifle
  // 1100ms, pistol 900ms) so the poses stay in sync with the sound.
  const rp = player.reloading
    ? reloadPose(clamp01((now - player.reloadStart) / (player.reloadEnd - player.reloadStart)))
    : NEUTRAL_POSE;
  // Inspect pose for this frame (neutral when not inspecting);
  // auto-clears at the end of the flourish.
  let ip = NEUTRAL_INSPECT;
  if (inspecting) {
    const it = clamp01((now - inspecting.t0) / INSPECT_MS);
    ip = inspectPose(it);
    if (it >= 1) inspecting = null;
  }
  // Idle breathing for this frame (see breathPose): full weight at a
  // standstill, gone once movement bob / sprint carry / inspect own
  // the gun, and quartered under ADS so the scope picture steadies.
  const bp = breathPose(now, (1 - bobAmt) * (1 - ip.env) * (1 - 0.75 * adsBlend) * (1 - move.sprintBlend));
  // Layer 4: every weapon owns a mag prop now — the ACTIVE weapon's
  // prop rides the reload pose's mag phases from its own well.
  for (const k in magProps) {
    const mp = magProps[k];
    const on = rp.magVisible && activeWeapon === k;
    mp.visible = on;
    if (on) {
      mp.position.set(mp.userData.well.x, mp.userData.well.y + rp.magY, mp.userData.well.z);
      mp.material.opacity = rp.magOpacity;
    }
  }

  // Hip pose: bob (halved under ADS) + sway (fades out under ADS) +
  // crouch drop, composed onto the ACTIVE weapon's group from its
  // own pose knobs (the pistol sits differently from the rifle).
  const wdef = curWeapon();
  const bobEff = bobAmt * (1 - ip.env) * (1 - 0.5 * adsBlend) * (1 + 0.5 * move.fireBlend * move.sprintBlend * (1 - adsBlend));   // sprint-firing swells the bob — gun up, but the legs are still working
  const swayEff = 1 - adsBlend;
  let gx = wdef.pos.x + Math.cos(bobT) * 0.009 * bobEff + swayYaw * 0.5 * swayEff + bp.dx;
  let gy = wdef.pos.y - Math.abs(Math.sin(bobT)) * 0.013 * bobEff + bp.dy + player.recoil * 0.03
           - CROUCH_GUN_DROP * crouchBlend;
  let gz = wdef.pos.z + player.recoil * 0.07;
  // ADS pose: the pistol centres on the crosshair; the rifle settles
  // low-right (adsGx) with its scope on the lens centre (adsGunY).
  gx += ((wdef.adsGx || 0) - gx) * adsBlend;
  gy += (wdef.adsGunY - gy) * adsBlend;
  gz += ((wdef.pos.z + wdef.adsDz) - gz) * adsBlend;
  // Sprint carry (Movement v2): the gun drops down-left and rolls —
  // the classic "weapon down, legs working" pose. Tac-sprint carries
  // it a touch higher and rolled further. Faded out under ADS (the
  // two never really coexist: sprint blocks ADS and vice versa).
  const sb = move.sprintBlend * (1 - adsBlend), tb = move.tacBlend * (1 - adsBlend);
  // Run-and-gun: firing mid-sprint gives most of the carry back
  // (SPRINT_FIRE_POSE of it) — muzzle forward, still visibly
  // running; a sliver of carry remains so it never reads as ADS.
  const carry = 1 - SPRINT_FIRE_POSE * move.fireBlend;
  gx -= SPRINT_POSE_LEFT * sb * carry;
  gy -= (SPRINT_POSE_DROP * sb - TAC_POSE_RAISE * tb) * carry;
  gz += 0.05 * sb * carry;
  // Layer 9: weapon body lag (state eased in the sway block above) —
  // applied late so ADS, inspect and the sprint carry each fade it.
  const lagW = (1 - adsBlend) * (1 - ip.env) * (1 - 0.55 * sb);
  gx += gunLagX * lagW;
  gy += gunLagY * lagW;
  // Melee: the knife carves across; the carried weapon ducks
  // down-left out of its path for the same beat.
  let meleeDip = 0, meleeRotZ = 0;
  if (meleeSwing) {
    const mp = meleePose(clamp01((now - meleeSwing.t0) / MELEE_MS));
    meleeDip = mp.dip; meleeRotZ = 0.3 * mp.dip;
    knife.position.set(mp.kx, mp.ky, mp.kz);
    knife.rotation.set(0.15, mp.kry, mp.krz);
  }
  // Weapon swap: whichever group is on screen drops + tilts away,
  // then the incoming one rises back (visibility flips at midpoint,
  // where the drop is at its deepest).
  let swapDrop = 0;
  // Layer 4: drop depth belongs to whichever weapon is ON SCREEN —
  // the outgoing one while it lowers, the incoming one as it rises.
  let swapDepth = wdef.swapDrop || 0.38;
  if (switching) {
    const p = clamp01((now - switching.t0) / (switching.dur || SWAP_MS));
    swapDrop = switching.flipped ? 1 - easeInOut(segT(p, 0.5, 1)) : easeInOut(segT(p, 0, 0.5));
    swapDepth = WEAPON_DEFS[switching.flipped ? switching.to : switching.from].swapDrop || 0.38;
  }
  // Layer 4: the reload pose scales by the active weapon's
  // character knobs (dip/jerk by reloadDip, roll by reloadRoll).
  const rDip = wdef.reloadDip || 1, rRoll = wdef.reloadRoll || 1;
  wdef.group.position.set(
    gx + ip.dx - 0.06 * meleeDip,
    gy + rp.dy * rDip + ip.dy - 0.1 * meleeDip - swapDepth * swapDrop,
    gz + rp.dz * rDip + ip.dz
  );
  // Layer 17: suppressed hands tremor — a small fast shake on the
  // GUN only, scaled by the suppression level and steadied under
  // ADS like the breathing. The aim maths never see it.
  const supTremor = playerSuppress * SUPPRESS_SWAY_AMP * (1 - 0.6 * adsBlend);
  const supTX = supTremor ? Math.sin(now * 0.052) * supTremor : 0;
  const supTZ = supTremor ? Math.sin(now * 0.043 + 1.7) * supTremor * 0.8 : 0;
  wdef.group.rotation.set(
    (player.recoil * 0.06 + swayPitch * 0.7) * swayEff + rp.drx * rDip + ip.drx + 0.85 * swapDrop + SPRINT_POSE_PITCH * sb * carry + supTX,
    swayYaw * 0.6 * swayEff + ip.dry,
    swayYaw * 0.9 * swayEff + rp.drz * rRoll + ip.drz + bp.drz + meleeRotZ + (SPRINT_POSE_ROLL * sb + TAC_POSE_ROLL * tb) * carry + supTZ
  );

  // Pooled FX
  updateTracers(dt);
  updateBursts(dt);
  updateBotFlashes(dt);
  tickSmoke(dt, now);   // layer 15: gun-smoke wisps + barrel heat
  updateCasings(dt);
  updateDroppedGuns(dt);   // layer 16
  updateDecals(now);

  updateCompass();
  updateMinimap(now);
  renderFrame(scene, camera);
}
requestAnimationFrame(frame);
