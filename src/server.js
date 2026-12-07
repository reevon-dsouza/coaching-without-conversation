import { createApp } from './app.js';
import { openDb } from './db.js';
import { fakeAi } from './ai/fake.js';
import { createGroqAi } from './ai/groq.js';

const fake = process.env.FAKE_AI === '1';
// Without a key every AI call would fail quietly into the fallback question, so stop here instead.
if (!fake && !process.env.GROQ_API_KEY) throw new Error('Set GROQ_API_KEY, or FAKE_AI=1 to run without an AI');
const db = openDb(process.env.DB_PATH ?? 'coach.db');
const ai = fake ? fakeAi() : createGroqAi({ apiKey: process.env.GROQ_API_KEY, model: process.env.GROQ_MODEL });
const port = process.env.PORT ?? 3000;
createApp({ db, ai }).listen(port, () => console.log(`Listening on http://localhost:${port}${fake ? ' (fake AI)' : ''}`));
