import { Router } from 'express';
import { requireUser, requireRole, httpError } from '../auth.js';
import { latestBrief } from '../skills.js';
import { effectiveScores } from '../grading.js';
import { computeProgress, fidelityStats, agreement } from '../progress.js';

export function progressRoutes({ db }) {
  const r = Router();

  const attemptsOf = pairId => db.prepare(
    `SELECT a.id, a.submitted_at, e.mode FROM attempts a JOIN exercises e ON e.id = a.exercise_id
     WHERE e.pair_id = ? AND a.status = 'submitted' AND a.graded = 1`).all(pairId);
  const skillsOf = (pairId, atts) => {
    const brief = latestBrief(db, pairId);
    const num = m => Object.fromEntries(Object.entries(m).map(([k, v]) => [k, v.score]));
    return computeProgress(brief ? brief.brief.skills : [], atts.map(a => {
      const s = effectiveScores(db, a.id);
      return { mode: a.mode, submittedAt: a.submitted_at, first: num(s.first), final: num(s.final) };
    }));
  };

  r.get('/pairs/:id/progress', requireUser(db), requireRole('coach'), (req, res) => {
    const pair = db.prepare('SELECT id FROM pairs WHERE id = ? AND coach_id = ?').get(Number(req.params.id), req.user.id);
    if (!pair) throw httpError(404, 'pair not found');
    const atts = attemptsOf(pair.id);
    const ids = atts.map(a => a.id).join(',') || 'NULL'; // ids are our own integers
    res.json({
      skills: skillsOf(pair.id, atts),
      fidelity: fidelityStats(db.prepare(`SELECT question_source, flagged FROM rounds WHERE attempt_id IN (${ids})`).all()),
      agreement: agreement(db.prepare(`SELECT attempt_id, draft, skill, source FROM scores WHERE attempt_id IN (${ids})`).all()),
    });
  });

  r.get('/progress', requireUser(db), requireRole('learner'), (req, res) => {
    const pair = db.prepare('SELECT id FROM pairs WHERE learner_id = ?').get(req.user.id);
    if (!pair) throw httpError(404, 'not paired');
    res.json({ skills: skillsOf(pair.id, attemptsOf(pair.id)) });
  });

  return r;
}
