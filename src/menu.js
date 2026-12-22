const FONT_PROPERTIES = ['font-family', 'font-size', 'font-weight', 'font-style', 'font-stretch', 'font-variation-settings', 'font-feature-settings', 'line-height', 'letter-spacing', 'word-spacing', 'text-transform'];
const ROW_SELECTOR = '.q-context-menu-item, [role=menuitem]';
function textReference(row) {
  const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!node.textContent.trim() || node.parentElement?.closest('svg, .q-icon, [aria-hidden=true], [class*=shortcut]')) continue;
    const range = document.createRange(); range.selectNodeContents(node);
    const rect = range.getBoundingClientRect();
    if (rect.width && rect.height) return { element: node.parentElement, range };
  }
  return null;
}
function scaleOf(node, rect, css) {
  const size = axis => {
    const value = parseFloat(css[axis]);
    const edges = axis === 'width' ? ['Left', 'Right'] : ['Top', 'Bottom'];
    return value + (css.boxSizing === 'border-box' ? 0 : edges.reduce((sum, edge) => sum + (parseFloat(css['padding' + edge]) || 0) + (parseFloat(css['border' + edge + 'Width']) || 0), 0));
  };
  return { x: rect.width / (size('width') || node.offsetWidth || rect.width), y: rect.height / (size('height') || node.offsetHeight || rect.height) };
}
// Framework entries have different markup from native QQ rows. Match the actual
// text font/baseline and inner glyph, including while the menu scales into view.
export function alignMenuItem(item) {
  const label = item.querySelector('.q-context-menu-item__text'), glyph = item.querySelector('.q-context-menu-item__icon'), svg = glyph?.querySelector('svg');
  if (!label) return;
  const saved = [item, label, glyph, svg].filter(Boolean).map(node => [node, node.getAttribute('style')]);
  const root = item.closest('.q-context-menu, [role=menu]') || item.parentElement;
  const set = (node, declarations) => { for (const [key, value] of Object.entries(declarations)) if (node && (node.style.getPropertyValue(key) !== value || node.style.getPropertyPriority(key) !== 'important')) node.style.setProperty(key, value, 'important'); };
  let alive = true, frame = 0, observed = null;
  const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(() => { if (alive) sample(); }) : null;
  const sample = () => {
    if (!alive || !item.isConnected) return;
    const native = [...(root?.querySelectorAll(ROW_SELECTOR) || [])].find(node => node !== item && !node.closest('[data-clovernt-menu-item]') && node.getBoundingClientRect().height && textReference(node));
    const text = native && textReference(native), css = native && getComputedStyle(native);
    const nativeBox = native?.getBoundingClientRect();
    const nativeScale = native ? scaleOf(native, nativeBox, css) : { x: 1, y: 1 };
    set(item, { position: 'relative', display: 'flex', 'box-sizing': 'border-box', 'align-items': 'center', 'justify-content': 'flex-start', gap: '0px', 'padding-block': css?.paddingBlock || '8px', 'padding-inline-end': css?.paddingInlineEnd || '12px', 'min-height': native ? nativeBox.height / nativeScale.y + 'px' : '36px', 'text-align': 'left', 'text-indent': '0px' });
    set(label, { position: 'relative', top: '0px', display: 'block', margin: '0px', padding: '0px', flex: '0 1 auto', 'text-align': 'left', 'text-indent': '0px', 'white-space': 'nowrap', transform: 'none' });
    const font = text ? getComputedStyle(text.element) : getComputedStyle(item);
    set(label, Object.fromEntries(FONT_PROPERTIES.map(key => [key, font.getPropertyValue(key)])));
    const ownBox = item.getBoundingClientRect(), ownCss = getComputedStyle(item), ownScale = scaleOf(item, ownBox, ownCss);
    const borderX = parseFloat(ownCss.borderLeftWidth) || 0, borderY = parseFloat(ownCss.borderTopWidth) || 0;
    set(item, { 'padding-inline-start': (text ? Math.max(0, (text.range.getBoundingClientRect().left - ownBox.left) / ownScale.x - borderX) : 40) + 'px' });
    if (text) {
      const ownText = textReference(label), targetY = (text.range.getBoundingClientRect().top - nativeBox.top) / nativeScale.y;
      if (ownText) set(label, { top: (targetY - (ownText.range.getBoundingClientRect().top - ownBox.top) / ownScale.y) + 'px' });
    }
    const nativeGlyph = native?.querySelector('svg, img') || native?.querySelector('.q-icon');
    const glyphBox = nativeGlyph?.getBoundingClientRect();
    const width = glyphBox?.width ? glyphBox.width / nativeScale.x : 20, height = glyphBox?.height ? glyphBox.height / nativeScale.y : 20;
    set(glyph, { position: 'absolute', left: (glyphBox?.width ? (glyphBox.left - ownBox.left) / ownScale.x - borderX : 12) + 'px', top: (glyphBox?.height ? (glyphBox.top - nativeBox.top) / nativeScale.y - borderY : (ownBox.height / ownScale.y - height) / 2 - borderY) + 'px', transform: 'none', display: 'grid', 'place-items': 'center', width: width + 'px', height: height + 'px', margin: '0px', padding: '0px', 'min-width': '0px', 'min-height': '0px' });
    set(svg, { display: 'block', width: '100%', height: '100%' });
    if (native !== observed) { observer?.disconnect(); if (native) { observer?.observe(native); if (text) observer?.observe(text.element); } observed = native; }
  };
  sample();
  const until = performance.now() + 400;
  const settle = () => { sample(); if (alive && item.isConnected && performance.now() < until) frame = requestAnimationFrame(settle); };
  frame = requestAnimationFrame(settle);
  document.fonts?.ready.then(() => { if (alive) sample(); });
  return () => {
    alive = false; cancelAnimationFrame(frame); observer?.disconnect();
    for (const [node, value] of saved) { if (value == null) node.removeAttribute('style'); else node.setAttribute('style', value); }
  };
}
