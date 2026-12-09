// All of the tracker's API routes. Runs the same way on Vercel (api/index.js) and locally (server.js).
import crypto from 'node:crypto';
import path from 'node:path';
import { STAGES, STAGE_RECEIVED, VIA, VAT_RATE, computeCommission, summarise } from './commission.js';
import { getDb, databaseConfig } from './db.js';
import { getStorage, MAX_FILE, contentTypeFor } from './storage.js';

const SESSION_DAYS = 30;
// File types a job can hold. The artwork ones become the job's thumbnail.
const FILE_KINDS = ['Original artwork', 'Revised artwork', 'Final artwork', 'Print-ready', 'Reference', 'Before quote', 'After quote', 'LPO', 'Delivery note', 'Other'];
const ARTWORK_KINDS = ['Final artwork', 'Print-ready', 'Revised artwork', 'Original artwork', 'Reference'];
const PAID = ['Not paid', 'Part paid', 'Paid'];
const MAX_FAILED_LOGINS = 5;
const LOCK_MINUTES = 15;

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
// Kenyan KRA PIN: a letter, 9 digits and a letter, e.g. P051234567X.
function kra(v, { required = false } = {}) {
  const s = str(v, 'KRA PIN', { required, max: 20 });
  if (s == null) return s;
  const up = s.toUpperCase().replace(/\s+/g, '');
  if (!/^[A-Z]\d{9}[A-Z]$/.test(up)) bad('KRA PIN should look like P051234567X (a letter, 9 digits, a letter)');
  return up;
}
function email(v) {
  const s = str(v, 'Email', { max: 200 });
  if (s && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) bad('Email address looks wrong');
  return s;
}
// Rates come from the browser as percentages (10 = 10%) and are stored as fractions.
function pct(v, field) { const n = num(v, field, { min: 0, max: 100 }); return n == null ? n : n / 100; }

// ---------- data helpers ----------
const log = (db, jobId, userId, action) => db.query(`INSERT INTO activity (job_id, user_id, action) VALUES ($1,$2,$3)`, [jobId, userId, action]);
// Every supplier name used so far, so forms can suggest them and names stay consistent.
const supplierNames = async (db) => (await db.query(
  `SELECT s FROM (SELECT supplier AS s FROM jobs WHERE supplier IS NOT NULL UNION SELECT supplier FROM quotes) x ORDER BY lower(s)`)).map((r) => r.s);
async function loadJob(db, id) {
  const job = await db.one(`SELECT * FROM jobs WHERE id=$1`, [id]);
  if (!job) throw new HttpError(404, 'Job not found');
  return job;
}
const decorate = (job) => ({ ...job, ref: jobRef(job.id), stage_name: STAGES[job.stage - 1], commission: computeCommission(job) });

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
  user, stages: STAGES, via: VIA, file_kinds: FILE_KINDS, vat_rate: VAT_RATE,
}), { auth: false });

route('POST', '/api/setup', async ({ db, req, res, body }) => {
  if ((await db.one(`SELECT COUNT(*)::int n FROM users`)).n > 0) throw new HttpError(403, 'Setup already done');
  const id = await createUser(db, body.name, body.username, body.password);
  await startSession(db, req, res, id);
  return { ok: true };
}, { auth: false });

route('POST', '/api/login', async ({ db, req, res, body }) => {
  const u = await db.one(`SELECT *, (locked_until IS NOT NULL AND locked_until > now()) AS locked FROM users WHERE lower(username)=lower($1)`, [String(body.username || '').trim()]);
  if (u && u.locked) throw new HttpError(429, `Too many wrong passwords. Try again in ${LOCK_MINUTES} minutes.`);
  if (!u || !checkPassword(String(body.password || ''), u.pass_hash)) {
    // Lock the account for a while after repeated wrong passwords.
    if (u) await db.query(`UPDATE users SET locked_until = CASE WHEN failed_logins + 1 >= $2 THEN now() + interval '${LOCK_MINUTES} minutes' ELSE NULL END,
      failed_logins = CASE WHEN failed_logins + 1 >= $2 THEN 0 ELSE failed_logins + 1 END WHERE id=$1`, [u.id, MAX_FAILED_LOGINS]);
    throw new HttpError(401, 'Wrong username or password');
  }
  await db.query(`UPDATE users SET failed_logins=0, locked_until=NULL WHERE id=$1`, [u.id]);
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

// Everything the dashboard and finance pages need, in one request.
route('GET', '/api/jobs', async ({ db }) => {
  const [jobs, counts, thumbs, suppliers, clients, waiting, users, lpos] = await Promise.all([
    db.query(`SELECT * FROM jobs ORDER BY updated_at DESC, id DESC`),
    db.query(`SELECT job_id, COUNT(*)::int n FROM files GROUP BY job_id`),
    // The best artwork that can be previewed (a PDF or an image) becomes the job's thumbnail:
    // final before print-ready before revised before original, newest first.
    db.query(`SELECT DISTINCT ON (job_id) job_id, id, ext FROM files
      WHERE kind = ANY($1) AND ext IN ('pdf','png','jpg','jpeg','webp','gif')
      ORDER BY job_id, array_position($1::text[], kind), id DESC`, [ARTWORK_KINDS]),
    supplierNames(db),
    clientNames(db),
    db.query(`SELECT s.job_id, s.stage, u.id AS user_id, u.name FROM stages s JOIN jobs j ON j.id=s.job_id JOIN users u ON u.id=s.assignee_id
      WHERE s.stage = LEAST(j.stage + 1, 8)`),
    db.query(`SELECT id, name FROM users ORDER BY id`),
    db.query(`SELECT DISTINCT job_id FROM files WHERE kind='LPO'`),
  ]);
  const lpoFiles = new Set(lpos.map((r) => r.job_id));
  const waitingOn = new Map(waiting.map((w) => [w.job_id, { id: w.user_id, name: w.name }]));
  const fileCounts = new Map(counts.map((r) => [r.job_id, r.n]));
  const thumbOf = new Map(thumbs.map((t) => [t.job_id, { id: t.id, ext: t.ext }]));
  const out = jobs.map((j) => ({ ...decorate(j), file_count: fileCounts.get(j.id) || 0, thumb: thumbOf.get(j.id) || null, waiting_on: waitingOn.get(j.id) || null, has_lpo: !!j.lpo_number || lpoFiles.has(j.id) }));
  return { jobs: out, summary: summarise(out), suppliers, clients, users };
});

// A small fingerprint of the data: the browser checks it every few seconds and refreshes the
// screen when the other partner changes something.
route('GET', '/api/version', async ({ db }) => {
  const r = await db.one(`SELECT (SELECT COALESCE(MAX(id),0) FROM activity)::int AS a, (SELECT COUNT(*) FROM jobs)::int AS j,
    (SELECT COALESCE(MAX(updated_at), now()) FROM jobs) AS u`);
  return { v: `${r.a}.${r.j}.${new Date(r.u).getTime()}` };
});

const clientNames = async (db) => (await db.query(
  `SELECT client, MAX(kra_pin) AS kra_pin, MAX(contact_name) AS contact_name, MAX(contact_phone) AS contact_phone, MAX(contact_email) AS contact_email
   FROM jobs GROUP BY client ORDER BY lower(client)`));

// Fields a job can hold, with how each is checked. Used for both new jobs and edits.
const JOB_FIELDS = {
  client: (v) => str(v, 'Billed company', { required: true, max: 200 }),
  kra_pin: (v) => kra(v),
  item: (v) => str(v, 'Job title', { required: true, max: 200 }),
  contact_name: (v) => str(v, 'Contact person', { max: 100 }),
  contact_phone: (v) => str(v, 'Phone', { max: 40 }),
  contact_email: (v) => email(v),
  supplier: (v) => str(v, 'Printer / supplier', { max: 100 }),
  description: (v) => str(v, 'Description', { max: 5000 }),
  qty: (v) => num(v, 'Quantity'),
  dimensions: (v) => str(v, 'Dimensions / specifications', { max: 1000 }),
  job_date: (v) => date(v, 'Date received'),
  expected_delivery: (v) => date(v, 'Expected delivery'),
  via: (v) => via(v),
  notes: (v) => str(v, 'Notes', { max: 5000 }),
  bq_ref: (v) => str(v, 'Before quote reference', { max: 100 }),
  bq_amount: (v) => num(v, 'Before quote amount'),
  bq_vat: (v) => num(v, 'Before quote VAT'),
  bq_date: (v) => date(v, 'Before quote date'),
  aq_ref: (v) => str(v, 'After quote reference', { max: 100 }),
  aq_amount: (v) => num(v, 'After quote amount'),
  aq_vat: (v) => num(v, 'After quote VAT'),
  aq_date: (v) => date(v, 'After quote date'),
  lpo_number: (v) => str(v, 'LPO number', { max: 100 }),
  lpo_date: (v) => date(v, 'LPO date'),
  lpo_amount: (v) => num(v, 'LPO amount'),
  print_start: (v) => date(v, 'Printing starts'),
  print_done: (v) => date(v, 'Printing done by'),
  delivered_on: (v) => date(v, 'Delivered on'),
  payment_terms: (v) => str(v, 'Payment terms', { max: 500 }),
  printer_paid_status: (v) => { const x = str(v, 'Printer payment', { max: 20 }); if (x && !PAID.includes(x)) bad(`Printer payment must be one of: ${PAID.join(', ')}`); return x; },
  printer_paid_amount: (v) => num(v, 'Amount paid to printer'),
  printer_paid_date: (v) => date(v, 'Date paid to printer'),
  no_after: (v) => (v === undefined ? undefined : v === true || v === 'true'),
  here: (v) => { if (v === undefined) return undefined; if (v === null || v === '') return null; const n = Number(v); if (!Number.isInteger(n) || n < 1 || n > 5) bad('Status must be 1 to 5'); return n; },
  delivery_note: (v) => str(v, 'Printing & delivery note', { max: 500 }),
  payment_note: (v) => str(v, 'Payment note', { max: 500 }),
  commission_fixed: (v) => num(v, 'Commission amount', { min: -1e12 }),
  commission_received_amount: (v) => num(v, 'Commission received'),
  commission_received_date: (v) => date(v, 'Commission received date'),
};
const LABELS = { client: 'billed company', kra_pin: 'KRA PIN', item: 'job title', contact_name: 'contact person', contact_phone: 'phone',
  contact_email: 'email', supplier: 'printer / supplier', description: 'description', qty: 'quantity', dimensions: 'specifications',
  job_date: 'date received', expected_delivery: 'expected delivery', via: 'how it came in', notes: 'notes',
  bq_ref: 'Before quote reference', bq_amount: 'Before quote amount', bq_vat: 'Before quote VAT', bq_date: 'Before quote date',
  aq_ref: 'After quote reference', aq_amount: 'After quote amount', aq_vat: 'After quote VAT', aq_date: 'After quote date',
  lpo_number: 'LPO number', lpo_date: 'LPO date', lpo_amount: 'LPO amount',
  print_start: 'printing start date', print_done: 'printing done by', delivered_on: 'delivered on', payment_terms: 'payment terms',
  printer_paid_status: 'payment to printer', printer_paid_amount: 'amount paid to printer', printer_paid_date: 'date paid to printer',
  delivery_note: 'printing & delivery note', payment_note: 'payment note',
  commission_fixed: 'agreed commission', commission_received_amount: 'commission received', commission_received_date: 'commission received date' };
const MONEY = new Set(['bq_amount', 'bq_vat', 'aq_amount', 'aq_vat', 'lpo_amount', 'printer_paid_amount', 'commission_fixed', 'commission_received_amount']);
const showVal = (k, v) => v == null ? '(blank)' : MONEY.has(k) ? fmtKsh(v) : String(v);
// How each change reads in the activity log.
function describe(k, v, old) {
  if (k === 'notes' || k === 'description') return `Edited ${LABELS[k]}`;
  if (k === 'here') return v == null ? 'Status update: back to automatic' : `Status update: ${['Quotes', 'LPO', 'Printing & delivery', 'Payments', 'Done'][v - 1]}`;
  if (k === 'no_after') return v ? 'No After quote: the job continues on the Before quote' : 'After quote needed again';
  if (k === 'delivery_note') return v ? `Delivery update: ${v}` : 'Cleared the printing & delivery note';
  if (k === 'payment_note') return v ? `Payment update: ${v}` : 'Cleared the payment note';
  if (k === 'commission_fixed' && v == null) return 'Commission set back to automatic (After minus Before)';
  if (k === 'commission_fixed') return `Commission adjusted ${old == null ? '' : `from ${fmtKsh(old)} `}to ${fmtKsh(v)}`;
  if (k === 'commission_received_amount') return v == null ? 'Cleared commission received' : `Commission received: ${fmtKsh(v)} in total`;
  if (k.startsWith('bq_') || k.startsWith('aq_')) return `Quotation updated: ${LABELS[k]} ${old == null ? 'set to' : 'changed to'} ${showVal(k, v)}`;
  if (k.startsWith('lpo_')) return `LPO details: ${LABELS[k]} set to ${showVal(k, v)}`;
  if (k === 'delivered_on') return v ? `Delivery confirmed: delivered on ${v}` : 'Cleared delivery date';
  if (k === 'printer_paid_status') return `Payment to printer: ${v ?? 'not set'}`;
  return `Set ${LABELS[k]} to ${showVal(k, v)}`;
}

// Billing guide rules: the company name and KRA PIN must come from the same row, and work for one
// camp is billed to that camp's company, never to "Soroi" / "Soroi Collection".
async function checkBilling(db, client, pin) {
  if (!client) return;
  if (/^soroi( collection)?$/i.test(client.trim())) {
    bad('Bill the camp\'s company, not "Soroi". For work for the whole collection, bill SOROI LIMITED.');
  }
  if (!pin) return;
  const byName = await db.one(`SELECT client, kra_pin FROM camps WHERE lower(client)=lower($1) LIMIT 1`, [client.trim()]);
  if (byName && byName.kra_pin && byName.kra_pin !== pin) bad(`${byName.client}'s KRA PIN is ${byName.kra_pin}, not ${pin}. The name and PIN must belong to the same company.`);
  const byPin = await db.one(`SELECT client FROM camps WHERE kra_pin=$1 LIMIT 1`, [pin]);
  if (byPin && byPin.client.toLowerCase() !== client.trim().toLowerCase()) bad(`KRA PIN ${pin} belongs to ${byPin.client}, not ${client}. The name and PIN must belong to the same company.`);
}
// {"camp name": qty} for the camps on one quotation.
function campQty(raw, names) {
  if (raw == null || raw === '') return null;
  let o = raw;
  if (typeof raw === 'string') { try { o = JSON.parse(raw); } catch { bad('Camp quantities are not readable'); } }
  if (typeof o !== 'object' || Array.isArray(o)) bad('Camp quantities are not readable');
  const out = {};
  for (const [k, v] of Object.entries(o)) {
    if (names && !names.includes(k)) continue;
    if (v === '' || v == null) continue;
    const n = Number(v); if (!Number.isFinite(n) || n < 0) bad(`Quantity for ${k} must be a number`);
    out[k] = n;
  }
  return Object.keys(out).length ? out : null;
}
const qtySum = (o) => (o ? Object.values(o).reduce((a, n) => a + n, 0) : null);

route('POST', '/api/jobs', async ({ db, user, body: b }) => {
  const vals = {};
  const forCamps = Array.isArray(b.camps) && b.camps.length > 0;
  for (const [k, parse] of Object.entries(JOB_FIELDS)) {
    if (forCamps && (k === 'client' || k === 'kra_pin')) continue; // these come from each camp
    const v = parse(b[k]); if (v !== undefined && v !== null) vals[k] = v;
  }
  if (!vals.via) vals.via = 'Sahil';
  if (!vals.job_date) vals.job_date = new Date().toISOString().slice(0, 10);
  if (!vals.item) bad('Job title is required');
  // One job for several camps: one job row per camp, or per billing company when camps share one invoice.
  const campIds = Array.isArray(b.camps) ? [...new Set(b.camps.map(Number).filter(Number.isInteger))] : [];
  let parts;
  if (campIds.length) {
    const camps = await db.query(`SELECT * FROM camps WHERE id = ANY($1) ORDER BY name`, [campIds]);
    if (camps.length !== campIds.length) bad('One of the chosen camps no longer exists');
    // Billing guide: one quotation per company. Camps of the same company share it.
    const qtyById = b.camp_qty && typeof b.camp_qty === 'object' ? b.camp_qty : {};
    const byCo = new Map();
    for (const c of camps) { const k = `${c.client}|${c.kra_pin}`; if (!byCo.has(k)) byCo.set(k, []); byCo.get(k).push(c); }
    parts = [...byCo.values()].map((cs) => {
      const q = campQty(Object.fromEntries(cs.map((c) => [c.name, qtyById[c.id] ?? qtyById[c.name]])));
      return { client: cs[0].client, kra_pin: cs[0].kra_pin, camp: cs.map((c) => c.name).join(', '), camp_qty: q ? JSON.stringify(q) : null, qty: qtySum(q) };
    });
  } else {
    // Every job must name the billed company and its KRA PIN.
    if (!vals.client) bad('Billed company is required');
    parts = [{ client: vals.client, kra_pin: kra(b.kra_pin, { required: true }), camp: null }];
    await checkBilling(db, parts[0].client, parts[0].kra_pin);
  }
  const ids = await db.tx(async (t) => {
    const made = [];
    for (const part of parts) {
      const row = { ...vals, client: part.client, kra_pin: part.kra_pin, camp: part.camp };
      if (part.camp_qty) { row.camp_qty = part.camp_qty; row.qty = part.qty; }
      if (!row.camp) delete row.camp;
      const keys = Object.keys(row);
      const { id } = (await t.query(`INSERT INTO jobs (${keys.join(', ')}, created_by) VALUES (${keys.map((_, i) => `$${i + 1}`).join(', ')}, $${keys.length + 1}) RETURNING id`,
        [...keys.map((k) => row[k]), user.id]))[0];
      await t.query(`INSERT INTO stages (job_id, stage, done, done_on, user_id) VALUES ($1, 1, true, $2, $3)`, [id, row.job_date, user.id]);
      await log(t, id, user.id, `Job created: ${row.item}${row.camp ? ` for ${row.camp}` : ''} (${row.client}, KRA ${row.kra_pin})`);
      made.push(id);
    }
    if (campIds.length) await t.query(`UPDATE jobs SET group_id=$1 WHERE id = ANY($2)`, [made[0], made]);
    return made;
  });
  return { id: ids[0], ids };
});

// Add camps to a job that already exists: each new camp (or billing company) gets its own linked job.
route('POST', '/api/jobs/:id/camps', async ({ db, user, params, body: b }) => {
  const job = await loadJob(db, params.id);
  const campIds = Array.isArray(b.camps) ? [...new Set(b.camps.map(Number).filter(Number.isInteger))] : [];
  if (!campIds.length) bad('Pick at least one camp');
  const camps = await db.query(`SELECT * FROM camps WHERE id = ANY($1) ORDER BY name`, [campIds]);
  if (camps.length !== campIds.length) bad('One of the chosen camps no longer exists');
  const combine = true; // billing guide: one quotation per company
  const qtyById = b.camp_qty && typeof b.camp_qty === 'object' ? b.camp_qty : {};
  const made = [];
  await db.tx(async (t) => {
    const groupId = job.group_id || job.id;
    if (!job.group_id) await t.query(`UPDATE jobs SET group_id=$1 WHERE id=$1`, [job.id]);
    const sibs = await t.query(`SELECT * FROM jobs WHERE group_id=$1`, [groupId]);
    const already = new Set(sibs.flatMap((x) => (x.camp ? x.camp.split(', ') : [])));
    const COPY = ['item', 'description', 'dimensions', 'qty', 'supplier', 'via', 'job_date', 'expected_delivery', 'notes'];
    for (const c of camps) {
      if (already.has(c.name)) continue;
      const same = combine && sibs.find((x) => x.client === c.client && (x.kra_pin || '') === (c.kra_pin || ''));
      if (same) {
        // Same company: the camp joins that invoice.
        const camp = same.camp ? `${same.camp}, ${c.name}` : c.name;
        const q = { ...(same.camp_qty ? JSON.parse(same.camp_qty) : {}) };
        if (qtyById[c.id] != null && qtyById[c.id] !== '') q[c.name] = Number(qtyById[c.id]);
        const qs = Object.keys(q).length ? JSON.stringify(q) : null;
        await t.query(`UPDATE jobs SET camp=$1, camp_qty=$2, qty=COALESCE($3, qty), updated_at=now() WHERE id=$4`, [camp, qs, qs ? qtySum(q) : null, same.id]);
        same.camp = camp; same.camp_qty = qs;
        await log(t, same.id, user.id, `Camp added to this invoice: ${c.name}`);
        continue;
      }
      const row = { ...Object.fromEntries(COPY.map((k) => [k, job[k]]).filter(([, v]) => v != null)), client: c.client, kra_pin: c.kra_pin, camp: c.name, group_id: groupId };
      if (qtyById[c.id] != null && qtyById[c.id] !== '') { row.camp_qty = JSON.stringify({ [c.name]: Number(qtyById[c.id]) }); row.qty = Number(qtyById[c.id]); }
      const keys = Object.keys(row);
      const { id } = (await t.query(`INSERT INTO jobs (${keys.join(', ')}, created_by) VALUES (${keys.map((_, i) => `$${i + 1}`).join(', ')}, $${keys.length + 1}) RETURNING id`,
        [...keys.map((k) => row[k]), user.id]))[0];
      await t.query(`INSERT INTO stages (job_id, stage, done, done_on, user_id) VALUES ($1, 1, true, $2, $3)`, [id, row.job_date || new Date().toISOString().slice(0, 10), user.id]);
      await log(t, id, user.id, `Job created: ${row.item} for ${c.name} (${c.client}, KRA ${c.kra_pin}), added to ${job.ref || 'job ' + job.id}`);
      sibs.push({ id, ...row });
      made.push(id);
    }
    await log(t, job.id, user.id, `Camps added: ${camps.map((c) => c.name).join(', ')}`);
  });
  return { ok: true, ids: made };
});

// ---------- camps ----------
const campBody = (b) => ({ name: str(b.name, 'Camp name', { max: 100, required: true }), client: str(b.client, 'Billed company', { max: 200, required: true }), kra_pin: kra(b.kra_pin, { required: true }) });
route('GET', '/api/camps', async ({ db }) => ({ camps: await db.query(`SELECT * FROM camps ORDER BY name`) }));
route('POST', '/api/camps', async ({ db, user, body }) => {
  const c = campBody(body);
  if (await db.one(`SELECT 1 AS x FROM camps WHERE lower(name)=lower($1)`, [c.name])) bad('There is already a camp with that name');
  const row = await db.one(`INSERT INTO camps (name, client, kra_pin) VALUES ($1,$2,$3) RETURNING id`, [c.name, c.client, c.kra_pin]);
  await log(db, null, user.id, `Added camp ${c.name} (${c.client})`);
  return { id: row.id };
});
route('PATCH', '/api/camps/:id', async ({ db, params, body }) => {
  const c = campBody(body);
  await db.query(`UPDATE camps SET name=$1, client=$2, kra_pin=$3 WHERE id=$4`, [c.name, c.client, c.kra_pin, params.id]);
  return { ok: true };
});
route('DELETE', '/api/camps/:id', async ({ db, params }) => { await db.query(`DELETE FROM camps WHERE id=$1`, [params.id]); return { ok: true }; });

route('GET', '/api/jobs/:id', async ({ db, params }) => {
  const job = await loadJob(db, params.id);
  const [quotes, activity, files, stages, suppliers, clients, users] = await Promise.all([
    db.query(`SELECT * FROM quotes WHERE job_id=$1 ORDER BY id`, [job.id]),
    db.query(`SELECT a.action, a.at, u.name AS user FROM activity a LEFT JOIN users u ON u.id=a.user_id
              WHERE a.job_id=$1 ORDER BY a.id DESC LIMIT 500`, [job.id]),
    db.query(`SELECT f.id, f.kind, f.name, f.ext, f.size, f.created_at, u.name AS user FROM files f
              LEFT JOIN users u ON u.id=f.uploaded_by WHERE f.job_id=$1 ORDER BY f.id DESC`, [job.id]),
    db.query(`SELECT s.stage, s.done, s.done_on, s.notes, s.updated_at, u.name AS user, s.assignee_id, a.name AS assignee FROM stages s
              LEFT JOIN users u ON u.id=s.user_id LEFT JOIN users a ON a.id=s.assignee_id WHERE s.job_id=$1 ORDER BY s.stage`, [job.id]),
    supplierNames(db),
    clientNames(db),
    db.query(`SELECT id, name FROM users ORDER BY id`),
  ]);
  // Other camps on the same job, and artwork shared between them.
  let group = [], sharedArt = [];
  if (job.group_id) {
    const sibs = (await db.query(`SELECT * FROM jobs WHERE group_id=$1 ORDER BY id`, [job.group_id]))
      .sort((x, y) => String(x.camp || '').localeCompare(String(y.camp || ''), 'en', { numeric: true }));
    const ids = sibs.map((x) => x.id);
    const lpo = new Set((await db.query(`SELECT DISTINCT job_id FROM files WHERE kind='LPO' AND job_id = ANY($1)`, [ids])).map((r) => r.job_id));
    group = sibs.map((x) => ({ ...decorate(x), has_lpo: !!x.lpo_number || lpo.has(x.id) }));
    sharedArt = await db.query(`SELECT f.id, f.kind, f.name, f.ext, f.size, f.created_at, f.job_id, u.name AS user FROM files f
      LEFT JOIN users u ON u.id=f.uploaded_by WHERE f.job_id = ANY($1) AND f.job_id<>$2 AND f.kind = ANY($3) ORDER BY f.id DESC`,
      [ids, job.id, ARTWORK_KINDS]);
  }
  return { job: decorate(job), quotes, activity, files, stages, suppliers, clients, users, group, shared_art: sharedArt };
});

route('PATCH', '/api/jobs/:id', async ({ db, user, params, body }) => {
  const job = await loadJob(db, params.id);
  const sets = [], vals = [], changes = [], keys = [];
  if ('client' in body || 'kra_pin' in body) {
    await checkBilling(db, 'client' in body ? body.client : job.client, 'kra_pin' in body ? kra(body.kra_pin) : job.kra_pin);
  }
  // Quantity per camp: also sets the job's total quantity.
  if ('camp_qty' in body) {
    const q = campQty(body.camp_qty, job.camp ? job.camp.split(', ') : null);
    const qs = q ? JSON.stringify(q) : null;
    if (qs !== job.camp_qty) {
      vals.push(qs); sets.push(`camp_qty=$${vals.length}`);
      if (q) { vals.push(qtySum(q)); sets.push(`qty=$${vals.length}`); }
      changes.push(q ? `Quantities per camp: ${Object.entries(q).map(([k, n]) => `${k}: ${n}`).join(', ')}` : 'Cleared quantities per camp');
      keys.push('camp_qty');
    }
  }
  for (const [k, parse] of Object.entries(JOB_FIELDS)) {
    if (!(k in body)) continue; // only touch fields that were sent
    const v = parse(body[k]);
    if (v === undefined || v === job[k]) continue;
    if (k === 'kra_pin' && v == null) bad('KRA PIN is required');
    vals.push(v); sets.push(`${k}=$${vals.length}`);
    changes.push(describe(k, v, job[k]));
    keys.push(k);
  }
  // Several quote fields saved together read as one line in the log.
  for (const [pre, label] of [['bq_', 'Before quote (printer)'], ['aq_', 'After quote (revised)']]) {
    const idx = keys.map((k, i) => k.startsWith(pre) ? i : -1).filter((i) => i >= 0);
    if (idx.length < 2) continue;
    const parts = idx.map((i) => `${LABELS[keys[i]].replace(/^(Before|After) quote /, '')} ${showVal(keys[i], vals[i])}`);
    changes[idx[0]] = `Quotation updated: ${label}: ${parts.join(', ')}`;
    for (const i of idx.slice(1)) changes[i] = null;
  }
  // A hand change to the commission needs a reason, which goes into the log.
  const reason = str(body.reason, 'Reason', { max: 300 });
  if ('commission_fixed' in body && sets.some((x) => x.startsWith('commission_fixed='))) {
    if (!reason && body.commission_fixed != null) bad('Please give a reason for changing the commission');
    const ci = keys.indexOf('commission_fixed');
    if (reason) changes[ci] += ` (reason: ${reason})`;
  }
  // A new quote total means the commission is worked out again from the quotes, unless a partner set it by hand.
  if (job.commission_fixed != null && !keys.includes('commission_fixed') && keys.some((k) => k === 'bq_amount' || k === 'aq_amount')) {
    const byHand = await db.query(`SELECT 1 FROM activity WHERE job_id=$1 AND user_id IS NOT NULL AND action LIKE 'Commission adjusted%' LIMIT 1`, [job.id]);
    if (!byHand.length) { sets.push('commission_fixed=NULL'); changes.push('Commission now worked out from the quotes (After minus Before)'); }
  }
  if (sets.length) {
    vals.push(job.id);
    await db.query(`UPDATE jobs SET ${sets.join(', ')}, updated_at=now() WHERE id=$${vals.length}`, vals);
    for (const c of changes) if (c) await log(db, job.id, user.id, c);
  }
  return { ok: true };
});

// Completed = filed away from the active list by hand (e.g. finished or cancelled).
route('POST', '/api/jobs/:id/complete', async ({ db, user, params, body }) => {
  const job = await loadJob(db, params.id);
  if (typeof body.completed !== 'boolean') bad('Say whether the job is completed');
  if (body.completed === (job.completed_at != null)) return { ok: true };
  await db.query(`UPDATE jobs SET completed_at=${body.completed ? 'now()' : 'NULL'}, updated_at=now() WHERE id=$1`, [job.id]);
  await log(db, job.id, user.id, body.completed ? 'Marked job as completed' : 'Moved back to active jobs');
  return { ok: true };
});

// Tick, untick or annotate one of the 8 stages. The job's current stage is the highest one done.
const STAGE_EVENTS = { 6: 'LPO issued', 7: 'Delivery confirmed', 8: 'Commission received' };
route('POST', '/api/jobs/:id/stages/:n', async ({ db, user, params, body }) => {
  const job = await loadJob(db, params.id);
  const n = params.n;
  if (!Number.isInteger(n) || n < 1 || n > 8) bad('Stage must be 1 to 8');
  const cur = await db.one(`SELECT * FROM stages WHERE job_id=$1 AND stage=$2`, [job.id, n]);
  const done = body.done === undefined ? (cur ? cur.done : false) : !!body.done;
  if (n === 1 && !done) bad('A job always starts as received');
  // "LPO issued" only counts when the LPO is actually there.
  if (n === 6 && done && !(cur && cur.done) && !job.lpo_number
    && !(await db.one(`SELECT 1 AS x FROM files WHERE job_id=$1 AND kind='LPO' LIMIT 1`, [job.id]))) {
    bad('Upload the LPO first (Quotes & payments, section 2). The step ticks itself once the LPO is there.');
  }
  let doneOn = body.done_on !== undefined ? date(body.done_on, 'Completion date') : cur ? cur.done_on : null;
  if (done && !doneOn) doneOn = new Date().toISOString().slice(0, 10);
  if (!done) doneOn = null;
  const notes = body.notes !== undefined ? str(body.notes, 'Notes', { max: 2000 }) : cur ? cur.notes : null;
  await db.tx(async (t) => {
    await t.query(`INSERT INTO stages (job_id, stage, done, done_on, notes, user_id, updated_at) VALUES ($1,$2,$3,$4,$5,$6, now())
      ON CONFLICT (job_id, stage) DO UPDATE SET done=$3, done_on=$4, notes=$5, user_id=$6, updated_at=now()`,
      [job.id, n, done, doneOn, notes ?? null, user.id]);
    const top = (await t.query(`SELECT COALESCE(MAX(stage),1)::int AS s FROM stages WHERE job_id=$1 AND done`, [job.id]))[0].s;
    const extra = [];
    const vals = [top];
    if (n === STAGE_RECEIVED && done) {
      const amt = num(body.commission_received_amount, 'Commission received');
      if (amt != null) { vals.push(amt); extra.push(`commission_received_amount=$${vals.length}`); }
      vals.push(doneOn); extra.push(`commission_received_date=COALESCE(commission_received_date, $${vals.length})`);
    }
    vals.push(job.id);
    await t.query(`UPDATE jobs SET stage=$1${extra.length ? ', ' + extra.join(', ') : ''}, ${top !== job.stage ? 'stage_changed_at=now(), ' : ''}updated_at=now() WHERE id=$${vals.length}`, vals);
    const name = `${n}. ${STAGES[n - 1]}`;
    if (!cur || cur.done !== done) {
      await log(t, job.id, user.id, done ? (STAGE_EVENTS[n] ? `${STAGE_EVENTS[n]} (stage ${name} done)` : `Status changed: ${name} done`) : `Status changed: ${name} reopened`);
    } else if ((cur.notes || null) !== (notes ?? null) || cur.done_on !== doneOn) {
      await log(t, job.id, user.id, `Updated stage ${name}${notes !== cur.notes ? ' notes' : ' date'}`);
    }
    if (top !== job.stage) await log(t, job.id, user.id, `Current stage: ${STAGES[top - 1]}`);
  });
  return { ok: true };
});

// Say who is handling a step, so both partners can see where each job is waiting.
route('POST', '/api/jobs/:id/stages/:n/assign', async ({ db, user, params, body }) => {
  const job = await loadJob(db, params.id);
  const n = params.n;
  if (!Number.isInteger(n) || n < 1 || n > 8) bad('Stage must be 1 to 8');
  let who = null;
  if (body.user_id != null && body.user_id !== '') {
    who = await db.one(`SELECT id, name FROM users WHERE id=$1`, [Number(body.user_id)]);
    if (!who) bad('That person does not exist');
  }
  await db.query(`INSERT INTO stages (job_id, stage, assignee_id) VALUES ($1,$2,$3)
    ON CONFLICT (job_id, stage) DO UPDATE SET assignee_id=$3`, [job.id, n, who ? who.id : null]);
  await db.query(`UPDATE jobs SET updated_at=now() WHERE id=$1`, [job.id]);
  await log(db, job.id, user.id, `${n}. ${STAGES[n - 1]}: ${who ? `assigned to ${who.name}` : 'no one assigned'}`);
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
  await log(db, job.id, user.id, `${kind.includes('artwork') || kind === 'Print-ready' || kind === 'Reference' ? 'Artwork uploaded' : kind.includes('quote') ? 'Quotation uploaded' : kind === 'LPO' ? 'LPO uploaded' : 'File uploaded'}: ${name} (${kind})`);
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
  files: await db.query(`SELECT f.id, f.kind, f.name, f.ext, f.size, f.created_at, f.job_id, j.client, j.kra_pin, j.item, j.supplier, u.name AS user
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
  await log(db, f.job_id, user.id, `Removed file: ${f.name} (${f.kind})`);
  return { ok: true };
});

// ---------- settings & people ----------
route('GET', '/api/settings', async ({ db }) => ({
  users: await db.query(`SELECT id, name, username, created_at FROM users ORDER BY id`),
}));

// Full backup of the data (not the attached files themselves) as one JSON download.
route('GET', '/api/backup', async ({ db, res }) => {
  const [jobs, stages, activity, files, quotes, users] = await Promise.all([
    db.query(`SELECT * FROM jobs ORDER BY id`), db.query(`SELECT * FROM stages ORDER BY job_id, stage`),
    db.query(`SELECT * FROM activity ORDER BY id`), db.query(`SELECT id, job_id, kind, name, ext, size, stored, uploaded_by, created_at FROM files ORDER BY id`),
    db.query(`SELECT * FROM quotes ORDER BY id`), db.query(`SELECT id, name, username, created_at FROM users ORDER BY id`),
  ]);
  const day = new Date().toISOString().slice(0, 10);
  res.setHeader('Content-Disposition', `attachment; filename="job-tracker-backup-${day}.json"`);
  return { exported_at: new Date().toISOString(), jobs, stages, activity, files, quotes, users };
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
