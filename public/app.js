import * as THREE from 'three';

// ---------- token: localStorage + cookie（30 天），启动先读 localStorage 再读 cookie ----------
function setCookieToken(t) { document.cookie = 'yidu_token=' + encodeURIComponent(t) + '; max-age=' + 30 * 24 * 3600 + '; path=/; SameSite=Lax'; }
function readCookieToken() { const m = document.cookie.match(/(?:^|;\s*)yidu_token=([^;]*)/); return m ? decodeURIComponent(m[1]) : ''; }
function clearCookieToken() { document.cookie = 'yidu_token=; max-age=0; path=/'; }
function saveToken(t) { token = t; localStorage.setItem('yidu_token', t); setCookieToken(t); }
function clearToken() { token = ''; localStorage.removeItem('yidu_token'); clearCookieToken(); }
let token = localStorage.getItem('yidu_token') || readCookieToken() || '';
let me = null, isManager = false, boards = [], posts = [], projects = [], mapData = null, members = [];
const $ = s => document.querySelector(s);
const api = async (path, opts = {}) => {
  const r = await fetch(path, { ...opts, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(opts.headers || {}) } });
  const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || ('请求失败 ' + r.status)); return j;
};
// 可选接口：404/未就绪时返回 null，不抛错、不白屏
const apiOptional = async (path, opts = {}) => { try { return await api(path, opts); } catch (e) { return null; } };
function toast(t) { const el = $('#toast'); el.textContent = t; el.style.display = 'block'; setTimeout(() => el.style.display = 'none', 2500); }
function esc(s) { return String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }

// ---------- 10 个房间（接口未就绪时的本地兜底，与接口契约一致） ----------
const FALLBACK_BOARDS = [
  { id: 'chang', name: '长三角科创学院', x: 0, z: -28, color: 0x2563eb, lead: '王校长', kind: '学院' },
  { id: 'fuhua', name: '技术孵化中心', x: -26, z: -20, color: 0x0ea5e9, leads: ['小童·技术经理人', '康康·技术孵化资源方'], lead: '小童', kind: '孵化' },
  { id: 'tourong', name: '投融资中心', x: 26, z: -28, color: 0xf59e0b, lead: '海华', kind: '投融资', floors: ['投融资俱乐部', '并购研究中心', '金融机构'] },
  { id: 'huiketing', name: '会客厅', x: -26, z: 0, color: 0x8b5a2b, lead: '小葵', kind: '会客' },
  { id: 'xueyuan', name: '学员之家', x: 26, z: 0, color: 0x22c55e, lead: '静茹', kind: '学员' },
  { id: 'gongying', name: '供应链中心', x: -26, z: 20, color: 0x6366f1, lead: '友俊', kind: '供需' },
  { id: 'chuhai', name: '出海码头', x: 0, z: 20, color: 0x06b6d4, lead: '炳国', kind: '出海' },
  { id: 'shengtai', name: '生态之家', x: 26, z: 20, color: 0xec4899, lead: '欣欣', kind: '生态', floors: ['园区', '协会', '实验室', '校友会', '媒体'] },
  { id: 'guandan', name: '掼蛋协会', x: -14, z: 34, color: 0x16a34a, lead: '孙会长', kind: '掼蛋' },
  { id: 'jiankang', name: '大健康活动中心', x: 14, z: 34, color: 0xf97316, lead: '小冉', kind: '文体' },
];
function boardLeadLines(b) {
  if (Array.isArray(b.leads) && b.leads.length) return b.leads.map(x => typeof x === 'string' ? x : (x.name + (x.role ? '·' + x.role : '')));
  return ['负责人：' + (b.lead || '待指派')];
}

// ---------- data ----------
async function refresh() {
  const bj = await apiOptional('/api/boards');
  boards = (bj && bj.boards && bj.boards.length) ? bj.boards : FALLBACK_BOARDS;
  try { posts = (await api('/api/posts')).posts; } catch (e) { posts = []; }
  try { projects = (await api('/api/projects')).projects; } catch (e) { projects = []; }
  try { mapData = await api('/api/map'); } catch (e) { mapData = null; }
  const mj = await apiOptional('/api/members');
  members = (mj && mj.users) || [];
  updateHud(); drawMinimap();
}
function updateHud() {
  const pending = posts.filter(p => !p.taken).length;
  const active = projects.filter(p => p.stage !== '完成').length;
  const alerts = projects.reduce((n, p) => n + (p.alerts || []).length, 0);
  $('#hud').textContent = me ? `${me.name} · 待接单 ${pending} · 进行中 ${active}${alerts ? ' · 风险 ' + alerts : ''}` : `访客模式 · 待接单 ${pending} · 只能看门面`;
  $('#authBtn').textContent = me ? me.name + ' / 退出' : '注册 / 登录';
}
async function loadMe() { if (!token) { me = null; return; } try { const j = await api('/api/auth/me'); me = j.user; isManager = j.is_manager; } catch { clearToken(); me = null; } }
async function doLogout() { await apiOptional('/api/auth/logout', { method: 'POST' }); clearToken(); location.reload(); }

// ---------- 3D town ----------
let scene, camera, renderer, player, yaw = 0, keys = {}, joy = { x: 0, y: 0 }, path = [], targetBoard = null, buildingMeshes = {}, insideBoard = null, clock = new THREE.Clock();
function labelSprite(text, scaleW, scaleH) {
  const lines = String(text).split('\n');
  const c = document.createElement('canvas'); c.width = 256; c.height = 64 * lines.length; const g = c.getContext('2d');
  g.fillStyle = 'rgba(15,23,42,.9)'; g.fillRect(0, 0, 256, 64 * lines.length); g.fillStyle = '#fff'; g.font = 'bold 28px sans-serif'; g.textAlign = 'center';
  lines.forEach((ln, i) => g.fillText(ln, 128, 42 + i * 64));
  const t = new THREE.CanvasTexture(c); const m = new THREE.SpriteMaterial({ map: t }); const s = new THREE.Sprite(m); s.scale.set(scaleW || 14, scaleH || (3.5 * lines.length), 1); return s;
}
function init3D() {
  const el = $('#scene'); scene = new THREE.Scene(); scene.background = new THREE.Color(0x87b5e0); scene.fog = new THREE.Fog(0x87b5e0, 60, 140);
  camera = new THREE.PerspectiveCamera(60, el.clientWidth / el.clientHeight, 0.1, 300);
  renderer = new THREE.WebGLRenderer({ antialias: true }); renderer.setSize(el.clientWidth, el.clientHeight); el.appendChild(renderer.domElement);
  scene.add(new THREE.AmbientLight(0xffffff, 0.8)); const sun = new THREE.DirectionalLight(0xffffff, 1.2); sun.position.set(30, 50, 20); scene.add(sun);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(90, 90), new THREE.MeshStandardMaterial({ color: 0x7fb069 })); ground.rotation.x = -Math.PI / 2; scene.add(ground);
  const plaza = new THREE.Mesh(new THREE.CircleGeometry(10, 32), new THREE.MeshStandardMaterial({ color: 0xd6c9a8 })); plaza.rotation.x = -Math.PI / 2; plaza.position.y = 0.05; scene.add(plaza);
  const bb = new THREE.Mesh(new THREE.BoxGeometry(6, 3, 0.4), new THREE.MeshStandardMaterial({ color: 0x8b5a2b })); bb.position.set(-6, 1.5, 8); scene.add(bb);
  const bbl = labelSprite('公示栏'); bbl.position.set(-6, 4.5, 8); scene.add(bbl);
  boards.forEach(b => {
    const g = new THREE.Group(); g.position.set(b.x, 0, b.z);
    const color = parseInt(('' + (b.color || 0x3b82f6)).toString().replace('0x', ''), 16) || 0x3b82f6;
    // 楼高：投融资中心 3 层、生态之家 5 层加高，其余单层
    const floors = Array.isArray(b.floors) ? b.floors.length : 0;
    const h = floors ? floors * 4.5 : 6;
    const walls = new THREE.Mesh(new THREE.BoxGeometry(10, h, 10), new THREE.MeshStandardMaterial({ color }));
    walls.position.y = h / 2; g.add(walls);
    const roof = new THREE.Mesh(new THREE.ConeGeometry(8, 4, 4), new THREE.MeshStandardMaterial({ color: 0x334155 }));
    roof.position.y = h + 2; roof.rotation.y = Math.PI / 4; g.add(roof);
    const door = new THREE.Mesh(new THREE.BoxGeometry(2.4, 3.4, 0.3), new THREE.MeshStandardMaterial({ color: 0xfbbf24, emissive: 0x92400e, emissiveIntensity: 0.4 }));
    door.position.set(0, 1.7, 5.05); g.add(door);
    const lab = labelSprite(b.name); lab.position.y = h + 5; g.add(lab);
    // 楼身标签：负责人（技术孵化中心两行）
    const leadLines = boardLeadLines(b);
    const lead = labelSprite(leadLines.join('\n'), 10, 2.5 * leadLines.length); lead.position.y = h + 3.2; g.add(lead);
    // 楼层标签：只写功能名
    if (floors) b.floors.forEach((f, i) => {
      const fl = labelSprite(f, 8, 2); fl.position.set(0, 2.2 + i * 4.5, 5.15); g.add(fl);
    });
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
  window.addEventListener('resize', () => { camera.aspect = el.clientWidth / el.clientHeight; camera.updateProjectionMatrix(); renderer.setSize(el.clientWidth, el.clientHeight); });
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

// ---------- activities（房间互动通用） ----------
async function getActivities(boardId) {
  const j = await apiOptional('/api/activities?board=' + encodeURIComponent(boardId));
  return (j && (j.activities || j.list)) || null; // null = 接口未就绪
}
async function createActivity(boardId, kind, fields) {
  return api('/api/activities', { method: 'POST', body: JSON.stringify({ board_id: boardId, kind, ...fields }) });
}
window.__activitySignup = async id => { try { await api('/api/activities/' + id + '/signup', { method: 'POST' }); toast('报名成功'); await refresh(); } catch (e) { toast(e.message); } };
window.__activityNote = async id => { const text = prompt('留一句话小结'); if (!text) return; try { await api('/api/activities/' + id + '/note', { method: 'POST', body: JSON.stringify({ text }) }); toast('已记录'); } catch (e) { toast(e.message); } };
function activityCard(a) {
  const signed = (a.signups || []).length, cap = a.capacity || 0;
  const full = cap && signed >= cap;
  const mine = me && (a.signups || []).some(s => (s.user_id || s.id) === me.id || s.name === me.name);
  return `<div class="card"><b>${esc(a.title)}</b> <span class="tag">${esc({ course: '课程', meeting: '约见', activity: '活动' }[a.kind] || a.kind || '活动')}</span>${a.time ? `<span class="tag">${esc(a.time)}</span>` : ''}${full ? '<span class="tag gold">已成局</span>' : ''}${mine ? '<span class="tag">我已报名</span>' : ''}
  <p>${esc(a.content || '')}</p><p class="muted">报名 ${signed}${cap ? ' / ' + cap + ' 人' : ' 人'}</p>
  ${me && !mine && !full ? `<button class="btn small primary" onclick="window.__activitySignup('${a.id}')">报名参加</button> ` : ''}
  ${me && mine ? `<button class="btn small" onclick="window.__activityNote('${a.id}')">留一句话小结</button>` : ''}</div>`;
}
function needLoginHtml() { return `<p class="muted">发布、报名和约见需要先注册入驻。</p>`; }
function closeBtnHtml() { return `<button class="btn small" onclick="document.getElementById('boardPanel').classList.add('hidden')">关闭</button>`; }

// ---------- board panel：按房间分面板 ----------
const floorState = { tourong: 1, shengtai: 1 };
window.__setFloor = (boardId, n) => { floorState[boardId] = n; openBoard(boardId); };
window.__floorUp = boardId => { const b = boards.find(x => x.id === boardId); const max = (b.floors || []).length || 1; floorState[boardId] = Math.min(max, (floorState[boardId] || 1) + 1); openBoard(boardId); };
window.__floorDown = boardId => { floorState[boardId] = Math.max(1, (floorState[boardId] || 1) - 1); openBoard(boardId); };
function floorSwitcherHtml(b) {
  const floors = b.floors || []; const cur = floorState[b.id] || 1;
  return `<div class="floor-switch"><button class="btn small" onclick="window.__floorDown('${b.id}')">▼ 下楼</button>
    ${floors.map((f, i) => `<button class="btn small ${i + 1 === cur ? 'primary' : ''}" onclick="window.__setFloor('${b.id}', ${i + 1})">${i + 1}层 · ${esc(f)}</button>`).join('')}
    <button class="btn small" onclick="window.__floorUp('${b.id}')">▲ 上楼</button></div>
    <p class="muted">当前：${cur} 层 · ${esc(floors[cur - 1] || '')}${b.id === 'shengtai' ? ' · 负责人：欣欣' : ''}</p>`;
}
function postCard(p) {
  return `<div class="card"><b>${esc(p.title)}</b> <span class="tag">${esc(p.category)}</span><span class="tag ${p.taken ? '' : 'gold'}">${p.taken ? '已接单' : '待接单'}</span><p>${esc(p.content)}</p><p class="muted">发布：${esc(p.publisher_name)} · 时限 ${p.deadline_hours} 小时</p>${(!p.taken && me) ? `<button class="btn small primary" onclick="window.__accept('${p.id}')">我能接，接单主负责</button>` : ''}</div>`;
}
// 发布信息 + 接单生成 1 主 1 辅项目（fuhua / tourong / gongying / chuhai 共用）
function matchPanelHtml(b, floorNote) {
  const list = posts.filter(p => p.board_id === b.id);
  return `<h3>${esc(b.name)} · ${esc(boardLeadLines(b).join(' / '))}</h3>${floorNote || ''}<p class="muted">发布信息，接单生成 1 主 1 辅项目。</p>` +
    (me ? `<button class="btn small" onclick="window.__publish('${b.id}')">发布信息</button> ` : needLoginHtml()) +
    list.map(postCard).join('') + closeBtnHtml();
}
async function openBoard(boardId) {
  const b = boards.find(x => x.id === boardId); if (!b) return;
  const panel = $('#boardPanel'); panel.classList.remove('hidden');
  const head = `<h3>${esc(b.name)} · ${esc(boardLeadLines(b).join(' / '))}</h3>`;
  if (boardId === 'chang') {
    const acts = await getActivities('chang');
    const courses = (acts || []).filter(a => a.kind === 'course');
    const mentors = members.filter(u => u.partner_category === '导师');
    const wang = members.find(u => u.name === '王校长');
    panel.innerHTML = head + `<p class="muted">学院课程 · 问招生 · 约导师</p>` +
      (acts === null ? `<p class="muted">课程列表功能正在上线，稍后再来。</p>` :
        (courses.map(activityCard).join('') || '<p class="muted">暂无课程安排。</p>')) +
      (me ? `<div class="row"><button class="btn small primary" onclick="window.__askAdmission()">问招生（私聊王校长）</button></div>` : needLoginHtml()) +
      (mentors.length ? `<h4>导师</h4>` + mentors.map(u => `<div class="card"><b>${esc(u.name)}</b> · ${esc(u.company || '')}<p class="muted">${esc(u.resources || '')}</p><button class="btn small" onclick="window.__chatWith('${u.id}')">约导师私聊</button></div>`).join('') : '') +
      closeBtnHtml();
  } else if (boardId === 'huiketing') {
    const acts = await getActivities('huiketing');
    const mine = (acts || []).filter(a => a.kind === 'meeting');
    panel.innerHTML = head + `<p class="muted">约人喝茶，聊完留一句话小结。</p>` +
      (me ? `<div class="card"><h4>约人喝茶</h4><select id="teaWho">${members.filter(u => u.id !== me.id).map(u => `<option value="${u.id}">${esc(u.name)} · ${esc(u.company || '')}</option>`).join('')}</select><input id="teaTime" placeholder="时间（如 明天下午 3 点）"><input id="teaTopic" placeholder="话题"><button class="btn small primary" onclick="window.__bookTea()">约见</button></div>` : needLoginHtml()) +
      (acts === null ? `<p class="muted">约见记录功能正在上线。</p>` : (mine.map(activityCard).join('') || '<p class="muted">暂无约见。</p>')) + closeBtnHtml();
  } else if (boardId === 'xueyuan') {
    const acts = await getActivities('xueyuan');
    const alumni = members.filter(u => u.member_type === 'student');
    panel.innerHTML = head + `<p class="muted">学员活动 · 满人成局 · 找校友</p>` +
      (me ? `<button class="btn small" onclick="window.__publishActivity('xueyuan')">发活动</button> ` : needLoginHtml()) +
      (acts === null ? `<p class="muted">活动功能正在上线，稍后再来。</p>` : ((acts || []).map(activityCard).join('') || '<p class="muted">暂无活动。</p>')) +
      `<h4>按公司 / 行业找校友私聊</h4>` + (alumni.map(u => `<div class="card"><b>${esc(u.name)}</b> · ${esc(u.company || '')}${u.cohort ? ` · 第 ${esc(u.cohort)} 期` : ''}${u.group ? ` · ${esc(u.group)} 组` : ''}<p class="muted">${esc(u.resources || '')}</p>${me ? `<button class="btn small" onclick="window.__chatWith('${u.id}')">私聊</button>` : ''}</div>`).join('') || '<p class="muted">暂无校友档案（等管理人分类）。</p>') + closeBtnHtml();
  } else if (boardId === 'guandan') {
    renderGuandanLobby(panel, head);
  } else if (boardId === 'jiankang') {
    const acts = await getActivities('jiankang');
    panel.innerHTML = head + `<p class="muted">活动报名 · 文体项目定期报名</p>` +
      (me ? `<button class="btn small" onclick="window.__publishActivity('jiankang')">发活动</button> ` : needLoginHtml()) +
      (acts === null ? `<p class="muted">活动功能正在上线。</p>` : ((acts || []).map(activityCard).join('') || '<p class="muted">暂无活动。</p>')) +
      `<div id="sportsBox"></div>` + closeBtnHtml();
    renderSports($('#sportsBox'));
  } else if (boardId === 'shengtai') {
    const acts = await getActivities('shengtai');
    const cur = floorState.shengtai || 1;
    const items = (acts || []).filter(a => a.floor == null || Number(a.floor) === cur);
    panel.innerHTML = head + floorSwitcherHtml(b) +
      (acts === null ? `<p class="muted">本层内容功能正在上线。</p>` : (items.map(activityCard).join('') || `<p class="muted">${esc((b.floors || [])[cur - 1] || '')}本层暂无内容。</p>`)) + closeBtnHtml();
  } else if (boardId === 'tourong') {
    panel.innerHTML = matchPanelHtml(b, floorSwitcherHtml(b));
  } else {
    // fuhua / gongying / chuhai：沿用发布 + 接单
    panel.innerHTML = matchPanelHtml(b);
  }
}
window.__askAdmission = () => { const wang = members.find(u => u.name === '王校长'); if (!wang) { toast('王校长尚未入驻，稍后再问'); return; } showTab('chat'); openChat(wang.id); };
window.__bookTea = async () => {
  const who = $('#teaWho')?.value, time = $('#teaTime')?.value?.trim(), topic = $('#teaTopic')?.value?.trim();
  if (!who || !time) { toast('请选人和时间'); return; }
  const u = members.find(x => x.id === who);
  try { await createActivity('huiketing', 'meeting', { title: '约' + (u ? u.name : '伙伴') + '喝茶', content: topic || '喝茶聊聊', time }); toast('约见已发出，聊完可留一句话小结'); openBoard('huiketing'); } catch (e) { toast(e.message); }
};
window.__publishActivity = async boardId => {
  const title = prompt('活动标题'); if (!title) return;
  const content = prompt('活动内容 / 地点'); const time = prompt('时间（如 本周六下午）') || '';
  const cap = Number(prompt('人数上限（满人成局，默认 10）', '10')) || 10;
  try { await createActivity(boardId, 'activity', { title, content, time, capacity: cap }); toast('活动已发布'); openBoard(boardId); } catch (e) { toast(e.message); }
};
window.__accept = async id => { try { const j = await api('/api/posts/' + id + '/accept', { method: 'POST' }); toast('已接单，项目已生成，时限内请回复'); await refresh(); showTab('projects'); } catch (e) { toast(e.message); } };
window.__publish = async boardId => { const title = prompt('需求标题'); if (!title) return; const content = prompt('需求内容'); const h = Number(prompt('回复时限（小时，默认72）', '72')) || 72; try { await api('/api/posts', { method: 'POST', body: JSON.stringify({ board_id: boardId, title, content, deadline_hours: h }) }); toast('已发布到公示栏'); await refresh(); } catch (e) { toast(e.message); } };

// ---------- 大健康文体报名 ----------
const SPORT_OPTIONS = ['跑步', '爬山', '健身', '篮球', '足球', '羽毛球', '网球', '高尔夫', '飞盘'];
async function renderSports(box) {
  if (!box) return;
  const s = await apiOptional('/api/sports');
  if (!s) { box.innerHTML = `<h4>文体项目定期报名</h4><p class="muted">文体报名功能正在上线，稍后再来。</p>`; return; }
  const options = (s.options && s.options.length ? s.options : SPORT_OPTIONS);
  const votes = s.votes || s.counts || {};
  const my = s.myProject || s.my_vote || null;
  // 自填的“其他：xxx”项目也列出来（后端 counts 的 key），否则看不到也点不上
  Object.keys(votes).forEach(k => { if (k && !options.includes(k) && k !== '其他') options.push(k); });
  const max = Math.max(0, ...options.map(o => votes[o] || 0));
  const leaders = options.filter(o => (votes[o] || 0) === max && max > 0);
  const canManage = isManager || (me && me.name === '小冉');
  box.innerHTML = `<h4>文体项目定期报名${s.round ? ' · 本期进行中' : ' · 暂无进行期，点任意项目即开始本期报名'}</h4>
  <div class="sports-grid">${options.map(o => `<button class="sport-btn ${my === o ? 'mine' : ''} ${leaders.includes(o) ? 'leader' : ''}" onclick="window.__sportsVote('${esc(o)}')">${esc(o)}<span class="sport-count">${votes[o] || 0} 人</span>${my === o ? '<span class="sport-mine">我选的</span>' : ''}${leaders.includes(o) ? '<span class="sport-first">暂列第一</span>' : ''}</button>`).join('')}
  <button class="sport-btn other" onclick="window.__sportsOtherToggle()">其他（自己填写）</button></div>
  <div id="sportsOther" class="hidden"><div class="row"><input id="sportsOtherText" placeholder="填一个文体项目（必填，≤20字）" maxlength="20"><button class="btn small primary" onclick="window.__sportsVoteOther()">提交报名</button></div></div>
  <p class="muted">${my ? '我选了：' + esc(my) + '。截止前可改选，点别的项目即改选。' : '点一个项目即报名。'}${!me ? '报名需要先注册入驻。' : ''}</p>
  ${canManage ? `<div class="row"><button class="btn small" onclick="window.__sportsRound()">发一期</button><button class="btn small" onclick="window.__sportsClose()">公布第一名</button></div>` : ''}`;
}
window.__sportsOtherToggle = () => { $('#sportsOther')?.classList.toggle('hidden'); $('#sportsOtherText')?.focus(); };
window.__sportsVote = async project => {
  if (!me) { toast('报名需要先注册入驻'); return; }
  try { await api('/api/sports/vote', { method: 'POST', body: JSON.stringify({ project }) }); toast('已报名：' + project); openBoard('jiankang'); } catch (e) { toast(e.message); }
};
window.__sportsVoteOther = async () => {
  const t = $('#sportsOtherText')?.value?.trim();
  if (!t) { toast('请先填写项目'); return; }
  if (t.length > 20) { toast('最多 20 字'); return; }
  if (!me) { toast('报名需要先注册入驻'); return; }
  try { await api('/api/sports/vote', { method: 'POST', body: JSON.stringify({ project: '其他', otherText: t }) }); toast('已报名：' + t); openBoard('jiankang'); } catch (e) { toast(e.message); }
};
window.__sportsRound = async () => { try { await api('/api/sports/round', { method: 'POST', body: JSON.stringify({}) }); toast('新一期报名已开始'); openBoard('jiankang'); } catch (e) { toast(e.message); } };
window.__sportsClose = async () => { try { const j = await api('/api/sports/close', { method: 'POST', body: JSON.stringify({}) }); const f = j.first || j.winner; toast(f ? '本期第一名：' + (typeof f === 'string' ? f : (f.project + ' ' + (f.votes || 0) + ' 人')) : '本期已公布'); openBoard('jiankang'); } catch (e) { toast(e.message); } };

// ---------- 掼蛋 ----------
// 后端快照是 snake_case 且牌没有 label，前端统一转成 camelCase 再用；已转过的原样返回
function gdCardLabel(c) {
  if (!c) return '';
  if (c.label) return c.label;
  if (c.rank === 16) return '大王'; if (c.rank === 15) return '小王';
  const s = { S: '♠', H: '♥', C: '♣', D: '♦' }[c.suit] || '';
  const r = { 11: 'J', 12: 'Q', 13: 'K', 14: 'A' }[c.rank] || c.rank;
  return s + r;
}
function gdNormalize(t) {
  if (!t || t.myHand || t.turnSeat !== undefined) return t;
  const playsBySeat = {};
  (t.circle_plays || []).forEach(p => {
    const arr = playsBySeat[p.seat] = playsBySeat[p.seat] || [];
    (p.cards || []).forEach(c => arr.push({ ...c, label: gdCardLabel(c), type: p.type_label || p.type, rank: c.rank }));
  });
  const seats = (t.seats || []).map(s => ({ ...s, isMe: !!s.is_me, isAI: !!s.ai, count: s.cards_count, played: playsBySeat[s.seat] || [] }));
  return {
    ...t,
    myHand: (t.my_hand || []).map(c => ({ ...c, label: gdCardLabel(c), wild: !!c.wild })),
    seats, turnSeat: t.current_seat, turnDeadlineAt: t.deadline,
    levelRank: t.level_rank != null ? t.level_rank : t.level,
    scores: { 我方: (t.score && t.score.us) || 0, 对方: (t.score && t.score.them) || 0 },
    reported: seats.filter(s => s.reported).map(s => s.name),
  };
}
let gd = null; // {tableId, data, sel:Set, order:[], freeSort, dragging, poll, tick}
function gdLevelRank() { return gd?.data?.levelRank ?? gd?.data?.level ?? 2; }
function gdRankVal(c) {
  if (c.label === '大王') return 17; if (c.label === '小王') return 16;
  if (typeof c.rank === 'number') return c.rank;
  const m = String(c.label || '').replace(/^[♠♥♣♦]/, '');
  return { A: 14, K: 13, Q: 12, J: 11 }[m] ?? (parseInt(m) || 0);
}
function gdEffRank(c) {
  if (c.label === '大王') return 17; if (c.label === '小王') return 16;
  const r = gdRankVal(c); const lv = Number(gdLevelRank());
  if (r === lv) return 15; // 级牌仅次于王
  return r;
}
function gdIsWild(c) { if (!c) return false; if (c.wild) return true; return c.label === '♥2' || (c.suit === '♥' && gdRankVal(c) === Number(gdLevelRank())); }
function gdIsJoker(c) { return c.label === '大王' || c.label === '小王'; }
function gdDefaultSort(hand) {
  const lv = Number(gdLevelRank());
  return [...hand].sort((a, b) => {
    const ka = gdIsJoker(a) ? (a.label === '大王' ? 1000 : 900) : (gdRankVal(a) === lv ? 800 : gdRankVal(a));
    const kb = gdIsJoker(b) ? (b.label === '大王' ? 1000 : 900) : (gdRankVal(b) === lv ? 800 : gdRankVal(b));
    return kb - ka;
  });
}
function gdSavedOrder(tableId) { try { return JSON.parse(localStorage.getItem('gd_order_' + tableId) || '[]'); } catch { return []; } }
function gdSaveOrder(tableId) { try { localStorage.setItem('gd_order_' + tableId, JSON.stringify(gd.order)); } catch {} }
function gdOrderedHand() {
  const hand = gd.data.myHand || [];
  if (!gd.freeSort) return gdDefaultSort(hand);
  const saved = gd.order.filter(id => hand.some(c => c.id === id));
  const rest = gdDefaultSort(hand.filter(c => !saved.includes(c.id)));
  return [...saved.map(id => hand.find(c => c.id === id)), ...rest];
}
function gdCardHtml(c, cls) {
  const red = /^[♥♦]/.test(c.label || '') || c.label === '大王';
  const wild = gdIsWild(c);
  return `<div class="gd-card ${red ? 'red' : ''} ${wild ? 'wild' : ''} ${cls || ''}" data-id="${esc(c.id)}"><span class="gd-lab">${esc(c.label)}</span>${wild ? '<span class="gd-wild">★万能</span>' : ''}</div>`;
}
function gdComboDesc(cards) {
  const ranks = cards.map(gdEffRank);
  const lv = Number(gdLevelRank());
  const wilds = cards.filter(gdIsWild).length;
  const main = cards.find(c => !gdIsWild(c) && !gdIsJoker(c));
  const mainRank = main ? gdEffRank(main) : (wilds ? '万能' : '');
  const wildNote = wilds && mainRank !== 2 && mainRank !== '万能' ? `（♥2→代${main ? (main.label || '').replace(/^[♠♥♣♦]/, '') : ''}）` : '';
  if (cards.length === 1) return '单张 ' + cards[0].label;
  if (cards.length === 2) return '对子 ' + (main ? main.label.replace(/^[♠♥♣♦]/, '') : '') + wildNote;
  if (cards.length === 3) return '三张 ' + (main ? main.label.replace(/^[♠♥♣♦]/, '') : '') + wildNote;
  if (cards.length === 4) return '炸弹 ' + (main ? main.label.replace(/^[♠♥♣♦]/, '') : '') + wildNote;
  if (cards.length === 5) return '顺子' + wildNote;
  return cards.length + ' 张' + wildNote;
}
// 双击一张牌：找出包含它的所有组合（客户端近似，服务端为准）
function gdCombosContaining(card, hand) {
  const out = [];
  const same = hand.filter(c => c.id !== card.id && gdEffRank(c) === gdEffRank(card) && !gdIsJoker(c) && !gdIsWild(c));
  const wilds = hand.filter(c => c.id !== card.id && gdIsWild(c));
  const push = (cards, desc) => { if (cards.length && cards.every(Boolean)) out.push({ cards, desc }); };
  if (same.length >= 1) push([card, same[0]], gdComboDesc([card, same[0]]));
  if (same.length >= 2) push([card, same[0], same[1]], gdComboDesc([card, same[0], same[1]]));
  if (same.length >= 3) push([card, ...same.slice(0, 3)], gdComboDesc([card, ...same.slice(0, 3)]));
  if (wilds.length && !gdIsWild(card) && !gdIsJoker(card)) {
    push([card, wilds[0]], gdComboDesc([card, wilds[0]]));
    if (same.length >= 1) push([card, same[0], wilds[0]], gdComboDesc([card, same[0], wilds[0]]));
  }
  if (gdIsWild(card)) {
    // 万能牌配任意单张 / 对子
    const singles = hand.filter(c => c.id !== card.id && !gdIsJoker(c) && !gdIsWild(c)).slice(0, 3);
    singles.forEach(s => push([card, s], gdComboDesc([card, s])));
  }
  // 顺子（5 张连续，不含王与 2，近似）
  if (!gdIsJoker(card) && !gdIsWild(card)) {
    const ranks = [...new Set(hand.filter(c => !gdIsJoker(c) && !gdIsWild(c) && gdRankVal(c) !== 2).map(gdEffRank))].sort((a, b) => a - b);
    const r = gdEffRank(card);
    for (let start = r - 4; start <= r; start++) {
      const seq = [start, start + 1, start + 2, start + 3, start + 4];
      if (seq.every(x => ranks.includes(x))) {
        const cards = seq.map(x => hand.find(c => !gdIsJoker(c) && !gdIsWild(c) && gdEffRank(c) === x));
        if (cards.every(Boolean)) { push(cards, '顺子 ' + seq.map(x => x === 14 ? 'A' : x === 11 ? 'J' : x === 12 ? 'Q' : x === 13 ? 'K' : x).join('-')); break; }
      }
    }
  }
  return out;
}
// 提示：最小能压过上家的一手（客户端近似，服务端为准）
function gdHint() {
  const hand = gd.data.myHand || [];
  const last = gdLastPlay();
  const byRank = {};
  hand.forEach(c => { if (gdIsJoker(c) || gdIsWild(c)) return; (byRank[gdEffRank(c)] = byRank[gdEffRank(c)] || []).push(c); });
  const ranks = Object.keys(byRank).map(Number).sort((a, b) => a - b);
  const pickSingle = min => { for (const r of ranks) if (r > min) return [byRank[r][0]]; const j = hand.filter(gdIsJoker).sort((a, b) => gdEffRank(a) - gdEffRank(b)); return j.length ? [j[0]] : null; };
  if (!last) { const s = pickSingle(0); return s; }
  const n = last.cards.length, lr = last.rank;
  if (last.type === 'bomb') {
    for (const r of ranks) if (r > lr && byRank[r].length >= 4) return byRank[r].slice(0, 4);
    return null;
  }
  if (n === 1) return pickSingle(lr);
  if (n === 2) { for (const r of ranks) if (r > lr && byRank[r].length >= 2) return byRank[r].slice(0, 2); }
  if (n === 3) { for (const r of ranks) if (r > lr && byRank[r].length >= 3) return byRank[r].slice(0, 3); }
  if (n === 5 && /顺/.test(last.type || '')) {
    for (const r of ranks) { const seq = [r, r + 1, r + 2, r + 3, r + 4]; if (r > lr && seq.every(x => byRank[x] && byRank[x].length)) return seq.map(x => byRank[x][0]); }
  }
  // 炸弹压一切非炸弹
  for (const r of ranks) if (byRank[r].length >= 4) return byRank[r].slice(0, 4);
  return null;
}
function gdLastPlay() {
  // 上一圈还没清空的牌里，轮到我之前最后出牌的那家（按座位顺序取 turnSeat 前一位，兜底取任意非空）
  const seats = gd.data.seats || [];
  if (!seats.length) return null;
  const turn = gd.data.turnSeat;
  const idx = seats.findIndex(s => s.seat === turn);
  const order = [];
  for (let k = 1; k <= seats.length; k++) order.push(seats[(idx - k + seats.length) % seats.length]);
  const pick = order.concat(seats).find(s => s && s.played && s.played.length && !s.isMe);
  if (!pick) return null;
  const cards = pick.played.map(p => ({ label: p.label, rank: p.rank }));
  const mainRank = Math.max(...cards.map(c => gdEffRank(c)));
  return { cards, rank: mainRank, type: (pick.played[0] && pick.played[0].type) || (cards.length === 1 ? 'single' : cards.length === 2 ? 'pair' : cards.length === 3 ? 'triple' : cards.length === 4 ? 'bomb' : 'straight') };
}
async function renderGuandanLobby(panel, head) {
  const j = await apiOptional('/api/guandan/tables');
  if (!j) { panel.innerHTML = head + `<p class="muted">掼蛋牌局功能正在上线，稍后再来。</p>` + closeBtnHtml(); return; }
  const waiting = Array.isArray(j.waiting) ? j.waiting : [];
  const playing = Array.isArray(j.playing) ? j.playing : [];
  const wCount = waiting.length || (typeof j.waiting === 'number' ? j.waiting : 0);
  const pCount = playing.length || (typeof j.playing === 'number' ? j.playing : 0);
  panel.innerHTML = head + `<p class="muted">凑人中 ${wCount} 桌 · 牌局中 ${pCount} 桌</p>` +
    (me ? `<button class="btn small primary" onclick="window.__guandanCreate()">凑一桌</button> ` : needLoginHtml()) +
    `<p class="muted">人不够可由 AI 凑桌开局（对家 AI小刘、上家 AI阿芳、下家 AI老陈）。</p>` +
    waiting.map(t => `<div class="card"><b>凑人中 · ${esc(t.id)}</b><p class="muted">已就坐 ${esc(t.seated ?? t.players ?? '?')} / 4</p><button class="btn small" onclick="window.__openGame('${esc(t.id)}')">进桌</button></div>`).join('') +
    playing.map(t => `<div class="card"><b>牌局中 · ${esc(t.id)}</b><p class="muted">${esc(t.desc || '')}</p><button class="btn small" onclick="window.__openGame('${esc(t.id)}')">进牌局</button></div>`).join('') +
    closeBtnHtml();
}
window.__guandanCreate = async () => {
  try { const j = await api('/api/guandan/create', { method: 'POST', body: JSON.stringify({}) }); const id = j.table?.id || j.tableId || j.id; if (!id) throw new Error('开桌失败'); toast('已开桌，AI 凑桌中'); window.__openGame(id); } catch (e) { toast(e.message); }
};
window.__openGame = async id => {
  const j = await apiOptional('/api/guandan/' + encodeURIComponent(id));
  if (!j) { toast('牌局功能正在上线，稍后再来'); return; }
  gd = { tableId: id, data: gdNormalize(j.table || j), sel: new Set(), order: gdSavedOrder(id), freeSort: false, dragging: false, poll: null, tick: null, chooser: null };
  ensureGdModal();
  renderGame();
  $('#gdModal').classList.remove('hidden');
  gd.poll = setInterval(async () => { if (gd.dragging) return; const nj = await apiOptional('/api/guandan/' + encodeURIComponent(id)); if (nj && gd) { gd.data = gdNormalize(nj.table || nj); renderGame(); } }, 2000);
  gd.tick = setInterval(() => { if (gd) updateGdCountdown(); }, 1000);
};
function ensureGdModal() {
  if ($('#gdModal')) return;
  const d = document.createElement('div'); d.id = 'gdModal'; d.className = 'gd-modal hidden'; document.body.appendChild(d);
}
function gdSeatPos() {
  const seats = gd.data.seats || [];
  const meSeat = seats.find(s => s.isMe);
  const myIdx = meSeat ? seats.indexOf(meSeat) : 0;
  const at = off => seats[(myIdx + off) % seats.length];
  return { me: at(0), right: at(1), top: at(2), left: at(3) };
}
function gdSeatHtml(s, pos) {
  if (!s) return `<div class="gd-seat ${pos}"></div>`;
  const isTurn = gd.data.turnSeat === s.seat;
  const played = (s.played || []).map(p => gdCardHtml({ id: 'p' + Math.random(), label: p.label, suit: '', rank: p.rank }, 'played')).join('');
  return `<div class="gd-seat ${pos} ${isTurn ? 'turn' : ''}"><div class="gd-seat-name">${esc(s.name || '玩家')}${s.isAI ? '（AI）' : ''}${s.isMe ? '（我）' : ''} · ${s.count ?? '?'} 张</div>
  ${isTurn ? `<div class="gd-countdown" data-seat="${esc(s.seat)}"></div>` : ''}
  <div class="gd-played">${played}</div></div>`;
}
function updateGdCountdown() {
  const dl = gd?.data?.turnDeadlineAt; if (!dl) return;
  const left = Math.max(0, Math.ceil((dl - Date.now()) / 1000));
  document.querySelectorAll('#gdModal .gd-countdown').forEach(el => { el.textContent = left + ' 秒'; el.classList.toggle('urgent', left <= 10); });
}
function renderGame() {
  if (!gd) return;
  const d = gd.data;
  const pos = gdSeatPos();
  const hand = gdOrderedHand();
  const selCards = hand.filter(c => gd.sel.has(c.id));
  const selSummary = selCards.length ? '已选：' + gdComboDesc(selCards) : '单击选单张，双击一张牌选一手牌';
  const scores = d.scores || {};
  const scoreTxt = typeof scores === 'object' ? Object.entries(scores).map(([k, v]) => esc(k) + ' ' + esc(v)).join(' · ') : String(scores);
  const reported = (d.reported || []).map(r => esc(typeof r === 'string' ? r : (r.name || r.text || ''))).join('、');
  const tribute = d.tribute ? `<div class="gd-tribute">进贡 / 还贡：${esc(typeof d.tribute === 'string' ? d.tribute : (d.tribute.text || JSON.stringify(d.tribute)))}</div>` : '';
  const levelTxt = d.level != null ? ('当前级牌：' + esc(d.level)) : '';
  const levelRankTxt = d.levelRank != null ? (' · 级数 ' + esc(d.levelRank)) : '';
  $('#gdModal').innerHTML = `<div class="gd-box">
    <div class="gd-head"><div class="gd-info"><b>掼蛋 · ${esc(gd.tableId)}</b><span>${levelTxt}${levelRankTxt}${scoreTxt ? ' · 比分 ' + scoreTxt : ''}${reported ? ' · 报牌 ' + reported : ''}</span></div>
    <div class="row"><button class="btn small" onclick="window.__gdFullscreen()">全屏</button><button class="btn small" onclick="window.__gdClose()">✕</button></div></div>
    ${tribute}
    <div class="gd-table">
      <div class="gd-row top">${gdSeatHtml(pos.top, 'top')}</div>
      <div class="gd-row mid">${gdSeatHtml(pos.left, 'left')}<div class="gd-center">掼蛋</div>${gdSeatHtml(pos.right, 'right')}</div>
      <div class="gd-row bottom">${gdSeatHtml(pos.me, 'me')}</div>
    </div>
    <div class="gd-sel">${esc(selSummary)}</div>
    <div class="gd-hand" id="gdHand">${hand.map(c => gdCardHtml(c, gd.sel.has(c.id) ? 'sel' : '')).join('')}</div>
    <div class="gd-sort"><button class="btn small ${gd.freeSort ? '' : 'primary'}" onclick="window.__gdSortMode(false)">自动理牌</button><button class="btn small ${gd.freeSort ? 'primary' : ''}" onclick="window.__gdSortMode(true)">自由理牌</button><span class="muted">自由理牌默认：大王、小王、级牌在前，再由大到小；拖动可换位置，顺序会记住。</span></div>
    <div class="gd-actions"><button class="btn primary" onclick="window.__gdPlay()">出牌</button><button class="btn" onclick="window.__gdHint()">提示</button><button class="btn" onclick="window.__gdPass()">不出</button><button class="btn" onclick="window.__gdLeave()">离桌</button></div>
    <div id="gdChooser" class="gd-chooser hidden"></div>
  </div>`;
  bindGdHand();
  updateGdCountdown();
}
function bindGdHand() {
  const handEl = $('#gdHand'); if (!handEl) return;
  let dragId = null, startX = 0, moved = false, startIdx = -1;
  const slotW = () => { const kids = [...handEl.children]; return kids.length > 1 ? (kids[1].offsetLeft - kids[0].offsetLeft) || 34 : 34; };
  handEl.addEventListener('pointerdown', e => {
    const card = e.target.closest('.gd-card'); if (!card) return;
    dragId = card.dataset.id; startX = e.clientX; moved = false; gd.dragging = true;
    startIdx = gdOrderedHand().findIndex(c => c.id === dragId);
  });
  handEl.addEventListener('pointermove', e => {
    if (!dragId || !gd.freeSort) return;
    if (Math.abs(e.clientX - startX) > 8) moved = true;
    if (!moved) return;
    const rect = handEl.getBoundingClientRect();
    const idx = Math.max(0, Math.min(gdOrderedHand().length - 1, Math.floor((e.clientX - rect.left + slotW() / 2) / slotW())));
    const cur = gdOrderedHand();
    const from = cur.findIndex(c => c.id === dragId);
    if (from !== -1 && from !== idx) {
      const ordered = cur.map(c => c.id);
      ordered.splice(from, 1); ordered.splice(idx, 0, dragId);
      gd.order = ordered; gdSaveOrder(gd.tableId);
      gd.dragging = true; renderGame(); gd.dragging = false;
    }
  });
  const endDrag = e => {
    if (!dragId) return;
    const id = dragId; dragId = null; gd.dragging = false;
    if (!moved) {
      // 单击：选 / 取消单张
      if (gd.sel.has(id)) gd.sel.delete(id); else { gd.sel.add(id); }
      renderGame();
    }
  };
  handEl.addEventListener('pointerup', endDrag);
  handEl.addEventListener('pointercancel', () => { dragId = null; gd.dragging = false; });
  handEl.addEventListener('dblclick', e => {
    const card = e.target.closest('.gd-card'); if (!card) return;
    const hand = gd.data.myHand || [];
    const c = hand.find(x => x.id === card.dataset.id); if (!c) return;
    const combos = gdCombosContaining(c, hand);
    if (!combos.length) { gd.sel = new Set([c.id]); renderGame(); return; }
    if (combos.length === 1) { gd.sel = new Set(combos[0].cards.map(x => x.id)); renderGame(); return; }
    const ch = $('#gdChooser');
    ch.innerHTML = combos.map((cb, i) => `<button class="btn small" data-i="${i}">${esc(cb.desc)}</button>`).join('');
    ch.classList.remove('hidden');
    ch.querySelectorAll('button').forEach(btn => btn.addEventListener('click', () => { gd.sel = new Set(combos[Number(btn.dataset.i)].cards.map(x => x.id)); ch.classList.add('hidden'); renderGame(); }));
  });
}
window.__gdSortMode = free => { gd.freeSort = free; if (free) { gd.order = gdDefaultSort(gd.data.myHand || []).map(c => c.id); gdSaveOrder(gd.tableId); } renderGame(); };
window.__gdPlay = async () => {
  const ids = [...gd.sel]; if (!ids.length) { toast('请先选牌'); return; }
  try { const j = await api('/api/guandan/' + encodeURIComponent(gd.tableId) + '/play', { method: 'POST', body: JSON.stringify({ cardIds: ids }) }); gd.sel.clear(); gd.data = gdNormalize(j.table || j); renderGame(); } catch (e) { toast(e.message); }
};
window.__gdHint = () => { const h = gdHint(); if (!h) { toast('没有能压过上家的牌（可点“不出”）'); return; } gd.sel = new Set(h.map(c => c.id)); renderGame(); };
window.__gdPass = async () => { try { const j = await api('/api/guandan/' + encodeURIComponent(gd.tableId) + '/pass', { method: 'POST', body: JSON.stringify({}) }); gd.sel.clear(); gd.data = gdNormalize(j.table || j); renderGame(); } catch (e) { toast(e.message); } };
window.__gdLeave = async () => { if (!confirm('确定离桌吗？')) return; try { await api('/api/guandan/' + encodeURIComponent(gd.tableId) + '/leave', { method: 'POST', body: JSON.stringify({}) }); } catch {} window.__gdClose(); };
window.__gdClose = () => { if (gd) { clearInterval(gd.poll); clearInterval(gd.tick); gd = null; } $('#gdModal')?.classList.add('hidden'); };
window.__gdFullscreen = () => { const m = $('#gdModal'); if (!m) return; if (document.fullscreenElement) document.exitFullscreen(); else if (m.requestFullscreen) m.requestFullscreen().catch(() => toast('全屏被浏览器拒绝')); };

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
    const people = m.people || [];
    const students = people.filter(p => p.member_type === 'student');
    const partners = people.filter(p => p.member_type === 'partner');
    const unclassified = people.filter(p => p.member_type !== 'student' && p.member_type !== 'partner');
    const personCard = p => `<div class="card"><b>${esc(p.name)}</b> · ${esc(p.company || '')}${p.member_type === 'student' ? ` · 第 ${esc(p.cohort ?? '?')} 期 · ${esc(p.group ?? '?')} 组` : ''}${p.member_type === 'partner' ? ` · ${esc(p.partner_category || '生态伙伴')}` : ''}<p class="muted">能给：${esc(p.resources || '')} · 想要：${esc(p.needs || '')}</p>${(p.projects || []).map(x => `<p>${esc(x.title)} · ${esc(x.role)} · ${esc(x.stage)}</p>`).join('') || '<p class="muted">暂无项目</p>'}</div>`;
    el.innerHTML = `<h2>生态合作战略地图</h2><div class="card"><p>成员 ${m.summary.members} · 需求 ${m.summary.posts} · 项目 ${m.summary.projects}（进行中 ${m.summary.active}）· 风险 ${m.summary.alerts}</p></div>` +
      m.boards.map(b => `<div class="card"><b>${esc(b.name)}</b> · 负责人 ${esc(b.lead || '待指派')} · 待接单 ${b.pending} · 进行中 ${b.active_projects} · 风险 ${b.alerts}</div>`).join('') +
      `<h3>学员企业（${students.length}）</h3>` + (students.map(personCard).join('') || '<p class="muted">暂无</p>') +
      `<h3>生态伙伴（${partners.length}）</h3>` + (partners.map(personCard).join('') || '<p class="muted">暂无</p>') +
      (unclassified.length ? `<h3>待分类（${unclassified.length}）</h3>` + unclassified.map(personCard).join('') : '');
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
  const ms = members.filter(u => u.id !== me.id);
  el.innerHTML = `<h2>互动交流</h2><p class="muted">我的对话 · 未读红点 · 对方在线状态 · 已送达/已读回执 · 每2秒刷新</p>
  <div class="chat-list">${conv.map(c => `<div class="card" onclick="window.__openChat('${c.with_id}')"><b>${esc(c.with_name)}</b> ${c.unread ? `<span class="badge">${c.unread}</span>` : ''}<p class="muted">${esc(c.last_text || '')}</p></div>`).join('') || '<p class="muted">暂无对话</p>'}</div>
  <h3>找伙伴聊聊</h3>${ms.map(u => `<div class="card"><b>${esc(u.name)}</b> · ${esc(u.company || '')}<p class="muted">${esc(u.resources || '')}</p><button class="btn small" onclick="window.__openChat('${u.id}')">发消息</button></div>`).join('')}
  <div id="chatBox"></div>`;
  if (chatWith) openChat(chatWith);
}
window.__openChat = id => { chatWith = id; openChat(id); };
async function openChat(id) {
  const box = $('#chatBox'); if (!box) return;
  const msgs = (await api('/api/messages?with=' + id)).messages;
  const u = members.find(x => x.id === id);
  box.innerHTML = `<div class="card"><h3>与 ${esc(u?.name || '成员')} 私聊</h3><div class="msg-list">${msgs.map(m => `<div class="bubble ${m.from_id === me.id ? 'me' : ''}">${esc(m.text)}<br><span class="muted">${new Date(m.created_at).toLocaleTimeString()} · ${m.from_id === me.id ? (m.read_at ? '对方已读' : '已送达 · 对方未读') : ''}</span></div>`).join('')}</div><div class="row"><input id="chatInput" placeholder="发消息…"><button class="btn primary" onclick="window.__sendChat()">发送</button></div></div>`;
  clearInterval(chatTimer); chatTimer = setInterval(() => { if (chatWith) openChat(chatWith); }, 2000);
}
window.__sendChat = async () => { const v = $('#chatInput')?.value?.trim(); if (!v || !chatWith) return; await api('/api/messages', { method: 'POST', body: JSON.stringify({ to: chatWith, text: v }) }); openChat(chatWith); };
setInterval(async () => { if (!me) return; try { const c = (await api('/api/messages/conversations')).conversations; const n = c.reduce((s, x) => s + x.unread, 0); const b = $('#unreadBadge'); b.textContent = n; b.classList.toggle('hidden', !n); } catch {} }, 5000);

// ---------- me / manager ----------
async function renderMe(el) {
  if (!me) { el.innerHTML = '<h2>我的</h2><p>请先注册 / 登录。</p>'; return; }
  const typeTxt = me.member_type === 'student' ? `学员企业 · 第 ${me.cohort ?? '?'} 期 · ${me.group ?? '?'} 组` : me.member_type === 'partner' ? `生态伙伴 · ${me.partner_category || ''}` : '未分类';
  el.innerHTML = `<h2>我的</h2><div class="card"><b>${esc(me.name)}</b><p>${esc(me.company || '')}</p><p class="muted">${esc(typeTxt)}</p><p class="muted">能给：${esc(me.resources || '')} · 想要：${esc(me.needs || '')}</p><p class="muted">${isManager ? '管理人：阿武（可指派负责人、代录成员档案）' : '生态成员'}</p></div>
  <button class="btn" onclick="window.__logout()">退出登录</button><div id="mgrSummary"></div><div id="mgr"></div>`;
  if (!isManager) return;
  // 阿武·今日汇总（与公示栏分开的汇总，不照搬同一份清单）
  const sum = await apiOptional('/api/manager/summary');
  if (sum) {
    const sl = sum.sports_leader || sum.sportsLeader;
    $('#mgrSummary').innerHTML = `<div class="card"><h3>阿武 · 今日汇总</h3>
      <p>待接单 ${sum.pending_orders ?? sum.pending ?? '?'} · 进行中项目 ${sum.active_projects ?? sum.active ?? '?'} · 未指派负责人 ${(sum.boards_needing_lead || []).length ?? sum.unassigned ?? '?'} · 待认领档案 ${sum.unclaimed_profiles ?? sum.unclaimed ?? '?'}</p>
      ${sl ? `<p>文体暂列第一：${esc(typeof sl === 'string' ? sl : (sl.project + (sl.votes ? ' ' + sl.votes + ' 人' : '')))}</p>` : ''}
      ${(sum.alerts || []).map(a => `<p style="color:#f87171">⚠ ${esc(typeof a === 'string' ? a : a.text)}</p>`).join('') || '<p class="muted">暂无风险提醒。</p>'}
      <div class="row"><button class="btn small" onclick="window.__gotoTab('board')">去公示栏</button><button class="btn small" onclick="window.__gotoTab('projects')">去项目</button><button class="btn small primary" onclick="document.getElementById('mgr').scrollIntoView()">进管理人台</button></div></div>`;
  }
  const claims = (await api('/api/manager/claims')).members;
  const users = members;
  $('#mgr').innerHTML = `<h3>管理人台</h3><div class="card"><h4>指派板块负责人</h4><select id="mgrBoard">${boards.map(b => `<option value="${b.id}">${esc(b.name)}（现任：${esc(b.lead || '待指派')}）</option>`).join('')}</select><select id="mgrMember">${users.map(u => `<option value="${u.id}">${esc(u.name)}</option>`).join('')}</select><button class="btn small primary" onclick="window.__assign()">指派</button></div>
  <div class="card"><h4>成员分类</h4><p class="muted">选一个用户 / 档案，设类型、期数、分组、分类并保存。</p><select id="clsUser">${users.map(u => `<option value="${u.id}">${esc(u.name)} · ${esc(u.company || '')}</option>`).join('')}</select>
  <select id="clsType"><option value="student">学员企业</option><option value="partner">生态伙伴</option></select>
  <div id="clsStudent"><input id="clsCohort" placeholder="期数（如 1）" inputmode="numeric"><select id="clsGroup"><option value="1">第 1 组</option><option value="2">第 2 组</option><option value="3">第 3 组</option><option value="4">第 4 组</option></select></div>
  <div id="clsPartner" class="hidden"><select id="clsCategory"><option value="导师">导师</option><option value="企业家">企业家</option><option value="学者">学者</option><option value="专家">专家</option></select></div>
  <button class="btn small primary" onclick="window.__classify()">保存分类</button><p id="clsOut" class="muted"></p></div>
  <div class="card"><h4>代录成员档案（生成10位认领码，7天过期，输错5次作废）</h4><input id="pxName" placeholder="姓名"><input id="pxCompany" placeholder="公司"><input id="pxRes" placeholder="能给什么"><input id="pxNeed" placeholder="想要什么"><button class="btn small primary" onclick="window.__proxy()">代录并生成认领码</button><p id="pxOut" class="muted"></p></div>
  <h4>成员档案与认领码</h4>${claims.map(m => `<div class="card"><b>${esc(m.name)}</b> · ${esc(m.company || '')} · ${m.claimed ? '已认领' : '待认领，认领码 ' + (m.claim_code || '—')}</div>`).join('')}`;
  const clsType = $('#clsType');
  if (clsType) clsType.addEventListener('change', () => { const isStu = clsType.value === 'student'; $('#clsStudent').classList.toggle('hidden', !isStu); $('#clsPartner').classList.toggle('hidden', isStu); });
}
window.__gotoTab = tab => showTab(tab);
window.__logout = () => doLogout();
window.__assign = async () => { try { await api('/api/manager/assign', { method: 'POST', body: JSON.stringify({ board_id: $('#mgrBoard').value, member_id: $('#mgrMember').value }) }); toast('已指派'); await refresh(); showTab('me'); } catch (e) { toast(e.message); } };
window.__classify = async () => {
  const type = $('#clsType').value;
  const payload = { user_id: $('#clsUser').value, member_type: type };
  if (type === 'student') { payload.cohort = $('#clsCohort').value.trim(); payload.group = $('#clsGroup').value; }
  else { payload.partner_category = $('#clsCategory').value; }
  try { await api('/api/manager/classify', { method: 'POST', body: JSON.stringify(payload) }); $('#clsOut').textContent = '分类已保存'; toast('分类已保存'); await refresh(); } catch (e) { toast(e.message); $('#clsOut').textContent = e.message; }
};
window.__proxy = async () => { try { const j = await api('/api/manager/proxy', { method: 'POST', body: JSON.stringify({ name: $('#pxName').value, company: $('#pxCompany').value, resources: $('#pxRes').value, needs: $('#pxNeed').value }) }); $('#pxOut').textContent = '认领码：' + j.claim_code + '（7天内有效）'; } catch (e) { toast(e.message); } };

// ---------- nav / auth / joystick ----------
document.querySelectorAll('#nav button').forEach(b => b.addEventListener('click', () => showTab(b.dataset.tab)));
$('#authBtn').addEventListener('click', () => { if (me) { doLogout(); } else $('#authModal').classList.remove('hidden'); });
$('#closeAuth').addEventListener('click', () => $('#authModal').classList.add('hidden'));
$('#aType').addEventListener('change', () => { const isStu = $('#aType').value === 'student'; $('#aStudentFields').classList.toggle('hidden', !isStu); $('#aPartnerFields').classList.toggle('hidden', isStu); });
$('#doRegister').addEventListener('click', async () => {
  const type = $('#aType').value;
  const payload = { phone: $('#aPhone').value, password: $('#aPass').value, name: $('#aName').value, company: $('#aCompany').value, resources: $('#aRes').value, needs: $('#aNeed').value, member_type: type };
  if (type === 'student') { payload.cohort = $('#aCohort').value.trim(); payload.group = $('#aGroup').value; }
  else { payload.partner_category = $('#aCategory').value; }
  try { const j = await api('/api/auth/register', { method: 'POST', body: JSON.stringify(payload) }); saveToken(j.token); me = j.user; isManager = j.is_manager; $('#authModal').classList.add('hidden'); toast('注册成功，欢迎入驻'); await refresh(); } catch (e) { $('#authMsg').textContent = e.message; }
});
$('#doLogin').addEventListener('click', async () => { try { const j = await api('/api/auth/login', { method: 'POST', body: JSON.stringify({ phone: $('#aPhone').value, password: $('#aPass').value }) }); saveToken(j.token); me = j.user; isManager = j.is_manager; $('#authModal').classList.add('hidden'); toast('登录成功'); await refresh(); } catch (e) { $('#authMsg').textContent = e.message; } });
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
