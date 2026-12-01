# Research #2 — Movement, Gunplay Feel, Maps & the Layering Roadmap

*Tonight's working doc. Companion to RESEARCH.md (asset packs / model loading — not repeated here).*
*Roadmap rule from Shravan: movement and core feel FIRST, then layer features on top.*
*Every hard number below names its source. Anything we couldn't verify is marked **[approx]** or **[tuned]** — those are starting points for playtesting, not facts.*

---

## 1. MOVEMENT — the priority

### 1.1 What "CoD movement" actually is

CoD movement isn't one mechanic, it's a stack of small, fast, forgiving systems:

- **Fast base speed + even faster sprint tiers.** Three gears: base move, sprint, tactical sprint. Real numbers below.
- **Near-instant direction changes.** CoD strafing feels snappy because ground acceleration is very high and friction is tuned so you stop almost the moment you release the stick — no ice-skating.
- **Sprint-out / sprint-to-fire delay.** When you stop sprinting, the gun takes ~200ms to come back up. This tiny delay is the tax on sprinting and the reason slide-canceling exists.
- **Slide + slide-cancel.** Sprint → crouch = slide (fast, low profile, momentum kept). Cancel the slide early (crouch again in MW19; jump in MW3) and you stand back up at speed — in MW19 it also **refreshed your tactical sprint**, which is why movement players chained it constantly ([Twinfinite](https://twinfinite.net/guides/modern-warfare-slide-cancel/), [Dexerto](https://www.dexerto.com/call-of-duty/how-to-slide-cancel-in-modern-warfare-3-2332662/)).
- **Mantling.** MW19 made climbing over waist-to-chest-high cover automatic and fast — you flow over crates and walls instead of stopping at them.
- **ADS strafe matters.** In gunfights you move at ADS speed, and modern CoD tunes attachments around it — post-Season-4 MWIII design literally shifted the meta from sprint stacking to ADS strafing ([FinalBoss MWIII guide](https://finalboss.io/call-of-duty-modern-warfare-iii-movement-hipfire-gunsmith-kill-block-guide)).
- **Forgiveness everywhere.** Generous mantle prompts, slide out of almost anything, jump that just works. Nothing in CoD movement ever says "no."

### 1.2 Real CoD speed numbers (sourced)

**MWIII, post-Season-4 (2024)** — from the FinalBoss movement guide:

| State | Speed |
|---|---|
| Base move | 4.8 m/s (was 5.0) |
| Sprint | 5.5 m/s (was 5.7) |
| Tactical sprint | 6.8 m/s (was 7.0) |

**MW4-era M4 stats** — community stat sites ([GGRanked M4](https://ggranked.com/games/call-of-duty-modern-warfare-4/meta/weapons/m4), cross-checked against [codmunity.gg](https://codmunity.gg/compare/mw4/m4-vs-oden)):

| State | Speed |
|---|---|
| Base move (AR in hand) | 4.70 m/s |
| Strafe speed | ~3.6 m/s |
| ADS move speed | ~2.5–2.9 m/s |
| Crouch move | 2.20 m/s |
| Sprint | 6.18 m/s |
| Tactical sprint | 7.26 m/s, ~6 s duration |
| Sprint-to-fire | 210 ms |
| ADS in | 240 ms |

SMGs run ~5–8% faster across the board; LMGs slower. Weapon class = movement class. That's a design lever we get for free later.

### 1.3 The tech recipe underneath (how WE implement it)

CoD's own engine is proprietary, but the industry-standard recipe that produces this feel is the **Quake/Source movement model**, and it's simple enough to write in an evening:

**The core trick — projection-capped acceleration.** Instead of capping your velocity directly, each frame the game:
1. Projects your current velocity onto your *wish direction* (where you're pushing).
2. Adds acceleration only up to the max speed **along that projection**.

Because only the projection is capped, turning while moving doesn't bleed speed the way naive velocity-clamping does — movement feels fluid instead of sticky. This is the exact mechanic that makes air-strafing/bunnyhopping possible in Quake/Source, explained step-by-step with code in [Bunnyhopping from the Programmer's Perspective](https://tanami.org/archive/Bunnyhopping%20from%20the%20Programmer%27s%20Perspective.html). We don't need bunnyhopping — we need the ground feel, and the same function gives it.

**Ground friction.** Quake III's shipped constants: friction `6`, stop-speed `100` units — each frame on the ground, speed drops by `speed × friction × dt` (floored at the stop speed), which produces that "stop on a dime but never feel stuck" character ([frameadvance.net, Quake III source claims](https://frameadvance.net/claims/quake3/)). Source engine uses friction `4` with the same structure.

**The three.js translation (what we actually write):**
- Fixed set of states: `ground` / `air`, each with its own accel + friction values.
- Ground: accel high (~60–80 m/s² effective via the projection function), friction ~8–10 → time-to-full-speed ≈ 0.12–0.2 s, stop time ≈ 0.05–0.14 s. Those two windows are the published "snappy shooter" feel targets ([Roblox movement-feel reference, GitHub](https://github.com/plaquediplomatique-cloud/roblox/blob/HEAD/.claude/skills/roblox-movement-feel/SKILL.md)).
- Air: accel low, projection cap does the work → slight air control, no flying.
- Velocity is **never** set directly from input; input only feeds the accel function. That's the whole secret. Direct velocity = floaty tutorial feel.

**The feel layer on top of the math** (cheap to add, huge payoff):
- **Head-bob** tied to *distance travelled*, not time, so steps match stride; amplitude small (~0.03–0.05 m), disabled/reduced while ADS.
- **FOV kick:** base FOV ~80 (vertical-ish feel; CoD default is 80) → +5–7° while sprinting, +10° tactical sprint, lerped smoothly (exp smoothing, ~8/s). Sprint FOV kick of +4–8° is the standard shooter range (same feel-targets source as above).
- **Landing dip:** camera dips ~0.08–0.12 m on landing with a spring back up, scaled by fall speed. Sells weight.
- **Coyote time ~0.1 s + jump buffering ~0.12 s:** you can still jump for 100ms after running off a ledge, and a jump pressed slightly before landing fires on landing. Both windows in the 0.08–0.15 s range per the feel-targets reference. Invisible when they work, infuriating when absent.
- **Camera/weapon separation:** aim (yaw/pitch) is pure; bob, dip, recoil, and sway are *render-only offsets* layered on top, so juice never corrupts aim.

### 1.4 Jump & gravity **[approx — no official CoD source publishes these]**

CoD jump height is commonly measured by players at roughly **1.0–1.2 m** (clears waist-high cover, needs mantle for chest-high). Games like CoD use exaggerated gravity (~2× Earth) so jumps feel powerful, not floaty. Our starting point:

- Gravity: **22 m/s²**, slightly stronger while falling (×1.15) for a snappy arc.
- Jump velocity: **~7 m/s** → apex ≈ 1.1 m, airtime ≈ 0.65 s.
- Mantle trigger: any ledge between ~0.5 m and ~1.4 m in front of you while moving forward → auto-vault in ~0.35 s.

### 1.5 OUR MOVEMENT SPEC — implement exactly this, then tune

| Parameter | Start value | Source / note |
|---|---|---|
| Base move speed | 4.7 m/s | Real (MW4 M4, GGRanked) |
| Strafe speed | 3.6 m/s | Real (MW4 M4) |
| Backpedal | ~3.4 m/s **[tuned]** | Slightly slower than strafe, CoD-style |
| Sprint | 6.2 m/s | Real (MW4 M4: 6.18) |
| Tactical sprint | 7.3 m/s, 4 s burst, recharges while normal-sprinting | Real speed (7.26); duration **[tuned]** down from 6 s for small maps |
| Crouch move | 2.2 m/s | Real (MW4 M4) |
| ADS move | 2.6 m/s | Real (MW4 M4: 2.51–2.89) |
| Sprint-to-fire | 210 ms | Real (MW4 M4) |
| ADS time | 240 ms | Real (MW4 M4) |
| Ground accel | Projection model, time-to-full ≈ 0.15 s | Feel target (0.12–0.2 s window) |
| Ground friction | Stop in ≈ 0.1 s | Feel target (0.05–0.14 s window); Q3 friction 6 is the ancestor |
| Air control | Projection accel, low (~15% of ground) | Quake/Source model **[tuned]** |
| Jump | v = 7 m/s, g = 22 m/s², apex ≈ 1.1 m | **[approx]** CoD jump height |
| Coyote / buffer | 0.10 s / 0.12 s | Feel targets |
| Slide | From sprint/tac-sprint + crouch: initial speed = current speed × 1.05, decays over ~0.8 s, camera drops to ~0.9 m; cancel any time after 0.15 s with crouch/jump, cancel restores sprint | Mechanic per Twinfinite/Dexerto; timings **[tuned]** |
| Mantle | Auto, 0.5–1.4 m ledges, 0.35 s | MW19 mechanic; timings **[tuned]** |
| FOV | 80 base → 86 sprint → 89 tac sprint | CoD default 80; kick **[tuned]** in +4–8° norm |
| Head-bob | 0.04 m amp, distance-based, off in ADS | Feel recipe |
| Landing dip | 0.1 m spring dip, scaled by fall speed | Feel recipe |

**Playtest rule for Layer 0:** if running in a straight line, strafing, and slide-canceling around an empty greybox doesn't already feel good, nothing on top will save it. We stay on this layer until it does.

---

## 2. GUNPLAY FEEL — the layer right after movement

### 2.1 The reference gun: MW19 M4A1 (real datamined numbers)

From the community MW2019 damage chart (datamined values, [Google Sheets](https://docs.google.com/spreadsheets/d/16iix-mU_t58GbZ7zgxvqnuvAHQqQg_P-7n6BRR5ogzI/edit)):

| Stat | Value |
|---|---|
| Damage | Head 42 · Chest 28 · Stomach 28 · Limbs 28 (vs 100 HP multiplayer health) |
| Fire rate | 800 RPM |
| Shots to kill | 3 head / 4 chest |
| TTK (chest, perfect accuracy) | **225 ms** |
| ADS time | ~216 ms |
| Mag | 30 (60 in the chart is the Warzone/extended context — MP standard is 30) |

MW19's whole identity was that ~200–300ms TTK — fights end *fast*, which is why movement and positioning matter so much. Cross-check: [ExpertBeacon M4 vs SCAR](https://expertbeacon.com/which-is-better-m4a1-or-scar/) lists M4 sprint-out 228 ms, ADS 196 ms, 4 STK at 15 m, ~300 ms TTK — same ballpark, small source-to-source variance.

### 2.2 Our starting gun spec

| Parameter | Start value | Note |
|---|---|---|
| Health | 100 HP, regen after 5 s out of damage | CoD MP standard |
| Damage | 42 head / 28 body to ~25 m, then falloff to 22 (5 STK) past ~40 m | MW19 M4 profile; falloff breakpoints **[approx]** |
| Fire rate | 800 RPM, full auto | Real |
| TTK target | ~225 ms chest at close range | Falls out of the two numbers above |
| ADS time | 240 ms | Matches movement spec |
| Hipfire spread | Noticeable cone (~2–3°), grows while moving/jumping | CoD hipfire is for emergencies **[tuned]** |
| ADS spread | Near-zero; accuracy comes from recoil control | CoD model |
| Recoil | Mostly vertical climb with a slight rightward drift + per-shot camera kick that recenters (viewkick + centerspeed in CoD terms); pattern is *learnable*, not random | **[tuned]** — start ~0.55° vertical kick/shot, ~0.15° horizontal jitter, camera returns ~70% between shots |
| Crosshair bloom | Dynamic crosshair that expands with movement/fire and contracts when still/ADS | Pure feedback — the spread is real, the crosshair just shows it |
| Hit feedback | Hitmarker (white) · headshot marker (red/longer) · kill marker + sound tick · damage direction indicator when hit | Non-negotiable juice; CoD feel lives here as much as in damage numbers |

### 2.3 Aim assist for OUR controller (gyro + touch)

Console CoD aim assist has three distinct mechanisms ([GearGeeks aim-assist breakdown](https://geargeeksgaming.com/controllers/aim-assist/), [GamePathGuides](https://gamepathguides.com/controller-aim-assist-settings-explained.html)):

1. **Slowdown/friction** — turn rate drops when the crosshair is near a target. Prevents overshoot.
2. **Rotational** — while you're actively giving input, the game adds rotation to track a moving target.
3. **Magnetism/bullet bend** — shots that barely miss get bent in. Rare on crosshair; bullet-side in some games.

COD Mobile's gyro implementation is the closest cousin to ours: gyro modes are **On / While ADS / Off**, with separate sensitivity per scope level and a small **deadzone (~1–2%)** recommended to kill hand-shake drift ([TouchTapPlay](https://www.touchtapplay.com/how-turn-on-gyroscope-in-cod-mobile/), [BlackIbex gyro tuning guide](https://blackibexstudio.com/how-to-fine-tune-gyroscope-sensitivity-for-cod-mobile)). Gyro is treated as a *precision* input there — fine aim — while big turns come from touch/stick.

**Our recipe (gyro is our primary aim, so we assist it gently):**
- **Slowdown only, to start:** when a bot is within ~3° of screen center, scale gyro turn rate to ~0.55×. Invisible, kills the overshoot problem that makes gyro feel bad.
- **Tiny deadzone (1.5%)** on gyro input + smoothing (lerp ~20/s) to remove hand tremor.
- **No rotational, no bullet bend in v1.** Add a whisper of rotational tracking later ONLY if playtests say tracking strafing bots feels impossible. Assist you can feel is assist that's too strong.
- Recoil control assist: while firing, gyro pitch gets a small downward bias compensation (~30% of recoil) — this is what CODM gyro players effectively do by tilting; doing a bit for them makes full-auto feel right. **[tuned, playtest decides]**

---

## 3. MAPS / LEVELS

### 3.1 CoD map philosophy, distilled

- **Three lanes, always.** Left / center / right routes from spawn to spawn, with cross-connectors between them. Players always know where enemies *can* come from. Shoot House is the textbook case — official Intel divides it into north lane (Forklift, Containers, Back Alley), center lane (Underpass, Center, Main Street), south lane (Courtyard, Junkyard, Shanty Town) ([callofduty.com Tactical Map Intel](https://www.callofduty.com/ca/fr/call-of-duty/2019-11/Modern-Warfare-Tactical-Map-Intel-Shoot-House)).
- **Near-symmetry.** Both spawns get mirror-image choices so the map is fair and learnable; asymmetry lives in dressing, not in route timing.
- **Sightlines are rationed.** One or two long lanes (for the one long sightline per map), everything else broken up by cover every few meters. No spot should see more than ~2 lanes.
- **Head-glitch spots:** cover ~1.1–1.3 m tall you can shoot over while only your head shows. Deliberately placed, facing lane entrances. (This is why our mantle/jump heights matter — the whole geometry vocabulary is built around ~1.2 m.)
- **Power positions:** one or two elevated spots (Shoot House's Office windows overlooking center + Containers) that see a lot but are exposed from multiple angles and have limited exits — strong, never safe.
- **Constant engagement on small maps:** Shoot House is one of the smallest 6v6 maps; you should be in a fight within ~5 seconds of spawning. For 1-player-vs-bots, smaller is better — bots don't need downtime either.
- **Spawn logic (basics):** CoD spawns evaluate *danger* — prefer points far from visible enemies and recent deaths, flip spawns when a team pushes too deep. Our simplified version: score each spawn point by distance to nearest bot + line-of-sight to any bot, pick the safest; add the two end bases as anchors so the flow stays lane-shaped.

### 3.2 How maps get built fast (the workflow we copy)

**Greybox first.** The entire map as untextured boxes at final scale — lanes, cover heights, sightlines — playable and fun *before* a single texture exists. Then a dressing pass (real props, textures, decals), then a lighting pass. This is the same iteration-pass structure the viral vibecode clones used (gameplay pass → graphics pass) and it's why Layer 0 of our roadmap is a greybox sandbox, not a pretty map.

### 3.3 Map concept A — "TRAINING YARD" (Shoot House-style CQB)

*The first real map. A desert military live-fire course — and conveniently, exactly what the free military prop packs dress well.*

- **Size:** ~55 × 45 m. Fight within 5 s of spawn.
- **Lanes:**
  - **North — "Containers":** two rows of shipping containers with gaps; a climbable container stack mid-way (mantle up, drop down). Choppy, close-range.
  - **Center — "Main Street":** the one long sightline, broken once in the middle by a wrecked helicopter (or truck) husk — the Shoot House centerpiece homage. Wooden target walls at both ends as head-glitch spots.
  - **South — "Junkyard":** wrecked cars and scrap piles, tight corners, the flank route; a low shanty building you can enter with two doorways.
- **Power position:** a small raised **office/scaffold** mid-north overlooking center + containers, stairs on both sides (Shoot House's Office exactly) — exposed from junkyard side.
- **Cross-connectors:** two — an underpass/gap mid-center and a back alley behind the office.
- **Props list:** shipping containers ×8, wrecked cars ×4, concrete barriers ×10, sandbag lines ×4, wooden target walls ×6, scaffold/office structure, heli or truck husk centerpiece, crates/barrels filler.
- **Why it's fun:** every lane plays differently (snipe center, brawl north, sneak south), the office is a king-of-the-hill magnet, and the small size means bots keep the pressure constant.

### 3.4 Map concept B — "DEPOT NIGHT" (warehouse / vertical)

*Second map, teaches us interiors + verticality + a lighting change.*

- **Size:** ~60 × 50 m, one big warehouse center, yard around it.
- **Lanes:**
  - **West — "Loading Yard":** truck trailers and forklift cover, open-ish, mid-range.
  - **Center — "The Warehouse":** interior with shelving aisles (tight, shotgun/SMG energy), a **mezzanine catwalk** running the length inside (power position #1), skylight light shafts.
  - **East — "Tank Farm":** round fuel tanks and pipes outside, circular cover, flank route with the map's second-longest sightline down the back fence.
- **Power positions:** mezzanine (inside) + a guard tower in the tank farm (outside) — they counter-snipe each other across the map, which creates a natural story every match.
- **Twist:** dusk/night lighting with floodlights — same greybox bones, totally different mood, and it stress-tests our lighting pipeline.
- **Props list:** warehouse shell + shelving units ×8, trailers ×3, fuel tanks ×4, pipes, catwalk structure, guard tower, pallets/crates, floodlight poles.
- **Why it's fun:** indoors/outdoors contrast, vertical fights on the catwalk, and the two power positions dueling gives bots-vs-player matches a front line.

---

## 4. LAYERING ROADMAP — build order

*Rule: every layer ends in something playable. We never build two layers without a playtest between them. Effort: S = an evening chunk, M = a solid session or two, L = a weekend-scale push.*

| Layer | What it adds | Effort | "Done" looks like |
|---|---|---|---|
| **0 — Movement sandbox** | Greybox flat arena + a few boxes at 1.2 m; the full movement spec from §1.5 (accel/friction model, sprint tiers, slide + slide-cancel, mantle, jump, FOV kick, head-bob, landing dip, coyote/buffer). Phone gyro look + touch joystick feeding it. | M | Running, strafing, slide-canceling and mantling around an empty greybox *feels like CoD*. This is the whole game right now and it's already fun. |
| **1 — Gunplay** | One AR built to §2.2: hitscan, recoil pattern, ADS, hipfire spread, reload, hitmarkers + kill feedback, crosshair bloom, our gyro slowdown assist (§2.3). Stationary + strafing target dummies. | M | Shooting a dummy at 10/25/40 m feels right; TTK matches the table; you can control a full mag's recoil with gyro. |
| **2 — Bots that fight back** | Bot soldiers: simple state machine (patrol lane → engage → strafe/crouch → push or hold), CoD-ish accuracy (misses scale with your movement — standing still = death, strafing = life), respawn + our danger-scored spawn system. Player health + regen + death/respawn. | L | First real matches vs bots on the greybox. You can die. Scoreboard works. |
| **3 — First real map** | Training Yard (§3.3) greyboxed, playtested for lane flow, *then* dressed with the free packs + lighting pass. | M (greybox S, dressing M) | A match on Training Yard has a front line, the office gets fought over, no lane is dead. |
| **4 — Game modes** | FFA vs bots + TDM (bot teammates, simple) as the base; then the fun one: **Waves** — endless bot waves, escalating count/speed, between-wave breather. (Zombies-style without zombie models — "rogue bots" skin is fine at our scale.) | M | You can pick a mode from a menu and each plays a full loop start→end→restart. |
| **5 — Score & streaks** | Killstreak-lite: 3 kills = radar sweep (bots pinged on a minimap), 5 = airstrike on a marked lane, 7 = attack drone/ally bot drop-in. Score popups, medals (Double Kill, Revenge — text + sound). | S–M | Chasing a streak changes how you play a match. The airstrike makes you grin the first time. |
| **6 — Sound pass** | Real gunshot/reload/footstep/ hitmarker audio from the CC0 packs (see RESEARCH.md), distance falloff, slide/mantle foley, announcer-lite (kill confirm beeps → streak callouts). | S | The game sounds 70% more expensive than it is. Sound is the cheapest graphics. |
| **7 — Menu / lobby polish** | Title screen, mode select, settings (gyro sensitivity, FOV, assist strength — the CODM-style settings page), pause, post-match score screen. | S | It boots like a game, not a tech demo. A friend could pick it up and play without you explaining. |
| **8 — Second map + stretch** | Depot Night (§3.4). Stretch goals if we're still hungry: second weapon class (SMG with the faster movement table from §1.2), slide-cancel leaderboard in Waves, phone-as-controller spectator mode. | M–L | Two-map rotation; the project is officially "a game." |

**Sequencing note:** Layers 0–2 are the game. Everything after is content. If time ever gets tight, we cut from the bottom of the list, never from Layer 0.

---

## 5. REPLICA REALITY CHECK — honest version

**What "almost a replica" CAN mean for us:**
- **The feel is genuinely copyable.** Movement speeds, TTK, sprint-to-fire delays, slide mechanics, FOV kicks — these are just numbers and curves, and most of the real ones are publicly documented (this doc is full of them). When the Mario Kart vibecode clone from the reel "felt like Mario Kart," it wasn't the graphics — it was physics values + a real character model + iteration passes. Feel is math, and math is free.
- **The structure is copyable.** 3-lane maps, power positions, spawn logic, streaks — design patterns, not technology.
- **The look can get surprisingly close at a glance** — real CC0 models + HDRI lighting + PBR textures (RESEARCH.md) gets you "wait, that's a browser game?" screenshots.

**What it CAN'T mean:**
- **Animation.** CoD has thousands of hand-tuned/mocapped animations blended seamlessly (mantles, slides, weapon handling from every angle). We have procedural camera moves and simple model animation. Our slide will *play* like CoD; it won't *look* frame-identical.
- **Asset density & destruction.** MW maps have orders of magnitude more bespoke geometry, decals, and detail than free packs + greybox dressing. Our maps will read as "inspired by Shoot House," not "is Shoot House" — which is also the legally safe side of the line.
- **Netcode-scale multiplayer.** Real CoD is 6v6+ networked with server authority and lag compensation. Ours is vs bots on one machine — which, honestly, is also why ours can be *more* responsive: zero ping.
- **Audio production.** Licensed packs get us good gunshots, not MW's layered, distance-aware soundscape.

**The vibecode-clone lesson, stated plainly:** the viral clones didn't win by matching the original asset-for-asset. They won by (1) nailing the core loop's *numbers*, (2) dropping in real models so the eye believes it, and (3) iterating in passes — gameplay, then graphics, then polish — instead of trying to build the final thing in one shot. That's exactly the roadmap in §4. "Almost a replica" = *a friend who plays CoD picks up the phone, slide-cancels around Training Yard, and says "yo, this feels like CoD."* That is achievable, and it's the target.

---

## Sources

- Movement speeds (MWIII S4): https://finalboss.io/call-of-duty-modern-warfare-iii-movement-hipfire-gunsmith-kill-block-guide
- Movement/weapon stats (MW4-era M4): https://ggranked.com/games/call-of-duty-modern-warfare-4/meta/weapons/m4 · https://codmunity.gg/compare/mw4/m4-vs-oden
- Slide-cancel mechanics: https://twinfinite.net/guides/modern-warfare-slide-cancel/ · https://www.dexerto.com/call-of-duty/how-to-slide-cancel-in-modern-warfare-3-2332662/ · https://www.rockpapershotgun.com/call-of-duty-modern-warfare-3-slide-cancel
- MW19 M4A1 damage data (community datamine chart): https://docs.google.com/spreadsheets/d/16iix-mU_t58GbZ7zgxvqnuvAHQqQg_P-7n6BRR5ogzI/edit · cross-check: https://expertbeacon.com/which-is-better-m4a1-or-scar/
- Quake/Source accel model: https://tanami.org/archive/Bunnyhopping%20from%20the%20Programmer%27s%20Perspective.html · Q3 friction constants: https://frameadvance.net/claims/quake3/
- Feel targets (accel windows, coyote/buffer, FOV kick): https://github.com/plaquediplomatique-cloud/roblox/blob/HEAD/.claude/skills/roblox-movement-feel/SKILL.md · FPS controller structure: https://github.com/wisdomabeladah/summer/blob/HEAD/library/skills/fps-controller/SKILL.md
- Aim assist mechanisms: https://geargeeksgaming.com/controllers/aim-assist/ · https://gamepathguides.com/controller-aim-assist-settings-explained.html
- COD Mobile gyro: https://www.touchtapplay.com/how-turn-on-gyroscope-in-cod-mobile/ · https://blackibexstudio.com/how-to-fine-tune-gyroscope-sensitivity-for-cod-mobile
- Shoot House design (official): https://www.callofduty.com/ca/fr/call-of-duty/2019-11/Modern-Warfare-Tactical-Map-Intel-Shoot-House · https://www.callofduty.com/guides/multiplayer-maps/call-of-duty-guides-modern-warfare-iii-multiplayer-map-guide-shoot-house
