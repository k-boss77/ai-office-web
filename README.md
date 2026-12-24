# AI 회의실 대시보드

승규님 + 구름이 · 자두 · 제미나이 4인 관제판이 첫 화면인 웹 회의실 (정적 HTML/JS, GitHub Pages).

- **관제판(첫 화면)**: 지금 상태 요약 · 4인 카드(승규님·구름이·자두·제미나이, 버드 제외) + Gemini 알바생 보조 카드 · 오늘 할 일 · 새 결정 · 바로가기 4개 · 막힌 일·승인 대기 · 예약·자동화 상태 · 토큰·한도 자리.
  - 모바일(≤640px)에서는 `막힌 일 · 승인 대기`가 최상단, `토큰 · 한도`가 예약 상태 아래.
  - 예약·제미나이 리포트·공용자료함 최근 파일·토큰 자리는 `board-status.json` 스냅샷을 읽는다(24시간 지나거나 없으면 자리 표시).
- Google 로그인 게이트 — 세션 토큰은 `sessionStorage`에만 저장, 401이면 로그인 화면으로.
- 참가자 토글(포함/제외), 1:1 버튼, 전체 회의 버튼 — 표시 이름은 구름이·자두(내부 키는 muse·pickle 그대로).
- 회의 턴 4/6/8/12/20/30 선택(기본 12), 회의 중 +4턴 연장 버튼.
- 피드 5초 폴링, 회의 n/N 배지, 390px 모바일 대응.
- 말풍선: 대표님 오른쪽 노랑(#FEE500), 구름이 연보라, 자두 민트, 록비서 하늘색.

## 배포 전 설정

`config.js`의 두 값을 교체하세요. 비밀값은 절대 넣지 않습니다.

- `RELAY_URL` — Render 릴레이 주소
- `GOOGLE_CLIENT_ID` — Google OAuth 클라이언트 ID (공개 값)

GitHub Pages: 저장소 Settings → Pages → Branch `main` / root.
대시보드 주소(`https://nabdeuk-ai.github.io/ai-office-web`)를
Google OAuth 승인된 JavaScript 원본과 릴레이 `ALLOWED_ORIGINS`에 등록해야 합니다.
