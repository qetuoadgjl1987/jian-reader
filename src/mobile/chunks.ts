import { Buffer } from 'buffer';

const CHUNK = 256 * 1024;
export const limitError = (limit: number) =>
  new Error(`文件超过移动端读取限额（${limit / 1024 ** 2} MiB）。`);

// The document provider may omit the size or report a stale one. Trust the
// bytes read for the final length and keep only one full buffer in the usual case.
export async function readChunks(declared: number, limit: number, cancelled: () => boolean,
  readPart: (offset: number, length: number) => Promise<{ data: string; done: boolean }>) {
  if (declared > limit) throw limitError(limit);
  if (cancelled()) throw new Error('导入已取消。');
  let output = new Uint8Array(declared > 0 ? declared : Math.min(CHUNK, limit));
  let size = 0;
  while (true) {
    // A file exactly at the limit still needs a one-byte EOF probe.
    const length = Math.min(CHUNK, limit - size + 1);
    const part = await readPart(size, length);
    if (cancelled()) throw new Error('导入已取消。');
    const bytes = Buffer.from(part.data, 'base64');
    const end = size + bytes.length;
    if (end > limit) throw limitError(limit);
    if (bytes.length > length || (!part.done && !bytes.length)) throw new Error('文件分段读取异常，请重新选择。');
    if (end > output.length) {
      const larger = new Uint8Array(Math.min(limit, Math.max(end, output.length * 2)));
      larger.set(output);
      output = larger;
    }
    output.set(bytes, size);
    size = end;
    if (part.done) return output.subarray(0, size);
  }
}
