import { useLayoutEffect, useRef } from 'react';
import styles from './PaneDivider.module.scss';

interface Props {
  name: string;
  label: string;
  minLeft: number;
  minRight: number;
  /** Chat is pinned to the right; tool sidebars are pinned to the left. */
  right?: boolean;
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, Math.round(value)));

/** Put this between the two grid items. It occupies their existing gap, never a grid track. */
export function PaneDivider({ name, label, minLeft, minRight, right = false }: Props) {
  const grip = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const node = grip.current!;
    const grid = node.parentElement!;
    const left = node.previousElementSibling as HTMLElement;
    const next = node.nextElementSibling as HTMLElement;
    const key = 'cloudyi.pane-width.v1.' + name;
    const property = right ? '--ask-width' : '--pane-width';
    const comparison = grid.closest<HTMLElement>('[data-diff-workspace]');
    const lower = right ? minRight : minLeft;
    let preferred: number | null = null;
    let current = 0;
    let upper = 0;
    let drag: { id: number; start: number; width: number; before: number | null } | null = null;
    try {
      const saved = Number(localStorage.getItem(key));
      if (Number.isFinite(saved) && saved > 0) preferred = saved;
    } catch { /* Width preferences are optional in restricted WebViews. */ }

    const store = () => {
      try {
        if (preferred == null) localStorage.removeItem(key);
        else localStorage.setItem(key, String(preferred));
      } catch { /* Resizing still works for this session. */ }
    };
    const clear = () => {
      grid.style.removeProperty(property);
      comparison?.style.removeProperty('--diff-share');
    };
    function measure() {
      const a = left.getBoundingClientRect();
      const b = next.getBoundingClientRect();
      const bounds = grid.getBoundingClientRect();
      const gap = b.left - a.right;
      // A stacked, collapsed or full-screen layout has no horizontal boundary.
      if (!a.height || !b.height || gap < 2 || a.bottom <= b.top || b.bottom <= a.top) {
        node.hidden = true;
        clear();
        return;
      }
      // In a three-pane serial layout reserve the third track as well.
      const available = Math.round(Math.min(b.right, bounds.right) - a.left - gap);
      upper = available - (right ? minLeft : minRight);
      node.hidden = upper <= lower;
      if (node.hidden) { clear(); return; }
      if (preferred == null) clear();
      else grid.style.setProperty(property, clamp(preferred, lower, upper) + 'px');
      const edge = left.getBoundingClientRect();
      current = Math.round(right ? next.getBoundingClientRect().width : edge.width);
      node.style.left = 'min(calc(100% - 8px), ' + (edge.right - bounds.left + gap / 2) + 'px)';
      node.style.width = Math.max(10, gap) + 'px';
      node.setAttribute('aria-valuemin', String(lower));
      node.setAttribute('aria-valuemax', String(upper));
      node.setAttribute('aria-valuenow', String(current));
      node.setAttribute('aria-valuetext', current + ' 像素');
      if (comparison && preferred != null) comparison.style.setProperty('--diff-share', (100 * current / available) + '%');
    }
    function start(event: PointerEvent) {
      if (event.button !== 0 || !event.isPrimary || drag) return;
      // An input event may arrive before ResizeObserver after a dock opens or closes.
      measure();
      if (node.hidden) return;
      event.preventDefault();
      node.setPointerCapture(event.pointerId);
      drag = { id: event.pointerId, start: event.clientX, width: current, before: preferred };
      node.dataset.dragging = 'true';
    }
    const direction = right ? -1 : 1;
    function move(event: PointerEvent) {
      if (!drag || event.pointerId !== drag.id || node.hidden) return;
      preferred = clamp(drag.width + direction * (event.clientX - drag.start), lower, upper);
      measure();
    }
    function finish(event: PointerEvent) {
      if (!drag || event.pointerId !== drag.id) return;
      if (event.type === 'pointerup') store();
      else { preferred = drag.before; measure(); }
      drag = null;
      delete node.dataset.dragging;
    }
    function reset() {
      preferred = null;
      measure();
      store();
    }
    function keyDown(event: KeyboardEvent) {
      measure();
      if (node.hidden) return;
      if (event.key === 'Enter') {
        event.preventDefault();
        event.stopPropagation();
        reset();
        return;
      }
      const step = (event.shiftKey ? 1 : 16) * direction;
      const sizes: Record<string, number> = { ArrowLeft: current - step, ArrowRight: current + step, Home: lower, End: upper };
      if (!(event.key in sizes)) return;
      event.preventDefault();
      event.stopPropagation();
      preferred = clamp(sizes[event.key], lower, upper);
      measure();
      store();
    }
    // Only the divider updates during a drag, not the live log, forms or chat.
    const observer = new ResizeObserver(measure);
    [grid, left, next].forEach(el => observer.observe(el));
    measure();
    node.addEventListener('pointerdown', start);
    node.addEventListener('pointermove', move);
    node.addEventListener('pointerup', finish);
    node.addEventListener('pointercancel', finish);
    node.addEventListener('lostpointercapture', finish);
    node.addEventListener('dblclick', reset);
    node.addEventListener('keydown', keyDown);
    return () => {
      observer.disconnect();
      clear();
      node.removeEventListener('pointerdown', start);
      node.removeEventListener('pointermove', move);
      node.removeEventListener('pointerup', finish);
      node.removeEventListener('pointercancel', finish);
      node.removeEventListener('lostpointercapture', finish);
      node.removeEventListener('dblclick', reset);
      node.removeEventListener('keydown', keyDown);
    };
  }, [name, minLeft, minRight, right]);

  return <div ref={grip} role="separator" aria-label={label} aria-orientation="vertical" tabIndex={0}
    title={label + ' · 左右拖动或按方向键，双击恢复默认'} data-divider={name} className={styles.grip} />;
}

export function AskDivider({ minLeft }: { minLeft: number }) {
  return <PaneDivider name="ask" label="调整问依依宽度" minLeft={minLeft} minRight={310} right />;
}
