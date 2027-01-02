// Single API entry for Vercel (rewrites /api/* -> /api/app) and local server.js.
// CommonJS. All routes are /api/... ; auth is Bearer token, town's own
// phone+password registration — no external login anywhere.
const crypto = require('crypto');
const db = require('../lib/db');
const gd = require('../lib/guandan');

const SESSION_MAX_AGE = 30 * 24 * 3600; // seconds

function send(res, code, obj) { res.statusCode = code; res.setHeader('Content-Type', 'application/json; charset=utf-8'); res.end(JSON.stringify(obj)); }
async function body(req) {
  if (req.body) return req.body;
  const chunks = []; for await (const c of req) chunks.push(c);
  const t = Buffer.concat(chunks).toString('utf8');
  try { return t ? JSON.parse(t) : {}; } catch { return {}; }
}
function token(req) {
  const h = req.headers.authorization || '';
  const bearer = h.replace(/^Bearer\s+/i, '').trim();
  if (bearer) return bearer;
  const cookie = req.headers.cookie || '';
  const m = cookie.split(';').map(s => s.trim()).find(s => s.startsWith('yidu_token='));
  if (m) return m.slice('yidu_token='.length);
  return (req.headers['x-token'] || '').trim();
}
function setSessionCookie(res, t) {
  res.setHeader('Set-Cookie', `yidu_token=${t}; Path=/; Max-Age=${SESSION_MAX_AGE}; SameSite=Lax`);
}
function clearSessionCookie(res) {
  res.setHeader('Set-Cookie', 'yidu_token=; Path=/; Max-Age=0; SameSite=Lax');
}
function isManager(d, u) {
  if (!u) return false;
  if (process.env.MANAGER_PHONE && u.phone === process.env.MANAGER_PHONE) return true;
  if (u.name === '阿武') return true;
  return d.users[0] && d.users[0].id === u.id;
}
function pubUser(u) {
  if (!u) return null;
  return { id: u.id, name: u.name, phone: u.phone, company: u.company || '', resources: u.resources || '', needs: u.needs || '', board: u.board || null, member_type: u.member_type || null, cohort: u.cohort || null, group: u.group || null, partner_category: u.partner_category || null, created_at: u.created_at };
}
function pubMember(m) {
  if (!m) return null;
  return { id: m.id, name: m.name, company: m.company, resources: m.resources, needs: m.needs, board: m.board, claimed: !!m.claimed_by, member_type: m.member_type || null, cohort: m.cohort || null, group: m.group || null, partner_category: m.partner_category || null };
}
function memberFieldsFrom(b) {
  const o = {};
  if (b.member_type !== undefined) o.member_type = b.member_type || null;
  if (b.cohort !== undefined) o.cohort = b.cohort == null ? null : String(b.cohort);
  if (b.group !== undefined) o.group = b.group == null ? null : Number(b.group);
  if (b.partner_category !== undefined) o.partner_category = b.partner_category || null;
  return o;
}
function splitByType(list) {
  return { students: list.filter(x => x.member_type === 'student'), partners: list.filter(x => x.member_type === 'partner') };
}
function alertsFor(p, d) {
  const out = []; const now = Date.now();
  if (p.stage === '完成') return out;
  if (now > p.reply_deadline_at && !p.first_reply_at) out.push({ type: 'timeout', text: '超时未回复：在规定时限内未回复' });
  if (p.last_update_at && now - p.last_update_at > 72 * 3600 * 1000) out.push({ type: 'stale', text: '久无更新：超过72小时没有新进展' });
  if (now > p.reply_deadline_at && p.first_reply_at) out.push({ type: 'overdue', text: '节点逾期：已过回复时限，请更新进展' });
  return out;
}
function isSportsLead(d, u) {
  if (isManager(d, u)) return true;
  const b = d.boards.find(x => x.id === 'jiankang');
  return !!u && u.name === '小冉' && b && b.lead === '小冉';
}

const SPORTS_OPTIONS = ['跑步', '爬山', '健身', '篮球', '足球', '羽毛球', '网球', '高尔夫', '飞盘'];
function openSportsRound(d) { return d.sports_rounds.find(r => r.status === 'open') || null; }
function sportsCounts(d, round) {
  const counts = {};
  for (const o of SPORTS_OPTIONS) counts[o] = 0;
  if (round) for (const v of d.sports_votes.filter(x => x.round_id === round.id)) counts[v.project] = (counts[v.project] || 0) + 1;
  return counts;
}
function sportsLeader(d, round) {
  if (!round) return null;
  const counts = sportsCounts(d, round);
  let best = null;
  for (const [project, votes] of Object.entries(counts)) if (votes > 0 && (!best || votes > best.votes)) best = { project, votes };
  return best;
}

async function handler(req, res) {
  try {
    const url = new URL(req.url, 'http://localhost');
    const path = url.pathname.replace(/\/$/, '') || '/';
    const method = req.method;

    // ---- diag (no DB secrets): tests DNS + TCP + pg path inside the function ----
    // v4: plain dns.lookup succeeds but pg still reports ENOTFOUND, so test
    // the exact lookup net.connect uses (ADDRCONFIG hints), a raw TCP connect,
    // and a fresh pg Pool SELECT 1. Errors are sanitised: code + short message
    // only, password/host never echoed (host is already public).
    if (path === '/api/diag' && method === 'GET') {
      const dns = require('dns');
      const net = require('net');
      const sanitize = (e) => {
        if (!e) return null;
        let m = String((e.message || e.code || e)).replace(/:[^:\s]*@/, ':***@');
        return { code: e.code || null, msg: m.slice(0, 200) };
      };
      const lookup = (h, opts) => new Promise((resolve) => {
        const t = setTimeout(() => resolve({ host: h, opts: opts ? 'ADDRCONFIG' : 'plain', ok: false, err: 'LOOKUP_TIMEOUT' }), 5000);
        dns.lookup(h, opts || {}, (e, a) => { clearTimeout(t); resolve({ host: h, opts: opts ? 'ADDRCONFIG' : 'plain', ok: !e, addr: a || null, err: e ? (e.code || String(e)) : null }); });
      });
      const tcp = (h, port) => new Promise((resolve) => {
        const s = net.connect(port, h);
        const t = setTimeout(() => { s.destroy(); resolve({ host: h, port, ok: false, err: 'TCP_TIMEOUT' }); }, 5000);
        s.once('connect', () => { clearTimeout(t); s.end(); resolve({ host: h, port, ok: true, err: null }); });
        s.once('error', (e) => { clearTimeout(t); resolve({ host: h, port, ok: false, err: e.code || String(e) }); });
      });
      const pooler = 'aws-1-ap-southeast-1.pooler.supabase.com';
      const direct = 'db.wmadcluivzqijplrytfq.supabase.co';
      const dnsPlain = [];
      for (const h of [pooler, direct, 'www.google.com']) dnsPlain.push(await lookup(h));
      const dnsAddr = await lookup(pooler, { hints: dns.ADDRCONFIG });
      const tcpPooler = await tcp(pooler, 6543);
      const tcpDirect = await tcp(direct, 5432);
      let pgTest = null;
      try {
        const { Pool } = require('pg');
        const raw = process.env.DATABASE_URL || '';
        let parsedUser = '';
        try { parsedUser = new URL(raw).username; } catch {}
        const regions = ['ap-southeast-1', 'ap-northeast-1', 'ap-southeast-2', 'ap-south-1', 'us-east-1', 'us-west-1', 'eu-west-1', 'eu-central-1'];
        const ref = 'wmadcluivzqijplrytfq';
        let pw = '';
        try { pw = new URL(raw).password; } catch {}
        const mk = async (label, connStr) => {
          const p = new Pool({ connectionString: connStr, ssl: { rejectUnauthorized: false }, connectionTimeoutMillis: 5000, max: 1 });
          try { const r = await p.query('SELECT 1 AS one'); return { label, ok: true, rows: r.rows }; }
          catch (e) { return { label, ok: false, err: sanitize(e) }; }
          finally { await p.end().catch(() => {}); }
        };
        const jobs = regions.map((rg) => {
          const cs = 'postgres://postgres.' + ref + ':' + encodeURIComponent(pw) + '@aws-1-' + rg + '.pooler.supabase.com:6543/postgres';
          return mk('pooler-' + rg, cs);
        });
        pgTest = { url_user: parsedUser, regions: await Promise.all(jobs) };
      } catch (e) { pgTest = { setup_err: sanitize(e) }; }
      let dbHost = '';
      try { dbHost = new URL(db.resolveDatabaseUrl(process.env.DATABASE_URL || '')).hostname; } catch { dbHost = ''; }
      return send(res, 200, { dns_plain: dnsPlain, dns_addrconfig: dnsAddr, tcp_pooler: tcpPooler, tcp_direct: tcpDirect, pg_select1: pgTest, db_host: dbHost, node: process.version });
    }

    const d = await db.load();
    const tok = token(req);
    const me = tok ? d.users.find(u => (d.sessions.find(s => s.token === tok && s.expires_at > Date.now()) || {}).user_id === u.id) : null;
    const b = (method === 'POST' || method === 'PUT') ? await body(req) : {};

    // ---- auth ----
    if (path === '/api/auth/register' && method === 'POST') {
      const { phone, password, name, company, resources, needs } = b;
      if (!phone || !password || !name) return send(res, 400, { error: '手机号、口令和姓名必填' });
      if (d.users.some(u => u.phone === phone)) return send(res, 400, { error: '该手机号已注册，请直接登录' });
      const salt = crypto.randomBytes(16).toString('hex');
      const u = { id: db.uid('u'), phone, name, company: company || '', resources: resources || '', needs: needs || '', board: b.board || null, salt, pw: db.hashPw(password, salt), created_at: Date.now(), member_type: null, cohort: null, group: null, partner_category: null, ...memberFieldsFrom(b) };
      d.users.push(u);
      const t = crypto.randomBytes(24).toString('hex');
      d.sessions.push({ token: t, user_id: u.id, expires_at: Date.now() + SESSION_MAX_AGE * 1000 });
      await db.save(d); setSessionCookie(res, t); return send(res, 200, { token: t, user: pubUser(u), is_manager: isManager(d, u) });
    }
    if (path === '/api/auth/login' && method === 'POST') {
      const u = d.users.find(x => x.phone === b.phone);
      if (!u || db.hashPw(b.password || '', u.salt) !== u.pw) return send(res, 401, { error: '手机号或口令不对' });
      const t = crypto.randomBytes(24).toString('hex');
      d.sessions.push({ token: t, user_id: u.id, expires_at: Date.now() + SESSION_MAX_AGE * 1000 });
      await db.save(d); setSessionCookie(res, t); return send(res, 200, { token: t, user: pubUser(u), is_manager: isManager(d, u) });
    }
    if (path === '/api/auth/logout' && method === 'POST') {
      if (!me) return send(res, 401, { error: '未登录' });
      d.sessions = d.sessions.filter(s => s.user_id !== me.id);
      await db.save(d); clearSessionCookie(res); return send(res, 200, { ok: true });
    }
    if (path === '/api/auth/me' && method === 'GET') {
      if (!me) return send(res, 401, { error: '未登录' });
      return send(res, 200, { user: pubUser(me), is_manager: isManager(d, me) });
    }
    if (path === '/api/auth/claim' && method === 'POST') {
      if (!me) return send(res, 401, { error: '未登录' });
      // With member_id the wrong-code attempt is counted against that profile (void after 5).
      const m = b.member_id ? d.members.find(x => x.id === b.member_id) : d.members.find(x => x.claim_code === b.code);
      if (!m) return send(res, 400, { error: '认领码不对' });
      if (m.claim_code !== b.code) { m.claim_attempts = (m.claim_attempts || 0) + 1; await db.save(d); return send(res, 400, { error: '认领码不对（已输错 ' + m.claim_attempts + ' 次，5次作废）' }); }
      if (m.claim_attempts >= 5) return send(res, 400, { error: '认领码已作废（输错5次）' });
      if (m.claim_expires_at && Date.now() > m.claim_expires_at) return send(res, 400, { error: '认领码已过期（7天）' });
      m.claimed_by = me.id; m.claim_attempts = 0;
      me.company = me.company || m.company; me.resources = me.resources || m.resources; me.needs = me.needs || m.needs; me.board = m.board;
      for (const [k, v] of Object.entries(memberFieldsFrom(m))) if (v !== undefined && (me[k] === null || me[k] === undefined)) me[k] = v;
      await db.save(d); return send(res, 200, { ok: true, member: m, user: pubUser(me) });
    }

    // ---- public boards / posts (visitors can read the facade list, details need login) ----
    if (path === '/api/boards' && method === 'GET') {
      const boards = d.boards.map(x => ({ ...x, pending: d.posts.filter(p => p.board_id === x.id && !p.taken).length, projects: d.projects.filter(p => p.board_id === x.id && p.stage !== '完成').length }));
      return send(res, 200, { boards });
    }
    if (path === '/api/posts' && method === 'GET') {
      const list = [...d.posts].reverse().map(p => ({ ...p, taken: !!d.projects.find(pr => pr.post_id === p.id) }));
      const byBoard = url.searchParams.get('board');
      return send(res, 200, { posts: byBoard ? list.filter(p => p.board_id === byBoard) : list });
    }
    if (path === '/api/posts' && method === 'POST') {
      if (!me) return send(res, 401, { error: '发布和接单需要先注册入驻' });
      const board = d.boards.find(x => x.id === b.board_id) || d.boards[0];
      const p = { id: db.uid('p'), board_id: board.id, board_name: board.name, category: board.kind, title: b.title || '', content: b.content || '', publisher_id: me.id, publisher_name: me.name, deadline_hours: b.deadline_hours != null ? Number(b.deadline_hours) : 72, created_at: Date.now() };
      d.posts.push(p); await db.save(d); return send(res, 200, { post: p });
    }
    const acceptMatch = path.match(/^\/api\/posts\/([^/]+)\/accept$/);
    if (acceptMatch && method === 'POST') {
      if (!me) return send(res, 401, { error: '接单需要先注册入驻' });
      const post = d.posts.find(p => p.id === acceptMatch[1]); if (!post) return send(res, 404, { error: '需求不存在' });
      if (d.projects.find(pr => pr.post_id === post.id)) return send(res, 400, { error: '这单已被接走' });
      const pr = { id: db.uid('pr'), post_id: post.id, title: post.title, board_id: post.board_id, board_name: post.board_name, main_id: me.id, main_name: me.name, aux_id: null, aux_name: null, aux_status: null, stage: '已接单', progress: 10, reply_deadline_at: Date.now() + (post.deadline_hours * 3600 * 1000), first_reply_at: null, last_update_at: Date.now(), created_at: Date.now() };
      d.projects.push(pr);
      d.project_updates.push({ id: db.uid('pu'), project_id: pr.id, user_id: me.id, user_name: me.name, text: '接单，主负责已确认', stage: pr.stage, progress: 10, created_at: Date.now() });
      await db.save(d); return send(res, 200, { project: { ...pr, alerts: alertsFor(pr, d) } });
    }

    // ---- projects ----
    if (path === '/api/projects' && method === 'GET') {
      const list = [...d.projects].reverse().map(p => ({ ...p, alerts: alertsFor(p, d), updates: d.project_updates.filter(u => u.project_id === p.id) }));
      return send(res, 200, { projects: list });
    }
    const projMatch = path.match(/^\/api\/projects\/([^/]+)$/);
    if (projMatch && method === 'GET') {
      const p = d.projects.find(x => x.id === projMatch[1]); if (!p) return send(res, 404, { error: '项目不存在' });
      return send(res, 200, { project: { ...p, alerts: alertsFor(p, d), updates: d.project_updates.filter(u => u.project_id === p.id) } });
    }
    const updMatch = path.match(/^\/api\/projects\/([^/]+)\/update$/);
    if (updMatch && method === 'POST') {
      if (!me) return send(res, 401, { error: '未登录' });
      const p = d.projects.find(x => x.id === updMatch[1]); if (!p) return send(res, 404, { error: '项目不存在' });
      if (p.main_id !== me.id && p.aux_id !== me.id) return send(res, 403, { error: '只有项目参与方可以更新进展' });
      if (!p.first_reply_at) p.first_reply_at = Date.now();
      if (b.stage) p.stage = b.stage; if (b.progress != null) p.progress = Math.max(0, Math.min(100, Number(b.progress)));
      p.last_update_at = Date.now();
      d.project_updates.push({ id: db.uid('pu'), project_id: p.id, user_id: me.id, user_name: me.name, text: b.text || '', stage: p.stage, progress: p.progress, created_at: Date.now() });
      await db.save(d); return send(res, 200, { project: { ...p, alerts: alertsFor(p, d) } });
    }
    const auxMatch = path.match(/^\/api\/projects\/([^/]+)\/apply-aux$/);
    if (auxMatch && method === 'POST') {
      if (!me) return send(res, 401, { error: '未登录' });
      const p = d.projects.find(x => x.id === auxMatch[1]); if (!p) return send(res, 404, { error: '项目不存在' });
      if (p.main_id === me.id) return send(res, 400, { error: '主负责人不需要再申请辅助' });
      if (p.aux_id) return send(res, 400, { error: '项目已有辅助（每项目最多1主1辅，共2人）' });
      p.aux_id = me.id; p.aux_name = me.name; p.aux_status = 'pending';
      d.project_updates.push({ id: db.uid('pu'), project_id: p.id, user_id: me.id, user_name: me.name, text: '申请作为辅助参与，待主负责人确认', stage: p.stage, progress: p.progress, created_at: Date.now() });
      await db.save(d); return send(res, 200, { project: p });
    }
    const confirmMatch = path.match(/^\/api\/projects\/([^/]+)\/confirm-aux$/);
    if (confirmMatch && method === 'POST') {
      if (!me) return send(res, 401, { error: '未登录' });
      const p = d.projects.find(x => x.id === confirmMatch[1]); if (!p) return send(res, 404, { error: '项目不存在' });
      if (p.main_id !== me.id) return send(res, 403, { error: '只有主负责人可以确认辅助' });
      p.aux_status = 'confirmed';
      d.project_updates.push({ id: db.uid('pu'), project_id: p.id, user_id: me.id, user_name: me.name, text: '辅助已确认：' + (p.aux_name || ''), stage: p.stage, progress: p.progress, created_at: Date.now() });
      await db.save(d); return send(res, 200, { project: p });
    }

    // ---- strategic map / members ----
    if (path === '/api/map' && method === 'GET') {
      const boards = d.boards.map(x => ({ id: x.id, name: x.name, lead: x.lead, pending: d.posts.filter(p => p.board_id === x.id && !d.projects.find(pr => pr.post_id === p.id)).length, active_projects: d.projects.filter(p => p.board_id === x.id && p.stage !== '完成').length, alerts: d.projects.filter(p => p.board_id === x.id && alertsFor(p, d).length).length }));
      const people = d.users.map(u => ({ id: u.id, name: u.name, company: u.company, resources: u.resources, needs: u.needs, member_type: u.member_type || null, cohort: u.cohort || null, group: u.group || null, partner_category: u.partner_category || null, projects: d.projects.filter(p => p.main_id === u.id || p.aux_id === u.id).map(p => ({ id: p.id, title: p.title, role: p.main_id === u.id ? '主负责' : '辅助', stage: p.stage })) }));
      const summary = { members: d.users.length, posts: d.posts.length, projects: d.projects.length, active: d.projects.filter(p => p.stage !== '完成').length, alerts: d.projects.filter(p => alertsFor(p, d).length).length };
      return send(res, 200, { boards, people, ...splitByType(people), summary });
    }
    if (path === '/api/members' && method === 'GET') {
      const users = d.users.map(pubUser);
      const profiles = d.members.map(pubMember);
      const all = [...users, ...profiles];
      return send(res, 200, { users, profiles, ...splitByType(all) });
    }

    // ---- room activities (courses / meetings / activities) ----
    if (path === '/api/activities' && method === 'GET') {
      const byBoard = url.searchParams.get('board');
      const list = [...d.activities].reverse();
      return send(res, 200, { activities: byBoard ? list.filter(a => a.board_id === byBoard) : list });
    }
    if (path === '/api/activities' && method === 'POST') {
      if (!me) return send(res, 401, { error: '未登录' });
      const kind = b.kind || 'activity';
      if (!['course', 'meeting', 'activity'].includes(kind)) return send(res, 400, { error: '类型不对：course / meeting / activity' });
      const board = d.boards.find(x => x.id === b.board_id);
      if (!board) return send(res, 404, { error: '板块不存在' });
      if (board.id === 'chang' && kind === 'course' && !isManager(d, me) && me.name !== '王校长') return send(res, 403, { error: '学院课程只有管理人或王校长可以发布' });
      const a = { id: db.uid('act'), board_id: board.id, board_name: board.name, kind, title: b.title || '', content: b.content || '', time: b.time || '', capacity: b.capacity != null ? Number(b.capacity) : null, creator_id: me.id, creator_name: me.name, signups: [], notes: [], created_at: Date.now() };
      d.activities.push(a); await db.save(d); return send(res, 200, { activity: a });
    }
    const signupMatch = path.match(/^\/api\/activities\/([^/]+)\/signup$/);
    if (signupMatch && method === 'POST') {
      if (!me) return send(res, 401, { error: '未登录' });
      const a = d.activities.find(x => x.id === signupMatch[1]); if (!a) return send(res, 404, { error: '活动不存在' });
      if (a.signups.some(s => s.user_id === me.id)) return send(res, 400, { error: '已经报过名了' });
      if (a.capacity != null && a.signups.length >= a.capacity) return send(res, 400, { error: '名额已满' });
      a.signups.push({ user_id: me.id, name: me.name, created_at: Date.now() });
      await db.save(d); return send(res, 200, { activity: a });
    }
    const noteMatch = path.match(/^\/api\/activities\/([^/]+)\/note$/);
    if (noteMatch && method === 'POST') {
      if (!me) return send(res, 401, { error: '未登录' });
      const a = d.activities.find(x => x.id === noteMatch[1]); if (!a) return send(res, 404, { error: '活动不存在' });
      const isParticipant = a.creator_id === me.id || a.signups.some(s => s.user_id === me.id);
      if (!isParticipant) return send(res, 403, { error: '只有参与方可以留小结' });
      if (!b.text) return send(res, 400, { error: '小结内容不能为空' });
      a.notes.push({ user_id: me.id, user_name: me.name, text: b.text, created_at: Date.now() });
      await db.save(d); return send(res, 200, { activity: a });
    }

    // ---- sports signup ----
    if (path === '/api/sports' && method === 'GET') {
      const round = openSportsRound(d);
      const myVote = me && round ? (d.sports_votes.find(v => v.round_id === round.id && v.user_id === me.id) || null) : null;
      return send(res, 200, { round, options: SPORTS_OPTIONS, counts: sportsCounts(d, round), my_vote: myVote ? myVote.project : null, leader: sportsLeader(d, round) });
    }
    if (path === '/api/sports/vote' && method === 'POST') {
      if (!me) return send(res, 401, { error: '未登录' });
      let project = b.project;
      if (project === '其他') {
        const other = (b.otherText || '').trim();
        if (!other) return send(res, 400, { error: '选“其他”请填写项目名称' });
        if (other.length > 20) return send(res, 400, { error: '“其他”项目名称不能超过20字' });
        project = '其他：' + other;
      } else if (!SPORTS_OPTIONS.includes(project)) {
        return send(res, 400, { error: '项目不对' });
      }
      let round = openSportsRound(d);
      if (!round) {
        round = { id: db.uid('sr'), title: '本期文体活动报名', status: 'open', deadline: null, created_at: Date.now() };
        d.sports_rounds.push(round);
      }
      const existing = d.sports_votes.find(v => v.round_id === round.id && v.user_id === me.id);
      if (existing) { existing.project = project; existing.updated_at = Date.now(); }
      else d.sports_votes.push({ id: db.uid('sv'), round_id: round.id, user_id: me.id, user_name: me.name, project, created_at: Date.now() });
      await db.save(d);
      return send(res, 200, { round, counts: sportsCounts(d, round), my_vote: project, leader: sportsLeader(d, round) });
    }
    if (path === '/api/sports/round' && method === 'POST') {
      if (!me || !isSportsLead(d, me)) return send(res, 403, { error: '只有管理人或小冉可以发一期报名' });
      const prev = openSportsRound(d);
      if (prev) prev.status = 'closed';
      const round = { id: db.uid('sr'), title: b.title || '本期文体活动报名', status: 'open', deadline: b.deadline || null, created_at: Date.now() };
      d.sports_rounds.push(round);
      await db.save(d); return send(res, 200, { round });
    }
    if (path === '/api/sports/close' && method === 'POST') {
      if (!me || !isSportsLead(d, me)) return send(res, 403, { error: '只有管理人或小冉可以关闭报名' });
      const round = openSportsRound(d);
      if (!round) return send(res, 400, { error: '当前没有进行中的一期' });
      round.status = 'closed';
      const first = sportsLeader(d, round);
      await db.save(d); return send(res, 200, { round, first });
    }

    // ---- chat (private, 2 participants only; manager cannot read it) ----
    if (path === '/api/messages/conversations' && method === 'GET') {
      if (!me) return send(res, 401, { error: '未登录' });
      const others = {};
      d.messages.filter(m => m.from_id === me.id || m.to_id === me.id).forEach(m => {
        const oid = m.from_id === me.id ? m.to_id : m.from_id;
        if (!others[oid] || others[oid].created_at < m.created_at) others[oid] = m;
      });
      const list = Object.entries(others).map(([oid, last]) => {
        const u = d.users.find(x => x.id === oid) || d.members.find(x => x.id === oid);
        const unread = d.messages.filter(m => m.to_id === me.id && m.from_id === oid && !m.read_at).length;
        return { with_id: oid, with_name: u ? u.name : '成员', last_text: last.text, last_at: last.created_at, unread, online: false };
      }).sort((a, b) => b.last_at - a.last_at);
      return send(res, 200, { conversations: list });
    }
    if (path === '/api/messages' && method === 'GET') {
      if (!me) return send(res, 401, { error: '未登录' });
      const withId = url.searchParams.get('with'); if (!withId) return send(res, 400, { error: '缺少对话方' });
      const list = d.messages.filter(m => (m.from_id === me.id && m.to_id === withId) || (m.from_id === withId && m.to_id === me.id)).sort((a, b) => a.created_at - b.created_at);
      list.forEach(m => { if (m.to_id === me.id && !m.read_at) m.read_at = Date.now(); });
      await db.save(d);
      return send(res, 200, { messages: list });
    }
    if (path === '/api/messages' && method === 'POST') {
      if (!me) return send(res, 401, { error: '未登录' });
      const to = d.users.find(u => u.id === b.to) || d.members.find(m => m.id === b.to);
      if (!to || !b.text) return send(res, 400, { error: '对话方或内容不对' });
      if (to.id === me.id) return send(res, 400, { error: '不能给自己发消息' });
      const m = { id: db.uid('msg'), from_id: me.id, from_name: me.name, to_id: to.id, to_name: to.name, text: b.text, created_at: Date.now(), read_at: null };
      d.messages.push(m); await db.save(d); return send(res, 200, { message: m });
    }

    // ---- manager desk ----
    if (path === '/api/manager/summary' && method === 'GET') {
      if (!me || !isManager(d, me)) return send(res, 403, { error: '只有管理人可以查看摘要' });
      const pending = d.posts.filter(p => !d.projects.find(pr => pr.post_id === p.id));
      const active = d.projects.filter(p => p.stage !== '完成');
      const alerts = [];
      for (const p of active) for (const a of alertsFor(p, d)) { const t = p.title + '：' + a.text; if (!alerts.includes(t)) alerts.push(t); }
      const boardsNeedingLead = d.boards.filter(x => !x.lead && !(x.leads && x.leads.length)).map(x => ({ id: x.id, name: x.name }));
      const unclaimed = d.members.filter(m => !m.claimed_by);
      const round = openSportsRound(d);
      return send(res, 200, {
        date: new Date().toISOString().slice(0, 10),
        pending_orders: pending.length,
        active_projects: active.length,
        alerts,
        boards_needing_lead: boardsNeedingLead,
        unclaimed_profiles: unclaimed.length,
        unclaimed_names: unclaimed.map(m => m.name),
        sports_leader: sportsLeader(d, round),
        sports_round: round ? { id: round.id, title: round.title } : null,
      });
    }
    if (path === '/api/manager/assign' && method === 'POST') {
      if (!me || !isManager(d, me)) return send(res, 403, { error: '只有管理人可以指派负责人' });
      const board = d.boards.find(x => x.id === b.board_id); if (!board) return send(res, 404, { error: '板块不存在' });
      const member = d.members.find(m => m.id === b.member_id) || d.users.find(u => u.id === b.member_id);
      if (!member) return send(res, 404, { error: '成员不存在' });
      board.lead = member.name; board.lead_member_id = member.id;
      await db.save(d); return send(res, 200, { board });
    }
    if (path === '/api/manager/proxy' && method === 'POST') {
      if (!me || !isManager(d, me)) return send(res, 403, { error: '只有管理人可以代录成员档案' });
      const code = String(Math.floor(1000000000 + Math.random() * 9000000000));
      const m = { id: db.uid('m'), name: b.name || '', company: b.company || '', resources: b.resources || '', needs: b.needs || '', board: b.board_id || null, claimed_by: null, claim_code: code, claim_expires_at: Date.now() + 7 * 24 * 3600 * 1000, claim_attempts: 0, created_at: Date.now(), ...memberFieldsFrom(b) };
      d.members.push(m); await db.save(d); return send(res, 200, { member: m, claim_code: code });
    }
    if (path === '/api/manager/classify' && method === 'POST') {
      if (!me || !isManager(d, me)) return send(res, 403, { error: '只有管理人可以分类成员' });
      const fields = memberFieldsFrom(b);
      if (!Object.keys(fields).length) return send(res, 400, { error: '没有要改的分类字段' });
      const target = (b.user_id && d.users.find(u => u.id === b.user_id)) || (b.member_id && d.members.find(m => m.id === b.member_id));
      if (!target) return send(res, 404, { error: '成员不存在' });
      Object.assign(target, fields);
      await db.save(d); return send(res, 200, { ok: true, user: target.id.startsWith('u-') ? pubUser(target) : pubMember(target) });
    }
    if (path === '/api/manager/claims' && method === 'GET') {
      if (!me || !isManager(d, me)) return send(res, 403, { error: '只有管理人可以查看认领码' });
      return send(res, 200, { members: d.members });
    }

    // ---- guandan ----
    if (path === '/api/guandan/create' && method === 'POST') {
      if (!me) return send(res, 401, { error: '未登录' });
      const t = gd.newTable(me.id);
      d.guandan_tables.push(t);
      await db.save(d); return send(res, 200, { table: gd.snapshot(t, 0) });
    }
    if (path === '/api/guandan/tables' && method === 'GET') {
      const live = d.guandan_tables.filter(t => t.status === 'playing' || t.status === 'waiting');
      return send(res, 200, { waiting: live.filter(t => t.status === 'waiting').length, playing: live.filter(t => t.status === 'playing').length });
    }
    const gdGetMatch = path.match(/^\/api\/guandan\/([^/]+)$/);
    if (gdGetMatch && method === 'GET') {
      if (!me) return send(res, 401, { error: '未登录' });
      const t = d.guandan_tables.find(x => x.id === gdGetMatch[1]); if (!t) return send(res, 404, { error: '牌桌不存在' });
      const mySeat = t.seats.findIndex(s => s.user_id === me.id);
      if (mySeat < 0) return send(res, 403, { error: '不是这桌的玩家' });
      if (gd.checkTimeout(t)) await db.save(d);
      else if (t.status === 'playing' && t.current !== null && t.seats[t.current].ai) { gd.advanceAI(t); await db.save(d); }
      return send(res, 200, { table: gd.snapshot(t, mySeat) });
    }
    const gdPlayMatch = path.match(/^\/api\/guandan\/([^/]+)\/play$/);
    if (gdPlayMatch && method === 'POST') {
      if (!me) return send(res, 401, { error: '未登录' });
      const t = d.guandan_tables.find(x => x.id === gdPlayMatch[1]); if (!t) return send(res, 404, { error: '牌桌不存在' });
      const mySeat = t.seats.findIndex(s => s.user_id === me.id);
      if (mySeat < 0) return send(res, 403, { error: '不是这桌的玩家' });
      if (t.status !== 'playing') return send(res, 400, { error: '这桌已经结束', table: gd.snapshot(t, mySeat) });
      if (gd.checkTimeout(t)) { await db.save(d); if (t.current !== mySeat) return send(res, 400, { error: '已超时自动处理，还没轮到你出牌', table: gd.snapshot(t, mySeat) }); }
      if (t.current !== mySeat) return send(res, 400, { error: '还没轮到你出牌', table: gd.snapshot(t, mySeat) });
      const ids = Array.isArray(b.cardIds) ? b.cardIds : [];
      if (!ids.length) return send(res, 400, { error: '请选择要出的牌' });
      const hand = t.hands[mySeat];
      const cards = ids.map(id => hand.find(c => c.id === id));
      if (cards.some(c => !c)) return send(res, 400, { error: '手里没有这张牌' });
      if (cards.length === 1 && gd.isWild(cards[0], t.level) && hand.length > 1) return send(res, 400, { error: '逢人配不能单出（只剩这一张时除外）' });
      const interps = gd.parseHand(cards, t.level);
      if (!interps.length) return send(res, 400, { error: '牌型不合法' });
      const current = t.circle.plays.length ? t.circle.plays[t.circle.plays.length - 1] : null;
      let interp;
      if (current) {
        const cur = { type: current.type, effRank: current.effRank, count: current.cards.length };
        const beating = interps.filter(x => gd.canBeat(x, cur, t.level));
        if (!beating.length) return send(res, 400, { error: '压不过上家' });
        beating.sort((x, y) => (x.wildUsed - y.wildUsed) || (x.effRank - y.effRank));
        interp = beating[0];
      } else {
        interp = interps[0];
      }
      gd.applyPlay(t, mySeat, cards, interp);
      gd.advanceAI(t);
      await db.save(d); return send(res, 200, { table: gd.snapshot(t, mySeat) });
    }
    const gdPassMatch = path.match(/^\/api\/guandan\/([^/]+)\/pass$/);
    if (gdPassMatch && method === 'POST') {
      if (!me) return send(res, 401, { error: '未登录' });
      const t = d.guandan_tables.find(x => x.id === gdPassMatch[1]); if (!t) return send(res, 404, { error: '牌桌不存在' });
      const mySeat = t.seats.findIndex(s => s.user_id === me.id);
      if (mySeat < 0) return send(res, 403, { error: '不是这桌的玩家' });
      if (t.status !== 'playing') return send(res, 400, { error: '这桌已经结束', table: gd.snapshot(t, mySeat) });
      if (gd.checkTimeout(t)) { await db.save(d); if (t.current !== mySeat) return send(res, 400, { error: '已超时自动处理，还没轮到你出牌', table: gd.snapshot(t, mySeat) }); }
      if (t.current !== mySeat) return send(res, 400, { error: '还没轮到你出牌', table: gd.snapshot(t, mySeat) });
      if (!t.circle.plays.length) return send(res, 400, { error: '领出方不能过牌' });
      gd.applyPass(t, mySeat);
      gd.advanceAI(t);
      await db.save(d); return send(res, 200, { table: gd.snapshot(t, mySeat) });
    }
    const gdLeaveMatch = path.match(/^\/api\/guandan\/([^/]+)\/leave$/);
    if (gdLeaveMatch && method === 'POST') {
      if (!me) return send(res, 401, { error: '未登录' });
      const t = d.guandan_tables.find(x => x.id === gdLeaveMatch[1]); if (!t) return send(res, 404, { error: '牌桌不存在' });
      const mySeat = t.seats.findIndex(s => s.user_id === me.id);
      if (mySeat < 0) return send(res, 403, { error: '不是这桌的玩家' });
      t.seats[mySeat].ai = true; t.seats[mySeat].user_id = null; t.seats[mySeat].name = 'AI托管';
      if (!t.seats.some(s => !s.ai)) { t.status = 'finished'; t.current = null; t.deadline = null; }
      else gd.advanceAI(t);
      await db.save(d); return send(res, 200, { ok: true, status: t.status });
    }

    return send(res, 404, { error: '接口不存在：' + path });
  } catch (e) {
    console.error(e);
    // Coarse error code only (no host, no password, no raw message) so the
    // failure class can be diagnosed from outside without leaking internals.
    const m = (e.message || '') + ' ' + (e.code || '');
    const code = /ENOTFOUND/i.test(m) ? 'DNS'
      : /password authentication failed|Tenant or user not found|28P01/i.test(m) ? 'AUTH'
      : /SSL/i.test(m) ? 'SSL'
      : /ECONNREFUSED/i.test(m) ? 'REFUSED'
      : /timeout/i.test(m) ? 'TIMEOUT'
      : 'DB';
    // Hostname only (no user, no password, no raw message) so the failing
    // endpoint can be identified from outside.
    let host = '';
    try { host = new URL(db.resolveDatabaseUrl(process.env.DATABASE_URL || '')).hostname; } catch { host = ''; }
    return send(res, 500, { error: '服务器暂时连不上，请稍后再试', code, host });
  }
}
module.exports = handler;
