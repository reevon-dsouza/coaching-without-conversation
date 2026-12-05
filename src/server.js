import Anthropic from '@anthropic-ai/sdk';
import { createApp } from './app.js';
import { openDb } from './db.js';
import { fakeAi } from './ai/fake.js';
import { createClaudeAi } from './ai/claude.js';

const fake = process.env.FAKE_AI === '1';
const db = openDb(process.env.DB_PATH ?? 'coach.db');
const ai = fake ? fakeAi() : createClaudeAi({ client: new Anthropic() });
const port = process.env.PORT ?? 3000;
createApp({ db, ai }).listen(port, () => console.log(`Listening on http://localhost:${port}${fake ? ' (fake AI)' : ''}`));
