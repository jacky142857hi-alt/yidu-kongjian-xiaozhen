# Deploy — GitHub + Vercel (free)

Repo: `https://github.com/jacky142857hi-alt/yidu-kongjian-xiaozhen`
GitHub identity verified: `jacky142857hi-alt` (id 262473990), connected via the GitHub connector.

## 0. What you need (accounts, free)

1. **GitHub** — already connected as `jacky142857hi-alt`. The repo in this guide is already pushed from that account.
2. **Vercel account** — sign up at https://vercel.com with GitHub (use the same `jacky142857hi-alt` GitHub account). This step needs the user's Vercel login / OAuth — it cannot be done by an agent without that login, and no login was invented here.
3. **Supabase project (free tier)** — sign up at https://supabase.com with GitHub, create a new project (free tier, region closest to your users, e.g. Singapore). This is the production database. Without it, Vercel's filesystem is ephemeral and registrations / posts / projects / chats will disappear between requests.

## 1. Supabase — create the database

1. In Supabase: New project → name `yidu-kongjian` → set a database password (save it, it is not in this repo) → Create.
2. Wait for the project to provision, then open **SQL Editor** → New query → paste the whole contents of `supabase/schema.sql` in this repo → Run. It only creates one table (`app_data`) used as the app's store; the app creates the seeded boards/members on first use.
3. Open **Project Settings → Database → Connection string → URI**, copy it. It looks like `postgres://postgres.<ref>:<password>@aws-...pooler.supabase.com:6543/postgres`. That is your `DATABASE_URL`. **Never commit it, never paste it in chat** — put it only in Vercel env vars (step 2). Use the pooler URI (port 6543), NOT the direct `db.<ref>.supabase.co:5432` host: direct connections fail DNS lookup from Vercel serverless functions (`getaddrinfo ENOTFOUND`, seen 2026-12-30). The code in `lib/db.js` also auto-rewrites a direct host to the pooler at runtime as a safety net, but the env var should still be the pooler URI.

## 2. Vercel — deploy the site

1. Go to https://vercel.com/new — log in with GitHub (`jacky142857hi-alt`).
2. **Import Git Repository** → choose `jacky142857hi-alt/yidu-kongjian-xiaozhen` → Import.
3. Framework Preset: **Other** (no build step; the repo has no build command). Root Directory: `./` (default). Build Command: leave empty. Output Directory: `public`.
4. **Environment Variables** — add:
   - `DATABASE_URL` = the Supabase URI from step 1 (Production + Preview + Development).
   - `MANAGER_PHONE` = (optional) the manager 阿武's phone number. If omitted, the first registered user / a user named 阿武 is the manager.
5. Click **Deploy**. Vercel gives you a live URL like `https://yidu-kongjian-xiaozhen.vercel.app`.
6. Open that URL on a phone: register with phone + password, publish a demand, accept it from a second account, check the project and the chat. That is the pure website link — no Muse shell, no Muse login.

## 3. After deploy

- **Custom domain (optional):** Vercel → Project → Settings → Domains → add your domain, follow its DNS instructions.
- **Syncing updates:** push to GitHub `main` and Vercel redeploys automatically. The Muse server version is separate and is NOT synced — this repo is the standalone source of truth from here on.
- **Backup:** in Supabase → Table Editor → `app_data` → export the row regularly if you want a local copy of the data.
- **If the site shows no data / logins disappear:** check Vercel → Project → Settings → Environment Variables that `DATABASE_URL` is set for Production, then redeploy. The JSON-file fallback is local-dev only and does not persist on Vercel.
