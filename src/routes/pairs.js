import crypto from 'node:crypto';
import { Router } from 'express';
import { requireUser, requireRole, httpError } from '../auth.js';
import { SKILLS, validateBrief, latestBrief } from '../skills.js';

const text = (v, max) => typeof v === 'string' && v.length >= 1 && v.length <= max;

export function pairsRoutes({ db }) {
  const r = Router();
  const coach = [requireUser(db), requireRole('coach')];
  const learner = [requireUser(db), requireRole('learner')];

  const ownPair = (req, res, next) => {
    const pair = db.prepare('SELECT * FROM pairs WHERE id = ? AND coach_id = ?').get(Number(req.params.id), req.user.id);
    if (!pair) return next(httpError(404, 'pair not found'));
    req.pair = pair;
    next();
  };

  r.post('/pairs', coach, (req, res) => {
    const inviteCode = crypto.randomBytes(6).toString('base64url');
    const id = Number(db.prepare('INSERT INTO pairs (coach_id, invite_code, created_at) VALUES (?, ?, ?)')
      .run(req.user.id, inviteCode, Date.now()).lastInsertRowid);
    res.status(201).json({ id, inviteCode });
  });

  r.get('/pairs', coach, (req, res) => {
    const rows = db.prepare(
      `SELECT p.id, p.invite_code AS inviteCode, u.username AS learner,
         (SELECT MAX(version) FROM briefs WHERE pair_id = p.id) AS briefVersion
       FROM pairs p LEFT JOIN users u ON u.id = p.learner_id WHERE p.coach_id = ? ORDER BY p.id`).all(req.user.id);
    res.json(rows);
  });

  r.put('/pairs/:id/brief', coach, ownPair, (req, res) => {
    const v = validateBrief(req.body);
    if (!v.ok) throw httpError(400, v.error);
    const version = (latestBrief(db, req.pair.id)?.version ?? 0) + 1;
    db.prepare('INSERT INTO briefs (pair_id, version, data, created_at) VALUES (?, ?, ?, ?)')
      .run(req.pair.id, version, JSON.stringify(v.brief), Date.now());
    res.status(201).json({ version });
  });

  r.get('/pairs/:id/brief', coach, ownPair, (req, res) => {
    const b = latestBrief(db, req.pair.id);
    if (!b) throw httpError(404, 'no brief yet');
    res.json(b);
  });

  r.post('/pairs/:id/exercises', coach, ownPair, (req, res) => {
    const { title, prompt, mode } = req.body ?? {};
    if (!text(title, 200)) throw httpError(400, 'title must be 1-200 characters');
    if (!text(prompt, 5000)) throw httpError(400, 'prompt must be 1-5000 characters');
    if (mode !== 'coached' && mode !== 'probe') throw httpError(400, 'mode must be coached or probe');
    if (!latestBrief(db, req.pair.id)) throw httpError(409, 'write a brief first');
    const id = Number(db.prepare('INSERT INTO exercises (pair_id, title, prompt, mode, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(req.pair.id, title, prompt, mode, Date.now()).lastInsertRowid);
    res.status(201).json({ id });
  });

  r.get('/pairs/:id/exercises', coach, ownPair, (req, res) => {
    res.json(db.prepare('SELECT id, title, prompt, mode FROM exercises WHERE pair_id = ? ORDER BY id DESC').all(req.pair.id));
  });

  r.get('/skills', requireUser(db), (req, res) => res.json(SKILLS));

  r.post('/join', learner, (req, res) => {
    const { inviteCode } = req.body ?? {};
    if (db.prepare('SELECT 1 FROM pairs WHERE learner_id = ?').get(req.user.id)) throw httpError(409, 'already paired');
    const pair = typeof inviteCode === 'string' && db.prepare('SELECT id, learner_id FROM pairs WHERE invite_code = ?').get(inviteCode);
    if (!pair) throw httpError(404, 'unknown invite code');
    // The learner_id IS NULL guard makes the claim atomic.
    const claimed = db.prepare('UPDATE pairs SET learner_id = ? WHERE id = ? AND learner_id IS NULL').run(req.user.id, pair.id);
    if (!claimed.changes) throw httpError(409, 'invite code already used');
    res.json({ pairId: pair.id });
  });

  r.get('/exercises', learner, (req, res) => {
    const pair = db.prepare('SELECT id FROM pairs WHERE learner_id = ?').get(req.user.id);
    if (!pair) throw httpError(404, 'not paired');
    const rows = db.prepare(
      `SELECT e.id, e.title, e.prompt, e.mode, a.id AS aid, a.status AS astatus
       FROM exercises e LEFT JOIN attempts a ON a.exercise_id = e.id WHERE e.pair_id = ? ORDER BY e.id DESC`).all(pair.id);
    res.json(rows.map(({ aid, astatus, ...e }) => ({ ...e, attempt: aid ? { id: aid, status: astatus } : null })));
  });

  return r;
}
