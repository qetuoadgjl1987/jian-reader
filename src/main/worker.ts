import { parentPort } from 'node:worker_threads';
import { decodeText, splitText } from '../core/text';
parentPort?.on('message', (bytes: Uint8Array) => {
  try {
    const { text, encoding } = decodeText(bytes);
    parentPort!.postMessage({ blocks: splitText(text), length: text.length, empty: !/\S/u.test(text), encoding });
  } catch (error) { parentPort!.postMessage({ error: (error as Error).message }); }
});
