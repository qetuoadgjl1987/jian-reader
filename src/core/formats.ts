import path from 'node:path';
import mammoth from 'mammoth';
import MarkdownIt from 'markdown-it';
import WordOleExtractor from 'word-extractor/lib/word-ole-extractor';
import BufferReader from 'word-extractor/lib/buffer-reader';
import { openArchive, ARCHIVE_LIMITS } from './archive';
import { controlledHtml, imageData, type RichContent } from './rich';
import { xml, elements, escapeHtml, type Node, type Element } from './xml';
import { readRtf } from './rtf';
import { decodeText, splitText } from './text';
import { detectChapters } from './navigation';
import type { BookFormat } from '../shared/types';

const limits = { ...ARCHIVE_LIMITS, total: 128 * 1024 ** 2 };
const unsupported = '此格式只提取正文，不还原原始分页、复杂布局、公式、修订或批注。';
function plainContent(text: string, notice: string): RichContent {
  text = text.replace(/\r\n?/g, '\n');
  if (!/\S/u.test(text) || text.includes('\ufffd')) throw new Error('文档没有可可靠提取的正文，请导出为 DOCX 或 PDF 后重试。');
  if (text.length > 32 * 1024 ** 2) throw new Error('提取的正文超过 32 MiB 限额。');
  const blocks = splitText(text); return { text, blocks, toc: detectChapters(blocks), destinations: {}, notices: [notice] };
}
export function archivePath(href: string): string {
  let decoded: string; try { decoded = decodeURIComponent(href); } catch { throw new Error('归档资源路径无效。'); }
  if (!decoded || /[\\\0?#]/.test(decoded) || decoded.startsWith('/') || /^[a-z][a-z\d+.-]*:/i.test(decoded) || decoded.split('/').includes('..')) throw new Error('拒绝外部或越界资源。');
  return path.posix.normalize(decoded);
}

export async function readDocx(bytes: Buffer): Promise<RichContent> {
  if (bytes.subarray(0, 8).equals(Buffer.from('d0cf11e0a1b11ae1', 'hex'))) throw new Error('DOCX 可能受到密码加密保护，请先解除密码或导出为 PDF。');
  const archive = await openArchive(bytes, 'DOCX', limits);
  try {
    const types = xml(await archive.read('[Content_Types].xml'));
    const main = Array.from(types.getElementsByTagNameNS('http://schemas.openxmlformats.org/package/2006/content-types', 'Override')).find((node) => node.getAttribute('PartName') === '/word/document.xml');
    if (main?.getAttribute('ContentType') !== 'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml' || [...archive.entries.keys()].some((name) => /vbaproject|encryptioninfo|encryptedpackage/i.test(name))) throw new Error('DOCX 内容类型无效、包含宏或受到加密保护；不支持 DOCM 改名导入。');
    for (const name of archive.entries.keys()) if (/\.(xml|rels)$/i.test(name)) xml(await archive.read(name));
    const document = xml(await archive.read('word/document.xml'));
    if (document.documentElement?.namespaceURI !== 'http://schemas.openxmlformats.org/wordprocessingml/2006/main' || document.documentElement.localName !== 'document') throw new Error('DOCX 正文结构无效。');
    const images = new Map<string, string>(); let imageBytes = 0;
    const converted = await mammoth.convertToHtml({ buffer: bytes, arrayBuffer: Uint8Array.from(bytes).buffer }, {
      externalFileAccess: false, includeEmbeddedStyleMap: false,
      convertImage: mammoth.images.imgElement(async (image) => {
        const key = `reader-image:${images.size}`;
        try { const data = await image.readAsBuffer(); imageBytes += data.length; if (imageBytes > 64 * 1024 ** 2) throw new Error('图片总量超限'); images.set(key, imageData(data)); }
        catch { images.set(key, ''); }
        return { src: key };
      })
    });
    const content = await controlledHtml(converted.value, async (key) => { const src = images.get(key); if (!src) throw new Error('图片不可用'); return src; });
    if (converted.messages.length) content.notices.push('DOCX 含不支持或无法转换的内容，已提取可阅读的基本正文；复杂内容请查看原文或导出为 PDF。');
    content.notices.push(unsupported); return content;
  } finally { archive.close(); }
}

class CheckedDocExtractor extends WordOleExtractor {
  override extractWordDocument(document: unknown, buffer: Buffer) {
    if (buffer.length < 512 || buffer.readUInt16LE(0) !== 0xa5ec) throw new Error('DOC WordDocument 流无效。');
    if (buffer.readUInt16LE(10) & 0x8100) throw new Error('DOC 需要密码或已加密，请选择未加密文档。');
    if (buffer.readUInt16LE(2) < 0xc1) throw new Error('此 DOC 版本暂不支持，请导出为 DOCX 或 PDF。');
    return super.extractWordDocument(document, buffer);
  }
}
export async function readDoc(bytes: Buffer): Promise<RichContent> {
  if (!bytes.subarray(0, 8).equals(Buffer.from([208,207,17,224,161,177,26,225]))) throw new Error('DOC 必须为真实的二进制 Word 文档，不能使用改后缀的 DOCX 或文本。');
  try {
    const doc = await new CheckedDocExtractor().extract(new BufferReader(bytes));
    return plainContent(doc.getBody(), 'DOC 以正文和段落顺序阅读，表格降级为文本，不保证图片和复杂排版。');
  } catch (error) {
    if ((error as Error).message.startsWith('DOC') || (error as Error).message.startsWith('此 DOC')) throw error;
    throw new Error('DOC 损坏、受到密码保护或无法提取正文，请导出为 DOCX 或 PDF 后重试。');
  }
}

export async function readMarkdown(bytes: Buffer, loadImage: (href: string) => Promise<string>) {
  const { text } = decodeText(bytes);
  return controlledHtml(new MarkdownIt({ html: false, linkify: false, typographer: false, breaks: false }).render(text), loadImage);
}

const OFFICE = 'urn:oasis:names:tc:opendocument:xmlns:office:1.0', TEXT = 'urn:oasis:names:tc:opendocument:xmlns:text:1.0', TABLE = 'urn:oasis:names:tc:opendocument:xmlns:table:1.0', DRAW = 'urn:oasis:names:tc:opendocument:xmlns:drawing:1.0', XLINK = 'http://www.w3.org/1999/xlink';
export async function readOdt(bytes: Buffer): Promise<RichContent> {
  const archive = await openArchive(bytes, 'ODT', limits);
  try {
    if ((await archive.read('mimetype')).toString('utf8') !== 'application/vnd.oasis.opendocument.text') throw new Error('ODT mimetype 无效，不是文本文件包。');
    const manifest = xml(await archive.read('META-INF/manifest.xml'));
    if (manifest.getElementsByTagNameNS('urn:oasis:names:tc:opendocument:xmlns:manifest:1.0', 'encryption-data').length) throw new Error('ODT 已加密或需要密码，请选择未加密文档。');
    for (const name of archive.entries.keys()) if (/\.xml$/i.test(name)) {
      const bytes = await archive.read(name);
      // OpenOffice writes an empty optional accelerator/current.xml. Required
      // content and manifest documents are parsed separately and cannot be empty.
      if (bytes.length) xml(bytes);
    }
    const document = xml(await archive.read('content.xml'));
    if (document.documentElement?.namespaceURI !== OFFICE || document.documentElement.localName !== 'document-content') throw new Error('ODT 正文 XML 结构无效。');
    const body = document.getElementsByTagNameNS(OFFICE, 'text')[0]; if (!body) throw new Error('ODT 缺少正文。');
    let cells = 0; const notices: string[] = [];
    const render = (node: Node, depth = 0): string => {
      if (depth > 256) throw new Error('ODT 正文嵌套超限。');
      if (node.nodeType === 3 || node.nodeType === 4) return escapeHtml(node.nodeValue || '');
      if (node.nodeType !== 1) return '';
      const element = node as Element, local = element.localName || '', ns = element.namespaceURI;
      if ((ns === OFFICE && ['annotation', 'scripts'].includes(local)) || (ns === TEXT && local === 'tracked-changes') || ['object', 'object-ole', 'math'].includes(local)) { notices.push('ODT 包含不支持的对象、公式、修订或批注，已略过这些内容。'); return ''; }
      const nested = () => Array.from(element.childNodes).map((child) => render(child, depth + 1)).join('');
      if (ns === TEXT) {
        if (local === 'h') { const level = Math.max(1, Math.min(6, Number(element.getAttributeNS(TEXT, 'outline-level')) || 1)); return `<h${level}>${nested()}</h${level}>`; }
        if (local === 'p') return `<p>${nested()}</p>`;
        if (local === 'list') return `<ul>${nested()}</ul>`;
        if (local === 'list-item') return `<li>${nested()}</li>`;
        if (local === 'line-break') return '<br/>';
        if (local === 'tab') return '\t';
        if (local === 's') { const count = Number(element.getAttributeNS(TEXT, 'c') || 1); if (!Number.isInteger(count) || count < 1 || count > 4096) throw new Error('ODT 空格重复次数超限。'); return ' '.repeat(count); }
        if (local === 'a') { const href = element.getAttributeNS(XLINK, 'href') || ''; return href.startsWith('#') ? `<a href="${escapeHtml(href)}">${nested()}</a>` : nested(); }
        if (local === 'bookmark' || local === 'bookmark-start') return `<span id="${escapeHtml(element.getAttributeNS(TEXT, 'name') || '')}"></span>`;
      }
      if (ns === TABLE) {
        if (local === 'table') return `<table>${nested()}</table>`;
        if (local === 'table-row') { const count = Number(element.getAttributeNS(TABLE, 'number-rows-repeated') || 1); if (!Number.isInteger(count) || count < 1 || count > 1000) throw new Error('ODT 表格重复行超限。'); return `<tr>${nested()}</tr>`.repeat(count); }
        if (local === 'table-cell' || local === 'covered-table-cell') { const count = Number(element.getAttributeNS(TABLE, 'number-columns-repeated') || 1); cells += count; if (!Number.isInteger(count) || count < 1 || cells > 10000) throw new Error('ODT 表格单元格超限。'); return `<td>${nested()}</td>`.repeat(count); }
      }
      if (ns === DRAW && local === 'image') { const href = element.getAttributeNS(XLINK, 'href') || ''; return `<img src="${escapeHtml(href)}" alt="文档插图"/>`; }
      return nested();
    };
    let imageBytes = 0;
    const content = await controlledHtml(render(body), async (href) => {
      const data = await archive.read(archivePath(href)); imageBytes += data.length;
      if (imageBytes > 64 * 1024 ** 2) throw new Error('ODT 图片总量超过 64 MiB 限额。');
      return imageData(data);
    });
    content.notices.push(...new Set(notices), unsupported); return content;
  } finally { archive.close(); }
}

export async function readOfficeFormat(format: BookFormat, bytes: Buffer, loadImage: (href: string) => Promise<string>): Promise<RichContent> {
  try {
    if (format === 'docx') return await readDocx(bytes);
    if (format === 'doc') return await readDoc(bytes);
    if (format === 'md') return await readMarkdown(bytes, loadImage);
    if (format === 'html') return await controlledHtml(decodeText(bytes).text, loadImage, true);
    if (format === 'rtf') return plainContent(readRtf(bytes), 'RTF 以正文和分段阅读，表格降级为文本，不保证图片和复杂排版。');
    if (format === 'odt') return await readOdt(bytes);
    throw new Error('不支持的文档格式。');
  } catch (error) { throw new Error(`${format.toUpperCase()} 导入失败：${(error as Error).message}`); }
}
