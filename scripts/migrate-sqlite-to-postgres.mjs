// One-off: copy everything from the old SQLite tracker (data/tracker.db + data/files) into Postgres + file storage.
//
//   Into Supabase:   fill in .env, then   npm run migrate
//   Into the local embedded database (no .env):   node scripts/migrate-sqlite-to-postgres.mjs
//
// Logins (with their passwords), jobs, quotes, history and files are all copied. It refuses to run
// if the target already has users or jobs, so it can't create duplicates.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { getDb } from '../lib/db.js';
import { getStorage, contentTypeFor } from '../lib/storage.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SQLITE = process.env.SQLITE_PATH || path.join(ROOT, 'data', 'tracker.db');
const OLD_FILES = process.env.SQLITE_FILES || path.join(ROOT, 'data', 'files');
if (!fs.existsSync(SQLITE)) { console.error(`No old database at ${SQLITE}`); process.exit(1); }

const old = new DatabaseSync(SQLITE, { readOnly: true });
const rows = (t) => old.prepare(`SELECT * FROM ${t} ORDER BY rowid`).all();
// SQLite kept UTC times as "YYYY-MM-DD HH:MM:SS".
const ts = (s) => (s ? `${s.replace(' ', 'T')}Z` : null);

const db = await getDb();
const storage = getStorage();
console.log(`Target: database=${db.kind}, files=${storage.kind}`);

const existing = await db.one(`SELECT (SELECT COUNT(*) FROM users)::int AS u, (SELECT COUNT(*) FROM jobs)::int AS j`);
if (existing.u || existing.j) {
  console.error(`The target already has ${existing.u} users and ${existing.j} jobs. Nothing copied.`);
  await db.close(); process.exit(1);
}

const data = {
  settings: rows('settings'), users: rows('users'), jobs: rows('jobs'),
  quotes: rows('quotes'), activity: rows('activity'), files: rows('files'),
};
console.log(Object.entries(data).map(([k, v]) => `${v.length} ${k}`).join(', '));

// 1) Files first (storage isn't part of the database transaction).
const uploaded = [];
const fileRows = [];
for (const f of data.files) {
  const src = path.join(OLD_FILES, f.stored);
  if (!fs.existsSync(src)) { console.warn(`  missing on disk, skipped: ${f.name}`); continue; }
  const key = `job-${f.job_id}/${f.stored}`;
  await storage.put(key, fs.readFileSync(src), contentTypeFor(f.ext));
  uploaded.push(key);
  fileRows.push({ ...f, stored: key });
  process.stdout.write(`\r  uploaded ${uploaded.length}/${data.files.length} files`);
}
if (data.files.length) process.stdout.write('\n');

// 2) Everything else in one transaction, keeping the same ids.
try {
  await db.tx(async (t) => {
    for (const s of data.settings) {
      await t.query(`INSERT INTO settings (key, value) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value`, [s.key, s.value]);
    }
    for (const u of data.users) {
      await t.query(`INSERT INTO users (id, name, username, pass_hash, created_at) VALUES ($1,$2,$3,$4,$5)`,
        [u.id, u.name, u.username, u.pass_hash, ts(u.created_at)]);
    }
    for (const j of data.jobs) {
      await t.query(`INSERT INTO jobs (id, client, item, qty, stage, via, job_date, supplier, lpo_number, lpo_date, lpo_amount,
          rate_override, commission_fixed, commission_received_amount, commission_received_date, notes, created_by,
          created_at, updated_at, stage_changed_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20)`,
        [j.id, j.client, j.item, j.qty, j.stage, j.via ?? null, j.job_date ?? null, j.supplier ?? null, j.lpo_number, j.lpo_date, j.lpo_amount,
          j.rate_override, j.commission_fixed ?? null, j.commission_received_amount, j.commission_received_date, j.notes, j.created_by,
          ts(j.created_at), ts(j.updated_at), ts(j.stage_changed_at)]);
    }
    for (const q of data.quotes) {
      await t.query(`INSERT INTO quotes (id, job_id, supplier, amount, notes, chosen, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [q.id, q.job_id, q.supplier, q.amount, q.notes, q.chosen, ts(q.created_at)]);
    }
    for (const a of data.activity) {
      await t.query(`INSERT INTO activity (id, job_id, user_id, action, at) VALUES ($1,$2,$3,$4,$5)`,
        [a.id, a.job_id, a.user_id, a.action, ts(a.at)]);
    }
    for (const f of fileRows) {
      await t.query(`INSERT INTO files (id, job_id, kind, name, ext, size, stored, uploaded_by, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [f.id, f.job_id, f.kind, f.name, f.ext, f.size, f.stored, f.uploaded_by, ts(f.created_at)]);
    }
    // New rows continue after the copied ids.
    for (const tbl of ['users', 'jobs', 'quotes', 'activity', 'files']) {
      await t.query(`SELECT setval(pg_get_serial_sequence('${tbl}', 'id'), GREATEST((SELECT COALESCE(MAX(id), 0) FROM ${tbl}), 1))`);
    }
  });
} catch (e) {
  console.error('Copy failed, nothing was saved to the database:', e.message);
  await storage.remove(uploaded).catch(() => {});
  await db.close(); process.exit(1);
}

console.log('Done. Everything is copied. Logins keep their existing passwords.');
await db.close();
