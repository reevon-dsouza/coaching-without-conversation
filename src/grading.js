const norm = s => s.replace(/\s+/g, ' ').trim().toLowerCase();

/** @param {string|null} quote @param {string} text @returns {string|null} quote only if it appears verbatim (modulo whitespace/case) */
export function verifyEvidence(quote, text) {
  if (!quote || !norm(quote)) return null;
  return norm(text).includes(norm(quote)) ? quote : null;
}

/** Grades first and final drafts; all-or-nothing. @returns {Promise<boolean>} */
export async function gradeAttempt({ db, ai, attemptId, brief, exercise, firstText, finalText }) {
  const rows = [];
  try {
    for (const [draft, text] of [['first', firstText], ['final', finalText]]) {
      const seen = new Set();
      const out = await ai.grade({ skills: brief.skills, rubric: brief.rubric, prompt: exercise.prompt, text });
      for (const s of out) {
        if (!brief.skills.includes(s.skill) || seen.has(s.skill) || !Number.isInteger(s.score) || s.score < 0 || s.score > 3) continue;
        seen.add(s.skill);
        rows.push([attemptId, draft, s.skill, s.score, verifyEvidence(s.evidence, text)]);
      }
    }
  } catch {
    return false;
  }
  const ins = db.prepare("INSERT INTO scores (attempt_id, draft, skill, score, evidence, source) VALUES (?,?,?,?,?,'ai')");
  db.exec('BEGIN');
  try {
    for (const r of rows) ins.run(...r);
    db.prepare('UPDATE attempts SET graded = 1 WHERE id = ?').run(attemptId);
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
  return true;
}

/** {first:{skill:{score,evidence,source}}, final:{...}}; the coach row wins (sorted after 'ai', so it overwrites). */
export function effectiveScores(db, attemptId) {
  const out = { first: {}, final: {} };
  for (const s of db.prepare("SELECT draft, skill, score, evidence, source FROM scores WHERE attempt_id = ? ORDER BY source").all(attemptId)) {
    out[s.draft][s.skill] = { score: s.score, evidence: s.evidence, source: s.source };
  }
  return out;
}
