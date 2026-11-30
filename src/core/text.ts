import iconv from 'iconv-lite';
import type { TextBlock, TxtEncoding } from '../shared/types';

export class DecodeError extends Error {
  constructor() { super('文件可能无法正确解码，请选择 UTF-8、GBK 或 GB18030 编码的 TXT 文件。'); }
}
export function decodeText(bytes: Uint8Array, selected: TxtEncoding = 'auto'): { text: string; encoding: string } {
  const bom = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
  let text: string;
  let encoding = 'UTF-8';
  try {
    if (selected === 'gbk' || selected === 'gb18030') {
      text = iconv.decode(Buffer.from(bytes), selected);
      if (text.includes('\ufffd') || !iconv.encode(text, selected).equals(Buffer.from(bytes))) throw new DecodeError();
      encoding = selected.toUpperCase();
    } else text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  }
  catch {
    if (bom || selected !== 'auto') throw new DecodeError();
    encoding = 'GB18030';
    text = iconv.decode(Buffer.from(bytes), 'gb18030');
    // Round-trip rejects illegal/truncated byte sequences, including silent replacements.
    if (text.includes('\ufffd') || !iconv.encode(text, 'gb18030').equals(Buffer.from(bytes))) throw new DecodeError();
  }
  if (/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(text) || text.includes('\ufffd')) throw new DecodeError();
  return { text: text.replace(/\r\n?/g, '\n'), encoding };
}

// Offsets always address the normalized UTF-16 text. Never split a surrogate pair.
export function splitText(text: string, limit = 2048): TextBlock[] {
  if (!Number.isInteger(limit) || limit < 2) throw new RangeError('Invalid block size');
  const blocks: TextBlock[] = [];
  for (let start = 0; start < text.length;) {
    let end = Math.min(start + limit, text.length);
    if (end < text.length) {
      const newline = text.lastIndexOf('\n', end - 1);
      if (newline >= start + limit / 2) end = newline + 1;
      if (/[\uD800-\uDBFF]/.test(text[end - 1])) end--;
    }
    blocks.push({ start, end, text: text.slice(start, end) });
    start = end;
  }
  return blocks;
}
