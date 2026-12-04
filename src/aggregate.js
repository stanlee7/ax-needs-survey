// 응답을 보고서용 숫자로 모은다. 개별 응답은 화면으로 내보내지 않는다.
import { TASKS, CATEGORIES, JOBS, WORRIES, AI_USE } from './catalog.js';

export const MIN_GROUP = 5;       // 이보다 적은 부서는 합쳐서 보여 준다
const MIN_CUSTOM_SHARE = 3;       // 직접 적은 업무는 3명 이상 겹칠 때만 이름을 보여 준다
const CAT_OF = Object.fromEntries(TASKS.map((t) => [t.name, t.cat]));
const OTHER_DEPT = '그 외(5명 미만 합침)';
const OTHER_TASK = '직접 적은 업무(합침)';

const score = (t) => (t.perWeek * t.minutes * t.rule) / 5; // ax-task-priority와 같은 식

export function aggregate(survey, responses) {
  const n = responses.length;
  const base = {
    n,
    headcount: survey.headcount || 0,
    size: survey.size || '',
    industry: survey.industry || '',
    createdAt: survey.createdAt || null,
    closed: !!survey.closedAt,
    minGroup: MIN_GROUP,
  };
  if (n < MIN_GROUP) return { ...base, ready: false };

  // 부서: 5명 미만은 합친다. 합친 묶음도 5명 미만이면 가장 작은 부서를 하나 더 넣는다.
  const deptCount = {};
  for (const r of responses) deptCount[r.dept] = (deptCount[r.dept] || 0) + 1;
  const sorted = Object.entries(deptCount).sort((a, b) => b[1] - a[1]);
  const shown = sorted.filter(([, c]) => c >= MIN_GROUP).map(([d]) => d);
  let merged = sorted.filter(([, c]) => c < MIN_GROUP).map(([d]) => d);
  let mergedCount = merged.reduce((s, d) => s + deptCount[d], 0);
  while (merged.length && mergedCount < MIN_GROUP && shown.length) {
    const d = shown.pop();
    merged.push(d);
    mergedCount += deptCount[d];
  }
  const deptLabel = (d) => (merged.includes(d) ? OTHER_DEPT : d);
  const depts = shown.map((d) => ({ name: d, n: deptCount[d] }));
  if (merged.length) depts.push({ name: OTHER_DEPT, n: mergedCount });

  // 직접 적은 업무 이름
  const customCount = {};
  for (const r of responses) for (const t of r.tasks) if (t.custom) customCount[t.name] = (customCount[t.name] || 0) + 1;
  const taskLabel = (t) => (!t.custom || customCount[t.name] >= MIN_CUSTOM_SHARE ? t.name : OTHER_TASK);

  const tasks = {};
  const heat = {}; // 부서 -> 묶음 -> 주당 분
  let totalWeeklyMinutes = 0;
  for (const r of responses) {
    const d = deptLabel(r.dept);
    heat[d] = heat[d] || {};
    for (const t of r.tasks) {
      const name = taskLabel(t);
      const cat = CAT_OF[t.name] || '기타';
      const weekly = t.perWeek * t.minutes;
      const row = (tasks[name] = tasks[name] || { name, cat: name === OTHER_TASK ? '기타' : cat, people: 0, weeklyMinutes: 0, score: 0, ruleSum: 0 });
      row.people += 1;
      row.weeklyMinutes += weekly;
      row.score += score(t);
      row.ruleSum += t.rule;
      heat[d][cat] = (heat[d][cat] || 0) + weekly;
      totalWeeklyMinutes += weekly;
    }
  }
  const taskRows = Object.values(tasks)
    .map((t) => ({ name: t.name, cat: t.cat, people: t.people, weeklyHours: +(t.weeklyMinutes / 60).toFixed(1), score: Math.round(t.score), rule: +(t.ruleSum / t.people).toFixed(1) }))
    .sort((a, b) => b.score - a.score);
  const topTasks = taskRows.slice(0, 10);

  const catTotals = CATEGORIES.map((c) => ({ cat: c, weeklyHours: +(depts.reduce((s, d) => s + ((heat[d.name] || {})[c] || 0), 0) / 60).toFixed(1) }))
    .filter((c) => c.weeklyHours > 0)
    .sort((a, b) => b.weeklyHours - a.weeklyHours);
  const heatmap = {
    cats: catTotals.map((c) => c.cat),
    rows: depts.map((d) => ({ dept: d.name, n: d.n, hours: catTotals.map((c) => +(((heat[d.name] || {})[c.cat] || 0) / 60).toFixed(1)) })),
  };

  const aiUse = AI_USE.map((label, i) => ({ label, n: responses.filter((r) => r.aiUse === i).length }));
  const jobs = JOBS.map((label) => ({ label, n: responses.filter((r) => r.job === label).length })).filter((j) => j.n > 0);
  const worries = WORRIES.map((label) => ({ label, n: responses.filter((r) => r.worries.includes(label)).length })).sort((a, b) => b.n - a.n);

  // 자유 의견: 누가 썼는지 알 수 없게 순서를 섞고 30개까지만
  const wishes = [...new Set(responses.map((r) => r.wish).filter(Boolean))]; // 같은 글은 한 번만
  for (let i = wishes.length - 1; i > 0; i--) {
    const j = (i * 7 + 3) % (i + 1);
    [wishes[i], wishes[j]] = [wishes[j], wishes[i]];
  }

  return {
    ...base,
    ready: true,
    depts,
    jobs,
    aiUse,
    worries,
    topTasks,
    catTotals,
    heatmap,
    totalWeeklyHours: +(totalWeeklyMinutes / 60).toFixed(1),
    top10WeeklyHours: +topTasks.reduce((s, t) => s + t.weeklyHours, 0).toFixed(1),
    wishes: wishes.slice(0, 30),
    courses: recommend(catTotals, worries, aiUse, n),
  };
}

// 응답에서 나온 업무를 실습 주제로 삼는 권장 구성(가격 없음)
function recommend(catTotals, worries, aiUse, n) {
  const out = [];
  const beginners = (aiUse[0].n + aiUse[1].n) / n; // 안 씀 + 가끔
  const topCats = catTotals.slice(0, 2).map((c) => c.cat);
  const practice = {
    '문서와 보고': '보고서, 회의록, 발표자료를 AI로 초안부터 검토까지',
    '메일과 소통': '메일과 안내문을 상황별 틀로 빠르게 쓰기',
    '데이터와 엑셀': '엑셀 취합과 집계를 AI로 줄이고 검산하기',
    '조사와 검색': '출처를 붙인 조사와 동향 정리',
    '영업과 고객': '견적과 제안 메일, 고객 자료 정리',
    '생산과 품질': '점검 기록과 이슈 보고서를 양식에 맞춰 정리',
    '기타': '우리 팀 반복 업무를 골라 직접 줄여 보기',
  };
  if (beginners >= 0.5) {
    out.push({ title: '기초 과정: 생성형 AI 사무 활용', hours: '4시간', why: `응답자의 ${Math.round(beginners * 100)}%가 AI를 안 쓰거나 가끔 씁니다. 같은 출발선을 먼저 맞춥니다.` });
  }
  out.push({ title: `업무 적용 과정: ${topCats.join(', ')}`, hours: '8시간', why: `시간이 가장 많이 드는 묶음입니다. 실습 주제: ${topCats.map((c) => practice[c]).join(' / ')}` });
  if (beginners < 0.5) {
    out.push({ title: '심화 과정: 반복 업무를 스킬과 에이전트로 만들기', hours: '8시간', why: '이미 쓰는 사람이 많아, 자주 하는 일을 한 번 만들어 계속 쓰는 방법까지 갑니다.' });
  }
  const w = worries[0];
  if (w && w.n > 0) {
    const pre = {
      '보안과 정보 유출': '교육 전에 「넣어도 되는 자료, 안 되는 자료」 사내 기준 한 장을 먼저 정하세요.',
      '결과가 정확한지': '교육에 출처 확인과 검산 실습을 넣으세요.',
      '사용법을 모름': '첫 시간은 도구 화면 조작부터 시작하세요.',
      '회사 지침이 없음': '교육 전에 허용 도구와 계정 방침을 정해 공지하세요.',
      '배울 시간이 없음': '4시간씩 나눈 회차와 업무 시간 안 실습으로 잡으세요.',
    }[w.label];
    out.push({ title: `사전 조치: ${w.label}`, hours: '', why: `가장 많이 고른 걱정입니다(${w.n}명). ${pre}`, pre: true });
  }
  return out;
}

// 가짜 예시 조사: 처음 온 사람이 결과 화면을 바로 볼 수 있게 한다
export const DEMO_SURVEY = { depts: ['경영지원', '영업', '생산관리', '품질', '연구소'], size: '300~999명', industry: '제조', headcount: 180, createdAt: null, closedAt: 1 };

export function demoResponses() {
  let seed = 20261204;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  const pick = (arr) => arr[Math.floor(rnd() * arr.length)];
  const plan = [['경영지원', 22], ['영업', 19], ['생산관리', 27], ['품질', 16], ['연구소', 14], ['연구소', 0]];
  const favor = {
    경영지원: ['주간, 월간 보고서 작성', '공문, 품의서 작성', '엑셀 자료 취합', '회의록 정리', '일정 조율'],
    영업: ['견적서와 제안 메일', '메일 작성과 답장', '고객 자료 정리', '실적, 지표 표 만들기', '시장, 경쟁사 동향 정리'],
    생산관리: ['엑셀 자료 취합', '점검 기록, 일지 작성', '데이터 정리와 집계', '주간, 월간 보고서 작성', '자료 대조와 검산'],
    품질: ['불량, 이슈 보고서', '자료 대조와 검산', '점검 기록, 일지 작성', '규정, 문서 찾아보기', '데이터 정리와 집계'],
    연구소: ['자료 조사와 검색', '발표자료 만들기', '번역과 외국어 문서', '기획서, 제안서 초안', '회의록 정리'],
  };
  const jobOf = { 경영지원: '사무, 기획', 영업: '영업, 마케팅', 생산관리: '생산, 품질', 품질: '생산, 품질', 연구소: '연구, 설계' };
  const wishes = ['엑셀 취합을 줄이는 법을 실제 파일로 해 보고 싶어요', '보안 때문에 뭘 넣어도 되는지 기준이 필요해요', '보고서 양식에 맞춰 쓰는 법', '회의록 자동 정리', '영문 메일 빨리 쓰기', '불량 보고서를 사진과 함께 정리하는 법', '견적 메일 틀을 만들어 두고 싶어요', '규정 문서에서 필요한 조항을 빨리 찾는 법', '팀원에게 어떻게 알려 줘야 할지', '', '', '', '', '', '', ''];
  const out = [];
  for (const [dept, c] of plan) {
    for (let i = 0; i < c; i++) {
      const names = [...favor[dept]].sort(() => rnd() - 0.5).slice(0, 3);
      out.push({
        dept,
        job: jobOf[dept],
        aiUse: pick([0, 0, 1, 1, 1, 2, 2, 3]),
        tasks: names.map((name) => ({ name, custom: false, perWeek: pick([1, 2, 3, 5, 5, 10]), minutes: pick([15, 30, 30, 60, 60, 120]), rule: pick([2, 3, 4, 4, 5]) })),
        worries: WORRIES.filter(() => rnd() < 0.38).concat(rnd() < 0.5 ? ['보안과 정보 유출'] : []).filter((v, i, a) => a.indexOf(v) === i),
        wish: pick(wishes),
      });
    }
  }
  return out;
}
