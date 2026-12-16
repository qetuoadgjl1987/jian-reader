import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { FONT, PDF_ZOOM, DEFAULT_PREFERENCES, FORMAT_LABEL, type Anchor, type ReaderDocument, type OpenResult, type LibraryEntry, type Preferences, type TimerSnapshot, type ManageCommand, type BatchProgress } from '../../shared/types';
import { blockAt } from '../../core/position';
import { Reader, type ReaderHandle } from './Reader';
import { PinchLocked } from './useDocumentPinch';
import { Sidebar, type SidebarTab } from './Sidebar';
import { Timer } from './Timer';
import { Settings } from './Settings';
import { DataTools } from './DataTools';
import { NavigationHistory } from '../../core/navigation';
import { searchText, type SearchMatch } from '../../core/search';
const PdfReader = lazy(() => import('./PdfReader').then((module) => ({ default: module.PdfReader })));

function BookIcon({ large = false }: { large?: boolean }) {
  return <svg width={large ? 72 : 25} height={large ? 72 : 25} viewBox="0 0 48 48" fill="none" aria-hidden="true"><path d="M24 12C18 8 10 8 5 10v28c6-2 13-2 19 2 6-4 13-4 19-2V10c-5-2-13-2-19 2Zm0 0v28" stroke="currentColor" strokeWidth="2.2" strokeLinejoin="round" /><path d="M11 17c3-.6 5-.3 8 1m-8 6c3-.6 5-.3 8 1m10-7c3-1.3 5-1.6 8-1m-8 8c3-1.3 5-1.6 8-1" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>;
}
const pinchLockKey = 'jian-reader.pinchLocked';
export function App() {
  const [pinchLocked, setPinchLocked] = useState(() => {
    try { return !!window.reader.platform && localStorage.getItem(pinchLockKey) === 'true'; }
    catch { return false; }
  });
  const [mobileToolsOpen, setMobileToolsOpen] = useState(false);
  const nativeBack = useRef<() => void>(() => {});
  const [focusMode, setFocusMode] = useState(false), [batchProgress, setBatchProgress] = useState<BatchProgress>();
  const [book, setBook] = useState<ReaderDocument | null>(null), [documentKey, setDocumentKey] = useState(0);
  const [fontSize, setFontSize] = useState<number>(FONT.initial), [loading, setLoading] = useState(true), [ready, setReady] = useState(false), [pdfBusy, setPdfBusy] = useState(false);
  const [library, setLibrary] = useState<LibraryEntry[]>([]), [preferences, setPreferences] = useState<Preferences>({ ...DEFAULT_PREFERENCES });
  const [tab, setTab] = useState<SidebarTab>('library');
  const [searchOpen, setSearchOpen] = useState(false), [query, setQuery] = useState(''), [matches, setMatches] = useState<SearchMatch[]>([]), [matchIndex, setMatchIndex] = useState(0), [searching, setSearching] = useState(false);
  const [confirmation, setConfirmation] = useState<ManageCommand | null>(null), [managing, setManaging] = useState(false), [pageInput, setPageInput] = useState('');
  const [relocationChoice, setRelocationChoice] = useState<string | null>(null);
  const [systemDark, setSystemDark] = useState(window.matchMedia('(prefers-color-scheme: dark)').matches);
  const history = useRef(new NavigationHistory()), [, historyVersion] = useState(0), searchInput = useRef<HTMLInputElement>(null);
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
      setMatches([]); setQuery(''); setPageInput('');
      setRelocationChoice(null);
      setMessage([next.changed ? '文件内容变化或旧记录尚未核对，旧进度和书签已备份保留。请核对当前位置，选择保留或重置。' : '', ...(next.notices || [])].filter(Boolean).join(' '));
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
        if (id && result.status === 'opened' && window.matchMedia(window.reader.platform ? '(max-width: 899px)' : '(max-width: 760px)').matches) void persistPreferences({ sidebarVisible: false });
      }
    } catch { if (token === opening.current) setMessage('打开文件失败，请重新选择。'); }
    finally { if (token === opening.current) setLoading(false); }
  };
  const openRef = useRef(open); openRef.current = open;
  const saveRef = useRef(save); saveRef.current = save;
  const extraKeys = useRef<(event: KeyboardEvent) => void>(() => {});
  const addBookmarkRef = useRef<() => void>(() => {});
  useEffect(() => {
    let active = true;
    window.reader.bootstrap().then(({ fontSize: size, result, warning: notice, library: entries, preferences: prefs, timer: clock }) => {
      if (!active) return;
      setFontSize(size); current.current.fontSize = size; setLibrary(entries); setPreferences(prefs); preferencesRef.current = prefs; setTimer(clock); apply(result); if (notice) setWarning(notice);
    }).catch(() => { if (active) setMessage('初始化失败，请尝试打开文件。'); }).finally(() => { if (active) { initialized.current = true; setReady(true); setLoading(false); } });
    const offBatch = window.reader.onBatch((progress) => { setBatchProgress(progress); if (progress.library) setLibrary(progress.library); });
    const offWarning = window.reader.onWarning(setWarning);
    const offClosing = window.reader.onClosing(() => { closing.current = true; void saveRef.current().finally(() => window.reader.closeReady()); });
    const offBackground = window.reader.onBackground?.(() => { void saveRef.current(); });
    const offBack = window.reader.onBack?.(() => nativeBack.current());
    const keydown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      extraKeys.current(event);
      if (event.defaultPrevented || document.querySelector('.alarm-backdrop') || (event.target as HTMLElement)?.closest('input, textarea, select, [contenteditable=true]')) return;
      if (!(event.ctrlKey || event.metaKey)) return;
      if (event.key.toLowerCase() === 'o') { event.preventDefault(); void openRef.current(); }
      if (event.key.toLowerCase() === 'd') { event.preventDefault(); addBookmarkRef.current(); }
      if (event.key.toLowerCase() === 'f') { event.preventDefault(); setSearchOpen(true); setTimeout(() => searchInput.current?.focus(), 0); }
    };
    window.addEventListener('keydown', keydown);
    return () => { active = false; offBatch(); offWarning(); offClosing(); offBackground?.(); offBack?.(); window.removeEventListener('keydown', keydown); clearTimeout(saveTimer.current); clearTimeout(toastTimer.current); };
  }, []);
  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)'), changed = () => setSystemDark(media.matches);
    media.addEventListener('change', changed); return () => media.removeEventListener('change', changed);
  }, []);
  useEffect(() => {
    let cancelled = false;
    setMatches([]); setMatchIndex(0);
    if (!searchOpen || !query || !book || pdfBusy) { setSearching(false); return; }
    setSearching(true);
    const timeout = setTimeout(() => {
      void (async () => {
        try {
          const results = book.format === 'pdf' ? await reader.current?.search?.(query, () => cancelled) || [] : await searchText(book.blocks.map((block) => block.text).join(''), query, () => cancelled);
          if (!cancelled) { setMatches(results); setSearching(false); if (results.length) revealMatch(results[0]); }
        } catch { if (!cancelled) { setSearching(false); setWarning('搜索未完成，请重新输入关键词。'); } }
      })();
    }, 180);
    return () => { cancelled = true; clearTimeout(timeout); };
  }, [query, searchOpen, documentKey, pdfBusy]);
  const position = (next: Anchor) => {
    setAnchor(next); current.current.anchor = next;
    setLibrary((entries) => entries.map((entry) => entry.id === current.current.book?.id ? { ...entry, anchor: next } : entry));
    clearTimeout(saveTimer.current);
    if (!closing.current) saveTimer.current = setTimeout(() => { void saveRef.current(false); }, 500);
  };
  const toggleSidebar = () => { reader.current?.capture(); void persistPreferences({ sidebarVisible: !preferencesRef.current.sidebarVisible }); };
  const togglePinchLock = () => {
    const locked = !pinchLocked;
    setPinchLocked(locked);
    notify(locked ? '已锁定双指缩放，仍可使用加减按钮' : '已开启双指缩放');
    try { localStorage.setItem(pinchLockKey, String(locked)); }
    catch { setWarning('双指缩放设置仅在本次使用时有效。'); }
  };
  const changeSize = (delta: number) => {
    const nextAnchor = reader.current?.capture() || current.current.anchor;
    if (current.current.book?.format === 'pdf') {
      const scale = Math.max(PDF_ZOOM.min, Math.min(PDF_ZOOM.max, Math.round((preferencesRef.current.pdfScale + delta / FONT.step * PDF_ZOOM.step) * 100) / 100));
      void persistPreferences({ pdfScale: scale, pdfMode: 'manual' }); return;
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
  const remember = () => { const id = current.current.book?.id; if (id) { history.current.push(id, reader.current?.capture() || current.current.anchor); historyVersion((version) => version + 1); } };
  const jump = (target: Anchor, record = true, focus = true) => { if (record) remember(); reader.current?.restore(target); position(target); if (focus) document.querySelector<HTMLElement>('.reader-viewport')?.focus({ preventScroll: true }); };
  const goBack = () => { const id = current.current.book?.id, target = id && history.current.pop(id); if (target) jump(target, false); historyVersion((version) => version + 1); };
  const revealMatch = (match: SearchMatch) => {
    if (current.current.book?.format === 'pdf') { remember(); reader.current?.reveal?.(match); }
    else jump({ offset: match.offset, top: 60 }, true, false);
  };
  const cycleMatch = (delta: number) => { if (matches.length) { const next = (matchIndex + delta + matches.length) % matches.length; setMatchIndex(next); revealMatch(matches[next]); } };
  const manage = async (command: ManageCommand) => {
    setManaging(true); await save();
    try {
      const result = await window.reader.manage(command); setLibrary(result.library);
      if (result.error) { setWarning(result.error); return; }
      if (command.fileId === current.current.book?.id) {
        if (command.action === 'remove') { clearTimeout(saveTimer.current); current.current.book = null; setBook(null); setMessage(''); setMatches([]); history.current.clear(command.fileId); }
        else { setBook((book) => book && ({ ...book, changed: false })); setMessage('旧记录已保留备份。'); if (command.action === 'reset') jump({ offset: 0, top: 0 }, false); }
      }
      setConfirmation(null);
    } catch { setWarning('操作失败，旧记录已保留，请重试。'); }
    finally { setManaging(false); }
  };
  const relocate = async (id: string, asNew = false) => {
    const token = ++opening.current; setLoading(true); await save();
    try { const result = await window.reader.relocate(id, asNew); if (token === opening.current && !closing.current) { apply(result); setRelocationChoice(result.status === 'error' && result.message.startsWith('无法确认是同一本书') ? id : null); } }
    catch { setWarning('定位未完成，旧记录已保留。'); }
    finally { if (token === opening.current) setLoading(false); }
  };
  const pdfReady = (pages: number) => {
    const currentBook = current.current.book; if (!currentBook || currentBook.format !== 'pdf') return;
    pageCount.current = pages; const next = { ...currentBook, length: pages }; current.current.book = next; setBook(next);
    setLibrary((entries) => entries.map((entry) => entry.id === next.id ? { ...entry, length: pages } : entry)); void save(false);
  };
  const toggleFocus = () => {
    const target = reader.current?.capture() || current.current.anchor;
    setFocusMode((value) => !value);
    requestAnimationFrame(() => { reader.current?.restore(target); document.querySelector<HTMLElement>('.reader-viewport')?.focus({ preventScroll: true }); });
  };
  extraKeys.current = (event) => {
    if (event.key === 'Escape') {
      const modal = document.querySelector('.alarm-backdrop');
      if (modal) { event.preventDefault(); (modal.querySelector('[data-escape]') as HTMLButtonElement)?.click(); return; }
      const panel = document.querySelector('.settings-panel, .timer-panel');
      if (panel) { event.preventDefault(); (panel.querySelector('.panel-heading button') as HTMLButtonElement)?.click(); return; }
      if (searchOpen) { event.preventDefault(); setSearchOpen(false); return; }
      if (mobileToolsOpen) { event.preventDefault(); setMobileToolsOpen(false); return; }
      event.preventDefault(); if (focusMode) toggleFocus(); else void window.reader.fullscreen('exit'); return;
    }
    if (event.key === 'F11') { event.preventDefault(); void window.reader.fullscreen('toggle'); return; }
    if (document.querySelector('.alarm-backdrop') || (event.target as HTMLElement)?.closest('input, textarea, select, button, a, [contenteditable=true]')) return;
    if (event.altKey && event.key === 'ArrowLeft') { event.preventDefault(); goBack(); return; }
    if (['PageDown', 'PageUp', ' '].includes(event.key) && !event.ctrlKey && !event.metaKey && !event.altKey) {
      const viewport = document.querySelector<HTMLElement>('.reader-viewport');
      if (viewport) { event.preventDefault(); viewport.scrollBy({ top: viewport.clientHeight * .9 * (event.key === 'PageUp' || (event.key === ' ' && event.shiftKey) ? -1 : 1), behavior: 'instant' }); }
    }
  };
  const dropFiles = async (files: File[]) => {
    const token = ++opening.current; setLoading(true); await save();
    try { const result = await window.reader.importDropped(files); if (token === opening.current && !closing.current) apply(result); }
    catch { setWarning('拖拽导入失败，请使用打开文件入口。'); }
    finally { if (token === opening.current) setLoading(false); }
  };
  nativeBack.current = () => {
    if (document.querySelector('.alarm-backdrop,.settings-panel,.timer-panel') || searchOpen || mobileToolsOpen || focusMode || window.reader.fullscreenActive) {
      extraKeys.current(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true })); return;
    }
    if (preferences.sidebarVisible && matchMedia('(max-width:899px)').matches) { toggleSidebar(); return; }
    void save().then(() => window.reader.minimize?.());
  };
  const pdf = book?.format === 'pdf', busy = loading || pdfBusy;
  const lockLabel = pinchLocked ? '解锁双指缩放' : '锁定双指缩放';
  const progress = book?.length ? Math.min(100, Math.round(anchor.offset / Math.max(1, book.length - 1) * 100)) : 0;
  const theme = preferences.theme === 'system' ? systemDark ? 'dark' : 'light' : preferences.theme;
  return <div className={`app-shell ${focusMode ? 'focus-mode' : ''}`} data-theme={theme} onDragOver={(event) => { event.preventDefault(); event.dataTransfer.dropEffect = 'copy'; }} onDrop={(event) => { event.preventDefault(); if (event.dataTransfer.files.length) void dropFiles(Array.from(event.dataTransfer.files)); else setMessage('请拖入本地文件，不支持文本或 URL。'); }}>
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
        {window.reader.platform && <button className={`icon-button pinch-lock ${pinchLocked ? 'selected' : ''}`}
          aria-label={lockLabel} title={lockLabel} aria-pressed={pinchLocked} onClick={togglePinchLock}>
          <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
            <rect x="4" y="10" width="16" height="12" rx="2.5" />
            <path d={pinchLocked ? 'M7 10V7a5 5 0 0 1 10 0v3' : 'M7 10V7a5 5 0 0 1 10 0'} />
            <path d="M12 15v2" />
          </svg>
        </button>}
        <button className="icon-button bookmark-toolbar" aria-label="添加书签" title="添加书签 (Ctrl+D)" disabled={!book || book.empty || busy} onClick={() => void addBookmark()}><svg width="19" height="21" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M6 3h12v18l-6-4-6 4V3Z" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" /><path d="M9 9h6M12 6v6" stroke="currentColor" strokeWidth="1.4" /></svg></button>
        <button className="open-button" aria-label="打开文件" disabled={!ready} onClick={() => void open()} title="打开电子书 (Ctrl+O)"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v2M3 7v12h16l3-9H7l-4 9" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" /></svg><span>打开文件</span></button>
        <Timer initial={timer} onError={setWarning} />
        {window.reader.platform && <button className="icon-button mobile-tools-toggle" aria-label="更多阅读工具" aria-expanded={mobileToolsOpen} onClick={() => setMobileToolsOpen(!mobileToolsOpen)}>⋯</button>}
      </div>
    </header>
    {window.reader.platform && book && !focusMode && <div className="mobile-book-title">{book.title || book.name}</div>}
    {focusMode && <button className="focus-exit plain-small" onClick={toggleFocus}>{window.reader.platform ? '退出专注' : '退出专注 · Esc'}</button>}
    <div className={`reading-tools ${mobileToolsOpen ? 'mobile-tools-open' : ''}`}><button className="plain-small" onClick={() => { setMobileToolsOpen(false); toggleFocus(); }}>专注阅读</button><button className="plain-small" title="全屏阅读" onClick={() => void window.reader.fullscreen('toggle')}>全屏</button><button className="plain-small" aria-label="返回上一阅读位置" disabled={!book || !history.current.has(book.id) || busy} onClick={goBack}>← 返回</button><button className="plain-small" disabled={!book || busy} onClick={() => { setMobileToolsOpen(false); setSearchOpen(true); setTimeout(() => searchInput.current?.focus(), 0); }}>书内搜索</button><Settings preferences={preferences} onChange={(input) => { reader.current?.capture(); void persistPreferences(input); }} />
      {window.reader.platform && <><div className="mobile-font-settings"><span>{pdf ? '页面缩放' : '阅读字号'}</span><button className="plain-small" aria-label={pdf ? '缩小页面' : '缩小字号'} onClick={() => changeSize(-FONT.step)}>A−</button><output aria-label="移动端字号或缩放">{pdf ? `${Math.round(preferences.pdfScale * 100)}%` : fontSize}</output><button className="plain-small" aria-label={pdf ? '放大页面' : '放大字号'} onClick={() => changeSize(FONT.step)}>A+</button></div><button className="plain-small mobile-tools-close" onClick={() => setMobileToolsOpen(false)}>收起阅读工具</button></>}
      <DataTools key={book?.id || 'welcome'} book={book} save={save} apply={apply} onError={setWarning} onMerge={(result) => { if (result.library) { setLibrary(result.library); const entry = result.library.find((item) => item.id === current.current.book?.id); if (entry) jump(entry.anchor, false); } if (result.preferences) { setPreferences(result.preferences); preferencesRef.current = result.preferences; } if (result.fontSize) { setFontSize(result.fontSize); current.current.fontSize = result.fontSize; } notify('阅读数据已合并'); }} />
      {pdf && <><select aria-label="PDF 适应模式" value={preferences.pdfMode} onChange={(event) => { reader.current?.capture(); void persistPreferences({ pdfMode: event.target.value as Preferences['pdfMode'] }); }}><option value="manual">手动缩放</option><option value="width">适应宽度</option><option value="page">适应整页</option></select><form onSubmit={(event) => { event.preventDefault(); const page = Number(pageInput); if (Number.isInteger(page) && page >= 1 && page <= book.length) { jump({ offset: page - 1, top: 0 }); setPageInput(''); } else setMessage(`请输入 1–${book.length} 的页码。`); }}><input type="number" aria-label="跳转页码" min="1" max={book.length} value={pageInput} placeholder={String(anchor.offset + 1)} onChange={(event) => setPageInput(event.target.value)} /><span>/ {book.length}</span><button className="plain-small" disabled={busy}>跳页</button></form></>}
    </div>
    {searchOpen && <div className="search-bar" role="search"><input ref={searchInput} aria-label="书内搜索关键词" placeholder="搜索整本书 · Ctrl+F" value={query} maxLength={500} onChange={(event) => setQuery(event.target.value)} onKeyDown={(event) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setSearchOpen(false); } if (event.key === 'Enter') cycleMatch(event.shiftKey ? -1 : 1); }} /><output aria-label="搜索结果数量" aria-live="polite">{searching ? '正在搜索全文…' : query ? matches.length ? `${matchIndex + 1} / ${matches.length}` : pdf ? '无结果；扫描页无文字层时无法搜索（不含 OCR）' : '无结果' : '输入关键词'}</output><button aria-label="上一个搜索结果" disabled={!matches.length || searching} onClick={() => cycleMatch(-1)}>↑</button><button aria-label="下一个搜索结果" disabled={!matches.length || searching} onClick={() => cycleMatch(1)}>↓</button><button aria-label="关闭搜索" onClick={() => setSearchOpen(false)}>×</button></div>}
    {batchProgress && <details className="import-report" open={batchProgress.running}><summary>导入 {batchProgress.items.length} / {batchProgress.total} · 成功 {batchProgress.items.filter((item) => item.status === 'success').length} · 失败 {batchProgress.items.filter((item) => item.status === 'error').length}{batchProgress.running ? ' · 正在处理' : ' · 已结束'}</summary>{batchProgress.running && <button className="plain-small" onClick={() => void window.reader.cancelImport()}>取消剩余导入</button>}<ul>{batchProgress.items.map((item, index) => <li key={index}>{item.status === 'success' ? '✓' : item.status === 'duplicate' ? '↪' : '×'} {item.name}{item.message && `：${item.message}`}</li>)}</ul></details>}
    {warning && <div className="notice warning" role="alert"><span>{warning}</span><button aria-label="关闭保存提示" onClick={() => setWarning('')}>×</button></div>}
    {message && <div className="notice" role="alert"><span>{message}</span><button aria-label="关闭提示" onClick={() => setMessage('')}>×</button></div>}
    {book?.changed && <div className="notice recovery-notice"><span>旧进度与书签仍可恢复，重置需要确认。</span><button className="plain-small" disabled={managing} onClick={() => void manage({ action: 'keep', fileId: book.id })}>保留进度继续阅读</button><button className="plain-small" disabled={managing} onClick={() => setConfirmation({ action: 'reset', fileId: book.id })}>重置进度与书签</button></div>}
    {relocationChoice && <div className="notice recovery-notice"><span>所选文件未关联原书。可以作为新书导入，原记录仍保留。</span><button className="plain-small" disabled={busy} onClick={() => void relocate(relocationChoice, true)}>作为新书导入</button><button className="plain-small" onClick={() => setRelocationChoice(null)}>保留旧记录</button></div>}
    <div className="workspace">
      {preferences.sidebarVisible && !focusMode && <><button className="sidebar-scrim" aria-label="收起阅读菜单" onClick={toggleSidebar} /><Sidebar library={library} book={book} tab={tab} onTab={setTab} loading={busy || managing} chaptersEnabled={preferences.txtChapters} onRemove={(id) => setConfirmation({ action: 'remove', fileId: id })} onRelocate={(id) => void relocate(id)} onOpen={(id) => void open(id)} onJump={jump} onAddBookmark={() => void addBookmark()} onRemoveBookmark={(id) => void removeBookmark(id)} /></>}
      <main className="main-content" aria-busy={busy}>
        <PinchLocked.Provider value={pinchLocked}>
        {book && !book.empty ? pdf ? <Suspense fallback={<div className="pdf-opening">正在准备 PDF…</div>}><PdfReader key={`${book.id}:${documentKey}`} ref={reader} document={book} scale={preferences.pdfScale} mode={preferences.pdfMode} onZoom={pdfScale => void persistPreferences({ pdfScale, pdfMode: 'manual' })} matches={matches} onOutline={(toc) => setBook((current) => current && ({ ...current, toc }))} onPosition={position} onReady={pdfReady} onLoaded={() => setPdfBusy(false)} onError={(text) => { setPdfBusy(false); setMessage(text); }} /></Suspense> : <Reader key={`${book.id}:${documentKey}`} ref={reader} document={book} fontSize={fontSize} onSizeChange={changeSize} preferences={preferences} matches={matches} onLink={jump} onPosition={position} /> : <div className="welcome">
          <div className="welcome-art"><div className="art-orbit" /><BookIcon large /><span className="art-dot" /></div><div className="eyebrow">把时间留给阅读</div>
          <h1>{book?.empty ? '这一页，还是空白' : '好故事，从这里翻开'}</h1><p>{book?.empty ? '这个文件没有可阅读的内容。换一份文字，继续阅读。' : '打开一本本地电子书，让文字慢慢铺开。'}<br />{!book?.empty && '下次回来，依然是你读到的那一页。'}</p>
          <button className="primary-button" disabled={!ready} onClick={() => void open()}>打开电子书 <span aria-hidden="true">↗</span></button><div className="welcome-hint">{FORMAT_LABEL}<span> / </span> 仅在本地读取</div>
        </div>}
        </PinchLocked.Provider>
        {busy && <div className="loading-overlay" role="status"><span className="spinner" /><span>正在打开电子书…</span></div>}
      </main>
    </div>
    {toast && <div className="toast" role="status">✓ {toast}</div>}
    {confirmation && <div className="alarm-backdrop"><section className="alarm-dialog" role="alertdialog" aria-label={confirmation.action === 'remove' ? '移除电子书' : '重置阅读记录'}><h2>{confirmation.action === 'remove' ? '从书库移除？' : '重置进度与书签？'}</h2><p>{confirmation.action === 'remove' ? '将移除这本书的进度和书签记录，原文件不会删除。' : '旧记录将先保存恢复副本，再从开头阅读并清空当前书签。'}</p><div><button className="plain-small" data-escape disabled={managing} onClick={() => setConfirmation(null)}>取消</button><button className="solid-small" disabled={managing} onClick={() => void manage(confirmation)}>{confirmation.action === 'remove' ? '确认移除' : '确认重置'}</button></div></section></div>}
    <footer className="statusbar"><span className="status-left"><span className="status-dot" />{book ? book.empty ? '空文件' : pdf ? `PDF · ${book.length} 页` : `${book.encoding} · ${book.length.toLocaleString()} 字符` : '你的文字，只留在本地'}</span>
      {book && !book.empty ? <span className="reading-progress" aria-label="阅读进度"><span>{pdf ? `第 ${anchor.offset + 1} / ${book.length} 页` : `已读 ${progress}%`}</span><span className="progress-track"><i style={{ width: `${progress}%` }} /></span></span> : <span className="footer-caption">简单一点，读得久一点。</span>}
    </footer>
  </div>;
}
