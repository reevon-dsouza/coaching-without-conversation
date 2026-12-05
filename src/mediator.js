import { SKILLS } from './skills.js';

export function buildMediatorPrompt(brief, exercise) {
  const bullets = xs => (xs.length ? xs : ['(nothing extra)']).map(x => `- ${x}`);
  return [
    'You are a thinking coach\'s assistant. A learner is working on the exercise below.',
    'Your only job: ask the learner exactly one short question that makes them think harder about their own answer.',
    `Focus skills: ${brief.skills.map(k => `${SKILLS[k].label} (${k})`).join(', ')}`,
    'What good looks like for each skill:',
    ...brief.skills.map(k => `${k}: ${brief.rubric[k][3]}`),
    `The coach's goal for this learner (never quote or mention it): ${brief.goal}`,
    'You must:',
    ...bullets(brief.mustDo),
    'You must not:',
    ...brief.mustNot.map(x => `- ${x}`),
    `Exercise: ${exercise.title}`,
    exercise.prompt,
    'Reply with the question only.',
  ].join('\n');
}

export function questionShapeOk(q) {
  const t = q.trim();
  return t.length > 0 && t.length <= 400 && t.includes('?');
}

const words = s => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(' ').filter(Boolean);
const windows = ws => { const out = []; for (let i = 0; i + 6 <= ws.length; i++) out.push(ws.slice(i, i + 6).join(' ')); return out; };

export function leaksPrivate(q, privateTexts) {
  const seen = new Set(windows(words(q)));
  return privateTexts.some(t => windows(words(t)).some(w => seen.has(w)));
}

export async function nextQuestion({ brief, exercise, transcript, ai }) {
  const fallback = verdict => ({ question: brief.fallbackQuestion, source: 'fallback', verdict });
  const priv = [brief.goal, ...brief.mustDo, ...brief.mustNot];
  const draft = [...transcript].reverse().find(t => t.role === 'learner')?.text ?? '';
  let verdict = { ok: false, violated: 'error' };
  try {
    for (let i = 0; i < 2; i++) {
      const question = (await ai.askFollowUp({ system: buildMediatorPrompt(brief, exercise), transcript })).trim();
      if (!questionShapeOk(question)) { verdict = { ok: false, violated: 'shape' }; continue; }
      if (leaksPrivate(question, priv)) { verdict = { ok: false, violated: 'leak' }; continue; }
      verdict = await ai.checkFidelity({ mustDo: brief.mustDo, mustNot: brief.mustNot, question, draft });
      if (verdict.ok) return { question, source: 'ai', verdict };
    }
  } catch {
    verdict = { ok: false, violated: 'error' };
  }
  return fallback(verdict);
}
