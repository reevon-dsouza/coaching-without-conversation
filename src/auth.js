import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { Router } from 'express';

const scrypt = promisify(crypto.scrypt);
const WEEK_MS = 7 * 24 * 3600 * 1000;
const COOKIE_ATTRS = 'HttpOnly; SameSite=Strict; Path=/';

export const httpError = (status, message) => Object.assign(new Error(message), { status });

export async function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(pw, salt, 64);
  return `${salt.toString('hex')}:${key.toString('hex')}`;
}

export async function verifyPassword(pw, stored) {
  const [saltHex, keyHex] = stored.split(':');
  const expected = Buffer.from(keyHex, 'hex');
  const key = await scrypt(pw, Buffer.from(saltHex, 'hex'), expected.length);
  return crypto.timingSafeEqual(key, expected);
}

function readSid(req) {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i >= 0 && part.slice(0, i).trim() === 'sid') return part.slice(i + 1).trim();
  }
  return null;
}

export const requireUser = db => (req, res, next) => {
  const token = readSid(req);
  const user = token && db.prepare(
    `SELECT u.id, u.username, u.role FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token = ? AND s.expires_at > ?`).get(token, Date.now());
  if (!user) return next(httpError(401, 'not signed in'));
  req.user = { id: user.id, username: user.username, role: user.role };
  next();
};

export const requireRole = role => (req, res, next) =>
  req.user.role === role ? next() : next(httpError(403, 'forbidden'));

export function authRoutes({ db }) {
  const r = Router();

  function startSession(res, user, status) {
    const token = crypto.randomBytes(32).toString('hex');
    db.prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)')
      .run(token, user.id, Date.now() + WEEK_MS);
    res.setHeader('Set-Cookie', `sid=${token}; ${COOKIE_ATTRS}; Max-Age=${WEEK_MS / 1000}`);
    res.status(status).json(user);
  }

  r.post('/register', async (req, res) => {
    const { username, password, role } = req.body ?? {};
    if (typeof username !== 'string' || !/^[a-z0-9_]{3,32}$/.test(username)) throw httpError(400, 'invalid username');
    if (typeof password !== 'string' || password.length < 8) throw httpError(400, 'password must be at least 8 characters');
    if (role !== 'coach' && role !== 'learner') throw httpError(400, 'invalid role');
    if (db.prepare('SELECT 1 FROM users WHERE username = ?').get(username)) throw httpError(409, 'username taken');
    const hash = await hashPassword(password);
    // The UNIQUE constraint still guards the race between the check above and this insert.
    let id;
    try {
      id = Number(db.prepare('INSERT INTO users (username, pw_hash, role) VALUES (?, ?, ?)').run(username, hash, role).lastInsertRowid);
    } catch (e) {
      if (!/UNIQUE/.test(e.message)) throw e;
      throw httpError(409, 'username taken');
    }
    startSession(res, { id, username, role }, 201);
  });

  r.post('/login', async (req, res) => {
    const { username, password } = req.body ?? {};
    if (typeof username !== 'string' || typeof password !== 'string') throw httpError(400, 'username and password required');
    const row = db.prepare('SELECT id, username, role, pw_hash FROM users WHERE username = ?').get(username);
    if (!row || !(await verifyPassword(password, row.pw_hash))) throw httpError(401, 'invalid credentials');
    startSession(res, { id: row.id, username: row.username, role: row.role }, 200);
  });

  r.post('/logout', (req, res) => {
    const token = readSid(req);
    if (token) db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
    res.setHeader('Set-Cookie', `sid=; ${COOKIE_ATTRS}; Max-Age=0`);
    res.status(204).end();
  });

  r.get('/me', requireUser(db), (req, res) => res.json(req.user));

  return r;
}
