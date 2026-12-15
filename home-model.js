// 裝置種類與控制項的定義。畫面只照這裡長，不為單一裝置寫死。
// 新增一種裝置 = 在 KINDS 加一筆；新增一台同種裝置 = 資料來源多一筆，不用改這裡。

const onOff = (s) => (s.power ? '開' : '關');

export const KINDS = {
  ac: {
    label: '冷氣',
    icon: 'ac',
    hasPower: true,
    note: '紅外線遙控無法回報冷氣實際狀態，這裡顯示的是最後送出的設定。',
    summary: (s) => (s.power ? `${s.temp}° ・ ${modeLabel(KINDS.ac, 'mode', s.mode)}` : '關閉'),
    running: (s) => s.power,
    controls: [
      { type: 'stepper', key: 'temp', label: '溫度', min: 16, max: 30, step: 1, unit: '°', needsPower: true },
      { type: 'segment', key: 'mode', label: '模式', needsPower: true, options: [
        ['cool', '冷氣'], ['dry', '除濕'], ['fan', '送風'], ['auto', '自動'], ['heat', '暖氣'],
      ] },
      { type: 'segment', key: 'fan', label: '風量', needsPower: true, options: [
        ['auto', '自動'], ['low', '弱'], ['mid', '中'], ['high', '強'],
      ] },
    ],
  },

  purifier: {
    label: '空氣清淨機',
    icon: 'purifier',
    hasPower: true,
    summary: (s) => (s.power ? `PM2.5 ${s.pm25} ・ ${modeLabel(KINDS.purifier, 'mode', s.mode)}` : `關閉 ・ PM2.5 ${s.pm25}`),
    running: (s) => s.power,
    readings: (s) => [{ label: 'PM2.5', value: s.pm25, unit: 'μg/m³' }],
    controls: [
      { type: 'segment', key: 'mode', label: '模式', needsPower: true, options: [
        ['normal', '手動'], ['auto', '自動'], ['sleep', '睡眠'], ['pet', '寵物'],
      ] },
      { type: 'segment', key: 'fanGear', label: '風量', needsPower: true, showIf: (s) => s.mode === 'normal', options: [
        [1, '1'], [2, '2'], [3, '3'],
      ] },
      { type: 'toggle', key: 'childLock', label: '兒童鎖' },
    ],
  },

  vacuum: {
    label: '掃地機器人',
    icon: 'vacuum',
    hasPower: false,
    summary: (s) => `${VACUUM_STATUS[s.status] || s.status} ・ 電量 ${s.battery}%`,
    running: (s) => s.status === 'cleaning' || s.status === 'returning',
    readings: (s) => [{ label: '電量', value: s.battery, unit: '%', max: 100 }],
    controls: [
      { type: 'actions', label: '動作', items: [
        ['start', '開始清掃', (s) => s.status !== 'cleaning'],
        ['stop', '暫停', (s) => s.status === 'cleaning' || s.status === 'returning'],
        ['dock', '回充電座', (s) => s.status !== 'docked' && s.status !== 'returning'],
      ] },
      { type: 'segment', key: 'suction', label: '吸力', options: [
        [0, '安靜'], [1, '標準'], [2, '強力'], [3, '最強'],
      ] },
    ],
  },

  vacuumMop: {
    label: '掃拖機器人',
    icon: 'vacuum',
    hasPower: false,
    summary: (s) => `${VACUUM_STATUS[s.status] || s.status} ・ 電量 ${s.battery}%`,
    running: (s) => s.status === 'cleaning' || s.status === 'returning',
    readings: (s) => [
      { label: '電量', value: s.battery, unit: '%', max: 100 },
      { label: '水箱座電量', value: s.waterBase, unit: '%', max: 100 },
    ],
    note: '指定房間清掃與地圖只能在 SwitchBot App 設定。',
    controls: [
      { type: 'actions', label: '動作', items: [
        ['start', '開始清掃', (s) => s.status !== 'cleaning'],
        ['stop', '暫停', (s) => s.status === 'cleaning' || s.status === 'returning'],
        ['dock', '回充電座', (s) => s.status !== 'docked' && s.status !== 'returning'],
      ] },
      { type: 'segment', key: 'cleanMode', label: '清掃方式', options: [
        ['sweep', '只掃'], ['sweep_mop', '邊掃邊拖'],
      ] },
      { type: 'segment', key: 'fanLevel', label: '吸力', options: [[1, '1'], [2, '2'], [3, '3'], [4, '4']] },
      { type: 'segment', key: 'waterLevel', label: '水量', showIf: (s) => s.cleanMode !== 'sweep', options: [[1, '少'], [2, '多']] },
      { type: 'segment', key: 'times', label: '清掃次數', options: [[1, '1 次'], [2, '2 次']] },
    ],
  },

  dehumidifier: {
    label: '除濕機',
    icon: 'dehumidifier',
    hasPower: true,
    summary: (s) => (s.tankFull ? '水箱已滿，請倒水' : s.power ? `濕度 ${s.humidity}% → ${s.target}%` : `關閉 ・ 濕度 ${s.humidity}%`),
    alert: (s) => s.tankFull,
    running: (s) => s.power && !s.tankFull,
    readings: (s) => [{ label: '目前濕度', value: s.humidity, unit: '%' }],
    controls: [
      { type: 'stepper', key: 'target', label: '目標濕度', min: 40, max: 70, step: 5, unit: '%', needsPower: true },
      { type: 'segment', key: 'mode', label: '模式', needsPower: true, options: [
        ['auto', '自動'], ['continuous', '連續'], ['laundry', '衣物乾燥'],
      ] },
      { type: 'segment', key: 'fan', label: '風量', needsPower: true, options: [['low', '弱'], ['high', '強']] },
    ],
  },

  washtower: {
    label: '洗衣塔',
    icon: 'washer',
    hasPower: false,
    summary: (s) => [s.washer, s.dryer].filter((u) => u.state === 'running').map((u) => `${u.name}剩 ${u.remaining} 分`).join(' ・ ') || '待機',
    running: (s) => s.washer.state === 'running' || s.dryer.state === 'running',
    note: '基於安全，要先在機器上按「遠端啟動」，這裡才能開始洗衣或烘衣。',
    controls: [{ type: 'laundry' }],
  },
};

export const VACUUM_STATUS = {
  idle: '待命',
  remote: '遙控中',
  dustCollecting: '集塵中',
  docked: '在充電座',
  charging: '充電中',
  cleaning: '清掃中',
  paused: '已暫停',
  returning: '返回充電座',
  offline: '離線',
  error: '需要協助',
};

export const LAUNDRY_STATE = { idle: '待機', running: '運轉中', done: '完成', paused: '暫停' };

export function modeLabel(kind, key, value) {
  const c = kind.controls.find((x) => x.key === key);
  const o = c && c.options.find(([v]) => v === value);
  return o ? o[1] : value;
}

export { onOff };
