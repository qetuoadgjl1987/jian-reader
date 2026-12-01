import { Capacitor, registerPlugin } from '@capacitor/core';
import { Buffer } from 'buffer';
import { createHash } from './crypto';

interface NativeFile { token: string; name: string; size: number; identity: string }
interface NativeFiles {
  pick(input: { mode: 'books' | 'backup' | 'relocate' }): Promise<{ cancelled?: boolean; files?: NativeFile[] }>;
  readPart(input: { token: string; offset: number; length: number }): Promise<{ data: string; done: boolean }>;
  release(input: { token: string }): Promise<void>;
  exportBackup(input: { data: string }): Promise<{ cancelled?: boolean }>;
  fullscreen(input: { enabled: boolean }): Promise<void>;
}
const Native = registerPlugin<NativeFiles>('BookFiles');
export const isAndroid = Capacitor.getPlatform() === 'android';
export interface SourceFile { name: string; size: number; identity: string; read(limit: number, cancelled: () => boolean): Promise<Uint8Array>; release(): Promise<void> }
export function sourceFromFile(file: File): SourceFile {
  return { name: file.name, size: file.size, identity: `${file.name}:${file.size}:${file.lastModified}`, read: async (limit, cancelled) => {
    if (file.size > limit) throw new Error('文件超过移动端读取限额。');
    const bytes = new Uint8Array(await file.arrayBuffer()); if (cancelled()) throw new Error('导入已取消。'); return bytes;
  }, release: async () => {} };
}
export function sourcePath(source: SourceFile) { return `/books/${createHash('sha256').update(source.identity).digest('hex')}/${source.name.replace(/[\\/\0]/g, '_').slice(0, 200)}`; }
export async function pick(mode: 'books' | 'backup' | 'relocate'): Promise<SourceFile[]> {
  if (!isAndroid) {
    return new Promise((resolve) => {
      const input = document.createElement('input'); input.type = 'file'; input.multiple = mode === 'books'; input.hidden = true; input.setAttribute('data-reader-picker', mode);
      input.accept = mode === 'backup' ? '.json' : '.txt,.epub,.pdf,.docx,.doc,.md,.markdown,.rtf,.odt,.html,.htm';
      const finish = (files: File[]) => { input.remove(); resolve(files.map(sourceFromFile)); };
      input.addEventListener('change', () => finish(Array.from(input.files || [])), { once: true }); input.addEventListener('cancel', () => finish([]), { once: true });
      document.body.append(input); input.click();
    });
  }
  const result = await Native.pick({ mode });
  return (result.files || []).map((file): SourceFile => ({ ...file,
    async read(limit, cancelled) {
      if (file.size > limit) throw new Error('文件超过移动端读取限额。');
      const chunks: Uint8Array[] = []; let size = 0;
      while (true) {
        if (cancelled()) throw new Error('导入已取消。');
        const part = await Native.readPart({ token: file.token, offset: size, length: 262144 });
        const bytes = Buffer.from(part.data, 'base64'); size += bytes.length;
        if (size > limit) throw new Error('文件超过移动端读取限额。'); chunks.push(bytes);
        if (part.done) break;
      }
      const all = new Uint8Array(size); let at = 0; for (const chunk of chunks) { all.set(chunk, at); at += chunk.length; } return all;
    }, release: () => Native.release({ token: file.token })
  }));
}
export async function exportData(data: string): Promise<{ cancelled?: boolean }> {
  if (isAndroid) return Native.exportBackup({ data });
  const href = URL.createObjectURL(new Blob([data], { type: 'application/json' }));
  const anchor = document.createElement('a'); anchor.href = href; anchor.download = '简读-阅读数据.json'; anchor.click(); setTimeout(() => URL.revokeObjectURL(href), 1000); return {};
}
export async function fullscreen(enabled: boolean) {
  if (isAndroid) await Native.fullscreen({ enabled });
  else if (enabled) await document.documentElement.requestFullscreen(); else if (document.fullscreenElement) await document.exitFullscreen();
}
