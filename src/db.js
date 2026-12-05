import { DatabaseSync } from 'node:sqlite';

const SCHEMA = `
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
`;

/** @param {string} [path] */
export function openDb(path = ':memory:') {
  const db = new DatabaseSync(path);
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(SCHEMA);
  return db;
}
