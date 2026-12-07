// Job Tracker frontend: plain JS, hash routing, talks to /api.
// Design goal: anyone can open it and see, for each job, what happens next and what it earns.
const $app = document.getElementById('app');
let STAGES = [];
let VIA = [];
let ME = null;
// The jobs page remembers how you last viewed it.
let listState = Object.assign({ tab: 'current', q: '', group: 'step', supplier: 'all', via: 'all' },
  JSON.parse(localStorage.getItem('jobsView') || '{}'), { q: '' });
if (!['current', 'ready', 'owed'].includes(listState.tab)) listState.tab = 'current'; // tabs from older versions
const saveView = () => localStorage.setItem('jobsView', JSON.stringify({ ...listState, q: '' }));

// What to do at each step, in plain words. `done` is the label for the button that finishes the step.
const NEXT = {
  1: { todo: 'Design the artwork and send it to the client.', done: 'Artwork sent' },
  2: { todo: 'Wait for the client to approve the artwork.', done: 'Client approved the artwork' },
  3: { todo: 'Ask the supplier for a quote.', done: 'Quote requested' },
  4: { todo: "Get the client to approve the supplier's quote.", done: 'Client approved the quote' },
  5: { todo: 'Get the LPO (purchase order) from the client.', done: 'LPO received' },
  6: { todo: 'The supplier prints and delivers the job.', done: 'Job delivered' },
  7: { todo: 'Collect your commission from the supplier.', done: 'Commission paid' },
  8: { todo: 'All done.', done: null },
};
function nextStep(job) {
  const c = job.commission;
  if (job.stage === 4 && c.base == null) return { ...NEXT[4], todo: "Add the supplier's quote, then get the client to approve it." };
  if (job.stage === 7 && c.status === 'none') return { todo: 'Delivered. This is a direct job, so there is no commission to collect.', done: 'Close the job' };
  if (job.stage === 8 && c.status === 'none') return { todo: 'Finished.', done: null };
  return NEXT[job.stage];
}

// ---------- utilities ----------
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ksh = (n) => n == null ? '—' : 'KSh ' + Math.round(n).toLocaleString('en-KE');
const pct = (r) => r == null ? '' : `${+(r * 100).toFixed(4)}%`;
const qtyFmt = (n) => n == null ? '' : Number(n).toLocaleString('en-KE');
const today = () => new Date().toISOString().slice(0, 10);
// Timestamps arrive as ISO strings (older ones as "YYYY-MM-DD HH:MM:SS" in UTC).
const toDate = (s) => new Date(/[zZ]$|[+-]\d\d:?\d\d$/.test(s) ? s : String(s).replace(' ', 'T') + 'Z');
const when = (s) => toDate(s).toLocaleString('en-KE', { dateStyle: 'medium', timeStyle: 'short' });
const dayOf = (s) => { const d = toDate(s); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const fmtDate = (d) => d ? new Date(d + 'T00:00:00').toLocaleDateString('en-KE', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const STATUS = {
  pipeline: { label: 'Coming later', cls: 'pipeline' },
  owed: { label: 'Owed to you', cls: 'owed' },
  received: { label: 'Paid', cls: 'received' },
  none: { label: 'No commission', cls: 'none' },
};
const VIA_TEXT = { Sahil: 'Through Sahil (earns 10% commission)', Direct: 'Direct, I deal with the supplier myself (no commission)' };
const VIA_SHORT = { Sahil: 'Via Sahil', Direct: 'Direct' };
// Each supplier gets its own colour so jobs are easy to tell apart at a glance.
const PALETTE = [['#e0ecff', '#1d4ed8'], ['#fde8d7', '#b45309'], ['#e3f6e8', '#047857'], ['#f3e8ff', '#7e22ce'], ['#fde2e7', '#be123c'], ['#e0f7f6', '#0f766e'], ['#fef3c7', '#92400e']];
function supplierChip(name) {
  if (!name) return '<span class="chip-tag empty">No supplier yet</span>';
  let h = 0; for (const ch of name.toLowerCase()) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const [bg, fg] = PALETTE[h % PALETTE.length];
  return `<span class="chip-tag" style="background:${bg};color:${fg}">🏭 ${esc(name)}</span>`;
}
const viaChip = (v) => v ? `<span class="chip-tag via-${v.toLowerCase()}">${v === 'Sahil' ? '🤝 ' : '👤 '}${VIA_SHORT[v] || esc(v)}</span>` : '';
const supplierInput = (cur, suppliers, attrs = '') => `<input name="supplier" list="supplier-list" value="${esc(cur ?? '')}" placeholder="e.g. Forecast Firm" autocomplete="off" ${attrs}>
  <datalist id="supplier-list">${suppliers.map((s) => `<option value="${esc(s)}">`).join('')}</datalist>`;
const viaSelect = (cur) => `<select name="via">${VIA.map((v) => `<option value="${v}" ${v === cur ? 'selected' : ''}>${esc(VIA_TEXT[v] || v)}</option>`).join('')}</select>`;

function progressBar(stage) {
  return `<div class="progress" title="Step ${stage} of 8">${STAGES.map((_, i) => `<span class="${i < stage ? 'on' : ''}"></span>`).join('')}</div>`;
}

async function api(method, url, body) {
  const res = await fetch(url, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : {},
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && !url.endsWith('/login')) { ME = null; route(); throw new Error(data.error || 'Please log in'); }
  if (!res.ok) throw new Error(data.error || `Something went wrong (${res.status})`);
  return data;
}

let toastTimer;
function toast(msg, isErr = false) {
  const t = document.getElementById('toast');
  t.textContent = msg; t.className = 'show' + (isErr ? ' err' : '');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.className = ''; }, isErr ? 4000 : 2200);
}

// Read a form into an object. Empty strings become null so fields can be cleared.
function formData(form) {
  const o = {};
  for (const [k, v] of new FormData(form)) o[k] = typeof v === 'string' && v.trim() === '' ? null : v;
  return o;
}

// Delete buttons need a second click (avoids browser confirm dialogs).
function armed(btn, action) {
  btn.addEventListener('click', async () => {
    if (!btn.classList.contains('armed')) {
      btn.classList.add('armed'); const old = btn.textContent; btn.textContent = 'Click again to confirm';
      setTimeout(() => { btn.classList.remove('armed'); btn.textContent = old; }, 3000);
      return;
    }
    await action();
  });
}

async function guard(fn) { try { await fn(); } catch (e) { toast(e.message, true); } }

// ---------- files ----------
const FILE_KINDS = [
  { kind: 'Quote', label: 'Quotes', icon: '🧾' },
  { kind: 'LPO', label: 'LPOs', icon: '📑' },
  { kind: 'Artwork', label: 'Artwork', icon: '🎨' },
  { kind: 'Other', label: 'Other', icon: '📎' },
];
const kindIcon = (k) => (FILE_KINDS.find((f) => f.kind === k) || FILE_KINDS[3]).icon;
const fileSize = (b) => b < 1024 ? `${b} B` : b < 1048576 ? `${Math.round(b / 1024)} KB` : `${(b / 1048576).toFixed(1)} MB`;
const fileLink = (f) => `<a class="file-link" href="/api/files/${f.id}" target="_blank" rel="noopener">${kindIcon(f.kind)} ${esc(f.name)}</a>`;
// The kind of file you're most likely adding at this step.
const likelyKind = (stage) => stage <= 3 ? 'Artwork' : stage <= 5 ? 'Quote' : 'LPO';

async function uploadFiles(jobId, kind, fileList) {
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

// ---------- artwork thumbnails ----------
// Artwork is mostly PDFs, so the first page is drawn in the browser with pdf.js and kept as a small
// JPEG in localStorage. Files never change once uploaded, so a thumbnail is made once per file.
const PDFJS = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38';
const THUMB_PX = 480;
const thumbMem = new Map();
let pdfjsLib;
const loadPdfjs = () => (pdfjsLib ??= import(`${PDFJS}/build/pdf.min.mjs`).then((m) => {
  m.GlobalWorkerOptions.workerSrc = `${PDFJS}/build/pdf.worker.min.mjs`; return m;
}));
const cachedThumb = (id) => { try { return localStorage.getItem(`thumb:${id}`); } catch { return null; } };

async function renderThumb(id, ext) {
  const res = await fetch(`/api/files/${id}`);
  if (!res.ok) throw new Error(`Could not load file ${id}`);
  const blob = await res.blob();
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (ext === 'pdf') {
    const lib = await loadPdfjs();
    const doc = await lib.getDocument({ data: new Uint8Array(await blob.arrayBuffer()), cMapUrl: `${PDFJS}/cmaps/`, cMapPacked: true, standardFontDataUrl: `${PDFJS}/standard_fonts/` }).promise;
    try {
      const page = await doc.getPage(1);
      const base = page.getViewport({ scale: 1 });
      const vp = page.getViewport({ scale: THUMB_PX / Math.max(base.width, base.height) });
      canvas.width = Math.ceil(vp.width); canvas.height = Math.ceil(vp.height);
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport: vp }).promise;
    } finally { doc.destroy(); }
  } else {
    const bmp = await createImageBitmap(blob);
    const s = Math.min(1, THUMB_PX / Math.max(bmp.width, bmp.height));
    canvas.width = Math.round(bmp.width * s); canvas.height = Math.round(bmp.height * s);
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  }
  const url = canvas.toDataURL('image/jpeg', 0.8);
  try { localStorage.setItem(`thumb:${id}`, url); } catch { /* storage full: keep it in memory only */ }
  return url;
}

// Two at a time, so a long list doesn't download everything at once.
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

// The thumbnail box. Without artwork it shows a placeholder; otherwise the picture loads when scrolled into view.
function thumbBox(thumb, alt) {
  if (!thumb) return '<div class="thumb empty"><span>🎨</span><small>No artwork yet</small></div>';
  const hit = cachedThumb(thumb.id);
  if (hit) return `<div class="thumb"><img src="${hit}" alt="${esc(alt)}"></div>`;
  return `<div class="thumb loading" data-thumb="${thumb.id}" data-ext="${esc(thumb.ext)}" data-alt="${esc(alt)}"></div>`;
}
let thumbObserver;
function loadThumbs(root) {
  thumbObserver ??= new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      const el = e.target; thumbObserver.unobserve(el);
      getThumb(Number(el.dataset.thumb), el.dataset.ext)
        .then((url) => { el.classList.remove('loading'); el.innerHTML = `<img src="${url}" alt="${el.dataset.alt}">`; })
        .catch(() => { el.classList.remove('loading'); el.classList.add('empty'); el.innerHTML = '<span>📄</span><small>No preview</small>'; });
    }
  }, { rootMargin: '300px' });
  root.querySelectorAll('[data-thumb]').forEach((el) => thumbObserver.observe(el));
}

// ---------- routing ----------
window.addEventListener('hashchange', route);
document.getElementById('logout').addEventListener('click', async () => { await api('POST', '/api/logout', {}); ME = null; location.hash = '#/'; route(); });

async function route() {
  if (!ME) {
    const s = await api('GET', '/api/session');
    STAGES = s.stages; VIA = s.via || [];
    if (!s.user) return s.needsSetup ? viewSetup() : viewLogin();
    ME = s.user;
  }
  document.querySelector('.topbar').hidden = false;
  document.getElementById('who-name').textContent = ME.name;
  const h = location.hash || '#/';
  const nav = h.startsWith('#/settings') ? 'settings' : h.startsWith('#/files') ? 'files' : h.startsWith('#/completed') ? 'completed' : 'jobs';
  document.querySelectorAll('[data-nav]').forEach((a) => a.classList.toggle('active', a.dataset.nav === nav));
  window.scrollTo(0, 0);
  let m;
  try {
    if (h === '#/new') return await viewNewJob();
    if ((m = h.match(/^#\/job\/(\d+)$/))) return await viewJob(Number(m[1]));
    if (h === '#/settings') return await viewSettings();
    if (h === '#/files') return await viewFiles();
    if (h === '#/completed') return await viewCompleted();
    return await viewJobs();
  } catch (e) { $app.innerHTML = `<p class="error pad">${esc(e.message)}</p>`; }
}

// ---------- auth views ----------
function authShell(title, intro, fields, button) {
  document.querySelector('.topbar').hidden = true;
  $app.innerHTML = `
    <form class="card auth stack" id="authform">
      <div><h1>${title}</h1><p class="muted">${intro}</p></div>
      ${fields}
      <p class="error" id="autherr"></p>
      <button class="primary big" type="submit">${button}</button>
    </form>`;
  return document.getElementById('authform');
}

function viewLogin() {
  const f = authShell('Job Tracker', 'Log in to see your jobs.',
    `<label>Username<input name="username" autocomplete="username" required></label>
     <label>Password<input name="password" type="password" autocomplete="current-password" required></label>`, 'Log in');
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    try { await api('POST', '/api/login', formData(f)); ME = null; route(); }
    catch (err) { document.getElementById('autherr').textContent = err.message; }
  });
}

function viewSetup() {
  const f = authShell('Welcome', 'Create your account. You can add your partners later in Settings.',
    `<label>Your name<input name="name" required></label>
     <label>Username<input name="username" autocomplete="username" required></label>
     <label>Password <span class="hint">(at least 8 characters)</span><input name="password" type="password" autocomplete="new-password" minlength="8" required></label>`, 'Create account');
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    try { await api('POST', '/api/setup', formData(f)); ME = null; route(); }
    catch (err) { document.getElementById('autherr').textContent = err.message; }
  });
}

// ---------- jobs list ----------
// Ways to group the job list. key = what to group on, title = the heading, order = how groups are sorted.
const lastIfEmpty = (a, b) => (a === '') - (b === '') || String(a).localeCompare(String(b));
const GROUPS = {
  step: { label: 'Step', key: (j) => j.stage, order: (a, b) => b - a,
    title: (k) => `<span class="step-no">Step ${k} of 8</span> ${esc(STAGES[k - 1])}` },
  supplier: { label: 'Supplier', key: (j) => j.commission.supplier || '', order: lastIfEmpty,
    title: (k) => k ? supplierChip(k) : '<span class="chip-tag empty">No supplier yet</span>' },
  client: { label: 'Client', key: (j) => j.client, order: lastIfEmpty, title: (k) => esc(k) },
  via: { label: 'Sahil / Direct', key: (j) => j.via || '', order: (a, b) => ['Sahil', 'Direct', ''].indexOf(a) - ['Sahil', 'Direct', ''].indexOf(b),
    title: (k) => k === 'Sahil' ? '🤝 Through Sahil <span class="hint">(earns commission)</span>' : k === 'Direct' ? '👤 Direct <span class="hint">(no commission)</span>' : 'Not set' },
};
async function viewJobs() {
  const { jobs, summary, suppliers } = await api('GET', '/api/jobs');
  const usedSuppliers = [...new Set(jobs.map((j) => j.commission.supplier).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const completedCount = jobs.filter(isCompleted).length;
  const tabs = [
    { id: 'current', label: 'Current jobs', test: (j) => !isCompleted(j) },
    { id: 'ready', label: 'Ready to complete', test: (j) => !isCompleted(j) && isReady(j) },
    // Owed money is never hidden: completed jobs still show here until the commission is paid.
    { id: 'owed', label: 'Owed to you', test: (j) => j.commission.status === 'owed' },
  ];

  $app.innerHTML = `
    <div class="stack">
      <div class="row">
        <h1>Your jobs</h1>
        <span class="spacer"></span>
        <a class="btn primary big" href="#/new">+ Add a job</a>
      </div>

      <div class="money">
        <div class="money-card owed">
          <div class="money-label">Owed to you</div>
          <div class="money-value">${ksh(summary.owed)}</div>
          <div class="money-help">The client has issued the LPO but the supplier hasn't paid you yet · ${plural(summary.owed_count, 'job')}</div>
        </div>
        <div class="money-card received">
          <div class="money-label">Paid to you</div>
          <div class="money-value">${ksh(summary.received)}</div>
          <div class="money-help">Commission already received · ${plural(summary.received_count, 'job')}</div>
        </div>
        <div class="money-card pipeline">
          <div class="money-label">Coming later</div>
          <div class="money-value">${ksh(summary.pipeline)}</div>
          <div class="money-help">You'll be owed this once the LPOs come in · ${plural(summary.pipeline_count, 'job')}${summary.pipeline_unpriced ? `, ${summary.pipeline_unpriced} without a price yet` : ''}</div>
        </div>
      </div>

      <div class="row toolbar">
        <div class="tabs" role="tablist">
          ${tabs.map((t) => `<button role="tab" class="tab ${listState.tab === t.id ? 'on' : ''}" data-tab="${t.id}">${t.label} <span class="n">${jobs.filter(t.test).length}</span></button>`).join('')}
        </div>
        <span class="spacer"></span>
        <input class="search" type="search" id="q" placeholder="Search jobs…" value="${esc(listState.q)}">
      </div>
      <details class="filters" ${listState.supplier !== 'all' || listState.via !== 'all' ? 'open' : ''}>
        <summary>Sort and filter <span class="hint" id="filter-hint">grouped by ${GROUPS[listState.group]?.label.toLowerCase() || 'step'}${listState.supplier !== 'all' || listState.via !== 'all' ? ' · filters on' : ''}</span></summary>
      <div class="row toolbar">
        <span class="toolbar-label">Show by</span>
        <div class="tabs small-tabs">
          ${Object.entries(GROUPS).map(([k, g]) => `<button class="tab ${listState.group === k ? 'on' : ''}" data-group="${k}">${g.label}</button>`).join('')}
        </div>
        <span class="spacer"></span>
        <select id="f-supplier" class="filter">
          <option value="all">All suppliers</option>
          ${usedSuppliers.map((s) => `<option value="${esc(s)}" ${listState.supplier === s ? 'selected' : ''}>${esc(s)}</option>`).join('')}
          <option value="__none" ${listState.supplier === '__none' ? 'selected' : ''}>No supplier yet</option>
        </select>
        <select id="f-via" class="filter">
          <option value="all">Sahil and direct</option>
          <option value="Sahil" ${listState.via === 'Sahil' ? 'selected' : ''}>Only via Sahil</option>
          <option value="Direct" ${listState.via === 'Direct' ? 'selected' : ''}>Only direct</option>
        </select>
      </div>
      </details>
      <div id="joblist"></div>
      ${completedCount ? `<a class="completed-link" href="#/completed">📁 ${plural(completedCount, 'completed job')}. See your history →</a>` : ''}
    </div>`;

  const render = () => {
    const tab = tabs.find((t) => t.id === listState.tab) || tabs[0];
    const q = listState.q.trim().toLowerCase();
    const rows = jobs.filter(tab.test)
      .filter((j) => listState.supplier === 'all' || (listState.supplier === '__none' ? !j.commission.supplier : j.commission.supplier === listState.supplier))
      .filter((j) => listState.via === 'all' || j.via === listState.via)
      .filter((j) => !q || [j.ref, j.client, j.item, j.via, j.commission.supplier, j.lpo_number, j.notes].some((v) => v && String(v).toLowerCase().includes(q)));
    const el = document.getElementById('joblist');
    if (!rows.length) {
      el.innerHTML = `<div class="empty">${jobs.length === 0 ? 'No jobs yet. Click <b>+ Add a job</b> to add your first one.'
        : tab.id === 'ready' ? 'Nothing to file away. Jobs show up here once they reach the last step.'
        : q || listState.supplier !== 'all' || listState.via !== 'all' ? 'No jobs match.' : 'No jobs here.'}</div>`;
      return;
    }
    const g = GROUPS[listState.group] || GROUPS.step;
    const keys = [...new Set(rows.map(g.key))].sort(g.order);
    el.innerHTML = keys.map((k) => {
      // Inside a group: furthest along first (closest to getting paid), then oldest first.
      const group = rows.filter((j) => g.key(j) === k)
        .sort((a, b) => b.stage - a.stage || (a.job_date || '').localeCompare(b.job_date || ''));
      const earn = group.reduce((t, j) => t + (['pipeline', 'owed'].includes(j.commission.status) ? j.commission.expected || 0 : 0), 0);
      return `<section class="group">
        <h2 class="group-title">${g.title(k)} <span class="muted">· ${plural(group.length, 'job')}${earn ? ` · ${ksh(earn)} commission to come` : ''}</span></h2>
        <div class="cards">${group.map(jobCard).join('')}</div>
      </section>`;
    }).join('');
    loadThumbs(el);
    const filtered = listState.supplier !== 'all' || listState.via !== 'all';
    document.getElementById('filter-hint').textContent = `grouped by ${g.label.toLowerCase()}${filtered ? ' · filters on' : ''}`;
  };
  cardEvents(document.getElementById('joblist'));

  document.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => {
    listState.tab = b.dataset.tab; saveView();
    document.querySelectorAll('[data-tab]').forEach((x) => x.classList.toggle('on', x === b));
    render();
  }));
  document.querySelectorAll('[data-group]').forEach((b) => b.addEventListener('click', () => {
    listState.group = b.dataset.group; saveView();
    document.querySelectorAll('[data-group]').forEach((x) => x.classList.toggle('on', x === b));
    render();
  }));
  document.getElementById('f-supplier').addEventListener('change', (e) => { listState.supplier = e.target.value; saveView(); render(); });
  document.getElementById('f-via').addEventListener('change', (e) => { listState.via = e.target.value; saveView(); render(); });
  document.getElementById('q').addEventListener('input', (e) => { listState.q = e.target.value; render(); });
  render();
}

// ---------- completed jobs ----------
const isCompleted = (j) => j.completed_at != null;
// A job is ready to file away once it has reached the last step.
const isReady = (j) => j.stage === 8;
async function setCompleted(id, completed) {
  await api('POST', `/api/jobs/${id}/complete`, { completed });
  toast(completed ? 'Done ✓ Moved to Completed' : 'Moved back to current jobs');
}
// Shared by the jobs list and the Completed page: "More info", and the move buttons on cards.
function cardEvents(list) {
  list.addEventListener('click', (e) => {
    const mv = e.target.closest('[data-complete]');
    if (mv) {
      mv.disabled = true;
      return guard(async () => { await setCompleted(Number(mv.dataset.complete), mv.dataset.to === '1'); route(); })
        .finally(() => { mv.disabled = false; });
    }
    const btn = e.target.closest('[data-toggle]');
    if (!btn) return;
    const id = Number(btn.dataset.toggle);
    const open = !expanded.has(id);
    open ? expanded.add(id) : expanded.delete(id);
    const card = btn.closest('.jcard');
    card.classList.toggle('open', open);
    card.querySelector('.jcard-more').hidden = !open;
    btn.setAttribute('aria-expanded', open);
    btn.querySelector('.label').textContent = open ? 'Less info' : 'More info';
  });
}

async function viewCompleted() {
  const { jobs } = await api('GET', '/api/jobs');
  const done = jobs.filter(isCompleted).sort((a, b) => toDate(b.completed_at) - toDate(a.completed_at));
  const paid = done.reduce((t, j) => t + (j.commission.status === 'received' ? j.commission.received || 0 : 0), 0);
  const stillOwed = done.filter((j) => j.commission.status === 'owed');
  let q = '';
  $app.innerHTML = `
    <div class="stack">
      <div class="row">
        <div>
          <h1>Completed jobs</h1>
          <p class="muted" style="margin:4px 0 0">Your history. Jobs you've filed away from the main list, newest first. Open any job to see everything about it.</p>
        </div>
        <span class="spacer"></span>
        <input class="search" type="search" id="cq" placeholder="Search completed jobs…">
      </div>
      ${done.length ? `<div class="hint">${plural(done.length, 'job')} · ${ksh(paid)} commission received${stillOwed.length ? ` · <b>${ksh(stillOwed.reduce((t, j) => t + (j.commission.expected || 0), 0))} still owed on ${plural(stillOwed.length, 'job')}</b>` : ''}</div>` : ''}
      <div id="donelist"></div>
    </div>`;
  const render = () => {
    const s = q.trim().toLowerCase();
    const rows = done.filter((j) => !s || [j.ref, j.client, j.item, j.via, j.commission.supplier, j.lpo_number, j.notes].some((v) => v && String(v).toLowerCase().includes(s)));
    const el = document.getElementById('donelist');
    if (!rows.length) {
      el.innerHTML = `<div class="empty">${done.length ? 'No completed jobs match.' : 'No completed jobs yet. When a job is finished, open it and click <b>✓ Mark job as done</b>. It will be kept here.'}</div>`;
      return;
    }
    // Grouped by the month the job was completed.
    const month = (j) => toDate(j.completed_at).toLocaleDateString('en-KE', { month: 'long', year: 'numeric' });
    const months = [...new Set(rows.map(month))];
    el.innerHTML = months.map((m) => {
      const group = rows.filter((j) => month(j) === m);
      return `<section class="group">
        <h2 class="group-title">${esc(m)} <span class="muted">· ${plural(group.length, 'job')}</span></h2>
        <div class="cards">${group.map(jobCard).join('')}</div>
      </section>`;
    }).join('');
    loadThumbs(el);
  };
  cardEvents(document.getElementById('donelist'));
  document.getElementById('cq').addEventListener('input', (e) => { q = e.target.value; render(); });
  render();
}

const expanded = new Set();
function jobCard(j) {
  const c = j.commission;
  const st = STATUS[c.status];
  const open = expanded.has(j.id);
  const done = j.stage === 8;
  const filed = isCompleted(j);
  let money;
  if (c.status === 'none') money = '<span class="muted">No commission (direct job)</span>';
  else if (c.expected == null) money = '<span class="muted">No price yet. Add a quote</span>';
  else money = `<b>${ksh(c.status === 'received' ? c.received : c.expected)}</b> <span class="pill ${st.cls}">${st.label}</span>`;
  const facts = [
    ['Supplier', supplierChip(c.supplier)],
    ['How', viaChip(j.via) || '<span class="muted">Not set</span>'],
    ['Quantity', j.qty != null ? `${qtyFmt(j.qty)} pcs` : '<span class="muted">Not set</span>'],
    ['Came in', j.job_date ? fmtDate(j.job_date) : '<span class="muted">Not set</span>'],
    ['Commission', money],
    ['LPO', j.lpo_number ? esc(j.lpo_number) : '<span class="muted">Not yet</span>'],
    ['Files', j.file_count ? plural(j.file_count, 'file') : '<span class="muted">None</span>'],
  ];
  if (filed) facts.push(['Completed', fmtDate(dayOf(j.completed_at))]);
  return `<article class="jcard ${open ? 'open' : ''} ${done ? 'finished' : ''}">
    <a class="jcard-thumb" href="#/job/${j.id}" title="Open ${esc(j.item)}">
      ${thumbBox(j.thumb, j.item)}
      ${c.status === 'owed' ? '<span class="thumb-badge owed">Owed to you</span>' : filed ? '<span class="thumb-badge done">📁 Completed</span>' : done ? '<span class="thumb-badge done">✓ Finished</span>' : ''}
    </a>
    <div class="jcard-body">
      <a class="jcard-title" href="#/job/${j.id}">${esc(j.item)}</a>
      <div class="jcard-client">${esc(j.client)}</div>
      <div class="jcard-step">
        ${progressBar(j.stage)}
        <div class="step-text"><b>Step ${j.stage} of 8</b> · ${esc(STAGES[j.stage - 1])}${c.warnings.length ? ' <span class="warn-dot" title="Needs attention">⚠</span>' : ''}</div>
      </div>
      ${!filed && isReady(j) ? `<button class="small primary move-btn" type="button" data-complete="${j.id}" data-to="1">✓ Mark as done</button>` : ''}
      <button class="jcard-toggle" type="button" data-toggle="${j.id}" aria-expanded="${open}"><span class="label">${open ? 'Less info' : 'More info'}</span> <span class="chev">▾</span></button>
    </div>
    <div class="jcard-more" ${open ? '' : 'hidden'}>
      <div class="next"><b>${done ? 'Status' : 'Next'}:</b> ${esc(nextStep(j).todo)}</div>
      ${c.warnings.map((w) => `<div class="warn">⚠ ${esc(w)}</div>`).join('')}
      <dl class="facts">${facts.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>
      ${j.notes ? `<div class="jcard-notes">${esc(j.notes)}</div>` : ''}
      <div class="row">
        <a class="btn primary small" href="#/job/${j.id}">Open job →</a>
        ${filed ? `<button class="small" type="button" data-complete="${j.id}" data-to="0">↩ Move back to current jobs</button>`
          : isReady(j) ? '' : `<button class="small" type="button" data-complete="${j.id}" data-to="1">✓ Mark as done</button>`}
      </div>
    </div>
  </article>`;
}

// ---------- new job ----------
async function viewNewJob() {
  const { suppliers } = await api('GET', '/api/jobs');
  $app.innerHTML = `
    <div class="stack narrow">
      <a href="#/" class="back">← Back to jobs</a>
      <form class="card stack" id="newjob">
        <h1>Add a job</h1>
        <label>Who is the job for? <span class="hint">the client</span><input name="client" required autofocus placeholder="e.g. Soroi Blue Diani (Flora Holdings)"></label>
        <label>What is being made?<input name="item" required placeholder="e.g. A5 tent cards"></label>
        <div class="fields">
          <label>How many?<input name="qty" type="number" min="0" step="any"></label>
          <label>Date the job came in<input name="job_date" type="date" value="${today()}"></label>
        </div>
        <label>How is it being done?${viaSelect('Sahil')}</label>
        <div class="fields">
          <label>Supplier <span class="hint">who prints it (leave empty if not chosen yet)</span>${supplierInput('', suppliers)}</label>
          <label>Quote total (KSh) <span class="hint">optional</span><input name="quote_amount" type="number" min="0" step="any"></label>
        </div>
        <label>Notes <span class="hint">(optional)</span><textarea name="notes" placeholder="Anything worth remembering"></textarea></label>
        <p class="error" id="err"></p>
        <div class="row"><button class="primary big" type="submit">Add job</button><a href="#/">Cancel</a></div>
      </form>
    </div>`;
  const f = document.getElementById('newjob');
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    try { const { id } = await api('POST', '/api/jobs', formData(f)); toast('Job added'); location.hash = `#/job/${id}`; }
    catch (err) { document.getElementById('err').textContent = err.message; }
  });
}

// ---------- job page ----------
async function viewJob(id) {
  const { job, quotes, activity, files, global_rate, suppliers } = await api('GET', `/api/jobs/${id}`);
  const c = job.commission;
  const st = STATUS[c.status];
  const step = nextStep(job);
  const reload = () => viewJob(id);
  const v = (x) => esc(x ?? '');
  // Newest artwork that can be previewed (files come newest first).
  const art = files.find((f) => f.kind === 'Artwork' && ['pdf', 'png', 'jpg', 'jpeg', 'webp', 'gif'].includes(f.ext));

  // One sentence explaining the commission.
  let explain;
  const normalRate = job.via === 'Direct' ? 0 : global_rate;
  if (c.status === 'none') explain = job.via === 'Direct' && c.mode === 'rate' && !c.rate_is_override
    ? "This is a direct job, so you don't earn commission on it. You can still add some below." : 'Commission is set to zero for this job.';
  else if (c.mode === 'rate' && c.base == null) explain = "Add the supplier's quote below and your commission will appear here.";
  else {
    explain = c.mode === 'fixed' ? 'An exact amount agreed for this job.'
      : `${pct(c.rate)} of ${ksh(c.base)}, ${c.basis === 'LPO' ? 'the LPO amount' : "the supplier's quote"}.`;
    if (c.status === 'pipeline') explain += " You'll be owed this once the client issues the LPO.";
    if (c.status === 'owed') explain += ' The LPO is in, so the supplier owes you this.';
    if (c.status === 'received') explain = `Paid ✓ ${ksh(c.received)} received${job.commission_received_date ? ` on ${fmtDate(job.commission_received_date)}` : ''}.`;
  }

  const filed = isCompleted(job);
  if (filed) document.querySelectorAll('[data-nav]').forEach((a) => a.classList.toggle('active', a.dataset.nav === 'completed'));
  $app.innerHTML = `
    <div class="stack">
      ${filed ? '<a href="#/completed" class="back">← Back to completed jobs</a>' : '<a href="#/" class="back">← Back to jobs</a>'}
      ${filed ? `<div class="completed-banner">
        <span>📁 <b>This job is in Completed</b> <span class="muted">· moved there on ${fmtDate(dayOf(job.completed_at))}. You can still open and edit everything.</span></span>
        <button class="small" type="button" data-complete="${job.id}" data-to="0">↩ Move back to current jobs</button>
      </div>` : ''}
      <div class="job-head">
        ${art ? `<a class="job-head-thumb" href="/api/files/${art.id}" target="_blank" rel="noopener" title="Open the artwork">${thumbBox(art, job.item)}</a>`
          : `<div class="job-head-thumb">${thumbBox(null)}</div>`}
        <div>
          <h1>${esc(job.item)}</h1>
          <div class="muted">${[esc(job.client), job.qty != null ? `${qtyFmt(job.qty)} pcs` : '', job.job_date ? `came in ${fmtDate(job.job_date)}` : ''].filter(Boolean).join(' · ')}</div>
          <div class="chips-row">${supplierChip(c.supplier)}${viaChip(job.via)}</div>
          ${progressBar(job.stage)}
          <div class="hint" style="margin-top:4px">Step ${job.stage} of 8 · ${esc(STAGES[job.stage - 1])}</div>
        </div>
      </div>

      <div class="grid2">
        <div class="stack">
          <div class="card next-card">
            <div class="next-label">${job.stage === 8 ? 'Status' : 'Next step'}</div>
            <div class="next-text">${esc(step.todo)}</div>
            ${step.done ? `<button class="primary big" id="advance">✓ Done: ${esc(step.done)}</button>` : ''}
            ${filed ? '' : isReady(job)
              ? `<p class="muted" style="margin:8px 0">This job is finished. Mark it as done to move it to Completed, so your jobs page only shows current work.</p>
                 <button class="primary big" type="button" data-complete="${job.id}" data-to="1">✓ Mark job as done</button>`
              : `<div class="done-early"><button class="small" type="button" data-complete="${job.id}" data-to="1">✓ Mark job as done</button>
                 <span class="hint">Finished or cancelled already? This moves it to Completed. You can move it back.</span></div>`}
            <div id="recvpanel"></div>
            ${c.warnings.map((w) => `<div class="warn">⚠ ${esc(w)}</div>`).join('')}
          </div>

          <div class="card">
            <h2>Progress <span class="muted">· step ${job.stage} of 8</span></h2>
            <ol class="checklist">${STAGES.map((s, i) => {
              const n = i + 1;
              const cls = n < job.stage ? 'done' : n === job.stage ? 'current' : '';
              return `<li class="${cls}"><span class="dot">${n <= job.stage ? '✓' : n}</span>${esc(s)}${n === job.stage ? ' <span class="here">← now</span>' : ''}</li>`;
            }).join('')}</ol>
            ${job.stage > 1 ? `<button class="link" id="undo">Undo: go back to "${esc(STAGES[job.stage - 2])}"</button>` : ''}
          </div>
        </div>

        <div class="stack">
          <div class="card">
            <h2>Your commission</h2>
            <div class="row" style="align-items:baseline">
              <div class="big-money">${c.status === 'none' ? 'None' : ksh(c.status === 'received' ? c.received : c.expected)}</div>
              <span class="pill ${st.cls}">${st.label}</span>
            </div>
            <p class="muted" style="margin:6px 0 0">${explain}</p>
            <div class="adjust">
              <div class="adjust-title">Change the commission for this job</div>
              ${c.mode === 'fixed' ? `
                <form id="fixedform" class="row">
                  <span>Exact amount</span>
                  <input class="amount-input" name="commission_fixed" type="number" min="0" step="any" value="${job.commission_fixed}" required>
                  <button class="small primary" type="submit">Save</button>
                </form>
                <button class="link" id="use-rate">Use a percentage instead</button>` : `
                <div class="row">
                  <div class="stepper-ctl">
                    <button type="button" id="rate-down" aria-label="Lower commission">−</button>
                    <input id="rate-input" type="number" min="0" max="100" step="0.5" value="${+(c.rate * 100).toFixed(4)}" aria-label="Commission percent">
                    <span class="pct">%</span>
                    <button type="button" id="rate-up" aria-label="Raise commission">+</button>
                  </div>
                  <span class="muted">or</span>
                  <button class="link" id="use-fixed">set an exact amount</button>
                </div>`}
              ${c.rate_is_override || c.mode === 'fixed' ? `<button class="link" id="reset-commission">Reset to the normal ${pct(normalRate)}</button>` : ''}
            </div>
          </div>

          <div class="card stack" id="filescard">
            <h2>Files <span class="muted">· quotes, LPOs and artwork</span></h2>
            ${files.length ? FILE_KINDS.filter((k) => files.some((f) => f.kind === k.kind)).map((k) => `
              <div class="file-group">
                <div class="file-kind">${k.icon} ${k.label}</div>
                ${files.filter((f) => f.kind === k.kind).map((f) => `
                  <div class="file-row">
                    <div>${fileLink(f)}<div class="hint">${fileSize(f.size)} · ${fmtDate(dayOf(f.created_at))}${f.user ? ` · ${esc(f.user)}` : ''}</div></div>
                    <span class="file-actions">
                      <a class="small-btn" href="/api/files/${f.id}?download" title="Download">⬇</a>
                      <button class="small danger" data-delfile="${f.id}">Remove</button>
                    </span>
                  </div>`).join('')}
              </div>`).join('') : '<p class="muted" style="margin:0">No files yet.</p>'}
            <div class="dropzone" id="dropzone">
              <div class="row">
                <select id="file-kind" class="filter">${FILE_KINDS.map((k) => `<option value="${k.kind}" ${k.kind === likelyKind(job.stage) ? 'selected' : ''}>${k.icon} ${k.kind}</option>`).join('')}</select>
                <label class="btn primary small file-btn">+ Attach files<input type="file" id="file-input" multiple hidden></label>
              </div>
              <div class="hint">Or drag files here. PDFs and images open in the browser; up to 30 MB each.</div>
            </div>
          </div>

          <div class="card stack">
            <h2>Supplier's quote</h2>
            ${files.filter((f) => f.kind === 'Quote').length ? `<div class="inline-files">${files.filter((f) => f.kind === 'Quote').map(fileLink).join('')}</div>` : ''}
            ${quotes.length ? `<div class="quotes">${quotes.map((q) => `
              <div class="quote ${q.chosen ? 'chosen' : ''}">
                <div><b>${esc(q.supplier)}</b> ${q.chosen && quotes.length > 1 ? '<span class="pill received">Chosen</span>' : ''}
                  ${q.notes ? `<div class="hint">${esc(q.notes)}</div>` : ''}</div>
                <div class="quote-amt">${ksh(q.amount)}</div>
                <div class="quote-actions">
                  ${q.chosen ? '' : `<button class="small" data-choose="${q.id}">Use this one</button>`}
                  <button class="small danger" data-delq="${q.id}">Remove</button>
                </div>
              </div>`).join('')}</div>` : `<p class="muted" style="margin:0">No quote yet.</p>`}
            <details class="more" ${quotes.length ? '' : 'open'}>
              <summary>${quotes.length ? '+ Add another quote (to compare suppliers)' : '+ Add the quote'}</summary>
              <form id="quoteform" class="stack" style="margin-top:10px">
                <div class="fields">
                  <label>Supplier${supplierInput(c.supplier, suppliers, 'required')}</label>
                  <label>Quote total (KSh)<input name="amount" type="number" min="0" step="any" required></label>
                </div>
                <label>Quote number or note <span class="hint">(optional)</span><input name="notes" placeholder="e.g. QT-000692"></label>
                <div><button class="small primary" type="submit">Save quote</button></div>
              </form>
            </details>
          </div>

          <form class="card stack" id="lpoform">
            <h2>LPO from the client</h2>
            ${files.filter((f) => f.kind === 'LPO').length ? `<div class="inline-files">${files.filter((f) => f.kind === 'LPO').map(fileLink).join('')}</div>` : ''}
            <div class="fields">
              <label>LPO number<input name="lpo_number" value="${v(job.lpo_number)}"></label>
              <label>LPO date<input name="lpo_date" type="date" value="${v(job.lpo_date)}"></label>
              <label>LPO amount (KSh)<input name="lpo_amount" type="number" min="0" step="any" value="${v(job.lpo_amount)}"></label>
            </div>
            <div class="hint">Once you enter the LPO amount, commission is worked out from it instead of the quote.</div>
            <div><button class="small primary" type="submit">Save LPO</button></div>
          </form>

          <form class="card stack" id="notesform">
            <h2>Notes</h2>
            <textarea name="notes" placeholder="Anything worth remembering about this job">${v(job.notes)}</textarea>
            <div><button class="small primary" type="submit">Save notes</button></div>
          </form>

          <details class="card more">
            <summary><b>More options</b> <span class="hint">edit details, jump to a step, completed, history, delete</span></summary>
            <form class="stack" id="detailform" style="margin-top:14px">
              <label>Who is the job for?<input name="client" required value="${v(job.client)}"></label>
              <label>What is being made?<input name="item" required value="${v(job.item)}"></label>
              <div class="fields">
                <label>How many?<input name="qty" type="number" min="0" step="any" value="${v(job.qty)}"></label>
                <label>Date the job came in<input name="job_date" type="date" value="${v(job.job_date)}"></label>
              </div>
              <label>How is it being done?${viaSelect(job.via || 'Sahil')}</label>
              <label>Supplier <span class="hint">who prints it</span>${supplierInput(job.supplier || c.supplier, suppliers).replace('id="supplier-list"', 'id="supplier-list-2"').replace('list="supplier-list"', 'list="supplier-list-2"')}</label>
              ${job.stage === 8 && c.status !== 'none' ? `
                <div class="fields">
                  <label>Commission received (KSh)<input name="commission_received_amount" type="number" min="0" step="any" value="${v(job.commission_received_amount)}"></label>
                  <label>Date received<input name="commission_received_date" type="date" value="${v(job.commission_received_date)}"></label>
                </div>` : ''}
              <div><button class="small primary" type="submit">Save changes</button></div>
            </form>
            <hr>
            <label>Jump straight to a step
              <select id="jump">${STAGES.map((s, i) => `<option value="${i + 1}" ${i + 1 === job.stage ? 'selected' : ''}>Step ${i + 1}: ${esc(s)}</option>`).join('')}</select></label>
            <hr>
            ${filed ? `<button class="small" type="button" data-complete="${job.id}" data-to="0">↩ Move back to current jobs</button>
            <hr>` : ''}
            <h2>History</h2>
            <ul class="activity">${activity.map((a) => `<li>${esc(a.action)}<div class="when">${when(a.at)}${a.user ? ' · ' + esc(a.user) : ''}</div></li>`).join('')}</ul>
            <hr>
            <button class="danger small" id="deljob">Delete this job</button>
          </details>
        </div>
      </div>
    </div>`;

  loadThumbs($app);

  // Step changes. Finishing step 7 on a commission job first asks how much was actually paid.
  const setStage = (stage) => guard(async () => {
    if (stage === 8 && job.stage !== 8 && c.status !== 'none') return showReceivedPanel();
    if (stage === 6 && job.stage === 5 && !job.lpo_number) return showLpoPanel();
    await api('POST', `/api/jobs/${id}/stage`, { stage });
    toast(`Now at step ${stage}: ${STAGES[stage - 1]}`); reload();
  });
  // Getting the LPO is the moment commission becomes owed, so ask for its details right here.
  const showLpoPanel = () => {
    const p = document.getElementById('recvpanel');
    document.getElementById('advance')?.setAttribute('hidden', '');
    p.innerHTML = `<form class="inline-panel stack" id="lpoquick">
      <strong>Enter the LPO details</strong>
      <div class="fields">
        <label>LPO number<input name="lpo_number" required></label>
        <label>LPO date<input name="lpo_date" type="date" value="${today()}"></label>
        <label>LPO amount (KSh) <span class="hint">optional</span><input name="lpo_amount" type="number" min="0" step="any" placeholder="${c.base != null ? Math.round(c.base * 100) / 100 : ''}"></label>
      </div>
      <div class="row"><button class="primary" type="submit">Save: LPO received</button><button class="small" type="button" id="lpocancel">Cancel</button></div>
    </form>`;
    p.querySelector('input').focus();
    document.getElementById('lpocancel').onclick = () => { p.innerHTML = ''; document.getElementById('advance')?.removeAttribute('hidden'); };
    document.getElementById('lpoquick').addEventListener('submit', (e) => {
      e.preventDefault();
      guard(async () => {
        await api('PATCH', `/api/jobs/${id}`, formData(e.target));
        await api('POST', `/api/jobs/${id}/stage`, { stage: 6 });
        toast('LPO saved. Commission is now owed to you'); reload();
      });
    });
  };
  const showReceivedPanel = () => {
    const p = document.getElementById('recvpanel');
    document.getElementById('advance')?.setAttribute('hidden', '');
    p.innerHTML = `<form class="inline-panel stack" id="recvform">
      <strong>How much commission did you receive?</strong>
      <div class="fields">
        <label>Amount (KSh)<input name="commission_received_amount" type="number" min="0" step="any" value="${c.expected != null ? Math.round(c.expected * 100) / 100 : ''}"></label>
        <label>Date paid<input name="commission_received_date" type="date" value="${today()}"></label>
      </div>
      <div class="row"><button class="primary" type="submit">Save: commission paid</button><button class="small" type="button" id="recvcancel">Cancel</button></div>
    </form>`;
    document.getElementById('recvcancel').onclick = () => { p.innerHTML = ''; document.getElementById('advance')?.removeAttribute('hidden'); };
    document.getElementById('recvform').addEventListener('submit', (e) => {
      e.preventDefault();
      guard(async () => { await api('POST', `/api/jobs/${id}/stage`, { stage: 8, ...formData(e.target) }); toast('Commission marked as paid 🎉'); reload(); });
    });
  };
  document.getElementById('advance')?.addEventListener('click', () => setStage(job.stage + 1));
  document.getElementById('undo')?.addEventListener('click', () => setStage(job.stage - 1));
  document.getElementById('jump').addEventListener('change', (e) => { const n = Number(e.target.value); if (n !== job.stage) setStage(n); });

  const saveForm = (formId, msg) => document.getElementById(formId).addEventListener('submit', (e) => {
    e.preventDefault();
    guard(async () => { await api('PATCH', `/api/jobs/${id}`, formData(e.target)); toast(msg); reload(); });
  });
  // Commission adjustments.
  const patch = (body, msg) => guard(async () => { await api('PATCH', `/api/jobs/${id}`, body); toast(msg); reload(); });
  const setRate = (pctValue) => {
    const p = Math.min(100, Math.max(0, Math.round(pctValue * 100) / 100));
    // Setting it back to the normal rate clears the override.
    patch({ rate_override: Math.abs(p / 100 - normalRate) < 1e-9 ? null : p }, `Commission set to ${p}%`);
  };
  const rateInput = document.getElementById('rate-input');
  if (rateInput) {
    document.getElementById('rate-down').addEventListener('click', () => setRate(Number(rateInput.value) - 1));
    document.getElementById('rate-up').addEventListener('click', () => setRate(Number(rateInput.value) + 1));
    rateInput.addEventListener('change', () => { if (rateInput.value !== '') setRate(Number(rateInput.value)); });
    document.getElementById('use-fixed').addEventListener('click', () =>
      patch({ commission_fixed: c.expected != null ? Math.round(c.expected) : 0 }, 'Now using an exact amount. Type it in and save'));
  }
  document.getElementById('fixedform')?.addEventListener('submit', (e) => { e.preventDefault(); patch(formData(e.target), 'Commission amount saved'); });
  document.getElementById('use-rate')?.addEventListener('click', () => patch({ commission_fixed: null }, 'Back to a percentage'));
  document.getElementById('reset-commission')?.addEventListener('click', () => patch({ rate_override: null, commission_fixed: null }, 'Commission reset to normal'));

  // Files.
  const doUpload = (list) => guard(async () => {
    if (!list.length) return;
    await uploadFiles(id, document.getElementById('file-kind').value, list);
    toast(list.length > 1 ? `${list.length} files attached` : 'File attached'); reload();
  });
  document.getElementById('file-input').addEventListener('change', (e) => doUpload(e.target.files));
  const dz = document.getElementById('filescard');
  dz.addEventListener('dragover', (e) => { e.preventDefault(); dz.classList.add('dragging'); });
  dz.addEventListener('dragleave', (e) => { if (!dz.contains(e.relatedTarget)) dz.classList.remove('dragging'); });
  dz.addEventListener('drop', (e) => { e.preventDefault(); dz.classList.remove('dragging'); doUpload(e.dataTransfer.files); });
  document.querySelectorAll('[data-delfile]').forEach((b) => armed(b, () =>
    guard(async () => { await api('DELETE', `/api/files/${b.dataset.delfile}`, {}); toast('File removed'); reload(); })));

  saveForm('lpoform', 'LPO saved');
  saveForm('notesform', 'Notes saved');
  saveForm('detailform', 'Changes saved');

  document.getElementById('quoteform').addEventListener('submit', (e) => {
    e.preventDefault();
    guard(async () => { await api('POST', `/api/jobs/${id}/quotes`, formData(e.target)); toast('Quote saved'); reload(); });
  });
  document.querySelectorAll('[data-choose]').forEach((b) => b.addEventListener('click', () =>
    guard(async () => { await api('POST', `/api/quotes/${b.dataset.choose}/choose`, {}); toast('Using this quote'); reload(); })));
  document.querySelectorAll('[data-delq]').forEach((b) => armed(b, () =>
    guard(async () => { await api('DELETE', `/api/quotes/${b.dataset.delq}`, {}); toast('Quote removed'); reload(); })));
  document.querySelectorAll('[data-complete]').forEach((b) => b.addEventListener('click', () => {
    b.disabled = true;
    guard(async () => { await setCompleted(id, b.dataset.to === '1'); reload(); }).finally(() => { b.disabled = false; });
  }));
  armed(document.getElementById('deljob'), () =>
    guard(async () => { await api('DELETE', `/api/jobs/${id}`, {}); toast('Job deleted'); location.hash = '#/'; }));
}

// ---------- all files ----------
let filesState = { kind: 'all', q: '' };
async function viewFiles() {
  const { files } = await api('GET', '/api/files');
  const tabs = [{ kind: 'all', label: 'All files', icon: '' }, ...FILE_KINDS];
  $app.innerHTML = `
    <div class="stack">
      <div><h1>Files</h1><div class="muted">Every quote, LPO and artwork attached to a job. Click a file to open it.</div></div>
      <div class="row toolbar">
        <div class="tabs">${tabs.map((t) => `<button class="tab ${filesState.kind === t.kind ? 'on' : ''}" data-kind="${t.kind}">${t.icon} ${t.label} <span class="n">${t.kind === 'all' ? files.length : files.filter((f) => f.kind === t.kind).length}</span></button>`).join('')}</div>
        <span class="spacer"></span>
        <input class="search" type="search" id="fq" placeholder="Search files, jobs, clients…" value="${esc(filesState.q)}">
      </div>
      <div id="filelist"></div>
    </div>`;
  const render = () => {
    const q = filesState.q.trim().toLowerCase();
    const rows = files.filter((f) => filesState.kind === 'all' || f.kind === filesState.kind)
      .filter((f) => !q || [f.name, f.item, f.client, f.supplier].some((v) => v && v.toLowerCase().includes(q)));
    document.getElementById('filelist').innerHTML = rows.length ? `<div class="file-table">${rows.map((f) => `
      <div class="file-line">
        <div class="file-line-main">${fileLink(f)}<div class="hint">${f.kind} · ${fileSize(f.size)} · ${fmtDate(dayOf(f.created_at))}${f.user ? ` · ${esc(f.user)}` : ''}</div></div>
        <div class="file-line-job"><a href="#/job/${f.job_id}">${esc(f.item)}</a><div class="hint">${esc(f.client)}</div></div>
        <div class="chips-row" style="margin:0">${supplierChip(f.supplier)}${viaChip(f.via)}</div>
      </div>`).join('')}</div>`
      : `<div class="empty">${files.length ? 'No files match.' : 'No files yet. Open a job and use <b>+ Attach files</b>.'}</div>`;
  };
  document.querySelectorAll('[data-kind]').forEach((b) => b.addEventListener('click', () => {
    filesState.kind = b.dataset.kind;
    document.querySelectorAll('[data-kind]').forEach((x) => x.classList.toggle('on', x === b));
    render();
  }));
  document.getElementById('fq').addEventListener('input', (e) => { filesState.q = e.target.value; render(); });
  render();
}

// ---------- settings ----------
async function viewSettings() {
  const { commission_rate, users } = await api('GET', '/api/settings');
  $app.innerHTML = `
    <div class="stack">
      <h1>Settings</h1>
      <div class="grid2">
        <div class="stack">
          <form class="card stack" id="rateform">
            <h2>Commission rate</h2>
            <p class="muted" style="margin:0">The percentage you earn on jobs that go through Sahil. Direct jobs always earn 0%.</p>
            <label>Rate (%)<input name="commission_rate" type="number" min="0" max="100" step="any" value="${+(commission_rate * 100).toFixed(4)}" required></label>
            <div class="hint">Changing this updates every unpaid job that doesn't have its own rate.</div>
            <div><button class="primary small" type="submit">Save rate</button></div>
          </form>
          <form class="card stack" id="pwform">
            <h2>Change my password</h2>
            <label>Current password<input name="current" type="password" autocomplete="current-password" required></label>
            <label>New password <span class="hint">(at least 8 characters)</span><input name="password" type="password" autocomplete="new-password" minlength="8" required></label>
            <div><button class="small" type="submit">Change password</button></div>
          </form>
        </div>
        <div class="card stack">
          <h2>People who can log in</h2>
          <p class="muted" style="margin:0">Everyone here can see and change all jobs and settings.</p>
          <ul class="people">${users.map((u) => `<li><span><b>${esc(u.name)}</b> <span class="muted">${esc(u.username)}</span></span>
              ${u.id === ME.id ? '<span class="hint">you</span>' : `<button class="small danger" data-deluser="${u.id}">Remove</button>`}</li>`).join('')}</ul>
          <details class="more">
            <summary>+ Add a person</summary>
            <form id="userform" class="stack" style="margin-top:10px">
              <label>Name<input name="name" required></label>
              <label>Username<input name="username" required></label>
              <label>Temporary password<input name="password" type="text" minlength="8" required></label>
              <div class="hint">Send them the username and password yourself. They can change the password here after logging in.</div>
              <div><button class="small primary" type="submit">Add person</button></div>
            </form>
          </details>
        </div>
      </div>
    </div>`;
  document.getElementById('rateform').addEventListener('submit', (e) => {
    e.preventDefault(); guard(async () => { await api('PATCH', '/api/settings', formData(e.target)); toast('Rate saved'); viewSettings(); });
  });
  document.getElementById('pwform').addEventListener('submit', (e) => {
    e.preventDefault(); guard(async () => { await api('POST', '/api/password', formData(e.target)); toast('Password changed'); e.target.reset(); });
  });
  document.getElementById('userform').addEventListener('submit', (e) => {
    e.preventDefault(); guard(async () => { await api('POST', '/api/users', formData(e.target)); toast('Person added'); viewSettings(); });
  });
  document.querySelectorAll('[data-deluser]').forEach((b) => armed(b, () =>
    guard(async () => { await api('DELETE', `/api/users/${b.dataset.deluser}`, {}); toast('Person removed'); viewSettings(); })));
}

route();
