# 一度空间·科创小镇（独立部署版）

Standalone, independently deployable version of the 一度空间·科创小镇 server platform.
Pure website link, no Muse shell, no Muse login. Only the town's own phone + password registration.

**This repo does NOT touch the Muse artifacts.** The Muse server version
(`yi-du-kong-jian-ke-chuang-xiao-zhen-fu-wu-qi-ban`, v3) and the static 3D
prototype stay unchanged.

## What it is

- **3D town (default view):** 9 buildings for 9 boards — 科创学院、会客厅、校友会、技术孵化中心、投融资中心、供应链中心、出海码头、掼蛋协会、大健康活动中心. Enterable houses (roof hides when inside), 360° drag rotation, joystick + WASD, star pathfinding, minimap with gold (pending) / red (risk) pillars.
- **Board leads preset:** 友俊供需、炳国出海、王校长学院综合. 王校长 and 阿武 are partners, both founders of 长三角科创学院, co-managers of the town, together building the sci-tech enterprise ecosystem.
- **Registration:** phone + password. Visitors only see the town facade; bulletin and accepting orders require registration.
- **Bulletin board:** auto-categorised by board, with reply deadlines. 友俊 publishes supply-demand daily, 炳国 publishes overseas info regularly, 王校长 publishes general info.
- **Projects:** accepting an order creates a project — 1 main + 1 auxiliary, max 2 people, auxiliary needs the main's confirmation, reply within deadline, stages / progress / timeline, risk alerts (no-reply timeout, long no-update, overdue node).
- **Strategic map:** ecosystem cooperation strategic map, each person's matching matters, internal summary.
- **Private chat:** 1-to-1 real-time private chat, conversation list with unread badges, partner search, online status, sent/read receipts, 2-second refresh, offline messages delivered on login, private to the two participants only — the manager cannot see it.
- **Manager desk (阿武):** assign board leads, proxy-enter member profiles with a 10-digit claim code, 7-day expiry, void after 5 wrong attempts.

## Stack

- Frontend: vanilla JS + Three.js (CDN) in `public/`, no build step.
- Backend: Node serverless functions in `api/` (one handler, `api/app.js`), same handler used by local `server.js`.
- Database: Postgres when `DATABASE_URL` is set (Supabase free tier, see `supabase/schema.sql` + `DEPLOY.md`); otherwise a local JSON file at `data/db.json` for local development only. **Without a real database, Vercel serverless filesystem is ephemeral and data will not persist** — do not run production on the JSON fallback.

## Local run

```bash
npm install
npm start
# open http://localhost:3000
npm run probe   # end-to-end check: register -> publish -> accept -> project -> chat
```

## Deploy

See `DEPLOY.md` — GitHub + Vercel free deployment, step by step.
Required external accounts / env vars (nothing is committed here, no secrets in the repo):

- Vercel account + GitHub integration
- Supabase project (free tier) + `DATABASE_URL` (Postgres connection string)
- Optional: `MANAGER_PHONE` — the phone number that is the manager; otherwise the first registered user named 阿武 / the first user is the manager.

## Data note

Independent deployment means the data lives in the cloud database you set up (Supabase), not on the user's own computer. That is different from the earlier 一度空间 rule that the database body stays on the user's own computer — the user accepted this trade-off when choosing independent deployment. Keep a regular export/backup of the Supabase data if you want a local copy.
