import { forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { getDocument, GlobalWorkerOptions, TextLayer, type PDFDocumentProxy, type RenderTask } from 'pdfjs-dist';
import pdfWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { Anchor, ReaderDocument } from '../../shared/types';
import { clampPosition } from '../../core/position';
import type { ReaderHandle } from './Reader';

GlobalWorkerOptions.workerSrc = pdfWorker;

function PdfPage({ pdf, index, width, ratio, onRatio, onRendered, onError }: {
  pdf: PDFDocumentProxy; index: number; width: number; ratio: number;
  onRatio(index: number, ratio: number): void; onRendered(): void; onError(message: string): void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null), textLayer = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(width * ratio);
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
  document: ReaderDocument; scale: number; onPosition(anchor: Anchor): void;
  onReady(pages: number): void; onLoaded(): void; onError(message: string): void;
}
export const PdfReader = forwardRef<ReaderHandle, Props>(function PdfReader({ document: book, scale, onPosition, onReady, onLoaded, onError }, ref) {
  const viewport = useRef<HTMLDivElement>(null);
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null), [error, setError] = useState('');
  const [availableWidth, setAvailableWidth] = useState(760);
  const ratios = useRef(new Map<number, number>()), defaultRatio = useRef(1.414);
  const anchor = useRef(book.anchor), restoring = useRef(true), generation = useRef(0), frame = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const callbacks = useRef({ onPosition, onReady, onLoaded, onError }); callbacks.current = { onPosition, onReady, onLoaded, onError };
  const loaded = useRef(false);
  const pageWidth = availableWidth * scale;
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
      defaultRatio.current = size.height / size.width; setPdf(document); callbacks.current.onReady(document.numPages);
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
    }
    return anchor.current;
  }, [pdf]);
  const restore = useCallback((target: Anchor) => {
    if (!pdf) { anchor.current = target; return; }
    target = clampPosition(target, pdf.numPages, 'pdf'); anchor.current = target;
    const token = ++generation.current; restoring.current = true;
    virtualizer.scrollToIndex(target.offset, { align: 'start' });
    let attempts = 0, stable = 0;
    const correct = () => {
      if (token !== generation.current || !viewport.current) return;
      const page = viewport.current.querySelector<HTMLElement>(`[data-pdf-page="${target.offset}"]`);
      if (page) {
        virtualizer.cancelScroll(); const rect = page.getBoundingClientRect();
        const delta = rect.top + rect.height * target.top - viewport.current.getBoundingClientRect().top;
        if (Math.abs(delta) > 1) { viewport.current.scrollTop += delta; stable = 0; } else stable++;
      } else virtualizer.scrollToIndex(target.offset, { align: 'start' });
      if (++attempts < 30 && stable < 5) frame.current = requestAnimationFrame(correct);
      else { restoring.current = false; callbacks.current.onPosition(capture()); }
    };
    frame.current = requestAnimationFrame(correct);
  }, [pdf, virtualizer, capture]);
  useImperativeHandle(ref, () => ({ capture, restore }), [capture, restore]);
  useLayoutEffect(() => { if (pdf) { virtualizer.measure(); restore(anchor.current); } }, [pdf, pageWidth]);
  useLayoutEffect(() => {
    const element = viewport.current!;
    const resize = new ResizeObserver(() => setAvailableWidth(Math.max(240, Math.min(900, element.clientWidth - 48))));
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
        <PdfPage pdf={pdf} index={item.index} width={pageWidth} ratio={ratios.current.get(item.index) || defaultRatio.current} onRatio={(index, ratio) => ratios.current.set(index, ratio)} onRendered={() => { if (!loaded.current) { loaded.current = true; callbacks.current.onLoaded(); } }} onError={(message) => { setError(message); callbacks.current.onError(message); }} />
      </div>)}
    </div>}
  </div>;
});
