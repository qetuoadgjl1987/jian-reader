import { useEffect, useRef, useState } from 'react';
import { FONT, type Anchor, type ReaderDocument, type OpenResult } from '../../shared/types';
import { Reader, type ReaderHandle } from './Reader';

function BookIcon({ large = false }: { large?: boolean }) {
  return <svg width={large ? 72 : 25} height={large ? 72 : 25} viewBox="0 0 48 48" fill="none" aria-hidden="true"><path d="M24 12C18 8 10 8 5 10v28c6-2 13-2 19 2 6-4 13-4 19-2V10c-5-2-13-2-19 2Zm0 0v28" stroke="currentColor" strokeWidth="2.2" strokeLinejoin="round" /><path d="M11 17c3-.6 5-.3 8 1m-8 6c3-.6 5-.3 8 1m10-7c3-1.3 5-1.6 8-1m-8 8c3-1.3 5-1.6 8-1" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>;
}
export function App() {
  const [book, setBook] = useState<ReaderDocument | null>(null);
  const [documentKey, setDocumentKey] = useState(0);
  const [fontSize, setFontSize] = useState<number>(FONT.initial);
  const [loading, setLoading] = useState(true);
  const [ready, setReady] = useState(false);
  const [message, setMessage] = useState('');
  const [warning, setWarning] = useState('');
  const [anchor, setAnchor] = useState<Anchor>({ offset: 0, top: 0 });
  const reader = useRef<ReaderHandle>(null);
  const current = useRef({ book, fontSize, anchor }); current.current = { book, fontSize, anchor };
  const saveTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const opening = useRef(0);
  const closing = useRef(false);
  const initialized = useRef(false);

  const save = async (capture = true) => {
    clearTimeout(saveTimer.current);
    if (!initialized.current) return;
    const state = current.current;
    const position = capture && state.book && !state.book.empty ? reader.current?.capture() || state.anchor : state.anchor;
    try {
      const result = await window.reader.save({ fontSize: state.fontSize, ...(state.book ? { position: { id: state.book.id, anchor: position } } : {}) });
      if (result.error) setWarning(result.error);
    } catch { setWarning('无法保存阅读进度，请重试。当前阅读仍可继续。'); }
  };
  const apply = (result: OpenResult) => {
    if (result.status === 'opened') {
      const next = result.document;
      setDocumentKey((key) => key + 1);
      setBook(next); setAnchor(next.anchor);
      current.current = { ...current.current, book: next, anchor: next.anchor };
      setMessage(next.changed ? '正文发生变化，已从开头打开。' : '');
    } else if (result.status === 'error') setMessage(result.message);
  };
  const open = async () => {
    if (!initialized.current) return;
    const token = ++opening.current;
    setLoading(true);
    await save();
    if (closing.current) return;
    try { const result = await window.reader.openFile(); if (token === opening.current && !closing.current) apply(result); }
    catch { if (token === opening.current) setMessage('打开文件失败，请重新选择。'); }
    finally { if (token === opening.current) setLoading(false); }
  };
  const openRef = useRef(open); openRef.current = open;
  const saveRef = useRef(save); saveRef.current = save;
  useEffect(() => {
    let active = true;
    window.reader.bootstrap().then(({ fontSize: size, result, warning: notice }) => {
      if (!active) return;
      setFontSize(size); current.current.fontSize = size; apply(result); if (notice) setWarning(notice);
    }).catch(() => { if (active) setMessage('初始化失败，请尝试打开文件。'); }).finally(() => { if (active) { initialized.current = true; setReady(true); setLoading(false); } });
    const offWarning = window.reader.onWarning(setWarning);
    const offClosing = window.reader.onClosing(() => {
      closing.current = true;
      void saveRef.current().finally(() => window.reader.closeReady());
    });
    const keydown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'o') { event.preventDefault(); void openRef.current(); }
    };
    window.addEventListener('keydown', keydown);
    return () => { active = false; offWarning(); offClosing(); window.removeEventListener('keydown', keydown); clearTimeout(saveTimer.current); };
  }, []);
  const position = (next: Anchor) => {
    setAnchor(next); current.current.anchor = next;
    clearTimeout(saveTimer.current);
    if (!closing.current) saveTimer.current = setTimeout(() => { void saveRef.current(false); }, 500);
  };
  const changeFont = (delta: number) => {
    const nextAnchor = reader.current?.capture() || current.current.anchor;
    const size = Math.max(FONT.min, Math.min(FONT.max, current.current.fontSize + delta));
    current.current = { ...current.current, fontSize: size, anchor: nextAnchor };
    setFontSize(size); setAnchor(nextAnchor); void save(false);
  };
  const progress = book?.length ? Math.min(100, Math.round(anchor.offset / Math.max(1, book.length - 1) * 100)) : 0;
  return <div className="app-shell">
    <header className="toolbar">
      <div className="brand"><BookIcon /><span>简读</span><span className="brand-caption">TXT READER</span></div>
      <div className="toolbar-divider" />
      <div className="current-file" title={book?.name || '本地 TXT 阅读器'}>{book?.name || '一页文字，一段自己的时间'}</div>
      <div className="toolbar-actions">
        <div className="font-control" role="group" aria-label="字号调整">
          <button aria-label="缩小字号" title="缩小字号" disabled={!ready || fontSize <= FONT.min} onClick={() => changeFont(-FONT.step)}>A<span>−</span></button>
          <output aria-label="当前字号">{fontSize}</output>
          <button aria-label="放大字号" title="放大字号" disabled={!ready || fontSize >= FONT.max} onClick={() => changeFont(FONT.step)}>A<span>+</span></button>
        </div>
        <button className="open-button" disabled={!ready} onClick={() => void open()} title="打开 TXT 文件 (Ctrl+O)"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v2M3 7v12h16l3-9H7l-4 9" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" /></svg><span>打开文件</span></button>
      </div>
    </header>
    {warning && <div className="notice warning" role="alert"><span>{warning}</span><button aria-label="关闭保存提示" onClick={() => setWarning('')}>×</button></div>}
    {message && <div className="notice" role="alert"><span>{message}</span><button aria-label="关闭提示" onClick={() => setMessage('')}>×</button></div>}
    <main className="main-content" aria-busy={loading}>
      {book && !book.empty ? <Reader key={`${book.id}:${documentKey}`} ref={reader} document={book} fontSize={fontSize} onPosition={position} /> : <div className="welcome">
        <div className="welcome-art"><div className="art-orbit" /><BookIcon large /><span className="art-dot" /></div>
        <div className="eyebrow">把时间留给阅读</div>
        <h1>{book?.empty ? '这一页，还是空白' : '好故事，从这里翻开'}</h1>
        <p>{book?.empty ? '这个文件没有可阅读的内容。换一份文字，继续阅读。' : '打开一本本地小说，让文字慢慢铺开。'}<br />{!book?.empty && '下次回来，依然是你读到的那一页。'}</p>
        <button className="primary-button" disabled={!ready} onClick={() => void open()}>打开 TXT 文件 <span aria-hidden="true">↗</span></button>
        <div className="welcome-hint">UTF-8 · GBK · GB18030 <span> / </span> 仅在本地读取</div>
      </div>}
      {loading && <div className="loading-overlay" role="status"><span className="spinner" /><span>正在打开文字…</span></div>}
    </main>
    <footer className="statusbar">
      <span className="status-left"><span className="status-dot" />{book ? book.empty ? '空文件' : `${book.encoding} · ${book.length.toLocaleString()} 字符` : '你的文字，只留在本地'}</span>
      {book && !book.empty ? <span className="reading-progress" aria-label="阅读进度"><span>已读 {progress}%</span><span className="progress-track"><i style={{ width: `${progress}%` }} /></span></span> : <span className="footer-caption">简单一点，读得久一点。</span>}
    </footer>
  </div>;
}
