# Job Tracker

A web app for tracking print and manufacturing jobs from "job received" to "commission received", with suppliers, quotes, LPOs, attached files and commission in KSh.

- **Online:** Vercel runs the app; **Supabase** stores the data (Postgres) and files (Storage, private bucket).
- **On your computer:** the same app, with an embedded Postgres in `data/pg` and files in `data/files`. Nothing else to install.

## Run it on your computer

Needs Node.js 22.13 or newer.

```sh
npm install
npm start          # http://localhost:3000
npm test           # commission rules
```

The first visit asks you to create an account. Add other people under **Settings → Add a person**.

## Put it online (Vercel + Supabase)

### 1. Supabase (database + files)
1. Create a project at supabase.com. `vercel.json` runs the app in Dublin (`dub1`) to sit next to a Supabase project in Ireland (eu-west-1). If your project is elsewhere, change `regions` to match.
2. Copy these from the project:
   - **Project Settings → Database → Connection string → Transaction pooler** (port 6543). This is `DATABASE_URL`; leave the password out of it. The database password goes on its own in `DATABASE_PASSWORD`, exactly as it is.
   - **Project Settings → API**: the Project URL (`SUPABASE_URL`) and the **service_role** secret key (`SUPABASE_SERVICE_ROLE_KEY`).
3. The tables and the private `job-files` bucket are created automatically on first use. Row-level security is switched on for every table, so Supabase's public API can't read them.

### 2. Move your existing data across (one time)
Copy `.env.example` to `.env`, fill in the four values, then run:

```sh
npm run migrate
```

This copies logins (passwords unchanged), jobs, quotes, history and all attached files from the old local database. It refuses to run if Supabase already has data, so it can't duplicate anything. **Never commit `.env`**; it's already in `.gitignore`.

### 3. Vercel (the website)
1. On vercel.com: **Add New → Project → Import** this GitHub repository. Framework preset: **Other**. No build command.
2. **Settings → Environment Variables:** add `DATABASE_URL`, `DATABASE_PASSWORD`, `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` (same values as `.env`).
3. Deploy. Every push to `main` redeploys automatically.

Vercel's free Hobby plan is for personal, non-commercial use. A business tool should be on the Pro plan; check Vercel's current terms.

## How commission works

| Rule | Where |
|---|---|
| Job value = LPO amount if entered, otherwise the **chosen** supplier quote, taken as the total on the quote (VAT included) | `lib/commission.js` |
| Only jobs **via Sahil** earn commission (default 10%, set in Settings). **Direct** jobs are 0% | `lib/commission.js` |
| Any job's commission can be raised or lowered, or set to an exact KSh amount, on its page | job page |
| Steps 1–5 → **coming later**, steps 6–7 (LPO issued, Delivered) → **owed**, step 8 → **paid** | `lib/commission.js` |

## Files

- Uploads go straight from the browser to storage through a short-lived signed link, up to 30 MB each. Opening a file uses a signed link that expires after 5 minutes.
- PDFs and images open in the browser; anything else downloads.

## Code

- `lib/app.js`: API routes and logins
- `lib/db.js`: database (Supabase Postgres online, embedded Postgres locally) and the table definitions
- `lib/storage.js`: file storage (Supabase Storage online, `data/files` locally)
- `lib/commission.js`: stages and commission rules
- `public/`: the web pages (plain HTML/CSS/JS)
- `api/index.js` + `vercel.json`: Vercel entry point. `local-server.js`: local server (named so Vercel never mistakes it for the app)
- `scripts/migrate-sqlite-to-postgres.mjs`: one-off copy of the old local data. `scripts/archive/`: earlier one-off imports, kept for reference

## Backups

- **Online:** Supabase backs up the database daily on paid plans. Attached files live in the `job-files` bucket.
- **Local:** copy the whole `data/` folder.
