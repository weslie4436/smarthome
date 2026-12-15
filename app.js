import { KINDS, VACUUM_STATUS, LAUNDRY_STATE } from './home-model.js?v=2';
import { ICONS } from './icons.js?v=2';
import { setupNav } from './nav.js?v=2';
import { createMockHome } from './mock-home.js?v=2';
import { createVaultHome } from './vault-home.js?v=2';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const enc = (v) => esc(JSON.stringify(v));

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
function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2600);
}

function setLink(state, text) {
  $('link').dataset.state = state;
  $('link-text').textContent = text;
}

function renderDate() {
  const d = new Date();
  const wk = '日一二三四五六'[d.getDay()];
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  $('date').textContent = `${d.getMonth() + 1}/${d.getDate()} 週${wk} ${hh}:${mm}`;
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
  $('scenes').innerHTML = ui.home.scenes.map((s) => `
    <button class="scene" data-nav data-nav-id="scene-${esc(s.id)}" data-act="scene" data-id="${esc(s.id)}">
      <b>${esc(s.name)}</b><span>${esc(s.detail)}</span>
    </button>`).join('');
}

function roomDots(roomId) {
  const devs = ui.home.devices.filter((d) => roomId === 'all' || d.room === roomId);
  return devs.map((d) => {
    const cls = !d.online ? 'offline' : isAlert(d) ? 'alert' : isRunning(d) ? 'on' : '';
    return `<i class="dot ${cls}" title="${esc(d.name)}"></i>`;
  }).join('');
}

function renderPlan() {
  const rooms = ui.home.rooms.map((r) => {
    const c = r.climate;
    const climate = c
      ? `<span class="room-climate"><span class="room-temp">${c.temp.toFixed(1)}<small>°</small></span><span class="room-hum">${c.humidity}%</span></span>`
      : `<span class="room-nosensor">${esc(r.climateNote || '沒有感測器')}</span>`;
    return `
      <button class="room ${r.size === 'wide' ? 'wide' : ''}" data-nav data-nav-id="room-${esc(r.id)}" data-act="room" data-id="${esc(r.id)}" aria-pressed="${ui.room === r.id}">
        <span class="room-name">${esc(r.name)}</span>
        ${climate}
        <span class="room-dots">${roomDots(r.id)}</span>
      </button>`;
  }).join('');
  const running = ui.home.devices.filter(isRunning).length;
  const all = `
    <button class="room room-all" data-nav data-nav-id="room-all" data-act="room" data-id="all" aria-pressed="${ui.room === 'all'}">
      <span class="room-name">全家</span>
      <span class="room-climate"><span class="room-temp">${running}<small>台</small></span><span class="room-hum">運轉中</span></span>
      <span class="room-dots">${roomDots('all')}</span>
    </button>`;
  $('plan').innerHTML = rooms + all;
}

function renderDevices() {
  const list = ui.home.devices.filter((d) => ui.room === 'all' || d.room === ui.room);
  const room = ui.home.rooms.find((r) => r.id === ui.room);
  $('devices-title').textContent = room ? `${room.name}的裝置` : '全部裝置';
  if (!list.length) {
    $('devices').innerHTML = '<p class="devices-empty">這個房間還沒有裝置。</p>';
    return;
  }
  $('devices').innerHTML = list.map((d) => {
    const k = kindOf(d);
    const s = d.state;
    const sum = d.online ? k.summary(s) : '離線';
    const cls = [!d.online && 'is-offline', isRunning(d) && 'is-running', isAlert(d) && 'is-alert'].filter(Boolean).join(' ');
    const power = k.hasPower ? `
      <button class="dev-power" data-nav data-nav-id="power-${esc(d.id)}" data-act="power" data-id="${esc(d.id)}" aria-pressed="${!!s.power}" aria-label="${esc(d.name)}電源" ${d.online ? '' : 'disabled'}>
        <span class="power-pill"></span>
      </button>` : '';
    return `
      <article class="dev ${cls}" data-dev="${esc(d.id)}">
        <button class="dev-main" data-nav data-nav-id="open-${esc(d.id)}" data-act="open" data-id="${esc(d.id)}">
          <span class="dev-icon">${ICONS[k.icon]}</span>
          <span class="dev-text"><span class="dev-name">${esc(d.name)}</span><span class="dev-sum">${esc(sum)}</span></span>
        </button>
        ${power}
      </article>`;
  }).join('');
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
      <span class="power-pill"></span>${esc(c.label)}</button></div>`;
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
  const d = device(ui.sheetId);
  if (!d) return;
  const k = kindOf(d);
  const s = d.state;
  const room = ui.home.rooms.find((r) => r.id === d.room);
  const readings = d.online && k.readings ? `<div class="readings">${k.readings(s).map((r) => `
    <div class="reading"><b>${esc(r.value)}<small>${esc(r.unit)}</small></b><span>${esc(r.label)}</span></div>`).join('')}</div>` : '';
  const power = k.hasPower ? `
    <div class="ctl"><button class="toggle big-power" data-nav data-nav-id="sheet-power" data-act="power" data-id="${esc(d.id)}" aria-pressed="${!!s.power}" ${d.online ? '' : 'disabled'}>
      <span>電源${s.power ? '已開啟' : '已關閉'}</span><span class="power-pill"></span></button></div>` : '';
  const status = !d.online ? '離線' : (k === KINDS.vacuum || k === KINDS.vacuumMop) ? (VACUUM_STATUS[s.status] || s.status) : k.summary(s);
  $('sheet').innerHTML = `
    <div class="sheet-head">
      <span class="dev-icon">${ICONS[k.icon]}</span>
      <div><h2 class="sheet-title" id="sheet-title">${esc(d.name)}</h2>
      <p class="sheet-sub">${esc(room ? room.name : '')} ・ ${esc(k.label)} ・ ${esc(status)}</p></div>
      <button class="sheet-close" data-nav data-nav-id="sheet-close" data-act="close">關閉</button>
    </div>
    ${!d.online ? '<p class="note">這台目前離線。確認電源與 Wi-Fi 後，狀態會自動更新。</p>' : ''}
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
  } catch (e) {
    toast(e.message || '指令沒有送達，請再試一次');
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
    toast(failed.length ? `「${scene.name}」已執行，但${failed.join('、')}` : `「${scene.name}」已執行`);
  } catch (e) {
    toast(e.message || '場景沒有執行成功');
  }
  el.classList.remove('is-busy');
  renderAll();
}

document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-act]');
  if (!el || el.disabled || el.classList.contains('is-busy')) return;
  const act = el.dataset.act;
  const id = el.dataset.id || ui.sheetId;
  if (act === 'room') { ui.room = el.dataset.id; renderAll(); return; }
  if (act === 'scene') { runScene(el.dataset.id, el); return; }
  if (act === 'open') { openSheet(id); return; }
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

// ---------- 手把／鍵盤 ----------
function shoulder(dir) {
  if (ui.sheetId) return;
  const order = ['all', ...ui.home.rooms.map((r) => r.id)];
  const i = order.indexOf(ui.room);
  ui.room = order[(i + dir + order.length) % order.length];
  renderAll();
  const tile = document.querySelector(`[data-nav-id="room-${CSS.escape(ui.room)}"]`);
  if (tile && document.querySelector('.nav-focus')) { tile.focus({ preventScroll: true }); tile.classList.add('nav-focus'); }
}

setupNav({
  scope: () => (ui.sheetId ? $('sheet') : document.querySelector('.app')),
  onBack: () => { if (!closeSheet() && ui.room !== 'all') { ui.room = 'all'; renderAll(); } },
  onShoulder: shoulder,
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
  if (source.live) {
    setInterval(refresh, POLL_MS);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
  }
}
start();
