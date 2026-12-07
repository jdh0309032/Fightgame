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

## 맵: 화장실 (40×52)
- **변기**: 빨간 페달을 밟으면 물이 소용돌이치고, 변기 안 슬라임은 빙글빙글 빨려 내려가 배관을 타고(25% 손실) 샤워부스 배수구에서 솟구쳐 나옵니다. 나무 발판 → 테두리로 들어갑니다.
- **세면대**: 수건 경사로로 올라가 배수구에 닿으면(1.5 L 미만) 빨려 들어가 세면대 아래 배관에서 짜내지듯 나옵니다.
- **욕조**: 미끄러운 비누 거품, 거품 분사, 떠다니며 밀어내는 고무 오리.
- **샤워부스**: 주기적으로 물이 쏟아져 슬라임을 납작하게 누르고 흔듭니다. 바닥이 미끄럽습니다.
- **헤어드라이어**: 방 가운데를 가로지르는 바람.
- 체중계·슬리퍼·빨래 바구니·휴지·휴지통·변기솔·비누 등 장애물과 발판, 물웅덩이(미끄러움), 욕실 매트(잘 붙음).
- 완전히 겹치면 큰 쪽이 바로 삼킵니다. 최대 크기 10 L.

## Asset credits

Floor/wall textures and furniture/decor models (`src/assets/`) are from [Poly Haven](https://polyhaven.com) under CC0, compressed with glTF Transform (meshopt + WebP).
