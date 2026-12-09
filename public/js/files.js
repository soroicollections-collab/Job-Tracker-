// Every file across all jobs, with search and a filter by file type.
import { ctx, $app, api, esc, fmtDate, dayOf, fileSize, thumbBox, loadThumbs, PREVIEWABLE, ICON } from './core.js';

const state = { kind: 'all', q: '' };
export async function viewFiles() {
  const { files } = await api('GET', '/api/files');
  const kinds = ctx.FILE_KINDS.filter((k) => files.some((f) => f.kind === k));
  $app.innerHTML = `
    <div class="page-head"><div class="grow"><div class="date">All jobs</div><h1>Files</h1></div></div>
    <div class="filters">
      <label class="search">${ICON.search}<input type="search" id="q" placeholder="Search file, job, company, KRA PIN…" value="${esc(state.q)}" aria-label="Search files"></label>
    </div>
    <div class="chips" style="margin-bottom:20px">
      <button type="button" class="chip ${state.kind === 'all' ? 'on' : ''}" data-k="all">All <span class="n">${files.length}</span></button>
      ${kinds.map((k) => `<button type="button" class="chip ${state.kind === k ? 'on' : ''}" data-k="${esc(k)}">${esc(k)} <span class="n">${files.filter((f) => f.kind === k).length}</span></button>`).join('')}
    </div>
    <div id="files"></div>`;
  const render = () => {
    const q = state.q.trim().toLowerCase();
    const list = files.filter((f) => (state.kind === 'all' || f.kind === state.kind)
      && (!q || [f.name, f.item, f.client, f.kra_pin, f.supplier].some((v) => v && v.toLowerCase().includes(q))));
    const el = document.getElementById('files');
    el.innerHTML = list.length ? `<div class="file-grid">${list.map((f) => `
      <div class="fc">
        <a href="/api/files/${f.id}" target="_blank" rel="noopener" style="display:block">${thumbBox({ id: f.id, ext: f.ext || 'file' }, f.name)}</a>
        <div class="fc-body"><div class="fc-kind">${esc(f.kind)}</div><div class="fc-name" title="${esc(f.name)}">${esc(f.name)}</div>
          <div class="fc-meta"><a href="#/job/${f.job_id}/files">${esc(f.item)}</a> · ${esc(f.client)}</div>
          <div class="fc-meta">${fmtDate(dayOf(f.created_at))}${f.user ? ` · ${esc(f.user)}` : ''} · ${fileSize(f.size)}</div></div>
        <div class="fc-actions"><a class="btn sm" href="/api/files/${f.id}" target="_blank" rel="noopener">${PREVIEWABLE.includes(f.ext) ? 'Preview' : 'Open'}</a>
          <a class="btn sm" href="/api/files/${f.id}?download=1">Download</a></div>
      </div>`).join('')}</div>`
      : `<div class="empty">${files.length ? 'No files match.' : 'No files yet. Open a job and upload artwork or quotations.'}</div>`;
    loadThumbs(el);
  };
  document.getElementById('q').addEventListener('input', (e) => { state.q = e.target.value; render(); });
  document.querySelectorAll('[data-k]').forEach((b) => b.addEventListener('click', () => {
    state.kind = b.dataset.k; document.querySelectorAll('[data-k]').forEach((x) => x.classList.toggle('on', x === b)); render();
  }));
  render();
}
