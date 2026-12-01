# CINEMATICS — how THE LONG WAY HOME gets the movie feel

*Written Nov 22, 2026 at Shravan's direction: cutscenes must play like a movie
(RDR / Assassin's Creed / the MW campaign openings), with characters actually
performing — not standing around while text scrolls.*

## What those games actually do (the recipe)

1. **Real-time in-engine scenes.** Actors (models) perform on a set while a
   directed camera cuts between shots. Never pre-rendered video.
2. **Camera language.** Wide establishing → push-in → over-the-shoulder →
   close-up on the line that matters. Cuts land ON dialogue beats, not randomly.
3. **Blocking.** Characters walk between marks, turn, kneel, help each other
   up. Movement IS the storytelling.
4. **Sound carries half the emotion.** Room tone, footsteps, cloth, a door —
   then music under the dialogue. MW feels huge because of layered audio and
   SILENCE right before the big moment.
5. **The MW title card.** Location / date / name stamped on screen in the
   satellite-zoom intro. Instant production value, nearly free to build.
6. **Restraint.** The camera is calm. Amateurs shake everything; movies hold
   still and let the actors move.

Our honest ceiling: no facial mocap / lip-sync (those studios capture faces).
We counter with body performance, camera, pacing, and sound — which is most
of the effect.

## Our cutscene director (build spec, Prologue first)

- **Shot system:** each scene is a list of shots { camera position/target or
  a slow dolly between two points, duration or "until cue", letterbox on }.
  Cuts are hard cuts (movie grammar), with optional 0.3s fades to black
  between locations.
- **Actor system:** characters are the same rigged models as gameplay.
  Each actor gets a cue track: walk to mark (speed, clip), play clip X at
  time T (Stumbling, Kneeling, Getting Up, Talking, Pointing, Praying,
  Carrying…), face direction, hold. Reuse the bot animation pools +
  crossfade machinery — actors are bots with a script instead of an AI.
- **Dialogue:** subtitle bar (name + line), letterbox top/bottom, skip
  button, auto-advance on clip-end cues. Voice = later option (Kokoro TTS
  exists in the BRINA stack); v1 ships subtitles + music + SFX so the scene
  plays complete.
- **Player hand-off:** scene ends by fading the letterbox out and dropping
  the camera INTO the Driver's head (first person) — the MW move. The
  outfit-change beat in the Prologue is the perfect first use: third-person
  reveal of the action look, then snap to first person = "you are him now."

## Picture (three.js tricks that read as "cinematic")

- Letterbox bars (CSS/canvas overlay, animated in/out).
- Per-chapter color grade (already-planned post pass): Desert = hot/warm,
  Ship = steel teal, Snow = cold blue-white + fog, Town = pink/gold dusk.
- Fog + depth: cheap atmosphere sells scale more than geometry does.
- Camera micro-behavior in scenes: 1–2% handheld drift on close-ups, dead
  still on wides. Never shake gameplay-style in a dialogue scene.
- Lighting per scene: one key light direction, motivated (window, sunset,
  lantern). The HDRI pipeline already gives us this cheaply.

## Sound design (the cheapest elevation we own)

- Scene beds: wind/temple bells (Prologue), ship engine hum, snow wind,
  festival crowd — synthesized/looped ambience per chapter.
- Foley on cues: footsteps on the stairs, cloth when he helps the man up,
  the car door in the finale. Small sounds, huge realism.
- Music: one melancholy piano/string motif for the Driver (his theme),
  tension pulse for the Handler's calls. Even 2 motifs = a score.
- The silence rule: cut music + ambience 0.5s before a reveal line
  (the Snow chapter's "You were there." gets NO music. None.)

## Gameplay cinema (outside cutscenes)

- MW title cards at chapter starts (location/date stamp + slow zoom).
- Hit-stop (60–90ms freeze on kill) and a restrained FOV kick on sprint —
  already in the juice list; keep them SUBTLE.
- Kill confirm sound + compass bar (planned) — information presented like
  a film HUD, minimal and clean.

## Build order

1. Prologue scene with the director v1 (shots + actor cues + subtitles +
   letterbox + hand-off to first person). Cast: Driver (2 looks), Defector,
   Kid. Performance clips from Mixamo (free download list lives in
   CASTING.md).
2. Grade + fog per chapter as the chapter maps arrive.
3. Ambience/foley pass per scene; music motifs when the scenes stand up.
4. Title-card system with Chapter 1 (Desert).

*Law: a cutscene is a scene, not a slideshow — if nobody moves, it's not
finished.*
