import { forwardRef, useRef, useLayoutEffect, useImperativeHandle, useCallback } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import type { Anchor, ReaderDocument } from '../../shared/types';
import { blockAt, clampAnchor } from '../../core/position';

export interface ReaderHandle { capture(): Anchor; restore(anchor: Anchor): void }
interface Props { document: ReaderDocument; fontSize: number; onPosition(anchor: Anchor): void }
export const Reader = forwardRef<ReaderHandle, Props>(function Reader({ document: book, fontSize, onPosition }, ref) {
  const viewport = useRef<HTMLDivElement>(null);
  const anchor = useRef<Anchor>(book.anchor);
  const restoring = useRef(true);
  const generation = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const frame = useRef(0);
  const onPositionRef = useRef(onPosition); onPositionRef.current = onPosition;
  const width = useRef(720);
  const virtualizer = useVirtualizer({
    count: book.blocks.length, getScrollElement: () => viewport.current,
    estimateSize: (index) => {
      const columns = Math.max(8, Math.floor(width.current / fontSize));
      const lines = book.blocks[index].text.split('\n');
      return Math.max(1, lines.reduce((sum, line, i) => sum + (i === lines.length - 1 && !line ? 0 : Math.max(1, Math.ceil(line.length / columns))), 0)) * fontSize * 1.9;
    },
    overscan: 3,
    // Anchor restoration applies its own correction when measurements settle.
    useAnimationFrameWithResizeObserver: true
  });

  const capture = useCallback((): Anchor => {
    if (restoring.current || !viewport.current) return anchor.current;
    const top = viewport.current.getBoundingClientRect().top;
    const nodes = [...viewport.current.querySelectorAll<HTMLElement>('[data-block]')];
    const node = nodes.find((element) => element.getBoundingClientRect().bottom > top + 2 && element.getBoundingClientRect().top < viewport.current!.getBoundingClientRect().bottom);
    if (!node?.firstChild || node.firstChild.nodeType !== Node.TEXT_NODE) return anchor.current;
    const index = Number(node.dataset.block), text = node.firstChild;
    const range = window.document.createRange();
    const rectAt = (offset: number) => { range.setStart(text, offset); range.setEnd(text, Math.min(offset + 1, text.textContent!.length)); return range.getBoundingClientRect(); };
    let lo = 0, hi = Math.max(0, text.textContent!.length - 1);
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (rectAt(mid).bottom <= top + 2) lo = mid + 1; else hi = mid;
    }
    const rect = rectAt(lo);
    anchor.current = clampAnchor({ offset: book.blocks[index].start + lo, top: rect.top - top }, book.length);
    return anchor.current;
  }, [book]);

  const restore = useCallback((target: Anchor) => {
    target = clampAnchor(target, book.length);
    anchor.current = target;
    const token = ++generation.current;
    restoring.current = true;
    const index = blockAt(book.blocks, target.offset);
    virtualizer.scrollToIndex(index, { align: 'start', behavior: 'auto' });
    let attempts = 0, stable = 0;
    const correct = () => {
      if (token !== generation.current || !viewport.current) return;
      const node = viewport.current.querySelector<HTMLElement>(`[data-block="${index}"]`);
      if (node?.firstChild && node.firstChild.nodeType === Node.TEXT_NODE) {
        // Index alignment is only used to mount the block. From here, the
        // character range owns positioning, so the two corrections cannot fight.
        virtualizer.cancelScroll();
        const range = window.document.createRange();
        const local = Math.min(node.firstChild.textContent!.length - 1, Math.max(0, target.offset - book.blocks[index].start));
        range.setStart(node.firstChild, local); range.setEnd(node.firstChild, local + 1);
        const delta = range.getBoundingClientRect().top - viewport.current.getBoundingClientRect().top - target.top;
        if (Math.abs(delta) > 1) { viewport.current.scrollTop += delta; stable = 0; } else stable++;
      } else virtualizer.scrollToIndex(index, { align: 'start' });
      if (++attempts < 24 && stable < 4) frame.current = requestAnimationFrame(correct);
      else { restoring.current = false; anchor.current = target; onPositionRef.current(capture()); }
    };
    frame.current = requestAnimationFrame(correct);
  }, [book, virtualizer, capture]);
  useImperativeHandle(ref, () => ({ capture, restore }), [capture, restore]);

  useLayoutEffect(() => {
    const element = viewport.current!;
    width.current = element.querySelector<HTMLElement>('.reader-page')!.clientWidth;
    virtualizer.measure(); restore(anchor.current);
  }, [fontSize, book.id]); // The virtualizer instance changes as measured rows update.

  useLayoutEffect(() => {
    const page = viewport.current!.querySelector<HTMLElement>('.reader-page')!;
    let previous = page.clientWidth;
    const observer = new ResizeObserver(() => {
      const next = page.clientWidth;
      if (next === previous) return;
      previous = next; width.current = next;
      virtualizer.measure(); restore(anchor.current);
    });
    observer.observe(page);
    return () => { observer.disconnect(); generation.current++; cancelAnimationFrame(frame.current); clearTimeout(timer.current); };
  }, [book.id]);

  const scroll = () => {
    if (restoring.current) return;
    if (timer.current !== undefined) return;
    timer.current = setTimeout(() => { timer.current = undefined; onPositionRef.current(capture()); }, 70);
  };
  const interruptRestore = () => {
    virtualizer.cancelScroll();
    if (!restoring.current) return;
    generation.current++; cancelAnimationFrame(frame.current); restoring.current = false;
  };
  return <div className="reader-viewport" ref={viewport} tabIndex={0} aria-label="正文阅读区" onScroll={scroll} onWheel={interruptRestore} onPointerDown={interruptRestore} onTouchStart={interruptRestore} onKeyDown={(event) => { if (['PageDown', 'PageUp', 'Home', 'End', 'ArrowDown', 'ArrowUp', ' '].includes(event.key)) interruptRestore(); }}>
    <article className="reader-page" style={{ fontSize }} aria-label={book.name}>
      <div style={{ height: virtualizer.getTotalSize(), position: 'relative' }}>
        {virtualizer.getVirtualItems().map((item) => <div key={item.key} ref={virtualizer.measureElement} data-index={item.index} data-block={item.index} data-start={book.blocks[item.index].start} data-end={book.blocks[item.index].end} className="text-block" style={{ position: 'absolute', top: 0, left: 0, width: '100%', transform: `translateY(${item.start}px)` }}>{book.blocks[item.index].text}</div>)}
      </div>
      <div className="end-mark" aria-hidden="true">· · ·</div>
    </article>
  </div>;
});
