import { api, h } from '/api.js';

const $ = id => document.getElementById(id);
const msg = $('msg');
const fail = e => { msg.textContent = e.message; };
const lines = s => s.split('\n').map(x => x.trim()).filter(Boolean);
let SKILLS = {};
let pairs = [];
let selected = null; // pair id
let newCode = null;

$('logout').addEventListener('click', () => api('/logout', { method: 'POST' }).then(() => { location.href = '/'; }, fail));

// ---- Pairs ----
function renderPairs() {
  const box = $('pairs-body');
  box.replaceChildren(
    h('button', { type: 'button', onclick: async () => {
      try { newCode = (await api('/pairs', { method: 'POST', body: {} })).inviteCode; await loadPairs(); } catch (e) { fail(e); }
    } }, 'New pair'),
    newCode ? h('p', { class: 'ok', role: 'status' }, `Invite code: `, h('code', {}, newCode),
      '. Give this code to your learner. You will never message them here — you coach through the brief.') : [],
    pairs.length ? h('ul', {}, pairs.map(p => h('li', { class: p.id === selected ? 'selected' : null },
      h('button', { type: 'button', 'aria-pressed': String(p.id === selected), onclick: () => select(p.id) }, `Pair ${p.id}`),
      p.learner ? `learner: ${p.learner}` : `waiting for learner (code ${p.inviteCode})`,
      ` — brief ${p.briefVersion ? 'v' + p.briefVersion : 'not written yet'}`))) : h('p', {}, 'No pairs yet.'));
}

async function loadPairs() { pairs = await api('/pairs'); renderPairs(); }

function select(id) {
  selected = id;
  msg.textContent = '';
  $('pair-sections').hidden = false;
  renderPairs();
  renderBrief(); renderExercises(); renderAudit(); renderProgress();
}

// ---- Brief ----
async function renderBrief() {
  const box = $('brief-body'), pid = selected;
  let cur = null;
  try { cur = await api(`/pairs/${pid}/brief`); } catch (e) { if (e.message !== 'no brief yet') return fail(e); }
  if (pid !== selected) return;
  const b = cur?.brief;
  const checked = new Set(b?.skills ?? []);
  const rubric = { ...(b?.rubric ?? {}) }; // skill -> 4 strings, kept as the coach edits
  const rubricBox = h('div');
  const boxes = Object.entries(SKILLS).map(([key, s]) =>
    h('label', { class: 'inline' }, h('input', { type: 'checkbox', value: key, checked: checked.has(key), onchange: onSkill }), ' ' + s.label));

  function keepRubric() {
    for (const ta of rubricBox.querySelectorAll('textarea')) (rubric[ta.dataset.skill] ??= [])[Number(ta.dataset.i)] = ta.value;
  }
  function drawRubric() {
    rubricBox.replaceChildren(...[...checked].map(k => h('fieldset', {}, h('legend', {}, `Rubric: ${SKILLS[k].label}`),
      SKILLS[k].rubric.map((def, i) => {
        const id = `r-${k}-${i}`;
        const ta = h('textarea', { id, 'data-skill': k, 'data-i': i }); ta.value = rubric[k]?.[i] ?? def;
        return [h('label', { for: id }, `Score ${i}`), ta];
      }))));
    for (const bx of boxes) { const i = bx.firstChild; i.disabled = checked.size >= 3 && !i.checked; }
  }
  function onSkill(e) {
    keepRubric();
    e.target.checked ? checked.add(e.target.value) : checked.delete(e.target.value);
    drawRubric();
  }
  drawRubric();

  const goal = h('textarea', { id: 'goal', required: true }); goal.value = b?.goal ?? '';
  const mustDo = h('textarea', { id: 'mustdo' }); mustDo.value = (b?.mustDo ?? []).join('\n');
  const mustNot = h('textarea', { id: 'mustnot' }); mustNot.value = (b?.mustNot ?? []).join('\n');
  const rounds = h('select', { id: 'maxrounds' }, [1, 2, 3].map(n => h('option', { value: n }, String(n))));
  rounds.value = String(b?.maxRounds ?? 2);
  const fallback = h('input', { id: 'fallback', type: 'text', required: true }); fallback.value = b?.fallbackQuestion ?? '';
  const status = h('p', { role: 'status' });

  box.replaceChildren(
    h('p', {}, cur ? `Current version: v${cur.version}` : 'No brief yet — saving creates version 1.'),
    h('form', { onsubmit: async e => {
      e.preventDefault(); keepRubric(); msg.textContent = ''; status.textContent = '';
      const skills = [...checked];
      try {
        const r = await api(`/pairs/${pid}/brief`, { method: 'PUT', body: {
          skills, goal: goal.value, rubric: Object.fromEntries(skills.map(k => [k, rubric[k] ?? SKILLS[k].rubric])),
          mustDo: lines(mustDo.value), mustNot: lines(mustNot.value),
          maxRounds: Number(rounds.value), fallbackQuestion: fallback.value } });
        await loadPairs();
        renderProgress();
        await renderBrief();
        $('brief-body').querySelector('[role=status]').textContent = `Saved as version ${r.version}.`;
      } catch (err) { fail(err); }
    } },
      h('fieldset', {}, h('legend', {}, 'Skills (choose 1 to 3)'), boxes),
      h('label', { for: 'goal' }, 'Your goal (private — the learner never sees this)'), goal,
      rubricBox,
      h('label', { for: 'mustdo' }, 'Must do ', h('span', { class: 'hint' }, '(one rule per line)')), mustDo,
      h('label', { for: 'mustnot' }, 'Must not ', h('span', { class: 'hint' }, '(one rule per line; the two platform rules are always included)')), mustNot,
      h('label', { for: 'maxrounds' }, 'Max rounds'), rounds,
      h('label', { for: 'fallback' }, 'Fallback question (must contain a ?)'), fallback,
      h('button', { type: 'submit' }, 'Save brief'), status));
}

// ---- Exercises ----
async function renderExercises() {
  const pid = selected, box = $('exercises-body');
  let list;
  try { list = await api(`/pairs/${pid}/exercises`); } catch (e) { return fail(e); }
  if (pid !== selected) return;
  const title = h('input', { id: 'ex-title', type: 'text', required: true, maxlength: 200 });
  const prompt = h('textarea', { id: 'ex-prompt', required: true, maxlength: 5000 });
  const mode = h('select', { id: 'ex-mode' }, h('option', { value: 'coached' }, 'Coached'), h('option', { value: 'probe' }, 'Probe'));
  box.replaceChildren(
    h('form', { onsubmit: async e => {
      e.preventDefault(); msg.textContent = '';
      try { await api(`/pairs/${pid}/exercises`, { method: 'POST', body: { title: title.value, prompt: prompt.value, mode: mode.value } }); renderExercises(); renderAudit(); }
      catch (err) { fail(err); }
    } },
      h('label', { for: 'ex-title' }, 'Title'), title,
      h('label', { for: 'ex-prompt' }, 'Prompt'), prompt,
      h('label', { for: 'ex-mode' }, 'Mode'), mode,
      h('p', { class: 'hint' }, 'Probe = no help, used to measure progress'),
      h('button', { type: 'submit' }, 'Add exercise')),
    list.length ? h('ul', {}, list.map(x => h('li', {}, h('strong', {}, x.title), ' ', h('span', { class: 'badge' }, x.mode), ' — ', x.prompt))) : h('p', {}, 'No exercises yet.'));
}

// ---- Audit ----
async function renderAudit() {
  const pid = selected, box = $('audit-body');
  let atts;
  try { atts = await api(`/pairs/${pid}/attempts`); } catch (e) { return fail(e); }
  if (pid !== selected) return;
  box.replaceChildren(...(atts.length ? atts.map(a => {
    const skills = a.skills; // the attempt's pinned brief skills, so ungraded attempts can be scored by hand
    const cell = (draft, skill) => {
      const s = a.scores[draft][skill];
      if (a.status !== 'submitted') return h('td', {}, '—');
      const id = `sc-${a.id}-${draft}-${skill}`;
      const sel = h('select', { id, 'aria-label': `${SKILLS[skill]?.label ?? skill}, ${draft} draft`, onchange: async () => {
        if (sel.value === '') return;
        try { await api(`/attempts/${a.id}/scores`, { method: 'PUT', body: { draft, skill, score: Number(sel.value) } }); renderAudit(); renderProgress(); }
        catch (err) { fail(err); }
      } }, !s && h('option', { value: '' }, '—'), [0, 1, 2, 3].map(n => h('option', { value: n }, String(n))));
      sel.value = s ? String(s.score) : '';
      return h('td', {}, sel, ' ', h('span', { class: 'hint' }, !s ? 'Not scored' : s.source === 'coach' ? 'Coach' : 'AI'));
    };
    return h('div', { class: 'attempt' },
      h('h3', {}, `${a.exercise.title} `, h('span', { class: 'badge' }, a.exercise.mode), ` — ${a.status}, brief v${a.briefVersion}`),
      h('ol', {}, a.rounds.map(r => h('li', {},
        h('p', {}, h('strong', {}, 'Draft: '), r.text),
        r.question && h('p', {}, h('strong', {}, 'Question: '), r.question, ' ',
          h('span', { class: 'badge' + (r.source === 'ai' ? '' : ' fallback') }, r.source === 'ai' ? 'AI ✓' : 'Fallback'),
          r.verdict?.violated && h('span', { class: 'error' }, ` violated: ${r.verdict.violated}`),
          r.flagged && h('span', { title: 'Flagged by learner' }, ' 🚩'))))),
      skills.length ? h('table', {}, h('caption', {}, 'Scores (0-3)'),
        h('thead', {}, h('tr', {}, h('th', {}, 'Skill'), h('th', {}, 'First draft'), h('th', {}, 'Final'))),
        h('tbody', {}, skills.map(k => h('tr', {}, h('th', { scope: 'row' }, SKILLS[k]?.label ?? k), cell('first', k), cell('final', k))))) : null);
  }) : [h('p', {}, 'No attempts yet.')]));
}

// ---- Progress ----
async function renderProgress() {
  const pid = selected, box = $('progress-body');
  let p;
  try { p = await api(`/pairs/${pid}/progress`); } catch (e) { return fail(e); }
  if (pid !== selected) return;
  const n = v => v ?? '—';
  box.replaceChildren(
    p.skills.length ? h('table', {}, h('thead', {}, h('tr', {}, ['Skill', 'Baseline → current (delta)', 'Status', 'Lift'].map(t => h('th', {}, t)))),
      h('tbody', {}, p.skills.map(s => h('tr', {}, h('th', { scope: 'row' }, SKILLS[s.skill]?.label ?? s.skill),
        h('td', {}, `${n(s.baseline)} → ${n(s.current)} (${n(s.delta)})`),
        h('td', {}, s.status === 'insufficient' ? `insufficient (${s.probes}/3 probes)` : s.status),
        h('td', {}, String(n(s.lift))))))) : h('p', {}, 'Write a brief to track skills.'),
    h('p', {}, `Questions: ${p.fidelity.questions} (AI ${p.fidelity.ai}, fallback ${p.fidelity.fallback}), flagged: ${p.fidelity.flagged}. `,
      `Grader agreement: ${p.agreement == null ? '—' : Math.round(p.agreement * 100) + '%'}`));
}

try { SKILLS = await api('/skills'); await loadPairs(); } catch (e) { fail(e); }
