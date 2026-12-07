// All of the tracker's API routes. Runs the same way on Vercel (api/index.js) and locally (server.js).
import crypto from 'node:crypto';
import path from 'node:path';
import { STAGES, STAGE_RECEIVED, VIA, computeCommission, summarise } from './commission.js';
import { getDb, databaseConfig } from './db.js';
import { getStorage, MAX_FILE, contentTypeFor } from './storage.js';

const SESSION_DAYS = 30;
const FILE_KINDS = ['Quote', 'LPO', 'Artwork', 'Other'];

const jobRef = (id) => 'J-' + String(id).padStart(4, '0');
const fmtKsh = (n) => 'KSh ' + Math.round(n).toLocaleString('en-KE');

export class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const bad = (msg) => { throw new HttpError(400, msg); };

// ---------- passwords ----------
function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(pw, salt, 64);
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}
function checkPassword(pw, stored) {
  const [, saltHex, hashHex] = stored.split('$');
  const hash = crypto.scryptSync(pw, Buffer.from(saltHex, 'hex'), 64);
  return crypto.timingSafeEqual(hash, Buffer.from(hashHex, 'hex'));
}

// ---------- field parsers: undefined when absent, null when cleared ----------
function str(v, field, { required = false, max = 500 } = {}) {
  if (v === undefined) { if (required) bad(`${field} is required`); return undefined; }
  if (v === null) { if (required) bad(`${field} is required`); return null; }
  const s = String(v).trim();
  if (!s) { if (required) bad(`${field} is required`); return null; }
  if (s.length > max) bad(`${field} is too long`);
  return s;
}
function num(v, field, { min = 0, max = 1e12 } = {}) {
  if (v === undefined) return undefined;
  if (v === null || v === '') return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < min || n > max) bad(`${field} must be a number between ${min} and ${max}`);
  return n;
}
function date(v, field) {
  const s = str(v, field, { max: 10 });
  if (s && !/^\d{4}-\d{2}-\d{2}$/.test(s)) bad(`${field} must be a date (YYYY-MM-DD)`);
  return s;
}
function via(v) {
  const s = str(v, 'Via', { max: 20 });
  if (s && !VIA.includes(s)) bad(`Via must be one of: ${VIA.join(', ')}`);
  return s;
}
// Rates come from the browser as percentages (10 = 10%) and are stored as fractions.
function pct(v, field) { const n = num(v, field, { min: 0, max: 100 }); return n == null ? n : n / 100; }

// ---------- data helpers ----------
const getRate = async (db) => Number((await db.one(`SELECT value FROM settings WHERE key='commission_rate'`)).value);
const log = (db, jobId, userId, action) => db.query(`INSERT INTO activity (job_id, user_id, action) VALUES ($1,$2,$3)`, [jobId, userId, action]);
// Every supplier name used so far, so forms can suggest them and names stay consistent.
const supplierNames = async (db) => (await db.query(
  `SELECT s FROM (SELECT supplier AS s FROM jobs WHERE supplier IS NOT NULL UNION SELECT supplier FROM quotes) x ORDER BY lower(s)`)).map((r) => r.s);
async function loadJob(db, id) {
  const job = await db.one(`SELECT * FROM jobs WHERE id=$1`, [id]);
  if (!job) throw new HttpError(404, 'Job not found');
  return job;
}
const decorate = (job, quotes, rate) => ({ ...job, ref: jobRef(job.id), stage_name: STAGES[job.stage - 1], commission: computeCommission(job, quotes, rate) });

// ---------- sessions ----------
function parseCookies(req) {
  const out = {};
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
async function currentUser(db, req) {
  const token = parseCookies(req).sid;
  if (!token) return null;
  return db.one(`SELECT u.id, u.name, u.username FROM sessions s JOIN users u ON u.id=s.user_id
                 WHERE s.token=$1 AND s.expires_at > now()`, [token]);
}
async function startSession(db, req, res, userId) {
  const token = crypto.randomBytes(32).toString('hex');
  await db.query(`INSERT INTO sessions (token, user_id, expires_at) VALUES ($1,$2, now() + interval '${SESSION_DAYS} days')`, [token, userId]);
  const secure = req.headers['x-forwarded-proto'] === 'https' || process.env.VERCEL === '1' || process.env.COOKIE_SECURE === '1';
  res.setHeader('Set-Cookie', `sid=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_DAYS * 86400}${secure ? '; Secure' : ''}`);
}

// ---------- routes ----------
const routes = [];
const route = (method, pattern, handler, { auth = true, raw = false, stream = false } = {}) => {
  const keys = [];
  const re = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '(\\d+)'; }) + '$');
  routes.push({ method, re, keys, handler, auth, raw, stream });
};

route('GET', '/api/session', async ({ db, user }) => ({
  needsSetup: (await db.one(`SELECT COUNT(*)::int n FROM users`)).n === 0,
  user, stages: STAGES, via: VIA,
}), { auth: false });

route('POST', '/api/setup', async ({ db, req, res, body }) => {
  if ((await db.one(`SELECT COUNT(*)::int n FROM users`)).n > 0) throw new HttpError(403, 'Setup already done');
  const id = await createUser(db, body.name, body.username, body.password);
  await startSession(db, req, res, id);
  return { ok: true };
}, { auth: false });

route('POST', '/api/login', async ({ db, req, res, body }) => {
  const u = await db.one(`SELECT * FROM users WHERE lower(username)=lower($1)`, [String(body.username || '').trim()]);
  if (!u || !checkPassword(String(body.password || ''), u.pass_hash)) throw new HttpError(401, 'Wrong username or password');
  await db.query(`DELETE FROM sessions WHERE expires_at <= now()`);
  await startSession(db, req, res, u.id);
  return { ok: true };
}, { auth: false });

route('POST', '/api/logout', async ({ db, req, res }) => {
  const token = parseCookies(req).sid;
  if (token) await db.query(`DELETE FROM sessions WHERE token=$1`, [token]);
  res.setHeader('Set-Cookie', 'sid=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0');
  return { ok: true };
}, { auth: false });

route('GET', '/api/jobs', async ({ db }) => {
  const [rate, jobs, quotes, counts, thumbs, suppliers] = await Promise.all([
    getRate(db),
    db.query(`SELECT * FROM jobs ORDER BY updated_at DESC, id DESC`),
    db.query(`SELECT * FROM quotes ORDER BY id`),
    db.query(`SELECT job_id, COUNT(*)::int n FROM files GROUP BY job_id`),
    // The newest artwork that can be previewed (a PDF or an image) becomes the job's thumbnail.
    db.query(`SELECT DISTINCT ON (job_id) job_id, id, ext FROM files
      WHERE kind='Artwork' AND ext IN ('pdf','png','jpg','jpeg','webp','gif') ORDER BY job_id, id DESC`),
    supplierNames(db),
  ]);
  const byJob = new Map();
  for (const q of quotes) { if (!byJob.has(q.job_id)) byJob.set(q.job_id, []); byJob.get(q.job_id).push(q); }
  const fileCounts = new Map(counts.map((r) => [r.job_id, r.n]));
  const thumbOf = new Map(thumbs.map((t) => [t.job_id, { id: t.id, ext: t.ext }]));
  const out = jobs.map((j) => ({ ...decorate(j, byJob.get(j.id) || [], rate), quote_count: (byJob.get(j.id) || []).length,
    file_count: fileCounts.get(j.id) || 0, thumb: thumbOf.get(j.id) || null }));
  return { jobs: out, summary: summarise(out), rate, suppliers };
});

route('POST', '/api/jobs', async ({ db, user, body: b }) => {
  const client = str(b.client, 'Client', { required: true });
  const item = str(b.item, 'Item', { required: true });
  const qty = num(b.qty, 'Quantity') ?? null;
  const notes = str(b.notes, 'Notes', { max: 5000 }) ?? null;
  const viaVal = via(b.via) ?? null;
  const jobDate = date(b.job_date, 'Date received') ?? null;
  const supplier = str(b.supplier, 'Supplier', { max: 100 });
  const quote = num(b.quote_amount, 'Quote amount');
  if (!supplier && quote != null) bad('Say which supplier gave the quote');
  const { id } = await db.one(`INSERT INTO jobs (client, item, qty, notes, via, job_date, supplier, created_by)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`, [client, item, qty, notes, viaVal, jobDate, supplier ?? null, user.id]);
  await log(db, id, user.id, 'Created job');
  if (supplier && quote != null) {
    await db.query(`INSERT INTO quotes (job_id, supplier, amount, chosen) VALUES ($1,$2,$3,1)`, [id, supplier, quote]);
    await log(db, id, user.id, `Added quote: ${supplier}, ${fmtKsh(quote)}`);
  }
  return { id };
});

route('GET', '/api/jobs/:id', async ({ db, params }) => {
  const job = await loadJob(db, params.id);
  const [quotes, activity, files, rate, suppliers] = await Promise.all([
    db.query(`SELECT * FROM quotes WHERE job_id=$1 ORDER BY id`, [job.id]),
    db.query(`SELECT a.action, a.at, u.name AS user FROM activity a LEFT JOIN users u ON u.id=a.user_id
              WHERE a.job_id=$1 ORDER BY a.id DESC LIMIT 200`, [job.id]),
    db.query(`SELECT f.id, f.kind, f.name, f.ext, f.size, f.created_at, u.name AS user FROM files f
              LEFT JOIN users u ON u.id=f.uploaded_by WHERE f.job_id=$1 ORDER BY f.id DESC`, [job.id]),
    getRate(db),
    supplierNames(db),
  ]);
  return { job: decorate(job, quotes, rate), quotes, activity, files, global_rate: rate, suppliers };
});

const JOB_FIELDS = {
  client: (v) => str(v, 'Client', { required: true }),
  item: (v) => str(v, 'Item', { required: true }),
  qty: (v) => num(v, 'Quantity'),
  notes: (v) => str(v, 'Notes', { max: 5000 }),
  via: (v) => via(v),
  supplier: (v) => str(v, 'Supplier', { max: 100 }),
  job_date: (v) => date(v, 'Date received'),
  lpo_number: (v) => str(v, 'LPO number', { max: 100 }),
  lpo_date: (v) => date(v, 'LPO date'),
  lpo_amount: (v) => num(v, 'LPO amount'),
  rate_override: (v) => pct(v, 'Rate override'),
  commission_fixed: (v) => num(v, 'Commission amount'),
  commission_received_amount: (v) => num(v, 'Commission received'),
  commission_received_date: (v) => date(v, 'Date received'),
};
const LABELS = { supplier: 'supplier', client: 'client', item: 'item', qty: 'quantity', notes: 'notes', via: 'via', job_date: 'date received',
  lpo_number: 'LPO number', lpo_date: 'LPO date', lpo_amount: 'LPO amount', rate_override: 'commission rate',
  commission_fixed: 'exact commission amount', commission_received_amount: 'commission received', commission_received_date: 'date received' };
const showVal = (k, v) => v == null ? '(blank)' : k === 'rate_override' ? `${+(v * 100).toFixed(4)}%`
  : ['lpo_amount', 'commission_received_amount', 'commission_fixed'].includes(k) ? fmtKsh(v) : String(v);

route('PATCH', '/api/jobs/:id', async ({ db, user, params, body }) => {
  const job = await loadJob(db, params.id);
  const sets = [], vals = [], changes = [];
  for (const [k, parse] of Object.entries(JOB_FIELDS)) {
    if (!(k in body)) continue; // only touch fields that were sent
    const v = parse(body[k]);
    if (v === undefined || v === job[k]) continue;
    vals.push(v); sets.push(`${k}=$${vals.length}`);
    changes.push(k === 'notes' ? 'Edited notes'
      : k === 'rate_override' && v == null ? 'Commission rate back to normal'
      : k === 'commission_fixed' && v == null ? 'Removed exact commission amount'
      : `Set ${LABELS[k]} to ${showVal(k, v)}`);
  }
  if (sets.length) {
    vals.push(job.id);
    await db.query(`UPDATE jobs SET ${sets.join(', ')}, updated_at=now() WHERE id=$${vals.length}`, vals);
    for (const c of changes) await log(db, job.id, user.id, c);
  }
  return { ok: true };
});

// Completed = filed away from the main list by hand. Nothing else about the job changes.
route('POST', '/api/jobs/:id/complete', async ({ db, user, params, body }) => {
  const job = await loadJob(db, params.id);
  if (typeof body.completed !== 'boolean') bad('Say whether the job is completed');
  if (body.completed === (job.completed_at != null)) return { ok: true };
  await db.query(`UPDATE jobs SET completed_at=${body.completed ? 'now()' : 'NULL'}, updated_at=now() WHERE id=$1`, [job.id]);
  await log(db, job.id, user.id, body.completed ? 'Moved to Completed' : 'Moved back to current jobs');
  return { ok: true };
});

route('POST', '/api/jobs/:id/stage', async ({ db, user, params, body }) => {
  const job = await loadJob(db, params.id);
  const stage = num(body.stage, 'Stage', { min: 1, max: 8 });
  if (!Number.isInteger(stage)) bad('Stage must be 1 to 8');
  if (stage === job.stage) return { ok: true };
  const sets = ['stage=$1'], vals = [stage];
  if (stage === STAGE_RECEIVED) {
    const amt = num(body.commission_received_amount, 'Commission received');
    const d = date(body.commission_received_date, 'Date received');
    if (amt !== undefined) { vals.push(amt); sets.push(`commission_received_amount=$${vals.length}`); }
    if (d !== undefined) { vals.push(d); sets.push(`commission_received_date=$${vals.length}`); }
  }
  vals.push(job.id);
  await db.query(`UPDATE jobs SET ${sets.join(', ')}, stage_changed_at=now(), updated_at=now() WHERE id=$${vals.length}`, vals);
  await log(db, job.id, user.id, `Stage: ${STAGES[job.stage - 1]} → ${STAGES[stage - 1]}`);
  return { ok: true };
});

route('DELETE', '/api/jobs/:id', async ({ db, user, params }) => {
  const job = await loadJob(db, params.id);
  const stored = (await db.query(`SELECT stored FROM files WHERE job_id=$1`, [job.id])).map((f) => f.stored);
  await db.query(`DELETE FROM jobs WHERE id=$1`, [job.id]);
  await getStorage().remove(stored).catch((e) => console.error('Could not remove files', e));
  await log(db, null, user.id, `Deleted ${jobRef(job.id)} (${job.client}, ${job.item})`);
  return { ok: true };
});

route('POST', '/api/jobs/:id/quotes', async ({ db, user, params, body }) => {
  const job = await loadJob(db, params.id);
  const supplier = str(body.supplier, 'Supplier', { required: true, max: 100 });
  const amount = num(body.amount, 'Amount');
  if (amount == null) bad('Amount is required');
  const notes = str(body.notes, 'Notes', { max: 1000 }) ?? null;
  const first = (await db.one(`SELECT COUNT(*)::int n FROM quotes WHERE job_id=$1`, [job.id])).n === 0;
  await db.query(`INSERT INTO quotes (job_id, supplier, amount, notes, chosen) VALUES ($1,$2,$3,$4,$5)`, [job.id, supplier, amount, notes, first ? 1 : 0]);
  await db.query(`UPDATE jobs SET updated_at=now(), supplier=COALESCE(supplier, $2) WHERE id=$1`, [job.id, supplier]);
  await log(db, job.id, user.id, `Added quote: ${supplier}, ${fmtKsh(amount)}${first ? ' (chosen)' : ''}`);
  return { ok: true };
});

async function loadQuote(db, id) {
  const q = await db.one(`SELECT * FROM quotes WHERE id=$1`, [id]);
  if (!q) throw new HttpError(404, 'Quote not found');
  return q;
}

route('POST', '/api/quotes/:id/choose', async ({ db, user, params }) => {
  const q = await loadQuote(db, params.id);
  await db.query(`UPDATE quotes SET chosen = CASE WHEN id=$1 THEN 1 ELSE 0 END WHERE job_id=$2`, [q.id, q.job_id]);
  await db.query(`UPDATE jobs SET updated_at=now(), supplier=$2 WHERE id=$1`, [q.job_id, q.supplier]);
  await log(db, q.job_id, user.id, `Chose quote: ${q.supplier}, ${fmtKsh(q.amount)}`);
  return { ok: true };
});

route('PATCH', '/api/quotes/:id', async ({ db, user, params, body }) => {
  const q = await loadQuote(db, params.id);
  const supplier = str(body.supplier, 'Supplier', { required: body.supplier !== undefined, max: 100 }) ?? q.supplier;
  const amount = num(body.amount, 'Amount') ?? q.amount;
  const notes = body.notes !== undefined ? str(body.notes, 'Notes', { max: 1000 }) : q.notes;
  await db.query(`UPDATE quotes SET supplier=$1, amount=$2, notes=$3 WHERE id=$4`, [supplier, amount, notes, q.id]);
  await log(db, q.job_id, user.id, `Edited quote: ${supplier}, ${fmtKsh(amount)}`);
  return { ok: true };
});

route('DELETE', '/api/quotes/:id', async ({ db, user, params }) => {
  const q = await loadQuote(db, params.id);
  await db.query(`DELETE FROM quotes WHERE id=$1`, [q.id]);
  // If the chosen quote was removed and only one remains, choose it.
  const left = await db.query(`SELECT id FROM quotes WHERE job_id=$1`, [q.job_id]);
  if (q.chosen && left.length === 1) await db.query(`UPDATE quotes SET chosen=1 WHERE id=$1`, [left[0].id]);
  await log(db, q.job_id, user.id, `Removed quote: ${q.supplier}, ${fmtKsh(q.amount)}`);
  return { ok: true };
});

// ---------- files ----------
const KEY_RE = /^job-(\d+)\/[0-9a-f]{32}(\.[a-z0-9]{1,8})?$/;
function cleanName(raw) {
  const name = path.basename(String(raw || '')).replace(/[\u0000-\u001f]/g, '').trim().slice(0, 200);
  if (!name) bad('File name is missing');
  return name;
}
const extOf = (name) => (path.extname(name).slice(1).toLowerCase().match(/^[a-z0-9]{1,8}$/) || [''])[0];

// Step 1: get a signed link to upload one file to.
route('POST', '/api/jobs/:id/files/start', async ({ db, params, body }) => {
  const job = await loadJob(db, params.id);
  const name = cleanName(body.name);
  const size = num(body.size, 'File size', { min: 1, max: MAX_FILE });
  if (size == null) bad('File size is missing');
  const ext = extOf(name);
  const key = `job-${job.id}/${crypto.randomBytes(16).toString('hex')}${ext ? '.' + ext : ''}`;
  const upload = await getStorage().prepareUpload(key, contentTypeFor(ext));
  return { key, upload };
});

// Step 2: after the browser has uploaded, record the file against the job.
route('POST', '/api/jobs/:id/files', async ({ db, user, params, body }) => {
  const job = await loadJob(db, params.id);
  const kind = String(body.kind || '');
  if (!FILE_KINDS.includes(kind)) bad(`File type must be one of: ${FILE_KINDS.join(', ')}`);
  const name = cleanName(body.name);
  const key = String(body.key || '');
  const m = key.match(KEY_RE);
  if (!m || Number(m[1]) !== job.id) bad('That upload does not belong to this job');
  if (await db.one(`SELECT 1 FROM files WHERE stored=$1`, [key])) bad('That file is already attached');
  const size = await getStorage().size(key);
  if (size == null) bad('The upload did not arrive. Please try again');
  if (size > MAX_FILE) { await getStorage().remove([key]); bad('File is too big (30 MB max)'); }
  const { id } = await db.one(`INSERT INTO files (job_id, kind, name, ext, size, stored, uploaded_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
    [job.id, kind, name, extOf(name), size, key, user.id]);
  await db.query(`UPDATE jobs SET updated_at=now() WHERE id=$1`, [job.id]);
  await log(db, job.id, user.id, `Attached ${kind.toLowerCase()}: ${name}`);
  return { id };
});

// Local-only: receives uploads when files are kept on this computer instead of Supabase.
route('PUT', '/api/local-upload', async ({ req }) => {
  const st = getStorage();
  if (st.kind !== 'local') throw new HttpError(404, 'Not found');
  const q = new URL(req.url, 'http://x').searchParams;
  const key = q.get('key') || '';
  if (!KEY_RE.test(key) || !st.verify(key, q.get('exp'), q.get('sig'))) throw new HttpError(403, 'Upload link is invalid or expired');
  try { await st.write(key, req); } catch (e) { throw new HttpError(e.status || 500, e.message); }
  return { ok: true };
}, { raw: true });

route('GET', '/api/files', async ({ db }) => ({
  files: await db.query(`SELECT f.id, f.kind, f.name, f.ext, f.size, f.created_at, f.job_id, j.client, j.item, j.via,
      COALESCE(j.supplier, (SELECT supplier FROM quotes q WHERE q.job_id=j.id AND q.chosen=1 LIMIT 1)) AS supplier, u.name AS user
    FROM files f JOIN jobs j ON j.id=f.job_id LEFT JOIN users u ON u.id=f.uploaded_by ORDER BY f.id DESC`),
}));

route('GET', '/api/files/:id', async ({ db, req, res, params }) => {
  const f = await db.one(`SELECT * FROM files WHERE id=$1`, [params.id]);
  if (!f) throw new HttpError(404, 'File not found');
  await getStorage().send(res, f.stored, { name: f.name, ext: f.ext, download: new URL(req.url, 'http://x').searchParams.has('download') });
}, { stream: true });

route('DELETE', '/api/files/:id', async ({ db, user, params }) => {
  const f = await db.one(`SELECT * FROM files WHERE id=$1`, [params.id]);
  if (!f) throw new HttpError(404, 'File not found');
  await db.query(`DELETE FROM files WHERE id=$1`, [f.id]);
  await getStorage().remove([f.stored]).catch((e) => console.error('Could not remove file', e));
  await log(db, f.job_id, user.id, `Removed ${f.kind.toLowerCase()}: ${f.name}`);
  return { ok: true };
});

// ---------- settings & people ----------
route('GET', '/api/settings', async ({ db }) => ({
  commission_rate: await getRate(db),
  users: await db.query(`SELECT id, name, username, created_at FROM users ORDER BY id`),
}));

route('PATCH', '/api/settings', async ({ db, user, body }) => {
  const rate = pct(body.commission_rate, 'Commission rate');
  if (rate == null) bad('Commission rate is required');
  const old = await getRate(db);
  await db.query(`UPDATE settings SET value=$1 WHERE key='commission_rate'`, [String(rate)]);
  if (rate !== old) await log(db, null, user.id, `Changed default commission rate ${+(old * 100).toFixed(4)}% → ${+(rate * 100).toFixed(4)}%`);
  return { ok: true };
});

async function createUser(db, name, username, password) {
  name = str(name, 'Name', { required: true, max: 100 });
  username = str(username, 'Username', { required: true, max: 50 });
  if (!/^[a-zA-Z0-9._-]+$/.test(username)) bad('Username can only use letters, numbers, dot, dash and underscore');
  if (typeof password !== 'string' || password.length < 8) bad('Password must be at least 8 characters');
  if (await db.one(`SELECT id FROM users WHERE lower(username)=lower($1)`, [username])) bad('That username is taken');
  return (await db.one(`INSERT INTO users (name, username, pass_hash) VALUES ($1,$2,$3) RETURNING id`, [name, username, hashPassword(password)])).id;
}

route('POST', '/api/users', async ({ db, user, body }) => {
  const id = await createUser(db, body.name, body.username, body.password);
  await log(db, null, user.id, `Added user ${body.username}`);
  return { id };
});

route('DELETE', '/api/users/:id', async ({ db, user, params }) => {
  const id = Number(params.id);
  if (id === user.id) bad("You can't remove yourself");
  const u = await db.one(`SELECT username FROM users WHERE id=$1`, [id]);
  if (!u) throw new HttpError(404, 'User not found');
  await db.query(`DELETE FROM users WHERE id=$1`, [id]);
  await log(db, null, user.id, `Removed user ${u.username}`);
  return { ok: true };
});

route('POST', '/api/password', async ({ db, req, user, body }) => {
  const u = await db.one(`SELECT * FROM users WHERE id=$1`, [user.id]);
  if (!checkPassword(String(body.current || ''), u.pass_hash)) bad('Current password is wrong');
  if (typeof body.password !== 'string' || body.password.length < 8) bad('New password must be at least 8 characters');
  await db.query(`UPDATE users SET pass_hash=$1 WHERE id=$2`, [hashPassword(body.password), u.id]);
  await db.query(`DELETE FROM sessions WHERE user_id=$1 AND token<>$2`, [u.id, parseCookies(req).sid || '']);
  return { ok: true };
});

// ---------- request handling ----------
async function readJson(req) {
  // On Vercel the body may already be parsed for us.
  if (req.body !== undefined) {
    const b = req.body;
    if (b == null || b === '') return {};
    if (Buffer.isBuffer(b) || typeof b === 'string') { try { return JSON.parse(String(b)); } catch { throw new HttpError(400, 'Invalid JSON'); } }
    return b;
  }
  const chunks = []; let size = 0;
  for await (const c of req) { size += c.length; if (size > 1e6) throw new HttpError(413, 'Request too large'); chunks.push(c); }
  if (!chunks.length) return {};
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw new HttpError(400, 'Invalid JSON'); }
}

function sendJson(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

async function health(res) {
  const conn = databaseConfig();
  const ref = (v) => (String(v || '').match(/(?:postgres\.|db\.|https:\/\/)([a-z0-9]{20})/) || [])[1] || null;
  const out = {
    database: conn ? { from: conn.from, project: ref(conn.url), port: (conn.url.match(/:(\d+)\//) || [])[1] || null } : 'not set',
    storage: { project: ref(process.env.SUPABASE_URL), key: process.env.SUPABASE_SERVICE_ROLE_KEY ? 'set' : 'missing' },
  };
  const t0 = Date.now();
  try { const db = await getDb(); out.jobs = (await db.one('SELECT COUNT(*)::int n FROM jobs')).n; out.ok = true; }
  catch (e) { out.ok = false; out.error = e.message; }
  out.ms = Date.now() - t0;
  sendJson(res, out.ok ? 200 : 500, out);
}

export async function handle(req, res) {
  const url = new URL(req.url, 'http://x');
  let { pathname } = url;
  // On Vercel, /api/* is rewritten to this one function; the original path may arrive as ?__p=…
  if ((pathname === '/api' || pathname === '/api/index') && url.searchParams.has('__p')) pathname = '/api/' + url.searchParams.get('__p');
  // Health check: which database and storage the server uses (project refs only, no secrets).
  if (req.method === 'GET' && pathname === '/api/health') return health(res);
  try {
    const r = routes.find((x) => x.method === req.method && x.re.test(pathname));
    if (!r) throw new HttpError(404, 'Not found');
    // Writes must be JSON: together with SameSite cookies this blocks cross-site form posts.
    // (The local upload route is protected by its signed link instead.)
    let reqBody;
    if (!r.raw && req.method !== 'GET') {
      if (!(req.headers['content-type'] || '').startsWith('application/json')) throw new HttpError(415, 'Expected JSON');
      reqBody = await readJson(req);
      if (typeof reqBody !== 'object' || reqBody === null || Array.isArray(reqBody)) throw new HttpError(400, 'Invalid body');
    }
    const db = await getDb();
    const user = await currentUser(db, req);
    if (r.auth && !user) throw new HttpError(401, 'Please log in');
    const m = pathname.match(r.re);
    const params = Object.fromEntries(r.keys.map((k, i) => [k, Number(m[i + 1])]));
    const result = await r.handler({ db, req, res, user, params, body: reqBody || {} });
    if (!r.stream) sendJson(res, 200, result);
  } catch (e) {
    if (res.headersSent) { res.destroy?.(); return; }
    if (e instanceof HttpError) return sendJson(res, e.status, { error: e.message });
    console.error(e);
    // Connection problems are worth showing (they say what to fix); other errors stay generic.
    sendJson(res, 500, { error: e.dbOpen ? e.message : 'Something went wrong on the server' });
  }
}
