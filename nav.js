// 方向鍵／搖桿操作：在畫面上的可操作元件之間，往按的方向找最近的一個。
// 鍵盤：方向鍵移動、Enter 確認、Esc 返回、Q／E 換房間。
// 手把（標準配置）：十字鍵或左搖桿移動、確認鍵、返回鍵、L1／R1 換房間、Select 對調確認與返回。

const DIRS = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] };
const PAD_KEY = 'smarthome.padConfirm';

export function setupNav({ scope, onBack, onShoulder, onMove = () => {}, onTurn = () => {}, onTurnReset = () => {}, onView = () => {}, hintEl }) {
  let usingPad = false;

  function candidates() {
    const root = scope();
    return [...root.querySelectorAll('[data-nav]')].filter((el) => {
      if (el.disabled) return false;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    });
  }

  // 斜放的立體元件（data-nav-point）外框很大又互相重疊，改用中心點當作它的位置
  function navRect(el) {
    const r = el.getBoundingClientRect();
    if (!el.hasAttribute('data-nav-point')) return r;
    const x = r.left + r.width / 2;
    const y = r.top + r.height / 2;
    return { left: x, right: x, top: y, bottom: y, width: 0, height: 0 };
  }

  function scroller(el) {
    for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
      const s = getComputedStyle(p);
      if (/(auto|scroll)/.test(s.overflowY + s.overflowX)) return p;
    }
    return null;
  }

  // 捲動清單裡、目前被捲到看不見的項目，只能從同一個清單裡走過去（避免從別欄跳進看不見的地方）
  function reachable(el, cur) {
    const box = scroller(el);
    if (!box || box === scroller(cur)) return true;
    const r = el.getBoundingClientRect();
    const b = box.getBoundingClientRect();
    return r.bottom > b.top + 4 && r.top < b.bottom - 4 && r.right > b.left + 4 && r.left < b.right - 4;
  }

  function focusEl(el, fromPad) {
    document.querySelectorAll('.nav-focus').forEach((x) => x.classList.remove('nav-focus'));
    el.focus({ preventScroll: true });
    if (fromPad) el.classList.add('nav-focus');
    el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  function move(dir, fromPad) {
    const list = candidates();
    if (!list.length) return;
    const cur = list.includes(document.activeElement) ? document.activeElement : null;
    if (!cur) { focusEl(list.find((el) => el.hasAttribute('data-nav-start')) || list[0], fromPad); onMove(); return; }
    const [dx, dy] = DIRS[dir];
    const a = navRect(cur);
    const ax = a.left + a.width / 2;
    const ay = a.top + a.height / 2;
    let best = null;
    let bestScore = Infinity;
    for (const el of list) {
      if (el === cur || !reachable(el, cur)) continue;
      const b = navRect(el);
      // 用邊緣判斷「在那個方向」，避免大小不同的元件互相跳不到
      const bx = b.left + b.width / 2;
      const by = b.top + b.height / 2;
      // 外框稍微重疊（斜放的面板會把較近的一端畫大）時，中心點明顯超過也算
      const half = dx ? Math.min(a.width, b.width) / 2 : Math.min(a.height, b.height) / 2;
      const pass = dx > 0 ? bx - ax : dx < 0 ? ax - bx : dy > 0 ? by - ay : ay - by;
      const edge = dx > 0 ? b.left >= a.right - 4 : dx < 0 ? b.right <= a.left + 4 : dy > 0 ? b.top >= a.bottom - 4 : b.bottom <= a.top + 4;
      const ahead = edge || (half > 0 && pass > half);
      if (!ahead) continue;
      const main = dx ? Math.abs(bx - ax) : Math.abs(by - ay);
      // 橫移時看垂直有沒有重疊，有重疊就不罰
      const overlap = dx ? Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)) : Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left));
      const side = overlap > 0 ? 0 : (dx ? Math.abs(by - ay) : Math.abs(bx - ax));
      const score = main + side * 2.5;
      if (score < bestScore) { bestScore = score; best = el; }
    }
    if (best) { focusEl(best, fromPad); onMove(); }
  }

  function activate() {
    const el = document.activeElement;
    if (el && el.matches('[data-nav]')) el.click();
  }

  // ---------- 鍵盤 ----------
  document.addEventListener('keydown', (e) => {
    const map = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' };
    if (map[e.key]) { e.preventDefault(); move(map[e.key], false); return; }
    if (e.key === 'Escape' || e.key === 'Backspace') { e.preventDefault(); onBack(); return; }
    if (e.key === 'q' || e.key === 'Q' || e.key === 'PageUp') { onShoulder(-1); return; }
    if (e.key === 'e' || e.key === 'E' || e.key === 'PageDown') { onShoulder(1); return; }
    if (e.key === 'm' || e.key === 'M') onView(); // 居家／雷達切換
  });

  // 手指或滑鼠一碰，就收掉手把的焦點框
  document.addEventListener('pointerdown', () => {
    document.querySelectorAll('.nav-focus').forEach((x) => x.classList.remove('nav-focus'));
  }, { passive: true });

  // ---------- 手把 ----------
  let confirmBtn = localStorage.getItem(PAD_KEY) === 'right' ? 1 : 0;
  const prev = {};
  const held = { dir: null, since: 0, last: 0 };
  let lastPoll = 0;

  function renderHint() {
    if (!usingPad) { hintEl.hidden = true; return; }
    const ok = confirmBtn === 0 ? '下' : '右';
    const back = confirmBtn === 0 ? '右' : '下';
    hintEl.innerHTML = `<span><kbd>${ok}</kbd>確認</span><span><kbd>${back}</kbd>返回</span><span><kbd>L/R</kbd>換房間</span><span><kbd>右搖桿</kbd>轉動／縮放</span><span><kbd>Start</kbd>居家／雷達</span><span><kbd>Select</kbd>對調</span>`;
    hintEl.hidden = false;
  }

  function pressed(gp, i) { return !!(gp.buttons[i] && gp.buttons[i].pressed); }

  function poll(t) {
    const pads = navigator.getGamepads ? [...navigator.getGamepads()].filter(Boolean) : [];
    for (const gp of pads) {
      const edge = (i) => { const p = pressed(gp, i); const was = prev[i]; prev[i] = p; return p && !was; };
      if (edge(confirmBtn)) activate();
      if (edge(confirmBtn === 0 ? 1 : 0)) onBack();
      if (edge(4)) onShoulder(-1);
      if (edge(5)) onShoulder(1);
      if (edge(9)) onView();      // Start：居家／雷達切換
      if (edge(11)) onTurnReset(); // 按下右搖桿：回到預設角度
      // 右搖桿左右或 L2／R2 扳機：連續轉動平面圖
      const dt = Math.min(50, lastPoll ? t - lastPoll : 16);
      const rx = gp.axes[2] || 0;
      let spin = Math.abs(rx) > 0.25 ? rx : 0;
      spin += ((gp.buttons[7] && gp.buttons[7].value) || 0) - ((gp.buttons[6] && gp.buttons[6].value) || 0);
      if (spin) onTurn(spin * dt * 0.15);
      if (edge(8)) {
        confirmBtn = confirmBtn === 0 ? 1 : 0;
        localStorage.setItem(PAD_KEY, confirmBtn === 0 ? 'bottom' : 'right');
        renderHint();
      }
      const ax = gp.axes[0] || 0;
      const ay = gp.axes[1] || 0;
      let dir = null;
      if (pressed(gp, 12) || ay < -0.6) dir = 'up';
      else if (pressed(gp, 13) || ay > 0.6) dir = 'down';
      else if (pressed(gp, 14) || ax < -0.6) dir = 'left';
      else if (pressed(gp, 15) || ax > 0.6) dir = 'right';
      if (dir !== held.dir) {
        held.dir = dir; held.since = t; held.last = t;
        if (dir) move(dir, true);
      } else if (dir && t - held.since > 380 && t - held.last > 110) {
        held.last = t;
        move(dir, true);
      }
      break; // 只看第一支手把
    }
    lastPoll = t;
    if (usingPad) requestAnimationFrame(poll);
  }

  window.addEventListener('gamepadconnected', () => {
    if (usingPad) return;
    usingPad = true;
    renderHint();
    requestAnimationFrame(poll);
  });
  window.addEventListener('gamepaddisconnected', () => {
    const left = navigator.getGamepads ? [...navigator.getGamepads()].filter(Boolean) : [];
    if (!left.length) { usingPad = false; renderHint(); }
  });

  return { focusFirst: () => { const l = candidates(); if (l[0]) focusEl(l[0], usingPad); } };
}
