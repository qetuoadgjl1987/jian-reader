import { createContext, useContext, useLayoutEffect, useRef, type RefObject } from 'react';

export const PinchLocked = createContext(false);

export interface Point { x: number; y: number }
interface Zoom {
  value: number;
  min: number;
  max: number;
  step: number;
  commit(value: number, center: Point, destination: Point): void;
}

function fingers(touches: TouchList) {
  const [a, b] = [touches[0], touches[1]];
  return {
    distance: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY),
    center: { x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2 }
  };
}

// Preview only the document while the fingers move. Reflow text or redraw
// PDF canvases once at the end, without disturbing single-finger scrolling.
export function useDocumentPinch(viewport: RefObject<HTMLDivElement | null>, zoom: Zoom) {
  const locked = useContext(PinchLocked);
  const latest = useRef(zoom);
  latest.current = zoom;
  useLayoutEffect(() => {
    const element = viewport.current;
    if (!element || !window.reader.platform || locked) return;
    let gesture: { content: HTMLElement; initial: ReturnType<typeof fingers>; value: number; destination: Point; start: number } | undefined;
    function cancel() {
      if (!gesture) return;
      gesture.content.style.removeProperty('transform');
      gesture.content.style.removeProperty('transform-origin');
      gesture = undefined;
    }
    const start = (event: TouchEvent) => {
      if (event.touches.length !== 2) return cancel();
      if (![...event.touches].every(touch => element.contains(touch.target as Node))) return;
      const content = element.querySelector<HTMLElement>('.pdf-pages, .reader-page');
      const initial = fingers(event.touches);
      if (!content || initial.distance < 8 || element.closest('[aria-busy="true"]')) return;
      if (event.cancelable) event.preventDefault();
      const rect = content.getBoundingClientRect();
      content.style.transformOrigin = `${initial.center.x - rect.left}px ${initial.center.y - rect.top}px`;
      const value = latest.current.value;
      gesture = { content, initial, value, destination: initial.center, start: value };
    };
    const move = (event: TouchEvent) => {
      if (!gesture || event.touches.length !== 2) return cancel();
      if (event.cancelable) event.preventDefault();
      const { center, distance } = fingers(event.touches);
      const { min, max } = latest.current;
      const { initial, start, content } = gesture;
      const factor = distance / initial.distance;
      const value = start < min && factor <= 1 ? start : Math.min(max, Math.max(min, start * factor));
      gesture.value = value;
      gesture.destination = center;
      content.style.transform = `translate(${center.x - initial.center.x}px, ${center.y - initial.center.y}px) scale(${value / start})`;
    };
    const end = () => {
      if (!gesture) return;
      const { initial, destination, start, value } = gesture;
      cancel();
      const { step, min, max, commit } = latest.current;
      if (Math.abs(value - start) < 0.001) return;
      const next = Math.min(max, Math.max(min, Math.round(value / step) * step));
      if (Math.abs(next - start) > 0.001) commit(next, initial.center, destination);
    };
    element.addEventListener('touchstart', start, { passive: false });
    element.addEventListener('touchmove', move, { passive: false });
    element.addEventListener('touchend', end);
    element.addEventListener('touchcancel', cancel);
    window.addEventListener('blur', cancel);
    window.addEventListener('resize', cancel);
    return () => {
      cancel();
      element.removeEventListener('touchstart', start);
      element.removeEventListener('touchmove', move);
      element.removeEventListener('touchend', end);
      element.removeEventListener('touchcancel', cancel);
      window.removeEventListener('blur', cancel);
      window.removeEventListener('resize', cancel);
    };
  }, [viewport, locked]);
}
