import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, api, makePair, DEFAULT_BRIEF } from './helpers.js';
import { fakeAi } from '../src/ai/fake.js';
import { SKILLS } from '../src/skills.js';

const servers = [];
after(() => Promise.all(servers.map(s => s.close())));

async function setup({ ai = fakeAi(), mode = 'coached', brief } = {}) {
  const app = await startApp({ ai });
  servers.push(app);
  const pair = await makePair(app.base, brief ? { brief } : undefined);
  const ex = await api(app.base, `/api/pairs/${pair.pairId}/exercises`, { method: 'POST', cookie: pair.coach, body: { title: 'T', prompt: 'P', mode } });
  const att = await api(app.base, `/api/exercises/${ex.body.id}/attempts`, { method: 'POST', cookie: pair.learner });
  const round = text => api(app.base, `/api/attempts/${att.body.id}/rounds`, { method: 'POST', cookie: pair.learner, body: { text } });
  return { app, ai, ...pair, exId: ex.body.id, attId: att.body.id, att, round };
}

test('coached attempt: question per round up to maxRounds', async () => {
  const s = await setup();
  assert.equal(s.att.status, 201);
  const [a, b, c] = [await s.round('one'), await s.round('two'), await s.round('three')];
  assert.deepEqual([a.status, a.body.question], [201, 'What are you assuming here?']);
  assert.equal(b.body.question, 'What are you assuming here?');
  assert.equal(c.status, 201);
  assert.equal(c.body.question, null);
  assert.equal(typeof c.body.roundId, 'number');
});

test('probe attempt never asks and never calls ai', async () => {
  const s = await setup({ mode: 'probe' });
  const r = await s.round('draft');
  assert.equal(r.status, 201);
  assert.equal(r.body.question, null);
  assert.equal(s.ai.calls.askFollowUp, undefined);
});

test('mediator sees full transcript', async () => {
  const s = await setup();
  await s.round('draft one');
  await s.round('draft two');
  assert.deepEqual(s.ai.calls.askFollowUp.at(-1).transcript, [
    { role: 'learner', text: 'draft one' }, { role: 'mediator', text: 'What are you assuming here?' }, { role: 'learner', text: 'draft two' }]);
});

test('invalid text is 400 and costs no AI call', async () => {
  const s = await setup();
  for (const text of ['   ', 'x'.repeat(10001), 5, undefined]) assert.equal((await s.round(text)).status, 400);
  assert.equal(s.ai.calls.askFollowUp, undefined);
});

test('AI outage gives the coach fallback question', async t => {
  t.mock.method(console, 'error', () => {}); // the mediator logs the simulated outage
  const ai = fakeAi({ askFollowUp: async () => { throw new Error('down'); } });
  const s = await setup({ ai });
  assert.equal((await s.round('draft')).body.question, DEFAULT_BRIEF.fallbackQuestion);
});

test('attempt keeps its pinned brief version', async () => {
  const s = await setup();
  const put = await api(s.app.base, `/api/pairs/${s.pairId}/brief`, { method: 'PUT', cookie: s.coach, body: { ...DEFAULT_BRIEF, maxRounds: 1 } });
  assert.equal(put.status, 201);
  assert.equal((await s.round('a')).body.question !== null, true);
  assert.equal((await s.round('b')).body.question !== null, true);
  assert.equal((await s.round('c')).body.question, null);
});

test('learner GET attempt hides fidelity data and private brief', async () => {
  const s = await setup();
  await s.round('draft');
  const r = await api(s.app.base, `/api/attempts/${s.attId}`, { cookie: s.learner });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.exercise, { title: 'T', prompt: 'P', mode: 'coached' });
  assert.equal(r.body.rounds.length, 1);
  assert.deepEqual(r.body.scores, []);
  const json = JSON.stringify(r.body);
  for (const bad of ['verdict', 'question_source', DEFAULT_BRIEF.goal, DEFAULT_BRIEF.mustDo[0]]) assert.ok(!json.includes(bad), bad);
});

test("another learner's ids are 404", async () => {
  const s = await setup();
  const roundId = (await s.round('x')).body.roundId;
  const other = await makePair(s.app.base);
  const c = other.learner;
  const calls = [
    [`/api/exercises/${s.exId}/attempts`, 'POST'], [`/api/attempts/${s.attId}/rounds`, 'POST', { text: 'hi' }],
    [`/api/attempts/${s.attId}`, 'GET'], [`/api/rounds/${roundId}/flag`, 'POST'], ['/api/attempts/abc', 'GET'],
  ];
  for (const [path, method, body] of calls) assert.equal((await api(s.app.base, path, { method, cookie: c, body })).status, 404, path);
  assert.equal((await api(s.app.base, `/api/attempts/${s.attId}`, { cookie: s.coach })).status, 403);
});

test('second attempt on same exercise is 409', async () => {
  const s = await setup();
  assert.equal((await api(s.app.base, `/api/exercises/${s.exId}/attempts`, { method: 'POST', cookie: s.learner })).status, 409);
});

test('submitted attempt rejects rounds with 409', async () => {
  const s = await setup();
  s.app.db.prepare("UPDATE attempts SET status = 'submitted' WHERE id = ?").run(s.attId);
  assert.equal((await s.round('late')).status, 409);
});

test('flag a round', async () => {
  const s = await setup();
  const q = await s.round('draft');
  const flag = id => api(s.app.base, `/api/rounds/${id}/flag`, { method: 'POST', cookie: s.learner });
  assert.equal((await flag(q.body.roundId)).status, 204);
  assert.equal(s.app.db.prepare('SELECT flagged FROM rounds WHERE id = ?').get(q.body.roundId).flagged, 1);
  await s.round('two');
  const noQ = (await s.round('three')).body.roundId;
  assert.equal((await flag(noQ)).status, 400);
});

const submit = s => api(s.app.base, `/api/attempts/${s.attId}/submit`, { method: 'POST', cookie: s.learner });
const getAtt = s => api(s.app.base, `/api/attempts/${s.attId}`, { cookie: s.learner });

test('submit grades and learner sees final scores with level text', async () => {
  const s = await setup();
  await s.round('first draft');
  await s.round('final draft');
  const r = await submit(s);
  assert.deepEqual([r.status, r.body], [200, { graded: true }]);
  const g = (await getAtt(s)).body;
  assert.equal(g.graded, true);
  assert.deepEqual(g.scores, [{ skill: 'assumptions', score: 1, evidence: 'final draft', level: SKILLS.assumptions.rubric[1] }]);
});

test('double submit is 409 and grades once', async () => {
  const s = await setup();
  await s.round('first draft');
  await s.round('final draft');
  assert.equal((await submit(s)).status, 200);
  assert.equal((await submit(s)).status, 409);
  assert.equal(s.ai.calls.grade.length, 2);
});

test('round after submit is 409, and a round in flight during submit is not inserted', async () => {
  let release;
  const gate = new Promise(r => { release = r; });
  const s = await setup({ ai: fakeAi({ askFollowUp: async ({ transcript }) => { if (transcript.length > 2) await gate; return 'Q?'; } }) });
  await s.round('first');
  // second round blocks inside askFollowUp
  const inflight = s.round('second');
  await new Promise(r => setTimeout(r, 50));
  const sub = await submit(s);
  release();
  assert.equal(sub.status, 200);
  assert.equal((await inflight).status, 409);
  assert.equal(s.app.db.prepare('SELECT COUNT(*) n FROM rounds WHERE attempt_id = ?').get(s.attId).n, 1);
  assert.equal((await s.round('late')).status, 409);
});

test('round text is stored trimmed', async () => {
  const s = await setup();
  await s.round('  padded  ');
  assert.equal(s.app.db.prepare('SELECT learner_text t FROM rounds WHERE attempt_id = ?').get(s.attId).t, 'padded');
  assert.equal(s.ai.calls.askFollowUp[0].transcript.at(-1).text, 'padded');
});

test('submit with no rounds is 400', async () => {
  const s = await setup();
  assert.equal((await submit(s)).status, 400);
});

test('grading outage: submitted but ungraded', async () => {
  const s = await setup({ ai: fakeAi({ grade: async () => { throw new Error('down'); } }) });
  await s.round('a draft');
  const r = await submit(s);
  assert.deepEqual([r.status, r.body], [200, { graded: false }]);
  const g = (await getAtt(s)).body;
  assert.deepEqual([g.status, g.graded, g.scores], ['submitted', false, []]);
});

test('coach audit shows questions, sources, verdicts and flags', async () => {
  const s = await setup();
  const q = await s.round('draft');
  await api(s.app.base, `/api/rounds/${q.body.roundId}/flag`, { method: 'POST', cookie: s.learner });
  await s.round('final');
  await submit(s);
  const a = await api(s.app.base, `/api/pairs/${s.pairId}/attempts`, { cookie: s.coach });
  assert.equal(a.status, 200);
  const [att] = a.body;
  assert.deepEqual(att.exercise, { id: s.exId, title: 'T', mode: 'coached' });
  assert.deepEqual([att.id, att.briefVersion, att.status, att.graded], [s.attId, 1, 'submitted', true]);
  assert.deepEqual(att.rounds[0], { id: q.body.roundId, idx: 0, text: 'draft', question: 'What are you assuming here?', source: 'ai', verdict: { ok: true, violated: null }, flagged: true });
  assert.equal(att.rounds[1].flagged, false);
  assert.deepEqual(att.scores.final.assumptions, { score: 1, evidence: 'final', source: 'ai' });
  assert.equal(att.scores.first.assumptions.score, 1);
  assert.equal((await api(s.app.base, `/api/pairs/${s.pairId}/attempts`, { cookie: s.learner })).status, 403);
});

test('coach override wins everywhere', async () => {
  const s = await setup();
  await s.round('first draft');
  await s.round('final draft');
  await submit(s);
  const put = await api(s.app.base, `/api/attempts/${s.attId}/scores`, { method: 'PUT', cookie: s.coach, body: { draft: 'final', skill: 'assumptions', score: 3 } });
  assert.equal(put.status, 204);
  await api(s.app.base, `/api/attempts/${s.attId}/scores`, { method: 'PUT', cookie: s.coach, body: { draft: 'final', skill: 'assumptions', score: 2 } });
  const a = (await api(s.app.base, `/api/pairs/${s.pairId}/attempts`, { cookie: s.coach })).body[0];
  assert.deepEqual(a.scores.final.assumptions, { score: 2, evidence: null, source: 'coach' });
  assert.equal(a.scores.first.assumptions.source, 'ai');
  const g = (await getAtt(s)).body;
  assert.deepEqual([g.scores[0].score, g.scores[0].level], [2, SKILLS.assumptions.rubric[2]]);
});

test('override validation', async () => {
  const s = await setup();
  const put = (body, cookie = s.coach) => api(s.app.base, `/api/attempts/${s.attId}/scores`, { method: 'PUT', cookie, body });
  const ok = { draft: 'final', skill: 'assumptions', score: 3 };
  assert.equal((await put(ok)).status, 409); // still open
  await s.round('a draft');
  await submit(s);
  assert.equal((await put({ ...ok, skill: 'framing' })).status, 400);
  assert.equal((await put({ ...ok, score: 4 })).status, 400);
  assert.equal((await put({ ...ok, score: 1.5 })).status, 400);
  assert.equal((await put({ ...ok, draft: 'middle' })).status, 400);
  const other = (await makePair(s.app.base)).coach;
  assert.equal((await put(ok, other)).status, 404);
  assert.equal((await put(ok, s.learner)).status, 403);
  assert.equal((await put(ok)).status, 204);
});

test("another coach's pair, attempts and progress are 404", async () => {
  const s = await setup();
  await s.round('a draft');
  await submit(s);
  const other = (await makePair(s.app.base)).coach;
  assert.equal((await api(s.app.base, `/api/pairs/${s.pairId}/attempts`, { cookie: other })).status, 404);
  assert.equal((await api(s.app.base, `/api/pairs/${s.pairId}/progress`, { cookie: other })).status, 404);
  assert.equal((await api(s.app.base, `/api/attempts/${s.attId}/scores`, { method: 'PUT', cookie: other, body: { draft: 'final', skill: 'assumptions', score: 3 } })).status, 404);
});

test('coach audit lists the pinned brief skills for every attempt, scored or not', async () => {
  const s = await setup({ ai: fakeAi({ grade: async () => { throw new Error('down'); } }) });
  await s.round('a draft');
  await submit(s);
  const [att] = (await api(s.app.base, `/api/pairs/${s.pairId}/attempts`, { cookie: s.coach })).body;
  assert.deepEqual([att.graded, att.skills, att.scores], [false, ['assumptions'], { first: {}, final: {} }]);
});
