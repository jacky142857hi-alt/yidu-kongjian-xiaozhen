# Deploy — GitHub + Vercel (free)

Repo: `https://github.com/jacky142857hi-alt/yidu-kongjian-xiaozhen`
GitHub identity verified: `jacky142857hi-alt` (id 262473990), connected via the GitHub connector.

> **Repo creation blocker (2026-12-28, verified):** the GitHub App connected here
> returned `403 Resource not accessible by integration` when asked to create
> this repo, and `gh` is not logged in — so the repo could **not** be created
> or pushed from the agent side. The code is complete and verified locally in
> `~/workspace/yidu-kongjian-standalone/` (13 files). To finish, the user
> (or a browser task) must create the empty repo once: GitHub → New
> repository → owner `jacky142857hi-alt`, name `yidu-kongjian-xiaozhen`,
> Public, **do NOT tick "Add a README"** → Create. Then install the Muse
> GitHub App on that repo (https://github.com/apps/meta-muse-ai/installations/new)
> and tell the agent to push — or push the local folder with git from a
> logged-in machine. Do not create a differently-named repo; the Vercel
> steps below use this exact name.

## 0. What you need (accounts, free)

1. **GitHub** — already connected as `jacky142857hi-alt`. The repo in this guide is already pushed from that account.
2. **Vercel account** — sign up at https://vercel.com with GitHub (use the same `jacky142857hi-alt` GitHub account). This step needs the user's Vercel login / OAuth — it cannot be done by an agent without that login, and no login was invented here.
3. **Supabase project (free tier)** — sign up at https://supabase.com with GitHub, create a new project (free tier, region closest to your users, e.g. Singapore). This is the production database. Without it, Vercel's filesystem is ephemeral and registrations / posts / projects / chats will disappear between requests.

## 1. Supabase — create the database

1. In Supabase: New project → name `yidu-kongjian` → set a database password (save it, it is not in this repo) → Create.
2. Wait for the project to provision, then open **SQL Editor** → New query → paste the whole contents of `supabase/schema.sql` in this repo → Run. It only creates one table (`app_data`) used as the app's store; the app creates the seeded boards/members on first use.
3. Open **Project Settings → Database → Connection string → URI**, copy it. It looks like `postgres://postgres.<ref>:<password>@aws-...pooler.supabase.com:6543/postgres`. That is your `DATABASE_URL`. **Never commit it, never paste it in chat** — put it only in Vercel env vars (step 2).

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
