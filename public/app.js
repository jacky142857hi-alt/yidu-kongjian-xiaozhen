import * as THREE from 'three';
let token = localStorage.getItem('yidu_token') || '';
let me = null, isManager = false, boards = [], posts = [], projects = [], mapData = null;
const $ = s => document.querySelector(s);
const api = async (path, opts = {}) => {
  const r = await fetch(path, { ...opts, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(opts.headers || {}) } });
  const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || ('请求失败 ' + r.status)); return j;
};
function toast(t) { const el = $('#toast'); el.textContent = t; el.style.display = 'block'; setTimeout(() => el.style.display = 'none', 2500); }
function esc(s) { return String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }

// ---------- data ----------
async function refresh() {
  try { boards = (await api('/api/boards')).boards; } catch (e) { boards = []; }
  try { posts = (await api('/api/posts')).posts; } catch (e) { posts = []; }
  try { projects = (await api('/api/projects')).projects; } catch (e) { projects = []; }
  try { mapData = await api('/api/map'); } catch (e) { mapData = null; }
  updateHud(); drawMinimap();
}
function updateHud() {
  const pending = posts.filter(p => !p.taken).length;
  const active = projects.filter(p => p.stage !== '完成').length;
  const alerts = projects.reduce((n, p) => n + (p.alerts || []).length, 0);
  $('#hud').textContent = me ? `${me.name} · 待接单 ${pending} · 进行中 ${active}${alerts ? ' · 风险 ' + alerts : ''}` : `访客模式 · 待接单 ${pending} · 只能看门面`;
  $('#authBtn').textContent = me ? me.name + ' / 退出' : '注册 / 登录';
}
async function loadMe() { if (!token) { me = null; return; } try { const j = await api('/api/auth/me'); me = j.user; isManager = j.is_manager; } catch { token = ''; localStorage.removeItem('yidu_token'); me = null; } }

// ---------- 3D town ----------
let scene, camera, renderer, player, yaw = 0, keys = {}, joy = { x: 0, y: 0 }, path = [], targetBoard = null, buildingMeshes = {}, insideBoard = null, clock = new THREE.Clock();
function labelSprite(text) {
  const c = document.createElement('canvas'); c.width = 256; c.height = 64; const g = c.getContext('2d');
  g.fillStyle = 'rgba(15,23,42,.9)'; g.fillRect(0, 0, 256, 64); g.fillStyle = '#fff'; g.font = 'bold 28px sans-serif'; g.textAlign = 'center'; g.fillText(text, 128, 42);
  const t = new THREE.CanvasTexture(c); const m = new THREE.SpriteMaterial({ map: t }); const s = new THREE.Sprite(m); s.scale.set(14, 3.5, 1); return s;
}
function init3D() {
  const el = $('#scene'); scene = new THREE.Scene(); scene.background = new THREE.Color(0x87b5e0); scene.fog = new THREE.Fog(0x87b5e0, 60, 140);
  camera = new THREE.PerspectiveCamera(60, el.clientWidth / el.clientHeight, 0.1, 300);
  renderer = new THREE.WebGLRenderer({ antialias: true }); renderer.setSize(el.clientWidth, el.clientHeight); el.appendChild(renderer.domElement);
  scene.add(new THREE.AmbientLight(0xffffff, 0.8)); const sun = new THREE.DirectionalLight(0xffffff, 1.2); sun.position.set(30, 50, 20); scene.add(sun);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(90, 90), new THREE.MeshStandardMaterial({ color: 0x7fb069 })); ground.rotation.x = -Math.PI / 2; scene.add(ground);
  const plaza = new THREE.Mesh(new THREE.CircleGeometry(10, 32), new THREE.MeshStandardMaterial({ color: 0xd6c9a8 })); plaza.rotation.x = -Math.PI / 2; plaza.position.y = 0.05; scene.add(plaza);
  // bulletin board in plaza
  const bb = new THREE.Mesh(new THREE.BoxGeometry(6, 3, 0.4), new THREE.MeshStandardMaterial({ color: 0x8b5a2b })); bb.position.set(-6, 1.5, 8); scene.add(bb);
  const bbl = labelSprite('公示栏'); bbl.position.set(-6, 4.5, 8); scene.add(bbl);
  boards.forEach(b => {
    const g = new THREE.Group(); g.position.set(b.x, 0, b.z);
    const color = parseInt(('' + (b.color || 0x3b82f6)).toString().replace('0x', ''), 16) || 0x3b82f6;
    const walls = new THREE.Mesh(new THREE.BoxGeometry(10, 6, 10), new THREE.MeshStandardMaterial({ color }));
    walls.position.y = 3; g.add(walls);
    const roof = new THREE.Mesh(new THREE.ConeGeometry(8, 4, 4), new THREE.MeshStandardMaterial({ color: 0x334155 }));
    roof.position.y = 8; roof.rotation.y = Math.PI / 4; g.add(roof);
    const door = new THREE.Mesh(new THREE.BoxGeometry(2.4, 3.4, 0.3), new THREE.MeshStandardMaterial({ color: 0xfbbf24, emissive: 0x92400e, emissiveIntensity: 0.4 }));
    door.position.set(0, 1.7, 5.05); g.add(door);
    const lab = labelSprite(b.name); lab.position.y = 11; g.add(lab);
    const lead = labelSprite('负责人：' + (b.lead || '待指派')); lead.position.y = 9.2; lead.scale.set(10, 2.5, 1); g.add(lead);
    // light pillar: gold = pending, red = risk
    const pending = posts.filter(p => p.board_id === b.id && !p.taken).length;
    const risk = projects.some(p => p.board_id === b.id && (p.alerts || []).length);
    const pillar = new THREE.Mesh(new THREE.CylinderGeometry(0.6, 0.6, 14, 12), new THREE.MeshBasicMaterial({ color: risk ? 0xef4444 : (pending ? 0xf59e0b : 0x22c55e), transparent: true, opacity: 0.55 }));
    pillar.position.y = 7; g.add(pillar);
    g.userData = { board: b, walls, roof, door }; scene.add(g); buildingMeshes[b.id] = g;
  });
  player = new THREE.Group();
  const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.6, 1, 4, 8), new THREE.MeshStandardMaterial({ color: 0x2563eb })); body.position.y = 1.1; player.add(body);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.45, 16, 16), new THREE.MeshStandardMaterial({ color: 0xfde68a })); head.position.y = 2.4; player.add(head);
  player.position.set(0, 0, 12); scene.add(player);
  // registered members appear as small figures
  window.addEventListener('resize', () => { camera.aspect = el.clientWidth / el.clientHeight; camera.updateProjectionMatrix(); renderer.setSize(el.clientWidth, el.clientHeight); });
  // drag to rotate 360
  let drag = null; renderer.domElement.addEventListener('pointerdown', e => drag = { x: e.clientX, y: e.clientY, yaw });
  window.addEventListener('pointermove', e => { if (!drag) return; yaw = drag.yaw - (e.clientX - drag.x) * 0.005; });
  window.addEventListener('pointerup', () => drag = null);
  window.addEventListener('keydown', e => keys[e.key.toLowerCase()] = true);
  window.addEventListener('keyup', e => keys[e.key.toLowerCase()] = false);
  animate();
}
function gridBlocked(cx, cz) {
  const x = cx * 2 - 45, z = cz * 2 - 45;
  return boards.some(b => Math.abs(x - b.x) < 7 && Math.abs(z - b.z) < 7);
}
function findPath(tx, tz) {
  const s = { x: Math.round((player.position.x + 45) / 2), z: Math.round((player.position.z + 45) / 2) };
  const t = { x: Math.max(0, Math.min(44, Math.round((tx + 45) / 2))), z: Math.max(0, Math.min(44, Math.round((tz + 45) / 2))) };
  const key = p => p.x + ',' + p.z; const prev = new Map([[key(s), null]]); const q = [s];
  while (q.length) { const c = q.shift(); if (c.x === t.x && c.z === t.z) break;
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const n = { x: c.x + dx, z: c.z + dz };
      if (n.x < 0 || n.x > 44 || n.z < 0 || n.z > 44 || prev.has(key(n)) || gridBlocked(n.x, n.z)) continue; prev.set(key(n), c); q.push(n); } }
  if (!prev.has(key(t))) return [];
  const out = []; let c = t; while (c) { out.unshift({ x: c.x * 2 - 45, z: c.z * 2 - 45 }); c = prev.get(key(c)); } return out;
}
function animate() {
  requestAnimationFrame(animate); const dt = Math.min(clock.getDelta(), 0.05);
  let mx = (keys['d'] ? 1 : 0) - (keys['a'] ? 1 : 0) + joy.x;
  let mz = (keys['w'] ? 1 : 0) - (keys['s'] ? 1 : 0) + joy.y;
  if (path.length) { const t = path[0]; const dx = t.x - player.position.x, dz = t.z - player.position.z; const dist = Math.hypot(dx, dz);
    if (dist < 0.6) path.shift(); else { player.position.x += dx / dist * 6 * dt; player.position.z += dz / dist * 6 * dt; player.rotation.y = Math.atan2(dx, dz); } }
  else if (mx || mz) { const len = Math.hypot(mx, mz); mx /= len; mz /= len; const sin = Math.sin(yaw), cos = Math.cos(yaw);
    player.position.x += (mx * cos - mz * sin) * 6 * dt; player.position.z += (mx * sin + mz * cos) * 6 * dt; player.rotation.y = Math.atan2(mx * cos - mz * sin, mx * sin + mz * cos); }
  player.position.x = Math.max(-43, Math.min(43, player.position.x)); player.position.z = Math.max(-43, Math.min(43, player.position.z));
  // inside a building? hide roof + front wall
  const inside = boards.find(b => Math.abs(player.position.x - b.x) < 5 && Math.abs(player.position.z - b.z) < 5);
  if (inside && inside.id !== insideBoard) { insideBoard = inside.id; openBoard(inside.id); }
  if (!inside) insideBoard = null;
  Object.entries(buildingMeshes).forEach(([id, g]) => { const hide = insideBoard === id; g.userData.roof.visible = !hide; g.userData.walls.visible = !hide || true; g.userData.walls.material.transparent = hide; g.userData.walls.material.opacity = hide ? 0.15 : 1; });
  const camDist = insideBoard ? 10 : 16, camH = insideBoard ? 12 : 10;
  camera.position.set(player.position.x - Math.sin(yaw) * camDist, camH, player.position.z - Math.cos(yaw) * camDist);
  camera.lookAt(player.position.x, 1.5, player.position.z);
  renderer.render(scene, camera);
}
function drawMinimap() {
  const c = $('#minimap'); if (!c) return; const g = c.getContext('2d'); g.clearRect(0, 0, 180, 180); g.fillStyle = '#14532d'; g.fillRect(0, 0, 180, 180);
  boards.forEach(b => { const x = (b.x + 45) / 90 * 180, y = (b.z + 45) / 90 * 180; const risk = projects.some(p => p.board_id === b.id && (p.alerts || []).length); const pend = posts.some(p => p.board_id === b.id && !p.taken);
    g.fillStyle = risk ? '#ef4444' : (pend ? '#f59e0b' : '#3b82f6'); g.beginPath(); g.arc(x, y, 6, 0, 7); g.fill(); });
  if (player) { const x = (player.position.x + 45) / 90 * 180, y = (player.position.z + 45) / 90 * 180; g.fillStyle = '#fff'; g.beginPath(); g.arc(x, y, 4, 0, 7); g.fill(); g.strokeStyle = '#fff'; g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.sin(yaw) * 12, y + Math.cos(yaw) * 12); g.stroke(); }
}
setInterval(drawMinimap, 500);

// ---------- board panel ----------
function openBoard(boardId) {
  const b = boards.find(x => x.id === boardId); if (!b) return;
  const list = posts.filter(p => p.board_id === boardId);
  $('#boardPanel').classList.remove('hidden');
  $('#boardPanel').innerHTML = `<h3>${esc(b.name)} · 负责人：${esc(b.lead || '待指派')}</h3><p class="muted">${esc(b.kind)} · 待接单 ${list.filter(p => !p.taken).length} 条</p>` +
    (me ? `<button class="btn small" onclick="window.__publish('${b.id}')">发布信息</button> ` : `<p class="muted">发布和接单需要先注册入驻。</p>`) +
    list.map(p => `<div class="card"><b>${esc(p.title)}</b> <span class="tag">${esc(p.category)}</span><span class="tag">${p.taken ? '已接单' : '待接单'}</span><p>${esc(p.content)}</p><p class="muted">发布：${esc(p.publisher_name)} · 时限 ${p.deadline_hours} 小时</p>${(!p.taken && me) ? `<button class="btn small primary" onclick="window.__accept('${p.id}')">我能接，接单主负责</button>` : ''}</div>`).join('') +
    `<button class="btn small" onclick="document.getElementById('boardPanel').classList.add('hidden')">关闭</button>`;
}
window.__accept = async id => { try { const j = await api('/api/posts/' + id + '/accept', { method: 'POST' }); toast('已接单，项目已生成，时限内请回复'); await refresh(); showTab('projects'); } catch (e) { toast(e.message); } };
window.__publish = async boardId => { const title = prompt('需求标题'); if (!title) return; const content = prompt('需求内容'); const h = Number(prompt('回复时限（小时，默认72）', '72')) || 72; try { await api('/api/posts', { method: 'POST', body: JSON.stringify({ board_id: boardId, title, content, deadline_hours: h }) }); toast('已发布到公示栏'); await refresh(); } catch (e) { toast(e.message); } };

// ---------- tabs ----------
async function showTab(tab) {
  document.querySelectorAll('#nav button').forEach(b => b.classList.toggle('on', b.dataset.tab === tab));
  const town = tab === 'town'; $('#townView').classList.toggle('hidden', !town); $('#panelView').classList.toggle('hidden', town);
  if (town) return;
  const el = $('#panelContent');
  if (tab === 'board') {
    el.innerHTML = `<h2>公示栏</h2><p class="muted">友俊每天发布供需信息，炳国定期发布出海信息，王校长发布学院综合信息，自动按板块分类。</p>` +
      (me ? `<button class="btn primary" onclick="window.__publish('${boards[0]?.id || 'kechuang'}')">发布需求</button>` : `<p class="muted">发布和接单需要先注册入驻。</p>`) +
      posts.map(p => `<div class="card"><b>${esc(p.title)}</b> <span class="tag">${esc(p.board_name)}</span><span class="tag">${esc(p.category)}</span><span class="tag ${p.taken ? '' : 'gold'}">${p.taken ? '已接单' : '待接单'}</span><p>${esc(p.content)}</p><p class="muted">发布：${esc(p.publisher_name)} · 时限 ${p.deadline_hours} 小时</p>${(!p.taken && me) ? `<button class="btn small primary" onclick="window.__accept('${p.id}')">我能接，接单主负责</button> <button class="btn small" onclick="window.__chatWith('${p.publisher_id}')">私聊发布者</button>` : ''}</div>`).join('');
  } else if (tab === 'projects') {
    el.innerHTML = `<h2>项目</h2><p class="muted">每项目最多 1 主 1 辅，共 2 人。辅助需主负责人确认。</p>` + projects.map(p => `<div class="card"><h3>${esc(p.title)}</h3><p>${esc(p.board_name)} · ${esc(p.stage)} · 主负责 ${esc(p.main_name)}${p.aux_name ? ' · 辅助 ' + esc(p.aux_name) + '（' + (p.aux_status === 'confirmed' ? '已确认' : '待确认') + '）' : ''}</p><div class="progress"><i style="width:${p.progress}%"></i></div><p class="muted">进度 ${p.progress}% · 回复截止 ${new Date(p.reply_deadline_at).toLocaleString()}</p>${(p.alerts || []).map(a => `<p style="color:#f87171">⚠ ${esc(a.text)}</p>`).join('')}${(p.updates || []).map(u => `<p class="muted">${new Date(u.created_at).toLocaleString()} ${esc(u.user_name)}：${esc(u.text)}</p>`).join('')}${me && (p.main_id === me.id || p.aux_id === me.id) ? `<button class="btn small" onclick="window.__updateProject('${p.id}')">更新进展</button>` : ''}${me && p.main_id !== me.id && !p.aux_id ? `<button class="btn small" onclick="window.__applyAux('${p.id}')">申请做辅助</button>` : ''}${me && p.main_id === me.id && p.aux_status === 'pending' ? `<button class="btn small primary" onclick="window.__confirmAux('${p.id}')">确认辅助</button>` : ''}</div>`).join('');
  } else if (tab === 'map') {
    const m = mapData; if (!m) { el.innerHTML = '<p>加载中…</p>'; return; }
    el.innerHTML = `<h2>生态合作战略地图</h2><div class="card"><p>成员 ${m.summary.members} · 需求 ${m.summary.posts} · 项目 ${m.summary.projects}（进行中 ${m.summary.active}）· 风险 ${m.summary.alerts}</p></div>` +
      m.boards.map(b => `<div class="card"><b>${esc(b.name)}</b> · 负责人 ${esc(b.lead || '待指派')} · 待接单 ${b.pending} · 进行中 ${b.active_projects} · 风险 ${b.alerts}</div>`).join('') +
      `<h3>每个人对接的具体事项</h3>` + m.people.map(p => `<div class="card"><b>${esc(p.name)}</b> · ${esc(p.company || '')}<p class="muted">能给：${esc(p.resources || '')} · 想要：${esc(p.needs || '')}</p>${p.projects.map(x => `<p>${esc(x.title)} · ${esc(x.role)} · ${esc(x.stage)}</p>`).join('') || '<p class="muted">暂无项目</p>'}</div>`).join('');
  } else if (tab === 'chat') { renderChat(el); }
  else if (tab === 'me') { renderMe(el); }
}
window.__updateProject = async id => { const text = prompt('进展更新'); if (!text) return; const stage = prompt('阶段（已接单/对接中/推进中/完成）', '对接中') || '对接中'; const prog = Number(prompt('进度 0-100', '30')) || 30; try { await api('/api/projects/' + id + '/update', { method: 'POST', body: JSON.stringify({ text, stage, progress: prog }) }); toast('已更新'); await refresh(); showTab('projects'); } catch (e) { toast(e.message); } };
window.__applyAux = async id => { try { await api('/api/projects/' + id + '/apply-aux', { method: 'POST' }); toast('已申请辅助，待主负责人确认'); await refresh(); } catch (e) { toast(e.message); } };
window.__confirmAux = async id => { try { await api('/api/projects/' + id + '/confirm-aux', { method: 'POST' }); toast('辅助已确认，1主1辅成立'); await refresh(); showTab('projects'); } catch (e) { toast(e.message); } };
window.__chatWith = async id => { showTab('chat'); openChat(id); };

// ---------- chat ----------
let chatWith = null, chatTimer = null;
async function renderChat(el) {
  if (!me) { el.innerHTML = '<h2>互动交流</h2><p>两人实时私聊需要先注册入驻。私聊只有对话双方能看，管理人也看不到。</p><button class="btn primary" onclick="document.getElementById(\'authModal\').classList.remove(\'hidden\')">注册 / 登录</button>'; return; }
  const conv = (await api('/api/messages/conversations')).conversations;
  const members = (await api('/api/members')).users.filter(u => u.id !== me.id);
  el.innerHTML = `<h2>互动交流</h2><p class="muted">我的对话 · 未读红点 · 对方在线状态 · 已送达/已读回执 · 每2秒刷新</p>
  <div class="chat-list">${conv.map(c => `<div class="card" onclick="window.__openChat('${c.with_id}')"><b>${esc(c.with_name)}</b> ${c.unread ? `<span class="badge">${c.unread}</span>` : ''}<p class="muted">${esc(c.last_text || '')}</p></div>`).join('') || '<p class="muted">暂无对话</p>'}</div>
  <h3>找伙伴聊聊</h3>${members.map(u => `<div class="card"><b>${esc(u.name)}</b> · ${esc(u.company || '')}<p class="muted">${esc(u.resources || '')}</p><button class="btn small" onclick="window.__openChat('${u.id}')">发消息</button></div>`).join('')}
  <div id="chatBox"></div>`;
  if (chatWith) openChat(chatWith);
}
window.__openChat = id => { chatWith = id; openChat(id); };
async function openChat(id) {
  const box = $('#chatBox'); if (!box) return;
  const msgs = (await api('/api/messages?with=' + id)).messages;
  const u = (await api('/api/members')).users.find(x => x.id === id);
  box.innerHTML = `<div class="card"><h3>与 ${esc(u?.name || '成员')} 私聊</h3><div class="msg-list">${msgs.map(m => `<div class="bubble ${m.from_id === me.id ? 'me' : ''}">${esc(m.text)}<br><span class="muted">${new Date(m.created_at).toLocaleTimeString()} · ${m.from_id === me.id ? (m.read_at ? '对方已读' : '已送达 · 对方未读') : ''}</span></div>`).join('')}</div><div class="row"><input id="chatInput" placeholder="发消息…"><button class="btn primary" onclick="window.__sendChat()">发送</button></div></div>`;
  clearInterval(chatTimer); chatTimer = setInterval(() => { if (chatWith) openChat(chatWith); }, 2000);
}
window.__sendChat = async () => { const v = $('#chatInput')?.value?.trim(); if (!v || !chatWith) return; await api('/api/messages', { method: 'POST', body: JSON.stringify({ to: chatWith, text: v }) }); openChat(chatWith); };
setInterval(async () => { if (!me) return; try { const c = (await api('/api/messages/conversations')).conversations; const n = c.reduce((s, x) => s + x.unread, 0); const b = $('#unreadBadge'); b.textContent = n; b.classList.toggle('hidden', !n); } catch {} }, 5000);

// ---------- me / manager ----------
async function renderMe(el) {
  if (!me) { el.innerHTML = '<h2>我的</h2><p>请先注册 / 登录。</p>'; return; }
  el.innerHTML = `<h2>我的</h2><div class="card"><b>${esc(me.name)}</b><p>${esc(me.company || '')}</p><p class="muted">能给：${esc(me.resources || '')} · 想要：${esc(me.needs || '')}</p><p class="muted">${isManager ? '管理人：阿武（可指派负责人、代录成员档案）' : '生态成员'}</p></div>
  <button class="btn" onclick="localStorage.removeItem('yidu_token');location.reload()">退出登录</button><div id="mgr"></div>`;
  if (!isManager) return;
  const claims = (await api('/api/manager/claims')).members;
  const users = (await api('/api/members')).users;
  $('#mgr').innerHTML = `<h3>管理人台</h3><div class="card"><h4>指派板块负责人</h4><select id="mgrBoard">${boards.map(b => `<option value="${b.id}">${esc(b.name)}（现任：${esc(b.lead || '待指派')}）</option>`).join('')}</select><select id="mgrMember">${users.map(u => `<option value="${u.id}">${esc(u.name)}</option>`).join('')}</select><button class="btn small primary" onclick="window.__assign()">指派</button></div>
  <div class="card"><h4>代录成员档案（生成10位认领码，7天过期，输错5次作废）</h4><input id="pxName" placeholder="姓名"><input id="pxCompany" placeholder="公司"><input id="pxRes" placeholder="能给什么"><input id="pxNeed" placeholder="想要什么"><button class="btn small primary" onclick="window.__proxy()">代录并生成认领码</button><p id="pxOut" class="muted"></p></div>
  <h4>成员档案与认领码</h4>${claims.map(m => `<div class="card"><b>${esc(m.name)}</b> · ${esc(m.company || '')} · ${m.claimed ? '已认领' : '待认领，认领码 ' + (m.claim_code || '—')}</div>`).join('')}`;
}
window.__assign = async () => { try { await api('/api/manager/assign', { method: 'POST', body: JSON.stringify({ board_id: $('#mgrBoard').value, member_id: $('#mgrMember').value }) }); toast('已指派'); await refresh(); showTab('me'); } catch (e) { toast(e.message); } };
window.__proxy = async () => { try { const j = await api('/api/manager/proxy', { method: 'POST', body: JSON.stringify({ name: $('#pxName').value, company: $('#pxCompany').value, resources: $('#pxRes').value, needs: $('#pxNeed').value }) }); $('#pxOut').textContent = '认领码：' + j.claim_code + '（7天内有效）'; } catch (e) { toast(e.message); } };

// ---------- nav / auth / joystick ----------
document.querySelectorAll('#nav button').forEach(b => b.addEventListener('click', () => showTab(b.dataset.tab)));
$('#authBtn').addEventListener('click', () => { if (me) { token = ''; localStorage.removeItem('yidu_token'); location.reload(); } else $('#authModal').classList.remove('hidden'); });
$('#closeAuth').addEventListener('click', () => $('#authModal').classList.add('hidden'));
$('#doRegister').addEventListener('click', async () => { try { const j = await api('/api/auth/register', { method: 'POST', body: JSON.stringify({ phone: $('#aPhone').value, password: $('#aPass').value, name: $('#aName').value, company: $('#aCompany').value, resources: $('#aRes').value, needs: $('#aNeed').value }) }); token = j.token; localStorage.setItem('yidu_token', token); me = j.user; isManager = j.is_manager; $('#authModal').classList.add('hidden'); toast('注册成功，欢迎入驻'); await refresh(); } catch (e) { $('#authMsg').textContent = e.message; } });
$('#doLogin').addEventListener('click', async () => { try { const j = await api('/api/auth/login', { method: 'POST', body: JSON.stringify({ phone: $('#aPhone').value, password: $('#aPass').value }) }); token = j.token; localStorage.setItem('yidu_token', token); me = j.user; isManager = j.is_manager; $('#authModal').classList.add('hidden'); toast('登录成功'); await refresh(); } catch (e) { $('#authMsg').textContent = e.message; } });
$('#doClaim').addEventListener('click', async () => { try { const j = await api('/api/auth/claim', { method: 'POST', body: JSON.stringify({ code: $('#claimCode').value.trim() }) }); toast('认领成功：' + j.member.name); await refresh(); } catch (e) { $('#authMsg').textContent = e.message; } });
$('#btnGo').addEventListener('click', () => { const names = boards.map((b, i) => (i + 1) + '.' + b.name + '（' + (b.lead || '待指派') + '）').join('\n'); const n = Number(prompt('去哪栋楼？\n' + names, '1')); const b = boards[n - 1]; if (b) { targetBoard = b; path = findPath(b.x, b.z + 8); toast('星芒寻路：去' + b.name); } });
$('#btnStar').addEventListener('click', () => { const p = posts.find(x => !x.taken); if (!p) { toast('暂无待接单'); return; } const b = boards.find(x => x.id === p.board_id); if (b) { path = findPath(b.x, b.z + 8); toast('星芒寻路：去' + b.name + '接单'); } });
$('#btnRotL').addEventListener('click', () => yaw += Math.PI / 4); $('#btnRotR').addEventListener('click', () => yaw -= Math.PI / 4); $('#btnRot0').addEventListener('click', () => yaw = 0);
document.addEventListener('keydown', e => { if (e.key === 'q' || e.key === 'Q') yaw += Math.PI / 4; if (e.key === 'r' || e.key === 'R') yaw -= Math.PI / 4; });
// joystick
(() => { const el = $('#joystick'), st = $('#stick'); let on = false;
  const set = e => { const r = el.getBoundingClientRect(); const dx = e.clientX - (r.left + 55), dy = e.clientY - (r.top + 55); const l = Math.hypot(dx, dy) || 1; const cl = Math.min(l, 40); joy.x = dx / l * cl / 40; joy.y = -dy / l * cl / 40; st.style.left = 35 + dx / l * cl + 'px'; st.style.top = 35 + dy / l * cl + 'px'; };
  el.addEventListener('pointerdown', e => { on = true; set(e); }); window.addEventListener('pointermove', e => on && set(e)); window.addEventListener('pointerup', () => { on = false; joy = { x: 0, y: 0 }; st.style.left = '35px'; st.style.top = '35px'; }); })();

// ---------- boot ----------
await loadMe(); await refresh(); init3D();
