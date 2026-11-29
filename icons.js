// Ícones de linha (24×24) do Helenodoro. Herdam a cor do texto (currentColor).
const PATHS = {
  // abas
  tomato: '<path d="M12 7.5c-4.3 0-7.5 2.5-7.5 6.4C4.5 17.8 7.7 21 12 21s7.5-3.2 7.5-7.1c0-3.9-3.2-6.4-7.5-6.4z"/><path d="M12 7.5 9.6 5.2M12 7.5l2.4-2.3M12 7.5V3.5"/>',
  today: '<rect x="5" y="4.5" width="14" height="16.5" rx="2.5"/><path d="M9 4.5V3h6v1.5"/><path d="m9 13 2.2 2.2L15.5 11"/>',
  week: '<path d="M5 20v-7M10 20V6M15 20v-9M20 20v-5"/>',
  settings: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
  // tags
  video: '<rect x="3" y="4.5" width="18" height="12" rx="2.5"/><path d="M8.5 20h7M12 16.5V20"/><path d="M10.5 8.3v4.4l3.8-2.2z" fill="currentColor" stroke="none"/>',
  questoes: '<path d="M14.5 5.5 18.5 9.5 9 19H5v-4z"/><path d="m12.5 7.5 4 4"/>',
  // controles
  play: '<path d="M8 5.2v13.6c0 .8.9 1.3 1.6.9l10.6-6.8c.6-.4.6-1.3 0-1.7L9.6 4.3C8.9 3.9 8 4.4 8 5.2z" fill="currentColor" stroke="none"/>',
  pause: '<rect x="6.5" y="5" width="4" height="14" rx="1.2" fill="currentColor" stroke="none"/><rect x="13.5" y="5" width="4" height="14" rx="1.2" fill="currentColor" stroke="none"/>',
  reset: '<path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3"/><path d="M4.5 4.5v4h4"/>',
  skip: '<path d="M6 6.5v11l8-5.5z"/><path d="M18 6v12"/>',
  coffee: '<path d="M4.5 10h11v4.5a4.5 4.5 0 0 1-4.5 4.5H9a4.5 4.5 0 0 1-4.5-4.5z"/><path d="M15.5 11h1.3a2.3 2.3 0 0 1 0 4.6h-1.5"/><path d="M8 3.5c-.7.9-.7 2 0 3M11.5 3.5c-.7.9-.7 2 0 3"/>',
  lock: '<rect x="5" y="10.5" width="14" height="10" rx="2.5"/><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5"/>',
  bellOff: '<path d="M10.3 20.5a2 2 0 0 0 3.4 0"/><path d="M8.7 4.1A6 6 0 0 1 18 9c0 2.6.7 4.5 1.6 5.9"/><path d="M17 17H4.8c-.7 0-1-.8-.6-1.3C5.4 14.3 6 12.6 6 9c0-.6.1-1.2.3-1.8"/><path d="m3 3 18 18"/>',
  chevL: '<path d="m14.5 6-6 6 6 6"/>',
  chevR: '<path d="m9.5 6 6 6-6 6"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  minus: '<path d="M6 12h12"/>',
  plus: '<path d="M12 6v12M6 12h12"/>',
  volume: '<path d="M4 9.5h3.2L12 5.5v13l-4.8-4H4z"/><path d="M15.5 9.2a4 4 0 0 1 0 5.6M18.2 6.6a7.6 7.6 0 0 1 0 10.8"/>',
  expand: '<path d="M4.5 9V4.5H9M19.5 9V4.5H15M4.5 15v4.5H9M19.5 15v4.5H15"/>',
  copy: '<rect x="8.5" y="8.5" width="11" height="11" rx="2"/><path d="M15.5 8.5V6a1.5 1.5 0 0 0-1.5-1.5H6A1.5 1.5 0 0 0 4.5 6v8A1.5 1.5 0 0 0 6 15.5h2.5"/>',
  download: '<path d="M12 4.5v10M7.5 10l4.5 4.5 4.5-4.5M5 19.5h14"/>',
};

export function icon(name) {
  return `<svg class="i" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${PATHS[name] ?? ''}</svg>`;
}
