// Database access. Uses Postgres:
// - online (Vercel): Supabase Postgres, from DATABASE_URL
// - on your computer: an embedded Postgres (PGlite) stored in data/pg, so nothing needs installing
// Every query uses $1, $2… placeholders.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_RATE } from './commission.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
// Columns added after the first release (table.column); the setup runs again if any is missing.
const LATER_COLUMNS = ['jobs.completed_at'];
const TABLES = ['settings', 'users', 'sessions', 'jobs', 'quotes', 'activity', 'files'];

const SCHEMA = `
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY, name TEXT NOT NULL, username TEXT NOT NULL, pass_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE UNIQUE INDEX IF NOT EXISTS users_username_lower ON users (lower(username));
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY, user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL);
CREATE TABLE IF NOT EXISTS jobs (
  id SERIAL PRIMARY KEY,
  client TEXT NOT NULL, item TEXT NOT NULL, qty DOUBLE PRECISION,
  stage INT NOT NULL DEFAULT 1 CHECK (stage BETWEEN 1 AND 8),
  via TEXT, job_date TEXT, supplier TEXT,
  lpo_number TEXT, lpo_date TEXT, lpo_amount DOUBLE PRECISION,
  rate_override DOUBLE PRECISION, commission_fixed DOUBLE PRECISION,
  commission_received_amount DOUBLE PRECISION, commission_received_date TEXT,
  notes TEXT,
  created_by INT REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  stage_changed_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS quotes (
  id SERIAL PRIMARY KEY, job_id INT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  supplier TEXT NOT NULL, amount DOUBLE PRECISION NOT NULL, notes TEXT,
  chosen INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS quotes_job ON quotes (job_id);
CREATE TABLE IF NOT EXISTS activity (
  id SERIAL PRIMARY KEY, job_id INT REFERENCES jobs(id) ON DELETE CASCADE,
  user_id INT REFERENCES users(id) ON DELETE SET NULL,
  action TEXT NOT NULL, at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS activity_job ON activity (job_id);
CREATE TABLE IF NOT EXISTS files (
  id SERIAL PRIMARY KEY, job_id INT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('Quote','LPO','Artwork','Other')),
  name TEXT NOT NULL, ext TEXT NOT NULL, size INT NOT NULL, stored TEXT NOT NULL UNIQUE,
  uploaded_by INT REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS files_job ON files (job_id);
INSERT INTO settings (key, value) VALUES ('commission_rate', '${DEFAULT_RATE}') ON CONFLICT (key) DO NOTHING;
-- Supabase also exposes tables through its public web API. Row-level security with no policies
-- shuts that door; this app connects directly as the database owner, which isn't affected.
-- Added later: run on existing databases too.
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS completed_at TIMESTAMPTZ;
${TABLES.map((t) => `ALTER TABLE ${t} ENABLE ROW LEVEL SECURITY;`).join('\n')}
`;

// DATABASE_URL (+ optional DATABASE_PASSWORD) is ours; POSTGRES_URL is what Vercel's Supabase
// integration adds. Query options (?sslmode=…&supa=…) are dropped: SSL is set below.
export function databaseConfig() {
  if (process.env.DATABASE_URL) return { url: process.env.DATABASE_URL.split('?')[0], password: process.env.DATABASE_PASSWORD || undefined, from: 'DATABASE_URL' };
  if (process.env.POSTGRES_URL) {
    // The integration may hand over the session pooler (5432), which holds a connection per
    // client and can run out on serverless. The transaction pooler (6543) on the same host doesn't.
    const url = process.env.POSTGRES_URL.split('?')[0].replace(/(\.pooler\.supabase\.com):5432\//, '$1:6543/');
    return { url, password: undefined, from: 'POSTGRES_URL' };
  }
  return null;
}

const QUERY_TIMEOUT_MS = 20000;
let dbPromise;
// If connecting fails, forget the failed attempt so the next request tries again.
export function getDb() {
  return (dbPromise ??= open().catch((e) => {
    dbPromise = undefined;
    throw Object.assign(new Error(`Database connection failed: ${e.message}`), { dbOpen: true });
  }));
}

async function open() {
  let db;
  const conn = databaseConfig();
  if (conn) {
    const { default: postgres } = await import('postgres');
    const { url, password } = conn;
    const sql = postgres(url, {
      // Optional: the password on its own line, so special characters need no URL-encoding.
      password,
      prepare: false, // required by Supabase's connection pooler
      max_pipeline: 1, // one query at a time per connection: Supabase's pooler can hang on pipelined queries
      onnotice: () => {}, // hide "already exists, skipping" notices from the schema setup
      // One connection per Vercel instance; drop idle ones quickly so a frozen instance doesn't
      // wake up holding a dead connection.
      max: Number(process.env.DB_POOL_MAX || (process.env.VERCEL ? 1 : 3)),
      idle_timeout: process.env.VERCEL ? 5 : 20,
      max_lifetime: 60 * 5,
      connect_timeout: 10,
      ssl: /@(localhost|127\.0\.0\.1)[:/]/.test(url) ? false : 'require',
    });
    // If the database doesn't answer in time, give up (instead of hanging until Vercel's 504),
    // throw away this connection pool and let the next request start a fresh one.
    const timed = (p) => {
      let timer;
      const limit = new Promise((_, reject) => { timer = setTimeout(() => {
        dbPromise = undefined; sql.end({ timeout: 0 }).catch(() => {});
        reject(Object.assign(new Error('Database did not answer in time. Please try again.'), { dbOpen: true }));
      }, QUERY_TIMEOUT_MS); });
      return Promise.race([p, limit]).finally(() => clearTimeout(timer));
    };
    const wrap = (s, outer = true) => ({
      query: async (text, params = []) => [...await (outer ? timed(s.unsafe(text, params)) : s.unsafe(text, params))],
    });
    db = {
      ...wrap(sql),
      exec: (text) => sql.unsafe(text),
      tx: (fn) => timed(sql.begin((t) => fn(wrap(t, false)))),
      close: () => sql.end(),
      kind: 'postgres',
    };
  } else if (process.env.VERCEL) {
    throw new Error('Neither DATABASE_URL nor POSTGRES_URL is set. Add DATABASE_URL in Vercel → Settings → Environment Variables, then redeploy.');
  } else {
    const { PGlite } = await import('@electric-sql/pglite');
    const pg = new PGlite(process.env.PGLITE_DIR || path.join(process.env.DATA_DIR || path.join(ROOT, 'data'), 'pg'));
    const wrap = (p) => ({ query: async (text, params = []) => (await p.query(text, params)).rows });
    db = {
      ...wrap(pg),
      exec: (text) => pg.exec(text),
      tx: (fn) => pg.transaction((t) => fn(wrap(t))),
      close: () => pg.close(),
      kind: 'pglite',
    };
  }
  // Skip the setup when every table exists with row-level security and every later column is there.
  const [ready] = await db.query(
    `SELECT (SELECT COUNT(*)::int FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind = 'r' AND relrowsecurity AND relname = ANY($1)) AS tables,
            (SELECT COUNT(*)::int FROM information_schema.columns WHERE table_schema = 'public' AND table_name || '.' || column_name = ANY($2)) AS cols`,
    [TABLES, LATER_COLUMNS]);
  if (ready.tables !== TABLES.length || ready.cols !== LATER_COLUMNS.length) await db.exec(SCHEMA);
  db.one = async (text, params) => (await db.query(text, params))[0] ?? null;
  return db;
}
