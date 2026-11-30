import { parentPort } from 'node:worker_threads';
import { decodeText, splitText } from '../core/text';
import { readEpub } from '../core/epub';
import { createHash } from 'node:crypto';
import { detectChapters } from '../core/navigation';
parentPort?.on('message', async ({ bytes, format }: { bytes: Uint8Array; format: 'txt' | 'epub' }) => {
  try {
    const rich = format === 'epub' ? await readEpub(Buffer.from(bytes)) : undefined;
    const decoded = rich ? { ...rich, encoding: 'EPUB' } : decodeText(bytes);
    const { text, encoding } = decoded;
    const blocks = rich?.blocks || splitText(text);
    const fingerprint = createHash('sha256').update(text);
    for (const block of blocks) if (block.image?.src) fingerprint.update(block.image.src);
    parentPort!.postMessage({ blocks, length: text.length, empty: !/\S/u.test(text), encoding, title: 'title' in decoded ? decoded.title : undefined, toc: rich?.toc || detectChapters(blocks), destinations: rich?.destinations, notices: rich?.notices, legacyText: rich?.legacyText, contentVersion: rich ? 2 : 1, fingerprint: fingerprint.digest('hex') });
  } catch (error) { parentPort!.postMessage({ error: (error as Error).message }); }
});
