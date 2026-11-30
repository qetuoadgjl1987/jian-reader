import { fromBuffer, type ZipFile, type Entry } from 'yauzl';
import { parse, serializeOuter, type DefaultTreeAdapterMap } from 'parse5';
import path from 'node:path';
import type { Anchor, TextBlock, TocEntry } from '../shared/types';
import { splitText } from './text';

type HtmlNode = DefaultTreeAdapterMap['node'];
const children = (node: HtmlNode): HtmlNode[] => 'childNodes' in node ? node.childNodes : [];
const tag = (node: HtmlNode) => 'tagName' in node ? node.tagName.split(':').at(-1)! : '';
const attribute = (node: HtmlNode, name: string) => 'attrs' in node ? node.attrs.find((attr) => attr.name === name)?.value : undefined;
function all(node: HtmlNode, name: string): HtmlNode[] { return [...(tag(node) === name ? [node] : []), ...children(node).flatMap((child) => all(child, name))]; }
const rawText = (node: HtmlNode): string => node.nodeName === '#text' ? (node as DefaultTreeAdapterMap['textNode']).value : children(node).map(rawText).join('');

export function htmlToText(html: string): string {
  const blocks = new Set(['p', 'div', 'section', 'article', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'table', 'tr', 'ul', 'ol', 'figure', 'figcaption']);
  function walk(node: HtmlNode, pre = false): string {
    const name = tag(node);
    if (['head', 'script', 'style', 'noscript', 'nav', 'iframe', 'object', 'svg', 'math', 'template'].includes(name) || attribute(node, 'hidden') !== undefined || attribute(node, 'aria-hidden') === 'true') return '';
    if (node.nodeName === '#text') { const value = rawText(node); return pre ? value : value.replace(/\s+/g, ' '); }
    if (name === 'br') return '\n';
    if (name === 'hr') return '\n\n';
    if (name === 'img') { const alt = attribute(node, 'alt')?.trim(); return alt ? `［${alt}］` : ''; }
    const content = children(node).map((child) => walk(child, pre || name === 'pre')).join('');
    if (name === 'li') return `\n• ${content.trim()}\n`;
    return blocks.has(name) || name === 'pre' ? `\n\n${content.trim()}\n\n` : content;
  }
  return walk(parse(html)).replace(/[ \t]+\n/g, '\n').replace(/\n[ \t]+/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}
function decodeXml(bytes: Buffer): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le', { fatal: true }).decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be', { fatal: true }).decode(bytes);
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
}
function resolveEntry(base: string, href: string): string {
  let decoded: string;
  try { decoded = decodeURIComponent(href.split('#')[0].split('?')[0]); } catch { throw new Error('EPUB 中的文件路径无效。'); }
  const result = path.posix.normalize(path.posix.join(base, decoded));
  if (!decoded || decoded.includes('\\') || decoded.startsWith('/') || /^[a-z][a-z\d+.-]*:/i.test(decoded) || result.startsWith('../')) throw new Error('EPUB 包含无法读取的外部或越界文件。');
  return result;
}
async function archive(bytes: Buffer): Promise<{ zip: ZipFile; entries: Map<string, Entry> }> {
  const zip = await new Promise<ZipFile>((resolve, reject) => fromBuffer(bytes, { lazyEntries: true, autoClose: false, validateEntrySizes: true, strictFileNames: true }, (error, file) => error ? reject(error) : resolve(file!)));
  const entries = new Map<string, Entry>();
  try {
    await new Promise<void>((resolve, reject) => {
      let total = 0;
      zip.on('error', reject); zip.on('end', resolve);
      zip.on('entry', (entry: Entry) => {
        total += entry.uncompressedSize;
        if (entries.size >= 20_000 || total > 1024 ** 3 || entries.has(entry.fileName) || entry.generalPurposeBitFlag & 1) { reject(new Error('EPUB 包含重复、加密或过大的内容，无法导入。')); return; }
        entries.set(entry.fileName, entry); zip.readEntry();
      });
      zip.readEntry();
    });
    return { zip, entries };
  } catch (error) { zip.close(); throw error; }
}
export async function readEpub(bytes: Buffer): Promise<{ text: string; title?: string; blocks: TextBlock[]; toc: TocEntry[]; destinations: Record<string, Anchor>; notices: string[]; legacyText: string }> {
  let opened: Awaited<ReturnType<typeof archive>> | undefined;
  try {
    opened = await archive(bytes);
    const { zip, entries } = opened; let textBytes = 0;
    const read = async (name: string) => {
      const entry = entries.get(name);
      if (!entry || entry.uncompressedSize > 32 * 1024 ** 2) throw new Error('EPUB 的正文文件缺失或过大。');
      const stream = await new Promise<import('node:stream').Readable>((resolve, reject) => zip.openReadStream(entry, (error, input) => error ? reject(error) : resolve(input!)));
      return await new Promise<Buffer>((resolve, reject) => {
        const chunks: Buffer[] = []; let size = 0;
        stream.on('error', reject);
        stream.on('data', (chunk: Buffer) => {
          size += chunk.length; textBytes += chunk.length;
          if (size > 32 * 1024 ** 2 || textBytes > 128 * 1024 ** 2) { stream.destroy(new Error('EPUB 正文过大，无法导入。')); return; }
          chunks.push(chunk);
        });
        stream.on('end', () => resolve(Buffer.concat(chunks)));
      });
    };
    // Obfuscated fonts do not affect reflow text; encrypted reading-order
    // documents are rejected even when their bytes happen to decode as UTF-8.
    const encrypted = new Set<string>();
    if (entries.has('META-INF/encryption.xml')) {
      const encryption = parse(decodeXml(await read('META-INF/encryption.xml')));
      for (const node of all(encryption, 'cipherreference')) {
        const uri = attribute(node, 'uri'); if (uri) encrypted.add(resolveEntry('', uri));
      }
    }
    const container = parse(decodeXml(await read('META-INF/container.xml')));
    const root = all(container, 'rootfile').find((node) => attribute(node, 'media-type') === 'application/oebps-package+xml') || all(container, 'rootfile')[0];
    const rootPath = root && attribute(root, 'full-path');
    if (!rootPath) throw new Error('EPUB 缺少书籍描述文件。');
    const opfPath = resolveEntry('', rootPath), opf = parse(decodeXml(await read(opfPath)));
    const title = all(opf, 'title').map(rawText).find((value) => value.trim())?.trim().slice(0, 300);
    const manifest = new Map(all(opf, 'item').map((node) => [attribute(node, 'id'), node]));
    const spine = all(opf, 'itemref').filter((node) => attribute(node, 'linear') !== 'no');
    if (!spine.length) throw new Error('EPUB 中没有可阅读的章节。');
    const chapters: string[] = [], blocks: TextBlock[] = [], destinations: Record<string, Anchor> = {}, notices: string[] = [];
    let offset = 0;
    const target = (base: string, href: string): string | undefined => {
      try {
        const [name, hash] = href.split('#');
        return `${name ? resolveEntry(path.posix.dirname(base), name) : base}${hash ? `#${decodeURIComponent(hash)}` : ''}`;
      } catch { return undefined; }
    };
    const source = (node: HtmlNode) => 'tagName' in node ? serializeOuter(node) : rawText(node);
    for (const node of spine) {
      const item = manifest.get(attribute(node, 'idref'));
      const href = item && attribute(item, 'href'), mime = item && attribute(item, 'media-type');
      if (!href || !['application/xhtml+xml', 'text/html'].includes(mime || '')) throw new Error('EPUB 正文目录无效或包含不支持的章节格式。');
      const chapterPath = resolveEntry(path.posix.dirname(opfPath), href);
      if (encrypted.has(chapterPath)) throw new Error('此 EPUB 正文受到加密保护，请选择未加密的 EPUB 文件。');
      const html = decodeXml(await read(chapterPath)); chapters.push(htmlToText(html));
      destinations[chapterPath] = { offset, top: 0 };
      const document = parse(html);
      const add = (text: string, node: HtmlNode, extra: Partial<TextBlock> = {}) => {
        if (!text.trim()) return;
        text = `${extra.kind === 'table' ? text : text.trim()}\n\n`;
        const start = offset;
        const links: NonNullable<TextBlock['links']> = []; let cursor = 0;
        for (const link of all(node, 'a')) {
          const href = attribute(link, 'href'), label = htmlToText(source(link)), found = text.indexOf(label, cursor);
          const destination = href && target(chapterPath, href);
          if (label && found >= 0 && destination) { links.push({ start: found, end: found + label.length, target: destination }); cursor = found + label.length; }
        }
        const pieces = extra.kind === 'image' || extra.kind === 'table' ? [{ start: 0, end: text.length, text }] : splitText(text);
        for (const piece of pieces) blocks.push({ ...piece, start: start + piece.start, end: start + piece.end, ...extra, links: links.filter((link) => link.start >= piece.start && link.end <= piece.end).map((link) => ({ ...link, start: link.start - piece.start, end: link.end - piece.start })) });
        const ids = [node, ...children(node).flatMap(function descend(child): HtmlNode[] { return [child, ...children(child).flatMap(descend)]; })];
        for (const child of ids) {
          const id = attribute(child, 'id');
          if (id) destinations[`${chapterPath}#${id}`] = { offset: start + Math.max(0, text.indexOf(htmlToText(source(child)).trim())), top: 0 };
        }
        offset += text.length;
      };
      const walk = async (node: HtmlNode): Promise<void> => {
        const name = tag(node);
        if (['head', 'script', 'style', 'noscript', 'nav', 'iframe', 'object', 'svg', 'math', 'template'].includes(name) || attribute(node, 'hidden') !== undefined || attribute(node, 'aria-hidden') === 'true') return;
        const id = attribute(node, 'id'); if (id) destinations[`${chapterPath}#${id}`] = { offset, top: 0 };
        if (name === 'img') {
          const alt = attribute(node, 'alt')?.trim() || '插图', href = attribute(node, 'src'); let src: string | undefined;
          try {
            if (!href) throw new Error('missing');
            const resource = resolveEntry(path.posix.dirname(chapterPath), href);
            if (encrypted.has(resource)) throw new Error('encrypted');
            const image = await read(resource);
            const mime = image.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10])) ? 'image/png' : image[0] === 255 && image[1] === 216 ? 'image/jpeg' : /^GIF8[79]a/.test(image.toString('ascii', 0, 6)) ? 'image/gif' : image.toString('ascii', 0, 4) === 'RIFF' && image.toString('ascii', 8, 12) === 'WEBP' ? 'image/webp' : undefined;
            if (!mime) throw new Error('unsupported');
            src = `data:${mime};base64,${image.toString('base64')}`;
          } catch { notices.push(`插图“${alt}”缺失、过大或格式不支持，已显示替代文字。`); }
          add(`［${alt}］`, node, { kind: 'image', image: { src, alt } }); return;
        }
        if (name === 'table') {
          const cells = all(node, 'tr').map((row) => children(row).filter((cell) => ['td', 'th'].includes(tag(cell))).map((cell) => htmlToText(source(cell))));
          add(cells.map((row) => row.join('\t')).join('\n'), node, { kind: 'table', cells }); return;
        }
        if (/^(p|h[1-6]|li|pre|blockquote|figcaption)$/.test(name) && !all(node, 'img').length && !(name === 'li' && (all(node, 'ul').length || all(node, 'ol').length))) {
          add(htmlToText(source(node)), node, /^h/.test(name) ? { kind: 'heading', level: Number(name[1]) } : name === 'li' ? { kind: 'list' } : {}); return;
        }
        if (node.nodeName === '#text') { add(rawText(node).replace(/\s+/g, ' '), node); return; }
        for (const child of children(node)) await walk(child);
      };
      await walk(all(document, 'body')[0] || document);
    }
    const toc: TocEntry[] = [];
    const navItem = [...manifest.values()].find((node) => attribute(node, 'properties')?.split(/\s+/).includes('nav'));
    const ncxItem = [...manifest.values()].find((node) => attribute(node, 'media-type') === 'application/x-dtbncx+xml');
    const tocItem = navItem || ncxItem, tocHref = tocItem && attribute(tocItem, 'href');
    if (tocHref) {
      try {
        const tocPath = resolveEntry(path.posix.dirname(opfPath), tocHref), doc = parse(decodeXml(await read(tocPath)));
        const roots = navItem ? all(doc, 'nav').find((node) => attribute(node, 'epub:type')?.includes('toc') || attribute(node, 'role') === 'doc-toc') || all(doc, 'nav')[0] : all(doc, 'navmap')[0];
        const convert = (node: HtmlNode): TocEntry[] => {
          if (['li', 'navpoint'].includes(tag(node))) {
            const link = navItem ? all(node, 'a')[0] : all(node, 'content')[0];
            const href = link && attribute(link, navItem ? 'href' : 'src'), key = href && target(tocPath, href), anchor = key && destinations[key];
            const nested = children(node).flatMap(function descend(child): TocEntry[] {
              return ['li', 'navpoint'].includes(tag(child)) ? convert(child) : children(child).flatMap(descend);
            });
            if (anchor) return [{ title: (navItem ? rawText(link!) : rawText(all(node, 'navlabel')[0] || node)).trim().slice(0, 300), anchor, children: nested }];
            return nested;
          }
          return children(node).flatMap(convert);
        };
        if (roots) toc.push(...convert(roots));
      } catch { notices.push('书内目录无法读取，仍可连续阅读正文。'); }
    }
    return { title, text: blocks.map((block) => block.text).join(''), blocks, toc, destinations, notices: [...new Set(notices)], legacyText: chapters.join('\n\n') };
  } catch (error) {
    const message = (error as Error).message;
    throw new Error(message.startsWith('EPUB') || message.startsWith('此 EPUB') ? message : '无法读取此 EPUB，文件可能已损坏或不是有效的 EPUB 电子书。');
  } finally { opened?.zip.close(); }
}
