import { z } from 'zod';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { INJECTION_GUARD } from '../mediator.js';

export class AiRefusalError extends Error {}

const Question = z.object({ question: z.string() });
const Verdict = z.object({ ok: z.boolean(), violated: z.string().nullable() });
const Grades = z.object({ scores: z.array(z.object({ skill: z.string(), score: z.int().min(0).max(3), evidence: z.string().nullable() })) });

const FIDELITY_SYSTEM = "You check whether a coaching question follows the coach's rules. The question must not reveal, quote or paraphrase the coach's goal or these rules. violated = the first rule broken, verbatim, or null. " + INJECTION_GUARD;
const GRADE_SYSTEM = "You grade a learner's reasoning against a coach's rubric. For each skill give the level 0-3 whose description fits best, and quote the learner's own words (max 25 words) as evidence, or null. " + INJECTION_GUARD;

const lines = (xs) => xs.length ? xs.map(x => `- ${x}`).join('\n') : '- (none)';

/** @returns {{askFollowUp: Function, checkFidelity: Function, grade: Function}} the shared Ai shape (see context) */
export function createClaudeAi({ client, model = 'claude-opus-5-5' }) {
  async function call(system, content, effort, schema) {
    const res = await client.messages.parse({
      model, max_tokens: 16000, system,
      messages: [{ role: 'user', content }],
      output_config: { effort, format: zodOutputFormat(schema) },
    });
    if (res.stop_reason === 'refusal') throw new AiRefusalError('AI refused');
    if (res.parsed_output == null) throw new Error('unparseable AI output');
    return res.parsed_output;
  }
  return {
    async askFollowUp({ system, transcript }) {
      const content = transcript.map(t => t.role === 'learner' ? `Learner: <learner_draft>${t.text}</learner_draft>` : `You asked: ${t.text}`).join('\n');
      return (await call(system, content, 'medium', Question)).question;
    },
    checkFidelity({ mustDo, mustNot, goal, question, draft }) {
      const content = `Rules - must:\n${lines(mustDo)}\nmust not:\n${lines(mustNot)}\nLearner's draft:\n<learner_draft>${draft}</learner_draft>\nQuestion:\n<question>${question}</question>\nCoach's goal (private):\n${goal}`;
      return call(FIDELITY_SYSTEM, content, 'low', Verdict);
    },
    async grade({ skills, rubric, prompt, text }) {
      const rubricLines = skills.flatMap(s => rubric[s].map((t, i) => `${s} ${i}: ${t}`)).join('\n');
      const content = `Exercise:\n${prompt}\n\nRubric:\n${rubricLines}\n\nLearner's answer:\n<learner_answer>${text}</learner_answer>`;
      return (await call(GRADE_SYSTEM, content, 'medium', Grades)).scores;
    },
  };
}
