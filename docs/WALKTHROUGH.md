# Walkthrough: coaching without a conversation

- **Live app:** https://coaching-without-conversation.onrender.com (free hosting: the first load can take a minute, and data resets when it sleeps)
- **Code:** https://github.com/reevon-dsouza/coaching-without-conversation
- **One-page write-up:** [WRITEUP.md](WRITEUP.md)

## How I thought about it

**1. What does "never talk directly" rule out?**
I took it strictly. A comment box from coach to learner is a conversation with a delay, so there is no free text in either direction. The learner's only signal back is a one-click "not helpful" flag on a question.

**2. So what does the coach actually do?**
The coach writes *intent* instead of messages: which thinking skills to work on, a private goal, a scoring rubric, rules for the AI, and one fallback question in their own words. I call this the brief. Because it is structured, a program can check things against it.

**3. What sits between them?**
An AI that reads the brief and asks the learner one question at a time while they write. It never gives answers and never mentions the coach.

**4. How does the coach's intent survive the AI?**
I did not want to trust the AI to follow the brief. Every question goes through three checks before the learner sees it: its shape, that it does not copy the coach's private wording, and a second AI call that judges it against the coach's rules. After two failures the learner gets the coach's own fallback question. The coach sees every question, whether it came from the AI or the fallback, and every flag.

**5. How would I know the learner's thinking improved?**
Getting better *with help* is not the same as thinking better. So there are two kinds of exercise. "Coached" ones have AI questions. "Probe" ones have none, and only those count towards progress. Progress compares the first two probe scores with the last two, per skill. The coach can override any AI score, and the app shows how often they did.

```
Coach writes brief ──► AI writes a question ──► 3 checks ──► Learner reads question
                                                  │ fails twice
                                                  └──► coach's own fallback question
Coach reads audit + progress ◄── grading ◄── Learner submits
```

## A real run on the live site

This is one exercise, run on the deployed app with the real model (Groq, `openai/gpt-oss-120b`).

**Coach's brief (private):** skills "Surface hidden assumptions" and "Separate evidence from claim". Goal: get the learner to question the growth forecast before trusting it. Rule: ask about one assumption at a time. Two questions at most.

**Exercise:** "Sales grew 40% last quarter. Should we launch the new product in March?"

| Who | What |
|---|---|
| Learner, draft 1 | "Yes, demand is clearly strong so we should launch." |
| AI question | "What assumption are you making about the relevance of last quarter's 40% sales growth to the demand for the new product?" |
| Learner, draft 2 | "I am assuming last quarter was not a one-off promo spike, and that demand for existing products says something about a new one. I have no evidence for either." |
| AI question | "If the 40% sales increase was largely due to a temporary promotion, how would that affect your confidence in launching the new product in March?" |

Both questions passed all three checks. The learner flagged the first one, and the flag showed up in the coach's audit view. The learner's screen never showed the coach's goal or rules.

**Grades:** "assumptions" went from 0 on the first draft to 1 on the final draft; "evidence" stayed at 0. Each grade came with the rubric level and a quote from the learner's own text.

**Coach override:** the second draft names two assumptions, so I changed that 1 to a 2 as the coach. The learner then saw 2 out of 3, and grader agreement dropped below 100%.

**Probe:** the learner then did a probe exercise with no AI help. No question appeared, it was graded on submit, and progress on both sides moved to "1 of 3 probes".

## What the run taught me

- The questions were better than I expected: specific to the draft, one assumption at a time, and no answers given away.
- The grader looks too strict. I would question two of its four grades. Until it is compared with human scores, the progress numbers should be read as a rough signal. This is why the coach override and the agreement rate exist.
- No real coach or learner has used it yet. That is the first thing I would do next.

## Try it yourself (about 3 minutes)

Use two browsers, or one normal window and one private window.

1. Register a **coach** in one and a **learner** in the other.
2. Coach: click **New pair** and copy the invite code. Learner: paste it to join.
3. Coach: pick one or two skills, write a goal and a fallback question, and save the brief. Add one **coached** exercise.
4. Learner: open the exercise, write a draft, answer the question, revise, and submit.
5. Coach: open the pair again to see the audit, the scores and the flags.
