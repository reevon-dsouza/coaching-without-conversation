import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { startApp, api } from './helpers.js';

test('openDb creates all tables', () => {
  const db = openDb();
  const names = db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all().map(r => r.name);
  assert.deepEqual(names, ['attempts','briefs','exercises','pairs','rounds','scores','sessions','users']);
});
test('foreign keys are enforced', () => {
  const db = openDb();
  assert.throws(() => db.prepare('INSERT INTO sessions VALUES (?,?,?)').run('t', 999, 0));
});
test('app serves 404 JSON for unknown api route', async () => {
  const app = await startApp();
  const r = await api(app.base, '/api/nope');
  assert.equal(r.status, 404); assert.ok(r.body.error);
  await app.close();
});
