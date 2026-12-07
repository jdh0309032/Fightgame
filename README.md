# Slime Survival (prototype)

Three.js + TypeScript (Vite) mobile 3D slime survival test. A 75-second round, you + 3 AI.

```
npm install
npm run dev      # --host is on, so you can open it from a phone on the same network
```

- Controls: touch anywhere and drag to move that way (longer drag = stronger). With a mouse, drag the same way. R restarts.
- Tuning: in the ☰ menu at top-left, adjust 점성 (viscosity), 모이는 힘 (gather), and 모서리 버팀 (edge hold).

| File | Role |
|---|---|
| `src/xpbd.ts` | 16-node cluster PBD: plastic rest lengths, surface tension, shear thinning, wet friction, overhang/hanging-load/release at edges |
| `src/metaballSurface.ts` | Marching cubes over each slime's bounding box, wet transmissive material, eyes |
| `src/combatRules.ts` | Pounce → head-on → bite side/back → graze, checked once per pair in that order |
| `src/botAI.ts` | Biter, pouncer, collector bots; imperfect ledge caution |
| `src/arena.ts` | Plateau → 3 steps → slope → lower floor (open sides and end) + narrow bypass; collision and ground queries |
| `src/main.ts` | Round loop (fixed 1/60 s, 4 substeps), touch input, camera, HUD |
