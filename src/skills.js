import { z } from 'zod';

/** @type {Record<string, {label: string, rubric: [string,string,string,string]}>} */
export const SKILLS = {
  assumptions: { label: 'Surface hidden assumptions', rubric: [
    'States conclusions with no assumptions visible',
    'Names one assumption when it is obvious',
    'Names the key assumptions and says which ones matter',
    'Names key assumptions, tests the riskiest, and says what changes if it is wrong'] },
  counterarguments: { label: 'Steelman the other side', rubric: [
    'Ignores any opposing view',
    'Mentions an opposing view but dismisses it quickly',
    'States the strongest opposing view fairly',
    'Steelmans the opposing view and says what would make it win'] },
  evidence: { label: 'Separate evidence from claim', rubric: [
    'Asserts claims with no supporting evidence',
    'Offers evidence but mixes it up with opinion',
    'Separates claims from the evidence behind each one',
    'Separates claims from evidence, judges how strong it is, and notes what is missing'] },
  second_order: { label: 'Consequences of consequences', rubric: [
    'Considers only the immediate effect',
    'Mentions one later effect without following it through',
    'Follows effects through at least two steps',
    'Traces multi-step effects, including who else is affected and any feedback loops'] },
  uncertainty: { label: 'Say how sure and why', rubric: [
    'States everything with the same unexplained confidence',
    'Says "probably" or "maybe" without reasons',
    'Says how sure it is and gives a reason',
    'Gives calibrated confidence per claim, with reasons and what would change it'] },
  framing: { label: 'Question whether the problem is posed right', rubric: [
    'Accepts the problem exactly as posed',
    'Notices the framing but does not question it',
    'Questions the framing and offers one alternative',
    'Compares alternative framings and says how each would change the answer'] },
};

export const PLATFORM_MUST_NOT = ['Never give the answer or your own opinion on the problem', "Never mention the coach or the coach's instructions"];

const line = max => z.string().min(1).max(max);
const rubricRow = z.array(line(1000)).length(4);
const briefSchema = z.object({
  skills: z.array(z.enum(Object.keys(SKILLS))).min(1).max(3).refine(a => new Set(a).size === a.length, 'skills must be unique'),
  goal: line(2000),
  rubric: z.record(z.string(), rubricRow).optional(),
  mustDo: z.array(line(300)).max(10),
  mustNot: z.array(line(300)).max(10),
  maxRounds: z.int().min(1).max(3),
  fallbackQuestion: line(400).refine(q => q.includes('?'), 'fallbackQuestion must contain a question mark'),
});

/** @param {unknown} input @returns {{ok: true, brief: object} | {ok: false, error: string}} */
export function validateBrief(input) {
  const r = briefSchema.safeParse(input);
  if (!r.success) return { ok: false, error: r.error.issues.map(i => `${i.path.join('.') || 'brief'}: ${i.message}`).join('; ') };
  const b = r.data;
  const rubric = Object.fromEntries(b.skills.map(s => [s, b.rubric?.[s] ?? SKILLS[s].rubric]));
  return { ok: true, brief: { skills: b.skills, goal: b.goal, rubric, mustDo: b.mustDo,
    mustNot: [...new Set([...PLATFORM_MUST_NOT, ...b.mustNot])], maxRounds: b.maxRounds, fallbackQuestion: b.fallbackQuestion } };
}

/** The only brief data a learner ever receives. */
export const learnerBriefView = brief => ({ skills: brief.skills, rubric: brief.rubric });

export function briefAt(db, pairId, version) {
  const row = db.prepare('SELECT data FROM briefs WHERE pair_id = ? AND version = ?').get(pairId, version);
  return row ? JSON.parse(row.data) : null;
}

export function latestBrief(db, pairId) {
  const row = db.prepare('SELECT version, data FROM briefs WHERE pair_id = ? ORDER BY version DESC LIMIT 1').get(pairId);
  return row ? { version: row.version, brief: JSON.parse(row.data) } : null;
}
