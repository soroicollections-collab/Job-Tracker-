// Settings: who can log in, password, backups and full export.
import { ctx, $app, api, esc, toast, formData, armed, guard, downloadXlsx, jobRows, todayISO } from './core.js';

export async function viewSettings() {
  const [{ users }, { camps }] = await Promise.all([api('GET', '/api/settings'), api('GET', '/api/camps')]);
  $app.innerHTML = `
    <div class="page-head"><div class="grow"><div class="date">Account and data</div><h1>Settings</h1></div></div>
    <div class="grid-2" style="align-items:start">
      <div class="stack">
        <div class="card stack">
          <h2>People who can log in</h2>
          <p class="hint">Everyone here can see and change all jobs. Both partners see each other's changes within a few seconds.</p>
          <div>${users.map((u) => `<div class="row" style="padding:10px 0;border-top:1px solid var(--line-soft)">
            <span class="avatar">${esc((u.name || '?')[0].toUpperCase())}</span>
            <span class="spacer"><b>${esc(u.name)}</b> <span class="hint">${esc(u.username)}</span></span>
            ${u.id === ctx.ME.id ? '<span class="tag">You</span>' : `<button type="button" class="sm danger" data-deluser="${u.id}">Remove</button>`}</div>`).join('')}</div>
          <details>
            <summary style="cursor:pointer;font-weight:600;font-size:14px">+ Add a person</summary>
            <form id="userform" class="stack" style="margin-top:12px">
              <label>Name<input name="name" required></label>
              <label>Username<input name="username" required></label>
              <label>Temporary password<input name="password" type="text" minlength="8" required></label>
              <p class="hint">Give them the username and password yourself. They can change the password here after logging in.</p>
              <div><button class="sm primary" type="submit">Add person</button></div>
            </form>
          </details>
        </div>
        <form class="card stack" id="pwform">
          <h2>Change my password</h2>
          <label>Current password<input name="current" type="password" autocomplete="current-password" required></label>
          <label>New password <span class="hint">(at least 8 characters)</span><input name="password" type="password" autocomplete="new-password" minlength="8" required></label>
          <div><button class="sm primary" type="submit">Change password</button></div>
        </form>
      </div>
      <div class="stack">
      <div class="card stack" id="camps">
        <h2>Camps</h2>
        <p class="hint">Camps you print for (for example the Soroi camps) and the company each one is billed to. When a job is for several camps, you pick them on the new-job page and each camp gets its own quotes, LPO, delivery and payments. Camps billed to the same company can share one invoice.</p>
        ${camps.length ? `<table class="data camp-table"><thead><tr><th>Camp</th><th>Billed company</th><th>KRA PIN</th><th></th></tr></thead><tbody>
          ${camps.map((c) => `<tr data-camp="${c.id}"><td><b>${esc(c.name)}</b></td><td>${esc(c.client)}</td><td>${esc(c.kra_pin || '')}</td>
            <td class="r" style="white-space:nowrap"><button type="button" class="sm" data-editcamp="${c.id}">Edit</button> <button type="button" class="sm danger" data-delcamp="${c.id}">Remove</button></td></tr>`).join('')}
        </tbody></table>` : '<p class="hint"><b>No camps yet.</b> Add your camps below.</p>'}
        <form id="campform" class="stack">
          <input type="hidden" name="id">
          <div class="fields" style="grid-template-columns:repeat(3,minmax(0,1fr));gap:10px">
            <label>Camp name<input name="name" required placeholder="e.g. Mara Bush Camp" list="camp-co"></label>
            <label>Billed company<input name="client" required placeholder="e.g. Soroi Mara Ltd" list="camp-co"></label>
            <label>KRA PIN<input name="kra_pin" required maxlength="11" placeholder="P051234567X" style="text-transform:uppercase"></label>
          </div>
          <datalist id="camp-co">${[...new Set(camps.map((c) => c.client))].map((x) => `<option value="${esc(x)}">`).join('')}</datalist>
          <div class="row" style="gap:8px"><button class="sm primary" type="submit" id="campsave">Add camp</button><button type="button" class="sm ghost" id="campcancel" hidden>Cancel</button>
            <span class="hint">Tip: camps on one invoice (like the Mara camps) use the same company and KRA PIN.</span></div>
        </form>
      </div>
      <div class="card stack">
        <h2>Backups and exports</h2>
        <p class="hint">Your data lives in Supabase, which also keeps its own daily backups on paid plans. Download a copy here any time.</p>
        <div class="row"><button type="button" id="xlsx">Export all jobs to Excel</button><a class="btn" href="/api/backup">Download full backup (JSON)</a></div>
        <p class="hint">The full backup holds every job, quote, stage, note and activity record. Attached files stay in storage and are listed by name.</p>
        <div class="callout">Security: after 5 wrong passwords an account is locked for 15 minutes.</div>
      </div>
      </div>
    </div>`;
  const cf = document.getElementById('campform');
  cf.kra_pin.addEventListener('blur', () => { cf.kra_pin.value = cf.kra_pin.value.toUpperCase().replace(/\s+/g, ''); });
  // Picking an existing company fills in its KRA PIN.
  cf.client.addEventListener('change', () => { const m = camps.find((c) => c.client.toLowerCase() === cf.client.value.trim().toLowerCase()); if (m && !cf.kra_pin.value) cf.kra_pin.value = m.kra_pin || ''; });
  cf.addEventListener('submit', (e) => { e.preventDefault(); guard(async () => {
    const b = formData(cf); const id = b.id; delete b.id;
    if (id) await api('PATCH', `/api/camps/${id}`, b); else await api('POST', '/api/camps', b);
    toast(id ? 'Camp updated' : 'Camp added'); await viewSettings(); document.getElementById('campform').name.focus();
  }); });
  document.querySelectorAll('[data-editcamp]').forEach((b) => b.addEventListener('click', () => {
    const c = camps.find((x) => x.id === Number(b.dataset.editcamp));
    cf.id.value = c.id; cf.name.value = c.name; cf.client.value = c.client; cf.kra_pin.value = c.kra_pin || '';
    document.getElementById('campsave').textContent = 'Save camp'; document.getElementById('campcancel').hidden = false; cf.name.focus();
  }));
  document.getElementById('campcancel').addEventListener('click', () => viewSettings());
  document.querySelectorAll('[data-delcamp]').forEach((b) => armed(b, () =>
    guard(async () => { await api('DELETE', `/api/camps/${b.dataset.delcamp}`, {}); toast('Camp removed'); viewSettings(); })));
  document.getElementById('pwform').addEventListener('submit', (e) => {
    e.preventDefault(); guard(async () => { await api('POST', '/api/password', formData(e.target)); toast('Password changed'); e.target.reset(); });
  });
  document.getElementById('userform').addEventListener('submit', (e) => {
    e.preventDefault(); guard(async () => { await api('POST', '/api/users', formData(e.target)); toast('Person added'); viewSettings(); });
  });
  document.querySelectorAll('[data-deluser]').forEach((b) => armed(b, () =>
    guard(async () => { await api('DELETE', `/api/users/${b.dataset.deluser}`, {}); toast('Person removed'); viewSettings(); })));
  document.getElementById('xlsx').addEventListener('click', () => guard(async () => {
    const { jobs } = await api('GET', '/api/jobs');
    downloadXlsx(`soud-all-jobs-${todayISO()}.xlsx`, [{ name: 'Jobs', ...jobRows(jobs) }]);
  }));
}
