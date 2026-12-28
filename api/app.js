// Single API entry for Vercel (rewrites /api/* -> /api/app) and local server.js.
// CommonJS. All routes are /api/... ; auth is Bearer token, town's own
// phone+password registration — no Muse login anywhere.
const crypto = require('crypto');
const db = require('../lib/db');

function send(res, code, obj) { res.statusCode = code; res.setHeader('Content-Type', 'application/json; charset=utf-8'); res.end(JSON.stringify(obj)); }
async function body(req) {
  if (req.body) return req.body;
  const chunks = []; for await (const c of req) chunks.push(c);
  const t = Buffer.concat(chunks).toString('utf8');
  try { return t ? JSON.parse(t) : {}; } catch { return {}; }
}
function token(req) { const h = req.headers.authorization || req.headers['x-token'] || ''; return h.replace(/^Bearer\s+/i, '').trim(); }
function isManager(d, u) {
  if (!u) return false;
  if (process.env.MANAGER_PHONE && u.phone === process.env.MANAGER_PHONE) return true;
  if (u.name === '阿武') return true;
  return d.users[0] && d.users[0].id === u.id;
}
function pubUser(u) { if (!u) return null; return { id: u.id, name: u.name, phone: u.phone, company: u.company || '', resources: u.resources || '', needs: u.needs || '', board: u.board || null, created_at: u.created_at }; }
function alertsFor(p, d) {
  const out = []; const now = Date.now();
  if (p.stage === '完成') return out;
  if (now > p.reply_deadline_at && !p.first_reply_at) out.push({ type: 'timeout', text: '超时未回复：在规定时限内未回复' });
  if (p.last_update_at && now - p.last_update_at > 72 * 3600 * 1000) out.push({ type: 'stale', text: '久无更新：超过72小时没有新进展' });
  if (now > p.reply_deadline_at && p.first_reply_at) out.push({ type: 'overdue', text: '节点逾期：已过回复时限，请更新进展' });
  return out;
}

async function handler(req, res) {
  try {
    const url = new URL(req.url, 'http://localhost');
    const path = url.pathname.replace(/\/$/, '') || '/';
    const method = req.method;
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
      const u = { id: db.uid('u'), phone, name, company: company || '', resources: resources || '', needs: needs || '', salt, pw: db.hashPw(password, salt), created_at: Date.now() };
      d.users.push(u);
      const t = crypto.randomBytes(24).toString('hex');
      d.sessions.push({ token: t, user_id: u.id, expires_at: Date.now() + 30 * 24 * 3600 * 1000 });
      await db.save(d); return send(res, 200, { token: t, user: pubUser(u), is_manager: isManager(d, u) });
    }
    if (path === '/api/auth/login' && method === 'POST') {
      const u = d.users.find(x => x.phone === b.phone);
      if (!u || db.hashPw(b.password || '', u.salt) !== u.pw) return send(res, 401, { error: '手机号或口令不对' });
      const t = crypto.randomBytes(24).toString('hex');
      d.sessions.push({ token: t, user_id: u.id, expires_at: Date.now() + 30 * 24 * 3600 * 1000 });
      await db.save(d); return send(res, 200, { token: t, user: pubUser(u), is_manager: isManager(d, u) });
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
      const people = d.users.map(u => ({ id: u.id, name: u.name, company: u.company, resources: u.resources, needs: u.needs, projects: d.projects.filter(p => p.main_id === u.id || p.aux_id === u.id).map(p => ({ id: p.id, title: p.title, role: p.main_id === u.id ? '主负责' : '辅助', stage: p.stage })) }));
      const summary = { members: d.users.length, posts: d.posts.length, projects: d.projects.length, active: d.projects.filter(p => p.stage !== '完成').length, alerts: d.projects.filter(p => alertsFor(p, d).length).length };
      return send(res, 200, { boards, people, summary });
    }
    if (path === '/api/members' && method === 'GET') {
      const users = d.users.map(pubUser);
      const profiles = d.members.map(m => ({ id: m.id, name: m.name, company: m.company, resources: m.resources, needs: m.needs, board: m.board, claimed: !!m.claimed_by }));
      return send(res, 200, { users, profiles });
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
      const m = { id: db.uid('m'), name: b.name || '', company: b.company || '', resources: b.resources || '', needs: b.needs || '', board: b.board_id || null, claimed_by: null, claim_code: code, claim_expires_at: Date.now() + 7 * 24 * 3600 * 1000, claim_attempts: 0, created_at: Date.now() };
      d.members.push(m); await db.save(d); return send(res, 200, { member: m, claim_code: code });
    }
    if (path === '/api/manager/claims' && method === 'GET') {
      if (!me || !isManager(d, me)) return send(res, 403, { error: '只有管理人可以查看认领码' });
      return send(res, 200, { members: d.members });
    }

    return send(res, 404, { error: '接口不存在：' + path });
  } catch (e) { console.error(e); return send(res, 500, { error: '服务器出错：' + e.message }); }
}
module.exports = handler;
