# phone-fps

A browser-based first-person shooter where **your phone is the controller**:
gyro to aim, a thumb joystick to move, a big red FIRE button to shoot.
The game runs fullscreen on your monitor; the phone just sends input over
your local Wi-Fi. Think a scuffed, homemade Call of Duty — in the best way.

## New in v2: the visual upgrade

The arena got a full Modern Warfare-style re-skin — no more flat coloured
boxes. All textures are **procedural** (painted on canvases at runtime:
asphalt, crate planks, concrete, camo, rusty barrels, building windows) and
all models are built from Three.js primitives: sandbag walls, Jersey
barriers, Hesco barriers, a watchtower, two buildings, and soldier bots with
vests, helmets, rifles, and red enemy armbands. Lighting is a warm
late-afternoon sun with soft shadows + ACES tone mapping, and shooting now
has tracers, impact dust/sparks, ejecting shell casings, muzzle smoke,
weapon bob/sway, hit-flash and fall-over death animations on bots, and
"+100" score popups. For a friendly tour of how everything fits together,
read **[HOW-IT-WORKS.md](HOW-IT-WORKS.md)**.

## How it works

```
 iPhone (Safari)                Mac                        Monitor
 controller.html  --WebSocket-->  server.js  --WebSocket-->  game.html (Three.js FPS)
   joystick/gyro/buttons          (relay)                     arena, bots, HUD
```

- `server.js` — tiny Node server (only dependency: `ws`). Serves both pages
  and forwards controller input to the game.
- `game.html` / `game.js` — the FPS: one arena, crates for cover, 6 bot
  soldiers that wander and strafe between cover points, hitscan shooting,
  headshots = instant kill, 5-minute rounds, score + kill feed.
- `controller.html` / `controller.js` — full-screen touch controller:
  left joystick, FIRE / JUMP / RELOAD buttons, gyro aiming with a
  sensitivity slider and recenter button.

## Run it

```bash
cd ~/workspace/phone-fps
npm install     # once — installs `ws`
npm start       # or: node server.js
```

The terminal prints your LAN URLs, e.g.:

```
Game (this machine):  http://localhost:8080/game.html
Phone controller:     http://192.168.1.42:8080/controller.html
```

1. **Monitor:** open the game URL in your browser, click **START**, and hit
   **F11** (or the browser's fullscreen button) to go fullscreen.
2. **Phone:** on the **same Wi-Fi** as the computer, open the controller URL
   in Safari. Turn the phone sideways, tap **Enable Gyro Aim** and allow
   motion access when iOS asks.
3. The game HUD (top-left) flips to "controller: connected ✓" — you're live.

## Controls

| Action | Phone | Keyboard/mouse fallback (on the game page) |
|---|---|---|
| Move | Left joystick | WASD |
| Aim | Tilt/turn the phone (gyro) | Mouse (pointer lock after START) |
| Shoot | Hold FIRE | Hold left mouse button |
| Jump | JUMP | Space |
| Reload | RELOAD | R |
| Aim feel | "Aim speed" slider + Recenter | — |

30-round mag, hold FIRE for full-auto, headshots kill instantly and pay
150 pts (body kills 100). Bots respawn after ~3 seconds.

## Notes / v1 limitations

- **Bots don't shoot back in v1** — the player's health bar is decorative
  for now. It's a target range with moving targets, not a fight. Yet.
- Gyro aiming is delta-based. If pitch feels inverted on your phone, flip
  the sign of `pitchDelta` in `controller.js` (it's commented).
- iOS only delivers gyro data after the permission tap, and only on
  `http://` LAN pages in some iOS versions motion works fine — if the gyro
  button says "unavailable", check Settings → Safari, and that you're not
  in a private tab.
- Collision is simple AABB push-out — you can't walk through crates or
  walls, and that's about as fancy as it gets.

## v2 ideas

- Bots shoot back (player health, damage flash, death/respawn)
- ADS (aim-down-sights zoom on a second phone button)
- Sprint + slide, because of course
- More maps / a second arena layout, minimap
- Score persistence, killstreaks, hit sounds per material
- WebRTC or direct WebSocket (skip the relay hop) for lower latency
