import { KINDS, VACUUM_STATUS, LAUNDRY_STATE } from './home-model.js?v=7';
import { ICONS } from './icons.js?v=7';
import { setupNav } from './nav.js?v=7';
import { sfx } from './sfx.js?v=7';
import { createMockHome } from './mock-home.js?v=7';
import { createVaultHome } from './vault-home.js?v=7';
import { createRadar, formatDist, ago } from './radar.js?v=7';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const enc = (v) => esc(JSON.stringify(v));
const pad2 = (n) => String(n).padStart(2, '0');

// 入口鑰匙：網址的 ?k= 或 #k= 優先，記在這台裝置。網址不清掉，加入主畫面時才帶得走。
const KEY_STORE = 'smarthome.key';
function readKey() {
  const fromUrl = new URLSearchParams(location.search).get('k') || new URLSearchParams(location.hash.slice(1)).get('k');
  if (fromUrl) localStorage.setItem(KEY_STORE, fromUrl);
  return fromUrl || localStorage.getItem(KEY_STORE) || '';
}
const homeKey = readKey();
const origin = (window.VAULT_ORIGIN || '').replace(/\/$/, '');
// 有隧道網址又有鑰匙才連家裡；否則顯示示範資料
const source = origin && homeKey ? createVaultHome(origin, homeKey) : createMockHome();
const POLL_MS = 45000;

const ui = {
  home: null,
  room: 'all',
  sheetId: null,
  pending: new Map(), // 步進器：先顯示新數值，停手後再送
};

// ---------- 小工具 ----------
const device = (id) => ui.home.devices.find((d) => d.id === id);
const kindOf = (d) => KINDS[d.kind];
const isRunning = (d) => d.online && kindOf(d).running(d.state);
const isAlert = (d) => d.online && !!(kindOf(d).alert && kindOf(d).alert(d.state));

let toastTimer;
function toast(msg, isError = false) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.toggle('is-error', isError);
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2800);
  if (isError) sfx.error();
}

function setLink(state, text) {
  $('link').dataset.state = state;
  $('link-text').textContent = text;
}

function renderDate() {
  const d = new Date();
  const wk = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'][d.getDay()];
  $('date').textContent = `${d.getFullYear()}.${pad2(d.getMonth() + 1)}.${pad2(d.getDate())} ${wk} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

// 重畫時保住焦點（手把操作時焦點不能跳走）
function keepFocus(fn) {
  const a = document.activeElement;
  const key = a && a.dataset ? a.dataset.navId : null;
  const hadPadRing = a && a.classList && a.classList.contains('nav-focus');
  fn();
  if (!key) return;
  const el = document.querySelector(`[data-nav-id="${CSS.escape(key)}"]`);
  if (el) {
    el.focus({ preventScroll: true });
    if (hadPadRing) el.classList.add('nav-focus');
  }
}

// ---------- 畫面 ----------
function renderScenes() {
  $('scenes').innerHTML = ui.home.scenes.map((s, i) => `
    <button class="row scene" data-nav data-nav-id="scene-${esc(s.id)}" data-act="scene" data-id="${esc(s.id)}">
      <span class="code">${pad2(i + 1)}</span>
      <span class="scene-text"><b>${esc(s.name)}</b><span>${esc(s.detail)}</span></span>
    </button>`).join('');
}

function roomDots(roomId) {
  const devs = ui.home.devices.filter((d) => roomId === 'all' || d.room === roomId);
  return devs.map((d) => {
    const cls = !d.online ? 'offline' : isAlert(d) ? 'alert' : isRunning(d) ? 'on' : '';
    return `<i class="dot ${cls}"></i>`;
  }).join('');
}

// 一塊地板某一邊沒被同一間房的其他塊貼住的區段，就是要立牆的地方。
// 回傳 [起, 迄]，以這一邊的長度為 1。
function openSpans(p, others, side) {
  const [x, y, w, h] = p;
  const horiz = side === 'n' || side === 's';
  const len = horiz ? w : h;
  const start = horiz ? x : y;
  let spans = [[0, len]];
  for (const [qx, qy, qw, qh] of others) {
    const touch = side === 'n' ? qy + qh === y : side === 's' ? qy === y + h : side === 'w' ? qx + qw === x : qx === x + w;
    if (!touch) continue;
    const a = (horiz ? qx : qy) - start;
    const b = a + (horiz ? qw : qh);
    spans = spans.flatMap(([s, e]) => [[s, Math.min(e, a)], [Math.max(s, b), e]]).filter(([s, e]) => e - s > 0.01);
  }
  return spans.map(([s, e]) => [s / len, e / len]);
}

function walls(p, others) {
  if (!p) return '<i class="wall n"></i><i class="wall s"></i><i class="wall w"></i><i class="wall e"></i>';
  return ['n', 's', 'w', 'e'].map((side) => openSpans(p, others, side).map(([s, e]) => {
    const pos = side === 'n' || side === 's' ? `left:${s * 100}%;width:${(e - s) * 100}%` : `top:${s * 100}%;height:${(e - s) * 100}%`;
    return `<i class="wall ${side}" style="${pos}"></i>`;
  }).join('')).join('');
}

function renderPlan() {
  const plan = ui.home.plan;
  const mapped = !!(plan && plan.cols && plan.rows);
  const el = $('plan');
  el.classList.toggle('is-mapped', mapped);
  el.style.setProperty('--cols', mapped ? plan.cols : 3);
  if (mapped) el.style.setProperty('--rows', plan.rows); else el.style.removeProperty('--rows');
  const hasDevices = (id) => ui.home.devices.some((d) => d.room === id);
  // 有格局時，沒有位置的房間不畫在圖上（裝置清單照常列）
  const rooms = mapped ? ui.home.rooms.filter((r) => Array.isArray(r.rect) && r.rect.length) : ui.home.rooms;
  el.innerHTML = rooms.map((r) => {
    const c = r.climate;
    // 沒有裝置也沒有感測器的房間（浴室、更衣室）只是格局：不能選、標籤只寫名字
    const active = !mapped || hasDevices(r.id) || !!c || !!r.climateNote;
    const climate = c
      ? `<span class="room-climate"><span class="room-temp">${Number(c.temp).toFixed(1)}<small>°</small></span><span class="room-hum">${esc(c.humidity)}%</span></span>`
      : active ? `<span class="room-note">${esc(r.climateNote || '沒有感測器')}</span>` : '';
    const pieces = mapped ? r.rect : [null];
    return pieces.map((p, i) => {
      const place = p ? `style="grid-column:${p[0] + 1} / span ${p[2]};grid-row:${p[1] + 1} / span ${p[3]}"` : '';
      // 按鈕只當地板（瀏覽器會把按鈕內的 3D 壓平），牆與標籤放在外層的 3D 容器
      const floor = i === 0 && active
        ? `<button class="room-floor" data-nav data-nav-point data-nav-id="room-${esc(r.id)}" data-act="room" data-id="${esc(r.id)}" aria-pressed="${ui.room === r.id}" aria-label="${esc(r.name)}"></button>`
        : `<div class="room-floor" ${active ? `data-act="room" data-id="${esc(r.id)}"` : ''}></div>`;
      const tag = i === 0 ? `
        <i class="room-stem"></i>
        <span class="room-tag">
          <span class="room-name">${esc(r.name)}</span>
          ${climate}
          ${active ? `<span class="room-dots">${roomDots(r.id)}</span>` : ''}
        </span>` : '';
      return `
      <div class="room ${r.size === 'wide' && !mapped ? 'wide' : ''} ${ui.room === r.id ? 'is-on' : ''} ${active ? '' : 'is-passive'}" ${place}>
        ${floor}
        ${walls(p, pieces.filter((q) => q !== p))}
        ${tag}
      </div>`;
    }).join('');
  }).join('');
  const running = ui.home.devices.filter(isRunning).length;
  $('plan-all').innerHTML = `
    <button class="room-all" data-nav data-nav-id="room-all" data-act="room" data-id="all" aria-pressed="${ui.room === 'all'}">
      <b>全家</b><span class="num">${running}</span><span>台運轉中</span>
    </button>`;
}

function renderDevices() {
  const list = ui.home.devices.filter((d) => ui.room === 'all' || d.room === ui.room);
  const room = ui.home.rooms.find((r) => r.id === ui.room);
  $('devices-title').textContent = room ? `${room.name}的裝置` : '全部裝置';
  $('devices-count').textContent = `${pad2(list.length)} UNITS`;
  if (!list.length) {
    $('devices').innerHTML = '<p class="devices-empty">這個房間還沒有裝置。</p>';
    return;
  }
  $('devices').innerHTML = list.map((d, i) => {
    const k = kindOf(d);
    const s = d.state;
    const sum = d.online ? k.summary(s) : '離線';
    const cls = [!d.online && 'is-offline', isRunning(d) && 'is-running', isAlert(d) && 'is-alert'].filter(Boolean).join(' ');
    const power = k.hasPower ? `
      <button class="dev-power" data-nav data-nav-id="power-${esc(d.id)}" data-act="power" data-id="${esc(d.id)}" aria-pressed="${!!s.power}" aria-label="${esc(d.name)}電源" ${d.online ? '' : 'disabled'}>${s.power ? 'ON' : 'OFF'}</button>` : '';
    return `
      <article class="dev ${cls}" data-dev="${esc(d.id)}">
        <button class="row dev-main" data-nav ${i === 0 ? 'data-nav-start' : ''} data-nav-id="open-${esc(d.id)}" data-act="open" data-id="${esc(d.id)}">
          <span class="dev-icon">${ICONS[k.icon]}</span>
          <span class="dev-text"><span class="dev-name">${esc(d.name)}</span><span class="dev-sum">${esc(sum)}</span></span>
        </button>
        ${power}
      </article>`;
  }).join('');
}

function meter(value, max) {
  const on = Math.round((Number(value) / max) * 10);
  return `<span class="meter ${on <= 2 ? 'low' : ''}">${Array.from({ length: 10 }, (_, i) => `<i class="${i < on ? 'on' : ''}"></i>`).join('')}</span>`;
}

function renderControl(d, c) {
  const k = kindOf(d);
  const s = d.state;
  if (c.showIf && !c.showIf(s)) return '';
  const off = (c.needsPower && k.hasPower && !s.power) || !d.online;
  const dis = off ? 'disabled' : '';
  const label = c.label ? `<span class="ctl-label">${esc(c.label)}</span>` : '';
  const nid = (x) => `ctl-${d.id}-${c.key || c.type}-${x}`;

  if (c.type === 'segment') {
    return `<div class="ctl">${label}<div class="seg" role="group" aria-label="${esc(c.label)}">${c.options.map(([v, t]) => `
      <button data-nav data-nav-id="${esc(nid(v))}" data-act="set" data-key="${esc(c.key)}" data-value="${enc(v)}" aria-pressed="${s[c.key] === v}" ${dis}>${esc(t)}</button>`).join('')}
    </div></div>`;
  }
  if (c.type === 'stepper') {
    const pend = ui.pending.get(`${d.id}.${c.key}`);
    const v = pend ? pend.value : s[c.key];
    return `<div class="ctl">${label}<div class="stepper">
      <button data-nav data-nav-id="${esc(nid('minus'))}" data-act="step" data-key="${esc(c.key)}" data-delta="${-c.step}" aria-label="降低${esc(c.label)}" ${dis || (v <= c.min ? 'disabled' : '')}>−</button>
      <output>${esc(v)}${esc(c.unit)}</output>
      <button data-nav data-nav-id="${esc(nid('plus'))}" data-act="step" data-key="${esc(c.key)}" data-delta="${c.step}" aria-label="提高${esc(c.label)}" ${dis || (v >= c.max ? 'disabled' : '')}>＋</button>
    </div></div>`;
  }
  if (c.type === 'toggle') {
    return `<div class="ctl"><button class="toggle" data-nav data-nav-id="${esc(nid('t'))}" data-act="set" data-key="${esc(c.key)}" data-value="${enc(!s[c.key])}" aria-pressed="${!!s[c.key]}" ${dis}>
      <span class="switch">${s[c.key] ? 'ON' : 'OFF'}</span>${esc(c.label)}</button></div>`;
  }
  if (c.type === 'actions') {
    return `<div class="ctl">${label}<div class="actions">${c.items.map(([act, t, can], i) => `
      <button class="act ${i === 0 ? 'primary' : ''}" data-nav data-nav-id="${esc(nid(act))}" data-act="action" data-action="${esc(act)}" ${!d.online || !can(s) ? 'disabled' : ''}>${esc(t)}</button>`).join('')}
    </div></div>`;
  }
  if (c.type === 'laundry') {
    return `<div class="ctl laundry">${['washer', 'dryer'].map((u) => {
      const x = s[u];
      const time = x.state === 'running' ? `<span class="unit-time">${x.remaining}<small> 分</small></span>` : '';
      const btn = x.state === 'running'
        ? `<button class="act" data-nav data-nav-id="${esc(nid(u + '-stop'))}" data-act="action" data-action="laundryStop" data-unit="${u}">暫停</button>`
        : `<button class="act primary" data-nav data-nav-id="${esc(nid(u + '-start'))}" data-act="action" data-action="laundryStart" data-unit="${u}" ${s.remoteStart ? '' : 'disabled'}>開始</button>`;
      return `<div class="unit"><span class="unit-name">${esc(x.name)}</span>
        <span class="unit-state">${esc(LAUNDRY_STATE[x.state] || x.state)}${x.course !== '—' ? ` ・ ${esc(x.course)}` : ''}</span>${time}${btn}</div>`;
    }).join('')}
    <p class="sheet-sub">遠端啟動：${s.remoteStart ? '已開啟' : '未開啟'}</p></div>`;
  }
  return '';
}

function renderSheet() {
  if (ui.sheetId === ENV_SHEET) { renderEnvSheet(); return; }
  const d = device(ui.sheetId);
  if (!d) return;
  const k = kindOf(d);
  const s = d.state;
  const room = ui.home.rooms.find((r) => r.id === d.room);
  const readings = d.online && k.readings ? `<div class="readings">${k.readings(s).map((r) => `
    <div class="reading"><b>${esc(r.value)}<small>${esc(r.unit)}</small></b><span>${esc(r.label)}</span>${r.max ? meter(r.value, r.max) : ''}</div>`).join('')}</div>` : '';
  const power = k.hasPower ? `
    <div class="ctl"><button class="toggle big-power" data-nav data-nav-id="sheet-power" data-act="power" data-id="${esc(d.id)}" aria-pressed="${!!s.power}" ${d.online ? '' : 'disabled'}>
      <span>電源</span><span class="switch">${s.power ? 'ON' : 'OFF'}</span></button></div>` : '';
  const status = !d.online ? '離線' : (k === KINDS.vacuum || k === KINDS.vacuumMop) ? (VACUUM_STATUS[s.status] || s.status) : k.summary(s);
  $('sheet').innerHTML = `
    <div class="sheet-head">
      <span class="dev-icon">${ICONS[k.icon]}</span>
      <div><h2 class="sheet-title" id="sheet-title">${esc(d.name)}</h2>
      <p class="sheet-sub">${esc(room ? room.name : '未分配')} ・ ${esc(k.label)} ・ ${esc(status)}</p></div>
      <button class="sheet-close" data-nav data-nav-id="sheet-close" data-act="close">關閉</button>
    </div>
    ${!d.online ? '<p class="note">這台目前離線。確認電源與網路後，狀態會自動更新。</p>' : ''}
    ${readings}${power}
    ${k.controls.map((c) => renderControl(d, c)).join('')}
    ${k.note ? `<p class="note">${esc(k.note)}</p>` : ''}`;
}

function renderAll() {
  keepFocus(() => {
    renderScenes();
    renderPlan();
    renderDevices();
    if (ui.sheetId) renderSheet();
  });
}

// ---------- 操作卡 ----------
let returnFocusId = null;
function openSheet(id) {
  returnFocusId = document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.navId : null;
  ui.sheetId = id;
  renderSheet();
  $('backdrop').hidden = false;
  $('sheet').hidden = false;
  document.documentElement.style.overflow = 'hidden';
  const padRing = !!document.querySelector('.nav-focus');
  const first = $('sheet').querySelector('[data-nav]:not(:disabled):not(.sheet-close)') || $('sheet').querySelector('[data-nav]');
  if (first) { first.focus({ preventScroll: true }); if (padRing) first.classList.add('nav-focus'); }
}

function closeSheet() {
  if (!ui.sheetId) return false;
  flushPending();
  ui.sheetId = null;
  $('sheet').hidden = true;
  $('backdrop').hidden = true;
  $('sheet').innerHTML = '';
  document.documentElement.style.overflow = '';
  sfx.back();
  const padRing = !!document.querySelector('.nav-focus');
  const back = returnFocusId && document.querySelector(`[data-nav-id="${CSS.escape(returnFocusId)}"]`);
  if (back) { back.focus({ preventScroll: true }); if (padRing) back.classList.add('nav-focus'); }
  return true;
}

// 關操作卡：手指要按在遮罩上「並且」在遮罩上放開，避免滑動或截圖誤觸
let downOnBackdrop = false;
$('backdrop').addEventListener('pointerdown', () => { downOnBackdrop = true; });
$('backdrop').addEventListener('pointerup', () => { if (downOnBackdrop) closeSheet(); downOnBackdrop = false; });
document.addEventListener('pointerup', (e) => { if (e.target !== $('backdrop')) downOnBackdrop = false; });

// ---------- 送指令 ----------
async function send(id, change, el) {
  const d = device(id);
  if (el) el.classList.add('is-busy');
  try {
    const updated = await source.send(id, change);
    Object.assign(d, updated);
    sfx.done();
  } catch (e) {
    toast(e.message || '指令沒有送達，請再試一次', true);
  }
  if (el) el.classList.remove('is-busy');
  renderAll();
}

function flushPending() {
  for (const [key, p] of ui.pending) {
    clearTimeout(p.timer);
    ui.pending.delete(key);
    const [id, field] = key.split('.');
    send(id, { [field]: p.value });
  }
}

function step(id, key, delta) {
  const d = device(id);
  const c = kindOf(d).controls.find((x) => x.key === key);
  const pkey = `${id}.${key}`;
  const cur = ui.pending.get(pkey);
  const base = cur ? cur.value : d.state[key];
  const value = Math.min(c.max, Math.max(c.min, base + delta));
  if (cur) clearTimeout(cur.timer);
  const timer = setTimeout(() => {
    ui.pending.delete(pkey);
    send(id, { [key]: value }, document.querySelector('.stepper'));
  }, 650);
  ui.pending.set(pkey, { value, timer });
  renderAll();
}

async function runScene(id, el) {
  const scene = ui.home.scenes.find((s) => s.id === id);
  el.classList.add('is-busy');
  try {
    const { home, failed } = await source.runScene(id);
    ui.home.devices = home.devices;
    if (failed.length) toast(`「${scene.name}」已執行，但${failed.join('、')}`, true);
    else { toast(`「${scene.name}」已執行`); sfx.done(); }
  } catch (e) {
    toast(e.message || '場景沒有執行成功', true);
  }
  el.classList.remove('is-busy');
  renderAll();
}

document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-act]');
  if (!el || el.disabled || el.classList.contains('is-busy')) return;
  const act = el.dataset.act;
  const id = el.dataset.id || ui.sheetId;
  if (act !== 'close') sfx.select();
  if (act === 'room') { ui.room = el.dataset.id; renderAll(); return; }
  if (act === 'scene') { runScene(el.dataset.id, el); return; }
  if (act === 'open') { openSheet(id); return; }
  if (act === 'env') { openSheet(ENV_SHEET); return; }
  if (act === 'close') { closeSheet(); return; }
  if (act === 'power') { send(id, { power: !device(id).state.power }, el); return; }
  if (act === 'set') { send(id, { [el.dataset.key]: JSON.parse(el.dataset.value) }, el); return; }
  if (act === 'step') { step(id, el.dataset.key, Number(el.dataset.delta)); return; }
  if (act === 'action') {
    const change = { action: el.dataset.action };
    if (el.dataset.unit) change.unit = el.dataset.unit;
    send(id, change, el);
  }
});

// 提示音開關
const soundBtn = $('sound');
soundBtn.setAttribute('aria-pressed', String(sfx.enabled));
soundBtn.addEventListener('click', () => {
  sfx.setEnabled(!sfx.enabled);
  soundBtn.setAttribute('aria-pressed', String(sfx.enabled));
});

// ---------- 手把／鍵盤 ----------
function shoulder(dir) {
  if (ui.sheetId || !ui.home) return;
  const order = ['all', ...ui.home.rooms.map((r) => r.id)];
  const i = order.indexOf(ui.room);
  ui.room = order[(i + dir + order.length) % order.length];
  sfx.move();
  renderAll();
  const tile = document.querySelector(`[data-nav-id="room-${CSS.escape(ui.room)}"]`);
  if (tile && document.querySelector('.nav-focus')) { tile.focus({ preventScroll: true }); tile.classList.add('nav-focus'); }
}

// ---------- 轉動平面圖 ----------
// 角度存在這台裝置；拖曳、右搖桿、[ ] 鍵都只改 CSS 變數 --turn，房間與標籤跟著轉。
const TURN_STORE = 'smarthome.planTurn';
const DEFAULT_TURN = -38;
const savedTurn = localStorage.getItem(TURN_STORE);
let turn = savedTurn !== null && Number.isFinite(Number(savedTurn)) ? Number(savedTurn) : DEFAULT_TURN;
let saveTimer;

function setTurn(value, animate = false) {
  turn = value;
  $('plan').classList.toggle('is-turning', !animate);
  $('plan').style.setProperty('--turn', `${turn}deg`);
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const norm = ((Math.round(turn) % 360) + 540) % 360 - 180;
    localStorage.setItem(TURN_STORE, String(norm));
  }, 400);
}
setTurn(turn, true);

const holoView = document.querySelector('.holo-view');
let drag = null;
let swallowClick = false;
holoView.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  drag = { x: e.clientX, y: e.clientY, start: turn, id: e.pointerId, moved: false };
});
holoView.addEventListener('pointermove', (e) => {
  if (!drag || e.pointerId !== drag.id) return;
  const dx = e.clientX - drag.x;
  if (!drag.moved) {
    if (Math.abs(dx) < 8) return;
    // 上下滑比較多＝想捲頁面，不轉
    if (Math.abs(e.clientY - drag.y) > Math.abs(dx)) { drag = null; return; }
    drag.moved = true;
    holoView.setPointerCapture(e.pointerId);
    holoView.classList.add('is-dragging');
  }
  setTurn(drag.start + dx * 0.45);
});
function endDrag() {
  if (!drag) return;
  if (drag.moved) {
    swallowClick = true; // 拖完放手不要順便點到房間
    setTimeout(() => { swallowClick = false; }, 0);
    holoView.classList.remove('is-dragging');
  }
  drag = null;
}
holoView.addEventListener('pointerup', endDrag);
holoView.addEventListener('pointercancel', endDrag);
holoView.addEventListener('click', (e) => {
  if (swallowClick) { e.stopPropagation(); e.preventDefault(); swallowClick = false; }
}, true);
holoView.addEventListener('dblclick', (e) => {
  if (!e.target.closest('[data-act]')) setTurn(DEFAULT_TURN, true);
});
document.addEventListener('keydown', (e) => {
  if (ui.sheetId) return;
  if (ui.view === 'radar') {
    if (e.key === '[') radarZoom(-1);
    if (e.key === ']') radarZoom(1);
    return;
  }
  if (e.key === '[') setTurn(turn - 30, true);
  if (e.key === ']') setTurn(turn + 30, true);
});

// ---------- 雷達 ----------
const radar = createRadar({ view: $('radar-view'), plane: $('radar-plane'), canvas: $('radar-map'), tags: $('radar-tags'), source });
const TRACK_POLL_MS = source.live ? 10000 : 3000;
let track = null;
let trackTimer = null;
let trackLoading = false;
let lastSeen = {}; // 人 → 上次看到的回報時間，新位置進來響一聲

function radarZoom(d) {
  if (radar.zoomBy(d)) { sfx.move(); renderTarget(); }
}

function renderPeople() {
  const people = (track && track.people) || [];
  if (!people.length) {
    $('people').innerHTML = `<p class="devices-empty">${track ? '還沒收到任何人的位置。' : '讀取中…'}</p>`;
    return;
  }
  $('people').innerHTML = people.map((p, i) => `
    <button class="row scene person ${p.id === radar.followId ? 'is-on' : ''}" data-nav ${i === 0 ? 'data-nav-start' : ''} data-nav-id="person-${esc(p.id)}" data-act="follow" data-id="${esc(p.id)}" aria-pressed="${p.id === radar.followId}">
      <span class="code">${esc(p.tid || pad2(i + 1))}</span>
      <span class="scene-text"><b>${esc(p.name)}</b><span>${p.fromHome != null ? `離家 ${formatDist(p.fromHome)} ・ ` : ''}${ago(p.tst, track.now)}</span></span>
    </button>`).join('');
}

function renderTarget() {
  const people = (track && track.people) || [];
  const p = people.find((x) => x.id === radar.followId);
  $('target-code').textContent = `Z${radar.zoom}`;
  const zoomRow = `
    <div class="ctl"><span class="ctl-label">比例</span><div class="seg">
      <button data-nav data-nav-id="radar-out" data-act="radar-zoom" data-delta="-1">縮小</button>
      <button data-nav data-nav-id="radar-in" data-act="radar-zoom" data-delta="1">放大</button>
      <button data-nav data-nav-id="radar-center" data-act="radar-center" ${radar.detached ? '' : 'disabled'}>回到目標</button>
    </div></div>`;
  if (!p) {
    $('target-title').textContent = '目標';
    $('target').innerHTML = `${zoomRow}
      <p class="note">手機裝 OwnTracks，掃家裡電腦上的設定 QR Code（owntracks-…-qr.local.png），位置就會開始回報到這裡。</p>`;
    return;
  }
  $('target-title').textContent = p.name;
  const readings = [
    { label: '離家', value: p.fromHome != null ? formatDist(p.fromHome) : '—' },
    { label: '速度', value: p.vel != null ? `${Math.round(p.vel)} km/h` : '—' },
    { label: '電量', value: p.batt != null ? `${Math.round(p.batt)}%` : '—', max: p.batt },
    { label: '誤差', value: p.acc != null ? `±${Math.round(p.acc)} m` : '—' },
  ];
  $('target').innerHTML = `
    <div class="readings target-readings">${readings.map((r) => `
      <div class="reading"><b>${esc(r.value)}</b><span>${esc(r.label)}</span>${r.max != null ? meter(r.max, 100) : ''}</div>`).join('')}</div>
    <p class="sheet-sub">最後回報：${esc(ago(p.tst, track.now))}</p>
    ${zoomRow}
    <div class="ctl"><button class="act" data-nav data-nav-id="radar-sethome" data-act="radar-sethome" data-id="${esc(p.id)}">把這裡設為家</button></div>`;
}

// ---------- 戶外：天氣與空氣品質 ----------
const ENV_SHEET = '__env';           // 環境卡用的操作卡代號，裝置 ID 不會長這樣
const OUTDOOR_POLL_MS = 10 * 60e3;   // 家裡也只每 10 分鐘向外拿一次
let outdoor = null;
let outdoorLoading = false;
const fmt = (v, digits = 0) => (v === null || v === undefined ? '—' : Number(v).toFixed(digits));
const hhmm = (iso) => (iso ? String(iso).slice(11, 16) : '');
// 環境部的 AQI 分級：0–50 良好、51–100 普通、101 以上對敏感族群不健康起跳
const aqiLevel = (v) => (v === null || v === undefined ? '' : v <= 50 ? 'good' : v <= 100 ? 'fair' : 'bad');

function renderEnvHud() {
  const el = $('env');
  const o = outdoor;
  if (!o || (!o.now && !o.air)) { el.hidden = true; return; }
  const n = o.now;
  const t = o.today;
  const pop = o.forecast && o.forecast[0] ? o.forecast[0].pop : null;
  const a = o.air;
  el.innerHTML = `
    <span class="env-code">OUTSIDE ・ ${esc(o.place)}${o.stale ? ' ・ 舊資料' : ''}</span>
    ${n ? `<span class="env-main">
      <b class="env-temp">${fmt(n.temp, 1)}<small>°C</small></b>
      <span class="env-wx">${esc(n.weather || '')}${t && t.min !== null ? `<small>${fmt(t.min)}–${fmt(t.max)}°</small>` : ''}</span>
    </span>
    <span class="env-row"><span>濕度 ${fmt(n.humidity)}%</span>${pop !== null ? `<span>降雨 ${fmt(pop)}%</span>` : ''}</span>` : ''}
    ${a ? `<span class="env-aqi lvl-${aqiLevel(a.aqi)}"><span>AQI ${fmt(a.aqi)}</span><span>${esc(a.status)}</span></span>` : ''}`;
  el.hidden = false;
}

function renderEnvSheet() {
  const o = outdoor;
  if (!o) return;
  const n = o.now;
  const a = o.air;
  const reading = (value, unit, label, cls = '') => `<div class="reading ${cls}"><b>${esc(value)}<small>${esc(unit)}</small></b><span>${esc(label)}</span></div>`;
  $('sheet').innerHTML = `
    <div class="sheet-head">
      <div><h2 class="sheet-title" id="sheet-title">戶外 ・ ${esc(o.place)}</h2>
      <p class="sheet-sub">${n ? `${esc(n.station)}站 ${esc(hhmm(n.time))} 觀測 ・ 距家 ${fmt(n.km, 1)} km` : '沒有觀測資料'}</p></div>
      <button class="sheet-close" data-nav data-nav-id="sheet-close" data-act="close">關閉</button>
    </div>
    ${o.stale ? '<p class="note">暫時拿不到最新資料，先顯示上一份。</p>' : ''}
    ${n ? `<div class="readings env-readings">
      ${reading(fmt(n.temp, 1), '°C', n.weather || '氣溫')}
      ${reading(fmt(n.humidity), '%', '濕度')}
      ${reading(fmt(n.wind, 1), 'm/s', '風速')}
      ${o.today ? reading(`${fmt(o.today.min)}–${fmt(o.today.max)}`, '°', '24 小時內') : ''}
    </div>` : ''}
    ${o.forecast && o.forecast.length ? `<h3 class="env-sub">逐 3 小時預報</h3>
    <div class="env-forecast">${o.forecast.map((p) => `
      <div class="fc ${p.pop >= 50 ? 'is-wet' : ''}"><span class="fc-time">${esc(hhmm(p.start))}</span><b>${fmt(p.temp)}°</b><span class="fc-wx">${esc(p.weather)}</span><span class="fc-pop">${fmt(p.pop)}%</span></div>`).join('')}
    </div>` : ''}
    ${a ? `<h3 class="env-sub">空氣品質 <span class="code">${esc(a.site)}測站 ・ ${esc(hhmm(String(a.time).replace(' ', 'T')))} ・ 距家 ${fmt(a.km, 1)} km</span></h3>
    <div class="readings env-readings">
      ${reading(fmt(a.aqi), '', `AQI ${a.status}`, `aqi lvl-${aqiLevel(a.aqi)}`)}
      ${reading(fmt(a.pm25), 'μg/m³', 'PM2.5')}
      ${reading(fmt(a.pm10), 'μg/m³', 'PM10')}
      ${reading(fmt(a.o3), 'ppb', '臭氧')}
    </div>
    ${a.pollutant ? `<p class="sheet-sub">主要污染物：${esc(a.pollutant)}</p>` : ''}` : ''}
    <p class="note">資料來源：中央氣象署、環境部。家裡每 10 分鐘更新一次。</p>`;
}

async function refreshOutdoor() {
  if (outdoorLoading || document.hidden || !source.outdoor) return;
  outdoorLoading = true;
  try {
    outdoor = await source.outdoor();
    keepFocus(() => {
      renderEnvHud();
      if (ui.sheetId === ENV_SHEET) renderEnvSheet();
    });
  } catch (e) {
    // 沒設金鑰或來源暫時壞掉：有舊的就留著，沒有就不顯示
    if (!outdoor) $('env').hidden = true;
  } finally {
    outdoorLoading = false;
  }
}

function renderRadar() {
  keepFocus(() => { renderPeople(); renderTarget(); });
}

async function refreshTrack() {
  if (trackLoading || document.hidden || ui.view !== 'radar') return;
  trackLoading = true;
  try {
    track = await source.track();
    for (const p of track.people) {
      if (lastSeen[p.id] && p.tst > lastSeen[p.id]) sfx.move();
      lastSeen[p.id] = p.tst;
    }
    radar.setData(track);
    renderRadar();
  } catch (e) {
    if (!track) $('people').innerHTML = `<p class="devices-empty">${esc(e.message || '讀不到位置')}</p>`;
  } finally {
    trackLoading = false;
  }
}

function setView(view) {
  ui.view = view === 'radar' ? 'radar' : 'home';
  localStorage.setItem('smarthome.view', ui.view);
  $('app').dataset.view = ui.view;
  document.querySelectorAll('.view-tab').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.id === ui.view)));
  clearInterval(trackTimer);
  if (ui.view === 'radar') {
    radar.start();
    renderRadar();
    refreshTrack();
    trackTimer = setInterval(refreshTrack, TRACK_POLL_MS);
  } else {
    radar.stop();
  }
}

function cyclePerson(dir) {
  const people = (track && track.people) || [];
  if (!people.length) return;
  const i = people.findIndex((p) => p.id === radar.followId);
  radar.follow(people[(i + dir + people.length) % people.length].id);
  sfx.move();
  renderRadar();
}

document.addEventListener('click', async (e) => {
  const el = e.target.closest('[data-act]');
  if (!el || el.disabled || el.classList.contains('is-busy')) return;
  const act = el.dataset.act;
  if (act === 'view') { setView(el.dataset.id); return; }
  if (act === 'follow') { radar.follow(el.dataset.id); renderRadar(); return; }
  if (act === 'radar-zoom') { radarZoom(Number(el.dataset.delta)); return; }
  if (act === 'radar-center') { radar.recenter(); renderRadar(); return; }
  if (act === 'radar-sethome') {
    el.classList.add('is-busy');
    try {
      await source.setHome(el.dataset.id);
      toast('已把目前位置設為家');
      await refreshTrack();
    } catch (err) {
      toast(err.message || '沒有設定成功', true);
    }
    el.classList.remove('is-busy');
  }
});
// 拖過地圖後「回到目標」要能按
$('radar-view').addEventListener('pointerup', () => setTimeout(renderRadar, 0));

let zoomAcc = 0; // 右搖桿／扳機在雷達頁是縮放：累積到一定量才跳一級
setupNav({
  scope: () => (ui.sheetId ? $('sheet') : $('app')),
  onBack: () => {
    if (closeSheet()) return;
    if (ui.view === 'radar') {
      if (radar.detached) { radar.recenter(); renderRadar(); sfx.back(); } else { setView('home'); sfx.back(); }
      return;
    }
    if (ui.room !== 'all') { ui.room = 'all'; sfx.back(); renderAll(); }
  },
  onShoulder: (d) => (ui.view === 'radar' ? cyclePerson(d) : shoulder(d)),
  onMove: () => sfx.move(),
  onTurn: (deg) => {
    if (ui.sheetId) return;
    if (ui.view !== 'radar') { setTurn(turn + deg); return; }
    zoomAcc += deg;
    if (Math.abs(zoomAcc) > 45) { radarZoom(zoomAcc > 0 ? 1 : -1); zoomAcc = 0; }
  },
  onTurnReset: () => {
    if (ui.sheetId) return;
    if (ui.view === 'radar') { radar.recenter(); renderRadar(); } else setTurn(DEFAULT_TURN, true);
  },
  onView: () => { if (!ui.sheetId) { setView(ui.view === 'radar' ? 'home' : 'radar'); sfx.select(); } },
  hintEl: $('pad-hint'),
});

// ---------- 開始與輪詢 ----------
function showProblem(msg) {
  $('devices').innerHTML = `<p class="devices-empty">${esc(msg)}</p>`;
}

let loading = false;
async function refresh() {
  if (loading || document.hidden) return;
  if (ui.pending.size || document.querySelector('.is-busy')) return; // 正在操作就不要蓋掉畫面
  loading = true;
  try {
    const home = await source.load();
    ui.home = home;
    setLink(source.live ? 'ok' : 'demo', source.live ? '已連到家裡' : '示範資料');
    renderAll();
  } catch (e) {
    // 失敗就留著上一屏，只換狀態燈
    if (e.status === 401) setLink('down', '入口鑰匙不對');
    else setLink('down', '連不到家裡');
    if (!ui.home) {
      showProblem(e.status === 401
        ? '入口鑰匙不對。請用家裡給的連結重新打開。'
        : '連不到家裡。電腦可能關機，或連線正在重開，稍後會自動再試。');
    }
  } finally {
    loading = false;
  }
}

async function start() {
  renderDate();
  setInterval(renderDate, 30000);
  setLink('', source.live ? '連線中' : '示範資料');
  await refresh();
  // 開機：先讓畫面以倒下的姿勢算好樣式，再立起來。
  // 用計時器不用 requestAnimationFrame：分頁在背景時後者不會跑，畫面會一直倒著。
  getComputedStyle($('plan')).transform;
  setTimeout(() => $('app').classList.remove('is-booting'), 60);
  setView(localStorage.getItem('smarthome.view') || 'home');
  refreshOutdoor();
  setInterval(refreshOutdoor, OUTDOOR_POLL_MS);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshOutdoor(); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshTrack(); });
  if (source.live) {
    setInterval(refresh, POLL_MS);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
  }
}
start();
