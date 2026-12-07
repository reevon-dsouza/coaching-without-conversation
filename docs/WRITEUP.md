# Coaching without a conversation: write-up

## What I built

A web app with two roles. The **coach** never writes to the learner. The coach writes a private brief: which thinking skills to work on, a goal, a scoring rubric, rules for the AI, and one fallback question. The **learner** works through exercises and writes drafts. Between them sits an AI that asks the learner one question at a time, built from the coach's brief. The coach then reads everything that happened and can correct the scores.

It runs: accounts, pairing by invite code, the brief editor, exercises, the question-and-revise loop, grading, a coach audit view and a progress view for both sides. 72 automated tests pass.

## Key decisions and why

1. **The coach writes intent, not messages.** A free-text box from coach to learner is a conversation under another name. A structured brief can be checked by a program; a message cannot.
2. **Every AI question passes three checks before the learner sees it:** its shape, that it does not copy the coach's private wording, and a second AI call that judges it against the coach's rules. After two failures the learner gets the coach's own fallback question. The learner is never stuck and never sees an unchecked question.
3. **Improvement is measured on unassisted work.** "Probe" exercises have no AI help. Progress compares the first two probe scores with the last two, per skill. Separately, "lift" shows how much drafts improve with help. High lift with a flat probe score means the learner only improves when prompted.
4. **The coach's score beats the AI's.** The app shows how often the coach left the AI's score alone, so the coach knows how far to trust the numbers.
5. **An attempt keeps the brief version it started with**, so a coach's edit never changes a session already under way.
6. **Small stack:** Node, Express, SQLite, no build step, two dependencies. The AI sits behind one interface, so the tests run against a fake.

## Assumptions

- "Never talk directly" rules out free text in both directions. The learner's only signal back is a one-click flag on a question.
- The invite code is handed over outside the app. That is the only direct contact.
- One coach per learner, text only, in a desktop browser.
- A thinking skill can be scored 0 to 3 from written text against a rubric.

## Limits

- The real model runs on Groq (`openai/gpt-oss-120b`). So far that path has only been tested against a stand-in; the demo uses a fake AI.
- No real coach or learner has used it.
- The wording check can miss a paraphrase; the AI judge is the backstop.
- Three probes is a small sample, so the progress signal is noisy.

## With more time

- Put it in front of real coach and learner pairs and watch where they get stuck.
- Compare the AI grader with human scores on the same drafts before trusting the progress numbers.
- Ask learners how sure they are, and score calibration as a skill.
- Let the AI draft exercises for the coach to approve.
- Host it, and add reminders so pairs keep going.
