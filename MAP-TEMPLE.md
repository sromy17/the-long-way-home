# MAP — Temple Grounds (Prologue map)

Design spec, Nov 27, 2026. Built with the PBR library (Bricks113A
stone, PavingStones153 cobble, Planks037A wood, Rock030 cliffs,
Ground054 dirt). Supports the STORY.md Prologue beats: Vane falls
on the Grand Stairs, the plea happens at the shrine door, the
Driver changes in the keeper's quarters, extraction = the car in
the vehicle court. Training Map stays untouched as the fallback;
maps become switchable builds (own collider set per map).

## Layout (north = -Z, ground level y=0, footprint ~90 x 90)

1. **Gate & Approach (south, z +30..+44)** — free-play player
   spawn. Stone gate: two pillars + lintel. Cobble path north,
   dirt edges, rock cliffs closing the valley on both sides.
2. **Courtyard (center, z +6..+30, ~34 wide)** — main fight
   space. Cobble plaza; center fountain/planter (hard cover);
   wooden market stalls east (soft cover, lanes between);
   crates + barrels west; side alleys west and east for flanks.
3. **Grand Stairs (center, z -2..+6)** — three wide flights with
   landings, rising y 0 -> 6. Stone balustrades = stair cover.
   VANE'S FALL ANCHOR: second landing.
4. **Shrine Terrace & Hall (north, y=6, z -18..-2)** — colonnade
   of stone pillars (overwatch + cover), shrine hall interior
   ~12 x 10: altar, candle stands, wooden double doors.
   SANCTUARY POINT = hall doors.
5. **Keeper's Quarters (west annex, off courtyard)** — small
   interior: cot, locker, window. THE CHANGE happens here
   (temple robe -> action clothes beat). Story player spawn.
6. **Vehicle Court (east, y=2, ramp down from terrace)** —
   service yard behind the hall. THE CAR parked here.
   EXTRACTION POINT = reach the car. Prologue ends, Ch.1 begins.

## Combat design
- 3 lanes: west alley, center stairs, east ramp.
- Verticality: terrace overwatch, hall roof line, bell corner.
- Bot spawns: gate (S), hall doors (N), vehicle court (E).
- Cover rhythm: fountain -> stalls -> balustrades -> pillars.

## Dressing (all optional, never load-bearing)
- Lanterns on pillars (emissive + sparse point lights).
- Cloth banners by the hall doors; trees in the east garden.
- Midgardr pack (if FBX/glTF) = jungle overgrowth pass later.

## Build notes
- ~150 boxes via solidBox/pbrMat; per-map collider list swapped
  on activation; destructible crates belong to their map.
- Player/bot spawn tables live in the map's data block.
