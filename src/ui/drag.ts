/**
 * Touch-first drag and drop for blocks.
 * - Tray blocks: pull up to grab (sideways still scrolls the tray).
 * - Stacked blocks: drag the grip, or press and hold anywhere on the block.
 */
export interface DropZone {
  stack: HTMLElement; // children with [data-item] are the stacked blocks
  scroller: HTMLElement;
  tray: HTMLElement | null; // dropping here cancels or removes
}
interface Options {
  from: 'tray' | 'stack';
  ghost: () => HTMLElement;
  zone: () => DropZone | null;
  onDrop: (index: number | null) => void; // null = dropped on the tray
  onEnd?: () => void;
}

let dragging = false;
// iOS decides to scroll on touchmove, so once a block is held that has to be blocked here.
document.addEventListener('touchmove', (e) => { if (dragging && e.cancelable) e.preventDefault(); }, { passive: false });

const HOLD_MS = 260;

export function draggable(handle: HTMLElement, source: HTMLElement, opt: Options) {
  handle.addEventListener('contextmenu', (e) => e.preventDefault());
  handle.addEventListener('pointerdown', (e) => {
    if (dragging || !e.isPrimary || e.button !== 0) return;
    const { clientX: x0, clientY: y0, pointerId } = e;
    const touch = e.pointerType !== 'mouse';
    const grip = opt.from === 'stack' && (e.target as Element).closest('.grip');
    let hold = 0;
    const stop = () => {
      clearTimeout(hold);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', stop);
      window.removeEventListener('pointercancel', stop);
    };
    const go = (x: number, y: number) => { stop(); begin(source, opt, pointerId, x, y); };
    const move = (m: PointerEvent) => {
      if (m.pointerId !== pointerId) return;
      const dx = Math.abs(m.clientX - x0), dy = Math.abs(m.clientY - y0);
      if (!touch || grip) { if (dx + dy > 5) go(m.clientX, m.clientY); }
      else if (opt.from === 'tray') { if (dy > 8 && dy > dx) go(m.clientX, m.clientY); }
      else if (dx + dy > 10) stop(); // a scroll, not a hold
    };
    if (touch && !grip) hold = window.setTimeout(() => go(x0, y0), HOLD_MS);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', stop);
    window.addEventListener('pointercancel', stop);
  });
}

function begin(source: HTMLElement, opt: Options, pointerId: number, x: number, y: number) {
  const zone = opt.zone();
  if (!zone) return;
  const { stack, scroller, tray } = zone;
  dragging = true;

  const ghost = opt.ghost();
  ghost.classList.add('ghost');
  ghost.style.width = `${Math.min(stack.clientWidth * 0.86, 360)}px`;
  document.body.append(ghost);
  const gap = document.createElement('div');
  gap.className = 'gap';
  gap.style.setProperty('--c', ghost.style.getPropertyValue('--c'));
  source.classList.add('lifted');
  document.body.classList.add('is-dragging');

  let index: number | null = null;
  let raf = 0;
  const place = () => {
    ghost.style.transform = `translate(${x - ghost.offsetWidth / 2}px, ${y - ghost.offsetHeight / 2}px) rotate(-2deg)`;
    const overTray = !!tray && y > tray.getBoundingClientRect().top;
    tray?.classList.toggle('remove', overTray && opt.from === 'stack');
    if (overTray) {
      index = null;
      gap.remove();
      return;
    }
    const items = [...stack.querySelectorAll<HTMLElement>(':scope > [data-item]')].filter((i) => i !== source);
    const n = items.filter((i) => { const r = i.getBoundingClientRect(); return r.top + r.height / 2 < y; }).length;
    if (n === index && gap.isConnected) return;
    index = n;
    if (n < items.length) stack.insertBefore(gap, items[n]);
    else if (items.length) items[items.length - 1].after(gap);
    else stack.prepend(gap);
  };
  const tick = () => {
    const r = scroller.getBoundingClientRect();
    const edge = 56;
    const speed = y < r.top + edge ? y - (r.top + edge) : y > r.bottom - edge && y < r.bottom ? y - (r.bottom - edge) : 0;
    if (speed) { scroller.scrollTop += speed / 6; place(); }
    raf = requestAnimationFrame(tick);
  };
  const move = (e: PointerEvent) => {
    if (e.pointerId !== pointerId) return;
    x = e.clientX; y = e.clientY;
    place();
  };
  const end = (e: PointerEvent) => {
    if (e.pointerId !== pointerId) return;
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', end);
    window.removeEventListener('pointercancel', end);
    cancelAnimationFrame(raf);
    ghost.remove();
    gap.remove();
    tray?.classList.remove('remove');
    source.classList.remove('lifted');
    document.body.classList.remove('is-dragging');
    dragging = false;
    // The browser may send a click after the drop; swallow it so it doesn't also tap the block.
    const eat = (c: Event) => { c.stopPropagation(); c.preventDefault(); };
    window.addEventListener('click', eat, { capture: true, once: true });
    setTimeout(() => window.removeEventListener('click', eat, true), 50);
    if (e.type === 'pointerup') opt.onDrop(index);
    opt.onEnd?.();
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', end);
  window.addEventListener('pointercancel', end);
  place();
  raf = requestAnimationFrame(tick);
}
