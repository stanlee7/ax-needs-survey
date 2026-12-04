// 에이전엘 AI 업무 수요조사: API와 화면 연결, 90일 삭제 예약
import { TASKS, CATEGORIES, JOBS, WORRIES, AI_USE } from './catalog.js';
import { aggregate, demoResponses, DEMO_SURVEY } from './aggregate.js';

const DAY = 86400000;
const MAX_RESPONSES = 3000;   // 조사 하나가 받는 응답 상한
const MAX_CREATE_PER_HOUR = 120; // 전체 조사 만들기 상한(남용 방지)
const AUTO_CLOSE_DAYS = 30;
const DELETE_AFTER_CLOSE_DAYS = 90;

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
const bad = (msg, status = 400) => json({ error: msg }, status);

function randomId(len) {
  const abc = 'abcdefghjkmnpqrstuvwxyz23456789'; // 헷갈리는 글자 뺌
  const buf = crypto.getRandomValues(new Uint8Array(len));
  return [...buf].map((b) => abc[b % abc.length]).join('');
}
function randomToken() {
  return [...crypto.getRandomValues(new Uint8Array(20))].map((b) => b.toString(16).padStart(2, '0')).join('');
}
const clean = (s, max) => String(s ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);
const today = () => new Date().toISOString().slice(0, 10);

async function count(env, key, n = 1) {
  await env.DB.prepare(
    'INSERT INTO counters(day, key, n) VALUES(?1, ?2, ?3) ON CONFLICT(day, key) DO UPDATE SET n = n + ?3'
  ).bind(today(), key, n).run();
}

async function readBody(request) {
  const text = await request.text();
  if (text.length > 20000) throw new Error('too large');
  return JSON.parse(text || '{}');
}

async function createSurvey(request, env) {
  const b = await readBody(request);
  if (b.website) return json({ ok: true }); // 봇이 채우는 숨은 칸
  const depts = [...new Set((Array.isArray(b.depts) ? b.depts : []).map((d) => clean(d, 20)).filter(Boolean))].slice(0, 30);
  if (depts.length < 1) return bad('부서 이름을 하나 이상 적어 주세요.');
  const headcount = Math.max(0, Math.min(100000, parseInt(b.headcount, 10) || 0));
  const size = clean(b.size, 20);
  const industry = clean(b.industry, 20);
  const recent = await env.DB.prepare('SELECT COUNT(*) AS c FROM surveys WHERE created_at > ?1').bind(Date.now() - 3600000).first();
  if (recent.c >= MAX_CREATE_PER_HOUR) return bad('지금 요청이 많습니다. 잠시 뒤 다시 시도해 주세요.', 429);
  const id = randomId(8);
  const token = randomToken();
  await env.DB.prepare(
    'INSERT INTO surveys(id, admin_token, size, industry, depts, headcount, created_at) VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7)'
  ).bind(id, token, size, industry, JSON.stringify(depts), headcount, Date.now()).run();
  await count(env, 'created');
  return json({ id, token });
}

async function getSurveyPublic(id, env) {
  if (id === 'demo') return json({ id, depts: DEMO_SURVEY.depts, closed: true, demo: true });
  const s = await env.DB.prepare('SELECT depts, closed_at FROM surveys WHERE id = ?1').bind(id).first();
  if (!s) return bad('조사를 찾을 수 없습니다.', 404);
  return json({ id, depts: JSON.parse(s.depts), closed: !!s.closed_at });
}

async function addResponse(id, request, env) {
  const b = await readBody(request);
  if (b.website) return json({ ok: true });
  const s = await env.DB.prepare('SELECT depts, closed_at FROM surveys WHERE id = ?1').bind(id).first();
  if (!s) return bad('조사를 찾을 수 없습니다.', 404);
  if (s.closed_at) return bad('마감된 조사입니다.', 403);
  const depts = JSON.parse(s.depts);
  const dept = depts.includes(b.dept) ? b.dept : null;
  if (!dept) return bad('부서를 선택해 주세요.');
  const job = JOBS.includes(b.job) ? b.job : '기타';
  const aiUse = Math.max(0, Math.min(AI_USE.length - 1, parseInt(b.aiUse, 10) || 0));
  const known = new Set(TASKS.map((t) => t.name));
  const tasks = (Array.isArray(b.tasks) ? b.tasks : []).slice(0, 3).map((t) => {
    const name = clean(t.name, 30);
    return {
      name,
      custom: !known.has(name),
      perWeek: Math.max(1, Math.min(50, parseInt(t.perWeek, 10) || 1)),
      minutes: Math.max(5, Math.min(480, parseInt(t.minutes, 10) || 5)),
      rule: Math.max(1, Math.min(5, parseInt(t.rule, 10) || 3)),
    };
  }).filter((t) => t.name);
  if (tasks.length < 1) return bad('업무를 하나 이상 골라 주세요.');
  const worries = (Array.isArray(b.worries) ? b.worries : []).filter((w) => WORRIES.includes(w)).slice(0, WORRIES.length);
  const wish = clean(b.wish, 200);
  const n = await env.DB.prepare('SELECT COUNT(*) AS c FROM responses WHERE survey_id = ?1').bind(id).first();
  if (n.c >= MAX_RESPONSES) return bad('응답 수가 상한에 닿았습니다.', 403);
  await env.DB.prepare(
    'INSERT INTO responses(survey_id, dept, job, ai_use, tasks, worries, wish, created_at) VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)'
  ).bind(id, dept, job, aiUse, JSON.stringify(tasks), JSON.stringify(worries), wish, Date.now()).run();
  await count(env, 'responses');
  return json({ ok: true });
}

async function loadOwned(id, request, env) {
  const token = request.headers.get('x-admin-token') || '';
  const s = await env.DB.prepare('SELECT * FROM surveys WHERE id = ?1').bind(id).first();
  // 없는 조사와 틀린 열쇠를 같은 답으로 돌려준다(조사 코드 추측 방지)
  if (!s || token.length < 20 || s.admin_token !== token) return null;
  return s;
}

async function getResults(id, request, env) {
  if (id === 'demo') {
    await count(env, 'demo_views');
    return json({ demo: true, ...aggregate(DEMO_SURVEY, demoResponses()) });
  }
  const s = await loadOwned(id, request, env);
  if (!s) return bad('결과 주소가 올바르지 않습니다.', 404);
  const rows = await env.DB.prepare('SELECT dept, job, ai_use, tasks, worries, wish FROM responses WHERE survey_id = ?1').bind(id).all();
  const responses = rows.results.map((r) => ({
    dept: r.dept, job: r.job, aiUse: r.ai_use, tasks: JSON.parse(r.tasks), worries: JSON.parse(r.worries), wish: r.wish,
  }));
  await count(env, 'views');
  const survey = {
    depts: JSON.parse(s.depts), size: s.size, industry: s.industry, headcount: s.headcount,
    createdAt: s.created_at, closedAt: s.closed_at,
  };
  return json({ id, deleteOn: (s.closed_at || s.created_at + AUTO_CLOSE_DAYS * DAY) + DELETE_AFTER_CLOSE_DAYS * DAY, ...aggregate(survey, responses) });
}

async function ownerAction(id, action, request, env) {
  if (id === 'demo') {
    if (action === 'event') { const b = await readBody(request); if (['print', 'cta'].includes(b.type)) await count(env, 'demo_' + b.type); }
    return json({ ok: true });
  }
  const s = await loadOwned(id, request, env);
  if (!s) return bad('결과 주소가 올바르지 않습니다.', 404);
  if (action === 'close') {
    await env.DB.prepare('UPDATE surveys SET closed_at = ?2 WHERE id = ?1 AND closed_at IS NULL').bind(id, Date.now()).run();
  } else if (action === 'delete') {
    await env.DB.batch([
      env.DB.prepare('DELETE FROM responses WHERE survey_id = ?1').bind(id),
      env.DB.prepare('DELETE FROM surveys WHERE id = ?1').bind(id),
    ]);
    await count(env, 'deleted');
  } else if (action === 'event') {
    const b = await readBody(request);
    if (['print', 'cta'].includes(b.type)) await count(env, b.type);
  }
  return json({ ok: true });
}

async function getStats(request, env) {
  const key = request.headers.get('x-stats-key') || '';
  if (!env.STATS_KEY || key !== env.STATS_KEY) return bad('not found', 404);
  const rows = await env.DB.prepare('SELECT day, key, n FROM counters ORDER BY day DESC LIMIT 600').all();
  const open = await env.DB.prepare('SELECT COUNT(*) AS c FROM surveys').first();
  const big = await env.DB.prepare('SELECT COUNT(*) AS c FROM (SELECT survey_id FROM responses GROUP BY survey_id HAVING COUNT(*) >= 10)').first();
  return json({ surveysNow: open.c, surveysWith10Plus: big.c, counters: rows.results });
}

async function api(request, env, url) {
  const p = url.pathname.split('/').filter(Boolean); // ['api', ...]
  const m = request.method;
  try {
    if (p[1] === 'catalog' && m === 'GET') return json({ tasks: TASKS, categories: CATEGORIES, jobs: JOBS, worries: WORRIES, aiUse: AI_USE });
    if (p[1] === 'surveys' && p.length === 2 && m === 'POST') return await createSurvey(request, env);
    if (p[1] === 'surveys' && p.length === 3 && m === 'GET') return await getSurveyPublic(p[2], env);
    if (p[1] === 'surveys' && p[3] === 'responses' && m === 'POST') return await addResponse(p[2], request, env);
    if (p[1] === 'results' && p.length === 3 && m === 'GET') return await getResults(p[2], request, env);
    if (p[1] === 'results' && p.length === 4 && m === 'POST' && ['close', 'delete', 'event'].includes(p[3])) return await ownerAction(p[2], p[3], request, env);
    if (p[1] === 'stats' && m === 'GET') return await getStats(request, env);
    return bad('not found', 404);
  } catch (e) {
    return bad('요청을 처리하지 못했습니다.', 400);
  }
}

function withHeaders(res) {
  const r = new Response(res.body, res);
  r.headers.set('x-content-type-options', 'nosniff');
  r.headers.set('referrer-policy', 'no-referrer');
  r.headers.set('x-frame-options', 'DENY');
  return r;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/')) return withHeaders(await api(request, env, url));
    // /s/<코드>는 응답 화면, /r/<코드>는 결과 화면 파일을 그대로 보여 준다
    const page = url.pathname.match(/^\/(s|r)\/[a-z0-9]{3,12}\/?$/);
    if (page) return withHeaders(await env.ASSETS.fetch(new Request(new URL('/' + page[1], url), request)));
    return withHeaders(await env.ASSETS.fetch(request));
  },

  // 매일 한 번: 30일 지난 조사는 마감, 마감 90일 지난 조사는 응답과 함께 삭제
  async scheduled(event, env) {
    const now = Date.now();
    await env.DB.prepare('UPDATE surveys SET closed_at = created_at + ?2 WHERE closed_at IS NULL AND created_at < ?1')
      .bind(now - AUTO_CLOSE_DAYS * DAY, AUTO_CLOSE_DAYS * DAY).run();
    const cut = now - DELETE_AFTER_CLOSE_DAYS * DAY;
    await env.DB.batch([
      env.DB.prepare('DELETE FROM responses WHERE survey_id IN (SELECT id FROM surveys WHERE closed_at IS NOT NULL AND closed_at < ?1)').bind(cut),
      env.DB.prepare('DELETE FROM surveys WHERE closed_at IS NOT NULL AND closed_at < ?1').bind(cut),
    ]);
  },
};
