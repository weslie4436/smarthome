// 裝置圖示：線條一致（2px、圓角端點），24 格。
const wrap = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;

export const ICONS = {
  ac: wrap('<rect x="2.5" y="5" width="19" height="8" rx="2"/><path d="M6 10h12"/><path d="M8 16.5c0 1.2-1 1.5-1 2.5M12 16.5c0 1.2-1 1.5-1 2.5M16 16.5c0 1.2-1 1.5-1 2.5"/>'),
  purifier: wrap('<rect x="6" y="3" width="12" height="18" rx="3"/><path d="M9 7h6"/><circle cx="12" cy="14" r="3.2"/>'),
  vacuum: wrap('<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="9" r="2"/><path d="M7.5 15.5h9"/>'),
  dehumidifier: wrap('<rect x="5" y="3" width="14" height="18" rx="2.5"/><path d="M12 8.2c1.6 1.9 2.4 3.1 2.4 4.2a2.4 2.4 0 0 1-4.8 0c0-1.1.8-2.3 2.4-4.2z"/><path d="M8 18h8"/>'),
  washer: wrap('<rect x="4.5" y="2.5" width="15" height="19" rx="2"/><path d="M4.5 7.5h15"/><circle cx="12" cy="14.5" r="4"/><path d="M7.5 5h.01M10 5h.01"/>'),
};
