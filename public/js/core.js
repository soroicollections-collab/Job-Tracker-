// Shared helpers for every screen: formatting, talking to the server, uploads, thumbnails, exports.
export const ctx = { STAGES: [], VIA: [], FILE_KINDS: [], VAT_RATE: 0.16, ME: null, route: () => {} };
export const $app = document.getElementById('app');

// ---------- formatting ----------
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const ksh = (n) => n == null ? '—' : (n < 0 ? '−' : '') + 'KSh ' + Math.round(Math.abs(n)).toLocaleString('en-KE');
export const kshPlain = (n) => n == null ? '' : Math.round(n * 100) / 100;
export const qtyFmt = (n) => n == null ? '' : Number(n).toLocaleString('en-KE');
export const todayISO = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const toDate = (s) => new Date(/[zZ]$|[+-]\d\d:?\d\d$/.test(s) ? s : String(s).replace(' ', 'T') + 'Z');
export const when = (s) => toDate(s).toLocaleString('en-KE', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
export const dayOf = (s) => { const d = toDate(s); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
export const fmtDate = (d) => d ? new Date(d + 'T00:00:00').toLocaleDateString('en-KE', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
export const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
export const fileSize = (b) => b < 1024 ? `${b} B` : b < 1048576 ? `${Math.round(b / 1024)} KB` : `${(b / 1048576).toFixed(1)} MB`;
export const jobDate = (j) => j.job_date || dayOf(j.created_at);
export const isCompleted = (j) => j.completed_at != null || j.stage >= 8;

// Every job is named by its title, the billed company and the company's KRA PIN.
export const kraText = (j) => j.kra_pin ? `KRA ${j.kra_pin}` : 'KRA PIN missing';
export const fullTitle = (j) => `${j.item}${j.camp ? ` · ${j.camp}` : ''} · ${j.client} · ${kraText(j)}`;
export const companyLine = (j) => `${esc(j.client)} <span class="kra">· ${j.kra_pin ? `KRA ${esc(j.kra_pin)}` : '<span class="kra-missing">KRA PIN missing</span>'}</span>`;

export const STATUS = {
  pipeline: { label: 'Coming later', cls: '' },
  owed: { label: 'Owed', cls: 'owed' },
  received: { label: 'Paid', cls: 'ok' },
  none: { label: 'No commission', cls: 'muted' },
};
export const statusText = (j) => j.completed_at != null && j.stage < 8 ? 'Completed' : `Step ${j.stage} · ${ctx.STAGES[j.stage - 1]}`;
export function progressBar(stage, done = false) {
  return `<div class="progress" title="Step ${stage} of 8">${ctx.STAGES.map((_, i) => `<span class="${i < stage ? 'on' : i === stage && !done ? 'cur' : ''}"></span>`).join('')}</div>`;
}
export const ICON = {
  search: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#8E8E93" stroke-width="2" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>',
  check: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5 10 17l9-10"/></svg>',
  art: '<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="m21 16-5-5-9 9"/></svg>',
  doc: '<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/></svg>',
};

// ---------- server ----------
export async function api(method, url, body) {
  const res = await fetch(url, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : {},
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && !url.endsWith('/login')) { ctx.ME = null; ctx.route(); throw new Error(data.error || 'Please log in'); }
  if (!res.ok) throw new Error(data.error || `Something went wrong (${res.status})`);
  return data;
}

let toastTimer;
export function toast(msg, isErr = false) {
  const t = document.getElementById('toast');
  t.textContent = msg; t.className = 'show' + (isErr ? ' err' : '');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.className = ''; }, isErr ? 4500 : 2200);
}

// Read a form into an object. Empty strings become null so fields can be cleared.
export function formData(form) {
  const o = {};
  for (const [k, v] of new FormData(form)) o[k] = typeof v === 'string' && v.trim() === '' ? null : v;
  return o;
}

// Delete buttons need a second click (no browser pop-ups).
export function armed(btn, action) {
  btn.addEventListener('click', async () => {
    if (!btn.classList.contains('armed')) {
      btn.classList.add('armed'); const old = btn.innerHTML; btn.textContent = 'Click again to confirm';
      setTimeout(() => { btn.classList.remove('armed'); btn.innerHTML = old; }, 3000);
      return;
    }
    await action();
  });
}
export async function guard(fn) { try { await fn(); } catch (e) { toast(e.message, true); } }

// Forms being typed into are "dirty": live updates then wait instead of wiping what you typed.
export const dirty = new Set();
export function trackDirty(form) {
  form.addEventListener('input', () => dirty.add(form));
  form.addEventListener('submit', () => dirty.delete(form));
}

// ---------- uploads ----------
export async function uploadFiles(jobId, kind, fileList) {
  const list = [...fileList];
  for (let i = 0; i < list.length; i++) {
    const f = list[i];
    if (f.size > 30 * 1024 * 1024) { toast(`${f.name} is too big (30 MB max)`, true); continue; }
    toast(list.length > 1 ? `Uploading ${i + 1} of ${list.length}…` : `Uploading ${f.name}…`);
    // 1) ask the server for a signed upload link, 2) send the file straight to storage, 3) record it on the job.
    const { key, upload } = await api('POST', `/api/jobs/${jobId}/files/start`, { name: f.name, size: f.size });
    const res = await fetch(upload.url, { method: upload.method, headers: upload.headers, body: f });
    if (!res.ok) { const d = await res.json().catch(() => ({})); throw new Error(d.error || d.message || `Upload of ${f.name} failed (${res.status})`); }
    await api('POST', `/api/jobs/${jobId}/files`, { key, name: f.name, kind });
  }
}
// Drag files onto an element.
export function dropZone(el, onFiles) {
  el.addEventListener('dragover', (e) => { e.preventDefault(); el.classList.add('drag-over'); });
  el.addEventListener('dragleave', () => el.classList.remove('drag-over'));
  el.addEventListener('drop', (e) => { e.preventDefault(); el.classList.remove('drag-over'); if (e.dataTransfer.files.length) onFiles(e.dataTransfer.files); });
}
export function pickFiles(onFiles, accept = '') {
  const inp = document.createElement('input');
  inp.type = 'file'; inp.multiple = true; if (accept) inp.accept = accept;
  inp.addEventListener('change', () => { if (inp.files.length) onFiles(inp.files); });
  inp.click();
}

// ---------- artwork thumbnails ----------
// PDFs are drawn in the browser with pdf.js (first page) and kept as a small JPEG in localStorage.
// Files never change once uploaded, so each thumbnail is made once.
const PDFJS = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38';
const THUMB_PX = 520;
const thumbMem = new Map();
let pdfjsLib;
const loadPdfjs = () => (pdfjsLib ??= import(`${PDFJS}/build/pdf.min.mjs`).then((m) => {
  m.GlobalWorkerOptions.workerSrc = `${PDFJS}/build/pdf.worker.min.mjs`; return m;
}));
const cachedThumb = (id) => { try { return localStorage.getItem(`thumb:${id}`); } catch { return null; } };
export const PREVIEWABLE = ['pdf', 'png', 'jpg', 'jpeg', 'webp', 'gif'];

async function renderThumb(id, ext) {
  const res = await fetch(`/api/files/${id}`);
  if (!res.ok) throw new Error(`Could not load file ${id}`);
  const blob = await res.blob();
  const canvas = document.createElement('canvas');
  const c2d = canvas.getContext('2d');
  if (ext === 'pdf') {
    const lib = await loadPdfjs();
    const doc = await lib.getDocument({ data: new Uint8Array(await blob.arrayBuffer()), cMapUrl: `${PDFJS}/cmaps/`, cMapPacked: true, standardFontDataUrl: `${PDFJS}/standard_fonts/` }).promise;
    try {
      const page = await doc.getPage(1);
      const base = page.getViewport({ scale: 1 });
      const vp = page.getViewport({ scale: THUMB_PX / Math.max(base.width, base.height) });
      canvas.width = Math.ceil(vp.width); canvas.height = Math.ceil(vp.height);
      c2d.fillStyle = '#fff'; c2d.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: c2d, viewport: vp }).promise;
    } finally { doc.destroy(); }
  } else {
    const bmp = await createImageBitmap(blob);
    const s = Math.min(1, THUMB_PX / Math.max(bmp.width, bmp.height));
    canvas.width = Math.round(bmp.width * s); canvas.height = Math.round(bmp.height * s);
    c2d.fillStyle = '#fff'; c2d.fillRect(0, 0, canvas.width, canvas.height);
    c2d.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  }
  const url = canvas.toDataURL('image/jpeg', 0.8);
  try { localStorage.setItem(`thumb:${id}`, url); } catch { /* storage full: memory only */ }
  return url;
}
const thumbQueue = []; let thumbBusy = 0;
function getThumb(id, ext) {
  const hit = cachedThumb(id);
  if (hit) return Promise.resolve(hit);
  if (!thumbMem.has(id)) thumbMem.set(id, new Promise((resolve, reject) => { thumbQueue.push({ id, ext, resolve, reject }); pumpThumbs(); }));
  return thumbMem.get(id);
}
function pumpThumbs() {
  while (thumbBusy < 2 && thumbQueue.length) {
    const t = thumbQueue.shift(); thumbBusy++;
    renderThumb(t.id, t.ext).then(t.resolve, (e) => { thumbMem.delete(t.id); t.reject(e); })
      .finally(() => { thumbBusy--; pumpThumbs(); });
  }
}
// The picture box: a placeholder without artwork; otherwise loads when scrolled into view.
export function thumbBox(thumb, alt, extra = '', emptyText = 'No artwork yet') {
  if (!thumb || !PREVIEWABLE.includes(thumb.ext)) {
    return `<div class="thumb empty">${thumb ? ICON.doc : ICON.art}<span>${thumb ? esc(String(thumb.ext).toUpperCase() + ' file') : emptyText}</span>${extra}</div>`;
  }
  const hit = cachedThumb(thumb.id);
  if (hit) return `<div class="thumb"><img src="${hit}" alt="${esc(alt)}">${extra}</div>`;
  return `<div class="thumb loading" data-thumb="${thumb.id}" data-ext="${esc(thumb.ext)}" data-alt="${esc(alt)}">${extra}</div>`;
}
let thumbObserver;
export function loadThumbs(root) {
  thumbObserver ??= new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      const el = e.target; thumbObserver.unobserve(el);
      getThumb(Number(el.dataset.thumb), el.dataset.ext)
        .then((url) => { el.classList.remove('loading'); el.insertAdjacentHTML('afterbegin', `<img src="${url}" alt="${esc(el.dataset.alt)}">`); })
        .catch(() => { el.classList.remove('loading'); el.classList.add('empty'); el.insertAdjacentHTML('afterbegin', `${ICON.doc}<span>No preview</span>`); });
    }
  }, { rootMargin: '300px' });
  root.querySelectorAll('[data-thumb]').forEach((el) => thumbObserver.observe(el));
}

// ---------- Excel export ----------
// Builds a real .xlsx file in the browser (a zip of a few XML files), so no extra library is needed.
const crcTable = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = (u8) => { let c = 0xFFFFFFFF; for (let i = 0; i < u8.length; i++) c = crcTable[(c ^ u8[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
function zip(files) {
  const enc = new TextEncoder(); const parts = []; const central = []; let offset = 0;
  for (const [name, text] of files) {
    const data = enc.encode(text); const nm = enc.encode(name); const crc = crc32(data);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true); local.setUint16(4, 20, true); local.setUint32(14, crc, true);
    local.setUint32(18, data.length, true); local.setUint32(22, data.length, true); local.setUint16(26, nm.length, true);
    parts.push(new Uint8Array(local.buffer), nm, data);
    const cen = new DataView(new ArrayBuffer(46));
    cen.setUint32(0, 0x02014b50, true); cen.setUint16(4, 20, true); cen.setUint16(6, 20, true); cen.setUint32(16, crc, true);
    cen.setUint32(20, data.length, true); cen.setUint32(24, data.length, true); cen.setUint16(28, nm.length, true); cen.setUint32(42, offset, true);
    central.push(new Uint8Array(cen.buffer), nm);
    offset += 30 + nm.length + data.length;
  }
  const cenSize = central.reduce((a, b) => a + b.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
  end.setUint32(12, cenSize, true); end.setUint32(16, offset, true);
  return new Blob([...parts, ...central, new Uint8Array(end.buffer)], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}
const xmlEsc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
const colName = (i) => { let s = ''; i++; while (i) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; };
// sheets: [{ name, rows: [[...]], money: [colIndex...] }]. First row is the header (bold).
export function downloadXlsx(filename, sheets) {
  const sheetXml = (sh) => {
    const rows = sh.rows.map((r, ri) => `<row r="${ri + 1}">${r.map((v, ci) => {
      const ref = `${colName(ci)}${ri + 1}`;
      if (v == null || v === '') return '';
      const style = ri === 0 ? ' s="1"' : (sh.money || []).includes(ci) ? ' s="2"' : '';
      if (typeof v === 'number' && Number.isFinite(v)) return `<c r="${ref}"${style}><v>${v}</v></c>`;
      return `<c r="${ref}" t="inlineStr"${style}><is><t xml:space="preserve">${xmlEsc(v)}</t></is></c>`;
    }).join('')}</row>`).join('');
    const widths = (sh.rows[0] || []).map((_, ci) => Math.min(60, Math.max(10, ...sh.rows.map((r) => String(r[ci] ?? '').length + 2))));
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols><sheetData>${rows}</sheetData></worksheet>`;
  };
  const files = [
    ['[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`],
    ['_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ['xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets.map((s, i) => `<sheet name="${xmlEsc(s.name.slice(0, 31))}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`],
    ['xl/_rels/workbook.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`],
    ['xl/styles.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="1"><numFmt numFmtId="164" formatCode="#,##0"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`],
    ...sheets.map((s, i) => [`xl/worksheets/sheet${i + 1}.xml`, sheetXml(s)]),
  ];
  const a = document.createElement('a');
  a.href = URL.createObjectURL(zip(files)); a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

// The standard job table used by every export.
export function jobRows(jobs) {
  const head = ['Ref', 'Job title', 'Billed company', 'KRA PIN', 'Contact', 'Phone', 'Email', 'Printer / supplier', 'Date received', 'Expected delivery',
    'Status', 'Quantity', 'Specifications', 'Delivered on', 'Printer payment', 'Before quote (printer)', 'After quote (revised)', 'Difference', 'Agreed commission', 'Commission received', 'Outstanding', 'Payment status', 'LPO number'];
  const rows = jobs.map((j) => [j.ref, j.item, j.client, j.kra_pin || '', j.contact_name || '', j.contact_phone || '', j.contact_email || '', j.supplier || '',
    jobDate(j), j.expected_delivery || '', statusText(j), j.qty ?? '', j.dimensions || '', j.delivered_on || '', j.printer_paid_status || 'Not paid',
    j.commission.before, j.commission.after, j.commission.difference, j.commission.expected, j.commission.received, j.commission.outstanding,
    STATUS[j.commission.status].label, j.lpo_number || '']);
  return { rows: [head, ...rows], money: [15, 16, 17, 18, 19, 20] };
}

// ---------- PDF export ----------
// Fills a hidden print-only area and opens the browser's print dialog, where "Save as PDF" is offered.
export function printHtml(title, html) {
  const el = document.getElementById('print');
  el.innerHTML = `<div class="p-brand">Soud</div>${html}<div class="p-foot">Printed ${when(new Date().toISOString())} by ${esc(ctx.ME?.name || '')}</div>`;
  const old = document.title; document.title = title;
  window.print();
  setTimeout(() => { document.title = old; }, 500);
}

// ---------- who is handling a step ----------
// A small highlighted name tag on a step. Either partner can switch it; it shows where a job is waiting.
export function whoPill(n, assigneeId, users, prefix = '') {
  const cur = users.find((u) => u.id === assigneeId);
  return `<label class="who-pill ${cur ? (cur.id === ctx.ME?.id ? 'me' : 'set') : ''}" title="Who is handling this step">
    <span class="sr-only">Who is handling step ${n}</span>
    <select data-assign="${n}">
      <option value="">${prefix}Unassigned</option>
      ${users.map((u) => `<option value="${u.id}" ${u.id === assigneeId ? 'selected' : ''}>${prefix}${esc(u.name)}</option>`).join('')}
    </select></label>`;
}
export function wireWhoPills(root, jobId, after) {
  root.querySelectorAll('select[data-assign]').forEach((sel) => sel.addEventListener('change', () => guard(async () => {
    sel.disabled = true;
    await api('POST', `/api/jobs/${jobId}/stages/${sel.dataset.assign}/assign`, { user_id: sel.value || null });
    toast(sel.value ? `Assigned to ${sel.selectedOptions[0].textContent.replace(/^With /, '')}` : 'Unassigned');
    await after();
  })));
}
export const waitingTag = (j) => isCompleted(j) ? '' : j.waiting_on
  ? `<span class="who-tag ${j.waiting_on.id === ctx.ME?.id ? 'me' : ''}">With ${esc(j.waiting_on.name)}</span>`
  : '<span class="who-tag none">Unassigned</span>';

// ---------- reading the total off a quote ----------
// PDFs: the text is read with pdf.js. Images (photos/scans): read with OCR (tesseract.js, loaded only when needed).
// Then the line that says "Grand total" / "Total amount" / "Total" (not sub-total or VAT) gives the amount.
const AMOUNT = /(?<![\d.,])(\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)(?![\d%])/g;
const RULES = [
  [3, /grand\s*total|total\s*(amount\s*)?(due|payable)|amount\s*(due|payable)|balance\s*due|total\s*(incl|inclusive|kes|ksh)/i],
  [2, /total\s*amount|net\s*total|total\s*cost|total\s*price|invoice\s*total|quote\s*total/i],
  [1, /\btotal\b/i],
];
const SKIP = /sub\s*-?\s*total|total\s*(vat|tax|discount|qty|quantity|items?|units?|pages?)\b|vat\s*total|tax\s*total/i;
const numsIn = (line) => [...line.replace(/(?:KES|KSHS?|Ksh?s?\.?)\s*/gi, ' ').matchAll(AMOUNT)].map((m) => Number(m[1].replace(/,/g, ''))).filter((n) => n > 0 && n < 1e10);
export function findTotal(text) {
  const lines = text.split(/\n+/).map((l) => l.trim()).filter(Boolean);
  let best = null;
  lines.forEach((line, i) => {
    if (SKIP.test(line) && !RULES[0][1].test(line)) return;
    const rule = RULES.find(([, re]) => re.test(line));
    if (!rule) return;
    let nums = numsIn(line.slice(line.search(rule[1])));
    if (!nums.length && lines[i + 1]) nums = numsIn(lines[i + 1]);
    if (!nums.length) return;
    const value = nums[nums.length - 1];
    if (!best || rule[0] > best.rank || (rule[0] === best.rank && value >= best.value)) best = { rank: rule[0], value, line };
  });
  return best;
}
async function pdfText(file) {
  const lib = await loadPdfjs();
  const doc = await lib.getDocument({ data: new Uint8Array(await file.arrayBuffer()), cMapUrl: `${PDFJS}/cmaps/`, cMapPacked: true, standardFontDataUrl: `${PDFJS}/standard_fonts/` }).promise;
  const out = [];
  try {
    for (let n = 1; n <= Math.min(doc.numPages, 10); n++) {
      const { items } = await (await doc.getPage(n)).getTextContent();
      // Rebuild lines: items on the same height belong together, read left to right.
      const rows = [];
      for (const it of items) {
        if (!it.str.trim()) continue;
        const y = it.transform[5], x = it.transform[4];
        let r = rows.find((row) => Math.abs(row.y - y) < 3);
        if (!r) rows.push(r = { y, parts: [] });
        r.parts.push({ x, s: it.str });
      }
      rows.sort((a, b) => b.y - a.y);
      for (const r of rows) out.push(r.parts.sort((a, b) => a.x - b.x).map((p) => p.s).join('  '));
    }
  } finally { doc.destroy(); }
  return out.join('\n');
}
let tesseract;
async function imageText(file) {
  tesseract ??= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js';
    s.onload = () => resolve(window.Tesseract); s.onerror = () => reject(new Error('Could not load the text reader'));
    document.head.appendChild(s);
  });
  const T = await tesseract;
  // Never leave the form waiting: give up after 90 seconds.
  const timeout = new Promise((_, reject) => setTimeout(() => reject(new Error('Reading took too long')), 90000));
  const { data } = await Promise.race([T.recognize(file, 'eng'), timeout]);
  return data.text;
}
export async function detectTotal(file) {
  const ext = (file.name.split('.').pop() || '').toLowerCase();
  const text = ext === 'pdf' || file.type === 'application/pdf' ? await pdfText(file)
    : file.type.startsWith('image/') ? await imageText(file) : '';
  return text ? findTotal(text) : null;
}

// ---------- pop-up preview ----------
// Clicking any file link opens it in a pop-up on the same page instead of a new tab.
// Images show as they are; PDFs are drawn page by page with pdf.js; other files offer a download.
let previewOpen = null;
function closePreview() { previewOpen?.remove(); previewOpen = null; document.body.classList.remove('no-scroll'); }
export async function openPreview(href, name = 'File') {
  closePreview();
  const base = href.split('?')[0];
  const box = document.createElement('div');
  box.className = 'pv-backdrop';
  box.innerHTML = `<div class="pv" role="dialog" aria-modal="true" aria-label="${esc(name)}">
      <div class="pv-head"><div class="pv-name" title="${esc(name)}">${esc(name)}</div>
        <a class="btn sm" href="${base}?download=1">Download</a>
        <button type="button" class="sm pv-close" aria-label="Close">✕</button></div>
      <div class="pv-body"><div class="pv-msg">Loading…</div></div></div>`;
  document.body.appendChild(box); document.body.classList.add('no-scroll');
  previewOpen = box;
  box.addEventListener('click', (e) => { if (e.target === box || e.target.closest('.pv-close')) closePreview(); });
  const body = box.querySelector('.pv-body');
  try {
    const res = await fetch(base);
    if (!res.ok) throw new Error('load');
    const blob = await res.blob();
    if (previewOpen !== box) return;
    const head = new Uint8Array(await blob.slice(0, 5).arrayBuffer());
    const isPdf = blob.type === 'application/pdf' || String.fromCharCode(...head) === '%PDF-';
    if (blob.type.startsWith('image/') && !blob.type.includes('tiff')) {
      const url = URL.createObjectURL(blob);
      body.innerHTML = `<img class="pv-img" src="${url}" alt="${esc(name)}">`;
    } else if (isPdf) {
      const lib = await loadPdfjs();
      const doc = await lib.getDocument({ data: new Uint8Array(await blob.arrayBuffer()), cMapUrl: `${PDFJS}/cmaps/`, cMapPacked: true, standardFontDataUrl: `${PDFJS}/standard_fonts/` }).promise;
      body.innerHTML = '';
      const width = Math.min(body.clientWidth - 24, 1100);
      const pages = Math.min(doc.numPages, 30);
      for (let n = 1; n <= pages && previewOpen === box; n++) {
        const page = await doc.getPage(n);
        const base1 = page.getViewport({ scale: 1 });
        const ratio = window.devicePixelRatio || 1;
        const vp = page.getViewport({ scale: (width / base1.width) * ratio });
        const cv = document.createElement('canvas');
        cv.width = Math.ceil(vp.width); cv.height = Math.ceil(vp.height);
        cv.style.width = `${Math.round(vp.width / ratio)}px`;
        cv.className = 'pv-page';
        body.appendChild(cv);
        await page.render({ canvasContext: cv.getContext('2d'), viewport: vp }).promise;
      }
      if (doc.numPages > pages) body.insertAdjacentHTML('beforeend', `<div class="pv-msg">Showing the first ${pages} of ${doc.numPages} pages. Download to see the rest.</div>`);
      doc.destroy();
    } else {
      body.innerHTML = `<div class="pv-msg">This type of file can't be shown here.<br><br><a class="btn primary" href="${base}?download=1">Download it</a></div>`;
    }
  } catch {
    if (previewOpen === box) body.innerHTML = `<div class="pv-msg">Could not show this file.<br><br><a class="btn primary" href="${base}?download=1">Download it</a></div>`;
  }
}
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && previewOpen) closePreview(); });
document.addEventListener('click', (e) => {
  const a = e.target.closest('a[href^="/api/files/"]');
  if (!a || a.href.includes('download') || e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
  e.preventDefault();
  const holder = a.closest('.fc, .file-box, .art-panel, .lt, tr, li');
  const name = a.dataset.name || holder?.querySelector('.fc-name, .name, #art-name')?.textContent?.trim() || a.getAttribute('title') || a.textContent.trim() || 'File';
  openPreview(a.getAttribute('href'), name);
});

// ---------- where a job is now ----------
// The four sections of the Quotes page, in order. The first one not finished is where the job is.
export const SECTIONS = ['Quotes', 'LPO', 'Printing & delivery', 'Payments'];
export function whereNow(j) {
  // Set by hand with "Status update".
  if (j.here >= 1 && j.here <= 4) return { n: j.here, label: SECTIONS[j.here - 1], manual: true };
  if (j.here === 5) return { n: 0, label: 'Done', manual: true };
  const c = j.commission || {};
  if (j.completed_at || j.stage >= 8 || c.status === 'received') return { n: 0, label: 'Done' };
  // Quotes are done once both are in (or "No after quote" was pressed), or once an LPO has come in anyway.
  if ((c.before == null || c.after == null) && !j.has_lpo) return { n: 1, label: SECTIONS[0] };
  if (j.stage < 6 || (j.has_lpo === false && j.stage < 7)) return { n: 2, label: SECTIONS[1] };
  if (j.stage < 7) return { n: 3, label: SECTIONS[2] };
  if (!(c.expected > 0)) return { n: 0, label: 'Done' };
  return { n: 4, label: SECTIONS[3] };
}
export const nowChip = (j) => { const w = whereNow(j); return w.n ? `<span class="now-chip">Now: ${esc(w.label)}</span>` : '<span class="now-chip done">Done</span>'; };
