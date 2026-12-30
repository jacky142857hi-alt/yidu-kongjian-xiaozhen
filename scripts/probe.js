// Local end-to-end probe against http://localhost:3000
// register A (阿武/manager) + B -> B publishes -> A accepts -> project -> aux -> update -> chat A<->B, manager proxy+claim, no-patent check.
// Plus v14: 10 boards, member classification, sports auto-round + 其他 merge, guandan create+play+leave.
const BASE = process.env.BASE || 'http://localhost:3000';
async function call(path, token, body, method = 'POST') {
  const r = await fetch(BASE + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(path + ' -> ' + r.status + ' ' + JSON.stringify(j)); return j;
}
async function get(path, token) { const r = await fetch(BASE + path, { headers: token ? { Authorization: 'Bearer ' + token } : {} }); const j = await r.json(); if (!r.ok) throw new Error(path + ' -> ' + r.status + ' ' + JSON.stringify(j)); return j; }
(async () => {
  const a = await call('/api/auth/register', null, { phone: '13800000001', password: 'test1234', name: '阿武', company: '长三角科创学院' });
  console.log('A registered, manager=', a.is_manager);
  const b = await call('/api/auth/register', null, { phone: '13800000002', password: 'test1234', name: '测试乙', company: '测试公司', resources: '渠道', needs: '货源', member_type: 'student', cohort: '1', group: 2 });
  console.log('B registered, member_type=', b.user.member_type, 'cohort=', b.user.cohort, 'group=', b.user.group);
  if (b.user.member_type !== 'student' || b.user.cohort !== '1' || b.user.group !== 2) throw new Error('register classification fields missing');
  const boards = await get('/api/boards'); console.log('boards=', boards.boards.length, boards.boards.map(x => x.name + ':' + (x.lead || (x.leads || []).map(l => l.name).join('+') || '待指派')).join(','));
  if (boards.boards.length !== 10) throw new Error('expected 10 boards');
  const byId = Object.fromEntries(boards.boards.map(x => [x.id, x]));
  if (byId.chang.name !== '长三角科创学院' || byId.chang.lead !== '王校长') throw new Error('chang board wrong');
  if (byId.tourong.lead !== '海华' || JSON.stringify(byId.tourong.floors) !== JSON.stringify(['投融资俱乐部', '并购研究中心', '金融机构'])) throw new Error('tourong board wrong');
  if (byId.shengtai.lead !== '欣欣' || JSON.stringify(byId.shengtai.floors) !== JSON.stringify(['园区', '协会', '实验室', '校友会', '媒体'])) throw new Error('shengtai board wrong');
  if (byId.xueyuan.lead !== '静茹') throw new Error('xueyuan lead wrong');
  if (byId.jiankang.lead !== '小冉') throw new Error('jiankang lead wrong');
  if (byId.fuhua.leads.length !== 2 || byId.fuhua.leads[0].name !== '小童' || byId.fuhua.leads[1].role !== '技术孵化资源方') throw new Error('fuhua leads wrong');
  if (boards.boards.some(x => x.name === '科创学院' || x.name === '校友会' || x.lead === '郭老板')) throw new Error('stale board name/lead remains');
  console.log('boards v14 OK');

  // member classification + grouping
  const classified = await call('/api/manager/classify', a.token, { user_id: b.user.id, partner_category: '企业家' });
  console.log('classified B partner_category=', classified.user.partner_category);
  const members = await get('/api/members', a.token);
  if (!members.students || !members.partners) throw new Error('members grouping missing');
  if (!members.students.some(s => s.id === b.user.id)) throw new Error('B not in students group');
  const map = await get('/api/map'); console.log('map summary=', JSON.stringify(map.summary), 'students=', map.students.length, 'partners=', map.partners.length);
  if (!Array.isArray(map.people) || !Array.isArray(map.students)) throw new Error('map grouping missing');

  // manager summary
  const summary = await get('/api/manager/summary', a.token);
  console.log('manager summary: pending=', summary.pending_orders, 'active=', summary.active_projects, 'unclaimed=', summary.unclaimed_profiles, 'sports_leader=', JSON.stringify(summary.sports_leader));
  if (summary.unclaimed_profiles < 12) throw new Error('expected 12 seeded unclaimed profiles, got ' + summary.unclaimed_profiles);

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
  const proxy = await call('/api/manager/proxy', a.token, { name: '测试丙', company: '测试厂', resources: '零部件', needs: '出海', member_type: 'partner', partner_category: '企业家' });
  console.log('proxy member, claim code len=', proxy.claim_code.length, 'member_type=', proxy.member.member_type);
  const c = await call('/api/auth/register', null, { phone: '13800000003', password: 'test1234', name: '测试丙' });
  const claimed = await call('/api/auth/claim', c.token, { code: proxy.claim_code });
  console.log('claimed=', claimed.member.name);
  // privacy: a third user must not see A-B chat
  const convC = await get('/api/messages/conversations', c.token);
  if (convC.conversations.length) throw new Error('third user can see conversations!');
  console.log('privacy OK: third user sees 0 conversations');

  // activities: meeting in 会客厅 + signup as accept + note by participant
  const act = await call('/api/activities', b.token, { board_id: 'huiketing', kind: 'meeting', title: '约见测试', content: '对方：阿武，时间：明天，话题：出海', capacity: 2 });
  console.log('activity created, kind=', act.activity.kind);
  const signed = await call('/api/activities/' + act.activity.id + '/signup', a.token);
  console.log('meeting accepted, signups=', signed.activity.signups.length);
  const noted = await call('/api/activities/' + act.activity.id + '/note', a.token, { text: '已约见，聊了出海渠道' });
  console.log('note added, notes=', noted.activity.notes.length);
  // chang course only manager/王校长
  try { await call('/api/activities', b.token, { board_id: 'chang', kind: 'course', title: '不该发的课' }); throw new Error('non-lead course post should fail'); }
  catch (e) { if (!/只有管理人/.test(e.message)) throw e; console.log('chang course guard OK'); }

  // sports: no open round -> vote auto-creates one; 其他 merges same text
  const s0 = await get('/api/sports', a.token);
  console.log('sports before vote, round=', s0.round);
  if (s0.round) throw new Error('expected no open round at start');
  const v1 = await call('/api/sports/vote', a.token, { project: '跑步' });
  console.log('vote 跑步, round=', v1.round.title, 'counts=', JSON.stringify(v1.counts));
  if (v1.round.status !== 'open' || v1.counts['跑步'] !== 1) throw new Error('auto-round vote failed');
  const v2 = await call('/api/sports/vote', b.token, { project: '其他', otherText: '匹克球' });
  const v3 = await call('/api/sports/vote', c.token, { project: '其他', otherText: '匹克球' });
  console.log('其他 votes merged, counts=', JSON.stringify(v3.counts));
  if (v3.counts['其他：匹克球'] !== 2) throw new Error('其他 merge failed');
  const v4 = await call('/api/sports/vote', b.token, { project: '篮球' });
  console.log('B changed vote to 篮球, counts=', JSON.stringify(v4.counts), 'my_vote=', v4.my_vote);
  if (v4.counts['其他：匹克球'] !== 1 || v4.counts['篮球'] !== 1) throw new Error('vote change (upsert) failed');
  const s1 = await get('/api/sports', a.token);
  console.log('sports leader=', JSON.stringify(s1.leader), 'my_vote=', s1.my_vote);
  const closed = await call('/api/sports/close', a.token, {});
  console.log('sports closed, first=', JSON.stringify(closed.first));
  if (!closed.first || closed.first.votes !== 1) throw new Error('sports close first-place wrong');
  const s2 = await get('/api/sports', a.token);
  if (s2.round) throw new Error('expected round=null after close');

  // logout: old token must fail afterwards
  const lo = await call('/api/auth/logout', a.token, {});
  console.log('logout ok=', lo.ok);
  try { await get('/api/auth/me', a.token); throw new Error('old token should fail after logout'); }
  catch (e) { if (!/401/.test(e.message)) throw e; console.log('logout invalidates token OK'); }
  const a2 = await call('/api/auth/login', null, { phone: '13800000001', password: 'test1234' });
  console.log('A re-logged in');

  // guandan: create -> play one hand -> leave -> playing count back to 0
  const tabs0 = await get('/api/guandan/tables', a2.token);
  console.log('guandan tables before:', JSON.stringify(tabs0));
  const created = await call('/api/guandan/create', a2.token, {});
  const table = created.table;
  console.log('guandan created, my hand=', table.my_hand.length, 'level=', table.level, 'current=', table.current_seat, 'seats=', table.seats.map(s => s.name).join('/'));
  if (table.my_hand.length !== 27) throw new Error('expected 27 cards');
  if (table.seats[1].name !== '老陈' || table.seats[2].name !== '小刘' || table.seats[3].name !== '阿芳') throw new Error('AI seat names wrong');
  const tabs1 = await get('/api/guandan/tables', a2.token);
  if (tabs1.playing !== tabs0.playing + 1) throw new Error('playing count should increase by 1');
  // play smallest non-wild single from my hand
  const playable = table.my_hand.find(cc => !cc.wild);
  const played = await call('/api/guandan/' + table.id + '/play', a2.token, { cardIds: [playable.id] });
  console.log('played one card, my hand now=', played.table.my_hand.length, 'my_turn=', played.table.my_turn, 'round=', played.table.round);
  if (played.table.my_hand.length !== 26) throw new Error('expected 26 cards after one play');
  const left = await call('/api/guandan/' + table.id + '/leave', a2.token, {});
  console.log('left table, status=', left.status);
  const tabs2 = await get('/api/guandan/tables', a2.token);
  console.log('guandan tables after leave:', JSON.stringify(tabs2));
  if (tabs2.playing !== tabs0.playing) throw new Error('playing count should return to 0 after leave');

  console.log('PROBE PASSED');
})().catch(e => { console.error('PROBE FAILED:', e.message); process.exit(1); });
