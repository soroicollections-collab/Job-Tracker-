// One-off: attach the quote, approval and artwork PDFs from the WhatsApp exports (Sahil, Emma) to their jobs.
// Copies files into the tracker's file store; the originals in Downloads are left alone.
// Run while the tracker is running (it creates the files folder):  node scripts/attach-whatsapp-files-2026-12.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA_DIR = process.env.DATA_DIR || path.join(ROOT, 'data');
const FILES_DIR = path.join(DATA_DIR, 'files');
const db = new DatabaseSync(path.join(DATA_DIR, 'tracker.db'));
const MARK = 'Attached files from WhatsApp chats (Sahil, Emma)';
if (db.prepare(`SELECT 1 FROM activity WHERE action=?`).get(MARK)) { console.error('Already done, nothing changed.'); process.exit(1); }
if (!fs.existsSync(FILES_DIR)) { console.error('Start the tracker once first.'); process.exit(1); }

const SAHIL = path.join(os.homedir(), 'Downloads', 'WhatsApp Chat - Sahil');
const EMMA = path.join(os.homedir(), 'Downloads', 'WhatsApp Chat - Emma Forecast Printing');
// [job id, kind, folder, exported file name, name to show (optional)]
const LIST = [
  [1, 'Quote', EMMA, '00000170-EST-000677 (1).pdf', 'EST-000677 Soroi Gin tent cards (Flora).pdf'],
  [1, 'Quote', SAHIL, '00007767-FORECAST FIRM.pdf', 'EST-000677 signed approval 30 Nov.pdf'],
  [1, 'Artwork', EMMA, '00000157-Diani-Table-Tent-A5.pdf'],
  [2, 'Quote', EMMA, '00000167-QT-000692.pdf', 'QT-000692 Samburu tent cards (Novastro).pdf'],
  [2, 'Quote', SAHIL, '00007768-FORECAST FIRM.pdf', 'QT-000692 signed approval 30 Nov.pdf'],
  [2, 'Artwork', SAHIL, '00007534-Samburu Water Tent Card - PRINT READY.pdf', 'Samburu Water Tent Card - PRINT READY (fixed by Sahil).pdf'],
  [3, 'Quote', SAHIL, '00007647-QT-000702.pdf', 'QT-000702 Private Wing mini bar menu.pdf'],
  [3, 'Quote', SAHIL, '00007769-FORECAST FIRM.pdf', 'QT-000702 signed approval 30 Nov.pdf'],
  [3, 'Artwork', SAHIL, '00007606-pw-minibar-menu.pdf'],
  [4, 'Quote', SAHIL, '00007526-EST-000678.pdf', 'EST-000678 welcome cards + food menus.pdf'],
  [4, 'Artwork', EMMA, '00000016-diani-welcome-card-poem-print-bleed.pdf'],
  [4, 'Artwork', EMMA, '00000008-1-welcome-sticker-ARTWORK-120x72mm.pdf'],
  [4, 'Other', EMMA, '00000007-0-PRINT BRIEF - Soroi Blue Welcome Card Sticker.pdf'],
  [5, 'Quote', SAHIL, '00007526-EST-000678.pdf', 'EST-000678 welcome cards + food menus.pdf'],
  [5, 'Artwork', SAHIL, '00007456-Soroi-Blue-Diani-Food-Menu-Print.pdf'],
  [5, 'Other', SAHIL, '00007458-Soroi-Blue-Diani-Food-Menu-Print-Brief.pdf'],
  [6, 'Quote', EMMA, '00000166-QT-000693 (2).pdf', 'QT-000693 coasters (1,000 pcs, before cut to 300).pdf'],
  [6, 'Artwork', EMMA, '00000024-1-coaster-FRONT-90mm-round-3mm-bleed.pdf'],
  [7, 'Quote', EMMA, '00000141-QT-000694.pdf', 'QT-000694 Samburu notepads.pdf'],
  [7, 'Artwork', EMMA, '00000023-4-notepad-A5-3mm-bleed.pdf'],
  [8, 'Quote', SAHIL, '00007963-QT-000716 (2).pdf', 'QT-000716 Soroi Blue festive menus.pdf'],
  [8, 'Other', SAHIL, '00007929-Soroi Blue Diani - quote brief.pdf'],
  [8, 'Artwork', SAHIL, '00007930-Soroi Blue Diani - Festive Brunch (buffet).pdf'],
  [8, 'Artwork', SAHIL, '00007931-Soroi Blue Diani - Festive Dinner (buffet).pdf'],
  [8, 'Artwork', SAHIL, '00007932-Soroi Blue Diani - Festive Dinner (plated).pdf'],
  [8, 'Artwork', SAHIL, '00007933-Soroi Blue Diani - Festive Eve Dinner (buffet).pdf'],
  [8, 'Artwork', SAHIL, '00007934-Soroi Blue Diani - Festive Eve Dinner (plated).pdf'],
  [8, 'Artwork', SAHIL, '00007935-Soroi Blue Diani - Festive Lunch (plated).pdf'],
  [9, 'Other', SAHIL, '00007927-Soroi Amboseli - quote brief.pdf'],
  [9, 'Artwork', SAHIL, '00007925-Soroi Amboseli - Festive Eve Dinner (buffet).pdf'],
  [9, 'Artwork', SAHIL, '00007926-Soroi Amboseli - Festive Lunch (plated).pdf'],
  [10, 'Other', SAHIL, '00007939-Soroi Luxury Migration Camp - quote brief.pdf'],
  [10, 'Artwork', SAHIL, '00007937-Soroi Luxury Migration Camp - Festive Dinner (plated).pdf'],
  [10, 'Artwork', SAHIL, '00007938-Soroi Luxury Migration Camp - Festive Lunch (plated).pdf'],
  [11, 'Artwork', SAHIL, '00007743-0-BUILD BRIEF - Staff Name Tag Holder.pdf'],
];

const missing = LIST.filter(([, , dir, f]) => !fs.existsSync(path.join(dir, f)));
if (missing.length) { console.error('Missing files:\n' + missing.map((m) => '  ' + m[3]).join('\n')); process.exit(1); }
const jobIds = new Set(db.prepare('SELECT id FROM jobs').all().map((r) => r.id));

const copied = [];
db.exec('BEGIN');
try {
  for (const [jobId, kind, dir, file, label] of LIST) {
    if (!jobIds.has(jobId)) { console.warn(`Skipped (job ${jobId} no longer exists): ${file}`); continue; }
    const name = label || file.replace(/^\d+-/, ''); // drop WhatsApp's number prefix
    const ext = path.extname(name).slice(1).toLowerCase();
    const stored = crypto.randomBytes(16).toString('hex') + '.' + ext;
    fs.copyFileSync(path.join(dir, file), path.join(FILES_DIR, stored));
    copied.push(stored);
    const size = fs.statSync(path.join(FILES_DIR, stored)).size;
    db.prepare(`INSERT INTO files (job_id, kind, name, ext, size, stored) VALUES (?,?,?,?,?,?)`).run(jobId, kind, name, ext, size, stored);
    db.prepare(`INSERT INTO activity (job_id, action) VALUES (?,?)`).run(jobId, `Attached ${kind.toLowerCase()}: ${name} (from WhatsApp)`);
  }
  db.prepare(`INSERT INTO activity (job_id, action) VALUES (NULL, ?)`).run(MARK);
  db.exec('COMMIT');
  console.log(`Attached ${copied.length} files.`);
} catch (e) {
  db.exec('ROLLBACK');
  for (const s of copied) fs.rmSync(path.join(FILES_DIR, s), { force: true });
  throw e;
}
