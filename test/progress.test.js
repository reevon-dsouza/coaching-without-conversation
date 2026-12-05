import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { computeProgress, fidelityStats, agreement } from '../src/progress.js';
import { startApp, api, makePair } from './helpers.js';

const P = (t, s) => ({ mode: 'probe', submittedAt: t, first: { assumptions: s }, final: { assumptions: s } });
const C = (t, f, l) => ({ mode: 'coached', submittedAt: t, first: { assumptions: f }, final: { assumptions: l } });
const run = a => computeProgress(['assumptions'], a)[0];
const dir = (...s) => { const r = run(s.map((x, i) => P(i + 1, x))); return [r.delta, r.status]; };

test('insufficient under 3 probes', () => {
  assert.deepEqual(run([P(1, 0), P(2, 1)]),
    { skill: 'assumptions', baseline: null, current: null, delta: null, lift: null, probes: 2, status: 'insufficient' });
});
test('improving', () => {
  const r = run([P(1, 0), P(2, 1), P(3, 2), P(4, 3)]);
  assert.deepEqual([r.baseline, r.current, r.delta, r.status], [0.5, 2.5, 2, 'improving']);
});
test('delta thresholds', () => {
  assert.deepEqual(dir(1, 1, 1, 2), [0.5, 'improving']);
  assert.deepEqual(dir(1, 2, 2, 1), [0, 'flat']);
  assert.deepEqual(dir(3, 3, 2, 2), [-1, 'declining']);
});
test('order by submittedAt, not array order', () => {
  const r = run([P(4, 3), P(2, 1), P(1, 0), P(3, 2)]);
  assert.deepEqual([r.baseline, r.current], [0.5, 2.5]);
});
test('lift uses last 3 coached', () => {
  assert.equal(run([C(1, 0, 3), C(2, 1, 2), C(3, 1, 2), C(4, 2, 2)]).lift, 0.67);
});
test('fidelityStats and agreement', () => {
  assert.deepEqual(fidelityStats([{ question_source: 'ai', flagged: 1 }, { question_source: 'fallback', flagged: 0 }, { question_source: null, flagged: 0 }]),
    { questions: 2, ai: 1, fallback: 1, flagged: 1 });
  const row = (source, skill) => ({ attempt_id: 1, draft: 'first', skill, source });
  assert.equal(agreement([row('ai', 'a'), row('ai', 'b'), row('coach', 'b')]), 0.5);
  assert.equal(agreement([]), null);
});

const apps = [];
after(() => Promise.all(apps.map(a => a.close())));

test('progress endpoints', async () => {
  const app = await startApp(); apps.push(app);
  const { coach, learner, pairId } = await makePair(app.base);
  for (let i = 0; i < 3; i++) {
    const ex = await api(app.base, `/api/pairs/${pairId}/exercises`, { method: 'POST', cookie: coach, body: { title: `t${i}`, prompt: 'p', mode: 'probe' } });
    const at = await api(app.base, `/api/exercises/${ex.body.id}/attempts`, { method: 'POST', cookie: learner });
    await api(app.base, `/api/attempts/${at.body.id}/rounds`, { method: 'POST', cookie: learner, body: { text: 'my draft' } });
    const sub = await api(app.base, `/api/attempts/${at.body.id}/submit`, { method: 'POST', cookie: learner, body: {} });
    assert.equal(sub.body.graded, true);
  }
  const c = await api(app.base, `/api/pairs/${pairId}/progress`, { cookie: coach });
  assert.equal(c.status, 200);
  assert.equal(c.body.skills[0].probes, 3);
  assert.ok('fidelity' in c.body && 'agreement' in c.body);
  const l = await api(app.base, '/api/progress', { cookie: learner });
  assert.deepEqual(Object.keys(l.body), ['skills']);
  assert.equal(l.body.skills[0].probes, 3);
  assert.equal((await api(app.base, `/api/pairs/${pairId}/progress`, { cookie: learner })).status, 403);
});
