// 示範資料來源：還沒接保險庫前，畫面先吃這份。
// 介面與之後的真實來源相同：load() / send(id, change) / runScene(id)。
// 房間分配是猜的，接上真實資料後以後端設定為準。

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const clone = (x) => JSON.parse(JSON.stringify(x));

const HOME = {
  // 示範格局是編的，不是任何人的家
  plan: { cols: 12, rows: 9 },
  rooms: [
    { id: 'living', name: '客廳', climate: { temp: 26.4, humidity: 63 }, rect: [[0, 4, 8, 5], [5, 2, 3, 2]] },
    { id: 'master', name: '主臥', climate: { temp: 25.1, humidity: 58 }, rect: [[0, 0, 5, 4]] },
    { id: 'room2', name: '次臥', climate: { temp: 25.8, humidity: 60 }, rect: [[8, 0, 4, 4]] },
    { id: 'laundry', name: '洗衣間', climate: null, rect: [[8, 7, 4, 2]] },
    { id: 'kitchen', name: '廚房', climate: null, rect: [[8, 4, 4, 3]] },
    { id: 'bath', name: '浴室', climate: null, rect: [[5, 0, 3, 2]] },
  ],
  devices: [
    { id: 'ac-living', name: '客廳冷氣', kind: 'ac', room: 'living', online: true,
      state: { power: true, temp: 26, mode: 'cool', fan: 'auto' } },
    { id: 'dehum', name: '除濕機', kind: 'dehumidifier', room: 'living', online: true,
      state: { power: true, target: 55, humidity: 63, mode: 'auto', fan: 'low', tankFull: false } },
    { id: 'ac-master', name: '主臥冷氣', kind: 'ac', room: 'master', online: true,
      state: { power: false, temp: 26, mode: 'cool', fan: 'low' } },
    { id: 'purifier', name: '空氣清淨機', kind: 'purifier', room: 'master', online: true,
      state: { power: true, mode: 'normal', fanGear: 1, childLock: false, pm25: 1 } },
    { id: 'ac-room2', name: '次臥冷氣', kind: 'ac', room: 'room2', online: true,
      state: { power: false, temp: 25, mode: 'cool', fan: 'auto' } },
    { id: 's10', name: '掃拖機器人', kind: 'vacuumMop', room: 'room2', online: false,
      state: { status: 'offline', battery: 100, waterBase: 92, cleanMode: 'sweep_mop', fanLevel: 2, waterLevel: 1, times: 1 } },
    { id: 'k10', name: '掃地機器人', kind: 'vacuum', room: 'living', online: true,
      state: { status: 'docked', battery: 100, suction: 1 } },
    { id: 'washtower', name: 'WashTower', kind: 'washtower', room: 'laundry', online: true,
      state: {
        remoteStart: false,
        washer: { name: '洗衣', state: 'running', course: '標準洗', remaining: 42 },
        dryer: { name: '烘衣', state: 'idle', course: '—', remaining: 0 },
      } },
  ],
  scenes: [
    { id: 'leave', name: '出門', detail: '冷氣全關、清淨機自動、掃地機開掃' },
    { id: 'home', name: '回家', detail: '客廳冷氣 26° 冷氣' },
    { id: 'sleep', name: '就寢', detail: '主臥冷氣 26°、清淨機睡眠' },
    { id: 'clean', name: '全屋清掃', detail: '兩台掃地機一起出動' },
  ],
};

const SCENES = {
  leave: [['ac-living', { power: false }], ['ac-master', { power: false }], ['ac-room2', { power: false }],
    ['purifier', { power: true, mode: 'auto' }], ['k10', { action: 'start' }], ['s10', { action: 'start' }]],
  home: [['ac-living', { power: true, temp: 26, mode: 'cool' }]],
  sleep: [['ac-master', { power: true, temp: 26, mode: 'cool', fan: 'low' }], ['purifier', { power: true, mode: 'sleep' }]],
  clean: [['k10', { action: 'start' }], ['s10', { action: 'start' }]],
};

function apply(device, change) {
  const s = device.state;
  if (!device.online) throw new Error(`${device.name}目前離線`);
  if (change.action) {
    const next = { start: 'cleaning', stop: 'paused', dock: 'returning', laundryStart: 'running', laundryStop: 'paused' }[change.action];
    if (change.unit) s[change.unit].state = next;
    else s.status = next;
    return;
  }
  Object.assign(s, change);
}

// 雷達示範：兩個人在公開地標附近（台北車站一帶），一個繞圈走、一個在家。不是任何人的真實位置。
const DEMO_HOME = { lat: 25.0452, lon: 121.5149 };
function demoWalker(t) {
  const a = (t / 240) * Math.PI * 2; // 四分鐘繞一圈
  return { lat: 25.0478 + Math.sin(a) * 0.0042, lon: 121.517 + Math.cos(a) * 0.0055, cog: ((Math.atan2(Math.cos(a) * 0.0042, -Math.sin(a) * 0.0055) * 180) / Math.PI + 360) % 360 };
}
function demoTrack(home) {
  const now = Date.now() / 1000;
  const p = demoWalker(now);
  const trail = [];
  for (let s = 90; s >= 0; s -= 6) { const q = demoWalker(now - s); trail.push([q.lat, q.lon, Math.round(now - s)]); }
  const people = [
    { id: 'demo/a', name: '成員 A', tid: 'A', lat: p.lat, lon: p.lon, tst: Math.round(now - 20), acc: 18, batt: 76, vel: 5, cog: p.cog, trail },
    { id: 'demo/b', name: '成員 B', tid: 'B', lat: home.lat + 0.00008, lon: home.lon - 0.0001, tst: Math.round(now - 600), acc: 25, batt: 41, vel: 0, cog: null, trail: [] },
  ];
  for (const x of people) x.fromHome = Math.round(Math.hypot((x.lat - home.lat) * 111000, (x.lon - home.lon) * 101000));
  return { home: { ...home }, people, now: Math.round(now) };
}

// 戶外示範：數字是編的，時間跟著現在走
function demoOutdoor() {
  const tw = (ms) => new Date(ms + 8 * 3600e3).toISOString().slice(0, 19) + '+08:00';
  const now = Date.now();
  const start = Math.floor((now + 8 * 3600e3) / 10800e3) * 10800e3 - 8 * 3600e3;
  const wx = ['多雲', '多雲', '陰', '陰', '短暫陣雨', '多雲', '晴時多雲', '多雲'];
  const forecast = wx.map((w, i) => ({
    start: tw(start + i * 10800e3), end: tw(start + (i + 1) * 10800e3),
    weather: w, temp: [19, 18, 17, 17, 20, 24, 25, 22][i], pop: [10, 10, 20, 30, 60, 30, 10, 10][i],
  }));
  return {
    place: '示範',
    now: { station: '示範', km: 1.2, time: tw(now - 600e3), temp: 19.4, humidity: 74, wind: 2.6, rain: 0, weather: '多雲' },
    air: { site: '示範', km: 3.4, time: tw(now - 1800e3).replace('T', ' ').slice(0, 19), aqi: 58, status: '普通', pollutant: '懸浮微粒', pm25: 17, pm10: 31, o3: 24 },
    forecast, today: { min: 17, max: 25, popMax: 60 }, stale: false, updated: Math.round(now / 1000),
  };
}

export function createMockHome() {
  const home = clone(HOME);
  const find = (id) => home.devices.find((d) => d.id === id);
  let radarHome = { ...DEMO_HOME };
  return {
    label: '示範資料',
    async outdoor() {
      await wait(250);
      return demoOutdoor();
    },
    async track() {
      await wait(200);
      return demoTrack(radarHome);
    },
    async setHome(person) {
      await wait(300);
      const p = demoTrack(radarHome).people.find((x) => x.id === person);
      if (!p) throw new Error('找不到這個人');
      radarHome = { lat: p.lat, lon: p.lon };
      return { home: radarHome };
    },
    // 示範模式沒有家裡服務，直接向公開底圖拿（位置是公開地標，不涉及隱私）
    async tile(z, x, y) {
      const res = await fetch(`https://tile.openstreetmap.org/${z}/${x}/${y}.png`);
      if (!res.ok) throw new Error(`圖塊 ${res.status}`);
      return res.blob();
    },
    async load() {
      await wait(350);
      return clone(home);
    },
    async send(id, change) {
      await wait(450 + Math.random() * 450);
      const d = find(id);
      apply(d, change);
      return clone(d);
    },
    async runScene(id) {
      await wait(800);
      const failed = [];
      for (const [devId, change] of SCENES[id] || []) {
        try { apply(find(devId), change); } catch (e) { failed.push(e.message); }
      }
      return { home: clone(home), failed };
    },
  };
}
