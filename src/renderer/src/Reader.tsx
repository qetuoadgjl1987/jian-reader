import { forwardRef, useRef, useLayoutEffect, useImperativeHandle, useCallback } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import type { Anchor, ReaderDocument, Preferences, TextBlock } from '../../shared/types';
import { blockAt, clampAnchor } from '../../core/position';
import type { SearchMatch } from '../../core/search';
import { textRange } from './domPosition';
import { FONT } from '../../shared/types';
import { useDocumentPinch } from './useDocumentPinch';

export interface ReaderHandle { capture(): Anchor; restore(anchor: Anchor): void; search?(query: string, cancelled: () => boolean): Promise<SearchMatch[]>; reveal?(match: SearchMatch): void }
interface Props { document: ReaderDocument; fontSize: number; preferences: Preferences; matches: SearchMatch[]; onLink(target: Anchor): void; onPosition(anchor: Anchor): void; onSizeChange(delta: number): void }
export const Reader = forwardRef<ReaderHandle, Props>(function Reader({ document: book, fontSize, preferences, matches, onLink, onPosition, onSizeChange }, ref) {
  const viewport = useRef<HTMLDivElement>(null);
  useDocumentPinch(viewport, { ...FONT, value: fontSize, commit: size => onSizeChange(size - fontSize) });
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
      if (book.blocks[index].image) return 300;
      return Math.max(1, lines.reduce((sum, line, i) => sum + (i === lines.length - 1 && !line ? 0 : Math.max(1, Math.ceil(line.length / columns))), 0)) * fontSize * preferences.lineHeight;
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
    if (!node) return anchor.current;
    const index = Number(node.dataset.block);
    if (book.blocks[index].image) { anchor.current = { offset: book.blocks[index].start, top: node.getBoundingClientRect().top - top }; return anchor.current; }
    const rectAt = (offset: number) => textRange(node, offset)?.getBoundingClientRect() || node.getBoundingClientRect();
    let lo = 0, hi = Math.max(0, book.blocks[index].text.length - 1);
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
      if (node) {
        // Index alignment is only used to mount the block. From here, the
        // character range owns positioning, so the two corrections cannot fight.
        virtualizer.cancelScroll();
        const range = textRange(node, Math.max(0, target.offset - book.blocks[index].start));
        const rect = book.blocks[index].image ? node.getBoundingClientRect() : range?.getBoundingClientRect() || node.getBoundingClientRect();
        const delta = rect.top - viewport.current.getBoundingClientRect().top - target.top;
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
  }, [fontSize, preferences.lineHeight, preferences.fontFamily, preferences.readingWidth, book.id]);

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
  const textContent = (block: TextBlock, start = 0, end = block.text.length) => {
    const hits = matches.filter((match) => match.offset < block.start + end && match.offset + match.length > block.start + start);
    if (!hits.length && !block.links?.length && !block.inlineCode?.length) return block.text.slice(start, end);
    const boundaries = new Set([start, end]);
    for (const hit of hits) { boundaries.add(Math.max(start, hit.offset - block.start)); boundaries.add(Math.min(end, hit.offset + hit.length - block.start)); }
    for (const link of block.links || []) if (link.start < end && link.end > start) { boundaries.add(Math.max(start, link.start)); boundaries.add(Math.min(end, link.end)); }
    for (const code of block.inlineCode || []) if (code.start < end && code.end > start) { boundaries.add(Math.max(start, code.start)); boundaries.add(Math.min(end, code.end)); }
    const sorted = [...boundaries].sort((a, b) => a - b);
    return sorted.slice(0, -1).map((from, index) => {
      const to = sorted[index + 1], link = block.links?.find((item) => item.start <= from && item.end >= to);
      const highlighted = hits.some((hit) => hit.offset <= block.start + from && hit.offset + hit.length >= block.start + to);
      const value = highlighted ? <mark className="search-hit">{block.text.slice(from, to)}</mark> : block.text.slice(from, to);
      const text = block.inlineCode?.some((code) => code.start <= from && code.end >= to) ? <code>{value}</code> : value;
      return link ? <a key={from} href="#" onClick={(event) => { event.preventDefault(); const target = book.destinations?.[link.target]; if (target) onLink(target); }}>{text}</a> : <span key={from}>{text}</span>;
    });
  };
  const content = (block: TextBlock) => {
    if (block.image) return <>{block.image.src ? <img src={block.image.src} alt={block.image.alt} onError={(event) => { event.currentTarget.style.display = 'none'; event.currentTarget.parentElement?.setAttribute('data-image-error', '插图损坏，无法显示'); virtualizer.measure(); restore(anchor.current); }} onLoad={() => { virtualizer.measure(); restore(anchor.current); }} /> : <span className="missing-image">插图无法显示</span>}<span className="image-caption">{block.text}</span></>;
    if (block.cells) {
      let at = 0;
      return <><div className="rich-table" role="table">{block.cells.map((row, i) => <div role="row" key={i}>{row.map((cell, j) => { const start = at; at += cell.length + (j < row.length - 1 ? 1 : 0); return <span role="cell" key={j}>{textContent(block, start, at)}</span>; })}{i < block.cells!.length - 1 ? (at++, '\n') : ''}</div>)}</div>{'\n\n'}</>;
    }
    return textContent(block);
  };
  return <div className="reader-viewport" ref={viewport} tabIndex={0} aria-label="正文阅读区" onScroll={scroll} onWheel={interruptRestore} onPointerDown={interruptRestore} onTouchStart={interruptRestore} onKeyDown={(event) => { if (['PageDown', 'PageUp', 'Home', 'End', 'ArrowDown', 'ArrowUp', ' '].includes(event.key)) interruptRestore(); }}>
    <article className="reader-page" style={{ fontSize, lineHeight: preferences.lineHeight, maxWidth: preferences.readingWidth, fontFamily: preferences.fontFamily === 'sans' ? '"Segoe UI", "Microsoft YaHei", sans-serif' : undefined }} aria-label={book.name}>
      <div style={{ height: virtualizer.getTotalSize(), position: 'relative' }}>
        {virtualizer.getVirtualItems().map((item) => <div key={item.key} ref={virtualizer.measureElement} data-index={item.index} data-block={item.index} data-start={book.blocks[item.index].start} data-end={book.blocks[item.index].end} className={`text-block ${book.blocks[item.index].kind || ''}`} role={book.blocks[item.index].kind === 'heading' ? 'heading' : undefined} aria-level={book.blocks[item.index].level} style={{ position: 'absolute', top: 0, left: 0, width: '100%', transform: `translateY(${item.start}px)` }}>{content(book.blocks[item.index])}</div>)}
      </div>
      <div className="end-mark" aria-hidden="true">· · ·</div>
    </article>
  </div>;
});
