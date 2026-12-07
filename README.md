# Coaching without a conversation

A multi-user web app where a coach (A) sharpens how a learner (B) thinks, and the two never talk to each other. The coach writes a private brief. An AI turns that brief into one question at a time while the learner works. Every AI question is checked against the coach's rules before the learner sees it.

Live app: https://coaching-without-conversation.onrender.com (free hosting, so the first load can take a minute and data resets when it sleeps).

A walkthrough of the thinking, with a real run, is in [docs/WALKTHROUGH.md](docs/WALKTHROUGH.md). The one-page write-up is in [docs/WRITEUP.md](docs/WRITEUP.md). The full design is in [the spec](docs/superpowers/specs/2026-12-05-coaching-without-conversation-design.md).

## Run it

Needs Node 24 or newer.

```
npm install
```

**With a fake AI** (free, no API key; the AI asks the same canned question every time):

```
# macOS / Linux
FAKE_AI=1 npm start

# Windows PowerShell
$env:FAKE_AI='1'; npm start
```

**With a real model, through [Groq](https://console.groq.com):**

```
# macOS / Linux
GROQ_API_KEY=your-key npm start

# Windows PowerShell
$env:GROQ_API_KEY='your-key'; npm start
```

Or copy `.env.example` to `.env` and put the settings there; `npm start` loads it.

Then open http://localhost:3000.

| Variable | Default | What it does |
|---|---|---|
| `FAKE_AI` | unset | Set to `1` to use the canned fake AI instead of Groq |
| `GROQ_API_KEY` | none | Needed when `FAKE_AI` is not `1`; the app refuses to start without one or the other |
| `GROQ_MODEL` | `openai/gpt-oss-120b` | Any Groq model that supports strict JSON-schema output |
| `PORT` | `3000` | Port to listen on |
| `DB_PATH` | `coach.db` | SQLite file; created on first run |

## Try it

Use two browsers (or one normal window and one private window), one per person.

1. Register a **coach** and a **learner**.
2. Coach: click **New pair** and copy the invite code. Learner: paste it to join.
3. Coach: open the pair, fill in the **brief** (skills, private goal, rules, fallback question) and save.
4. Coach: add a **coached** exercise and a few **probe** exercises.
5. Learner: open the coached exercise, write a draft, answer the question, revise, submit.
6. Coach: read the **audit** (every draft and question, with badges for AI or fallback and for learner flags), change a score if you disagree.
7. Learner: do three probe exercises. Both sides then see **progress** per skill.

## Tests

```
npm test
```

72 tests, all run against the fake AI, so they need no API key.

## Layout

| Path | What is in it |
|---|---|
| `src/skills.js` | Skill catalog, brief validation, what the learner may see |
| `src/mediator.js` | Builds the AI's instructions; the three checks and the fallback |
| `src/grading.js` | Rubric grading, evidence-quote check, coach-wins score rule |
| `src/progress.js` | Probe score, lift, fidelity stats, grader agreement |
| `src/ai/` | `groq.js` (real) and `fake.js` (tests and demo) |
| `src/routes/` | HTTP routes for pairs, attempts and progress |
| `public/` | Plain HTML and JS screens for coach and learner |
| `test/` | `node:test` suites |

## Known limits

- The leak check matches wording, so a paraphrase of the coach's private goal relies on the AI judge to catch it.
- If Groq rate-limits or errors on a question, the learner gets the coach's fallback question instead.
- If the AI grader fails, the attempt shows as ungraded and the coach scores it by hand; the error is not logged.
- Expired sessions are never deleted from the database.
- No mobile layout, notifications or email.
