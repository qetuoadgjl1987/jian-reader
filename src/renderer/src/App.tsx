import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { FONT, PDF_ZOOM, type Anchor, type ReaderDocument, type OpenResult, type LibraryEntry, type Preferences, type TimerSnapshot } from '../../shared/types';
import { blockAt } from '../../core/position';
import { Reader, type ReaderHandle } from './Reader';
import { Sidebar } from './Sidebar';
import { Timer } from './Timer';
const PdfReader = lazy(() => import('./PdfReader').then((module) => ({ default: module.PdfReader })));

function BookIcon({ large = false }: { large?: boolean }) {
  return <svg width={large ? 72 : 25} height={large ? 72 : 25} viewBox="0 0 48 48" fill="none" aria-hidden="true"><path d="M24 12C18 8 10 8 5 10v28c6-2 13-2 19 2 6-4 13-4 19-2V10c-5-2-13-2-19 2Zm0 0v28" stroke="currentColor" strokeWidth="2.2" strokeLinejoin="round" /><path d="M11 17c3-.6 5-.3 8 1m-8 6c3-.6 5-.3 8 1m10-7c3-1.3 5-1.6 8-1m-8 8c3-1.3 5-1.6 8-1" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>;
}
export function App() {
  const [book, setBook] = useState<ReaderDocument | null>(null), [documentKey, setDocumentKey] = useState(0);
  const [fontSize, setFontSize] = useState<number>(FONT.initial), [loading, setLoading] = useState(true), [ready, setReady] = useState(false), [pdfBusy, setPdfBusy] = useState(false);
  const [library, setLibrary] = useState<LibraryEntry[]>([]), [preferences, setPreferences] = useState<Preferences>({ sidebarVisible: true, pdfScale: 1 });
  const [tab, setTab] = useState<'library' | 'bookmarks'>('library');
  const [timer, setTimer] = useState<TimerSnapshot>({ elapsedMs: 0, alarmAt: null, running: false, sampledAt: Date.now() });
  const [message, setMessage] = useState(''), [warning, setWarning] = useState(''), [toast, setToast] = useState('');
  const [anchor, setAnchor] = useState<Anchor>({ offset: 0, top: 0 });
  const reader = useRef<ReaderHandle>(null), pageCount = useRef<number | undefined>(undefined);
  const current = useRef({ book, fontSize, anchor }); current.current = { book, fontSize, anchor };
  const preferencesRef = useRef(preferences); preferencesRef.current = preferences;
  const saveTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined), toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const opening = useRef(0), closing = useRef(false), initialized = useRef(false);
  const notify = (text: string) => { setToast(text); clearTimeout(toastTimer.current); toastTimer.current = setTimeout(() => setToast(''), 2600); };

  const save = async (capture = true) => {
    clearTimeout(saveTimer.current);
    if (!initialized.current) return;
    const state = current.current;
    const position = capture && state.book && !state.book.empty ? reader.current?.capture() || state.anchor : state.anchor;
    try {
      const result = await window.reader.save({ fontSize: state.fontSize, ...(state.book ? { position: { id: state.book.id, anchor: position, ...(state.book.format === 'pdf' && pageCount.current !== undefined ? { pageCount: pageCount.current } : {}) } } : {}) });
      if (result.error) setWarning(result.error);
    } catch { setWarning('无法保存阅读进度，请重试。当前阅读仍可继续。'); }
  };
  const apply = (result: OpenResult) => {
    if (result.status === 'opened') {
      const next = result.document; pageCount.current = undefined;
      setDocumentKey((key) => key + 1); setBook(next); setAnchor(next.anchor); setLibrary(result.library); setPdfBusy(next.format === 'pdf');
      current.current = { ...current.current, book: next, anchor: next.anchor };
      setMessage(next.changed ? '正文发生变化，已从开头打开，并重置旧书签。' : '');
    } else if (result.status === 'error') setMessage(result.message);
  };
  const persistPreferences = async (input: Partial<Preferences>) => {
    preferencesRef.current = { ...preferencesRef.current, ...input }; setPreferences(preferencesRef.current);
    try { const result = await window.reader.setPreferences(input); if (result.error) setWarning(result.error); }
    catch { setWarning('界面设置未能保存，请重试。'); }
  };
  const open = async (id?: string) => {
    if (!initialized.current) return;
    if (id && id === current.current.book?.id) { document.querySelector<HTMLElement>('.reader-viewport')?.focus({ preventScroll: true }); return; }
    const token = ++opening.current; setLoading(true); await save();
    if (closing.current) return;
    try {
      const result = id ? await window.reader.openLibrary(id) : await window.reader.openFile();
      if (token === opening.current && !closing.current) {
        apply(result);
        if (id && result.status === 'opened' && window.matchMedia('(max-width: 760px)').matches) void persistPreferences({ sidebarVisible: false });
      }
    } catch { if (token === opening.current) setMessage('打开文件失败，请重新选择。'); }
    finally { if (token === opening.current) setLoading(false); }
  };
  const openRef = useRef(open); openRef.current = open;
  const saveRef = useRef(save); saveRef.current = save;
  const addBookmarkRef = useRef<() => void>(() => {});
  useEffect(() => {
    let active = true;
    window.reader.bootstrap().then(({ fontSize: size, result, warning: notice, library: entries, preferences: prefs, timer: clock }) => {
      if (!active) return;
      setFontSize(size); current.current.fontSize = size; setLibrary(entries); setPreferences(prefs); preferencesRef.current = prefs; setTimer(clock); apply(result); if (notice) setWarning(notice);
    }).catch(() => { if (active) setMessage('初始化失败，请尝试打开文件。'); }).finally(() => { if (active) { initialized.current = true; setReady(true); setLoading(false); } });
    const offWarning = window.reader.onWarning(setWarning);
    const offClosing = window.reader.onClosing(() => { closing.current = true; void saveRef.current().finally(() => window.reader.closeReady()); });
    const keydown = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey)) return;
      if (event.key.toLowerCase() === 'o') { event.preventDefault(); void openRef.current(); }
      if (event.key.toLowerCase() === 'd') { event.preventDefault(); addBookmarkRef.current(); }
    };
    window.addEventListener('keydown', keydown);
    return () => { active = false; offWarning(); offClosing(); window.removeEventListener('keydown', keydown); clearTimeout(saveTimer.current); clearTimeout(toastTimer.current); };
  }, []);
  const position = (next: Anchor) => {
    setAnchor(next); current.current.anchor = next;
    setLibrary((entries) => entries.map((entry) => entry.id === current.current.book?.id ? { ...entry, anchor: next } : entry));
    clearTimeout(saveTimer.current);
    if (!closing.current) saveTimer.current = setTimeout(() => { void saveRef.current(false); }, 500);
  };
  const toggleSidebar = () => { reader.current?.capture(); void persistPreferences({ sidebarVisible: !preferencesRef.current.sidebarVisible }); };
  const changeSize = (delta: number) => {
    const nextAnchor = reader.current?.capture() || current.current.anchor;
    if (current.current.book?.format === 'pdf') {
      const scale = Math.max(PDF_ZOOM.min, Math.min(PDF_ZOOM.max, Math.round((preferencesRef.current.pdfScale + delta / FONT.step * PDF_ZOOM.step) * 10) / 10));
      void persistPreferences({ pdfScale: scale }); return;
    }
    const size = Math.max(FONT.min, Math.min(FONT.max, current.current.fontSize + delta));
    current.current = { ...current.current, fontSize: size, anchor: nextAnchor }; setFontSize(size); setAnchor(nextAnchor); void save(false);
  };
  const addBookmark = async () => {
    const state = current.current;
    if (!state.book || state.book.empty || loading || pdfBusy) return;
    const target = reader.current?.capture() || state.anchor;
    const block = state.book.blocks[blockAt(state.book.blocks, target.offset)];
    const label = state.book.format === 'pdf' ? `第 ${target.offset + 1} 页 · ${Math.round(target.top * 100)}%` : block?.text.slice(target.offset - block.start).replace(/\s+/g, ' ').trim().slice(0, 44) || `正文第 ${target.offset + 1} 字`;
    try { const result = await window.reader.bookmark({ action: 'add', fileId: state.book.id, anchor: target, label }); setLibrary(result.library); if (result.error) setWarning(result.error); else notify('已收藏当前位置'); }
    catch { setWarning('书签未能保存，请重试。'); }
  };
  addBookmarkRef.current = () => { void addBookmark(); };
  const removeBookmark = async (id: string) => {
    if (!current.current.book) return;
    try { const result = await window.reader.bookmark({ action: 'remove', fileId: current.current.book.id, bookmarkId: id }); setLibrary(result.library); if (result.error) setWarning(result.error); else notify('已删除书签'); }
    catch { setWarning('书签未能删除，请重试。'); }
  };
  const jump = (target: Anchor) => { reader.current?.restore(target); position(target); document.querySelector<HTMLElement>('.reader-viewport')?.focus({ preventScroll: true }); };
  const pdfReady = (pages: number) => {
    const currentBook = current.current.book; if (!currentBook || currentBook.format !== 'pdf') return;
    pageCount.current = pages; const next = { ...currentBook, length: pages }; current.current.book = next; setBook(next);
    setLibrary((entries) => entries.map((entry) => entry.id === next.id ? { ...entry, length: pages } : entry)); void save(false);
  };
  const pdf = book?.format === 'pdf', busy = loading || pdfBusy;
  const progress = book?.length ? Math.min(100, Math.round(anchor.offset / Math.max(1, book.length - 1) * 100)) : 0;
  return <div className="app-shell">
    <header className="toolbar">
      <button className={`menu-toggle icon-button ${preferences.sidebarVisible ? 'selected' : ''}`} aria-label={preferences.sidebarVisible ? '隐藏阅读菜单' : '显示阅读菜单'} aria-expanded={preferences.sidebarVisible} disabled={!ready} onClick={toggleSidebar}><svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2" stroke="currentColor" strokeWidth="1.6" /><path d="M9 4v16M5.5 8h1M5.5 12h1" stroke="currentColor" strokeWidth="1.6" /></svg></button>
      <div className="brand"><BookIcon /><span>简读</span><span className="brand-caption">EBOOK READER</span></div><div className="toolbar-divider" />
      <div className="current-file" title={book?.title || book?.name || '本地电子书阅读器'}>{book?.name || '一页文字，一段自己的时间'}</div>
      <div className="toolbar-actions">
        <div className="font-control" role="group" aria-label={pdf ? '页面缩放' : '字号调整'}>
          <button aria-label={pdf ? '缩小页面' : '缩小字号'} title={pdf ? '缩小页面' : '缩小字号'} disabled={!ready || (pdf ? preferences.pdfScale <= PDF_ZOOM.min : fontSize <= FONT.min)} onClick={() => changeSize(-FONT.step)}>{pdf ? '−' : <>A<span>−</span></>}</button>
          <output aria-label={pdf ? '页面缩放比例' : '当前字号'}>{pdf ? `${Math.round(preferences.pdfScale * 100)}%` : fontSize}</output>
          <button aria-label={pdf ? '放大页面' : '放大字号'} title={pdf ? '放大页面' : '放大字号'} disabled={!ready || (pdf ? preferences.pdfScale >= PDF_ZOOM.max : fontSize >= FONT.max)} onClick={() => changeSize(FONT.step)}>{pdf ? '+' : <>A<span>+</span></>}</button>
        </div>
        <button className="icon-button bookmark-toolbar" aria-label="添加书签" title="添加书签 (Ctrl+D)" disabled={!book || book.empty || busy} onClick={() => void addBookmark()}><svg width="19" height="21" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M6 3h12v18l-6-4-6 4V3Z" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" /><path d="M9 9h6M12 6v6" stroke="currentColor" strokeWidth="1.4" /></svg></button>
        <button className="open-button" aria-label="打开文件" disabled={!ready} onClick={() => void open()} title="打开电子书 (Ctrl+O)"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v2M3 7v12h16l3-9H7l-4 9" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" /></svg><span>打开文件</span></button>
        <Timer initial={timer} onError={setWarning} />
      </div>
    </header>
    {warning && <div className="notice warning" role="alert"><span>{warning}</span><button aria-label="关闭保存提示" onClick={() => setWarning('')}>×</button></div>}
    {message && <div className="notice" role="alert"><span>{message}</span><button aria-label="关闭提示" onClick={() => setMessage('')}>×</button></div>}
    <div className="workspace">
      {preferences.sidebarVisible && <><button className="sidebar-scrim" aria-label="收起阅读菜单" onClick={toggleSidebar} /><Sidebar library={library} book={book} tab={tab} onTab={setTab} loading={busy} onOpen={(id) => void open(id)} onJump={jump} onAddBookmark={() => void addBookmark()} onRemoveBookmark={(id) => void removeBookmark(id)} /></>}
      <main className="main-content" aria-busy={busy}>
        {book && !book.empty ? pdf ? <Suspense fallback={<div className="pdf-opening">正在准备 PDF…</div>}><PdfReader key={`${book.id}:${documentKey}`} ref={reader} document={book} scale={preferences.pdfScale} onPosition={position} onReady={pdfReady} onLoaded={() => setPdfBusy(false)} onError={(text) => { setPdfBusy(false); setMessage(text); }} /></Suspense> : <Reader key={`${book.id}:${documentKey}`} ref={reader} document={book} fontSize={fontSize} onPosition={position} /> : <div className="welcome">
          <div className="welcome-art"><div className="art-orbit" /><BookIcon large /><span className="art-dot" /></div><div className="eyebrow">把时间留给阅读</div>
          <h1>{book?.empty ? '这一页，还是空白' : '好故事，从这里翻开'}</h1><p>{book?.empty ? '这个文件没有可阅读的内容。换一份文字，继续阅读。' : '打开一本本地电子书，让文字慢慢铺开。'}<br />{!book?.empty && '下次回来，依然是你读到的那一页。'}</p>
          <button className="primary-button" disabled={!ready} onClick={() => void open()}>打开电子书 <span aria-hidden="true">↗</span></button><div className="welcome-hint">TXT · EPUB · PDF <span> / </span> 仅在本地读取</div>
        </div>}
        {busy && <div className="loading-overlay" role="status"><span className="spinner" /><span>正在打开电子书…</span></div>}
      </main>
    </div>
    {toast && <div className="toast" role="status">✓ {toast}</div>}
    <footer className="statusbar"><span className="status-left"><span className="status-dot" />{book ? book.empty ? '空文件' : pdf ? `PDF · ${book.length} 页` : `${book.encoding} · ${book.length.toLocaleString()} 字符` : '你的文字，只留在本地'}</span>
      {book && !book.empty ? <span className="reading-progress" aria-label="阅读进度"><span>{pdf ? `第 ${anchor.offset + 1} / ${book.length} 页` : `已读 ${progress}%`}</span><span className="progress-track"><i style={{ width: `${progress}%` }} /></span></span> : <span className="footer-caption">简单一点，读得久一点。</span>}
    </footer>
  </div>;
}
