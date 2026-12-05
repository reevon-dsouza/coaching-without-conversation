const r2 = x => Math.round(x * 100) / 100;
const mean = xs => xs.reduce((a, b) => a + b, 0) / xs.length;

/** Per-skill progress from probe first-draft scores (primary) and coached lift. See spec §5. */
export function computeProgress(skills, attempts) {
  const sorted = [...attempts].sort((a, b) => a.submittedAt - b.submittedAt);
  return skills.map(skill => {
    const probes = sorted.filter(a => a.mode === 'probe' && a.first[skill] !== undefined).map(a => a.first[skill]);
    const lifts = sorted.filter(a => a.mode === 'coached' && a.first[skill] !== undefined && a.final[skill] !== undefined)
      .slice(-3).map(a => a.final[skill] - a.first[skill]);
    const lift = lifts.length ? r2(mean(lifts)) : null;
    if (probes.length < 3) return { skill, baseline: null, current: null, delta: null, lift, probes: probes.length, status: 'insufficient' };
    const baseline = mean(probes.slice(0, 2)), current = mean(probes.slice(-2)), d = current - baseline;
    return {
      skill, baseline: r2(baseline), current: r2(current), delta: r2(d), lift, probes: probes.length,
      status: d >= 0.5 ? 'improving' : d <= -0.5 ? 'declining' : 'flat',
    };
  });
}

export function fidelityStats(rounds) {
  const q = rounds.filter(r => r.question_source);
  return {
    questions: q.length,
    ai: q.filter(r => r.question_source === 'ai').length,
    fallback: q.filter(r => r.question_source === 'fallback').length,
    flagged: rounds.filter(r => r.flagged === 1).length,
  };
}

/** Share of AI score rows the coach did not override; null if there are no AI rows. */
export function agreement(scoreRows) {
  const key = s => `${s.attempt_id}|${s.draft}|${s.skill}`;
  const overridden = new Set(scoreRows.filter(s => s.source === 'coach').map(key));
  const ai = scoreRows.filter(s => s.source === 'ai');
  return ai.length ? r2(ai.filter(s => !overridden.has(key(s))).length / ai.length) : null;
}
