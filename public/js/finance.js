// Financial overview: totals and job-by-job earnings for a chosen period, with Excel and PDF export.
import { $app, api, esc, ksh, fmtDate, jobDate, statusText, STATUS, downloadXlsx, jobRows, todayISO, printHtml, plural, kraText } from './core.js';

const state = { preset: 'year', from: '', to: '', status: 'all' };
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
function range(p) {
  const t = new Date(); const y = t.getFullYear(); const m = t.getMonth();
  switch (p) {
    case 'month': return [iso(new Date(y, m, 1)), iso(new Date(y, m + 1, 0))];
    case 'lastmonth': return [iso(new Date(y, m - 1, 1)), iso(new Date(y, m, 0))];
    case 'quarter': { const q = Math.floor(m / 3) * 3; return [iso(new Date(y, q, 1)), iso(new Date(y, q + 3, 0))]; }
    case 'year': return [`${y}-01-01`, `${y}-12-31`];
    case 'lastyear': return [`${y - 1}-01-01`, `${y - 1}-12-31`];
    case 'all': return ['', ''];
    default: return [state.from, state.to];
  }
}
const PRESETS = { month: 'This month', lastmonth: 'Last month', quarter: 'This quarter', year: 'This year', lastyear: 'Last year', all: 'All time', custom: 'Custom dates' };

export async function viewFinance() {
  const { jobs } = await api('GET', '/api/jobs');
  if (state.preset !== 'custom') [state.from, state.to] = range(state.preset);
  $app.innerHTML = `
    <div class="page-head">
      <div class="grow"><div class="date">Commission and quotations</div><h1>Financial overview</h1></div>
      <button id="xlsx">Export to Excel</button>
      <button id="pdf">Export PDF</button>
    </div>
    <div class="filters">
      <select id="preset" aria-label="Period">${Object.entries(PRESETS).map(([k, v]) => `<option value="${k}" ${k === state.preset ? 'selected' : ''}>${v}</option>`).join('')}</select>
      <label style="display:flex;gap:8px;align-items:center;margin:0">From<input type="date" id="from" value="${esc(state.from)}" style="margin:0"></label>
      <label style="display:flex;gap:8px;align-items:center;margin:0">To<input type="date" id="to" value="${esc(state.to)}" style="margin:0"></label>
      <select id="status" aria-label="Payment status">
        <option value="all">All payment statuses</option>${Object.entries(STATUS).map(([k, v]) => `<option value="${k}" ${k === state.status ? 'selected' : ''}>${v.label}</option>`).join('')}
      </select>
      <span class="hint">By date received</span>
    </div>
    <div id="fin"></div>`;

  const pick = () => jobs.filter((j) => {
    const d = jobDate(j);
    return (!state.from || d >= state.from) && (!state.to || d <= state.to) && (state.status === 'all' || j.commission.status === state.status);
  }).sort((a, b) => jobDate(b).localeCompare(jobDate(a)));
  const totals = (list) => {
    const t = { before: 0, after: 0, diff: 0, comm: 0, recv: 0, out: 0 };
    for (const j of list) { const c = j.commission; t.before += c.before || 0; t.after += c.after || 0; t.diff += c.difference || 0; t.comm += c.expected || 0; t.recv += c.received || 0; t.out += c.outstanding || 0; }
    return t;
  };
  const periodText = () => state.from || state.to ? `${state.from ? fmtDate(state.from) : 'the start'} to ${state.to ? fmtDate(state.to) : 'today'}` : 'All time';

  const render = () => {
    const list = pick(); const t = totals(list);
    document.getElementById('fin').innerHTML = `
      <div class="stats" style="grid-template-columns:repeat(auto-fit,minmax(190px,1fr))">
        <div class="stat"><div class="stat-label">Total original printer quotes</div><div class="stat-value" style="font-size:24px">${ksh(t.before)}</div></div>
        <div class="stat"><div class="stat-label">Total final client quotes</div><div class="stat-value" style="font-size:24px">${ksh(t.after)}</div></div>
        <div class="stat dark"><div class="stat-label">Total commission</div><div class="stat-value" style="font-size:24px">${ksh(t.comm)}</div><div class="stat-help">${plural(list.length, 'job')}</div></div>
        <div class="stat"><div class="stat-label">Commission received</div><div class="stat-value ok" style="font-size:24px">${ksh(t.recv)}</div></div>
        <div class="stat"><div class="stat-label">Commission outstanding</div><div class="stat-value owed" style="font-size:24px">${ksh(t.out)}</div></div>
      </div>
      <div class="section-title" style="margin-top:28px"><h2>Job-by-job earnings</h2><span class="hint">${periodText()}</span></div>
      ${list.length ? `<div class="table-wrap"><table class="data" style="min-width:1100px">
        <thead><tr><th>Job</th><th>Date</th><th>Printer</th><th>Status</th><th class="r">Before</th><th class="r">After</th><th class="r">Difference</th><th class="r">Commission</th><th class="r">Received</th><th class="r">Outstanding</th><th>Payment</th></tr></thead>
        <tbody>${list.map((j) => { const c = j.commission; return `<tr class="click" data-href="#/job/${j.id}/quotes">
          <td class="job-cell"><b>${esc(j.item)}</b><div class="hint">${esc(j.client)} · ${esc(kraText(j))}</div></td>
          <td style="white-space:nowrap">${fmtDate(jobDate(j))}</td><td>${esc(j.supplier || '—')}</td><td>${esc(statusText(j))}</td>
          <td class="r">${ksh(c.before)}</td><td class="r">${ksh(c.after)}</td><td class="r">${ksh(c.difference)}</td>
          <td class="r" style="font-weight:600">${ksh(c.expected)}</td><td class="r">${ksh(c.expected == null && !c.received ? null : c.received)}</td><td class="r">${ksh(c.outstanding)}</td>
          <td><span class="tag ${STATUS[c.status].cls}">${STATUS[c.status].label}</span></td></tr>`; }).join('')}</tbody>
        <tfoot><tr><td colspan="4">Total</td><td class="r">${ksh(t.before)}</td><td class="r">${ksh(t.after)}</td><td class="r">${ksh(t.diff)}</td><td class="r">${ksh(t.comm)}</td><td class="r">${ksh(t.recv)}</td><td class="r">${ksh(t.out)}</td><td></td></tr></tfoot>
      </table></div>` : '<div class="empty">No jobs in this period.</div>'}`;
    document.querySelectorAll('tr[data-href]').forEach((tr) => tr.addEventListener('click', () => { location.hash = tr.dataset.href; }));
  };

  document.getElementById('preset').addEventListener('change', (e) => {
    state.preset = e.target.value;
    if (state.preset !== 'custom') { [state.from, state.to] = range(state.preset); document.getElementById('from').value = state.from; document.getElementById('to').value = state.to; }
    render();
  });
  for (const k of ['from', 'to']) document.getElementById(k).addEventListener('change', (e) => { state[k] = e.target.value; state.preset = 'custom'; document.getElementById('preset').value = 'custom'; render(); });
  document.getElementById('status').addEventListener('change', (e) => { state.status = e.target.value; render(); });
  document.getElementById('xlsx').addEventListener('click', () => {
    const list = pick(); const t = totals(list);
    downloadXlsx(`soud-finance-${state.from || 'start'}-to-${state.to || todayISO()}.xlsx`, [
      { name: 'Summary', rows: [['Period', periodText()], ['Jobs', list.length], ['Total original printer quotes', t.before], ['Total final client quotes', t.after],
        ['Total difference', t.diff], ['Total commission', t.comm], ['Commission received', t.recv], ['Commission outstanding', t.out]], money: [1] },
      { name: 'Jobs', ...jobRows(list) },
    ]);
  });
  document.getElementById('pdf').addEventListener('click', () => {
    const list = pick(); const t = totals(list);
    printHtml(`Soud financial report ${periodText()}`, `
      <h1>Financial overview</h1><div class="p-sub">${esc(periodText())} · ${plural(list.length, 'job')}</div>
      <div class="kv"><span>Total original printer quotes</span><span>${ksh(t.before)}</span><span>Total final client quotes</span><span>${ksh(t.after)}</span>
        <span>Total commission</span><span><b>${ksh(t.comm)}</b></span><span>Commission received</span><span>${ksh(t.recv)}</span><span>Commission outstanding</span><span>${ksh(t.out)}</span></div>
      <h2>Job-by-job earnings</h2>
      <table><thead><tr><th>Job</th><th>Date</th><th class="r">Before</th><th class="r">After</th><th class="r">Commission</th><th class="r">Received</th><th class="r">Outstanding</th></tr></thead>
      <tbody>${list.map((j) => { const c = j.commission; return `<tr><td><b>${esc(j.item)}</b><br>${esc(j.client)} · ${esc(kraText(j))}</td><td>${fmtDate(jobDate(j))}</td>
        <td class="r">${ksh(c.before)}</td><td class="r">${ksh(c.after)}</td><td class="r">${ksh(c.expected)}</td><td class="r">${ksh(c.expected == null && !c.received ? null : c.received)}</td><td class="r">${ksh(c.outstanding)}</td></tr>`; }).join('')}</tbody>
      <tfoot><tr><td colspan="2">Total</td><td class="r">${ksh(t.before)}</td><td class="r">${ksh(t.after)}</td><td class="r">${ksh(t.comm)}</td><td class="r">${ksh(t.recv)}</td><td class="r">${ksh(t.out)}</td></tr></tfoot></table>`);
  });
  render();
}
