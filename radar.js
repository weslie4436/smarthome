// 雷達：以追蹤對象為中心、往後倒的全息地圖。
// 地圖圖塊向資料來源要（家裡服務會代拿並快取），拿到後染成全息青色；
// 環圈、足跡、人與家的標記畫在同一張畫布，名牌用 HTML 浮在上方並轉回正面。

const TILE = 256;
const TILT = 50; // 與 CSS .radar-plane 的 rotateX 相同
const MIN_Z = 5;
const MAX_Z = 18;
const RINGS = [20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000, 50000, 100000, 200000];
const MAX_PARALLEL = 6;

export function formatDist(m) {
  if (m == null || !Number.isFinite(m)) return '—';
  if (m < 1000) return `${Math.round(m)} m`;
  return `${(m / 1000).toFixed(m < 10000 ? 1 : 0)} km`;
}

export function ago(tst, now = Date.now() / 1000) {
  const s = Math.max(0, now - tst);
  if (s < 60) return '剛剛';
  if (s < 3600) return `${Math.floor(s / 60)} 分鐘前`;
  if (s < 86400) return `${Math.floor(s / 3600)} 小時前`;
  return `${Math.floor(s / 86400)} 天前`;
}

export function distanceM(aLat, aLon, bLat, bLon) {
  const r = 6371000;
  const p1 = (aLat * Math.PI) / 180;
  const p2 = (bLat * Math.PI) / 180;
  const dp = p2 - p1;
  const dl = ((bLon - aLon) * Math.PI) / 180;
  const h = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  return 2 * r * Math.asin(Math.sqrt(h));
}

// 經緯度 → 該縮放層級的世界像素（Web Mercator）
function project(lat, lon, z) {
  const n = TILE * 2 ** z;
  const s = Math.sin((Math.max(-85, Math.min(85, lat)) * Math.PI) / 180);
  return { x: ((lon + 180) / 360) * n, y: (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n };
}
function unproject(x, y, z) {
  const n = TILE * 2 ** z;
  const lon = (x / n) * 360 - 180;
  const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n))) * 180) / Math.PI;
  return { lat, lon };
}

// 淺色底圖 → 全息青：跟底色（米白）差越多越亮。
// 比底色暗的（文字、建築邊、路的外框、水）與比底色白的（路面）都會發光，底色變成虛空。
const BG_L = 0.935;
function tint(bitmap) {
  const c = document.createElement('canvas');
  c.width = TILE;
  c.height = TILE;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(bitmap, 0, 0, TILE, TILE);
  try {
    const img = g.getImageData(0, 0, TILE, TILE);
    const d = img.data;
    for (let i = 0; i < d.length; i += 4) {
      const l = (d[i] * 0.3 + d[i + 1] * 0.59 + d[i + 2] * 0.11) / 255;
      const darker = (BG_L - l) * 1.9;
      const whiter = (l - BG_L - 0.02) * 9;
      const v = Math.pow(Math.min(1, Math.max(0, darker, whiter)), 0.75);
      d[i] = 7 + v * 136;
      d[i + 1] = 11 + v * 219;
      d[i + 2] = 12 + v * 212;
    }
    g.putImageData(img, 0, 0);
  } catch {
    // 拿不到像素（跨網域）就用原圖
  }
  return c;
}

export function createRadar({ view, plane, canvas, tags, source }) {
  const ctx = canvas.getContext('2d');
  const tiles = new Map(); // "z/x/y" → canvas | 'loading' | { failedAt }
  const queue = [];
  let active = 0;

  const st = {
    data: { home: null, people: [] },
    followId: localStorage.getItem('smarthome.radarFollow') || null,
    zoom: Number(localStorage.getItem('smarthome.radarZoom')) || 16,
    center: null,        // 目前畫面中心（經緯度）
    target: null,        // 要滑過去的中心
    detached: false,     // 使用者拖過地圖，暫時不跟隨
    size: 300,
    running: false,
    frame: 0,
  };

  // ---------- 圖塊 ----------
  function pump() {
    while (active < MAX_PARALLEL && queue.length) {
      const [key, z, x, y] = queue.shift();
      if (!st.running || z !== st.zoom) { tiles.delete(key); continue; }
      active++;
      source.tile(z, x, y)
        .then((blob) => createImageBitmap(blob))
        .then((bmp) => { tiles.set(key, tint(bmp)); bmp.close && bmp.close(); })
        .catch(() => tiles.set(key, { failedAt: Date.now() }))
        .finally(() => { active--; pump(); requestRender(); });
    }
  }
  function getTile(z, x, y) {
    const key = `${z}/${x}/${y}`;
    const t = tiles.get(key);
    if (t instanceof HTMLCanvasElement) return t;
    if (t === 'loading') return null;
    if (t && Date.now() - t.failedAt < 30000) return null;
    tiles.set(key, 'loading');
    queue.push([key, z, x, y]);
    pump();
    return null;
  }
  // 圖塊快取不要無限長
  function trimTiles() {
    if (tiles.size < 400) return;
    for (const key of [...tiles.keys()].slice(0, tiles.size - 300)) tiles.delete(key);
  }

  // ---------- 尺寸 ----------
  function resize() {
    const w = view.clientWidth;
    const h = view.clientHeight;
    if (!w || !h) return;
    // 平面往後倒 TILT 度，高度只剩 cos 倍，所以盤面可以比可用高度大
    const size = Math.floor(Math.max(160, Math.min(w * 0.94, (h / Math.cos((TILT * Math.PI) / 180)) * 0.86, 900)));
    st.size = size;
    plane.style.width = `${size}px`;
    plane.style.height = `${size}px`;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(size * dpr);
    canvas.height = Math.round(size * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    requestRender();
  }
  const ro = new ResizeObserver(resize);
  ro.observe(view);

  // ---------- 資料 ----------
  function followed() {
    const people = st.data.people || [];
    return people.find((p) => p.id === st.followId) || null;
  }
  function wantedCenter() {
    const p = followed();
    if (p) return { lat: p.lat, lon: p.lon };
    if (st.data.home) return { ...st.data.home };
    const first = (st.data.people || [])[0];
    return first ? { lat: first.lat, lon: first.lon } : null;
  }
  function setData(data) {
    st.data = data || { home: null, people: [] };
    const people = st.data.people || [];
    if (st.followId && !people.some((p) => p.id === st.followId)) st.followId = null;
    if (!st.followId && people.length) st.followId = people[0].id;
    if (!st.detached) {
      st.target = wantedCenter();
      if (!st.center) st.center = st.target;
    }
    requestRender();
  }

  // ---------- 畫 ----------
  let pending = false;
  function requestRender() {
    if (pending || !st.running) return;
    pending = true;
    requestAnimationFrame(() => { pending = false; render(); });
  }

  function ringStep(mpp, half) {
    const want = (half * mpp) / 4;
    return RINGS.find((r) => r >= want) || RINGS[RINGS.length - 1];
  }

  function drawMarker(x, y, color, kind, heading) {
    ctx.save();
    ctx.translate(x, y);
    ctx.shadowColor = color;
    ctx.shadowBlur = 10;
    ctx.fillStyle = color;
    ctx.strokeStyle = color;
    if (kind === 'home') {
      ctx.lineWidth = 2;
      ctx.strokeRect(-8, -8, 16, 16);
      ctx.fillRect(-3, -3, 6, 6);
    } else {
      ctx.rotate(((heading ?? 0) * Math.PI) / 180);
      ctx.beginPath();
      ctx.moveTo(0, -11);
      ctx.lineTo(8, 8);
      ctx.lineTo(0, 4);
      ctx.lineTo(-8, 8);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }

  function render() {
    const size = st.size;
    const half = size / 2;
    const z = st.zoom;
    st.frame++;

    // 中心滑向目標，不要瞬移
    let moving = false;
    if (st.target && st.center) {
      const dLat = st.target.lat - st.center.lat;
      const dLon = st.target.lon - st.center.lon;
      if (Math.abs(dLat) + Math.abs(dLon) > 1e-7) {
        st.center = { lat: st.center.lat + dLat * 0.18, lon: st.center.lon + dLon * 0.18 };
        moving = true;
      } else {
        st.center = st.target;
      }
    }

    ctx.clearRect(0, 0, size, size);
    ctx.save();
    ctx.beginPath();
    ctx.arc(half, half, half - 1, 0, Math.PI * 2);
    ctx.clip();
    ctx.fillStyle = '#070B0C';
    ctx.fillRect(0, 0, size, size);

    const c = st.center;
    const tagItems = [];
    if (c) {
      const cp = project(c.lat, c.lon, z);
      const ox = cp.x - half;
      const oy = cp.y - half;
      const n = 2 ** z;
      // 底圖
      const x0 = Math.floor(ox / TILE);
      const y0 = Math.floor(oy / TILE);
      const x1 = Math.floor((ox + size) / TILE);
      const y1 = Math.floor((oy + size) / TILE);
      ctx.globalAlpha = 0.62; // 底圖退後一層，讓環圈、足跡、標記站在前面
      for (let ty = y0; ty <= y1; ty++) {
        if (ty < 0 || ty >= n) continue;
        for (let tx = x0; tx <= x1; tx++) {
          const img = getTile(z, ((tx % n) + n) % n, ty);
          if (img) ctx.drawImage(img, tx * TILE - ox, ty * TILE - oy, TILE, TILE);
        }
      }
      ctx.globalAlpha = 1;
      trimTiles();

      const toLocal = (lat, lon) => { const p = project(lat, lon, z); return { x: p.x - ox, y: p.y - oy }; };
      const mpp = (156543.03392 * Math.cos((c.lat * Math.PI) / 180)) / n;

      // 環圈與距離
      const step = ringStep(mpp, half);
      const stepPx = step / mpp;
      ctx.strokeStyle = 'rgba(143, 230, 224, 0.28)';
      ctx.fillStyle = 'rgba(143, 230, 224, 0.75)';
      ctx.lineWidth = 1;
      ctx.font = '11px "Share Tech Mono", monospace';
      ctx.textAlign = 'left';
      for (let k = 1; k * stepPx < half; k++) {
        ctx.beginPath();
        ctx.arc(half, half, k * stepPx, 0, Math.PI * 2);
        ctx.stroke();
        ctx.fillText(formatDist(step * k), half + 4, half - k * stepPx - 3);
      }
      ctx.beginPath();
      ctx.moveTo(half, 0); ctx.lineTo(half, size);
      ctx.moveTo(0, half); ctx.lineTo(size, half);
      ctx.strokeStyle = 'rgba(143, 230, 224, 0.16)';
      ctx.stroke();

      // 足跡
      for (const p of st.data.people || []) {
        const trail = p.trail || [];
        if (trail.length < 2) continue;
        ctx.beginPath();
        trail.forEach(([lat, lon], i) => {
          const q = toLocal(lat, lon);
          if (i) ctx.lineTo(q.x, q.y); else ctx.moveTo(q.x, q.y);
        });
        ctx.strokeStyle = p.id === st.followId ? 'rgba(240, 164, 58, 0.75)' : 'rgba(143, 230, 224, 0.5)';
        ctx.lineWidth = 2;
        ctx.setLineDash([4, 4]);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      // 標記：在盤內就畫點＋名牌；在盤外就沿邊緣畫箭頭指過去
      const marks = [];
      const rimLabels = []; // 盤外標記的文字位置，同方向的往內疊開
      if (st.data.home) marks.push({ id: 'home', label: '家', ...st.data.home, kind: 'home', color: '#8FE6E0' });
      for (const p of st.data.people || []) {
        const on = p.id === st.followId;
        marks.push({ id: p.id, label: p.name, lat: p.lat, lon: p.lon, acc: p.acc, cog: p.cog, kind: 'person', color: on ? '#F0A43A' : '#EAFBF8', on });
      }
      for (const m of marks) {
        const q = toLocal(m.lat, m.lon);
        const dx = q.x - half;
        const dy = q.y - half;
        const r = Math.hypot(dx, dy);
        if (r < half - 18) {
          if (m.acc && m.acc / mpp > 6) {
            ctx.beginPath();
            ctx.arc(q.x, q.y, m.acc / mpp, 0, Math.PI * 2);
            ctx.fillStyle = m.on ? 'rgba(240, 164, 58, 0.10)' : 'rgba(143, 230, 224, 0.08)';
            ctx.fill();
          }
          drawMarker(q.x, q.y, m.color, m.kind, m.cog);
          tagItems.push({ ...m, x: q.x, y: q.y, dist: c ? distanceM(c.lat, c.lon, m.lat, m.lon) : null });
        } else {
          const a = Math.atan2(dy, dx);
          const rx = half + Math.cos(a) * (half - 14);
          const ry = half + Math.sin(a) * (half - 14);
          ctx.save();
          ctx.translate(rx, ry);
          ctx.rotate(a + Math.PI / 2);
          ctx.fillStyle = m.color;
          ctx.beginPath();
          ctx.moveTo(0, -8); ctx.lineTo(7, 6); ctx.lineTo(-7, 6); ctx.closePath();
          ctx.fill();
          ctx.restore();
          let inset = 40;
          let tx = half + Math.cos(a) * (half - inset);
          let ty = half + Math.sin(a) * (half - inset);
          while (rimLabels.some(([x, y]) => Math.abs(x - tx) < 70 && Math.abs(y - ty) < 16) && inset < half) {
            inset += 16;
            tx = half + Math.cos(a) * (half - inset);
            ty = half + Math.sin(a) * (half - inset);
          }
          rimLabels.push([tx, ty]);
          ctx.font = '12px "Saira Condensed", sans-serif';
          ctx.textAlign = 'center';
          ctx.fillStyle = m.color;
          ctx.fillText(`${m.label} ${formatDist(distanceM(c.lat, c.lon, m.lat, m.lon))}`, tx, ty + 4);
        }
      }
    } else {
      // 還沒有任何位置：只畫環
      ctx.strokeStyle = 'rgba(143, 230, 224, 0.25)';
      for (let k = 1; k <= 4; k++) { ctx.beginPath(); ctx.arc(half, half, (half / 4) * k - 1, 0, Math.PI * 2); ctx.stroke(); }
    }
    ctx.restore();

    // 外框與北方
    ctx.beginPath();
    ctx.arc(half, half, half - 1, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(143, 230, 224, 0.8)';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = '#8FE6E0';
    ctx.font = '13px "Share Tech Mono", monospace';
    ctx.textAlign = 'center';
    ctx.fillText('N', half, 16);

    renderTags(tagItems);
    if (moving) requestRender();
  }

  // 名牌：每個標記一個，浮在平面上方、轉回正面
  function renderTags(items) {
    const keep = new Set();
    for (const it of items) {
      keep.add(it.id);
      let el = tags.querySelector(`[data-tag="${CSS.escape(it.id)}"]`);
      if (!el) {
        el = document.createElement('div');
        el.className = 'radar-tag';
        el.dataset.tag = it.id;
        el.innerHTML = '<i class="radar-stem"></i><span class="radar-label"><b></b><small></small></span>';
        tags.appendChild(el);
      }
      el.classList.toggle('is-on', !!it.on);
      el.classList.toggle('is-home', it.kind === 'home');
      el.style.left = `${it.x}px`;
      el.style.top = `${it.y}px`;
      el.querySelector('b').textContent = it.label;
      el.querySelector('small').textContent = it.on ? '' : formatDist(it.dist);
    }
    for (const el of [...tags.children]) if (!keep.has(el.dataset.tag)) el.remove();
  }

  // ---------- 拖曳平移、滾輪縮放 ----------
  let drag = null;
  view.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || !st.center) return;
    drag = { x: e.clientX, y: e.clientY, id: e.pointerId, moved: false, start: project(st.center.lat, st.center.lon, st.zoom) };
  });
  view.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.x;
    const dy = e.clientY - drag.y;
    if (!drag.moved) {
      if (Math.hypot(dx, dy) < 6) return;
      drag.moved = true;
      view.setPointerCapture(e.pointerId);
      view.classList.add('is-dragging');
    }
    // 平面往後倒，畫面上的上下移動在地圖上要放大 1/cos 倍
    const k = st.size / plane.getBoundingClientRect().width || 1;
    const p = unproject(drag.start.x - dx * k, drag.start.y - (dy * k) / Math.cos((TILT * Math.PI) / 180), st.zoom);
    st.center = p;
    st.target = p;
    st.detached = true;
    requestRender();
  });
  const endDrag = () => { if (drag && drag.moved) view.classList.remove('is-dragging'); drag = null; };
  view.addEventListener('pointerup', endDrag);
  view.addEventListener('pointercancel', endDrag);
  view.addEventListener('wheel', (e) => { e.preventDefault(); zoomBy(e.deltaY < 0 ? 1 : -1); }, { passive: false });

  // ---------- 對外 ----------
  function zoomBy(d) {
    const z = Math.max(MIN_Z, Math.min(MAX_Z, st.zoom + d));
    if (z === st.zoom) return false;
    st.zoom = z;
    localStorage.setItem('smarthome.radarZoom', String(z));
    queue.length = 0;
    requestRender();
    return true;
  }
  function follow(id) {
    st.followId = id;
    localStorage.setItem('smarthome.radarFollow', id || '');
    st.detached = false;
    st.target = wantedCenter();
    if (!st.center) st.center = st.target;
    requestRender();
  }
  function recenter() {
    st.detached = false;
    st.target = wantedCenter();
    requestRender();
  }

  return {
    setData,
    follow,
    recenter,
    zoomBy,
    get followId() { return st.followId; },
    get zoom() { return st.zoom; },
    get detached() { return st.detached; },
    start() { st.running = true; resize(); requestRender(); },
    stop() { st.running = false; queue.length = 0; },
  };
}
