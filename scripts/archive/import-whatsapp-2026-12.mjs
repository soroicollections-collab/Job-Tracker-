// One-off import of jobs found in the WhatsApp chats with Sahil and Emma (Forecast Firm), 14 Nov – 3 Dec 2026.
// Quote amounts are the totals on the quotes as issued (VAT included). Anything uncertain is marked CHECK in the notes.
// Run with the server stopped:  node scripts/import-whatsapp-2026-12.mjs
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const db = new DatabaseSync(path.join(process.env.DATA_DIR || path.join(ROOT, 'data'), 'tracker.db'));
const MARK = 'Imported from WhatsApp chats (Sahil, Emma)';

const cols = new Set(db.prepare(`PRAGMA table_info(jobs)`).all().map((c) => c.name));
if (!cols.has('via') || !cols.has('job_date')) { console.error('Start the updated server once first so the database gets the new columns.'); process.exit(1); }
if (db.prepare(`SELECT 1 FROM activity WHERE action=?`).get(MARK)) { console.error('Already imported, nothing done.'); process.exit(1); }

const F = 'Forecast Firm';
const jobs = [
  { client: 'Soroi Blue Diani (Flora Holdings)', item: 'Tent cards "Soroi Gin", 350gsm art card', qty: 50, via: 'Sahil', date: '2026-11-14', stage: 5, since: '2026-11-30',
    quote: [F, 24684.80, 'EST-000677 (reissued to Flora 26 Nov). Signed approval 30 Nov'],
    notes: 'Waiting on LPO. Forecast supplier account form with procurement since 1 Dec.' },
  { client: 'Soroi Samburu Lodge (Novastro)', item: 'Tent cards, custom die-cut A6–A5', qty: 100, via: 'Sahil', date: '2026-11-16', stage: 5, since: '2026-11-30',
    quote: [F, 40600, 'QT-000692 (Novastro version). Signed approval 30 Nov'],
    notes: 'Waiting on LPO. Ignore the 38,000 QT-000692 billed to Flora, that was the mix-up fixed on 25 Nov.' },
  { client: 'Soroi Private Wing, Mara (Mara Bush Camp Ltd)', item: 'Mini bar menu, 350gsm art paper, matte laminated', qty: 20, via: 'Sahil', date: '2026-11-20', stage: 5, since: '2026-11-30',
    quote: [F, 1800, 'QT-000702. Signed approval 30 Nov'],
    notes: 'Waiting on LPO. Sahil chasing it.' },
  { client: 'Soroi Blue Diani (Flora Holdings)', item: 'Welcome cards A5, 300gsm', qty: 50, via: 'Sahil', date: '2026-11-14', stage: 7, since: '2026-11-21',
    quote: [F, 3248, 'EST-000678 line 1 (2,800 + VAT)'],
    notes: 'Delivered by Forecast 21 Nov. CHECK: no LPO seen in the chats. Get the LPO, or confirm if one was issued.' },
  { client: 'Soroi Blue Diani (Flora Holdings)', item: 'Food menus, sets of 7 A4 sheets', qty: 7, via: 'Sahil', date: '2026-11-14', stage: 2, since: '2026-11-16',
    quote: [F, 6820.80, 'EST-000678 line 2 (5,880 + VAT)'],
    notes: 'On hold since 16 Nov for menu corrections. Sample brought 19 Nov.' },
  { client: 'Soroi Samburu Lodge (Novastro)', item: 'Coasters, UV print on non-slip PU', qty: 300, via: 'Direct', date: '2026-11-20', stage: 4, since: '2026-11-26',
    notes: 'Direct with Emma, no commission. QT-000693 rev 2 was 1,000 pcs @100 = 116,000 incl. VAT; boss cut it to 300 on 26 Nov. Need revised quote + final artwork. Samples delivered 21 Nov.' },
  { client: 'Soroi Samburu Lodge (Novastro)', item: 'Notepads A5, 20 pages, glued on straw board', qty: 100, via: 'Direct', date: '2026-11-20', stage: 4, since: '2026-11-20',
    quote: [F, 11600, 'QT-000694 (not yet approved)'],
    notes: 'Direct with Emma, no commission. No front cover needed. Emma waiting on feedback; notepad sample still owed.' },
  { client: 'Soroi Blue Diani (Flora Holdings)', item: 'Festive menus, foldable A3, laminated', qty: 190, via: 'Sahil', date: '2026-12-02', stage: 4, since: '2026-12-02',
    quote: [F, 90828, 'QT-000716 (60 + 40 + 90 pcs)'],
    notes: 'Boss says 90K is too much (3 Dec). Asked for 40–50 pcs per property. Waiting on confirmation, then requote.' },
  { client: 'Soroi Amboseli (Laimara Ltd)', item: 'Festive menus', qty: null, via: 'Sahil', date: '2026-12-02', stage: 4, since: '2026-12-02',
    notes: 'Brief sent 2 Dec. Sahil using QT-000716 pricing as base. Qty likely ~50 (CHECK).' },
  { client: 'Soroi Luxury Migration Camp (Mara Bush Camp Ltd)', item: 'Festive menus', qty: null, via: 'Sahil', date: '2026-12-02', stage: 4, since: '2026-12-02',
    notes: 'Brief sent 2 Dec. Sahil using QT-000716 pricing as base. Qty likely ~50 (CHECK).' },
  { client: 'Soroi Collection staff (Soroi Ltd, CHECK)', item: 'Staff name tags, wood, UV-printed, dark stain', qty: 2000, via: 'Sahil', date: '2026-11-25', stage: 4, since: '2026-12-02',
    quote: ['Inscribe (Karen Gift Shop)', 858400, '370/pc × 2,000 + VAT (Sahil, 30 Nov)'],
    notes: 'CHECK client and whether this is a 10% job. Dark stain adds ~100/pc. 1,500 sample fee paid 27 Nov (deductible from order); 2nd sample free. Boss likes concept, wants darker.' },
  { client: 'Soroi Blue Diani (CHECK)', item: 'Branded T-shirts / uniforms', qty: null, via: 'Sahil', date: '2026-11-25', stage: 1, since: '2026-11-25',
    notes: 'Logo sent to Emma 25 Nov. Designs to finalise.' },
  { client: 'Soroi Ltd (CHECK)', item: 'Christmas basket tags, textured matte card', qty: 52, via: 'Sahil', date: '2026-12-01', stage: 2, since: '2026-12-01',
    notes: 'Qty is an estimate. Sahil sourcing card / 309gsm art paper.' },
  { client: 'Festive properties (CHECK)', item: 'Table cards / tags for festive tables', qty: null, via: 'Sahil', date: '2026-12-03', stage: 1, since: '2026-12-03',
    notes: 'Asked Sahil for a quote 3 Dec.' },
];

db.exec('BEGIN');
try {
  for (const j of jobs) {
    const ts = `${j.date} 09:00:00`;
    const id = Number(db.prepare(`INSERT INTO jobs (client, item, qty, stage, notes, via, job_date, created_at, updated_at, stage_changed_at)
      VALUES (?,?,?,?,?,?,?,?,?,?)`).run(j.client, j.item, j.qty, j.stage, j.notes, j.via, j.date, ts, ts, `${j.since} 09:00:00`).lastInsertRowid);
    if (j.quote) db.prepare(`INSERT INTO quotes (job_id, supplier, amount, notes, chosen, created_at) VALUES (?,?,?,?,1,?)`).run(id, j.quote[0], j.quote[1], j.quote[2], ts);
    db.prepare(`INSERT INTO activity (job_id, action) VALUES (?,?)`).run(id, MARK);
  }
  db.prepare(`INSERT INTO activity (job_id, action) VALUES (NULL, ?)`).run(MARK);
  db.exec('COMMIT');
  console.log(`Imported ${jobs.length} jobs.`);
} catch (e) { db.exec('ROLLBACK'); throw e; }
