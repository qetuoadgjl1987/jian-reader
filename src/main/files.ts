import { promises as fs } from 'node:fs';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { createHash, randomBytes } from 'node:crypto';
import { fileId } from './identity';
import { mapLegacyAnchors } from '../core/navigation';
import { BOOK_FORMATS, FORMAT_LABEL, type OpenResult, type BookFormat, type TxtEncoding } from '../shared/types';
import { StateStore } from './store';
import { runParseWorker, type Parsed } from './parse-worker';

export class FileService {
  private request = 0;
  private worker?: Worker;
  constructor(private store: StateStore) {}
  invalidate() { this.request++; this.worker?.terminate(); this.worker = undefined; }
  async open(filename: string, relocateId?: string, options: { active?: boolean; preview?: boolean; encoding?: TxtEncoding } = {}): Promise<OpenResult> {
    const request = ++this.request;
    this.worker?.terminate();
    try {
      const extension = path.extname(filename).toLowerCase().slice(1), format = (extension === 'markdown' ? 'md' : extension === 'htm' ? 'html' : extension) as BookFormat;
      if (!(BOOK_FORMATS as readonly string[]).includes(format)) throw new Error(`请选择 ${FORMAT_LABEL} 格式的电子书。`);
      const existing = Object.values(this.store.state.files).find((record) => fileId(record.path) === fileId(filename));
      const previous = relocateId ? this.store.record(relocateId) : existing;
      if (previous?.needsVerification && !relocateId) throw new Error('此书来自数据备份，请先在书库使用“定位文件”确认原始电子书。');
      const stat = await fs.stat(filename);
      if (!stat.isFile()) throw new Error('所选路径不是可读取的电子书文件。');
      const limit = ['md', 'html'].includes(format) ? 16 : ['doc', 'rtf'].includes(format) ? 32 : ['docx', 'odt'].includes(format) ? 64 : Infinity;
      if (stat.size > limit * 1024 ** 2) throw new Error(`${format.toUpperCase()} 超过 ${limit} MiB 输入限额。`);
      const bytes = await fs.readFile(filename);
      if (request !== this.request) return { status: 'stale' };
      if (relocateId && (!previous || (existing && existing.id !== relocateId))) throw new Error('目标文件已在书库中，未更改旧记录。请直接打开目标书籍。');
      const pathId = fileId(filename), id = previous?.id || (this.store.record(pathId) ? randomBytes(32).toString('hex') : pathId);
      if (format === 'pdf' && !bytes.subarray(0, 1024).includes(Buffer.from('%PDF-'))) throw new Error('无法读取此 PDF，文件可能已损坏或不是有效的 PDF。');
      const rawHash = createHash('sha256').update(bytes).digest('hex');
      let parsed: Parsed;
      if (format === 'pdf') parsed = { encoding: 'PDF', blocks: [], length: Math.max(1, previous?.length || 1), empty: false, pdfData: new Uint8Array(bytes), contentVersion: 1 };
      else {
        const worker = new Worker(path.join(__dirname, 'worker.js'), ['txt', 'epub'].includes(format) ? {} : { resourceLimits: { maxOldGenerationSizeMb: 384 } }); this.worker = worker;
        parsed = await runParseWorker(worker, bytes, format, filename, 30000, options.encoding ?? previous?.txtEncoding);
      }
      if (request !== this.request) return { status: 'stale' };
      const after = await fs.stat(filename);
      if (after.size !== stat.size || after.mtimeMs !== stat.mtimeMs) throw new Error('读取时文件发生变化，请重新打开。');
      const fingerprint = parsed.fingerprint || rawHash;
      if (options.preview) return { status: 'opened', document: { ...parsed, id, name: path.basename(filename), anchor: previous?.anchor || { offset: 0, top: 0 }, changed: false, format, txtEncoding: options.encoding }, library: this.store.library() };
      if (relocateId && (previous?.format !== format || !previous.fingerprint || previous.fingerprint !== fingerprint)) throw new Error('无法确认是同一本书：内容不同或旧记录缺少内容指纹。旧记录已保留；如需作为新书，请使用“打开文件”。');
      let anchor = previous?.anchor || { offset: 0, top: 0 }, bookmarks = previous?.bookmarks || [];
      const uncertain = !!previous && (!previous.fingerprint || previous.fingerprint !== fingerprint);
      const modelChanged = !!previous && (previous.contentVersion ?? 1) !== parsed.contentVersion;
      if (modelChanged && parsed.legacyText !== undefined) {
        const mapped = mapLegacyAnchors(parsed.legacyText, parsed.blocks.map((block) => block.text).join(''), [anchor, ...bookmarks.map((mark) => mark.anchor)]);
        if (mapped) { anchor = mapped[0]; bookmarks = bookmarks.map((mark, i) => ({ ...mark, anchor: mapped[i + 1] })); }
        else parsed.notices = [...parsed.notices || [], 'EPUB 内容模型升级后无法准确映射旧位置，原进度与书签已保留在恢复副本中，请手动核对。'];
      }
      const recovery = previous?.recovery || (previous && (uncertain || modelChanged) ? { anchor: previous.anchor, bookmarks: previous.bookmarks, length: previous.length, fingerprint: previous.fingerprint, contentVersion: previous.contentVersion } : undefined);
      const record = { id, path: path.resolve(filename), size: stat.size, mtimeMs: stat.mtimeMs, length: parsed.length, anchor, readAt: options.active === false ? previous?.readAt || 0 : Date.now(), format, title: parsed.title, bookmarks, fingerprint, contentVersion: parsed.contentVersion, recovery, ...(format === 'txt' ? { txtEncoding: options.encoding ?? previous?.txtEncoding ?? 'auto' as const } : {}) };
      if (request !== this.request) return { status: 'stale' };
      if (previous && (relocateId || options.encoding !== undefined || (!previous.recovery && recovery))) {
        await this.store.backup();
        if (request !== this.request) return { status: 'stale' };
        const oldRecord = this.store.state.files[id], oldRecent = this.store.state.recent;
        this.store.opened(record, options.active !== false);
        const modifiedRecent = this.store.state.recent;
        try { await this.store.flush(); }
        catch (error) {
          if (this.store.state.files[id] === record) this.store.state.files[id] = oldRecord;
          if (this.store.state.recent === modifiedRecent) this.store.state.recent = oldRecent;
          throw error;
        }
      } else this.store.opened(record, options.active !== false);
      const { legacyText: _, fingerprint: __, ...document } = parsed;
      return { status: 'opened', document: { ...document, id, name: path.basename(filename), anchor, changed: !!recovery, format, txtEncoding: record.txtEncoding }, library: this.store.library() };
    } catch (error) {
      if (request !== this.request) return { status: 'stale' };
      const code = (error as NodeJS.ErrnoException).code;
      return { status: 'error', message: code === 'ENOENT' ? '找不到原文件，文件可能已被移动或删除，请在书库中“定位文件”。' : code === 'EACCES' || code === 'EPERM' ? '没有权限读取此文件，请选择其他文件或检查访问权限。' : code ? '无法读取或保存此文件，旧记录已保留，请检查文件后重试。' : (error as Error).message };
    } finally { if (request === this.request) { this.worker?.terminate(); this.worker = undefined; } }
  }
}
