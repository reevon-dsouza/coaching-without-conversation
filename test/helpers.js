import { openDb } from '../src/db.js';
import { createApp } from '../src/app.js';
import { fakeAi } from '../src/ai/fake.js';

export async function startApp({ ai = fakeAi() } = {}) {
  const db = openDb(':memory:');
  const server = createApp({ db, ai }).listen(0);
  await new Promise(r => server.once('listening', r));
  return {
    base: `http://127.0.0.1:${server.address().port}`, db, ai,
    close: () => new Promise(r => { server.closeAllConnections(); server.close(() => r()); }),
  };
}

export async function api(base, path, { method = 'GET', body, cookie } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (cookie) headers.Cookie = cookie;
  const res = await fetch(base + path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  const text = await res.text();
  const sid = (res.headers.getSetCookie?.() ?? []).map(c => c.split(';')[0]).find(c => c.startsWith('sid='));
  return { status: res.status, body: text ? JSON.parse(text) : null, cookie: sid ?? cookie };
}
