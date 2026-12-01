import { Buffer } from 'buffer';
import { readEpub } from '../core/epub';
import { readOfficeFormat } from '../core/formats';
import { decodeText, splitText } from '../core/text';
import { detectChapters } from '../core/navigation';
import { createHash } from './crypto';
import type { BookFormat, TxtEncoding } from '../shared/types';

self.onmessage = async ({ data }: MessageEvent<{ bytes: Uint8Array; format: BookFormat; encoding?: TxtEncoding }>) => {
  try {
    const { bytes, format, encoding } = data;
    const rich = format === 'epub' ? await readEpub(Buffer.from(bytes)) : format !== 'txt' ? await readOfficeFormat(format, Buffer.from(bytes), async () => { throw new Error('请将本地插图内嵌至 EPUB、DOCX 或 ODT 后导入。'); }) : undefined;
    if (rich && ['md', 'html'].includes(format) && rich.blocks.some((block) => block.image && !block.image.src)) rich.notices.push('移动端仅获得所选文件的读取权限；独立的 Markdown / HTML 插图请内嵌到 EPUB、DOCX 或 ODT 后导入。');
    const decoded = rich ? { text: rich.text, encoding: format.toUpperCase() } : decodeText(bytes, encoding);
    const blocks = rich?.blocks || splitText(decoded.text), hash = createHash('sha256').update(decoded.text);
    for (const block of blocks) if (block.image?.src) hash.update(block.image.src);
    self.postMessage({ encoding: decoded.encoding, blocks, length: decoded.text.length, empty: !/\S/u.test(decoded.text), fingerprint: hash.digest('hex'), title: rich?.title, toc: rich?.toc || detectChapters(blocks), destinations: rich?.destinations, notices: rich?.notices, contentVersion: rich ? 2 : 1 });
  } catch (reason) { self.postMessage({ error: (reason as Error).message }); }
};
