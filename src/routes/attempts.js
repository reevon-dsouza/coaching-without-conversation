import { Router } from 'express';
import { requireUser, requireRole, httpError } from '../auth.js';
import { latestBrief, briefAt, learnerBriefView } from '../skills.js';
import { nextQuestion } from '../mediator.js';
import { gradeAttempt } from '../grading.js';

export function attemptsRoutes({ db, ai }) {
  const r = Router();
  const learner = [requireUser(db), requireRole('learner')];
  const coach = [requireUser(db), requireRole('coach')];

  // Non-numeric ids give NaN, which matches nothing -> 404.
  const ownAttempt = (id, userId) => db.prepare(
    `SELECT a.*, e.title, e.prompt, e.mode, e.pair_id FROM attempts a
     JOIN exercises e ON e.id = a.exercise_id JOIN pairs p ON p.id = e.pair_id
     WHERE a.id = ? AND p.learner_id = ?`).get(Number(id), userId);

  // {first:{skill:{score,evidence,source}}, final:{...}}; the coach row wins (sorted after 'ai', so it overwrites).
  const effectiveScores = attemptId => {
    const out = { first: {}, final: {} };
    for (const s of db.prepare("SELECT draft, skill, score, evidence, source FROM scores WHERE attempt_id = ? ORDER BY source").all(attemptId)) {
      out[s.draft][s.skill] = { score: s.score, evidence: s.evidence, source: s.source };
    }
    return out;
  };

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
    const raw = req.body?.text;
    if (typeof raw !== 'string' || !raw.trim() || raw.trim().length > 10000) throw httpError(400, 'text must be 1-10000 characters');
    const text = raw.trim();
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
      // Conditional on still being open: a submit may have landed while the mediator was thinking.
      const ins = db.prepare(
        `INSERT INTO rounds (attempt_id, idx, learner_text, question, question_source, verdict, flagged)
         SELECT ?, ?, ?, ?, ?, ?, 0 WHERE EXISTS (SELECT 1 FROM attempts WHERE id = ? AND status = 'open')`)
        .run(att.id, prior.length, text, q?.question ?? null, q?.source ?? null, q?.verdict ? JSON.stringify(q.verdict) : null, att.id);
      if (!ins.changes) throw httpError(409, 'attempt already submitted');
      const roundId = Number(ins.lastInsertRowid);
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
    const rubric = learnerBriefView(briefAt(db, att.pair_id, att.brief_version)).rubric;
    const final = effectiveScores(att.id).final;
    const scores = Object.keys(rubric).filter(k => final[k])
      .map(skill => ({ skill, score: final[skill].score, evidence: final[skill].evidence, level: rubric[skill][final[skill].score] }));
    res.json({
      id: att.id, status: att.status, graded: !!att.graded,
      exercise: { title: att.title, prompt: att.prompt, mode: att.mode },
      rubric, rounds, scores,
    });
  });

  r.post('/attempts/:id/submit', learner, async (req, res) => {
    const att = ownAttempt(req.params.id, req.user.id);
    if (!att) throw httpError(404, 'attempt not found');
    if (att.status !== 'open') throw httpError(409, 'attempt already submitted');
    const rounds = db.prepare('SELECT learner_text FROM rounds WHERE attempt_id = ? ORDER BY idx').all(att.id);
    if (!rounds.length) throw httpError(400, 'nothing to submit');
    // Claim the submit before the slow grading call so a concurrent second submit is refused.
    if (!db.prepare("UPDATE attempts SET status = 'submitted', submitted_at = ? WHERE id = ? AND status = 'open'").run(Date.now(), att.id).changes) {
      throw httpError(409, 'attempt already submitted');
    }
    let graded = false;
    try {
      graded = await gradeAttempt({
        db, ai, attemptId: att.id, brief: briefAt(db, att.pair_id, att.brief_version),
        exercise: { title: att.title, prompt: att.prompt },
        firstText: rounds[0].learner_text, finalText: rounds.at(-1).learner_text,
      });
    } catch (e) {
      console.error('grading failed for attempt', att.id, e);
    }
    res.json({ graded });
  });

  r.get('/pairs/:id/attempts', coach, (req, res) => {
    if (!db.prepare('SELECT 1 FROM pairs WHERE id = ? AND coach_id = ?').get(Number(req.params.id), req.user.id)) throw httpError(404, 'pair not found');
    const attempts = db.prepare(
      `SELECT a.id, a.brief_version, a.status, a.graded, e.id AS ex_id, e.title, e.mode FROM attempts a
       JOIN exercises e ON e.id = a.exercise_id WHERE e.pair_id = ? ORDER BY a.created_at DESC, a.id DESC`).all(Number(req.params.id));
    const roundsOf = db.prepare('SELECT id, idx, learner_text, question, question_source, verdict, flagged FROM rounds WHERE attempt_id = ? ORDER BY idx');
    res.json(attempts.map(a => ({
      id: a.id, exercise: { id: a.ex_id, title: a.title, mode: a.mode }, briefVersion: a.brief_version,
      status: a.status, graded: !!a.graded,
      rounds: roundsOf.all(a.id).map(x => ({
        id: x.id, idx: x.idx, text: x.learner_text, question: x.question, source: x.question_source,
        verdict: x.verdict ? JSON.parse(x.verdict) : null, flagged: !!x.flagged,
      })),
      scores: effectiveScores(a.id),
    })));
  });

  r.put('/attempts/:id/scores', coach, (req, res) => {
    const att = db.prepare(
      `SELECT a.id, a.status, a.brief_version, e.pair_id FROM attempts a JOIN exercises e ON e.id = a.exercise_id
       JOIN pairs p ON p.id = e.pair_id WHERE a.id = ? AND p.coach_id = ?`).get(Number(req.params.id), req.user.id);
    if (!att) throw httpError(404, 'attempt not found');
    const { draft, skill, score } = req.body ?? {};
    if (draft !== 'first' && draft !== 'final') throw httpError(400, 'draft must be first or final');
    if (!briefAt(db, att.pair_id, att.brief_version).skills.includes(skill)) throw httpError(400, 'skill not in the pinned brief');
    if (!Number.isInteger(score) || score < 0 || score > 3) throw httpError(400, 'score must be an integer 0-3');
    if (att.status !== 'submitted') throw httpError(409, 'attempt not submitted');
    db.prepare(`INSERT INTO scores (attempt_id, draft, skill, score, evidence, source) VALUES (?, ?, ?, ?, NULL, 'coach')
                ON CONFLICT(attempt_id, draft, skill, source) DO UPDATE SET score = excluded.score`).run(att.id, draft, skill, score);
    res.status(204).end();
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
