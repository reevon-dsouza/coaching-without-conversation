import express from 'express';
import { fileURLToPath } from 'node:url';
import { authRoutes } from './auth.js';
import { pairsRoutes } from './routes/pairs.js';
import { attemptsRoutes } from './routes/attempts.js';
import { progressRoutes } from './routes/progress.js';

const publicDir = fileURLToPath(new URL('../public', import.meta.url));

/** @param {{db: import('node:sqlite').DatabaseSync, ai: object}} deps */
export function createApp({ db, ai }) {
  const app = express();
  app.use(express.json({ limit: '100kb' }));
  app.use(express.static(publicDir));
  // Later tasks mount routers here, e.g. app.use('/api', makeRouter({ db, ai }));
  app.use('/api', authRoutes({ db }));
  app.use('/api', pairsRoutes({ db }));
  app.use('/api', attemptsRoutes({ db, ai }));
  app.use('/api', progressRoutes({ db }));
  app.use('/api', (req, res) => res.status(404).json({ error: 'not found' }));
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    const status = err.status ?? 500;
    res.status(status).json({ error: status === 500 ? 'internal error' : err.message });
  });
  return app;
}
