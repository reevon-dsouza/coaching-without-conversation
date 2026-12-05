import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, api, makePair, DEFAULT_BRIEF } from './helpers.js';
import { fakeAi } from '../src/ai/fake.js';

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

test('AI outage gives the coach fallback question', async () => {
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
