// Storage layer.
// Production (Vercel): DATABASE_URL -> Postgres (Supabase free tier).
// Local dev / no DATABASE_URL: JSON file at data/db.json (NOT for production:
// Vercel serverless filesystem is ephemeral, so data would not persist
// across invocations. See DEPLOY.md and supabase/schema.sql).
// No secrets are committed. DATABASE_URL comes from env vars only.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DATA_FILE = path.join(__dirname, '..', 'data', 'db.json');
const usePg = !!process.env.DATABASE_URL;

// ---- Supabase connection: always use the Transaction Pooler on Vercel ----
// Direct connections (db.<ref>.supabase.co:5432) are not reliable from
// Vercel serverless functions: cold starts frequently fail DNS lookup
// (getaddrinfo ENOTFOUND db.<ref>.supabase.co) even though the database
// itself is up. Supabase's documented fix for serverless is the pooler:
//   aws-1-ap-southeast-1.pooler.supabase.com:6543, user postgres.<ref>
// (Supabase console, Settings -> Database -> Connect -> Transaction pooler,
// verified 2027-01-02: the project tenant lives on the aws-1 pooler, not aws-0.)
// The Vercel DATABASE_URL was set to the direct host, so rewrite it here
// at runtime (password is kept from the env var, never hard-coded, never
// logged). If the env var already points at the pooler, it is left alone.
function resolveDatabaseUrl(raw) {
  try {
    const u = new URL(raw);
    const m = u.hostname.match(/^db\.([a-z0-9]+)\.supabase\.co$/i);
    if (m) {
      const ref = m[1];
      if (u.username === 'postgres' || !u.username) u.username = 'postgres.' + ref;
      u.hostname = 'aws-1-ap-southeast-1.pooler.supabase.com';
      u.port = '6543';
      return u.toString();
    }
    // Also fix a stale aws-0 pooler host (from an earlier rewrite) to aws-1.
    const pm = u.hostname.match(/^aws-0-(.+)\.pooler\.supabase\.com$/i);
    if (pm) {
      u.hostname = 'aws-1-' + pm[1] + '.pooler.supabase.com';
      u.port = '6543';
      return u.toString();
    }
    return raw;
  } catch { return raw; }
}
function dbHostForLog(raw) {
  try { const u = new URL(raw); return u.hostname + ':' + (u.port || '5432'); } catch { return '(unparsable)'; }
}
let pool = null;
if (usePg) {
  const { Pool } = require('pg');
  const connectionString = resolveDatabaseUrl(process.env.DATABASE_URL);
  console.log('[db] Postgres via', dbHostForLog(connectionString));
  pool = new Pool({
    connectionString,
    ssl: { rejectUnauthorized: false },
    // Serverless: one connection per function instance, short timeouts so
    // a transient DNS/connect failure fails fast and can be retried.
    max: 1, min: 0, connectionTimeoutMillis: 8000, idleTimeoutMillis: 10000,
    allowExitOnIdle: true,
  });
  pool.on('error', (err) => console.error('[db] pool error:', err.code || err.message));
}
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
// Retry once-or-twice on transient connect/DNS failures (cold start).
async function pgQuery(text, params) {
  let lastErr;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try { return await pool.query(text, params); }
    catch (e) {
      lastErr = e;
      const transient = ['ENOTFOUND', 'ECONNREFUSED', 'ETIMEDOUT', 'ECONNRESET'].includes(e.code)
        || /timeout|ENOTFOUND/i.test(e.message || '');
      if (!transient || attempt === 3) throw e;
      console.error(`[db] query attempt ${attempt} failed (${e.code || e.message}), retrying...`);
      await sleep(500 * attempt);
    }
  }
  throw lastErr;
}

// v14 boards: 10 boards. Board names and floor names are function names only;
// floors never carry a per-floor lead person.
const BOARDS = [
  { id: 'chang', name: '长三角科创学院', x: 0, z: -28, color: 0x3b82f6, lead: '王校长', kind: '学院综合' },
  { id: 'fuhua', name: '技术孵化中心', x: -26, z: -20, color: 0x8b5cf6, lead: '', kind: '孵化', leads: [{ name: '小童', role: '技术经理人' }, { name: '康康', role: '技术孵化资源方' }] },
  { id: 'tourong', name: '投融资中心', x: 26, z: -28, color: 0xf59e0b, lead: '海华', kind: '投融资', floors: ['投融资俱乐部', '并购研究中心', '金融机构'] },
  { id: 'huiketing', name: '会客厅', x: -26, z: 0, color: 0x10b981, lead: '小葵', kind: '会客' },
  { id: 'xueyuan', name: '学员之家', x: 26, z: 0, color: 0x06b6d4, lead: '静茹', kind: '学员' },
  { id: 'gongying', name: '供应链中心', x: -26, z: 20, color: 0xef4444, lead: '友俊', kind: '供需' },
  { id: 'chuhai', name: '出海码头', x: 0, z: 20, color: 0x0ea5e9, lead: '炳国', kind: '出海' },
  { id: 'shengtai', name: '生态之家', x: 26, z: 20, color: 0x14b8a6, lead: '欣欣', kind: '生态', floors: ['园区', '协会', '实验室', '校友会', '媒体'] },
  { id: 'guandan', name: '掼蛋协会', x: -14, z: 34, color: 0xec4899, lead: '孙会长', kind: '生活' },
  { id: 'jiankang', name: '大健康活动中心', x: 14, z: 34, color: 0x22c55e, lead: '小冉', kind: '大健康' },
];

const MEMBER_FIELDS = { member_type: null, cohort: null, group: null, partner_category: null };
function withMemberFields(o) {
  const out = { ...o };
  for (const [k, v] of Object.entries(MEMBER_FIELDS)) if (!(k in out)) out[k] = v;
  return out;
}

// Board lead profiles are seeded as unclaimed member profiles.
// 王校长 and 阿武 are partners, both founders of 长三角科创学院 and
// co-managers of the town, together building the sci-tech enterprise ecosystem.
// Generic resource/need descriptions only; no invented companies.
function seed() {
  const now = Date.now();
  const mk = (id, name, board, resources, needs) => ({
    id, name, company: '长三角科创学院生态', resources, needs, board,
    claimed_by: null, claim_code: null, claim_expires_at: null, claim_attempts: 0,
    created_at: now, ...MEMBER_FIELDS,
  });
  const members = [
    mk('m-awang', '阿武', 'chang', '学院生态、产业资源、招生组织', '生态伙伴与真实撮合'),
    mk('m-wang', '王校长', 'chang', '学院生态、课程与校友网络', '生态伙伴加入学院新一期'),
    mk('m-youjun', '友俊', 'gongying', '供需信息、供应链资源', '供需对接'),
    mk('m-bingguo', '炳国', 'chuhai', '出海渠道、海外客户', '出海对接'),
    mk('m-xiaotong', '小童', 'fuhua', '技术对接、技术经理人服务', '技术项目与孵化需求'),
    mk('m-kangkang', '康康', 'fuhua', '技术孵化资源', '孵化项目与资源对接'),
    mk('m-xiaokui', '小葵', 'huiketing', '会客接待、交流组织', '生态交流与约见'),
    mk('m-jingru', '静茹', 'xueyuan', '学员服务、学员活动组织', '学员交流与成长'),
    mk('m-haihua', '海华', 'tourong', '投融资对接、并购研究', '投融资项目与资金方'),
    mk('m-xinxin', '欣欣', 'shengtai', '生态资源、园区与协会对接', '生态合作与资源共享'),
    mk('m-sun', '孙会长', 'guandan', '掼蛋活动组织', '牌友与活动参与'),
    mk('m-xiaoran', '小冉', 'jiankang', '大健康文体活动组织', '文体活动参与'),
  ];
  return {
    users: [], sessions: [],
    boards: BOARDS.map(b => ({ ...b, lead_member_id: members.find(m => m.name === b.lead)?.id || null })),
    members, posts: [], projects: [], project_updates: [], messages: [], claims: [],
    activities: [], sports_rounds: [], sports_votes: [], guandan_tables: [],
  };
}

// ---- Idempotent migration (v14) ----
// Only adds fields / renames ids and names. Never deletes rows, never clears
// existing data. Safe to run on every load; returns true if anything changed.
function migrate(d) {
  if (!d || typeof d !== 'object') return false;
  let changed = false;
  for (const c of ['users', 'sessions', 'boards', 'members', 'posts', 'projects', 'project_updates', 'messages', 'claims']) if (!Array.isArray(d[c])) { d[c] = []; changed = true; }
  for (const c of ['activities', 'sports_rounds', 'sports_votes', 'guandan_tables']) if (!Array.isArray(d[c])) { d[c] = []; changed = true; }

  const ID_MAP = { kechuang: 'chang', xiaoyou: 'xueyuan' };
  const NAME_MAP = { '科创学院': '长三角科创学院', '校友会': '学员之家' };

  // 1) Boards: rebuild the 10-board list from BOARDS, preserving any stored
  // lead_member_id for the same (or renamed) board. Drop nothing else.
  const oldBoards = d.boards;
  const oldById = {};
  for (const b of oldBoards) if (b && b.id) oldById[b.id] = b;
  const newBoards = BOARDS.map(def => {
    const old = oldById[def.id] || oldById[Object.keys(ID_MAP).find(k => ID_MAP[k] === def.id)] || null;
    const nb = { ...def, lead_member_id: null };
    if (old && old.lead_member_id) nb.lead_member_id = old.lead_member_id;
    return nb;
  });
  if (JSON.stringify(newBoards) !== JSON.stringify(oldBoards)) { d.boards = newBoards; changed = true; }

  // 2) Fix lead_member_id for boards whose lead name now matches a member.
  for (const b of d.boards) {
    if (b.lead && !b.lead_member_id) {
      const m = d.members.find(x => x.name === b.lead);
      if (m) { b.lead_member_id = m.id; changed = true; }
    }
  }

  // 3) Member classification fields (default null, never overwrite).
  for (const u of d.users) { const before = JSON.stringify(u); Object.assign(u, withMemberFields(u)); if (JSON.stringify(u) !== before) changed = true; }
  for (const m of d.members) { const before = JSON.stringify(m); Object.assign(m, withMemberFields(m)); if (JSON.stringify(m) !== before) changed = true; }

  // 4) Board id / name renames across posts, projects, members, users.
  const fixBoardRef = (o) => {
    if (!o) return;
    if (o.board_id && ID_MAP[o.board_id]) { o.board_id = ID_MAP[o.board_id]; changed = true; }
    if (o.board && ID_MAP[o.board]) { o.board = ID_MAP[o.board]; changed = true; }
    if (o.board_name && NAME_MAP[o.board_name]) { o.board_name = NAME_MAP[o.board_name]; changed = true; }
  };
  for (const p of d.posts) fixBoardRef(p);
  for (const p of d.projects) fixBoardRef(p);
  for (const m of d.members) fixBoardRef(m);
  for (const u of d.users) fixBoardRef(u);

  // 5) Scrub stale names: exact old board name '科创学院' (never the town
  // name '科创小镇'), board name '校友会', and '郭老板' must not remain in
  // board names / leads / member names. ('校友会' stays valid as a floor
  // name inside shengtai.floors — floors are not touched here.)
  for (const b of d.boards) {
    if (b.name === '科创学院') { b.name = '长三角科创学院'; changed = true; }
    if (b.name === '校友会') { b.name = '学员之家'; changed = true; }
    if (b.lead === '郭老板') { b.lead = '小冉'; changed = true; }
  }
  for (const m of d.members) {
    if (m.name === '郭老板') { m.name = '小冉'; if (!m.board || m.board === 'jiankang') m.board = 'jiankang'; changed = true; }
  }
  for (const p of d.posts) {
    if (p.board_name === '科创学院') { p.board_name = '长三角科创学院'; changed = true; }
    if (p.board_name === '校友会') { p.board_name = '学员之家'; changed = true; }
  }
  for (const p of d.projects) {
    if (p.board_name === '科创学院') { p.board_name = '长三角科创学院'; changed = true; }
    if (p.board_name === '校友会') { p.board_name = '学员之家'; changed = true; }
  }

  // 6) Seed missing lead member profiles (only if no member with that name).
  const now = Date.now();
  const seedProfiles = [
    ['m-awang', '阿武', 'chang', '学院生态、产业资源、招生组织', '生态伙伴与真实撮合'],
    ['m-wang', '王校长', 'chang', '学院生态、课程与校友网络', '生态伙伴加入学院新一期'],
    ['m-youjun', '友俊', 'gongying', '供需信息、供应链资源', '供需对接'],
    ['m-bingguo', '炳国', 'chuhai', '出海渠道、海外客户', '出海对接'],
    ['m-xiaotong', '小童', 'fuhua', '技术对接、技术经理人服务', '技术项目与孵化需求'],
    ['m-kangkang', '康康', 'fuhua', '技术孵化资源', '孵化项目与资源对接'],
    ['m-xiaokui', '小葵', 'huiketing', '会客接待、交流组织', '生态交流与约见'],
    ['m-jingru', '静茹', 'xueyuan', '学员服务、学员活动组织', '学员交流与成长'],
    ['m-haihua', '海华', 'tourong', '投融资对接、并购研究', '投融资项目与资金方'],
    ['m-xinxin', '欣欣', 'shengtai', '生态资源、园区与协会对接', '生态合作与资源共享'],
    ['m-sun', '孙会长', 'guandan', '掼蛋活动组织', '牌友与活动参与'],
    ['m-xiaoran', '小冉', 'jiankang', '大健康文体活动组织', '文体活动参与'],
  ];
  for (const [id, name, board, resources, needs] of seedProfiles) {
    if (!d.members.some(x => x.name === name)) {
      d.members.push({ id, name, company: '长三角科创学院生态', resources, needs, board, claimed_by: null, claim_code: null, claim_expires_at: null, claim_attempts: 0, created_at: now, ...MEMBER_FIELDS });
      changed = true;
    }
  }
  // Re-link board leads to the (possibly just seeded) members.
  for (const b of d.boards) {
    if (b.lead && !b.lead_member_id) {
      const m = d.members.find(x => x.name === b.lead);
      if (m) { b.lead_member_id = m.id; changed = true; }
    }
  }
  return changed;
}

function loadJson() {
  try {
    if (fs.existsSync(DATA_FILE)) {
      const d = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
      if (migrate(d)) saveJson(d);
      return d;
    }
  } catch (e) { /* corrupt file -> reseed */ }
  const d = seed(); saveJson(d); return d;
}
function saveJson(d) { fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true }); fs.writeFileSync(DATA_FILE, JSON.stringify(d, null, 2)); }
function uid(p) { return p + '-' + crypto.randomBytes(6).toString('hex'); }
function hashPw(pw, salt) { return crypto.scryptSync(pw, salt, 64).toString('hex'); }

async function initPg() {
  if (!pool) return;
  await pgQuery(`CREATE TABLE IF NOT EXISTS app_data (id INT PRIMARY KEY, payload JSONB NOT NULL)`);
  const r = await pgQuery('SELECT payload FROM app_data WHERE id=1');
  if (!r.rows.length) await pgQuery('INSERT INTO app_data(id,payload) VALUES(1,$1)', [JSON.stringify(seed())]);
}
async function load() {
  if (usePg) {
    await initPg();
    const r = await pgQuery('SELECT payload FROM app_data WHERE id=1');
    const d = r.rows[0].payload;
    if (migrate(d)) await save(d);
    return d;
  }
  return loadJson();
}
async function save(d) {
  if (usePg) { await pgQuery('UPDATE app_data SET payload=$1 WHERE id=1', [JSON.stringify(d)]); return; }
  saveJson(d);
}
module.exports = { load, save, uid, hashPw, BOARDS, usePg, migrate, seed, resolveDatabaseUrl };
