import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, api, makePair } from './helpers.js';
import { SKILLS, PLATFORM_MUST_NOT, validateBrief } from '../src/skills.js';

let app, base;
before(async () => { app = await startApp(); base = app.base; });
after(() => app.close());

const validBase = { skills: ['evidence'], goal: 'g', mustDo: [], mustNot: [], maxRounds: 1, fallbackQuestion: 'Why?' };
let seq = 0;
const reg = async role => (await api(base, '/api/register', { method: 'POST', body: { username: `${role}_x${++seq}`, password: 'password123', role } })).cookie;

test('validateBrief fills defaults and adds platform rules', () => {
  const r = validateBrief({ ...validBase, mustNot: ['Be brief'] });
  assert.ok(r.ok);
  assert.deepEqual(r.brief.rubric.evidence, SKILLS.evidence.rubric);
  assert.deepEqual(r.brief.mustNot, [...PLATFORM_MUST_NOT, 'Be brief']);
  assert.deepEqual(Object.keys(r.brief.rubric), ['evidence']);
});

test('validateBrief rejects', () => {
  for (const bad of [{ skills: [] }, { skills: ['vibes'] }, { skills: ['assumptions', 'evidence', 'framing', 'uncertainty'] },
    { skills: ['evidence', 'evidence'] }, { maxRounds: 4 }, { fallbackQuestion: 'No mark' }, { rubric: { evidence: ['a', 'b', 'c'] } }])
    assert.equal(validateBrief({ ...validBase, ...bad }).ok, false);
  assert.equal(validateBrief(null).ok, false);
});

test('invite flow: join once, code single use', async () => {
  const coach = await reg('coach'), l1 = await reg('learner'), l2 = await reg('learner');
  const p1 = (await api(base, '/api/pairs', { method: 'POST', cookie: coach, body: {} })).body;
  const p2 = (await api(base, '/api/pairs', { method: 'POST', cookie: coach, body: {} })).body;
  assert.equal((await api(base, '/api/join', { method: 'POST', cookie: l1, body: { inviteCode: p1.inviteCode } })).status, 200);
  assert.equal((await api(base, '/api/join', { method: 'POST', cookie: l2, body: { inviteCode: p1.inviteCode } })).status, 409);
  assert.equal((await api(base, '/api/join', { method: 'POST', cookie: l1, body: { inviteCode: p2.inviteCode } })).status, 409);
  assert.equal((await api(base, '/api/join', { method: 'POST', cookie: l2, body: { inviteCode: 'nope' } })).status, 404);
  const list = (await api(base, '/api/pairs', { cookie: coach })).body;
  assert.equal(list.find(p => p.id === p1.id).learner.startsWith('learner_x'), true);
  assert.equal(list.find(p => p.id === p1.id).briefVersion, null);
});

test('learner cannot use coach routes and vice versa', async () => {
  const coach = await reg('coach'), learner = await reg('learner');
  assert.equal((await api(base, '/api/pairs', { method: 'POST', cookie: learner, body: {} })).status, 403);
  assert.equal((await api(base, '/api/join', { method: 'POST', cookie: coach, body: { inviteCode: 'x' } })).status, 403);
  assert.equal((await api(base, '/api/exercises', { cookie: coach })).status, 403);
});

test('unpaired learner gets 404 not paired', async () => {
  const r = await api(base, '/api/exercises', { cookie: await reg('learner') });
  assert.equal(r.status, 404);
  assert.deepEqual(r.body, { error: 'not paired' });
});

test('brief versions increase; GET returns latest; invalid is 400', async () => {
  const { coach, pairId } = await makePair(base, { brief: null });
  const url = `/api/pairs/${pairId}/brief`;
  assert.equal((await api(base, url, { cookie: coach })).status, 404);
  const b = { skills: ['framing'], goal: 'g', mustDo: [], mustNot: [], maxRounds: 1, fallbackQuestion: 'Why?' };
  assert.deepEqual((await api(base, url, { method: 'PUT', cookie: coach, body: b })).body, { version: 1 });
  assert.deepEqual((await api(base, url, { method: 'PUT', cookie: coach, body: { ...b, goal: 'g2' } })).body, { version: 2 });
  const got = (await api(base, url, { cookie: coach })).body;
  assert.equal(got.version, 2);
  assert.equal(got.brief.goal, 'g2');
  assert.equal((await api(base, url, { method: 'PUT', cookie: coach, body: { ...b, maxRounds: 9 } })).status, 400);
});

test('another coach gets 404 on my pair', async () => {
  const { pairId } = await makePair(base);
  const other = await reg('coach');
  assert.equal((await api(base, `/api/pairs/${pairId}/brief`, { cookie: other })).status, 404);
  const ex = { title: 'T', prompt: 'P', mode: 'coached' };
  assert.equal((await api(base, `/api/pairs/${pairId}/exercises`, { method: 'POST', cookie: other, body: ex })).status, 404);
  assert.equal((await api(base, '/api/pairs/9999/brief', { cookie: other })).status, 404);
});

test('exercise requires a brief', async () => {
  const { coach, pairId } = await makePair(base, { brief: null });
  const r = await api(base, `/api/pairs/${pairId}/exercises`, { method: 'POST', cookie: coach, body: { title: 'T', prompt: 'P', mode: 'coached' } });
  assert.equal(r.status, 409);
  assert.deepEqual(r.body, { error: 'write a brief first' });
});

test('learner exercise list contains no private brief fields', async () => {
  const { coach, learner, pairId } = await makePair(base);
  await api(base, `/api/pairs/${pairId}/exercises`, { method: 'POST', cookie: coach, body: { title: 'T', prompt: 'P', mode: 'coached' } });
  const r = await api(base, '/api/exercises', { cookie: learner });
  const raw = JSON.stringify(r.body);
  assert.equal(r.body.length, 1);
  assert.equal(r.body[0].attempt, null);
  for (const s of ['growth forecast', 'one assumption at a time', 'goal', 'mustDo', 'mustNot']) assert.ok(!raw.includes(s));
});

test('coach lists own pair exercises newest first; others blocked', async () => {
  const { coach, learner, pairId } = await makePair(base);
  for (const [title, mode] of [['One', 'coached'], ['Two', 'probe']])
    await api(base, `/api/pairs/${pairId}/exercises`, { method: 'POST', cookie: coach, body: { title, prompt: 'P', mode } });
  const r = await api(base, `/api/pairs/${pairId}/exercises`, { cookie: coach });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.map(e => [e.title, e.mode]), [['Two', 'probe'], ['One', 'coached']]);
  assert.deepEqual(Object.keys(r.body[0]).sort(), ['id', 'mode', 'prompt', 'title']);
  assert.equal((await api(base, `/api/pairs/${pairId}/exercises`, { cookie: await reg('coach') })).status, 404);
  assert.equal((await api(base, `/api/pairs/${pairId}/exercises`, { cookie: learner })).status, 403);
});

test('GET /api/skills serves the catalog to signed-in users only', async () => {
  assert.equal((await api(base, '/api/skills')).status, 401);
  const r = await api(base, '/api/skills', { cookie: await reg('learner') });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, SKILLS);
});
