export const ICONS = {
  refresh: '<path d="M20 7v5h-5M4 17v-5h5"/><path d="M6.1 8a7 7 0 0 1 11.6-2L20 9M4 15l2.3 3A7 7 0 0 0 17.9 16"/>',
  spark: '<path d="m12 3 2.6 6.4L21 12l-6.4 2.6L12 21l-2.6-6.4L3 12l6.4-2.6Z"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="m9 3-.7 3-2.6 1-2.6-.8-1 3L4.2 12l-2 2.8 1 3 2.6-.8 2.5 1 .7 3h6l.7-3 2.6-1 2.6.8 1-3-2.1-2.8 2-2.8-1-3-2.6.8-2.5-1L15 3Z"/>',
  arrow: '<path d="M5 12h14m-5-5 5 5-5 5"/>',
  usage: '<path d="M5 20V10m7 10V4m7 16v-7"/>',
  provider: '<path d="m12 3 9 5v8l-9 5-9-5V8Z"/><path d="m3 8 9 5 9-5m-9 5v8"/>',
};
export const icon = name => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ICONS.spark}</svg>`;
export function element(tag, className = '', text) {
  const node = document.createElement(tag); node.className = className; if (text != null) node.textContent = text; return node;
}
export function button(className, title, html, onClick) {
  const node = element('button', className); node.type = 'button'; node.title = title; node.setAttribute('aria-label', title);
  if (html) node.innerHTML = html; node.addEventListener('click', onClick); return node;
}
