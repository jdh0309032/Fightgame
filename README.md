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

## 로비
시작하면 로비가 뜹니다. 이름, 맵(3종), 스킨(11종, 모두 무료)을 고르고 **시작**. 같은 맵을 고른 사람끼리만 만납니다. 게임 중 ☰ 메뉴의 **로비**로 돌아갈 수 있습니다.

## 맵
- **🚽 화장실·욕실**: 스펀지(쏙 흡수돼 숨음 → 밀면 짜져서 발사), 누운 콜라병(들어가 숨음 → 밀어서 흔들면 펑 발사, 큰 슬라임은 못 들어감), 물 채운 욕조(헤엄·거품 속에 숨기·고무 오리), 비눗방울(욕조 거품·버블머신에서 나와 작은 슬라임을 세면대·선반 위로 태워감), 변기 물 내림 → 바닥 배수구 분수, 샤워 물줄기 → 배수구 → 세면대 → 세면대 밑 배관, 샴푸 미끄럼길, 끈적한 콜라 웅덩이, 치약 디스펜서(먹이).
- **🍳 식당 주방**: 가스레인지 화구(닿으면 줄어듦), 서빙 리프트, 컨베이어 경사로, 회전 쟁반, 푸딩 트램펄린, 싱크 배수구 ↔ 바닥 배수구, 쌀 포대 디스펜서, 선풍기 바람, 굴러다니는 오렌지.
- **🏊 수영장**: 물에 뜨고 헤엄치기, 주기적인 파도, 미끄럼틀 타워, 다이빙대, 바닥 분수, 아이스크림 카트(먹이), 튜브·비치볼, 스키머 배수구 → 타워 꼭대기.

## 숨기
스펀지·콜라병 속, 욕조 거품 안에 있으면 봇이 찾지 못합니다. 앞을 가리는 가구는 반투명해집니다.

## 스킨
클리어 젤리, 글리터, 버터, 클라우드, 아발란체, 홀로그램, 플로암, 피시볼, 스프링클, 계란(노른자), 민트초코, 버블티, 꿀, 우주, 용암, 야광, 황금.
