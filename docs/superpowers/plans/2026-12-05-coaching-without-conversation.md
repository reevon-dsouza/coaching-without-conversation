# Coaching Without a Conversation — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A web platform where a coach shapes a learner's thinking through a versioned brief, exercises and a rubric, with an AI mediator and grader in between and no direct channel.

**Architecture:** One Node 24 Express app with SQLite (`node:sqlite`) and a JSON API, plus three static vanilla-JS pages. All AI work goes through one injected `ai` object (real: Claude via `@anthropic-ai/sdk`; fake: deterministic, for tests and offline demo). Fidelity, grading-evidence and progress logic are pure functions, unit-tested apart from HTTP.

**Tech Stack:** Node ≥ 24 (ESM, `node:test`, `node:sqlite`, `node:crypto`), Express 5, `@anthropic-ai/sdk`, `zod`.

**Spec:** `docs/superpowers/specs/2026-12-05-coaching-without-conversation-design.md`

## Global Constraints

- Runtime dependencies are exactly `express`, `@anthropic-ai/sdk`, `zod`. No dev dependencies; tests use `node --test` and global `fetch`.
- ES modules (`"type": "module"`), JSDoc for types, relative imports with `.js` extension.
- Model: `claude-opus-5-5`, via `client.messages.parse` + `zodOutputFormat` from `@anthropic-ai/sdk/helpers/zod`. No `thinking`, `temperature` or prefill parameters.
- No endpoint, field or UI lets the coach send free text to the learner or the learner to the coach.
- Private brief fields `goal`, `mustDo`, `mustNot` never appear in any response to a learner.
- Cross-tenant access (a pair, exercise, attempt or round you don't own) returns **404**, never 403. Wrong role for a route returns **403**.
- Learner draft text: 1–10,000 chars after `trim()`, else 400.
- Username `/^[a-z0-9_]{3,32}$/`, password ≥ 8 chars. Passwords hashed with `crypto.scrypt` (16-byte random salt, 64-byte key). Session cookie `sid`: `HttpOnly; SameSite=Strict; Path=/`, 7-day expiry.
- Mutating routes require `Content-Type: application/json` (`express.json()` only parses that; a missing body is a 400).
- Every error response is `{ "error": "<message>" }`.

## Review Focus

1. **Learner guesses another pair's ids** (exercise, attempt, round): expect 404 and nothing leaked. Tests in Task 3 and Task 6.
2. **AI is down or refuses mid-attempt**: learner still gets the coach's fallback question; submit still succeeds and shows "ungraded". Tests in Task 6 and Task 7.
3. **Coach edits the brief while an attempt is open**: the attempt keeps using the version it started with. Test in Task 6.
4. **Learner double-submits, or posts a round after submit**: 409, no second grading. Test in Task 7.
5. **Learner's text is whitespace-only or over 10,000 chars**: 400, no AI call made. Test in Task 6.

---

## File Structure

```
package.json
src/
  server.js            # entry: open DB, pick AI (real/fake), listen
  app.js               # createApp({db, ai}): express app, json, static, routers, error handler
  db.js                # openDb(path): schema
  auth.js              # hashing, sessions, requireUser/requireRole middleware, auth routes
  skills.js            # SKILLS catalog, PLATFORM_MUST_NOT, validateBrief
  mediator.js          # buildMediatorPrompt, questionShapeOk, leaksPrivate, nextQuestion (pure + ai)
  grading.js           # verifyEvidence, gradeAttempt
  progress.js          # computeProgress, fidelityStats (pure)
  ai/fake.js           # fakeAi(overrides)
  ai/claude.js         # createClaudeAi({client, model}), AiRefusalError
  routes/pairs.js      # pairs, invite/join, brief, exercises (coach + learner listing)
  routes/attempts.js   # attempts, rounds, flag, submit, coach audit, overrides
  routes/progress.js   # coach + learner progress
public/
  index.html  coach.html  learner.html  app.css  api.js
test/
  helpers.js  db.test.js  auth.test.js  pairs.test.js  mediator.test.js
  attempts.test.js  grading.test.js  progress.test.js  claude.test.js
```

## Shared shapes (referenced by every task)

```js
/** @typedef {'assumptions'|'counterarguments'|'evidence'|'second_order'|'uncertainty'|'framing'} Skill */
/** @typedef {{skills: Skill[], goal: string, rubric: Record<Skill, [string,string,string,string]>,
 *   mustDo: string[], mustNot: string[], maxRounds: 1|2|3, fallbackQuestion: string}} Brief */
/** @typedef {{role: 'learner'|'mediator', text: string}} Turn */
/** @typedef {{ok: boolean, violated: string|null}} Verdict */
/** @typedef {{skill: Skill, score: 0|1|2|3, evidence: string|null}} SkillScore */
/** @typedef {{
 *   askFollowUp(a: {system: string, transcript: Turn[]}): Promise<string>,
 *   checkFidelity(a: {mustDo: string[], mustNot: string[], question: string, draft: string}): Promise<Verdict>,
 *   grade(a: {skills: Skill[], rubric: Brief['rubric'], prompt: string, text: string}): Promise<SkillScore[]>
 * }} Ai */
```

---

### Task 1: Project scaffold, schema, test harness

**Files:**
- Create: `package.json`, `.gitignore`, `src/db.js`, `src/app.js`, `src/ai/fake.js`, `test/helpers.js`, `test/db.test.js`

**Interfaces:**
- Produces:
  - `openDb(path: string = ':memory:') => DatabaseSync` (from `node:sqlite`), runs schema, `PRAGMA foreign_keys = ON`.
  - `createApp({db, ai}) => express.Application`: `express.json({limit: '100kb'})`, static `public/`, mounts routers (added by later tasks), final error handler returning `{error}` with `err.status ?? 500`.
  - `fakeAi(overrides?: Partial<Ai>) => Ai`. Defaults: `askFollowUp` → `"What are you assuming here?"`; `checkFidelity` → `{ok: true, violated: null}`; `grade` → for each skill `{skill, score: 1, evidence: text.slice(0, 20)}`. Every method, default or override, records its call args on `ai.calls[name]` (array, created on first call; `ai.calls[name]?.length ?? 0` is the call count).
  - `test/helpers.js`: `startApp({ai?}) => Promise<{base: string, db, ai, close(): Promise<void>}>` (listens on port 0, `ai` defaults to `fakeAi()`); `api(base, path, {method='GET', body, cookie}={}) => Promise<{status, body, cookie}>` (sends `Content-Type: application/json` when `body` is given; `body` in the result is parsed JSON or `null` for 204; `cookie` = the `sid=...` pair from `set-cookie`, else the one passed in).

Schema (exact):

```sql
CREATE TABLE IF NOT EXISTS users (id INTEGER PRIMARY KEY, username TEXT NOT NULL UNIQUE,
  pw_hash TEXT NOT NULL, role TEXT NOT NULL CHECK (role IN ('coach','learner')));
CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id), expires_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS pairs (id INTEGER PRIMARY KEY, coach_id INTEGER NOT NULL REFERENCES users(id),
  learner_id INTEGER REFERENCES users(id), invite_code TEXT NOT NULL UNIQUE, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS briefs (id INTEGER PRIMARY KEY, pair_id INTEGER NOT NULL REFERENCES pairs(id),
  version INTEGER NOT NULL, data TEXT NOT NULL, created_at INTEGER NOT NULL, UNIQUE (pair_id, version));
CREATE TABLE IF NOT EXISTS exercises (id INTEGER PRIMARY KEY, pair_id INTEGER NOT NULL REFERENCES pairs(id),
  title TEXT NOT NULL, prompt TEXT NOT NULL, mode TEXT NOT NULL CHECK (mode IN ('coached','probe')),
  created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS attempts (id INTEGER PRIMARY KEY, exercise_id INTEGER NOT NULL REFERENCES exercises(id),
  brief_version INTEGER NOT NULL, status TEXT NOT NULL CHECK (status IN ('open','submitted')),
  graded INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, submitted_at INTEGER,
  UNIQUE (exercise_id));
CREATE TABLE IF NOT EXISTS rounds (id INTEGER PRIMARY KEY, attempt_id INTEGER NOT NULL REFERENCES attempts(id),
  idx INTEGER NOT NULL, learner_text TEXT NOT NULL, question TEXT,
  question_source TEXT CHECK (question_source IN ('ai','fallback')), verdict TEXT,
  flagged INTEGER NOT NULL DEFAULT 0, UNIQUE (attempt_id, idx));
CREATE TABLE IF NOT EXISTS scores (id INTEGER PRIMARY KEY, attempt_id INTEGER NOT NULL REFERENCES attempts(id),
  draft TEXT NOT NULL CHECK (draft IN ('first','final')), skill TEXT NOT NULL,
  score INTEGER NOT NULL CHECK (score BETWEEN 0 AND 3), evidence TEXT,
  source TEXT NOT NULL CHECK (source IN ('ai','coach')), UNIQUE (attempt_id, draft, skill, source));
```

(One learner per pair, so one attempt per exercise: `UNIQUE (exercise_id)`. Effective score = `coach` row if present, else `ai`.)

- [ ] **Step 1: Write `package.json`** — `"type": "module"`, `"engines": {"node": ">=24"}`, scripts `"start": "node src/server.js"`, `"test": "node --test"`; then `npm install express @anthropic-ai/sdk zod`. `.gitignore`: `node_modules/`, `*.db`.

- [ ] **Step 2: Write the failing test** `test/db.test.js`

```js
test('openDb creates all tables', () => {
  const db = openDb();
  const names = db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all().map(r => r.name);
  assert.deepEqual(names, ['attempts','briefs','exercises','pairs','rounds','scores','sessions','users']);
});
test('foreign keys are enforced', () => {
  const db = openDb();
  assert.throws(() => db.prepare('INSERT INTO sessions VALUES (?,?,?)').run('t', 999, 0));
});
test('app serves 404 JSON for unknown api route', async () => {
  const app = await startApp();
  const r = await api(app.base, '/api/nope');
  assert.equal(r.status, 404); assert.ok(r.body.error);
  await app.close();
});
```

- [ ] **Step 3: Run** `node --test test/db.test.js` — Expected: FAIL (module not found).

- [ ] **Step 4: Implement** `src/db.js`, `src/app.js` (add `app.use('/api', (req, res) => res.status(404).json({error: 'not found'}))` before the error handler), `src/ai/fake.js`, `test/helpers.js`.

- [ ] **Step 5: Run** `node --test test/db.test.js` — Expected: 3 pass.

- [ ] **Step 6: Commit** `git add -A && git commit -m "feat: scaffold app, schema and test harness"`

---

### Task 2: Accounts and sessions

**Files:**
- Create: `src/auth.js`, `test/auth.test.js`
- Modify: `src/app.js` (mount `authRoutes`)

**Interfaces:**
- Consumes: `openDb`, `createApp`, `startApp`, `api`.
- Produces:
  - `hashPassword(pw: string) => Promise<string>` (format `salt_hex:key_hex`), `verifyPassword(pw, stored) => Promise<boolean>` (`crypto.timingSafeEqual`).
  - `requireUser(db)` middleware: reads `sid` cookie, loads unexpired session, sets `req.user = {id, username, role}`, else 401.
  - `requireRole(role: 'coach'|'learner')` middleware: 403 if `req.user.role !== role`.
  - `authRoutes({db}) => Router` mounted at `/api`:
    - `POST /register {username, password, role}` → 201 `{id, username, role}` + session cookie. 400 invalid input, 409 username taken.
    - `POST /login {username, password}` → 200 `{id, username, role}` + cookie; 401 `{error: 'invalid credentials'}` for unknown user or wrong password (same message).
    - `POST /logout` → 204, deletes session, clears cookie.
    - `GET /me` → 200 `{id, username, role}` or 401.

- [ ] **Step 1: Write failing tests** `test/auth.test.js`

```js
test('register then me', async () => {
  const r = await api(base, '/api/register', {method: 'POST', body: {username: 'ana', password: 'longpass1', role: 'coach'}});
  assert.equal(r.status, 201); assert.match(r.cookie, /^sid=/);
  const me = await api(base, '/api/me', {cookie: r.cookie});
  assert.deepEqual([me.status, me.body.username, me.body.role], [200, 'ana', 'coach']);
  assert.equal(me.body.pw_hash, undefined);
});
test('register rejects bad input', async () => {
  for (const body of [{username: 'A!', password: 'longpass1', role: 'coach'},
                      {username: 'bob', password: 'short', role: 'coach'},
                      {username: 'bob', password: 'longpass1', role: 'admin'}])
    assert.equal((await api(base, '/api/register', {method: 'POST', body})).status, 400);
});
test('duplicate username is 409', /* register 'dup' twice → second 409 */);
test('login wrong password and unknown user give identical 401', async () => {
  /* both → 401 with body {error: 'invalid credentials'} */
});
test('logout kills the session', /* logout → 204; /me with old cookie → 401 */);
test('expired session is 401', /* UPDATE sessions SET expires_at = 0; /me → 401 */);
test('stored hash is not the password', /* SELECT pw_hash; assert !includes('longpass1') and matches /^[0-9a-f]{32}:[0-9a-f]{128}$/ */);
```

- [ ] **Step 2: Run** `node --test test/auth.test.js` — Expected: FAIL.
- [ ] **Step 3: Implement** `src/auth.js`. Session token: `crypto.randomBytes(32).toString('hex')`. Parse the `cookie` header by hand (split on `;`, then the first `=`).
- [ ] **Step 4: Run** `node --test test/auth.test.js` — Expected: all pass.
- [ ] **Step 5: Commit** `git add -A && git commit -m "feat: accounts, scrypt passwords, cookie sessions"`

---

### Task 3: Pairing, briefs, exercises

**Files:**
- Create: `src/skills.js`, `src/routes/pairs.js`, `test/pairs.test.js`
- Modify: `src/app.js`, `test/helpers.js` (add `makePair`)

**Interfaces:**
- Consumes: `requireUser`, `requireRole`, `api`, `startApp`.
- Produces:
  - `SKILLS: Record<Skill, {label: string, rubric: [string,string,string,string]}>` — six skills from the spec §2. Rubric defaults follow this pattern (implementer writes all six): `assumptions`: `["States conclusions with no assumptions visible", "Names one assumption when it is obvious", "Names the key assumptions and says which ones matter", "Names key assumptions, tests the riskiest, and says what changes if it is wrong"]`.
  - `PLATFORM_MUST_NOT = ['Never give the answer or your own opinion on the problem', "Never mention the coach or the coach's instructions"]`.
  - `validateBrief(input: unknown) => {ok: true, brief: Brief} | {ok: false, error: string}` — zod schema: `skills` 1–3 unique catalog keys; `goal` 1–2000 chars; `rubric` optional per skill (missing → catalog default; present → exactly 4 non-empty strings); `mustDo`/`mustNot` arrays of 0–10 strings, each 1–300 chars; `maxRounds` int 1–3; `fallbackQuestion` 1–400 chars containing `?`. Output `mustNot` = `PLATFORM_MUST_NOT` + coach items, de-duplicated. Output `rubric` contains only the chosen skills.
  - `learnerBriefView(brief: Brief) => {skills, rubric}` — the only brief data a learner ever receives.
  - `latestBrief(db, pairId) => {version: number, brief: Brief} | null`.
  - `briefAt(db, pairId, version) => Brief` — the brief as saved at that version (used for pinned attempts).
  - `pairsRoutes({db}) => Router` at `/api`:
    - coach: `POST /pairs` → 201 `{id, inviteCode}` (`crypto.randomBytes(6).toString('base64url')`); `GET /pairs` → `[{id, inviteCode, learner: username|null, briefVersion: number|null}]` (own pairs only); `PUT /pairs/:id/brief` → 201 `{version}`; `GET /pairs/:id/brief` → `{version, brief}` or 404; `POST /pairs/:id/exercises {title 1–200, prompt 1–5000, mode}` → 201 `{id}`, **409 `{error: 'write a brief first'}` if the pair has no brief**.
    - learner: `POST /join {inviteCode}` → 200 `{pairId}`; 404 unknown code; 409 if code already used or this learner already has a pair. `GET /exercises` → `[{id, title, prompt, mode, attempt: {id, status} | null}]` for the learner's pair, newest first; **404 `{error: 'not paired'}` if the learner has no pair** (the UI shows the join form on this).
  - `test/helpers.js`: `makePair(base, {brief?}) => Promise<{coach: cookie, learner: cookie, pairId}>` — registers a fresh coach + learner (unique usernames), pairs them, and PUTs `brief` (default: `{skills: ['assumptions'], goal: 'Get Sam to question the growth forecast before trusting it', mustDo: ['Ask about one assumption at a time'], mustNot: [], maxRounds: 2, fallbackQuestion: 'Which assumption in your answer are you least sure of?'}`) unless `brief: null`.

- [ ] **Step 1: Write failing tests** `test/pairs.test.js`

```js
test('validateBrief fills defaults and adds platform rules', () => {
  const r = validateBrief({skills: ['evidence'], goal: 'g', mustDo: [], mustNot: ['Be brief'], maxRounds: 1, fallbackQuestion: 'Why?'});
  assert.ok(r.ok);
  assert.deepEqual(r.brief.rubric.evidence, SKILLS.evidence.rubric);
  assert.deepEqual(r.brief.mustNot, [...PLATFORM_MUST_NOT, 'Be brief']);
  assert.deepEqual(Object.keys(r.brief.rubric), ['evidence']);
});
test('validateBrief rejects', () => {
  for (const bad of [{skills: []}, {skills: ['vibes']}, {skills: ['assumptions','evidence','framing','uncertainty']},
                     {maxRounds: 4}, {fallbackQuestion: 'No mark'}, {rubric: {evidence: ['a','b','c']}}])
    assert.equal(validateBrief({...validBase, ...bad}).ok, false);
});
test('invite flow: join once, code single use', async () => {
  /* coach POST /pairs; learner1 join → 200; learner2 join same code → 409; learner1 join another code → 409 */
});
test('learner cannot use coach routes and vice versa', async () => {
  /* learner POST /pairs → 403; coach POST /join → 403; coach GET /exercises → 403 */
});
test('unpaired learner gets 404 not paired', /* fresh learner GET /exercises → 404 {error:'not paired'} */);
test('brief versions increase; GET returns latest', /* PUT twice → versions 1 and 2; GET → version 2 */);
test('another coach gets 404 on my pair', /* coach2 GET /pairs/:id/brief and POST exercises → 404 */);
test('exercise requires a brief', /* makePair({brief: null}); POST exercise → 409 */);
test('learner exercise list contains no private brief fields', async () => {
  const {coach, learner, pairId} = await makePair(base);
  await api(base, `/api/pairs/${pairId}/exercises`, {method: 'POST', cookie: coach, body: {title: 'T', prompt: 'P', mode: 'coached'}});
  const r = await api(base, '/api/exercises', {cookie: learner});
  const raw = JSON.stringify(r.body);
  assert.equal(r.body.length, 1);
  for (const s of ['growth forecast', 'one assumption at a time', 'goal', 'mustDo', 'mustNot']) assert.ok(!raw.includes(s));
});
```

- [ ] **Step 2: Run** `node --test test/pairs.test.js` — Expected: FAIL.
- [ ] **Step 3: Implement** `src/skills.js`, `src/routes/pairs.js`, `makePair`. Ownership checks: load the pair with `WHERE id = ? AND coach_id = ?`; no row → 404.
- [ ] **Step 4: Run** `node --test` — Expected: all pass.
- [ ] **Step 5: Commit** `git add -A && git commit -m "feat: pairing by invite code, versioned briefs, exercises"`

---

### Task 4: Mediator core (fidelity gate)

**Files:**
- Create: `src/mediator.js`, `test/mediator.test.js`

**Interfaces:**
- Consumes: `Brief`, `Ai`, `Turn`, `Verdict` shapes; `fakeAi`.
- Produces:
  - `buildMediatorPrompt(brief: Brief, exercise: {title, prompt}) => string`. Exact lines, in order:
    ```
    You are a thinking coach's assistant. A learner is working on the exercise below.
    Your only job: ask the learner exactly one short question that makes them think harder about their own answer.
    Focus skills: <label (key) for each skill, comma-separated>
    What good looks like for each skill: <one line per skill: "<key>: <rubric[3]>">
    The coach's goal for this learner (never quote or mention it): <goal>
    You must: <each mustDo on its own line, prefixed "- "; "- (nothing extra)" if empty>
    You must not: <each mustNot on its own line, prefixed "- ">
    Exercise: <title>
    <prompt>
    Reply with the question only.
    ```
  - `questionShapeOk(q: string) => boolean` — trimmed, non-empty, ≤ 400 chars, contains `?`.
  - `leaksPrivate(q: string, privateTexts: string[]) => boolean` — normalise both sides (lowercase, replace `[^\p{L}\p{N}]+` with space, split); true if any 6-word window of any private text appears as a 6-word window in `q`. Texts shorter than 6 words never leak.
  - `nextQuestion({brief, exercise, transcript, ai}) => Promise<{question: string, source: 'ai'|'fallback', verdict: Verdict|null}>` — up to 2 tries: `ai.askFollowUp({system: buildMediatorPrompt(...), transcript})` → if shape fails or leaks (private = `[goal, ...mustDo, ...mustNot]`) record verdict `{ok: false, violated: 'shape'|'leak'}` and retry → else `ai.checkFidelity({mustDo, mustNot, question, draft: last learner turn text})`, return `{question, source: 'ai', verdict}` if `ok`. After 2 failures, or if any `ai` call throws, return `{question: brief.fallbackQuestion, source: 'fallback', verdict: <last verdict or {ok: false, violated: 'error'}>}`. Never throws.

- [ ] **Step 1: Write failing tests** `test/mediator.test.js`

Fixtures: `brief = validateBrief(<makePair default brief from Task 3>).brief`; `exercise = {title: 'Launch', prompt: 'Should we launch in March?'}`; `transcript = [{role: 'learner', text: 'We should launch, demand is strong.'}]`.

```js
test('prompt carries every rule and the goal, ends with the instruction', () => {
  const p = buildMediatorPrompt(brief, {title: 'Launch', prompt: 'Should we launch in March?'});
  for (const s of [brief.goal, ...brief.mustDo, ...brief.mustNot, 'Launch', 'Should we launch in March?', 'assumptions'])
    assert.ok(p.includes(s), s);
  assert.ok(p.trimEnd().endsWith('Reply with the question only.'));
});
test('questionShapeOk', () => {
  assert.equal(questionShapeOk('Why?'), true);
  assert.equal(questionShapeOk('   '), false);
  assert.equal(questionShapeOk('No question mark.'), false);
  assert.equal(questionShapeOk('?'.padStart(401, 'a')), false);
});
test('leaksPrivate catches 6-word runs regardless of case/punctuation', () => {
  const goal = 'Get Sam to question the growth forecast before trusting it';
  assert.equal(leaksPrivate('So: question the GROWTH forecast, before trusting it?', [goal]), true);
  assert.equal(leaksPrivate('What makes you trust the forecast?', [goal]), false);
  assert.equal(leaksPrivate('anything?', ['too short']), false);
});
test('nextQuestion returns AI question when it passes', async () => {
  const r = await nextQuestion({brief, exercise, transcript, ai: fakeAi()});
  assert.deepEqual(r, {question: 'What are you assuming here?', source: 'ai', verdict: {ok: true, violated: null}});
});
test('leaking question is never returned; falls back after 2 tries', async () => {
  const ai = fakeAi({askFollowUp: async () => `Will you ${brief.goal.toLowerCase()}?`});
  const r = await nextQuestion({brief, exercise, transcript, ai});
  assert.equal(r.source, 'fallback'); assert.equal(r.question, brief.fallbackQuestion);
  assert.equal(r.verdict.violated, 'leak');
});
test('judge rejection retries once then falls back', /* checkFidelity always {ok:false, violated:'gave an answer'} → fallback, verdict.violated 'gave an answer', askFollowUp called twice */);
test('second try can succeed', /* askFollowUp returns 'bad' then 'Good?' → source 'ai', question 'Good?' */);
test('ai throwing yields fallback, never throws', /* askFollowUp rejects → source 'fallback', verdict {ok:false, violated:'error'} */);
```

- [ ] **Step 2: Run** `node --test test/mediator.test.js` — Expected: FAIL.
- [ ] **Step 3: Implement** `src/mediator.js`.
- [ ] **Step 4: Run** `node --test test/mediator.test.js` — Expected: all pass.
- [ ] **Step 5: Commit** `git add -A && git commit -m "feat: mediator prompt and fidelity gate with fallback"`

---

### Task 5: Grading core

**Files:**
- Create: `src/grading.js`, `test/grading.test.js`

**Interfaces:**
- Consumes: `Ai.grade`, `Brief`.
- Produces:
  - `verifyEvidence(quote: string|null, text: string) => string|null` — collapse whitespace and lowercase both; return the original `quote` if it is a substring, else `null`. Empty/`null` quote → `null`.
  - `gradeAttempt({db, ai, attemptId, brief, exercise, firstText, finalText}) => Promise<boolean>` — calls `ai.grade` for first and final drafts; keeps only entries whose `skill` is in `brief.skills` and whose `score` is an integer 0–3; inserts `scores` rows (`source 'ai'`, verified evidence) in one transaction; sets `attempts.graded = 1`. Returns `true`. If either `ai.grade` call throws, writes nothing and returns `false`.

- [ ] **Step 1: Write failing tests** `test/grading.test.js`

```js
test('verifyEvidence', () => {
  assert.equal(verifyEvidence('assume  Demand', 'We assume demand holds'), 'assume  Demand');
  assert.equal(verifyEvidence('made up quote', 'We assume demand holds'), null);
  assert.equal(verifyEvidence('', 'x'), null);
});
test('gradeAttempt stores first and final scores, drops bad entries, nulls fake evidence', async () => {
  const ai = fakeAi({grade: async ({text}) => [
    {skill: 'assumptions', score: text === 'final' ? 3 : 1, evidence: text === 'final' ? 'final' : 'not in text'},
    {skill: 'framing', score: 2, evidence: null},           // not in brief → dropped
    {skill: 'assumptions', score: 7, evidence: null}]});    // out of range → dropped
  /* insert pair/exercise/attempt rows directly; call gradeAttempt with firstText 'first', finalText 'final' */
  /* assert rows: [{draft:'first', skill:'assumptions', score:1, evidence:null}, {draft:'final', skill:'assumptions', score:3, evidence:'final'}]; attempts.graded = 1 */
});
test('gradeAttempt writes nothing when ai throws', /* grade rejects → returns false, 0 score rows, graded 0 */);
```

- [ ] **Step 2: Run** `node --test test/grading.test.js` — Expected: FAIL.
- [ ] **Step 3: Implement** `src/grading.js` (transaction via `db.exec('BEGIN')` / `COMMIT` / `ROLLBACK`).
- [ ] **Step 4: Run** — Expected: pass.
- [ ] **Step 5: Commit** `git add -A && git commit -m "feat: rubric grading with evidence verification"`

---

### Task 6: Learner attempt flow

**Files:**
- Create: `src/routes/attempts.js`, `test/attempts.test.js`
- Modify: `src/app.js`

**Interfaces:**
- Consumes: `latestBrief`, `briefAt` (for the attempt's pinned `brief_version`), `learnerBriefView`, `nextQuestion`, `makePair`, `fakeAi`.
- Produces `attemptsRoutes({db, ai}) => Router` at `/api` (learner routes, all scoped to the learner's own pair; anything else → 404):
  - `POST /exercises/:id/attempts` → 201 `{id}`; records `brief_version` = latest version now. 409 if an attempt already exists for this exercise.
  - `POST /attempts/:id/rounds {text}` → 201 `{roundId, question: string|null}`. Text rule from Global Constraints (400 before any AI call). 409 if attempt is submitted. If mode is `coached` and the number of rounds that already have a question is `< maxRounds` (from the attempt's pinned brief version), call `nextQuestion` with transcript of all prior rounds (learner text then question) plus this text, and store `question`, `question_source`, `verdict` (JSON) on this round. Otherwise `question: null`.
  - `GET /attempts/:id` → `{id, status, graded, exercise: {title, prompt, mode}, rubric: learnerBriefView(pinned).rubric, rounds: [{id, text, question}], scores: [...]}` — `scores` filled in Task 7; no `verdict`, `question_source`, or brief private fields.
  - `POST /rounds/:id/flag` → 204, sets `flagged = 1` (only for a round with a question, else 400).

- [ ] **Step 1: Write failing tests** `test/attempts.test.js`

```js
test('coached attempt: question per round up to maxRounds', async () => {
  /* makePair (maxRounds 2); coached exercise; start attempt */
  /* rounds 1,2 → question 'What are you assuming here?'; round 3 → question null */
});
test('probe attempt never asks and never calls ai', /* probe exercise; post round → question null; ai.calls.askFollowUp undefined/empty */);
test('mediator sees full transcript', async () => {
  /* post 'draft one' then 'draft two'; last askFollowUp call transcript deepEquals
     [{role:'learner',text:'draft one'},{role:'mediator',text:'What are you assuming here?'},{role:'learner',text:'draft two'}] */
});
test('invalid text is 400 and costs no AI call', async () => {
  for (const text of ['   ', 'x'.repeat(10001)]) /* → 400 */;
  /* ai.calls.askFollowUp empty */
});
test('AI outage gives the coach fallback question', async () => {
  const ai = fakeAi({askFollowUp: async () => { throw new Error('down'); }});
  /* startApp({ai}); post round → question === 'Which assumption in your answer are you least sure of?' */
});
test('attempt keeps its pinned brief version', async () => {
  /* start attempt (v1, maxRounds 2); coach PUTs brief with maxRounds 1 (v2); learner gets questions on rounds 1 and 2 */
});
test('learner GET attempt hides fidelity data and private brief', async () => {
  /* JSON.stringify(body) contains none of: 'verdict', 'question_source', goal text, mustDo text */
});
test("another learner's ids are 404", async () => {
  /* second pair's learner: POST /exercises/:id/attempts, POST /attempts/:id/rounds, GET /attempts/:id, POST /rounds/:id/flag → 404 each */
});
test('second attempt on same exercise is 409', /* … */);
test('flag a round', /* flag round with question → 204 and DB flagged=1; probe round (no question) → 400 */);
```

- [ ] **Step 2: Run** `node --test test/attempts.test.js` — Expected: FAIL.
- [ ] **Step 3: Implement** learner routes in `src/routes/attempts.js`. Load an attempt for a learner with a join: `attempts → exercises → pairs WHERE pairs.learner_id = ?`.
- [ ] **Step 4: Run** `node --test` — Expected: all pass.
- [ ] **Step 5: Commit** `git add -A && git commit -m "feat: learner attempts with mediated follow-up questions"`

---

### Task 7: Submit, coach audit, score overrides

**Files:**
- Modify: `src/routes/attempts.js`, `test/attempts.test.js`

**Interfaces:**
- Consumes: `gradeAttempt`, Task 6 routes.
- Produces (added to `attemptsRoutes`):
  - learner `POST /attempts/:id/submit` → 200 `{graded: boolean}`. 400 if no rounds; 409 if already submitted (status set to `submitted` **before** grading so a concurrent second submit is refused). Grades with `firstText` = round idx 0 text, `finalText` = last round text.
  - `GET /attempts/:id` (learner) now returns `scores: [{skill, score, evidence, level: rubric[skill][score]}]` for the **final** draft, effective scores only; `[]` while ungraded.
  - coach `GET /pairs/:id/attempts` → `[{id, exercise: {id, title, mode}, briefVersion, status, graded, rounds: [{id, idx, text, question, source, verdict, flagged}], scores: {first: {[skill]: {score, evidence, source}}, final: {...}}}]`, newest first. `source` here is `'ai'|'coach'` of the effective score.
  - coach `PUT /attempts/:id/scores {draft: 'first'|'final', skill, score}` → 204; upserts the `source 'coach'` row (`evidence` null); 400 for a skill not in that attempt's pinned brief or score outside 0–3; 404 if not the coach's attempt; 409 if attempt not submitted.

- [ ] **Step 1: Write failing tests** (append to `test/attempts.test.js`)

```js
test('submit grades and learner sees final scores with level text', async () => {
  /* rounds 'first draft', 'final draft'; submit → {graded:true} */
  /* GET attempt → scores [{skill:'assumptions', score:1, evidence:'final draft', level: SKILLS.assumptions.rubric[1]}] */
});
test('double submit is 409 and grades once', /* second submit → 409; ai.calls.grade.length === 2 */);
test('round after submit is 409', /* … */);
test('submit with no rounds is 400', /* … */);
test('grading outage: submitted but ungraded', async () => {
  /* fakeAi({grade: reject}); submit → 200 {graded:false}; GET → status 'submitted', graded 0, scores [] */
});
test('coach audit shows questions, sources, verdicts and flags', async () => {
  /* after a flagged coached round: GET /pairs/:id/attempts → rounds[0] has question, source 'ai', verdict {ok:true,violated:null}, flagged 1 */
});
test('coach override wins everywhere', async () => {
  /* PUT scores {draft:'final', skill:'assumptions', score:3} → 204; coach view final.assumptions = {score:3, source:'coach'}; learner sees score 3 */
});
test('override validation', /* skill 'framing' (not in brief) → 400; score 4 → 400; other coach → 404; open attempt → 409 */);
```

- [ ] **Step 2: Run** `node --test test/attempts.test.js` — Expected: new tests FAIL.
- [ ] **Step 3: Implement.** Effective-score query: prefer `source 'coach'` per `(attempt_id, draft, skill)`.
- [ ] **Step 4: Run** `node --test` — Expected: all pass.
- [ ] **Step 5: Commit** `git add -A && git commit -m "feat: submit and grade, coach audit view, score overrides"`

---

### Task 8: Progress measurement

**Files:**
- Create: `src/progress.js`, `src/routes/progress.js`, `test/progress.test.js`
- Modify: `src/app.js`

**Interfaces:**
- Consumes: effective scores (Task 7), `rounds` table.
- Produces:
  - `computeProgress(skills: Skill[], attempts: Array<{mode: 'coached'|'probe', submittedAt: number, first: Partial<Record<Skill, number>>, final: Partial<Record<Skill, number>>}>) => Array<{skill, baseline: number|null, current: number|null, delta: number|null, lift: number|null, probes: number, status: 'insufficient'|'improving'|'flat'|'declining'}>` — rules exactly as spec §5. Attempts are sorted by `submittedAt` inside the function. A probe counts for a skill only if `first[skill]` is defined. `lift` uses the last 3 coached attempts having both `first[skill]` and `final[skill]`; `null` if none. Numbers rounded to 2 decimals. `baseline`/`current`/`delta` are `null` when `status` is `insufficient`.
  - `fidelityStats(rounds: Array<{question_source: string|null, flagged: number}>) => {questions: number, ai: number, fallback: number, flagged: number}`.
  - `agreement(scoreRows: Array<{attempt_id, draft, skill, source}>) => number|null` — share of `ai` rows with no `coach` row for the same key; `null` if no ai rows; 2 decimals.
  - `progressRoutes({db}) => Router`: coach `GET /pairs/:id/progress` → `{skills: computeProgress(...), fidelity: fidelityStats(...), agreement}`; learner `GET /progress` → `{skills: computeProgress(...)}`. Skills = latest brief's skills. Only `submitted` + `graded` attempts count.

- [ ] **Step 1: Write failing tests** `test/progress.test.js`

```js
const P = (t, s) => ({mode: 'probe', submittedAt: t, first: {assumptions: s}, final: {assumptions: s}});
const C = (t, f, l) => ({mode: 'coached', submittedAt: t, first: {assumptions: f}, final: {assumptions: l}});
test('insufficient under 3 probes', () => {
  assert.deepEqual(computeProgress(['assumptions'], [P(1, 0), P(2, 1)])[0],
    {skill: 'assumptions', baseline: null, current: null, delta: null, lift: null, probes: 2, status: 'insufficient'});
});
test('improving', () => {
  const r = computeProgress(['assumptions'], [P(1, 0), P(2, 1), P(3, 2), P(4, 3)])[0];
  assert.deepEqual([r.baseline, r.current, r.delta, r.status], [0.5, 2.5, 2, 'improving']);
});
test('delta of exactly 0.5 is improving, 0 is flat', /* P(1,1),P(2,1),P(3,1),P(4,2) → delta 0.5 improving; P(1,1),P(2,2),P(3,2),P(4,1) → delta 0 flat */);
test('declining', /* P(1,3),P(2,3),P(3,2),P(4,2) → delta -1, declining */);
test('order by submittedAt, not array order', /* shuffled input gives same result */);
test('lift uses last 3 coached', () => {
  const r = computeProgress(['assumptions'], [C(1, 0, 3), C(2, 1, 2), C(3, 1, 2), C(4, 2, 2)])[0];
  assert.equal(r.lift, 0.67); // last 3: (2-1)+(2-1)+(2-2) = 2/3
});
test('fidelityStats and agreement', /* counts; agreement 0.5 for 2 ai rows with 1 overridden; null for none */);
test('progress endpoints', async () => {
  /* 3 graded probe attempts via API; coach GET /pairs/:id/progress has skills[0].probes 3 and fidelity/agreement keys;
     learner GET /progress has only `skills`; learner on coach route → 403 */
});
```

- [ ] **Step 2: Run** `node --test test/progress.test.js` — Expected: FAIL.
- [ ] **Step 3: Implement** `src/progress.js` and `src/routes/progress.js`.
- [ ] **Step 4: Run** `node --test` — Expected: all pass.
- [ ] **Step 5: Commit** `git add -A && git commit -m "feat: per-skill progress, fidelity stats, grader agreement"`

---

### Task 9: Claude adapter and server entry

**Files:**
- Create: `src/ai/claude.js`, `src/server.js`, `test/claude.test.js`

**Interfaces:**
- Consumes: `Ai` shape, `createApp`, `openDb`, `fakeAi`.
- Produces:
  - `class AiRefusalError extends Error`.
  - `createClaudeAi({client, model = 'claude-opus-5-5'}) => Ai`. Every method calls `client.messages.parse({model, max_tokens: 16000, system, messages: [{role: 'user', content}], output_config: {effort, format: zodOutputFormat(Schema)}})`; if `stop_reason === 'refusal'` throw `AiRefusalError`; if `parsed_output` is null throw `Error('unparseable AI output')`.

    | method | effort | Schema | `system` | user `content` | returns |
    |---|---|---|---|---|---|
    | `askFollowUp` | `medium` | `{question: string}` | the `system` arg | transcript rendered as lines `Learner: …` / `You asked: …` | `question` |
    | `checkFidelity` | `low` | `{ok: boolean, violated: string \| null}` | `"You check whether a coaching question follows the coach's rules. violated = the first rule broken, verbatim, or null."` | `Rules - must:\n…\nmust not:\n…\nLearner's draft:\n…\nQuestion:\n…` | object |
    | `grade` | `medium` | `{scores: [{skill: string, score: int 0–3, evidence: string \| null}]}` | `"You grade a learner's reasoning against a coach's rubric. For each skill give the level 0-3 whose description fits best, and quote the learner's own words (max 25 words) as evidence, or null."` | exercise prompt + rubric lines `<skill> <level>: <text>` + `Learner's answer:\n<text>` | `scores` |
  - `src/server.js`: `const db = openDb(process.env.DB_PATH ?? 'coach.db')`; `ai = process.env.FAKE_AI === '1' ? fakeAi() : createClaudeAi({client: new Anthropic()})`; listen on `process.env.PORT ?? 3000`, log the URL.

- [ ] **Step 1: Write failing tests** `test/claude.test.js` with a stub client (no network):

```js
const stub = (reply) => { const c = {last: null, messages: {parse: async (req) => { c.last = req; return reply; }}}; return c; };
test('askFollowUp sends model, system, effort, schema; returns question', async () => {
  const client = stub({stop_reason: 'end_turn', parsed_output: {question: 'Why?'}});
  const ai = createClaudeAi({client});
  assert.equal(await ai.askFollowUp({system: 'SYS', transcript: [{role: 'learner', text: 'd1'}]}), 'Why?');
  assert.equal(client.last.model, 'claude-opus-5-5');
  assert.equal(client.last.system, 'SYS');
  assert.equal(client.last.output_config.effort, 'medium');
  assert.ok(client.last.messages[0].content.includes('Learner: d1'));
  assert.equal(client.last.thinking, undefined); assert.equal(client.last.temperature, undefined);
});
test('refusal throws AiRefusalError', /* stop_reason 'refusal' → rejects instanceof AiRefusalError */);
test('null parsed_output throws', /* … */);
test('grade returns scores array; checkFidelity uses effort low', /* … */);
```

- [ ] **Step 2: Run** `node --test test/claude.test.js` — Expected: FAIL.
- [ ] **Step 3: Implement** `src/ai/claude.js` and `src/server.js`.
- [ ] **Step 4: Run** `node --test` — Expected: all pass. Then smoke: `FAKE_AI=1 DB_PATH=:memory: node src/server.js` prints `http://localhost:3000`; `curl -s localhost:3000/api/me` → `{"error":...}` 401.
- [ ] **Step 5: Commit** `git add -A && git commit -m "feat: Claude adapter for mediator, judge and grader; server entry"`

---

### Task 10: Coach UI

**Files:**
- Create: `public/index.html`, `public/coach.html`, `public/app.css`, `public/api.js`

**Interfaces:**
- Consumes: all `/api` routes above.
- Produces: `public/api.js` exporting `api(path, {method, body}) => Promise<any>` (same-origin `fetch`, JSON, throws `Error(body.error)` on non-2xx; on 401 redirects to `/`). Used by both UIs.

Pages:
- `index.html`: login and register forms (role radio). After auth, redirect to `/coach.html` or `/learner.html` by role.
- `coach.html`, one page with sections:
  1. **Pairs:** list, "New pair" button showing the invite code with the copy text *"Give this code to your learner. You will never message them here — you coach through the brief."*
  2. **Brief editor** for the selected pair: skill checkboxes (max 3), goal textarea labelled *"Your goal (private — the learner never sees this)"*, rubric textareas pre-filled from defaults (4 per skill), mustDo/mustNot as one-rule-per-line textareas, maxRounds select 1–3, fallback question. Shows current version; save → new version.
  3. **Exercises:** form (title, prompt, mode with the hint *"Probe = no help, used to measure progress"*) and list.
  4. **Audit:** each attempt with drafts in order, each question with a badge `AI ✓` / `Fallback` and the `violated` rule if any, a 🚩 when flagged; score table first vs final, each cell editable (select 0–3) → override.
  5. **Progress:** per-skill row: baseline → current (delta), status, lift; plus fidelity counts and grader agreement %.
- Every text from the API is inserted with `textContent`, never `innerHTML`.

- [ ] **Step 1: Build the pages.**
- [ ] **Step 2: Verify in the browser** — run `FAKE_AI=1 DB_PATH=:memory: npm start`, open `http://localhost:3000`: register a coach, create a pair, save a brief, add one coached and one probe exercise. Expected: invite code shown, brief version 1 then 2 after a second save, both exercises listed, no console errors.
- [ ] **Step 3: Commit** `git add -A && git commit -m "feat: coach UI"`

---

### Task 11: Learner UI and end-to-end check

**Files:**
- Create: `public/learner.html`

Page:
- **Join** form when `GET /exercises` returns 404 `not paired`; otherwise the exercise list.
- **Exercises** list with status (`Not started` / `In progress` / `Submitted`).
- **Attempt view:** exercise prompt; the thread of the learner's drafts and the questions (questions labelled *"Question for you"* with no mention of a coach or AI); a textarea + "Send draft" (disabled while empty, shows `n / 10000`); "Submit final" button; a "Not helpful" flag link under each question.
- **Results:** per skill, score 0–3, the rubric line for that level, and the quoted evidence.
- **Progress:** per skill, baseline → current and status; for `insufficient` show *"Complete N more probe exercises to see a trend"* where N = 3 − probes.

- [ ] **Step 1: Build the page.**
- [ ] **Step 2: End-to-end check in the browser** (two browser tabs or a private window for the second user), `FAKE_AI=1`:
  1. Coach: pair + brief (`maxRounds 2`) + 1 coached + 3 probe exercises.
  2. Learner: join; coached exercise: send 3 drafts → questions after drafts 1 and 2 only; flag one; submit → results shown.
  3. Learner: complete the 3 probes → progress shows a status other than `insufficient`.
  4. Coach: audit shows the flag and `AI ✓` badges; override a score → learner's result shows the new score after reload.
  5. Learner page source and network responses contain no `goal`/`mustDo`/`mustNot` text.
- [ ] **Step 3: Real-AI smoke (optional, costs a few cents):** with credentials available (`ANTHROPIC_API_KEY` or `ant auth login`), run `npm start` without `FAKE_AI`, do one coached round and one submit; confirm a question comes back with badge `AI ✓` and scores appear.
- [ ] **Step 4: Run** `node --test` — Expected: all pass.
- [ ] **Step 5: Commit** `git add -A && git commit -m "feat: learner UI"`
