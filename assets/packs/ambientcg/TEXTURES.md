# Texture library — ambientCG (all CC0, 2K JPG, PBR)

Downloaded Nov 27, 2026. Each set: Color / NormalGL / Roughness /
AmbientOcclusion / Displacement. Source: https://ambientcg.com —
file pattern `https://ambientcg.com/get?file=<Id>_2K-JPG.zip`.

| Set | Job in the game |
|---|---|
| Bricks113A | Warm sandstone block — temple walls, stairs, pillars |
| PavingStones153 | Weathered cobblestone — temple courtyard, paths |
| Planks037A | Wood planks — doors, beams, bridges, crate upgrade |
| Concrete034 | Concrete — modern structures, training re-skin |
| Ground054 | Sand/dirt — desert chapter ground, temple grounds edge |
| Rock030 | Rock face — mountain around the temple |

Rules: Three.js uses the **NormalGL** maps (OpenGL convention).
Materials are built by the material library in game.js — one
`pbrMaterial(setId, repeat)` call per surface, never hand-rolled.
