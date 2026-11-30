import { parentPort } from 'node:worker_threads';
import { decodeText, splitText } from '../core/text';
import { readEpub } from '../core/epub';
parentPort?.on('message', async ({ bytes, format }: { bytes: Uint8Array; format: 'txt' | 'epub' }) => {
  try {
    const decoded = format === 'epub' ? { ...await readEpub(Buffer.from(bytes)), encoding: 'EPUB' } : decodeText(bytes);
    const { text, encoding } = decoded;
    parentPort!.postMessage({ blocks: splitText(text), length: text.length, empty: !/\S/u.test(text), encoding, title: 'title' in decoded ? decoded.title : undefined });
  } catch (error) { parentPort!.postMessage({ error: (error as Error).message }); }
});
