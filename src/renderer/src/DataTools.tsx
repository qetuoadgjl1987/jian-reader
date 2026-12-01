import { Modal } from './Modal';
import { useState } from 'react';
import { TXT_ENCODINGS, type BackupPreview, type BackupResult, type OpenResult, type ReaderDocument, type TxtEncoding } from '../../shared/types';

export function DataTools({ book, save, apply, onMerge, onError }: { book: ReaderDocument | null; save(): Promise<void>; apply(result: OpenResult): void; onMerge(result: BackupResult): void; onError(message: string): void }) {
  const [preview, setPreview] = useState<BackupPreview>(), [choices, setChoices] = useState<Record<string, 'local' | 'incoming'>>({}), [settings, setSettings] = useState(false), [busy, setBusy] = useState(false);
  const [encodingOpen, setEncodingOpen] = useState(false), [encoding, setEncoding] = useState<TxtEncoding>('auto'), [sample, setSample] = useState(''), [sampled, setSampled] = useState(false);
  const backup = async (action: 'export' | 'preview' | 'merge') => {
    setBusy(true);
    try {
      await save();
      const result = await window.reader.backup(action === 'merge' ? { action, choices, settings } : { action });
      if (result.error) onError(result.error);
      else if (result.preview) { setPreview(result.preview); setChoices(Object.fromEntries(result.preview.conflicts.map(({ id }) => [id, 'local']))); setSettings(false); }
      else if (!result.cancelled) { if (action === 'merge') { onMerge(result); setPreview(undefined); } else onError('阅读数据已导出。'); }
    } catch { onError('数据操作失败，原记录已保留。'); }
    finally { setBusy(false); }
  };
  const cancelEncoding = () => { if (!book || busy) return; void window.reader.encoding({ action: 'cancel', id: book.id }); setEncodingOpen(false); setSample(''); setSampled(false); };
  const changeEncoding = async (confirm: boolean) => {
    if (!book) return; setBusy(true); setSampled(false);
    try {
      if (confirm) await save();
      const result = await window.reader.encoding({ action: confirm ? 'confirm' : 'preview', id: book.id, encoding });
      if (result.status === 'error') onError(result.message);
      else if (result.status === 'opened') {
        if (confirm) { apply(result); setEncodingOpen(false); }
        else { setSample(result.document.blocks.map((block) => block.text).join('').slice(0, 4000)); setSampled(true); }
      }
    } catch { onError('编码操作未完成，请重试。'); }
    finally { setBusy(false); }
  };
  return <>
    <button className="plain-small" disabled={busy} onClick={() => void backup('export')}>导出阅读数据</button>
    <button className="plain-small" disabled={busy} onClick={() => void backup('preview')}>导入阅读数据</button>
    {book?.format === 'txt' && <button className="plain-small" onClick={() => { setEncoding(book.txtEncoding || 'auto'); setEncodingOpen(true); setSample(''); setSampled(false); }}>TXT 编码</button>}
    {preview && <Modal><div className="alarm-backdrop"><section className="alarm-dialog data-dialog" role="dialog" aria-label="数据导入预览"><h2>检查阅读数据</h2><p>共 {preview.books} 本书、{preview.bookmarks} 条书签，将新增 {preview.added} 本。<br />不包含原书；新增书籍需定位原文件。不会恢复计时或闹钟。</p>
      <div className="conflict-list">{preview.conflicts.map(({ id, name }) => <label key={id}>{name}<select aria-label={`冲突处理 ${name}`} value={choices[id]} onChange={(event) => setChoices({ ...choices, [id]: event.target.value as 'local' | 'incoming' })}><option value="local">保留本机进度和书签</option><option value="incoming">采用备份进度，合并书签</option></select></label>)}</div>
      <label><input type="checkbox" checked={settings} onChange={(event) => setSettings(event.target.checked)} />同时采用备份的排版与界面设置</label>
      <div className="dialog-actions"><button className="plain-small" data-escape disabled={busy} onClick={() => { setPreview(undefined); void window.reader.backup({ action: 'cancel' }); }}>取消导入</button><button className="solid-small" disabled={busy} onClick={() => void backup('merge')}>{busy ? '正在合并…' : '确认合并'}</button></div>
    </section></div></Modal>}
    {encodingOpen && <Modal><div className="alarm-backdrop"><section className="alarm-dialog data-dialog" role="dialog" aria-label="TXT 编码预览"><h2>选择 TXT 编码</h2><p>先预览再应用。预览和取消保留当前正文、进度与书签。</p><select aria-label="TXT 编码选择" value={encoding} disabled={busy} onChange={(event) => { setEncoding(event.target.value as TxtEncoding); setSampled(false); setSample(''); }}>{TXT_ENCODINGS.map((item) => <option key={item} value={item}>{item === 'auto' ? '自动识别' : item.toUpperCase().replace('UTF8', 'UTF-8')}</option>)}</select>
      <button className="plain-small" disabled={busy} onClick={() => void changeEncoding(false)}>预览编码</button><pre aria-label="编码预览正文">{sample || '预览内容将显示在这里；错误编码会给出提示。'}</pre>
      <div className="dialog-actions"><button className="plain-small" data-escape disabled={busy} onClick={cancelEncoding}>取消编码修改</button><button className="solid-small" disabled={busy || !sampled} onClick={() => void changeEncoding(true)}>应用编码</button></div>
    </section></div></Modal>}
  </>;
}
