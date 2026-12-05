import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, api } from './helpers.js';

let app, base;
before(async () => { app = await startApp(); base = app.base; });
after(() => app.close());

const reg = (username, password = 'longpass1', role = 'coach') =>
  api(base, '/api/register', { method: 'POST', body: { username, password, role } });

test('register then me', async () => {
  const r = await reg('ana');
  assert.equal(r.status, 201); assert.match(r.cookie, /^sid=/);
  const me = await api(base, '/api/me', { cookie: r.cookie });
  assert.deepEqual([me.status, me.body.username, me.body.role], [200, 'ana', 'coach']);
  assert.equal(me.body.pw_hash, undefined);
});

test('register rejects bad input', async () => {
  for (const body of [{ username: 'A!', password: 'longpass1', role: 'coach' },
                      { username: 'bob', password: 'short', role: 'coach' },
                      { username: 'bob', password: 'longpass1', role: 'admin' }])
    assert.equal((await api(base, '/api/register', { method: 'POST', body })).status, 400);
});

test('duplicate username is 409', async () => {
  assert.equal((await reg('dup')).status, 201);
  assert.equal((await reg('dup')).status, 409);
});

test('login wrong password and unknown user give identical 401', async () => {
  await reg('carl');
  const a = await api(base, '/api/login', { method: 'POST', body: { username: 'carl', password: 'wrongpass1' } });
  const b = await api(base, '/api/login', { method: 'POST', body: { username: 'nobody', password: 'wrongpass1' } });
  assert.deepEqual([a.status, a.body], [401, { error: 'invalid credentials' }]);
  assert.deepEqual([b.status, b.body], [401, { error: 'invalid credentials' }]);
  const ok = await api(base, '/api/login', { method: 'POST', body: { username: 'carl', password: 'longpass1' } });
  assert.equal(ok.status, 200); assert.match(ok.cookie, /^sid=/);
});

test('logout kills the session', async () => {
  const r = await reg('lou', 'longpass1', 'learner');
  assert.equal((await api(base, '/api/logout', { method: 'POST', cookie: r.cookie })).status, 204);
  assert.equal((await api(base, '/api/me', { cookie: r.cookie })).status, 401);
});

test('expired session is 401', async () => {
  const r = await reg('exp');
  app.db.prepare('UPDATE sessions SET expires_at = 0').run();
  assert.equal((await api(base, '/api/me', { cookie: r.cookie })).status, 401);
});

test('stored hash is not the password', async () => {
  await reg('hashy');
  const { pw_hash } = app.db.prepare('SELECT pw_hash FROM users WHERE username = ?').get('hashy');
  assert.ok(!pw_hash.includes('longpass1'));
  assert.match(pw_hash, /^[0-9a-f]{32}:[0-9a-f]{128}$/);
});

test('login with missing or non-string fields is 400', async () => {
  assert.equal((await api(base, '/api/login', { method: 'POST' })).status, 400);
  assert.equal((await api(base, '/api/login', { method: 'POST', body: { username: 5, password: 'x' } })).status, 400);
});

test('non-UNIQUE insert failure on register is a logged 500, not 409', async t => {
  const logged = t.mock.method(console, 'error', () => {});
  app.db.exec("CREATE TRIGGER boom BEFORE INSERT ON users BEGIN SELECT RAISE(ABORT, 'disk on fire'); END");
  try {
    const r = await reg('trig_user');
    assert.deepEqual([r.status, r.body], [500, { error: 'internal error' }]);
    assert.equal(logged.mock.callCount(), 1);
  } finally { app.db.exec('DROP TRIGGER boom'); }
});
