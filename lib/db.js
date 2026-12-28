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
let pool = null;
if (usePg) {
  const { Pool } = require('pg');
  pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
}

const BOARDS = [
  { id: 'kechuang', name: '科创学院', x: 0, z: -28, color: 0x3b82f6, lead: '王校长', kind: '学院综合' },
  { id: 'fuhua', name: '技术孵化中心', x: -26, z: -20, color: 0x8b5cf6, lead: null, kind: '孵化' },
  { id: 'tourong', name: '投融资中心', x: 26, z: -20, color: 0xf59e0b, lead: null, kind: '投融资' },
  { id: 'huiketing', name: '会客厅', x: -26, z: 0, color: 0x10b981, lead: null, kind: '会客' },
  { id: 'xiaoyou', name: '校友会', x: 26, z: 0, color: 0x06b6d4, lead: null, kind: '校友' },
  { id: 'gongying', name: '供应链中心', x: -26, z: 20, color: 0xef4444, lead: '友俊', kind: '供需' },
  { id: 'chuhai', name: '出海码头', x: 26, z: 20, color: 0x0ea5e9, lead: '炳国', kind: '出海' },
  { id: 'guandan', name: '掼蛋协会', x: -14, z: 32, color: 0xec4899, lead: null, kind: '生活' },
  { id: 'jiankang', name: '大健康活动中心', x: 14, z: 32, color: 0x22c55e, lead: null, kind: '大健康' },
];
// Board lead profiles are seeded as unclaimed member profiles.
// 王校长 and 阿武 are partners, both founders of 长三角科创学院 and
// co-managers of the town, together building the sci-tech enterprise ecosystem.
function seed() {
  const now = Date.now();
  const members = [
    { id: 'm-awang', name: '阿武', company: '长三角科创学院', resources: '学院生态、产业资源、招生组织', needs: '生态伙伴与真实撮合', board: 'kechuang', claimed_by: null, claim_code: null, claim_expires_at: null, claim_attempts: 0, created_at: now },
    { id: 'm-wang', name: '王校长', company: '长三角科创学院', resources: '学院生态、课程与校友网络', needs: '生态伙伴加入学院新一期', board: 'kechuang', claimed_by: null, claim_code: null, claim_expires_at: null, claim_attempts: 0, created_at: now },
    { id: 'm-youjun', name: '友俊', company: '生态伙伴', resources: '供需信息、供应链资源', needs: '供需对接', board: 'gongying', claimed_by: null, claim_code: null, claim_expires_at: null, claim_attempts: 0, created_at: now },
    { id: 'm-bingguo', name: '炳国', company: '生态伙伴', resources: '出海渠道、海外客户', needs: '出海对接', board: 'chuhai', claimed_by: null, claim_code: null, claim_expires_at: null, claim_attempts: 0, created_at: now },
  ];
  return { users: [], sessions: [], boards: BOARDS.map(b => ({ ...b, lead_member_id: members.find(m => m.name === b.lead)?.id || null })), members, posts: [], projects: [], project_updates: [], messages: [], claims: [] };
}

function loadJson() {
  try {
    if (fs.existsSync(DATA_FILE)) return JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
  } catch (e) { /* corrupt file -> reseed */ }
  const d = seed(); saveJson(d); return d;
}
function saveJson(d) { fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true }); fs.writeFileSync(DATA_FILE, JSON.stringify(d, null, 2)); }
function uid(p) { return p + '-' + crypto.randomBytes(6).toString('hex'); }
function hashPw(pw, salt) { return crypto.scryptSync(pw, salt, 64).toString('hex'); }

async function initPg() {
  if (!pool) return;
  await pool.query(`CREATE TABLE IF NOT EXISTS app_data (id INT PRIMARY KEY, payload JSONB NOT NULL)`);
  const r = await pool.query('SELECT payload FROM app_data WHERE id=1');
  if (!r.rows.length) await pool.query('INSERT INTO app_data(id,payload) VALUES(1,$1)', [JSON.stringify(seed())]);
}
async function load() {
  if (usePg) { await initPg(); const r = await pool.query('SELECT payload FROM app_data WHERE id=1'); return r.rows[0].payload; }
  return loadJson();
}
async function save(d) {
  if (usePg) { await pool.query('UPDATE app_data SET payload=$1 WHERE id=1', [JSON.stringify(d)]); return; }
  saveJson(d);
}
module.exports = { load, save, uid, hashPw, BOARDS, usePg };
