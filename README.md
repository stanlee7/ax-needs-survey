# AI 업무 수요조사 (에이전엘)

교육 담당자가 링크 하나를 돌리면 직원이 3분 안에 「시간이 많이 드는 반복 업무」를 익명으로 답하고, 담당자는 부서별 업무 지도와 품의용 보고서를 받는 무료 도구입니다. 사람에게 점수를 매기지 않고 업무를 모읍니다.

- 화면: 조사 만들기(`/`), 응답(`/s/<코드>`), 결과와 보고서(`/r/<코드>#<열쇠>`), 가짜 예시(`/r/demo`)
- 구성: Cloudflare Workers + 정적 파일 + D1. 로그인, 추적 코드, AI 호출 없음

## 받는 정보와 지우는 때

- 받는 것: 부서, 직무 묶음, AI 사용 정도, 반복 업무와 걸리는 시간, 걱정, 바라는 점(선택)
- 받지 않는 것: 이름, 사번, 메일, 전화번호, 회사명
- 응답 5명 미만이면 결과를 보여 주지 않고, 5명 미만 부서는 합쳐서 보여 줍니다. 직접 적은 업무 이름은 3명 이상 겹칠 때만 보입니다
- 조사는 만든 지 30일 뒤 마감, 마감 90일 뒤 응답과 함께 삭제(매일 한 번 예약 실행). 담당자가 바로 지울 수 있습니다
- 결과 주소의 `#` 뒤 열쇠는 서버 기록에 남지 않도록 주소가 아닌 요청 머리말로 보냅니다

## 계산

- 우선순위 점수 = 주당 횟수 × 1회 시간(분) × 규칙 점수 ÷ 5
- 한 달 예상 절감 시간 = 상위 10개 업무의 주당 시간 × 줄일 비율(기본 30%) × 4.33. 자기 보고 기준 추정이며 금액으로 바꾸지 않습니다

## 실행

```bash
npm install
npx wrangler d1 migrations apply ax-needs-survey --local
npx wrangler dev --port 8799
node test/flow.mjs          # 전체 흐름 확인(서버가 떠 있어야 함)
```

## 배포

```bash
npx wrangler login
npx wrangler d1 create ax-needs-survey      # 나온 database_id를 wrangler.jsonc에 넣기
npx wrangler d1 migrations apply ax-needs-survey --remote
npx wrangler secret put STATS_KEY           # 사용 숫자 조회용 열쇠(선택)
npx wrangler deploy
```

사용 숫자(조사 생성, 응답, 결과 열람, 인쇄, 제안 요청 클릭 수)는 `GET /api/stats`에 `x-stats-key` 머리말을 붙여 봅니다. 개인 정보는 들어 있지 않습니다.

MIT License
