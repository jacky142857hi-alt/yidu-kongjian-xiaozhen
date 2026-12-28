// Local end-to-end probe against http://localhost:3000
// register A (阿武/manager) + B -> B publishes -> A accepts -> project -> aux -> update -> chat A<->B, manager proxy+claim, no-patent check.
const BASE = process.env.BASE || 'http://localhost:3000';
async function call(path, token, body, method = 'POST') {
  const r = await fetch(BASE + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(path + ' -> ' + r.status + ' ' + JSON.stringify(j)); return j;
}
async function get(path, token) { const r = await fetch(BASE + path, { headers: token ? { Authorization: 'Bearer ' + token } : {} }); const j = await r.json(); if (!r.ok) throw new Error(path + ' -> ' + r.status + ' ' + JSON.stringify(j)); return j; }
(async () => {
  const a = await call('/api/auth/register', null, { phone: '13800000001', password: 'test1234', name: '阿武', company: '长三角科创学院' });
  console.log('A registered, manager=', a.is_manager);
  const b = await call('/api/auth/register', null, { phone: '13800000002', password: 'test1234', name: '测试乙', company: '测试公司', resources: '渠道', needs: '货源' });
  console.log('B registered');
  const boards = await get('/api/boards'); console.log('boards=', boards.boards.length, boards.boards.map(x => x.name + ':' + (x.lead || '待指派')).join(','));
  if (boards.boards.length !== 9) throw new Error('expected 9 boards');
  const post = await call('/api/posts', b.token, { board_id: 'chuhai', title: '越南出海找经销商测试单', content: '找越南当地经销商', deadline_hours: 72 });
  console.log('post created, category=', post.post.category);
  const pr = await call('/api/posts/' + post.post.id + '/accept', a.token);
  console.log('project created, main=', pr.project.main_name, 'stage=', pr.project.stage, 'deadline=', new Date(pr.project.reply_deadline_at).toISOString());
  const aux = await call('/api/projects/' + pr.project.id + '/apply-aux', b.token);
  console.log('aux applied, status=', aux.project.aux_status);
  const conf = await call('/api/projects/' + pr.project.id + '/confirm-aux', a.token);
  console.log('aux confirmed, status=', conf.project.aux_status);
  const upd = await call('/api/projects/' + pr.project.id + '/update', a.token, { text: '已联系越南客户', stage: '对接中', progress: 30 });
  console.log('project updated, stage=', upd.project.stage, 'progress=', upd.project.progress, 'alerts=', JSON.stringify(upd.project.alerts));
  const msg = await call('/api/messages', a.token, { to: b.user.id, text: '你好，这单我接了' });
  console.log('message sent, id=', msg.message.id);
  const inbox = await get('/api/messages?with=' + a.user.id, b.token);
  console.log('B read messages, count=', inbox.messages.length, 'first=', inbox.messages[0]?.text);
  const reply = await call('/api/messages', b.token, { to: a.user.id, text: '好的，资料发你' });
  const convA = await get('/api/messages/conversations', a.token);
  console.log('A conversations=', convA.conversations.length, 'unread=', convA.conversations[0]?.unread);
  const map = await get('/api/map'); console.log('map summary=', JSON.stringify(map.summary));
  const proxy = await call('/api/manager/proxy', a.token, { name: '测试丙', company: '测试厂', resources: '零部件', needs: '出海' });
  console.log('proxy member, claim code len=', proxy.claim_code.length);
  const c = await call('/api/auth/register', null, { phone: '13800000003', password: 'test1234', name: '测试丙' });
  const claimed = await call('/api/auth/claim', c.token, { code: proxy.claim_code });
  console.log('claimed=', claimed.member.name);
  // privacy: a third user must not see A-B chat
  const convC = await get('/api/messages/conversations', c.token);
  if (convC.conversations.length) throw new Error('third user can see conversations!');
  console.log('privacy OK: third user sees 0 conversations');
  console.log('PROBE PASSED');
})().catch(e => { console.error('PROBE FAILED:', e.message); process.exit(1); });
