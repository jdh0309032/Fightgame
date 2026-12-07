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

## 멀티플레이
claude.ai 아티팩트의 `room` 기능(presence)으로 동기화합니다. 각자 자기 슬라임을 시뮬레이션해서 보내고, 다른 사람 슬라임은 받아서 그리기·충돌만 합니다. 봇은 가장 먼저 들어온 사람이 돌립니다. 먹힘 판정은 먹힌 쪽이 내리고, 먹은 쪽에 결과를 보냅니다. 먹이 위치는 (번호, 세대) 시드로 모두 같게 정해집니다. room이 없으면(로컬 `npm run dev`) 혼자 하기로 동작합니다.
