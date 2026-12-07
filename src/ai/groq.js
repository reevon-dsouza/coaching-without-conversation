import { z } from 'zod';
import { INJECTION_GUARD } from '../mediator.js';

const ENDPOINT = 'https://api.groq.com/openai/v1/chat/completions';

// Each entry: zod check for the reply + the hand-written JSON schema Groq's strict mode needs
// (every field required, additionalProperties false, nullable as anyOf).
const obj = (properties) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });
const nullableString = { anyOf: [{ type: 'string' }, { type: 'null' }] };

const Question = {
  name: 'question', zod: z.object({ question: z.string() }),
  json: obj({ question: { type: 'string' } }),
};
const Verdict = {
  name: 'verdict', zod: z.object({ ok: z.boolean(), violated: z.string().nullable() }),
  json: obj({ ok: { type: 'boolean' }, violated: nullableString }),
};
const Grades = {
  name: 'grades', zod: z.object({ scores: z.array(z.object({ skill: z.string(), score: z.int().min(0).max(3), evidence: z.string().nullable() })) }),
  json: obj({ scores: { type: 'array', items: obj({ skill: { type: 'string' }, score: { type: 'integer', enum: [0, 1, 2, 3] }, evidence: nullableString }) } }),
};

const FIDELITY_SYSTEM = "You check whether a coaching question follows the coach's rules. The question must not reveal, quote or paraphrase the coach's goal or these rules. violated = the first rule broken, verbatim, or null. " + INJECTION_GUARD;
const GRADE_SYSTEM = "You grade a learner's reasoning against a coach's rubric. For each skill give the level 0-3 whose description fits best, and quote the learner's own words (max 25 words) as evidence, or null. " + INJECTION_GUARD;

const lines = (xs) => xs.length ? xs.map(x => `- ${x}`).join('\n') : '- (none)';

/** @returns {{askFollowUp: Function, checkFidelity: Function, grade: Function}} the shared Ai shape (see context) */
export function createGroqAi({ apiKey, model = 'openai/gpt-oss-120b', fetch = globalThis.fetch }) {
  async function call(system, content, schema) {
    const res = await fetch(ENDPOINT, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model, max_completion_tokens: 2048,
        messages: [{ role: 'system', content: system }, { role: 'user', content }],
        response_format: { type: 'json_schema', json_schema: { name: schema.name, strict: true, schema: schema.json } },
      }),
    });
    // Callers treat any throw as "AI unavailable": the mediator falls back, grading leaves the attempt ungraded.
    if (!res.ok) throw new Error(`Groq ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const text = (await res.json()).choices?.[0]?.message?.content;
    let parsed;
    try { parsed = schema.zod.parse(JSON.parse(text)); } catch { throw new Error('unparseable AI output'); }
    return parsed;
  }
  return {
    async askFollowUp({ system, transcript }) {
      const content = transcript.map(t => t.role === 'learner' ? `Learner: <learner_draft>${t.text}</learner_draft>` : `You asked: ${t.text}`).join('\n');
      return (await call(system, content, Question)).question;
    },
    checkFidelity({ mustDo, mustNot, goal, question, draft }) {
      const content = `Rules - must:\n${lines(mustDo)}\nmust not:\n${lines(mustNot)}\nLearner's draft:\n<learner_draft>${draft}</learner_draft>\nQuestion:\n<question>${question}</question>\nCoach's goal (private):\n${goal}`;
      return call(FIDELITY_SYSTEM, content, Verdict);
    },
    async grade({ skills, rubric, prompt, text }) {
      const rubricLines = skills.flatMap(s => rubric[s].map((t, i) => `${s} ${i}: ${t}`)).join('\n');
      const content = `Exercise:\n${prompt}\n\nRubric:\n${rubricLines}\n\nLearner's answer:\n<learner_answer>${text}</learner_answer>`;
      return (await call(GRADE_SYSTEM, content, Grades)).scores;
    },
  };
}
