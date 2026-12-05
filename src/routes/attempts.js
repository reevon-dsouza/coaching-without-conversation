import { Router } from 'express';
import { requireUser, requireRole, httpError } from '../auth.js';
import { latestBrief, briefAt, learnerBriefView } from '../skills.js';
import { nextQuestion } from '../mediator.js';

export function attemptsRoutes({ db, ai }) {
  const r = Router();
  const learner = [requireUser(db), requireRole('learner')];

  // Non-numeric ids give NaN, which matches nothing -> 404.
  const ownAttempt = (id, userId) => db.prepare(
    `SELECT a.*, e.title, e.prompt, e.mode, e.pair_id FROM attempts a
     JOIN exercises e ON e.id = a.exercise_id JOIN pairs p ON p.id = e.pair_id
     WHERE a.id = ? AND p.learner_id = ?`).get(Number(id), userId);

  r.post('/exercises/:id/attempts', learner, (req, res) => {
    const ex = db.prepare(
      `SELECT e.id, e.pair_id FROM exercises e JOIN pairs p ON p.id = e.pair_id
       WHERE e.id = ? AND p.learner_id = ?`).get(Number(req.params.id), req.user.id);
    if (!ex) throw httpError(404, 'exercise not found');
    const latest = latestBrief(db, ex.pair_id);
    if (!latest) throw httpError(409, 'no brief yet');
    try {
      const id = Number(db.prepare('INSERT INTO attempts (exercise_id, brief_version, status, created_at) VALUES (?, ?, ?, ?)')
        .run(ex.id, latest.version, 'open', Date.now()).lastInsertRowid);
      res.status(201).json({ id });
    } catch (e) {
      if (/UNIQUE/.test(e.message)) throw httpError(409, 'attempt already exists');
      throw e;
    }
  });

  r.post('/attempts/:id/rounds', learner, async (req, res) => {
    const att = ownAttempt(req.params.id, req.user.id);
    if (!att) throw httpError(404, 'attempt not found');
    const text = req.body?.text;
    if (typeof text !== 'string' || !text.trim() || text.trim().length > 10000) throw httpError(400, 'text must be 1-10000 characters');
    if (att.status !== 'open') throw httpError(409, 'attempt already submitted');
    const prior = db.prepare('SELECT learner_text, question FROM rounds WHERE attempt_id = ? ORDER BY idx').all(att.id);
    const brief = briefAt(db, att.pair_id, att.brief_version);
    let q = null;
    if (att.mode === 'coached' && prior.filter(p => p.question).length < brief.maxRounds) {
      const transcript = prior.flatMap(p => [{ role: 'learner', text: p.learner_text }, ...(p.question ? [{ role: 'mediator', text: p.question }] : [])]);
      transcript.push({ role: 'learner', text });
      q = await nextQuestion({ brief, exercise: { title: att.title, prompt: att.prompt }, transcript, ai });
    }
    try {
      const roundId = Number(db.prepare(
        'INSERT INTO rounds (attempt_id, idx, learner_text, question, question_source, verdict, flagged) VALUES (?, ?, ?, ?, ?, ?, 0)')
        .run(att.id, prior.length, text, q?.question ?? null, q?.source ?? null, q?.verdict ? JSON.stringify(q.verdict) : null).lastInsertRowid);
      res.status(201).json({ roundId, question: q?.question ?? null });
    } catch (e) {
      if (/UNIQUE/.test(e.message)) throw httpError(409, 'concurrent round, retry');
      throw e;
    }
  });

  r.get('/attempts/:id', learner, (req, res) => {
    const att = ownAttempt(req.params.id, req.user.id);
    if (!att) throw httpError(404, 'attempt not found');
    const rounds = db.prepare('SELECT id, learner_text AS text, question FROM rounds WHERE attempt_id = ? ORDER BY idx').all(att.id);
    res.json({
      id: att.id, status: att.status, graded: att.graded,
      exercise: { title: att.title, prompt: att.prompt, mode: att.mode },
      rubric: learnerBriefView(briefAt(db, att.pair_id, att.brief_version)).rubric,
      rounds, scores: [],
    });
  });

  r.post('/rounds/:id/flag', learner, (req, res) => {
    const round = db.prepare(
      `SELECT r.id, r.question FROM rounds r JOIN attempts a ON a.id = r.attempt_id
       JOIN exercises e ON e.id = a.exercise_id JOIN pairs p ON p.id = e.pair_id
       WHERE r.id = ? AND p.learner_id = ?`).get(Number(req.params.id), req.user.id);
    if (!round) throw httpError(404, 'round not found');
    if (!round.question) throw httpError(400, 'round has no question to flag');
    db.prepare('UPDATE rounds SET flagged = 1 WHERE id = ?').run(round.id);
    res.status(204).end();
  });

  return r;
}
