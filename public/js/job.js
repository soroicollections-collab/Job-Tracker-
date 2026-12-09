// New-job form and the job workspace (information, files, quotations, progress, activity).
import { ctx, $app, api, esc, ksh, fmtDate, when, dayOf, jobDate, isCompleted, statusText, progressBar, thumbBox, loadThumbs,
  toast, formData, armed, guard, trackDirty, uploadFiles, dropZone, pickFiles, fileSize, todayISO, kraText, fullTitle, printHtml,
  downloadXlsx, jobRows, PREVIEWABLE, STATUS, qtyFmt, whoPill, wireWhoPills, detectTotal, whereNow, nowChip, SECTIONS } from './core.js';

const field = (name, label, value, { type = 'text', req = false, wide = false, ph = '', attrs = '' } = {}) =>
  `<label class="${wide ? 'wide' : ''}">${label}${req ? ' <span class="req">*</span>' : ''}${type === 'textarea'
    ? `<textarea name="${name}" placeholder="${esc(ph)}" ${attrs}>${esc(value ?? '')}</textarea>`
    : `<input name="${name}" type="${type}" value="${esc(value ?? '')}" placeholder="${esc(ph)}" ${req ? 'required' : ''} ${type === 'number' ? 'step="any" min="0"' : ''} ${attrs}>`}</label>`;
const datalist = (id, items) => `<datalist id="${id}">${items.map((s) => `<option value="${esc(s)}">`).join('')}</datalist>`;
const viaSelect = (cur) => `<label>How the job came in<select name="via">
  <option value="Sahil" ${cur !== 'Direct' ? 'selected' : ''}>Through us (earns commission)</option>
  <option value="Direct" ${cur === 'Direct' ? 'selected' : ''}>Direct (no commission)</option></select></label>`;

// The client fields (company, KRA PIN, contact) as one block, shared by the new-job form and the information tab.
function infoFields(j, suppliers, clients) {
  return `
    <div class="fields">
      ${field('client', 'Billed company', j.client, { req: true, ph: 'e.g. Soroi Lodges Ltd', attrs: 'list="client-list" autocomplete="off"' })}
      ${field('kra_pin', 'Company KRA PIN', j.kra_pin, { req: true, ph: 'e.g. P051234567X', attrs: 'maxlength="11" style="text-transform:uppercase"' })}
      ${field('item', 'Job title', j.item, { req: true, ph: 'e.g. Room-service menus' })}
      ${field('contact_name', 'Contact person', j.contact_name)}
      ${field('contact_phone', 'Phone number', j.contact_phone, { type: 'tel', ph: '+254 7…' })}
      ${field('contact_email', 'Email', j.contact_email, { type: 'email' })}
      ${field('supplier', 'Printer / supplier', j.supplier, { attrs: 'list="supplier-list" autocomplete="off"', ph: 'e.g. Forecast Firm' })}
      ${field('qty', 'Quantity', j.qty, { type: 'number' })}
      ${field('job_date', 'Date received', j.job_date || todayISO(), { type: 'date' })}
      ${field('expected_delivery', 'Expected delivery date', j.expected_delivery, { type: 'date' })}
      ${viaSelect(j.via)}
      ${field('dimensions', 'Dimensions / specifications', j.dimensions, { ph: 'e.g. A4, 350gsm, matt lamination' })}
      ${field('description', 'Job description', j.description, { type: 'textarea', wide: true })}
    </div>
    ${datalist('client-list', clients.map((c) => c.client))}${datalist('supplier-list', suppliers)}`;
}
// Picking a known company fills in its KRA PIN and contact details.
function wireClientAutofill(form, clients) {
  form.client.addEventListener('change', () => {
    const c = clients.find((x) => x.client.toLowerCase() === form.client.value.trim().toLowerCase());
    if (!c) return;
    for (const k of ['kra_pin', 'contact_name', 'contact_phone', 'contact_email']) if (!form[k].value && c[k]) form[k].value = c[k];
  });
  form.kra_pin.addEventListener('blur', () => { form.kra_pin.value = form.kra_pin.value.toUpperCase().replace(/\s+/g, ''); });
}

// ---------- new job ----------
export async function viewNewJob() {
  const [{ suppliers, clients }, { camps }] = await Promise.all([api('GET', '/api/jobs'), api('GET', '/api/camps')]);
  $app.innerHTML = `
    <a class="back" href="#/">← All jobs</a>
    <div class="page-head" style="margin-top:14px"><div class="grow"><h1>New job</h1><p class="muted" style="margin-top:6px">The billed company and its KRA PIN are part of every job's title.</p></div></div>
    <form class="card" id="newjob">
      <div class="seg who-for" role="group" aria-label="Who is the job for">
        <button type="button" data-for="one" class="on">One company</button>
        <button type="button" data-for="camps">Soroi camps</button>
      </div>
      <div id="camp-pick" class="camp-pick" hidden>
        ${camps.length ? `<p class="hint" style="margin:0 0 10px">Tick the camp(s) the work is for and enter how many each one needs. Following the Soroi billing guide, camps owned by the same company share one quotation, and each company gets its own (own Before/After quotes, LPO, delivery and payments). Artwork is shared.</p>
          <div class="row" style="gap:8px;margin-bottom:10px"><button type="button" class="sm" id="camps-all">Select all</button><button type="button" class="sm ghost" id="camps-none">Clear</button><span class="hint spacer" id="camp-count"></span></div>
          <div class="camp-grid">${camps.map((c) => `<label class="camp-opt"><input type="checkbox" name="camp" value="${c.id}" data-co="${esc(c.client)}|${esc(c.kra_pin || '')}" data-name="${esc(c.name)}">
            <span class="grow"><b>${esc(c.name)}</b><span class="hint">${esc(c.client)}${c.kra_pin ? ` · ${esc(c.kra_pin)}` : ''}</span></span>
            <input type="number" min="0" step="1" class="camp-qty" data-qty="${c.id}" placeholder="Qty" aria-label="Quantity for ${esc(c.name)}" disabled></label>`).join('')}</div>
          <div id="quote-split" class="quote-split"></div>`
        : `<div class="callout">No camps yet. Add your camps (name, billed company, KRA PIN) under <a href="#/settings">Settings</a> first.</div>`}
      </div>
      <div id="one-co">${infoFields({}, suppliers, clients)}</div>
      <p class="error" id="err" style="margin-top:12px"></p>
      <div class="form-foot"><a class="btn ghost" href="#/">Cancel</a><button class="primary" type="submit">Create job</button></div>
    </form>`;
  const f = document.getElementById('newjob');
  wireClientAutofill(f, clients);
  trackDirty(f);
  let mode = 'one';
  const pick = document.getElementById('camp-pick');
  // Shows how the job splits into quotations: one per company, like the billing guide.
  const count = () => {
    const ticked = [...f.querySelectorAll('input[name=camp]')];
    ticked.forEach((x) => { const q = f.querySelector(`[data-qty="${x.value}"]`); q.disabled = !x.checked; });
    const on = ticked.filter((x) => x.checked);
    const byCo = new Map();
    for (const x of on) { if (!byCo.has(x.dataset.co)) byCo.set(x.dataset.co, []); byCo.get(x.dataset.co).push(x); }
    const el = document.getElementById('camp-count');
    if (el) el.textContent = on.length ? `${on.length} camp${on.length > 1 ? 's' : ''} → ${byCo.size} quotation${byCo.size > 1 ? 's' : ''}` : '';
    const split = document.getElementById('quote-split');
    if (split) split.innerHTML = byCo.size ? `<div class="lbl-like">Becomes ${byCo.size} separate quotation${byCo.size > 1 ? 's' : ''}</div><div class="split-grid">${[...byCo.entries()].map(([co, xs], i) => {
      const [name, pin] = co.split('|');
      return `<div class="bill-mini"><div class="k">Quotation ${i + 1}</div><b>${esc(name)}</b><div class="pin">${esc(pin)}</div>${xs.map((x) => { const q = f.querySelector(`[data-qty="${x.value}"]`).value; return `<div>${esc(x.dataset.name)}${q ? `: ${esc(q)}` : ''}</div>`; }).join('')}</div>`; }).join('')}</div>` : '';
  };
  f.addEventListener('input', (e) => { if (e.target.classList?.contains('camp-qty')) count(); });
  f.querySelectorAll('[data-for]').forEach((b) => b.addEventListener('click', () => {
    mode = b.dataset.for;
    f.querySelectorAll('[data-for]').forEach((x) => x.classList.toggle('on', x === b));
    pick.hidden = mode !== 'camps';
    // With camps, the company and KRA PIN come from each camp.
    for (const k of ['client', 'kra_pin', 'contact_name', 'contact_phone', 'contact_email']) {
      const lab = f[k].closest('label'); lab.hidden = mode === 'camps'; f[k].required = mode !== 'camps' && (k === 'client' || k === 'kra_pin');
    }
  }));
  f.addEventListener('change', count);
  document.getElementById('camps-all')?.addEventListener('click', () => { f.querySelectorAll('input[name=camp]').forEach((x) => { x.checked = true; }); count(); });
  document.getElementById('camps-none')?.addEventListener('click', () => { f.querySelectorAll('input[name=camp]').forEach((x) => { x.checked = false; }); count(); });
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = f.querySelector('[type=submit]'); btn.disabled = true;
    try {
      const body = formData(f);
      for (const k of Object.keys(body)) if (k === 'camp' || k === 'combine' || /^\d+$/.test(k)) delete body[k];
      if (mode === 'camps') {
        body.camps = [...f.querySelectorAll('input[name=camp]:checked')].map((x) => Number(x.value));
        if (!body.camps.length) throw new Error('Tick at least one camp');
        body.camp_qty = Object.fromEntries(body.camps.map((cid) => [cid, f.querySelector(`[data-qty="${cid}"]`).value]).filter(([, v]) => v !== ''));
        for (const k of ['client', 'kra_pin', 'contact_name', 'contact_phone', 'contact_email']) delete body[k];
      }
      const { id, ids } = await api('POST', '/api/jobs', body);
      await ctx.syncVersion?.();
      toast(ids && ids.length > 1 ? `Job created for ${ids.length} camps` : 'Job created'); location.hash = `#/job/${id}/files`;
    } catch (err) { document.getElementById('err').textContent = err.message; btn.disabled = false; }
  });
  f.item?.focus();
}

// ---------- job workspace ----------
const TABS = [['info', 'Job information'], ['files', 'Artwork & files'], ['quotes', 'Quotes & payments'], ['progress', 'Progress'], ['log', 'Activity log']];
let lastTab = 'quotes';

export async function viewJob(id, tabArg) {
  const tab = TABS.some(([t]) => t === tabArg) ? tabArg : lastTab;
  lastTab = tab;
  const data = await api('GET', `/api/jobs/${id}`);
  const { job: j, files, stages, activity } = data;
  j.has_lpo = !!j.lpo_number || files.some((f) => f.kind === 'LPO');
  const c = j.commission;
  const done = isCompleted(j);
  document.title = `${fullTitle(j)} · Soud`;
  const next = j.stage < 8 ? j.stage + 1 : null;
  const counts = { files: files.length, log: activity.length };

  $app.innerHTML = `
    <a class="back" href="#/">← All jobs</a>
    ${campBar(j, data.group || [])}
    <div class="job-head">
      <div class="grow">
        <div class="row" style="gap:8px;margin-bottom:8px"><span class="hint" style="font-weight:500">${esc(j.ref)}</span>
          <span class="tag ${done ? 'ok' : 'owed'}">${esc(statusText(j))}</span>${nowChip(j)}
          ${j.completed_at ? '<span class="tag muted">Filed as completed</span>' : ''}</div>
        <h1>${esc(j.item)}${j.camp ? ` <span class="camp-name">· ${esc(j.camp)}</span>` : ''}</h1>
        <div class="job-sub">${esc(j.client)}<span class="sep">·</span>${j.kra_pin ? `KRA ${esc(j.kra_pin)}` : '<span class="kra-missing">KRA PIN missing</span>'}<span class="sep">·</span><span class="muted">Printer: ${esc(j.supplier || 'not set')}</span></div>
      </div>
      <button id="pdf">Export PDF</button>
      ${whereNow(j).n === 1 ? '<button class="primary" id="go-sec" data-go=".quote-sec">Add the quotes</button>' : (next === 6 || whereNow(j).n === 2) && !j.has_lpo ? '<button class="primary" id="go-sec" data-go="#lpo">Upload the LPO</button>' : next ? `<button class="primary" id="advance">Mark “${esc(ctx.STAGES[next - 1])}” done</button>` : ''}
    </div>
    <div class="strip">
      <div><div class="lbl">Progress · step ${j.stage} of 8</div><div style="margin-top:10px">${progressBar(j.stage, done)}</div>
        <div class="row" style="margin-top:8px;gap:8px"><span class="hint">${next ? `Next: ${esc(ctx.STAGES[next - 1])}` : 'All stages done'}</span>
          ${next ? whoPill(next, (stages.find((s) => s.stage === next) || {}).assignee_id ?? null, data.users, 'With ') : ''}</div></div>
      <div><div class="lbl">Before (printer)</div><div class="val">${ksh(c.before)}</div></div>
      <div><div class="lbl">After (revised)</div><div class="val">${ksh(c.after)}</div></div>
      <div><div class="lbl">Commission</div><div class="val" style="color:var(--accent)">${ksh(c.expected)}</div></div>
      <div><div class="lbl">Outstanding</div><div class="val">${ksh(c.outstanding)}</div></div>
    </div>
    ${!j.kra_pin ? '<div class="warn" style="margin-bottom:12px">This job has no KRA PIN yet. Add it under Job information.</div>' : ''}
    <div class="job-layout">
      ${artPanel(j, [...files, ...(data.shared_art || [])])}
      <div class="job-main">
        ${descCard(j)}
        <nav class="tabs" role="tablist">${TABS.map(([t, label]) => `<button type="button" role="tab" data-tab="${t}" class="${t === tab ? 'on' : ''}">${label}${counts[t] ? `<span class="count">${counts[t]}</span>` : ''}</button>`).join('')}</nav>
        <div id="tab"></div>
      </div>
    </div>`;

  const reload = async (t = lastTab) => { await ctx.syncVersion?.(); const y = window.scrollY; await viewJob(id, t); window.scrollTo(0, y); };
  document.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => {
    history.replaceState(null, '', `#/job/${id}/${b.dataset.tab}`);
    lastTab = b.dataset.tab; viewJob(id, b.dataset.tab);
  }));
  document.getElementById('pdf').addEventListener('click', () => printJob(data));
  document.getElementById('go-sec')?.addEventListener('click', async (e) => {
    const target = e.currentTarget.dataset.go;
    if (lastTab !== 'quotes') { history.replaceState(null, '', `#/job/${id}/quotes`); lastTab = 'quotes'; await viewJob(id, 'quotes'); }
    document.querySelector(target)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  });
  document.getElementById('advance')?.addEventListener('click', (e) => guard(async () => {
    e.target.disabled = true;
    await api('POST', `/api/jobs/${id}/stages/${next}`, { done: true });
    toast(`${ctx.STAGES[next - 1]}: done`); await reload();
  }));

  wireWhoPills(document.querySelector('.strip'), id, () => reload());
  wireArtPanel(id, [...files, ...(data.shared_art || [])], reload);
  wireAddCamps(id, j, data.group || [], reload);
  const el = document.getElementById('tab');
  const ctxJob = { id, data, reload, el };
  ({ info: tabInfo, files: tabFiles, quotes: tabQuotes, progress: tabProgress, log: tabLog })[tab](ctxJob);
}

// ----- one job for several camps: switch between the camps -----
function campBar(j, group) {
  const add = `<details class="add-camps" id="add-camps"><summary class="btn sm">+ Add camps / lodges</summary><div class="add-camps-panel"><div class="hint">Loading camps…</div></div></details>`;
  if (group.length < 2) return `<div class="camp-bar solo"><span class="lbl">${j.camp ? `${esc(j.camp)} only` : 'One company'}</span><span class="spacer"></span>${add}</div>`;
  const camps = group.reduce((a, g) => a + (g.camp ? g.camp.split(', ').length : 1), 0);
  return `<div class="camp-bar"><span class="lbl">${camps} camps · ${group.length} invoices:</span>
    ${group.map((g) => { const w = whereNow(g); return `<a class="camp-pill ${g.id === j.id ? 'on' : ''}" href="#/job/${g.id}/quotes" title="${esc(g.client)} · KRA ${esc(g.kra_pin || '')}">
      <b>${esc(g.camp || g.client)}</b><span class="mini ${w.n ? 'now' : 'done'}">${w.n ? esc(w.label) : 'Done'}</span></a>`; }).join('')}<span class="spacer"></span>${add}</div>`;
}

function wireAddCamps(id, j, group, reload) {
  const box = document.getElementById('add-camps');
  if (!box) return;
  box.addEventListener('toggle', async () => {
    if (!box.open || box.dataset.ready) return;
    box.dataset.ready = '1';
    const { camps } = await api('GET', '/api/camps');
    const have = new Set((group.length ? group : [j]).flatMap((g) => (g.camp ? g.camp.split(', ') : [])));
    const free = camps.filter((c) => !have.has(c.name));
    const panel = box.querySelector('.add-camps-panel');
    if (!camps.length) { panel.innerHTML = '<div class="hint">No camps yet. Add them under <a href="#/settings">Settings</a>.</div>'; return; }
    if (!free.length) { panel.innerHTML = '<div class="hint">Every camp is already on this job.</div>'; return; }
    panel.innerHTML = `<div class="hint" style="margin-bottom:8px">Each camp gets its own quotes, LPO, delivery and payments. The artwork and description are shared.</div>
      <div class="add-camps-list">${free.map((c) => `<label class="camp-opt"><input type="checkbox" value="${c.id}"><span class="grow"><b>${esc(c.name)}</b><span class="hint">${esc(c.client)}</span></span><input type="number" min="0" class="camp-qty" data-qty="${c.id}" placeholder="Qty" aria-label="Quantity"></label>`).join('')}</div>
      <div class="hint" style="margin-top:8px">A camp owned by a company already on this job joins that company's quotation.</div>
      <div class="row" style="gap:8px;margin-top:10px"><button type="button" class="sm primary" id="add-camps-go">Add to this job</button></div>`;
    panel.querySelector('#add-camps-go').addEventListener('click', () => guard(async () => {
      const ids = [...panel.querySelectorAll('.add-camps-list input:checked')].map((x) => Number(x.value));
      if (!ids.length) throw new Error('Tick at least one camp');
      const camp_qty = Object.fromEntries(ids.map((cid) => [cid, panel.querySelector(`[data-qty="${cid}"]`).value]).filter(([, v]) => v !== ''));
      await api('POST', `/api/jobs/${id}/camps`, { camps: ids, camp_qty });
      toast(`${ids.length} camp${ids.length > 1 ? 's' : ''} added`); await reload();
    }));
  });
}

// ----- artwork on the left, job description on the right -----
const ART_ORDER = ['Final artwork', 'Print-ready', 'Revised artwork', 'Original artwork', 'Reference'];
const artFiles = (files) => ART_ORDER.flatMap((k) => files.filter((f) => f.kind === k));
const NEXT_ART = { 'Original artwork': 'Revised artwork', 'Revised artwork': 'Final artwork', 'Final artwork': 'Print-ready' };
const nextArtKind = (main) => (main ? NEXT_ART[main.kind] || main.kind : 'Original artwork');
const isImage = (ext) => ['png', 'jpg', 'jpeg', 'webp', 'gif'].includes(ext);
function artView(f, j) {
  if (!f) return `<div class="art-view empty" data-up-art role="button" tabindex="0">${thumbBox(null, '', '', 'No artwork yet')}<span class="hint">Click or drop the artwork here</span></div>`;
  const pic = isImage(f.ext) ? `<div class="thumb"><img src="/api/files/${f.id}" alt="${esc(j.item)}"></div>` : thumbBox({ id: f.id, ext: f.ext }, j.item);
  return `<a class="art-view" href="/api/files/${f.id}" target="_blank" rel="noopener" title="Open full size">${pic}</a>`;
}
function artPanel(j, files) {
  const arts = artFiles(files);
  const main = arts.find((f) => PREVIEWABLE.includes(f.ext)) || arts[0] || null;
  return `<aside class="card art-panel" id="art">
    <div class="kicker">Artwork</div>
    <div id="art-main">${artView(main, j)}</div>
    ${main ? `<div class="art-meta"><div class="grow"><div class="fc-kind" id="art-kind">${esc(main.kind)}</div><div class="name" id="art-name" title="${esc(main.name)}">${esc(main.name)}</div></div>
      <a class="btn sm" id="art-open" href="/api/files/${main.id}" target="_blank" rel="noopener">Full size</a></div>` : ''}
    ${arts.length > 1 ? `<div class="art-strip">${arts.map((f) => `<button type="button" class="art-pick ${f === main ? 'on' : ''}" data-art="${f.id}" title="${esc(f.kind)}: ${esc(f.name)}">${PREVIEWABLE.includes(f.ext) ? thumbBox({ id: f.id, ext: f.ext }, f.name) : `<div class="file-icon">${esc(f.ext || 'file')}</div>`}</button>`).join('')}</div>` : ''}
    <div class="art-up"><select id="art-kind-up" aria-label="Artwork type">${ART_ORDER.map((k) => `<option ${k === nextArtKind(main) ? 'selected' : ''}>${esc(k)}</option>`).join('')}</select>
      <button type="button" class="sm" id="art-upload">Upload artwork</button></div>
  </aside>`;
}
function wireArtPanel(id, files, reload) {
  const root = document.getElementById('art');
  if (!root) return;
  loadThumbs(root);
  const j = { item: document.querySelector('.job-head h1')?.textContent || '' };
  root.querySelectorAll('[data-art]').forEach((b) => b.addEventListener('click', () => {
    const f = files.find((x) => x.id === Number(b.dataset.art));
    document.getElementById('art-main').innerHTML = artView(f, j);
    loadThumbs(document.getElementById('art-main'));
    document.getElementById('art-kind').textContent = f.kind;
    document.getElementById('art-name').textContent = f.name;
    document.getElementById('art-open').href = `/api/files/${f.id}`;
    root.querySelectorAll('.art-pick').forEach((x) => x.classList.toggle('on', x === b));
  }));
  const up = (list) => guard(async () => {
    await uploadFiles(id, document.getElementById('art-kind-up').value, list);
    toast('Artwork uploaded'); await reload();
  });
  document.getElementById('art-upload').addEventListener('click', () => pickFiles(up, '.pdf,image/*,.ai,.psd,.eps,.svg'));
  const empty = root.querySelector('[data-up-art]');
  if (empty) { empty.addEventListener('click', () => pickFiles(up, '.pdf,image/*,.ai,.psd,.eps,.svg')); empty.addEventListener('keydown', (e) => { if (e.key === 'Enter') pickFiles(up); }); }
  dropZone(root, up);
}
function descCard(j) {
  const row = (label, value) => value ? `<div><div class="lbl">${label}</div><div class="v">${value}</div></div>` : '';
  const contact = [j.contact_name && esc(j.contact_name), j.contact_phone && `<a href="tel:${esc(j.contact_phone)}">${esc(j.contact_phone)}</a>`,
    j.contact_email && `<a href="mailto:${esc(j.contact_email)}">${esc(j.contact_email)}</a>`].filter(Boolean).join('<br>');
  return `<section class="card desc-card">
    <div class="section-title"><h2>Job description</h2><a class="btn sm" href="#/job/${j.id}/info">Edit</a></div>
    ${j.description ? `<p class="desc-text">${esc(j.description).replace(/\n/g, '<br>')}</p>` : '<p class="hint">No description yet. Add one under Edit.</p>'}
    <div class="spec-grid">
      ${row('Specifications', esc(j.dimensions || ''))}
      ${row('Quantity', j.qty != null ? esc(qtyFmt(j.qty)) : '')}
      ${row('Received', j.job_date ? fmtDate(j.job_date) : '')}
      ${row('Expected delivery', j.expected_delivery ? fmtDate(j.expected_delivery) : '')}
      ${row('Printer', esc(j.supplier || ''))}
      ${row('Contact', contact)}
      ${row('How it came in', j.via === 'Direct' ? 'Direct (no commission)' : 'Through us')}
    </div>
  </section>`;
}

// Choosing a quote document reads its total, so nobody has to type it. The figure stays editable in case the reading is off.
function wireAutoTotal(form) {
  const note = form.querySelector('.auto-total');
  const paste = form.querySelector('[data-paste]');
  const picked = form.querySelector('.picked');
  const use = async (file) => {
    if (!file) return;
    form._quoteFile = file;
    form.dispatchEvent(new Event('input', { bubbles: true }));
    const isImg = file.type.startsWith('image/');
    picked.innerHTML = `<div class="file-box">${isImg ? `<img class="paste-thumb" alt="">` : `<div class="file-icon">${esc((file.name.split('.').pop() || 'file').slice(0, 4))}</div>`}
      <div class="grow"><div class="name">${esc(file.name)}</div><div class="hint">Ready to save</div></div><button type="button" class="sm ghost" data-clear>Remove</button></div>`;
    if (isImg) picked.querySelector('img').src = URL.createObjectURL(file);
    picked.querySelector('[data-clear]').addEventListener('click', () => { form._quoteFile = null; picked.innerHTML = ''; note.textContent = ''; });
    const btn = form.querySelector('[type=submit]');
    note.className = 'hint auto-total'; note.textContent = 'Reading the total from the quote…'; btn.disabled = true;
    try {
      const found = await detectTotal(file);
      if (form._quoteFile !== file) return; // a different file was picked meanwhile
      if (found) {
        form.total.value = found.value;
        note.className = 'hint auto-total ok';
        note.textContent = `Found ${ksh(found.value)} on the quote. Check it matches, then save.`;
      } else {
        note.className = 'hint auto-total bad';
        note.textContent = 'Could not find a total on this quote. Please type it in.';
        form.total.focus();
      }
    } catch {
      note.className = 'hint auto-total bad'; note.textContent = 'Could not read this quote. Please type the total in.';
    } finally { btn.disabled = false; }
  };
  form.file.addEventListener('change', () => use(form.file.files[0]));
  form.querySelector('[data-choose]').addEventListener('click', () => form.file.click());
  // Pasting a screenshot: the image on the clipboard becomes the quote document.
  paste.addEventListener('paste', (e) => {
    e.preventDefault();
    const item = [...(e.clipboardData?.items || [])].find((i) => i.kind === 'file');
    const blob = item?.getAsFile();
    if (!blob) { toast('Nothing to paste. Copy the quote image first, then paste here.', true); return; }
    const ext = (blob.type.split('/')[1] || 'png').replace('jpeg', 'jpg');
    const named = blob.name && blob.name !== 'image.png' ? blob : new File([blob], `pasted-quote-${todayISO()}.${ext}`, { type: blob.type });
    use(named);
  });
  paste.addEventListener('beforeinput', (e) => { if (e.inputType !== 'insertFromPaste') e.preventDefault(); }); // keep the box text fixed
  paste.addEventListener('drop', (e) => e.preventDefault());
  dropZone(form, (files) => use(files[0]));
}

// ----- A. job information -----
function tabInfo({ id, data, reload, el }) {
  const { job: j, suppliers, clients } = data;
  el.innerHTML = `
    <form class="card" id="info">
      <div class="section-title"><h2>Job information</h2></div>
      ${infoFields(j, suppliers, clients)}
      <div class="fields" style="margin-top:18px">${field('notes', 'Internal notes', j.notes, { type: 'textarea', wide: true, ph: 'Anything your partner should know' })}</div>
      <div class="form-foot">
        <span class="hint spacer">Created ${when(j.created_at)} · last change ${when(j.updated_at)}</span>
        <button type="button" class="danger" id="del">Delete job</button>
        <button type="button" id="complete">${j.completed_at ? 'Move back to active' : 'Mark job as completed'}</button>
        <button class="primary" type="submit">Save changes</button>
      </div>
    </form>`;
  const f = document.getElementById('info');
  wireClientAutofill(f, clients);
  trackDirty(f);
  f.addEventListener('submit', (e) => { e.preventDefault(); guard(async () => { await api('PATCH', `/api/jobs/${id}`, formData(f)); toast('Saved'); await reload('info'); }); });
  document.getElementById('complete').addEventListener('click', () => guard(async () => {
    await api('POST', `/api/jobs/${id}/complete`, { completed: !j.completed_at }); toast(j.completed_at ? 'Moved back to active jobs' : 'Marked as completed'); await reload('info');
  }));
  armed(document.getElementById('del'), () => guard(async () => {
    await api('DELETE', `/api/jobs/${id}`, {}); await ctx.syncVersion?.(); toast('Job deleted'); location.hash = '#/';
  }));
}

// ----- B. artwork & files -----
let fileFilter = 'all';
function tabFiles({ id, data, reload, el }) {
  const { files, job: j } = data;
  const kinds = ctx.FILE_KINDS;
  if (fileFilter !== 'all' && !kinds.includes(fileFilter)) fileFilter = 'all';
  const likely = j.stage <= 1 ? 'Original artwork' : j.stage === 2 ? 'Revised artwork' : j.stage === 3 ? 'Final artwork' : j.stage <= 5 ? 'Print-ready' : 'LPO';
  const shown = files.filter((f) => fileFilter === 'all' || f.kind === fileFilter);
  el.innerHTML = `
    <div class="upload-bar" id="drop">
      <label>File type<select id="kind">${kinds.map((k) => `<option ${k === likely ? 'selected' : ''}>${esc(k)}</option>`).join('')}</select></label>
      <button class="primary" id="pick" type="button">Upload files</button>
      <span class="hint spacer">or drag files here. PDFs and images get a preview. Up to 30 MB each.</span>
    </div>
    <div class="chips" style="margin-bottom:16px">
      <button type="button" class="chip ${fileFilter === 'all' ? 'on' : ''}" data-k="all">All <span class="n">${files.length}</span></button>
      ${kinds.filter((k) => files.some((f) => f.kind === k)).map((k) => `<button type="button" class="chip ${fileFilter === k ? 'on' : ''}" data-k="${esc(k)}">${esc(k)} <span class="n">${files.filter((f) => f.kind === k).length}</span></button>`).join('')}
    </div>
    ${shown.length ? `<div class="file-grid">${shown.map((f) => `
      <div class="fc">
        <a href="/api/files/${f.id}" target="_blank" rel="noopener" style="display:block">${thumbBox(PREVIEWABLE.includes(f.ext) ? { id: f.id, ext: f.ext } : { id: f.id, ext: f.ext || 'file' }, f.name)}</a>
        <div class="fc-body"><div class="fc-kind">${esc(f.kind)}</div><div class="fc-name" title="${esc(f.name)}">${esc(f.name)}</div>
          <div class="fc-meta">${fmtDate(dayOf(f.created_at))}${f.user ? ` · ${esc(f.user)}` : ''} · ${fileSize(f.size)}</div></div>
        <div class="fc-actions">
          <a class="btn sm" href="/api/files/${f.id}" target="_blank" rel="noopener">${PREVIEWABLE.includes(f.ext) ? 'Preview' : 'Open'}</a>
          <a class="btn sm" href="/api/files/${f.id}?download=1">Download</a>
          <span class="spacer"></span><button type="button" class="sm danger" data-del="${f.id}">Delete</button>
        </div>
      </div>`).join('')}</div>`
    : `<div class="empty">${files.length ? 'No files of this type.' : 'No files yet. Upload the original artwork to get started.'}</div>`}`;
  loadThumbs(el);
  const up = (list) => guard(async () => {
    await uploadFiles(id, document.getElementById('kind').value, list);
    toast(list.length > 1 ? `${list.length} files uploaded` : 'File uploaded'); await reload('files');
  });
  document.getElementById('pick').addEventListener('click', () => pickFiles(up));
  dropZone(document.getElementById('drop'), up);
  el.querySelectorAll('[data-k]').forEach((b) => b.addEventListener('click', () => { fileFilter = b.dataset.k; tabFiles({ id, data, reload, el }); }));
  el.querySelectorAll('[data-del]').forEach((b) => armed(b, () => guard(async () => {
    await api('DELETE', `/api/files/${b.dataset.del}`, {}); toast('File deleted'); await reload('files');
  })));
}

// ----- C. quotes, LPO, printing & delivery, payments (in the order the job happens) -----
function tabQuotes({ id, data, reload, el }) {
  const { job: j, files, quotes, stages, users } = data;
  const c = j.commission;
  const assignee = (n) => (stages.find((s) => s.stage === n) || {}).assignee_id ?? null;
  const stageDone = (n) => stages.some((s) => s.stage === n && s.done);
  const latest = (kind) => files.find((f) => f.kind === kind) || null;
  // The uploaded document for a section, or a drop area to upload it.
  const fileBox = (kind, what, mode = '') => {
    const f = latest(kind);
    return f ? `<div class="file-box">${PREVIEWABLE.includes(f.ext) ? `<a href="/api/files/${f.id}" target="_blank" rel="noopener" class="mini-thumb">${thumbBox({ id: f.id, ext: f.ext }, f.name)}</a>` : `<div class="file-icon">${esc(f.ext || 'file')}</div>`}
        <div class="grow"><div class="name" title="${esc(f.name)}">${esc(f.name)}</div><div class="hint">Uploaded ${fmtDate(dayOf(f.created_at))}${f.user ? ` by ${esc(f.user)}` : ''}</div></div>
        <a class="btn sm" href="/api/files/${f.id}" target="_blank" rel="noopener">View</a>${mode === 'replace-quote' ? '' : `<button type="button" class="sm" data-up="${esc(kind)}">Replace</button>`}</div>`
      : `<div class="file-box drop" data-up="${esc(kind)}" role="button" tabindex="0">Upload the ${what} (PDF or image), or drop it here</div>`;
  };
  const qcard = (p, kind, title, help, what) => {
    if (p === 'aq' && j.no_after && j.aq_amount == null) {
      return `<div class="card quote-card no-after" data-q-none>
        <div class="kicker">${title}</div>
        <div class="no-after-box"><b>No After quote</b><span>The job continues on the printer's Before quote${c.before != null ? ` (${ksh(c.before)})` : ''}.</span></div>
        <p class="hint" style="margin-top:8px">The difference is KSh 0. If the printer pays you a commission anyway, use Adjust commission below.</p>
        <div class="form-foot" style="margin-top:14px"><button type="button" class="sm" id="undo-no-after">Add an After quote after all</button></div></div>`;
    }
    const amt = j[`${p}_amount`], vat = j[`${p}_vat`];
    const total = amt == null ? null : amt + (vat || 0);
    const f = latest(kind);
    const locked = total != null;
    return `<form class="card quote-card" data-q="${p}" data-kind="${esc(kind)}">
      <div class="kicker">${title}</div>
      <p class="hint" style="margin-top:4px">${help}</p>
      ${locked ? `${f ? fileBox(kind, what, 'replace-quote') : ''}
        <div class="totals"><span class="t">Total amount</span><span class="tv">${ksh(total)}</span></div>
        <p class="hint" style="margin-top:8px">${j[`${p}_date`] ? `Entered ${fmtDate(j[`${p}_date`])}. ` : ''}To change it, replace the quote.</p>
        <div class="form-foot" style="margin-top:14px"><button type="button" class="sm" data-replace="${p}">Replace quote</button></div>`
      : `<div class="new-quote">
          <div class="lbl-like">Quote document</div><div class="quote-in"><div class="paste-box" contenteditable="true" spellcheck="false" data-paste aria-label="Paste the quote here">Click here and paste a screenshot of the quote (Ctrl+V)</div>
            <div class="row" style="gap:8px;margin-top:8px"><button type="button" class="sm" data-choose>Choose a file</button><span class="hint">or drop a PDF / image on this card</span></div>
            <input type="file" name="file" accept=".pdf,image/*" hidden><div class="picked"></div></div>
          ${f ? `<p class="hint" style="margin-top:6px">Already uploaded: ${esc(f.name)}. Choose a file only to replace it.</p>` : ''}
          <label style="margin-top:12px">Total amount (KSh)<input name="total" type="number" step="any" min="0" required placeholder="Read from the quote when you choose it" style="font-weight:700;font-size:16px"></label><p class="hint auto-total" aria-live="polite"></p>
        </div>
        <div class="form-foot" style="margin-top:14px">${p === 'aq' ? '<button type="button" class="sm" id="no-after">No After quote</button>' : ''}<button class="primary sm" type="submit">Save ${p === 'bq' ? 'Before' : 'After'} quote</button></div>`}
    </form>`;
  };
  const here = whereNow(j).n;
  const nowTag = (n) => (here === n ? '<span class="now-tag">We are here</span>' : '');
  const nowCls = (n) => (here === n ? ' now-step' : '');
  const head = (n, title, done, extra = '', stage = null) => `<div class="section-title"><span class="step-num ${done ? 'done' : ''}">${done ? '✓' : n}</span><h2>${title}</h2>${nowTag(n)}${extra}${stage ? whoPill(stage, assignee(stage), users) : ''}</div>`;
  const opt = (v, cur) => `<option ${v === cur ? 'selected' : ''}>${v}</option>`;
  const fin = (label, value, cls = '', sub = '') => `<div class="fin ${cls}"><div class="lbl">${label}</div><div class="val">${value}</div>${sub ? `<div class="sub">${sub}</div>` : ''}</div>`;
  const commState = c.status === 'received' ? ['Received in full', 'ok'] : c.received > 0 ? ['Part received', 'owed'] : c.expected === 0 ? ['No commission', 'muted'] : ['Not received yet', ''];
  // A running status note: the latest one shows big, earlier updates stay listed underneath.
  const noteBlock = (name, current, prefix, ph) => {
    const past = data.activity.filter((a) => a.action.startsWith(prefix));
    const latestUp = past[0];
    return `${current ? `<div class="note-now"><div class="note-text">${esc(current)}</div>${latestUp ? `<div class="hint">${latestUp.user ? esc(latestUp.user) + ' · ' : ''}${when(latestUp.at)}</div>` : ''}</div>` : ''}
      <label class="note-input">${current ? 'Update the note' : 'Add a note'}<textarea name="${name}" rows="2" placeholder="${esc(ph)}">${esc(current || '')}</textarea></label>
      ${past.length > 1 ? `<details class="note-hist"><summary>Earlier updates (${past.length - 1})</summary><ul>${past.slice(1, 11).map((a) => `<li><span>${esc(a.action.slice(prefix.length))}</span><span class="hint">${a.user ? esc(a.user) + ' · ' : ''}${when(a.at)}</span></li>`).join('')}</ul></details>` : ''}`;
  };

  const w = whereNow(j);
  const statusBar = `<div class="card status-bar">
      <div class="row" style="gap:10px;flex-wrap:wrap"><b>Status update</b><span class="hint spacer">Click where this job is now.${w.manual ? '' : ' (Worked out automatically until you choose.)'}</span>
        ${w.manual ? '<button type="button" class="sm ghost" data-here="">Back to automatic</button>' : ''}</div>
      <div class="status-steps">${[...SECTIONS, 'Done'].map((name, i) => { const n = i + 1; const on = n <= 4 ? w.n === n : w.n === 0;
        return `<button type="button" class="st ${on ? (n === 5 ? 'on done' : 'on') : ''}" data-here="${n}">${n <= 4 ? `<span class="num">${n}</span>` : '✓ '}${esc(name)}</button>`; }).join('')}</div>
    </div>`;
  const cq = (() => { try { return j.camp_qty ? JSON.parse(j.camp_qty) : {}; } catch { return {}; } })();
  const campNames = j.camp ? j.camp.split(', ') : [];
  const billTo = `<form class="card bill-to" id="billto">
      <div class="bill-grid">
        <div><div class="k">Bill to</div><div class="co">${esc(j.client)}</div>
          <div class="k" style="margin-top:8px">KRA PIN</div><div class="pin">${j.kra_pin ? esc(j.kra_pin) : '<span class="kra-missing">missing</span>'}</div></div>
        <div><div class="k">Job for (camp)</div>
          ${campNames.length ? `<div class="jobfor">${campNames.map((n) => `<label class="jf-row"><span>${esc(n)}</span><input type="number" min="0" name="q:${esc(n)}" value="${cq[n] ?? ''}" placeholder="Qty" aria-label="Quantity for ${esc(n)}"></label>`).join('')}</div>
            <div class="row" style="gap:8px;margin-top:8px"><button class="sm" type="submit">Save quantities</button>${Object.keys(cq).length ? `<span class="hint">Total ${Object.values(cq).reduce((a, n) => a + n, 0)}</span>` : ''}</div>`
          : `<div class="hint">${j.client && /SOROI LIMITED/i.test(j.client) ? 'Soroi Collection as a whole' : 'No camp set. Use “+ Add camps / lodges” at the top to pick the camp(s).'}</div>`}
        </div>
      </div>
      <p class="hint" style="margin-top:10px">Put this company name, KRA PIN and camp on the printer's quotation, the invoice and the eTIMS invoice. One quotation per company.</p>
    </form>`;
  el.innerHTML = `
    ${billTo}
    ${statusBar}
    ${c.warnings.map((w) => `<div class="warn">${esc(w)}</div>`).join('')}
    <div class="quote-sec${nowCls(1)}">
    <div class="row flow-label" style="margin-top:${c.warnings.length ? 16 : 0}px"><span class="spacer">1 · Quotes ${nowTag(1)}</span>${whoPill(stageDone(4) ? 5 : 4, assignee(stageDone(4) ? 5 : 4), users)}</div>
    <div class="grid-2" style="margin-bottom:16px">
      ${qcard('bq', 'Before quote', 'Before · Original printer quote', 'What the printer charges. Paste or upload their quotation and the total is read from it.', "printer's quote")}
      ${qcard('aq', 'After quote', 'After · Revised client quote', 'Your revised quotation to the client. The total is read from the file.', 'revised quote')}
    </div>
    <div class="fin-strip card">
      <div><span class="lbl">Difference (your commission)</span><span class="val" style="color:var(--accent)">${ksh(c.expected)}</span>
        <span class="hint">${c.mode === 'fixed' ? 'Set by hand' : j.via === 'Direct' ? 'Direct job: no commission' : 'After minus Before, worked out automatically'}</span></div>
      <button type="button" class="sm" id="adj">Adjust commission</button>
    </div>
    <div id="panel"></div>
    </div>

    <form class="card${nowCls(2)}" id="lpo" style="margin-top:16px">
      ${head(2, 'LPO from the client', stageDone(6) && j.has_lpo, stageDone(7) && !j.has_lpo ? '<span class="tag owed">No LPO uploaded</span>' : '', 6)}
      ${fileBox('LPO', 'LPO')}
      <div class="fields">${field('lpo_number', 'LPO number', j.lpo_number)}${field('lpo_date', 'LPO date', j.lpo_date, { type: 'date' })}${field('lpo_amount', 'LPO amount (KSh)', j.lpo_amount, { type: 'number' })}</div>
      <div class="form-foot"><button class="sm primary" type="submit">Save LPO</button></div>
    </form>

    <form class="card note-card${nowCls(3)}" id="printing" style="margin-top:16px">
      ${head(3, 'Printing & delivery', stageDone(7), stageDone(7) ? '<span class="tag ok">Delivered</span>' : '', 7)}
      ${noteBlock('delivery_note', j.delivery_note, 'Delivery update: ', 'Where has it reached? e.g. At the printer, delivery yet to confirm')}
      <div class="form-foot">${stageDone(7) ? '' : '<button type="button" class="sm" id="mark-delivered">Mark as delivered</button>'}<button class="sm primary" type="submit">Save note</button></div>
    </form>

    <form class="card note-card${nowCls(4)}" id="payments" style="margin-top:16px">
      ${head(4, 'Payments', c.status === 'received', `<span class="tag ${commState[1]}">Commission: ${commState[0]}</span>`, 8)}
      ${noteBlock('payment_note', j.payment_note, 'Payment update: ', 'Where has it reached? e.g. Printer paid 50%, commission not yet sent')}
      <div class="hint pay-line">Commission on this job: <b>${ksh(c.expected)}</b>${c.received ? ` · received ${ksh(c.received)}` : ''}</div>
      <div class="form-foot">${c.expected > 0 && c.status !== 'received' ? '<button type="button" class="sm" id="fullpaid">Commission received in full</button>' : ''}<button class="sm primary" type="submit">Save note</button></div>
    </form>
    ${quotes.length ? `<div class="card" style="margin-top:16px"><div class="section-title"><h2>Earlier supplier quotes</h2><span class="hint">Recorded before the redesign, kept for reference.</span></div>
      <table class="data"><thead><tr><th>Supplier</th><th class="r">Amount</th><th>Notes</th><th>Added</th></tr></thead><tbody>
      ${quotes.map((q) => `<tr><td>${esc(q.supplier)}${q.chosen ? ' <span class="tag">chosen</span>' : ''}</td><td class="r">${ksh(q.amount)}</td><td>${esc(q.notes || '')}</td><td>${fmtDate(dayOf(q.created_at))}</td></tr>`).join('')}
      </tbody></table></div>` : ''}`;
  loadThumbs(el);
  wireWhoPills(el, id, () => reload('quotes'));

  // Ticks a stage when the matching section is filled in, so the progress tracker keeps up.
  const tick = async (n, on) => { if (!stageDone(n)) await api('POST', `/api/jobs/${id}/stages/${n}`, { done: true, ...(on ? { done_on: on } : {}) }); };

  el.querySelectorAll('form[data-q]').forEach((f) => {
    const p = f.dataset.q;
    if (!f.total) return; // saved quotes are read-only
    trackDirty(f);
    wireAutoTotal(f);
    f.addEventListener('submit', (e) => { e.preventDefault(); guard(async () => {
      const file = f._quoteFile;
      if (!file && !latest(f.dataset.kind)) throw new Error('Please choose the quote document to upload');
      const btn = f.querySelector('[type=submit]'); btn.disabled = true;
      try {
        if (file) await uploadFiles(id, f.dataset.kind, [file]);
        await api('PATCH', `/api/jobs/${id}`, { [`${p}_amount`]: f.total.value, [`${p}_vat`]: null, [`${p}_date`]: todayISO() });
      } finally { btn.disabled = false; }
      toast(`${p === 'bq' ? 'Before' : 'After'} quote saved`); await reload('quotes');
    }); });
  });
  document.getElementById('billto')?.addEventListener('submit', (e) => { e.preventDefault(); guard(async () => {
    const q = {};
    for (const inp of e.target.querySelectorAll('input[name^="q:"]')) if (inp.value !== '') q[inp.name.slice(2)] = Number(inp.value);
    await api('PATCH', `/api/jobs/${id}`, { camp_qty: Object.keys(q).length ? q : null }); toast('Quantities saved'); await reload('quotes');
  }); });
  el.querySelectorAll('[data-here]').forEach((b) => b.addEventListener('click', () => guard(async () => {
    const v = b.dataset.here === '' ? null : Number(b.dataset.here);
    await api('PATCH', `/api/jobs/${id}`, { here: v });
    toast(v == null ? 'Status worked out automatically again' : `Status: ${v === 5 ? 'Done' : SECTIONS[v - 1]}`); await reload('quotes');
    if (v && v <= 4) document.querySelector('.now-step')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  })));
  document.getElementById('no-after')?.addEventListener('click', () => guard(async () => {
    await api('PATCH', `/api/jobs/${id}`, { no_after: true }); toast('No After quote: continuing on the Before quote'); await reload('quotes');
  }));
  document.getElementById('undo-no-after')?.addEventListener('click', () => guard(async () => {
    await api('PATCH', `/api/jobs/${id}`, { no_after: false }); await reload('quotes');
  }));
  // "Replace quote" reopens the card for a new document and total.
  el.querySelectorAll('[data-replace]').forEach((b) => b.addEventListener('click', () => {
    const p = b.dataset.replace;
    const form = el.querySelector(`form[data-q="${p}"]`);
    const kind = form.dataset.kind;
    form.querySelector('.totals').outerHTML = '';
    form.querySelector('.form-foot').outerHTML = `<div class="new-quote" style="margin-top:12px">
        <div class="lbl-like">New quote document</div><div class="quote-in"><div class="paste-box" contenteditable="true" spellcheck="false" data-paste aria-label="Paste the quote here">Click here and paste a screenshot of the quote (Ctrl+V)</div>
            <div class="row" style="gap:8px;margin-top:8px"><button type="button" class="sm" data-choose>Choose a file</button><span class="hint">or drop a PDF / image on this card</span></div>
            <input type="file" name="file" accept=".pdf,image/*" hidden><div class="picked"></div></div>
        <label style="margin-top:12px">New total amount (KSh)<input name="total" type="number" step="any" min="0" required placeholder="Read from the quote when you choose it" style="font-weight:700;font-size:16px"></label><p class="hint auto-total" aria-live="polite"></p>
      </div>
      <div class="form-foot" style="margin-top:14px"><button type="button" class="sm ghost" data-cancel-replace>Cancel</button><button class="primary sm" type="submit">Save new quote</button></div>`;
    form.querySelectorAll('p.hint')[1]?.remove();
    form.querySelector('[data-cancel-replace]').addEventListener('click', () => reload('quotes'));
    trackDirty(form);
    wireAutoTotal(form);
    form.addEventListener('submit', (e) => { e.preventDefault(); guard(async () => {
      if (!form._quoteFile) throw new Error('Please paste or choose the new quote first');
      await uploadFiles(id, kind, [form._quoteFile]);
      await api('PATCH', `/api/jobs/${id}`, { [`${p}_amount`]: form.total.value, [`${p}_vat`]: null, [`${p}_date`]: todayISO() });
      toast('Quote replaced'); await reload('quotes');
    }); });
  }));
  el.querySelectorAll('[data-up]').forEach((b) => {
    const kind = b.dataset.up;
    const up = (list) => guard(async () => {
      await uploadFiles(id, kind, [list[0]]);
      if (kind === 'LPO') await tick(6);
      toast(`${kind} uploaded`); await reload('quotes');
    });
    b.addEventListener('click', () => pickFiles(up, '.pdf,image/*'));
    b.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pickFiles(up, '.pdf,image/*'); } });
    if (b.classList.contains('drop')) dropZone(b, up);
  });
  const panel = document.getElementById('panel');
  document.getElementById('adj').addEventListener('click', () => {
    panel.innerHTML = `<form class="inline-panel" id="adjf" style="margin-top:12px">
      <div class="fields" style="grid-template-columns:repeat(auto-fill,minmax(200px,1fr))">
        ${field('commission_fixed', 'Agreed commission (KSh)', c.expected, { type: 'number', req: true, attrs: 'min="-1000000000"' })}
        ${field('reason', 'Reason for the change', '', { req: true, ph: 'e.g. Agreed with printer on 9 Dec' })}
      </div>
      <div class="form-foot">${c.mode === 'fixed' ? '<button type="button" class="sm ghost" id="auto">Go back to automatic</button>' : ''}<button type="button" class="sm ghost" id="cancel">Cancel</button><button class="sm primary" type="submit">Save commission</button></div></form>`;
    const f = document.getElementById('adjf'); trackDirty(f); f.commission_fixed.focus();
    f.addEventListener('submit', (e) => { e.preventDefault(); guard(async () => { await api('PATCH', `/api/jobs/${id}`, formData(f)); toast('Commission updated'); await reload('quotes'); }); });
    document.getElementById('cancel').addEventListener('click', () => { panel.innerHTML = ''; });
    document.getElementById('auto')?.addEventListener('click', () => guard(async () => { await api('PATCH', `/api/jobs/${id}`, { commission_fixed: null }); toast('Back to automatic'); await reload('quotes'); }));
  });
  const save = (formId, msg, after) => {
    const f = document.getElementById(formId); trackDirty(f);
    f.addEventListener('submit', (e) => { e.preventDefault(); guard(async () => {
      const body = formData(f);
      await api('PATCH', `/api/jobs/${id}`, body);
      if (after) await after(body);
      toast(msg); await reload('quotes');
    }); });
    return f;
  };
  save('lpo', 'LPO saved', async (b) => { if (b.lpo_number || latest('LPO')) await tick(6, b.lpo_date); });
  save('printing', 'Note saved');
  save('payments', 'Note saved');
  document.getElementById('mark-delivered')?.addEventListener('click', () => guard(async () => {
    await tick(7, todayISO()); toast('Marked as delivered'); await reload('quotes');
  }));
  document.getElementById('fullpaid')?.addEventListener('click', () => guard(async () => {
    await api('PATCH', `/api/jobs/${id}`, { commission_received_amount: c.expected, commission_received_date: todayISO() });
    await tick(8, todayISO()); toast('Commission marked as received'); await reload('quotes');
  }));
}

// ----- D. progress tracker -----
function tabProgress({ id, data, reload, el }) {
  const { job: j, stages, users } = data;
  const by = new Map(stages.map((s) => [s.stage, s]));
  const current = j.stage < 8 ? j.stage + 1 : null;
  el.innerHTML = `
    <div class="card tracker">
      ${ctx.STAGES.map((name, i) => {
        const n = i + 1; const s = by.get(n) || {}; const done = !!s.done;
        const meta = done ? `Done${s.done_on ? ` on ${fmtDate(s.done_on)}` : ''}${s.user ? ` · updated by ${esc(s.user)}` : ''}`
          : n === current ? 'Up next' : 'Not done yet';
        return `<div class="stage ${done ? 'done' : ''} ${n === current ? 'current' : ''}" data-n="${n}">
          <button type="button" class="stage-dot" data-toggle="${n}" aria-label="${done ? 'Mark not done' : 'Mark done'}: ${esc(name)}" title="${done ? 'Click to mark not done' : 'Click to mark done'}">${done ? '✓' : ''}</button>
          <div class="stage-main">
            <div class="stage-name">${n}. ${esc(name)} ${n === current ? '<span class="tag dark">Current</span>' : ''} ${whoPill(n, s.assignee_id ?? null, users)}</div>
            <div class="stage-meta">${meta} · <button type="button" class="link" data-edit="${n}" style="font-size:13px">${s.notes ? 'Edit note' : 'Add date or note'}</button></div>
            ${s.notes ? `<div class="stage-note">${esc(s.notes)}</div>` : ''}
            <form class="stage-edit" data-form="${n}" hidden>
              <label>Completion date<input type="date" name="done_on" value="${esc(s.done_on || '')}"></label>
              <label>Notes<textarea name="notes" rows="1" placeholder="e.g. Client approved by email">${esc(s.notes || '')}</textarea></label>
              <div class="row" style="gap:6px"><button type="button" class="sm ghost" data-cancel="${n}">Cancel</button><button class="sm primary" type="submit">Save</button></div>
            </form>
          </div>
        </div>`;
      }).join('')}
    </div>
    <p class="hint" style="margin-top:12px">Stages can be ticked in any order. The current stage is the one after the highest stage done. Ticking “Commission received” without recording a payment counts the full commission as paid.</p>`;
  wireWhoPills(el, id, () => reload('progress'));
  el.querySelectorAll('[data-toggle]').forEach((b) => b.addEventListener('click', () => guard(async () => {
    const n = Number(b.dataset.toggle); const s = by.get(n);
    if (n === 1 && s?.done) { toast('A job always starts as received. You can change its date instead.', true); return; }
    b.disabled = true;
    await api('POST', `/api/jobs/${id}/stages/${n}`, { done: !s?.done });
    await reload('progress');
  })));
  el.querySelectorAll('[data-edit]').forEach((b) => b.addEventListener('click', () => {
    const f = el.querySelector(`[data-form="${b.dataset.edit}"]`); f.hidden = !f.hidden; if (!f.hidden) f.notes.focus();
  }));
  el.querySelectorAll('[data-cancel]').forEach((b) => b.addEventListener('click', () => { el.querySelector(`[data-form="${b.dataset.cancel}"]`).hidden = true; }));
  el.querySelectorAll('form[data-form]').forEach((f) => {
    trackDirty(f);
    f.addEventListener('submit', (e) => { e.preventDefault(); guard(async () => {
      const n = Number(f.dataset.form); const body = formData(f);
      if (body.done_on && !by.get(n)?.done) body.done = true; // giving a date marks the stage done
      await api('POST', `/api/jobs/${id}/stages/${n}`, body); toast('Stage updated'); await reload('progress');
    }); });
  });
}

// ----- E. activity log -----
function tabLog({ data, el }) {
  const { activity } = data;
  el.innerHTML = activity.length ? `<div class="card log">${activity.map((a) => `
    <div class="log-row"><span class="when">${when(a.at)}</span><span class="user">${esc(a.user || 'System')}</span><span>${esc(a.action)}</span></div>`).join('')}</div>`
    : '<div class="empty">Nothing recorded yet.</div>';
}

// ----- Export one job as PDF (print) -----
function printJob({ job: j, stages, activity, files }) {
  const c = j.commission;
  const by = new Map(stages.map((s) => [s.stage, s]));
  const kv = (pairs) => `<div class="kv">${pairs.map(([k, v]) => `<span>${k}</span><span>${esc(v ?? '') || '—'}</span>`).join('')}</div>`;
  printHtml(`${j.ref} ${fullTitle(j)}`, `
    <h1>${esc(j.item)}</h1>
    <div class="p-sub"><b>${esc(j.client)}</b> · ${esc(kraText(j))} · ${esc(j.ref)} · ${esc(statusText(j))}</div>
    <h2>Job information</h2>
    ${kv([['Billed company', j.client], ['KRA PIN', j.kra_pin], ['Contact person', j.contact_name], ['Phone', j.contact_phone], ['Email', j.contact_email],
      ['Printer / supplier', j.supplier], ['Quantity', qtyFmt(j.qty)], ['Specifications', j.dimensions], ['Date received', fmtDate(jobDate(j))],
      ['Expected delivery', fmtDate(j.expected_delivery)], ['LPO', [j.lpo_number, fmtDate(j.lpo_date), j.lpo_amount != null ? ksh(j.lpo_amount) : ''].filter(Boolean).join(' · ')], ['Description', j.description]])}
    <h2>Quotations and commission</h2>
    <table><thead><tr><th></th><th class="r">Total</th></tr></thead><tbody>
      <tr><td>Before (printer)</td><td class="r">${ksh(c.before)}</td></tr>
      <tr><td>After (revised)</td><td class="r">${ksh(c.after)}</td></tr>
    </tbody></table>
    <div style="height:8pt"></div>
    ${kv([['Difference', ksh(c.difference)], ['Agreed commission', `${ksh(c.expected)}${c.mode === 'fixed' ? ' (set by hand)' : ''}`], ['Commission received', ksh(c.received)], ['Outstanding', ksh(c.outstanding)]])}
    <h2>Progress</h2>
    <table><thead><tr><th>Stage</th><th>Done</th><th>Date</th><th>By</th><th>Notes</th></tr></thead><tbody>
      ${ctx.STAGES.map((n, i) => { const s = by.get(i + 1) || {}; return `<tr><td>${i + 1}. ${esc(n)}</td><td>${s.done ? 'Yes' : ''}</td><td>${fmtDate(s.done_on)}</td><td>${esc(s.user || '')}</td><td>${esc(s.notes || '')}</td></tr>`; }).join('')}
    </tbody></table>
    <h2>Files (${files.length})</h2>
    ${files.length ? `<table><tbody>${files.map((f) => `<tr><td>${esc(f.kind)}</td><td>${esc(f.name)}</td><td>${fmtDate(dayOf(f.created_at))}</td><td>${esc(f.user || '')}</td></tr>`).join('')}</tbody></table>` : '<p>None</p>'}
    <h2>Activity log</h2>
    <table><tbody>${activity.slice(0, 60).map((a) => `<tr><td style="white-space:nowrap">${when(a.at)}</td><td>${esc(a.user || 'System')}</td><td>${esc(a.action)}</td></tr>`).join('')}</tbody></table>`);
}
export { downloadXlsx, jobRows };
