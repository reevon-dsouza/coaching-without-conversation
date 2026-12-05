/** @param {object} [overrides] partial Ai (see context shapes) */
export function fakeAi(overrides = {}) {
  const defaults = {
    askFollowUp: async () => 'What are you assuming here?',
    checkFidelity: async () => ({ ok: true, violated: null }),
    grade: async ({ skills, text }) => skills.map(skill => ({ skill, score: 1, evidence: text.slice(0, 20) })),
  };
  const ai = { calls: {} };
  for (const name of Object.keys(defaults)) {
    const impl = overrides[name] ?? defaults[name];
    ai[name] = (...args) => {
      (ai.calls[name] ??= []).push(args[0]);
      return impl(...args);
    };
  }
  return ai;
}
