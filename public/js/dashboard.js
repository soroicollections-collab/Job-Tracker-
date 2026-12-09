// Main dashboard: summary cards, search and filters, jobs as cards or a list.
import { ctx, $app, api, esc, ksh, fmtDate, jobDate, isCompleted, statusText, progressBar, thumbBox, loadThumbs, companyLine,
  kraText, ICON, downloadXlsx, jobRows, todayISO, plural, waitingTag, nowChip } from './core.js';

const saved = JSON.parse(localStorage.getItem('dashView') || '{}');
const state = { q: '', status: 'active', client: 'all', supplier: 'all', date: 'any', who: 'all', view: 'grid', ...saved, q: '' };
const save = () => localStorage.setItem('dashView', JSON.stringify({ ...state, q: '' }));

const DATES = { any: 'Any date', month: 'This month', d30: 'Last 30 days', d90: 'Last 3 months', year: 'This year' };
function inDate(j, key) {
  if (key === 'any') return true;
  const d = jobDate(j); const t = new Date(); const iso = (x) => x.toISOString().slice(0, 10);
  if (key === 'month') return d.slice(0, 7) === todayISO().slice(0, 7);
  if (key === 'year') return d.slice(0, 4) === todayISO().slice(0, 4);
  const days = key === 'd30' ? 30 : 90;
  return d >= iso(new Date(t.getTime() - days * 86400000));
}
function matchesStatus(j, s) {
  if (s === 'all') return true;
  if (s === 'active') return !isCompleted(j);
  if (s === 'completed') return isCompleted(j);
  if (s === 'owed') return j.commission.status === 'owed';
  if (s === 'pending') return j.stage === 6 && j.completed_at == null;
  return !isCompleted(j) && String(j.stage) === s;
}

export async function viewDashboard() {
  const { jobs, summary: s, suppliers, clients, users } = await api('GET', '/api/jobs');
  const now = new Date().toLocaleDateString('en-KE', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  const paidPct = s.commission_total > 0 ? Math.min(100, Math.round((s.commission_received / s.commission_total) * 100)) : 0;
  const opt = (v, label, cur) => `<option value="${esc(v)}" ${String(cur) === String(v) ? 'selected' : ''}>${esc(label)}</option>`;
  const usedSuppliers = [...new Set(jobs.map((j) => j.supplier).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  if (state.client !== 'all' && !clients.some((c) => c.client === state.client)) state.client = 'all';
  if (state.supplier !== 'all' && !usedSuppliers.includes(state.supplier)) state.supplier = 'all';

  $app.innerHTML = `
    <div class="page-head">
      <div class="grow"><div class="date">${now}</div><h1>Print jobs</h1></div>
      <button id="export">Export to Excel</button>
      <a class="btn primary" href="#/new">+ Add new job</a>
    </div>
    <div class="stats">
      ${stat('Total jobs', s.total_jobs, '', 'all')}
      ${stat('Active jobs', s.active_jobs, '', 'active')}
      ${stat('Completed jobs', s.completed_jobs, '', 'completed')}
      ${stat('Pending deliveries', s.pending_deliveries, 'LPO issued, not yet delivered', 'pending')}
    </div>
    <div class="money">
      <div class="stat dark"><div class="stat-label">Total commission</div><div class="stat-value">${ksh(s.commission_total)}</div>
        <div class="stat-help">${s.unpriced ? `${plural(s.unpriced, 'active job')} still need both quotes` : 'After quote minus Before quote, all jobs'}</div></div>
      <div class="stat"><div class="stat-label">Commission received</div><div class="stat-value ok">${ksh(s.commission_received)}</div>
        <div class="meter" title="${paidPct}% received"><span style="width:${paidPct}%"></span></div></div>
      <a class="stat" href="#/finance" style="text-decoration:none;color:inherit"><div class="stat-label">Commission pending</div><div class="stat-value owed">${ksh(s.commission_pending)}</div>
        <div class="stat-help">${ksh(s.commission_due_now)} due now (LPO issued or delivered)</div></a>
    </div>
    <div class="filters">
      <label class="search"><span class="sr" hidden>Search</span>${ICON.search}<input type="search" id="q" placeholder="Search job, company, KRA PIN, printer, LPO…" value="${esc(state.q)}" aria-label="Search jobs"></label>
      <select id="f-status" aria-label="Status">
        ${opt('active', 'Active jobs', state.status)}${opt('all', 'All jobs', state.status)}${opt('completed', 'Completed', state.status)}
        ${opt('pending', 'Pending delivery', state.status)}${opt('owed', 'Commission owed', state.status)}
        <optgroup label="Current step">${ctx.STAGES.map((n, i) => opt(String(i + 1), `${i + 1}. ${n}`, state.status)).join('')}</optgroup>
      </select>
      <select id="f-client" aria-label="Client">${opt('all', 'All clients', state.client)}${clients.map((c) => opt(c.client, c.client, state.client)).join('')}</select>
      <select id="f-supplier" aria-label="Printer">${opt('all', 'All printers', state.supplier)}${usedSuppliers.map((x) => opt(x, x, state.supplier)).join('')}</select>
      <select id="f-who" aria-label="Waiting on">${opt('all', 'Anyone', state.who)}${users.map((u) => opt(String(u.id), `With ${u.name}`, state.who)).join('')}${opt('none', 'Unassigned', state.who)}</select>
      <select id="f-date" aria-label="Date">${Object.entries(DATES).map(([k, v]) => opt(k, v, state.date)).join('')}</select>
      <div class="seg" role="group" aria-label="View">
        <button type="button" data-view="grid" class="${state.view === 'grid' ? 'on' : ''}">Grid</button>
        <button type="button" data-view="list" class="${state.view === 'list' ? 'on' : ''}">List</button>
      </div>
    </div>
    <div id="note" class="result-note"></div>
    <div id="list"></div>`;

  const filtered = () => {
    const q = state.q.trim().toLowerCase();
    return jobs.filter((j) => matchesStatus(j, state.status)
      && (state.client === 'all' || j.client === state.client)
      && (state.supplier === 'all' || j.supplier === state.supplier)
      && inDate(j, state.date)
      && (state.who === 'all' || (state.who === 'none' ? !j.waiting_on && !isCompleted(j) : String(j.waiting_on?.id) === state.who))
      && (!q || [j.item, j.client, j.kra_pin, j.supplier, j.ref, j.lpo_number, j.contact_name, j.bq_ref, j.aq_ref, j.description]
        .some((v) => v && String(v).toLowerCase().includes(q))));
  };
  const render = () => {
    const list = filtered();
    const el = document.getElementById('list');
    const filteredOn = state.q || state.who !== 'all' || state.client !== 'all' || state.supplier !== 'all' || state.date !== 'any';
    document.getElementById('note').textContent = filteredOn || state.status !== 'active' ? `Showing ${plural(list.length, 'job')} of ${jobs.length}` : '';
    if (!list.length) {
      el.innerHTML = `<div class="empty">${jobs.length ? 'No jobs match these filters.' : 'No jobs yet. Click <b>+ Add new job</b> to add your first one.'}</div>`;
      return;
    }
    el.innerHTML = state.view === 'grid' ? `<div class="cards">${list.map(card).join('')}</div>` : table(list);
    loadThumbs(el);
    el.querySelectorAll('tr[data-href]').forEach((tr) => tr.addEventListener('click', () => { location.hash = tr.dataset.href; }));
  };

  const q = document.getElementById('q');
  q.addEventListener('input', () => { state.q = q.value; render(); });
  for (const [id, key] of [['f-status', 'status'], ['f-client', 'client'], ['f-supplier', 'supplier'], ['f-who', 'who'], ['f-date', 'date']]) {
    document.getElementById(id).addEventListener('change', (e) => { state[key] = e.target.value; save(); render(); });
  }
  document.querySelectorAll('[data-view]').forEach((b) => b.addEventListener('click', () => {
    state.view = b.dataset.view; save();
    document.querySelectorAll('[data-view]').forEach((x) => x.classList.toggle('on', x === b));
    render();
  }));
  document.querySelectorAll('[data-stat]').forEach((b) => b.addEventListener('click', () => {
    state.status = b.dataset.stat; document.getElementById('f-status').value = state.status; save(); render();
  }));
  document.getElementById('export').addEventListener('click', () => {
    const list = filtered();
    downloadXlsx(`soud-jobs-${todayISO()}.xlsx`, [{ name: 'Jobs', ...jobRows(list) }]);
  });
  render();
}

const stat = (label, value, help, key) => `<button type="button" class="stat" data-stat="${key}" style="height:auto;display:block;text-align:left;font-weight:400">
  <div class="stat-label">${label}</div><div class="stat-value">${value}</div>${help ? `<div class="stat-help">${help}</div>` : ''}</button>`;

function card(j) {
  const c = j.commission;
  const done = isCompleted(j);
  return `<a class="jc" href="#/job/${j.id}">
    ${thumbBox(j.thumb, j.item, `<span class="status-pill ${done ? 'done' : ''}">${esc(statusText(j))}</span>`)}
    <div class="jc-body">
      <div><div class="jc-title">${esc(j.item)}</div><div class="jc-company">${companyLine(j)}</div></div>
      <div class="jc-meta"><span>${esc(j.supplier || 'No printer yet')}</span><span>${fmtDate(jobDate(j))}</span></div>
      ${progressBar(j.stage, done)}
      <div class="jc-next">${nowChip(j)}${done ? '' : waitingTag(j)}</div>
      <div class="jc-money">
        <div><div class="lbl">Quoted</div><div class="val">${c.quoted != null ? ksh(c.quoted) : '<span class="muted" style="font-weight:500">No quote yet</span>'}</div></div>
        <div style="text-align:right"><div class="lbl">Commission</div><div class="val comm">${c.expected != null ? ksh(c.expected) : '—'}</div></div>
      </div>
    </div>
  </a>`;
}

function table(list) {
  return `<div class="table-wrap"><table class="data" style="min-width:1000px">
    <thead><tr><th>Job</th><th>KRA PIN</th><th>Printer</th><th>Date</th><th>Status</th><th>With</th><th class="r">Quoted</th><th class="r">Commission</th><th class="r">Outstanding</th></tr></thead>
    <tbody>${list.map((j) => `<tr class="click" data-href="#/job/${j.id}">
      <td class="job-cell"><a href="#/job/${j.id}" style="color:inherit;text-decoration:none;font-weight:600">${esc(j.item)}</a><div class="hint">${esc(j.client)}</div></td>
      <td>${j.kra_pin ? esc(j.kra_pin) : `<span class="kra-missing">${kraText(j)}</span>`}</td>
      <td>${esc(j.supplier || '—')}</td><td style="white-space:nowrap">${fmtDate(jobDate(j))}</td>
      <td>${nowChip(j)}<div class="hint" style="margin-top:4px">${esc(statusText(j))}</div><div style="margin-top:6px;width:120px">${progressBar(j.stage, isCompleted(j))}</div></td>
      <td>${waitingTag(j)}</td><td class="r">${ksh(j.commission.quoted)}</td><td class="r" style="color:var(--accent);font-weight:600">${ksh(j.commission.expected)}</td>
      <td class="r">${ksh(j.commission.outstanding)}</td></tr>`).join('')}</tbody></table></div>`;
}
