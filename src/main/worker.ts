import { parentPort } from 'node:worker_threads';
import { decodeText, splitText } from '../core/text';
import { readEpub } from '../core/epub';
import { createHash } from 'node:crypto';
import { detectChapters } from '../core/navigation';
import type { BookFormat, TxtEncoding } from '../shared/types';
let requestId = 0;
const images = new Map<number, { resolve(src: string): void; reject(error: Error): void }>();
parentPort?.on('message', async (message: { bytes: Uint8Array; format: BookFormat; encoding?: TxtEncoding; kind?: string; requestId?: number; src?: string; error?: string }) => {
  if (message.kind === 'image-result') { const pending = images.get(message.requestId!); images.delete(message.requestId!); if (pending) { if (message.error) pending.reject(new Error(message.error)); else pending.resolve(message.src!); } return; }
  const { bytes, format } = message;
  try {
    const rich = format === 'epub' ? await readEpub(Buffer.from(bytes)) : undefined;
    const other = !['epub', 'txt'].includes(format) ? await (await import('../core/formats')).readOfficeFormat(format, Buffer.from(bytes), (href) => new Promise<string>((resolve, reject) => { const id = ++requestId; images.set(id, { resolve, reject }); parentPort!.postMessage({ kind: 'image', requestId: id, href }); })) : undefined;
    const structured = rich || other;
    const decoded = structured ? { ...structured, encoding: format.toUpperCase() } : decodeText(bytes, message.encoding);
    const { text, encoding } = decoded;
    const blocks = structured?.blocks || splitText(text);
    const fingerprint = createHash('sha256').update(text);
    for (const block of blocks) if (block.image?.src) fingerprint.update(block.image.src);
    parentPort!.postMessage({ blocks, length: text.length, empty: !/\S/u.test(text), encoding, title: 'title' in decoded ? decoded.title : undefined, toc: structured?.toc || detectChapters(blocks), destinations: structured?.destinations, notices: structured?.notices, legacyText: rich?.legacyText, contentVersion: structured ? 2 : 1, fingerprint: fingerprint.digest('hex') });
  } catch (error) { parentPort!.postMessage({ error: (error as Error).message }); }
});
