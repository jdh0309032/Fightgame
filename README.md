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

## 같은 와이파이에서 같이 하기 (로그인 불필요)
컴퓨터 한 대(Node 18+)에서:
```
npm install
npm run lan
```
터미널에 뜨는 `http://192.168.x.x:8080` 주소를 같은 와이파이의 폰·PC 브라우저로 열면 같은 월드에 들어옵니다. 포트는 `PORT=9000 npm run lan`처럼 바꿀 수 있습니다. 서버(`server/lan.mjs`)는 게임 파일을 보내 주고 각자의 상태를 중계만 합니다. 서버를 켠 컴퓨터가 꺼지면 멀티도 끊깁니다.

## 맵: 화장실
- **변기**: 빨간 페달을 밟으면 물이 내려가고, 변기 안에 있던 슬라임은 소용돌이에 휩쓸려 25%를 잃고 바닥 배수구로 튀어나옵니다. 변기 안은 작은 슬라임이 혼자 못 나오는 함정입니다(나무 발판 → 테두리로 들어감).
- **세면대**: 수건 경사로로 올라가 세면대 배수구에 들어가면(1.5 L 미만만) 배관을 타고 세면대 아래로 튀어나옵니다.
- **욕조**: 미끄러운 비누 거품 바닥, 주기적으로 거품 분사가 슬라임을 띄웁니다.
- **헤어드라이어**: 주기적으로 바람을 불어 앞쪽 통로의 슬라임을 밀어냅니다.
- 물웅덩이·비누는 미끄럽고, 욕실 매트·수건은 잘 붙습니다. 휴지심은 장애물입니다.
- 최대 크기는 10 L입니다.
