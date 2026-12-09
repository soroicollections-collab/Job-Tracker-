// Settings: who can log in, password, backups and full export.
import { ctx, $app, api, esc, toast, formData, armed, guard, downloadXlsx, jobRows, todayISO } from './core.js';

export async function viewSettings() {
  const { users } = await api('GET', '/api/settings');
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
      <div class="card stack">
        <h2>Backups and exports</h2>
        <p class="hint">Your data lives in Supabase, which also keeps its own daily backups on paid plans. Download a copy here any time.</p>
        <div class="row"><button type="button" id="xlsx">Export all jobs to Excel</button><a class="btn" href="/api/backup">Download full backup (JSON)</a></div>
        <p class="hint">The full backup holds every job, quote, stage, note and activity record. Attached files stay in storage and are listed by name.</p>
        <div class="callout">Security: after 5 wrong passwords an account is locked for 15 minutes.</div>
      </div>
    </div>`;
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
