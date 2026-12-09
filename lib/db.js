// Database access. Uses Postgres:
// - online (Vercel): Supabase Postgres, from DATABASE_URL
// - on your computer: an embedded Postgres (PGlite) stored in data/pg, so nothing needs installing
// Every query uses $1, $2… placeholders.
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
// Columns added after the first release (table.column); the setup runs again if any is missing.
const LATER_COLUMNS = ['jobs.completed_at', 'jobs.aq_amount', 'jobs.kra_pin', 'users.locked_until', 'jobs.printer_paid_status', 'stages.assignee_id', 'jobs.delivery_note', 'jobs.payment_note', 'jobs.group_id', 'jobs.camp', 'jobs.no_after', 'jobs.here', 'jobs.camp_qty'];
const TABLES = ['settings', 'users', 'sessions', 'jobs', 'quotes', 'activity', 'files', 'stages', 'camps'];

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
-- Supabase also exposes tables through its public web API. Row-level security with no policies
-- shuts that door; this app connects directly as the database owner, which isn't affected.
-- Added later: run on existing databases too.
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS completed_at TIMESTAMPTZ;
-- Version 2 (Dec 2026 redesign): client details, Before/After quotes, per-stage notes.
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS kra_pin TEXT;
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS contact_name TEXT;
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS contact_phone TEXT;
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS contact_email TEXT;
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS description TEXT;
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS dimensions TEXT;
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS expected_delivery TEXT;
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS bq_ref TEXT;
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS bq_amount DOUBLE PRECISION;
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS bq_vat DOUBLE PRECISION;
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS bq_date TEXT;
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS aq_ref TEXT;
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS aq_amount DOUBLE PRECISION;
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS aq_vat DOUBLE PRECISION;
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS aq_date TEXT;
-- Printing, delivery and payments (Dec 2026).
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS print_start TEXT;
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS print_done TEXT;
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS delivered_on TEXT;
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS payment_terms TEXT;
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS printer_paid_status TEXT;
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS printer_paid_amount DOUBLE PRECISION;
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS printer_paid_date TEXT;
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS delivery_note TEXT;
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS payment_note TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS failed_logins INT NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN IF NOT EXISTS locked_until TIMESTAMPTZ;
ALTER TABLE files DROP CONSTRAINT IF EXISTS files_kind_check;
CREATE TABLE IF NOT EXISTS stages (
  job_id INT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  stage INT NOT NULL CHECK (stage BETWEEN 1 AND 8),
  done BOOLEAN NOT NULL DEFAULT false, done_on TEXT, notes TEXT,
  user_id INT REFERENCES users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (job_id, stage));
-- Who is handling each step (Dec 2026).
ALTER TABLE stages ADD COLUMN IF NOT EXISTS assignee_id INT REFERENCES users(id) ON DELETE SET NULL;
-- Camps (e.g. the Soroi camps) and the company each one is billed to. One job can cover several camps:
-- each camp (or each billing company) gets its own job row, linked by group_id.
CREATE TABLE IF NOT EXISTS camps (
  id SERIAL PRIMARY KEY, name TEXT NOT NULL UNIQUE, client TEXT NOT NULL, kra_pin TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now());
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS group_id INT;
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS camp TEXT;
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS no_after BOOLEAN NOT NULL DEFAULT false;
-- Where the job is, set by hand with "Status update" (1 Quotes, 2 LPO, 3 Printing & delivery, 4 Payments, 5 Done). NULL = worked out.
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS here INT;
-- Quantity per camp on a multi-camp quotation, as JSON {"Soroi Lions Bluff Lodge": 200, ...}.
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS camp_qty TEXT;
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
  db.one = async (text, params) => (await db.query(text, params))[0] ?? null;
  if (ready.tables !== TABLES.length || ready.cols !== LATER_COLUMNS.length) {
    await db.exec(SCHEMA);
    await upgradeToV2(db);
  }
  await upgradeToV3(db);
  await upgradeToV4(db);
  await upgradeToV5(db);
  await upgradeToV6(db);
  return db;
}

// The v2 upgrade marked every step up to a job's old stage as done, so some jobs showed "LPO issued"
// with no LPO. Untick that step where there is no LPO and the job has not been delivered yet.
async function upgradeToV4(db) {
  const v = await db.query(`SELECT value FROM settings WHERE key='data_version'`);
  if (v.length && Number(v[0].value) >= 4) return;
  await db.tx(async (t) => {
    const again = await t.query(`SELECT value FROM settings WHERE key='data_version'`);
    if (again.length && Number(again[0].value) >= 4) return;
    const wrong = await t.query(`SELECT j.id, j.stage FROM jobs j JOIN stages s ON s.job_id=j.id AND s.stage=6 AND s.done
      WHERE j.lpo_number IS NULL AND NOT EXISTS (SELECT 1 FROM files f WHERE f.job_id=j.id AND f.kind='LPO')
        AND NOT EXISTS (SELECT 1 FROM stages s2 WHERE s2.job_id=j.id AND s2.stage>=7 AND s2.done)`);
    for (const j of wrong) {
      await t.query(`UPDATE stages SET done=false, done_on=NULL WHERE job_id=$1 AND stage=6`, [j.id]);
      const top = (await t.query(`SELECT COALESCE(MAX(stage),1)::int AS s FROM stages WHERE job_id=$1 AND done`, [j.id]))[0].s;
      await t.query(`UPDATE jobs SET stage=$1 WHERE id=$2`, [top, j.id]);
      await t.query(`INSERT INTO activity (job_id, user_id, action) VALUES ($1, NULL, $2)`, [j.id, 'Corrected: "LPO issued" unticked because no LPO has been uploaded']);
    }
    await t.query(`INSERT INTO settings (key, value) VALUES ('data_version', '4') ON CONFLICT (key) DO UPDATE SET value='4'`);
  });
}

// The 10 Soroi camps and who each is invoiced to (from Sahil's table, Dec 2026). Added once; edit them in Settings.
const SOROI_CAMPS = [
  ['Soroi Samburu Lodge', 'NOVASTRO LIMITED', 'P052197931F'],
  ['Soroi Amboseli', 'LAIMARA LIMITED', 'P052397516G'],
  ['Soroi Blue Diani', 'FLORA HOLDINGS LIMITED', 'P051245838G'],
  ['Soroi Lions Bluff Lodge', 'CHOVU LODGE LIMITED', 'P051909667F'],
  ['Soroi Cheetah Tented Camp', 'CHOVU LODGE LIMITED', 'P051909667F'],
  ['Soroi Larsens Camp', 'HERDAG CONSUL (K) LIMITED', 'P051172724P'],
  ['Soroi Mara Bush Camp', 'MARA BUSH CAMP LIMITED', 'P051197591Z'],
  ['Soroi Luxury Migration Camp', 'MARA BUSH CAMP LIMITED', 'P051197591Z'],
  ['Soroi Private Wing', 'MARA BUSH CAMP LIMITED', 'P051197591Z'],
  ['Soroi Leopards Lair', 'CHOVU LODGE LIMITED', 'P051909667F'],
];
async function upgradeToV5(db) {
  const v = await db.query(`SELECT value FROM settings WHERE key='data_version'`);
  if (v.length && Number(v[0].value) >= 5) return;
  await db.tx(async (t) => {
    const again = await t.query(`SELECT value FROM settings WHERE key='data_version'`);
    if (again.length && Number(again[0].value) >= 5) return;
    for (const [name, client, pin] of SOROI_CAMPS) {
      await t.query(`INSERT INTO camps (name, client, kra_pin) VALUES ($1,$2,$3) ON CONFLICT (name) DO NOTHING`, [name, client, pin]);
    }
    await t.query(`INSERT INTO settings (key, value) VALUES ('data_version', '5') ON CONFLICT (key) DO UPDATE SET value='5'`);
  });
}

// From the Soroi Supplier Billing Guide (Nov 2026): Soroi Nairobi, and work for the collection as a whole.
async function upgradeToV6(db) {
  const v = await db.query(`SELECT value FROM settings WHERE key='data_version'`);
  if (v.length && Number(v[0].value) >= 6) return;
  await db.tx(async (t) => {
    const again = await t.query(`SELECT value FROM settings WHERE key='data_version'`);
    if (again.length && Number(again[0].value) >= 6) return;
    for (const [name, client, pin] of [['Soroi Nairobi', 'PUMZIKA CAMP LIMITED', 'P052451980E'], ['Soroi Collection (whole collection)', 'SOROI LIMITED', 'P052207387N']]) {
      await t.query(`INSERT INTO camps (name, client, kra_pin) VALUES ($1,$2,$3) ON CONFLICT (name) DO NOTHING`, [name, client, pin]);
    }
    await t.query(`INSERT INTO settings (key, value) VALUES ('data_version', '6') ON CONFLICT (key) DO UPDATE SET value='6'`);
  });
}

// Jobs that already have both quotes use After minus Before, unless a partner set the commission by hand.
// (The v2 upgrade kept the old 10% figure, which wrongly stayed after both quotes were uploaded.)
const UNSET_AUTO = `SELECT id, commission_fixed FROM jobs j WHERE commission_fixed IS NOT NULL AND bq_amount IS NOT NULL AND aq_amount IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM activity a WHERE a.job_id=j.id AND a.user_id IS NOT NULL AND a.action LIKE 'Commission adjusted%')`;
async function upgradeToV3(db) {
  const v = await db.query(`SELECT value FROM settings WHERE key='data_version'`);
  if (v.length && Number(v[0].value) >= 3) return;
  await db.tx(async (t) => {
    const again = await t.query(`SELECT value FROM settings WHERE key='data_version'`);
    if (again.length && Number(again[0].value) >= 3) return;
    for (const j of await t.query(UNSET_AUTO)) {
      await t.query(`UPDATE jobs SET commission_fixed=NULL WHERE id=$1`, [j.id]);
      await t.query(`INSERT INTO activity (job_id, user_id, action) VALUES ($1, NULL, $2)`,
        [j.id, 'Commission now worked out from the quotes (After minus Before)']);
    }
    await t.query(`INSERT INTO settings (key, value) VALUES ('data_version', '3') ON CONFLICT (key) DO UPDATE SET value='3'`);
  });
}

// One-time move of existing data into the version 2 layout. Runs inside one transaction and marks
// itself done in settings, so it never runs twice.
async function upgradeToV2(db) {
  await db.tx(async (t) => {
    const done = await t.query(`SELECT value FROM settings WHERE key='data_version'`);
    if (done.length && Number(done[0].value) >= 2) return;
    const rateRow = await t.query(`SELECT value FROM settings WHERE key='commission_rate'`);
    const rate = rateRow.length ? Number(rateRow[0].value) : 0.1;
    const jobs = await t.query(`SELECT * FROM jobs`);
    const quotes = await t.query(`SELECT * FROM quotes WHERE chosen=1`);
    const chosen = new Map(quotes.map((q) => [q.job_id, q]));
    for (const j of jobs) {
      const q = chosen.get(j.id);
      // The chosen supplier quote becomes the Before quote (old quotes were totals, VAT included).
      if (q && j.bq_amount == null) {
        await t.query(`UPDATE jobs SET bq_amount=$1, bq_vat=0, bq_date=$2 WHERE id=$3`,
          [q.amount, new Date(q.created_at).toISOString().slice(0, 10), j.id]);
      }
      // Keep the commission each existing job already showed (the old % rule) as its agreed figure,
      // so nothing changes for jobs entered before the redesign.
      if (j.commission_fixed == null && j.via !== 'Direct') {
        const base = j.lpo_amount ?? (q ? q.amount : null);
        const r = j.rate_override ?? rate;
        if (base != null && r > 0) {
          const amt = Math.round(base * r * 100) / 100;
          await t.query(`UPDATE jobs SET commission_fixed=$1 WHERE id=$2`, [amt, j.id]);
          await t.query(`INSERT INTO activity (job_id, user_id, action) VALUES ($1, NULL, $2)`,
            [j.id, `App upgraded: kept the earlier commission of KSh ${Math.round(amt).toLocaleString('en-KE')} (${+(r * 100).toFixed(2)}% rule)`]);
        }
      }
      // Every step up to the job's current one is marked done.
      for (let s = 1; s <= j.stage; s++) {
        const on = s === 1 ? (j.job_date || new Date(j.created_at).toISOString().slice(0, 10))
          : s === j.stage ? new Date(j.stage_changed_at).toISOString().slice(0, 10) : null;
        await t.query(`INSERT INTO stages (job_id, stage, done, done_on) VALUES ($1,$2,true,$3) ON CONFLICT DO NOTHING`, [j.id, s, on]);
      }
    }
    await t.query(`UPDATE files SET kind='Original artwork' WHERE kind='Artwork'`);
    await t.query(`UPDATE files SET kind='Before quote' WHERE kind='Quote'`);
    await t.query(`INSERT INTO settings (key, value) VALUES ('data_version', '2') ON CONFLICT (key) DO UPDATE SET value='2'`);
  });
}
