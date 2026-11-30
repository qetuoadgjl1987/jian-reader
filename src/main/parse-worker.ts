import type { Worker } from 'node:worker_threads';
import type { BookFormat, ReaderDocument, TxtEncoding } from '../shared/types';
import { markdownImageLoader } from './markdown-images';

export type Parsed = Pick<ReaderDocument, 'encoding' | 'blocks' | 'length' | 'empty' | 'title' | 'toc' | 'destinations' | 'notices' | 'contentVersion'> & { legacyText?: string; fingerprint?: string; pdfData?: Uint8Array };
export function runParseWorker(worker: Worker, bytes: Buffer, format: BookFormat, filename: string, timeoutMs = 30000, encoding?: TxtEncoding): Promise<Parsed> {
  return new Promise((resolve, reject) => {
    const images = ['md', 'html'].includes(format) ? markdownImageLoader(filename) : undefined; let complete = false;
    const finish = (error?: Error, result?: Parsed) => {
      if (complete) return; complete = true; clearTimeout(timeout);
      worker.off('message', message); worker.off('error', failed); worker.off('exit', exited);
      if (error) reject(error); else resolve(result!);
    };
    const failed = (error: Error) => finish(new Error(error.message.includes('memory') ? '文档解析内存超限，请选择较小的文件。' : error.message));
    const exited = () => finish(new Error('读取已取消或解析工作线程提前退出。'));
    const message = (result: Parsed & { kind?: string; requestId?: number; href?: string; error?: string }) => {
      if (result.kind === 'image') {
        void (async () => {
          let response: { src?: string; error?: string };
          try { if (!images || !Number.isSafeInteger(result.requestId)) throw new Error('无效的图片请求。'); response = { src: await images(result.href!) }; }
          catch (error) { response = { error: (error as Error).message }; }
          if (!complete) worker.postMessage({ kind: 'image-result', requestId: result.requestId, ...response });
        })(); return;
      }
      if (result.error) finish(new Error(result.error)); else finish(undefined, result);
    };
    const timeout = setTimeout(() => { finish(new Error('文档处理超过 30 秒限额，请选择较小的文件或导出为 PDF。')); void worker.terminate(); }, timeoutMs);
    worker.on('message', message); worker.once('error', failed); worker.once('exit', exited);
    worker.postMessage({ bytes, format, encoding }, [bytes.buffer as ArrayBuffer]);
  });
}
