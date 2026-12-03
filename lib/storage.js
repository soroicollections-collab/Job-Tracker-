// Where attached files (quotes, LPOs, artwork) are kept.
// - online: a private Supabase Storage bucket. The browser uploads straight to Supabase with a
//   short-lived signed link (Vercel can't accept large uploads), and opening a file redirects to
//   a signed link that expires after a few minutes.
// - on your computer: the data/files folder, with the same signed-link flow pointing at this server.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
export const MAX_FILE = 30 * 1024 * 1024;
// Only these open in the browser; everything else is stored and served as a plain download.
export const VIEWABLE = { pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif' };
export const contentTypeFor = (ext) => VIEWABLE[ext] || 'application/octet-stream';

let storage;
export function getStorage() {
  if (!storage) storage = process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY ? supabaseStorage() : localStorage();
  return storage;
}

function supabaseStorage() {
  const bucket = process.env.SUPABASE_BUCKET || 'job-files';
  let clientPromise;
  const client = () => (clientPromise ??= (async () => {
    const { createClient } = await import('@supabase/supabase-js');
    const sb = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    // Create the private bucket the first time.
    const { data } = await sb.storage.getBucket(bucket);
    if (!data) {
      const { error } = await sb.storage.createBucket(bucket, { public: false, fileSizeLimit: MAX_FILE });
      if (error && !/already exists/i.test(error.message)) throw error;
    }
    return sb.storage.from(bucket);
  })());
  const check = ({ data, error }) => { if (error) throw new Error(`Storage: ${error.message}`); return data; };

  return {
    kind: 'supabase',
    async prepareUpload(key, contentType) {
      const data = check(await (await client()).createSignedUploadUrl(key));
      return { url: data.signedUrl, method: 'PUT', headers: { 'content-type': contentType, 'x-upsert': 'false' } };
    },
    async size(key) {
      const dir = path.posix.dirname(key), base = path.posix.basename(key);
      const list = check(await (await client()).list(dir, { search: base, limit: 10 }));
      const hit = (list || []).find((o) => o.name === base);
      return hit ? Number(hit.metadata?.size ?? 0) : null;
    },
    async send(res, key, { name, download }) {
      const data = check(await (await client()).createSignedUrl(key, 300, download ? { download: name } : undefined));
      res.writeHead(302, { Location: data.signedUrl, 'Cache-Control': 'no-store' });
      res.end();
    },
    async remove(keys) { if (keys.length) check(await (await client()).remove(keys)); },
    async put(key, buffer, contentType) { check(await (await client()).upload(key, buffer, { contentType, upsert: false })); },
  };
}

function localStorage() {
  const dir = path.join(process.env.DATA_DIR || path.join(ROOT, 'data'), 'files');
  const secret = process.env.LOCAL_UPLOAD_SECRET || crypto.randomBytes(32).toString('hex');
  const sign = (key, exp) => crypto.createHmac('sha256', secret).update(`${key}|${exp}`).digest('hex');
  const fileOf = (key) => {
    const f = path.join(dir, key);
    if (!f.startsWith(dir + path.sep)) throw new Error('Bad file key');
    return f;
  };
  return {
    kind: 'local',
    async prepareUpload(key, contentType) {
      const exp = Date.now() + 10 * 60 * 1000;
      const q = new URLSearchParams({ key, exp: String(exp), sig: sign(key, exp) });
      return { url: `/api/local-upload?${q}`, method: 'PUT', headers: { 'content-type': contentType } };
    },
    // Called by the local upload route to check a signed link.
    verify(key, exp, sig) {
      if (!key || !exp || !sig || Number(exp) < Date.now()) return false;
      const want = Buffer.from(sign(key, exp)), got = Buffer.from(String(sig));
      return want.length === got.length && crypto.timingSafeEqual(want, got);
    },
    async write(key, stream) {
      const f = fileOf(key);
      fs.mkdirSync(path.dirname(f), { recursive: true });
      return new Promise((resolve, reject) => {
        let n = 0; const out = fs.createWriteStream(f, { flags: 'wx' });
        stream.on('data', (c) => {
          n += c.length;
          if (n > MAX_FILE) { stream.destroy(); out.destroy(); fs.rm(f, { force: true }, () => {}); reject(Object.assign(new Error('File is too big (30 MB max)'), { status: 413 })); }
        });
        stream.pipe(out);
        out.on('finish', () => resolve(n));
        out.on('error', (e) => reject(e.code === 'EEXIST' ? Object.assign(new Error('That upload link was already used'), { status: 409 }) : e));
        stream.on('error', reject);
      });
    },
    async size(key) { try { return fs.statSync(fileOf(key)).size; } catch { return null; } },
    async send(res, key, { name, ext, download }) {
      const f = fileOf(key);
      if (!fs.existsSync(f)) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('File is missing from storage'); }
      const type = VIEWABLE[ext];
      res.writeHead(200, {
        'Content-Type': type || 'application/octet-stream',
        'Content-Length': fs.statSync(f).size,
        'Content-Disposition': `${download || !type ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(name)}`,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'private, max-age=3600',
      });
      fs.createReadStream(f).pipe(res);
    },
    async remove(keys) { for (const k of keys) fs.rm(fileOf(k), { force: true }, () => {}); },
    async put(key, buffer) { const f = fileOf(key); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, buffer, { flag: 'wx' }); },
  };
}
