import { forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { getDocument, GlobalWorkerOptions, TextLayer, type PDFDocumentProxy, type RenderTask } from 'pdfjs-dist';
import pdfWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { Anchor, ReaderDocument, TocEntry, Preferences } from '../../shared/types';
import { clampPosition } from '../../core/position';
import type { ReaderHandle } from './Reader';
import { fitPdfScale } from '../../core/navigation';
import { searchText, type SearchMatch } from '../../core/search';
import { textRange } from './domPosition';
import { PDF_ZOOM } from '../../shared/types';
import { useDocumentPinch, type Point } from './useDocumentPinch';

GlobalWorkerOptions.workerSrc = pdfWorker;

function PdfPage({ pdf, index, width, ratio, matches, onRatio, onRendered, onError }: {
  pdf: PDFDocumentProxy; index: number; width: number; ratio: number;
  matches: SearchMatch[]; onRatio(index: number, ratio: number): void; onRendered(): void; onError(message: string): void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null), textLayer = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(width * ratio);
  const highlight = () => {
    if (!textLayer.current) return;
    const hits = matches.filter((match) => match.page === index); let at = 0;
    for (const span of textLayer.current.querySelectorAll('span')) {
      const end = at + (span.textContent?.length || 0);
      span.classList.toggle('pdf-search-hit', hits.some((match) => match.offset < end && match.offset + match.length > at)); at = end;
    }
  };
  const highlightRef = useRef(highlight); highlightRef.current = highlight;
  useEffect(highlight, [matches]);
  useEffect(() => {
    let active = true, task: RenderTask | undefined, layer: TextLayer | undefined;
    void (async () => {
      const page = await pdf.getPage(index + 1);
      if (!active) return;
      const natural = page.getViewport({ scale: 1 }), viewport = page.getViewport({ scale: width / natural.width });
      onRatio(index, natural.height / natural.width); setHeight(viewport.height);
      const target = canvas.current!, outputScale = Math.min(2, window.devicePixelRatio || 1);
      target.width = Math.ceil(viewport.width * outputScale); target.height = Math.ceil(viewport.height * outputScale);
      task = page.render({ canvas: target, viewport, transform: outputScale === 1 ? undefined : [outputScale, 0, 0, outputScale, 0, 0] });
      await task.promise;
      if (!active) return;
      onRendered();
      const text = await page.getTextContent();
      if (!active) return;
      textLayer.current!.replaceChildren();
      textLayer.current!.style.setProperty('--total-scale-factor', String(viewport.scale));
      layer = new TextLayer({ textContentSource: text, container: textLayer.current!, viewport });
      await layer.render();
      if (active) highlightRef.current();
    })().catch((error: Error) => { if (active && error.name !== 'RenderingCancelledException') onError('此 PDF 页面无法显示，文件可能已损坏。'); });
    return () => { active = false; task?.cancel(); layer?.cancel(); };
  }, [pdf, index, width]);
  return <div className="pdf-page-row" style={{ width }}>
    <div className="pdf-sheet" data-pdf-page={index} style={{ width, height }}>
      <canvas ref={canvas} aria-label={`PDF 第 ${index + 1} 页`} style={{ width: '100%', height: '100%' }} />
      <div ref={textLayer} className="textLayer" />
    </div>
    <div className="pdf-page-number">{index + 1} / {pdf.numPages}</div>
  </div>;
}

interface Props {
  onZoom(scale: number): void;
  document: ReaderDocument; scale: number; mode: Preferences['pdfMode']; matches: SearchMatch[]; onPosition(anchor: Anchor): void;
  onReady(pages: number): void; onOutline(toc: TocEntry[]): void; onLoaded(): void; onError(message: string): void;
}
export const PdfReader = forwardRef<ReaderHandle, Props>(function PdfReader({ document: book, scale, mode, matches, onPosition, onReady, onOutline, onLoaded, onError, onZoom }, ref) {
  const viewport = useRef<HTMLDivElement>(null);
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null), [error, setError] = useState('');
  const [availableWidth, setAvailableWidth] = useState(760);
  const [availableHeight, setAvailableHeight] = useState(700);
  const [activeRatio, setActiveRatio] = useState(1.414);
  const ratios = useRef(new Map<number, number>()), defaultRatio = useRef(1.414);
  const anchor = useRef(book.anchor), restoring = useRef(true), generation = useRef(0), frame = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const callbacks = useRef({ onPosition, onReady, onLoaded, onError, onOutline }); callbacks.current = { onPosition, onReady, onLoaded, onError, onOutline };
  const loaded = useRef(false);
  const effectiveScale = fitPdfScale(mode, availableWidth, availableHeight, activeRatio, scale);
  const pageWidth = availableWidth * effectiveScale;
  const pinchFocus = useRef<{ page: number; x: number; y: number; destination: Point } | null>(null);
  useDocumentPinch(viewport, {
    ...PDF_ZOOM, value: effectiveScale, step: 0.01,
    commit(next, center, destination) {
      const element = viewport.current;
      if (!element || !pdf) return;
      const pages = [...element.querySelectorAll<HTMLElement>('[data-pdf-page]')];
      const page = pages.find(node => node.getBoundingClientRect().bottom >= center.y) ?? pages.at(-1);
      if (!page) return;
      const rect = page.getBoundingClientRect();
      pinchFocus.current = {
        page: Number(page.dataset.pdfPage), x: (center.x - rect.left) / rect.width,
        y: (center.y - rect.top) / rect.height, destination
      };
      onZoom(next);
    }
  });
  const pendingMatch = useRef<SearchMatch | null>(null);
  const virtualizer = useVirtualizer({
    count: pdf?.numPages || 0, getScrollElement: () => viewport.current,
    estimateSize: (index) => pageWidth * (ratios.current.get(index) || defaultRatio.current) + 30,
    overscan: 1, paddingStart: 24, paddingEnd: 12, useAnimationFrameWithResizeObserver: true
  });
  useEffect(() => {
    let active = true;
    const base = (folder: string) => new URL(`pdf/${folder}/`, window.location.href).href;
    const loading = getDocument({ data: new Uint8Array(book.pdfData!), cMapUrl: base('cmaps'), cMapPacked: true, standardFontDataUrl: base('standard_fonts'), wasmUrl: base('wasm'), useSystemFonts: true, enableXfa: false, stopAtErrors: true });
    loading.onPassword = () => { if (active) { const message = '此 PDF 需要密码，请选择未加密的 PDF 文件。'; setError(message); callbacks.current.onError(message); } void loading.destroy(); };
    void loading.promise.then(async (document) => {
      const first = await document.getPage(1), size = first.getViewport({ scale: 1 });
      if (!active) return;
      defaultRatio.current = size.height / size.width; setActiveRatio(defaultRatio.current); setPdf(document); callbacks.current.onReady(document.numPages);
      const resolve = async (destination: string | unknown[] | null): Promise<Anchor | null> => {
        const dest = typeof destination === 'string' ? await document.getDestination(destination) : destination;
        if (!dest?.length) return null;
        const index = typeof dest[0] === 'number' ? dest[0] : await document.getPageIndex(dest[0] as { num: number; gen: number });
        if (index < 0 || index >= document.numPages) return null;
        const page = await document.getPage(index + 1), height = page.getViewport({ scale: 1 }).height;
        return { offset: index, top: (dest[1] as { name?: string })?.name === 'XYZ' && typeof dest[3] === 'number' ? Math.max(0, Math.min(1, 1 - dest[3] / height)) : 0 };
      };
      const outline = await document.getOutline();
      const convert = async (items: NonNullable<typeof outline>): Promise<TocEntry[]> => {
        const result: TocEntry[] = [];
        for (const item of items) {
          let anchor: Anchor | null = null;
          try { anchor = await resolve(item.dest); } catch { /* Ignore invalid or external destinations. */ }
          const children = await convert(item.items);
          if (anchor) result.push({ title: item.title, anchor, children }); else result.push(...children);
        }
        return result;
      };
      const toc = outline ? await convert(outline) : []; if (active) callbacks.current.onOutline(toc);
    }).catch(() => {
      if (!active) return;
      const message = '无法读取此 PDF，文件可能已损坏或受到加密保护。'; setError(message); callbacks.current.onError(message);
    });
    return () => { active = false; void loading.destroy(); };
  }, [book.id, book.pdfData]);

  const capture = useCallback((): Anchor => {
    if (restoring.current || !viewport.current || !pdf) return anchor.current;
    const top = viewport.current.getBoundingClientRect().top;
    const node = [...viewport.current.querySelectorAll<HTMLElement>('[data-pdf-page]')].find((page) => page.getBoundingClientRect().bottom > top + 1);
    if (node) {
      const rect = node.getBoundingClientRect();
      anchor.current = clampPosition({ offset: Number(node.dataset.pdfPage), top: (top - rect.top) / rect.height }, pdf.numPages, 'pdf');
      setActiveRatio(ratios.current.get(anchor.current.offset) || defaultRatio.current);
    }
    return anchor.current;
  }, [pdf]);
  const restore = useCallback((target: Anchor, focus?: typeof pinchFocus.current) => {
    if (!pdf) { anchor.current = target; return; }
    target = clampPosition(target, pdf.numPages, 'pdf'); anchor.current = target;
    const token = ++generation.current; restoring.current = true;
    if (!focus) virtualizer.scrollToIndex(target.offset, { align: 'start' });
    let attempts = 0, stable = 0;
    const correct = () => {
      if (token !== generation.current || !viewport.current) return;
      const page = viewport.current.querySelector<HTMLElement>(`[data-pdf-page="${target.offset}"]`);
      if (page) {
        virtualizer.cancelScroll(); const rect = page.getBoundingClientRect();
        const element = viewport.current;
        const delta = focus ? rect.top + rect.height * focus.y - focus.destination.y
          : rect.top + rect.height * target.top - element.getBoundingClientRect().top;
        const previous = element.scrollTop;
        if (focus) element.scrollLeft += rect.left + rect.width * focus.x - focus.destination.x;
        if (Math.abs(delta) > 1) element.scrollTop += delta;
        if (element.scrollTop !== previous) stable = 0; else stable++;
      } else virtualizer.scrollToIndex(target.offset, { align: 'start' });
      if (++attempts < 30 && stable < 5) frame.current = requestAnimationFrame(correct);
      else {
        restoring.current = false;
        const match = pendingMatch.current;
        if (match) {
          const layer = viewport.current.querySelector(`[data-pdf-page="${match.page}"] .textLayer`), range = layer && textRange(layer, match.offset, match.length);
          if (range && range.getBoundingClientRect().height) { viewport.current.scrollTop += range.getBoundingClientRect().top - viewport.current.getBoundingClientRect().top - 70; pendingMatch.current = null; }
        }
        callbacks.current.onPosition(capture());
      }
    };
    frame.current = requestAnimationFrame(correct);
  }, [pdf, virtualizer, capture]);
  const search = async (query: string, cancelled: () => boolean) => {
    const results: SearchMatch[] = [];
    if (!pdf) return results;
    for (let index = 0; index < pdf.numPages; index++) {
      if (cancelled()) return [];
      const page = await pdf.getPage(index + 1), content = await page.getTextContent();
      const text = content.items.map((item) => 'str' in item ? item.str : '').join('');
      results.push(...(await searchText(text, query, cancelled)).map((match) => ({ ...match, page: index })));
    }
    return cancelled() ? [] : results;
  };
  useImperativeHandle(ref, () => ({ capture, restore, search, reveal: (match) => { pendingMatch.current = match; restore({ offset: match.page || 0, top: 0 }); } }), [capture, restore, pdf]);
  useLayoutEffect(() => {
    if (!pdf) return;
    const focus = pinchFocus.current;
    pinchFocus.current = null;
    virtualizer.measure();
    restore(focus ? { offset: focus.page, top: focus.y } : anchor.current, focus);
  }, [pdf, pageWidth]);
  useLayoutEffect(() => {
    const element = viewport.current!;
    const resize = new ResizeObserver(() => { setAvailableWidth(Math.max(240, element.clientWidth - 48)); setAvailableHeight(element.clientHeight); });
    resize.observe(element);
    return () => { resize.disconnect(); generation.current++; cancelAnimationFrame(frame.current); clearTimeout(timer.current); };
  }, []);
  const interrupt = () => { virtualizer.cancelScroll(); generation.current++; cancelAnimationFrame(frame.current); restoring.current = false; };
  const scroll = () => {
    if (restoring.current || timer.current !== undefined) return;
    timer.current = setTimeout(() => { timer.current = undefined; callbacks.current.onPosition(capture()); }, 70);
  };
  return <div className="reader-viewport pdf-viewport" ref={viewport} tabIndex={0} aria-label="PDF 阅读区" onScroll={scroll} onWheel={interrupt} onPointerDown={interrupt} onTouchStart={interrupt} onKeyDown={(event) => { if (['PageDown', 'PageUp', 'Home', 'End', 'ArrowDown', 'ArrowUp', ' '].includes(event.key)) interrupt(); }}>
    {error ? <div className="pdf-error"><h2>无法显示 PDF</h2><p>{error}</p><p>可以从上方打开其他电子书。</p></div> : <div className="pdf-pages" style={{ height: virtualizer.getTotalSize(), width: Math.max(pageWidth + 48, availableWidth + 48), minWidth: '100%' }}>
      {pdf && virtualizer.getVirtualItems().map((item) => <div key={item.key} ref={virtualizer.measureElement} data-index={item.index} style={{ position: 'absolute', top: 0, left: 0, width: '100%', transform: `translateY(${item.start}px)`, display: 'flex', justifyContent: 'center' }}>
        <PdfPage pdf={pdf} index={item.index} width={pageWidth} ratio={ratios.current.get(item.index) || defaultRatio.current} matches={matches} onRatio={(index, ratio) => { ratios.current.set(index, ratio); if (index === anchor.current.offset) setActiveRatio(ratio); }} onRendered={() => { if (!loaded.current) { loaded.current = true; callbacks.current.onLoaded(); } }} onError={(message) => { setError(message); callbacks.current.onError(message); }} />
      </div>)}
    </div>}
  </div>;
});
