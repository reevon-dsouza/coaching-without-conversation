import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { fakeAi } from '../src/ai/fake.js';
import { verifyEvidence, gradeAttempt } from '../src/grading.js';
import { DEFAULT_BRIEF } from './helpers.js';

function setup() {
  const db = openDb(':memory:');
  db.prepare("INSERT INTO users (id, username, pw_hash, role) VALUES (1,'coach_1','x','coach'),(2,'learner_1','x','learner')").run();
  db.prepare('INSERT INTO pairs (id, coach_id, learner_id, invite_code, created_at) VALUES (1,1,2,?,0)').run('abc');
  db.prepare("INSERT INTO exercises (id, pair_id, title, prompt, mode, created_at) VALUES (1,1,'t','p','coached',0)").run();
  db.prepare("INSERT INTO attempts (id, exercise_id, brief_version, status, graded, created_at) VALUES (1,1,1,'submitted',0,0)").run();
  return db;
}
const args = (db, ai) => ({ db, ai, attemptId: 1, brief: DEFAULT_BRIEF, exercise: { title: 't', prompt: 'p' }, firstText: 'first', finalText: 'final' });
const rows = db => db.prepare('SELECT draft, skill, score, evidence FROM scores ORDER BY draft').all().map(r => ({ ...r }));
const graded = db => db.prepare('SELECT graded FROM attempts WHERE id=1').get().graded;

test('verifyEvidence', () => {
  assert.equal(verifyEvidence('assume  Demand', 'We assume demand holds'), 'assume  Demand');
  assert.equal(verifyEvidence('made up quote', 'We assume demand holds'), null);
  assert.equal(verifyEvidence('', 'x'), null);
  assert.equal(verifyEvidence(null, 'x'), null);
});

test('gradeAttempt stores first and final scores, drops bad entries, nulls fake evidence', async () => {
  const ai = fakeAi({ grade: async ({ text }) => [
    { skill: 'assumptions', score: text === 'final' ? 3 : 1, evidence: text === 'final' ? 'final' : 'not in text' },
    { skill: 'framing', score: 2, evidence: null },
    { skill: 'assumptions', score: 7, evidence: null }] });
  const db = setup();
  assert.equal(await gradeAttempt(args(db, ai)), true);
  assert.deepEqual(rows(db), [
    { draft: 'final', skill: 'assumptions', score: 3, evidence: 'final' },
    { draft: 'first', skill: 'assumptions', score: 1, evidence: null }]);
  assert.equal(graded(db), 1);
  assert.deepEqual(ai.calls.grade.map(c => c.text), ['first', 'final']);
  assert.equal(ai.calls.grade[0].prompt, 'p');
});

test('gradeAttempt keeps the first of duplicate skills', async () => {
  const ai = fakeAi({ grade: async () => [
    { skill: 'assumptions', score: 2, evidence: null }, { skill: 'assumptions', score: 3, evidence: null }] });
  const db = setup();
  assert.equal(await gradeAttempt(args(db, ai)), true);
  assert.deepEqual(rows(db).map(r => r.score), [2, 2]);
});

test('gradeAttempt writes nothing when ai throws', async () => {
  const ai = fakeAi({ grade: async ({ text }) => { if (text === 'final') throw new Error('boom'); return [{ skill: 'assumptions', score: 1, evidence: null }]; } });
  const db = setup();
  assert.equal(await gradeAttempt(args(db, ai)), false);
  assert.equal(rows(db).length, 0);
  assert.equal(graded(db), 0);
});
