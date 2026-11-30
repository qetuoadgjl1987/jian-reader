import type { Anchor, LibraryEntry, ReaderDocument } from '../../shared/types';

export function Sidebar({ library, book, tab, onTab, onOpen, onJump, onAddBookmark, onRemoveBookmark, loading }: {
  library: LibraryEntry[]; book: ReaderDocument | null; tab: 'library' | 'bookmarks'; loading: boolean;
  onTab(tab: 'library' | 'bookmarks'): void; onOpen(id: string): void; onJump(anchor: Anchor): void; onAddBookmark(): void; onRemoveBookmark(id: string): void;
}) {
  const marks = library.find((entry) => entry.id === book?.id)?.bookmarks || [];
  return <aside className="sidebar" aria-label="阅读菜单">
    <div className="sidebar-tabs" role="tablist" aria-label="阅读菜单分类"><button role="tab" aria-selected={tab === 'library'} onClick={() => onTab('library')}>我的书库 <span>{library.length}</span></button><button role="tab" aria-selected={tab === 'bookmarks'} onClick={() => onTab('bookmarks')}>书签 <span>{marks.length}</span></button></div>
    {tab === 'library' ? <div className="sidebar-body" role="tabpanel" aria-label="我的书库">
      <div className="sidebar-eyebrow">RECENT READS <span>最近阅读</span></div>
      {!library.length ? <div className="sidebar-empty">这里会留下你读过的书。<br />从右上角打开第一本吧。</div> : <ul className="library-list">{library.map((entry) => <li key={entry.id}><button className={`library-item ${entry.id === book?.id ? 'active' : ''}`} aria-label={`阅读 ${entry.name}`} aria-current={entry.id === book?.id ? 'true' : undefined} disabled={loading} onClick={() => onOpen(entry.id)} title={entry.title ? `${entry.title}\n${entry.name}` : entry.name}>
        <span className={`book-spine format-${entry.format}`} aria-hidden="true"><span>{entry.format.toUpperCase()}</span></span><span className="library-description"><strong>{entry.title || entry.name.replace(/\.(txt|epub|pdf)$/i, '')}</strong><small>{entry.format.toUpperCase()}<i>·</i>{entry.format === 'pdf' ? `第 ${Math.min(entry.length, entry.anchor.offset + 1)} 页` : `已读 ${entry.length ? Math.min(100, Math.round(entry.anchor.offset / Math.max(1, entry.length - 1) * 100)) : 0}%`}{entry.bookmarks.length > 0 && ` · ${entry.bookmarks.length} 书签`}</small></span>
      </button></li>)}</ul>}
      <div className="sidebar-footnote">只在本地记录，不会复制原文件。<br />移动或删除文件后，需要重新导入。</div>
    </div> : <div className="sidebar-body" role="tabpanel" aria-label="当前书籍书签">
      <div className="bookmark-book-name" title={book?.name}>{book?.title || book?.name || '先打开一本书'}</div>
      <button className="add-bookmark-sidebar" disabled={!book || book.empty || loading} onClick={onAddBookmark}>＋ 为当前位置添加书签</button>
      {!marks.length ? <div className="sidebar-empty">把想再读一遍的地方，<br />轻轻留在这里。</div> : <ul className="bookmark-list">{marks.map((mark, index) => <li key={mark.id}><button className="bookmark-jump" aria-label={`跳转书签 ${mark.label}`} disabled={loading} onClick={() => onJump(mark.anchor)}><span className="bookmark-index">{String(index + 1).padStart(2, '0')}</span><span><strong>{mark.label}</strong><small>{book?.format === 'pdf' ? `第 ${mark.anchor.offset + 1} 页` : `${book?.length ? Math.round(mark.anchor.offset / Math.max(1, book.length - 1) * 100) : 0}% 处`} · {new Date(mark.createdAt).toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' })}</small></span></button><button className="bookmark-delete" aria-label={`删除书签 ${mark.label}`} title="删除书签" onClick={() => onRemoveBookmark(mark.id)}>×</button></li>)}</ul>}
    </div>}
  </aside>;
}
