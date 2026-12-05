import { api, h } from '/api.js';

const $ = id => document.getElementById(id);
const msg = $('msg');
const fail = e => { msg.textContent = e.message; };
let SKILLS = {};
const label = k => SKILLS[k]?.label ?? k;
const STATUS = { open: 'In progress', submitted: 'Submitted' };

$('logout').addEventListener('click', () => api('/logout', { method: 'POST' }).then(() => { location.href = '/'; }, fail));

function renderJoin() {
  $('join').hidden = false; $('main').hidden = true;
  const code = h('input', { id: 'code', type: 'text', required: true, autocomplete: 'off' });
  $('join-body').replaceChildren(h('form', { onsubmit: async e => {
    e.preventDefault(); msg.textContent = '';
    try { await api('/join', { method: 'POST', body: { inviteCode: code.value.trim() } }); await start(); } catch (err) { fail(err); }
  } }, h('label', { for: 'code' }, 'Invite code'), code, h('button', { type: 'submit' }, 'Join')));
}

async function loadExercises() {
  const list = await api('/exercises');
  $('exercises-body').replaceChildren(list.length ? h('ul', {}, list.map(x => h('li', {},
    h('strong', {}, x.title), ' ', h('span', { class: 'badge' }, x.attempt ? STATUS[x.attempt.status] ?? x.attempt.status : 'Not started'), ' ',
    h('button', { type: 'button', onclick: () => openExercise(x) }, x.attempt ? (x.attempt.status === 'open' ? 'Continue' : 'View') : 'Start')))) : h('p', {}, 'No exercises yet.'));
}

async function openExercise(x) {
  msg.textContent = '';
  try {
    const id = x.attempt ? x.attempt.id : (await api(`/exercises/${x.id}/attempts`, { method: 'POST', body: {} })).id;
    await showAttempt(id);
    if (!x.attempt) await loadExercises();
  } catch (e) { fail(e); }
}

async function showAttempt(id) {
  const a = await api(`/attempts/${id}`);
  const box = $('attempt-body');
  $('attempt').hidden = false;
  const thread = h('div', { class: 'thread' }, a.rounds.map((r, i) => h('div', {},
    h('blockquote', {}, h('strong', {}, `Draft ${i + 1}: `), r.text),
    r.question && h('blockquote', { class: 'q' }, h('strong', {}, 'Question for you: '), r.question, ' ',
      h('button', { type: 'button', class: 'link', onclick: async ev => {
        try { await api(`/rounds/${r.id}/flag`, { method: 'POST', body: {} }); ev.target.replaceWith(h('span', { class: 'hint' }, 'Flagged, thank you.')); } catch (e) { fail(e); }
      } }, 'Not helpful')))));
  const parts = [h('h3', {}, a.exercise.title), h('p', {}, a.exercise.prompt), thread];

  if (a.status === 'open') {
    const ta = h('textarea', { id: 'draft', maxlength: 10000 });
    const count = h('p', { class: 'hint', 'aria-live': 'polite' }, '0 / 10000');
    const send = h('button', { type: 'submit', disabled: true }, 'Send draft');
    const submit = h('button', { type: 'button', disabled: !a.rounds.length, onclick: async () => {
      if (!confirm('Submit your final answer? You cannot change it afterwards.')) return;
      submit.disabled = send.disabled = true; msg.textContent = '';
      try { await api(`/attempts/${id}/submit`, { method: 'POST', body: {} }); } catch (e) { fail(e); }
      await Promise.all([showAttempt(id), loadExercises(), loadProgress()]).catch(fail);
    } }, 'Submit final');
    ta.addEventListener('input', () => {
      const n = ta.value.trim().length;
      count.textContent = `${n} / 10000`;
      send.disabled = n === 0 || n > 10000;
    });
    parts.push(h('form', { onsubmit: async e => {
      e.preventDefault(); msg.textContent = '';
      send.disabled = submit.disabled = true; count.textContent = 'Sending…';
      try { await api(`/attempts/${id}/rounds`, { method: 'POST', body: { text: ta.value } }); }
      catch (err) {
        // Keep the learner's text; restore the counter and buttons.
        fail(err); ta.dispatchEvent(new Event('input')); submit.disabled = !a.rounds.length;
        return;
      }
      await showAttempt(id).catch(fail);
    } }, h('label', { for: 'draft' }, 'Your draft'), ta, count, send, submit));
  } else if (a.scores.length === 0) {
    parts.push(h('p', { role: 'status' }, 'Your answer is submitted and waiting for a score.'));
  } else {
    parts.push(h('h3', {}, 'Results'), h('ul', {}, a.scores.map(s => h('li', {},
      h('strong', {}, label(s.skill)), `: ${s.score} / 3 — ${s.level}`,
      s.evidence && h('blockquote', {}, s.evidence)))));
  }
  box.replaceChildren(...parts);
}

async function loadProgress() {
  const p = await api('/progress');
  const n = v => v ?? '—';
  $('progress-body').replaceChildren(p.skills.length ? h('table', {}, h('thead', {}, h('tr', {}, ['Skill', 'Baseline → current', 'Status'].map(t => h('th', {}, t)))),
    h('tbody', {}, p.skills.map(s => h('tr', {}, h('th', { scope: 'row' }, label(s.skill)),
      h('td', {}, `${n(s.baseline)} → ${n(s.current)}`),
      h('td', {}, s.status === 'insufficient' ? `Complete ${Math.max(0, 3 - s.probes)} more probe exercises to see a trend` : s.status))))) : h('p', {}, 'No skills to track yet.'));
}

async function start() {
  $('join').hidden = true; $('main').hidden = false;
  await Promise.all([loadExercises(), loadProgress()]);
}

try {
  SKILLS = await api('/skills');
  try { await start(); } catch (e) { if (e.message === 'not paired') renderJoin(); else throw e; }
} catch (e) { fail(e); }
