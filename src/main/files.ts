import { promises as fs } from 'node:fs';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { fileId } from './identity';
import type { ReaderDocument, OpenResult, BookFormat } from '../shared/types';
import { StateStore } from './store';

export class FileService {
  private request = 0;
  private worker?: Worker;
  constructor(private store: StateStore) {}
  invalidate() { this.request++; this.worker?.terminate(); this.worker = undefined; }
  async open(filename: string): Promise<OpenResult> {
    const request = ++this.request;
    this.worker?.terminate();
    try {
      const format = path.extname(filename).toLowerCase().slice(1) as BookFormat;
      if (!['txt', 'epub', 'pdf'].includes(format)) throw new Error('请选择 TXT、EPUB 或 PDF 格式的电子书。');
      const stat = await fs.stat(filename);
      if (!stat.isFile()) throw new Error('所选路径不是可读取的文本文件。');
      const bytes = await fs.readFile(filename);
      if (request !== this.request) return { status: 'stale' };
      const id = fileId(filename), previous = this.store.state.files[id];
      const changed = !!previous && (previous.size !== stat.size || previous.mtimeMs !== stat.mtimeMs);
      if (format === 'pdf' && !bytes.subarray(0, 1024).includes(Buffer.from('%PDF-'))) throw new Error('无法读取此 PDF，文件可能已损坏或不是有效的 PDF。');
      const parsed = format === 'pdf' ? { encoding: 'PDF', blocks: [], length: !changed && previous ? Math.max(1, previous.length) : 1, empty: false, pdfData: new Uint8Array(bytes) } : await new Promise<Pick<ReaderDocument, 'encoding' | 'blocks' | 'length' | 'empty' | 'title'>>((resolve, reject) => {
        const worker = new Worker(path.join(__dirname, 'worker.js'));
        this.worker = worker;
        worker.once('message', (result) => result.error ? reject(new Error(result.error)) : resolve(result));
        worker.once('error', reject);
        worker.once('exit', (code) => { if (code !== 0 || request !== this.request) reject(new Error('读取已取消')); });
        worker.postMessage({ bytes, format }, [bytes.buffer as ArrayBuffer]);
      });
      if (request !== this.request) return { status: 'stale' };
      const after = await fs.stat(filename);
      if (after.size !== stat.size || after.mtimeMs !== stat.mtimeMs) throw new Error('读取时文件发生变化，请重新打开。');
      if (request !== this.request) return { status: 'stale' };
      const anchor = previous && !changed ? previous.anchor : { offset: 0, top: 0 };
      const title = 'title' in parsed ? parsed.title : undefined;
      this.store.opened({ id, path: path.resolve(filename), size: stat.size, mtimeMs: stat.mtimeMs, length: parsed.length, anchor, readAt: Date.now(), format, title, bookmarks: previous && !changed ? previous.bookmarks : [] });
      return { status: 'opened', document: { ...parsed, id, name: path.basename(filename), anchor, changed, format }, library: this.store.library() };
    } catch (error) {
      if (request !== this.request) return { status: 'stale' };
      const code = (error as NodeJS.ErrnoException).code;
      return { status: 'error', message: code === 'ENOENT' ? '找不到原文件，文件可能已被移动或删除，请重新选择。' : code === 'EACCES' || code === 'EPERM' ? '没有权限读取此文件，请选择其他文件或检查访问权限。' : code ? '无法读取此文件，请检查文件后重试。' : (error as Error).message };
    } finally {
      if (request === this.request) { this.worker?.terminate(); this.worker = undefined; }
    }
  }
}
