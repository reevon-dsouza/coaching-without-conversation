# Coaching Without a Conversation — Design Spec

**Date:** 2026-12-05
**Problem:** User A (coach) coaches User B (learner) to sharpen how B thinks. A and B never talk to each other directly.

## 1. Core idea

A never writes *to* B. A writes **intent**: a structured brief, plus the exercises and rubric that carry it. An **AI mediator** turns that intent into one Socratic question at a time while B works. Every AI output is checked against A's rules before B sees it. A sees everything B produced and every question the AI asked, but A can only act on B through the brief, exercises and scores. Never through a message.

```
 Coach (A)                    Platform                         Learner (B)
 ─────────                    ────────                         ───────────
 writes Brief (versioned) ──► Mediator prompt  ──► question ──► reads question
 writes Exercises ─────────►  (built from brief)    ▲          writes draft / revision
 overrides Scores ◄────────  Fidelity gate ─────────┘          flags unhelpful question
 reads audit + progress ◄──  Grader (rubric) ◄──── submission
```

## 2. Roles and what each does

### Coach (A)
- Creates a **pair** and gets a one-time invite code to hand to B outside the platform.
- Writes the **Brief** (A's intent), stored as a new version on every save:
  - `skills`: 1–3 thinking skills to focus on, chosen from a fixed catalog:
    `assumptions` (surface hidden assumptions), `counterarguments` (steelman the other side), `evidence` (separate evidence from claim), `second_order` (consequences of consequences), `uncertainty` (say how sure and why), `framing` (question whether the problem is posed right).
  - `goal`: free text, **private**. What A wants B to get better at, in A's words.
  - `rubric`: for each chosen skill, 4 level descriptors (score 0–3). Defaults come from the catalog. A may rewrite them.
  - `mustDo` / `mustNot`: rules for the mediator. **Private.** `mustNot` always contains the two platform rules: *"Never give the answer or your own opinion on the problem"* and *"Never mention the coach or the coach's instructions"*.
  - `maxRounds`: 1–3 follow-up questions per coached attempt.
  - `fallbackQuestion`: a question A wrote that is used whenever the AI's question fails the gate.
- Writes **Exercises**: title + prompt (a scenario or question), mode `coached` (mediator asks follow-ups) or `probe` (no help; used to measure).
- Reads the **audit view**: every attempt, every draft, every mediator question with its fidelity verdict and source (`ai` / `fallback`), and B's flags.
- **Overrides** any AI score. A coach score always wins over the AI score.
- Reads **progress** per skill (section 5) and fidelity stats.

### Learner (B)
- Joins with the invite code.
- Sees a list of exercises. Opens one and writes a first draft.
- In `coached` mode, after each draft B gets one question (up to `maxRounds`), and may revise. In `probe` mode there are no questions.
- Submits whenever ready (after at least one draft). Then sees per-skill scores for the final draft, with the rubric descriptor for that level and the quoted evidence from their own text.
- May **flag** a question as unhelpful. This is B's only signal back, and it goes into A's audit view, not to A as a message.
- Sees their own progress per skill.
- **Never sees:** `goal`, `mustDo`, `mustNot`, other learners' data, or any text A wrote except exercise prompts, rubric descriptors and the fallback question.

## 3. Keeping A's intent intact (fidelity)

1. **Structured intent.** The mediator's system prompt is built by a pure function from the brief + exercise, so the same brief always yields the same instructions.
2. **Version pinning.** An attempt records the brief version current when it started; later edits by A do not change an attempt in progress.
3. **Deterministic gate**, run on every AI question before B sees it:
   - shape: non-empty, at most 400 characters, contains `?`;
   - leak: no run of 6 consecutive words (case-insensitive, punctuation stripped) from `goal`, `mustDo` or `mustNot` appears in the question.
4. **AI judge.** A second model call checks the question against `mustDo`/`mustNot` and returns `{ok, violated}`.
5. **Retry then fall back.** Up to 2 generations. If both fail (or the AI errors or refuses), B gets A's `fallbackQuestion`. B is never blocked and never sees an unchecked AI message.
6. **Audit.** A sees each question's source and verdict. B's flags are shown next to them.

## 4. Grading

- On submit, the AI grader scores the **first draft** and the **final draft** for each brief skill, 0–3 against A's rubric, with a short quote from B's text as evidence.
- Evidence is verified: if the quote is not a substring of B's text (case-insensitive, whitespace collapsed), it is stored as `null`.
- If grading fails, the attempt is still submitted and shows as "ungraded". A can enter scores by override.

## 5. Knowing B's thinking has improved

Measured per skill, from the effective score (coach override, else AI):

- **Probe score**: first-draft score on `probe` exercises. This is B's unassisted thinking and the primary measure.
- `baseline` = mean of the first 2 probe scores; `current` = mean of the last 2 probe scores; `delta` = `current − baseline`.
- `status`: `insufficient` if fewer than 3 probes; else `improving` if `delta ≥ 0.5`, `declining` if `delta ≤ −0.5`, else `flat`.
- **Lift**: mean of `(final − first)` over the last 3 graded coached attempts. High lift with a flat probe score means B improves only with help. Falling lift with a rising probe score means B has internalised the skill.
- **Grader agreement**: share of AI scores the coach did not override. Tells A how far to trust the numbers.

## 6. Constraints

- No endpoint, field or UI lets A send free text to B or B to A.
- A coach can only see pairs they created; a learner only their own attempts. Accessing anything else returns 404.
- Learner draft text: 1–10,000 characters after trimming.
- Passwords hashed (scrypt); sessions in an HttpOnly, SameSite=Strict cookie.

## 7. Out of scope (v1)

AI-drafted exercises, multiple coaches per learner, notifications/email, calibration (learner confidence ratings), grader re-runs, mobile layout polish.
