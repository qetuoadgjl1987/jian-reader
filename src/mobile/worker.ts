import { Buffer } from 'buffer';
import process from 'process';
Object.assign(globalThis, { Buffer, process });
const waiting: MessageEvent[] = [];
self.onmessage = (event) => { waiting.push(event); };
void import('./parser').then(() => { for (const event of waiting) self.onmessage?.(event); }).catch((error) => self.postMessage({ error: `无法加载解析器：${error.message}` }));
