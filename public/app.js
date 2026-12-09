// Soud frontend: plain JS modules, hash routing, talks to /api.
import { ctx, $app, api, esc, formData, dirty } from './js/core.js';
import { viewDashboard } from './js/dashboard.js';
import { viewJob, viewNewJob } from './js/job.js';
import { viewFinance } from './js/finance.js';
import { viewFiles } from './js/files.js';
import { viewSettings } from './js/settings.js';

const topbar = document.querySelector('.topbar');
window.addEventListener('hashchange', () => route());
document.getElementById('logout').addEventListener('click', async () => { await api('POST', '/api/logout', {}); ctx.ME = null; location.hash = '#/'; route(); });

let current = null; // the screen on show, so live updates can redraw it
export async function route({ keepScroll = false } = {}) {
  if (!ctx.ME) {
    const s = await api('GET', '/api/session');
    Object.assign(ctx, { STAGES: s.stages, VIA: s.via || [], FILE_KINDS: s.file_kinds || [], VAT_RATE: s.vat_rate ?? 0.16 });
    if (!s.user) { topbar.hidden = true; return s.needsSetup ? viewSetup() : viewLogin(); }
    ctx.ME = s.user;
    startLive();
  }
  topbar.hidden = false;
  document.getElementById('who-name').textContent = ctx.ME.name;
  document.getElementById('who-initial').textContent = (ctx.ME.name || '?').trim()[0].toUpperCase();
  const h = location.hash || '#/';
  const nav = h.startsWith('#/settings') ? 'settings' : h.startsWith('#/files') ? 'files' : h.startsWith('#/finance') ? 'finance' : 'jobs';
  document.querySelectorAll('[data-nav]').forEach((a) => a.classList.toggle('active', a.dataset.nav === nav));
  const y = window.scrollY;
  if (!keepScroll) window.scrollTo(0, 0);
  dirty.clear();
  let m;
  try {
    if (h === '#/new') { current = viewNewJob; document.title = 'New job · Soud'; await viewNewJob(); }
    else if ((m = h.match(/^#\/job\/(\d+)(?:\/(\w+))?$/))) { current = () => viewJob(Number(m[1]), m[2]); await current(); }
    else if (h === '#/settings') { current = viewSettings; document.title = 'Settings · Soud'; await viewSettings(); }
    else if (h === '#/files') { current = viewFiles; document.title = 'Files · Soud'; await viewFiles(); }
    else if (h === '#/finance') { current = viewFinance; document.title = 'Finance · Soud'; await viewFinance(); }
    else { current = viewDashboard; document.title = 'Dashboard · Soud'; await viewDashboard(); }
    if (keepScroll) window.scrollTo(0, y);
  } catch (e) { $app.innerHTML = `<p class="error pad">${esc(e.message)}</p>`; }
}
ctx.route = route;

// ---------- live updates ----------
// Every few seconds, ask the server whether anything changed. If it did, redraw the screen, unless
// you're in the middle of typing, in which case a small banner offers to refresh.
let lastVersion = null; let liveTimer = null; let banner = null;
const dot = document.getElementById('live-dot');
function startLive() {
  if (liveTimer) return;
  const tick = async () => {
    if (document.hidden || !ctx.ME) return;
    try {
      const { v } = await api('GET', '/api/version');
      dot.classList.remove('off'); dot.title = 'Live: changes from your partner appear automatically';
      if (lastVersion && v !== lastVersion) onRemoteChange();
      lastVersion = v;
    } catch { dot.classList.add('off'); dot.title = 'Offline: trying to reconnect'; }
  };
  tick();
  liveTimer = setInterval(tick, 8000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) tick(); });
}
// Our own saves change the version too; screens call this after saving so they don't count as remote.
export async function syncVersion() { try { lastVersion = (await api('GET', '/api/version')).v; } catch { /* next tick */ } }
ctx.syncVersion = syncVersion;
function onRemoteChange() {
  const typing = dirty.size > 0 || ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName) && document.activeElement.closest('form');
  if (!typing) { route({ keepScroll: true }); return; }
  if (banner) return;
  banner = document.createElement('div');
  banner.className = 'banner';
  banner.innerHTML = '<span>Your partner just updated something.</span><button type="button">Refresh</button>';
  banner.querySelector('button').addEventListener('click', () => { banner.remove(); banner = null; route({ keepScroll: true }); });
  document.body.appendChild(banner);
}
window.addEventListener('hashchange', () => { if (banner) { banner.remove(); banner = null; } });

// ---------- sign in ----------
function authShell(title, intro, fields, button) {
  $app.innerHTML = `
    <div class="auth-wrap">
      <form class="card auth stack" id="authform">
        <div class="brand"><span class="brand-mark"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#FFFFFF" stroke-width="2.5" stroke-linecap="round" aria-hidden="true"><path d="M5 7h14M5 12h14M5 17h9"/></svg></span>Soud</div>
        <div><h1>${title}</h1><p class="muted" style="margin-top:6px">${intro}</p></div>
        ${fields}
        <p class="error" id="autherr"></p>
        <button class="primary" type="submit" style="width:100%">${button}</button>
      </form>
    </div>`;
  return document.getElementById('authform');
}
function viewLogin() {
  document.title = 'Log in · Soud';
  const f = authShell('Welcome back', 'Log in to manage your print jobs.',
    `<label>Username<input name="username" autocomplete="username" required></label>
     <label>Password<input name="password" type="password" autocomplete="current-password" required></label>`, 'Log in');
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    try { await api('POST', '/api/login', formData(f)); ctx.ME = null; route(); }
    catch (err) { document.getElementById('autherr').textContent = err.message; }
  });
}
function viewSetup() {
  document.title = 'Set up · Soud';
  const f = authShell('Create your account', 'You can add your partner afterwards in Settings.',
    `<label>Your name<input name="name" required></label>
     <label>Username<input name="username" autocomplete="username" required></label>
     <label>Password <span class="hint">(at least 8 characters)</span><input name="password" type="password" autocomplete="new-password" minlength="8" required></label>`, 'Create account');
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    try { await api('POST', '/api/setup', formData(f)); ctx.ME = null; route(); }
    catch (err) { document.getElementById('autherr').textContent = err.message; }
  });
}

route();
