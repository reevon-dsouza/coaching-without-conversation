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

let pairSeq = 0;
export const DEFAULT_BRIEF = {
  skills: ['assumptions'], goal: 'Get Sam to question the growth forecast before trusting it',
  mustDo: ['Ask about one assumption at a time'], mustNot: [], maxRounds: 2,
  fallbackQuestion: 'Which assumption in your answer are you least sure of?',
};

/** Registers a fresh coach + learner, pairs them, and saves a brief unless `brief: null`. */
export async function makePair(base, { brief = DEFAULT_BRIEF } = {}) {
  const n = ++pairSeq;
  const reg = role => api(base, '/api/register', { method: 'POST', body: { username: `${role}_${n}`, password: 'password123', role } });
  const coach = (await reg('coach')).cookie;
  const learner = (await reg('learner')).cookie;
  const pair = await api(base, '/api/pairs', { method: 'POST', cookie: coach, body: {} });
  await api(base, '/api/join', { method: 'POST', cookie: learner, body: { inviteCode: pair.body.inviteCode } });
  if (brief) await api(base, `/api/pairs/${pair.body.id}/brief`, { method: 'PUT', cookie: coach, body: brief });
  return { coach, learner, pairId: pair.body.id };
}
