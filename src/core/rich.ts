import { parse, serializeOuter, type DefaultTreeAdapterMap } from 'parse5';
import { htmlToText } from './epub';
import { splitText } from './text';
import type { Anchor, TextBlock, TocEntry } from '../shared/types';
export { imageData } from './image';

export interface RichContent { text: string; blocks: TextBlock[]; toc: TocEntry[]; destinations: Record<string, Anchor>; notices: string[]; title?: string }
type Node = DefaultTreeAdapterMap['node'];
const children = (node: Node): Node[] => 'childNodes' in node ? node.childNodes : [];
const tag = (node: Node) => 'tagName' in node ? node.tagName : '';
const attr = (node: Node, name: string) => 'attrs' in node ? node.attrs.find((item) => item.name === name)?.value : undefined;
const all = (node: Node, name: string): Node[] => [...(tag(node) === name ? [node] : []), ...children(node).flatMap((child) => all(child, name))];
const raw = (node: Node): string => node.nodeName === '#text' ? (node as DefaultTreeAdapterMap['textNode']).value : children(node).map(raw).join('');
const plain = (node: Node) => htmlToText('tagName' in node ? serializeOuter(node) : raw(node));

export async function controlledHtml(html: string, loadImage: (href: string) => Promise<string>, article = false): Promise<RichContent> {
  const blocks: TextBlock[] = [], toc: TocEntry[] = [], destinations: Record<string, Anchor> = Object.create(null), notices: string[] = [];
  const headings: { level: number; entry: TocEntry }[] = [], slugs = new Set<string>(); let offset = 0;
  const add = (body: string, node: Node, extra: Partial<TextBlock> = {}) => {
    if (!body.trim()) return;
    const text = `${extra.kind === 'code' || extra.kind === 'table' ? body : body.trim()}\n\n`, start = offset;
    const links: NonNullable<TextBlock['links']> = [], inlineCode: NonNullable<TextBlock['inlineCode']> = [];
    let cursor = 0;
    for (const link of all(node, 'a')) {
      const href = attr(link, 'href'), label = plain(link), at = text.indexOf(label, cursor);
      if (href?.startsWith('#') && label && at >= 0) { try { links.push({ start: at, end: at + label.length, target: decodeURIComponent(href.slice(1)) }); } catch { /* Invalid targets remain text. */ } cursor = at + label.length; }
    }
    cursor = 0;
    if (extra.kind !== 'code') for (const code of all(node, 'code')) { const value = raw(code), at = text.indexOf(value, cursor); if (at >= 0 && value) { inlineCode.push({ start: at, end: at + value.length }); cursor = at + value.length; } }
    const pieces = ['image', 'table'].includes(extra.kind || '') ? [{ start: 0, end: text.length, text }] : splitText(text);
    for (const piece of pieces) {
      const ranges = <T extends { start: number; end: number }>(items: T[]) => items.filter((item) => item.start < piece.end && item.end > piece.start).map((item) => ({ ...item, start: Math.max(0, item.start - piece.start), end: Math.min(piece.text.length, item.end - piece.start) }));
      blocks.push({ ...piece, ...extra, start: start + piece.start, end: start + piece.end, links: ranges(links), inlineCode: ranges(inlineCode) });
    }
    if (extra.kind === 'heading') {
      const base = attr(node, 'id') || body.trim().toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s+/g, '-') || 'section';
      let slug = base, index = 1; while (slugs.has(slug)) slug = `${base}-${index++}`; slugs.add(slug);
      destinations[slug] = { offset: start, top: 0 };
      const entry = { title: body.trim().slice(0, 300), anchor: { offset: start, top: 0 }, children: [] };
      const level = extra.level || 1; while (headings.length && headings.at(-1)!.level >= level) headings.pop();
      (headings.at(-1)?.entry.children || toc).push(entry); headings.push({ level, entry });
    }
    const visitIds = (child: Node) => { const id = attr(child, 'id'); if (id) destinations[id] = { offset: start + Math.max(0, text.indexOf(plain(child))), top: 0 }; for (const item of children(child)) visitIds(item); };
    visitIds(node); offset += text.length;
  };
  const walk = async (node: Node, quote = false): Promise<void> => {
    const name = tag(node);
    if (['head', 'script', 'style', 'noscript', 'iframe', 'object', 'embed', 'svg', 'math', 'template', 'nav'].includes(name) || attr(node, 'hidden') !== undefined || attr(node, 'aria-hidden') === 'true') return;
    const id = attr(node, 'id'); if (id) destinations[id] = { offset, top: 0 };
    if (name === 'img') {
      const alt = attr(node, 'alt')?.trim() || '插图'; let src: string | undefined;
      try { src = await loadImage(attr(node, 'src') || ''); } catch { notices.push(`插图“${alt}”缺失、越界或不支持，已显示替代文字。`); }
      add(`［${alt}］`, node, { kind: 'image', image: { alt, src } }); return;
    }
    if (name === 'pre') { add(raw(node).replace(/\r\n?/g, '\n'), node, { kind: 'code' }); return; }
    if (name === 'table') {
      const cells = all(node, 'tr').map((row) => children(row).filter((cell) => ['td', 'th'].includes(tag(cell))).map(plain));
      add(cells.map((row) => row.join('\t')).join('\n'), node, { kind: 'table', cells }); return;
    }
    if (/^(p|h[1-6]|li|figcaption)$/.test(name) && !all(node, 'img').length && !(name === 'li' && (all(node, 'ul').length || all(node, 'ol').length))) {
      add(plain(node), node, /^h/.test(name) ? { kind: 'heading', level: Number(name[1]) } : name === 'li' ? { kind: 'list' } : quote ? { kind: 'quote' } : {}); return;
    }
    if (node.nodeName === '#text') { add(raw(node).replace(/\s+/g, ' '), node, quote ? { kind: 'quote' } : {}); return; }
    for (const child of children(node)) await walk(child, quote || name === 'blockquote');
  };
  const document = parse(html);
  await walk(article ? all(document, 'main')[0] || all(document, 'article')[0] || all(document, 'body')[0] || document : document);
  const text = blocks.map((block) => block.text).join('');
  if (!blocks.some((block) => block.image ? !!block.image.src : /\S/u.test(block.text))) throw new Error('文档没有可提取的正文或可显示图片，请导出为 DOCX 或 PDF 后重试。');
  return { text, blocks, toc, destinations, notices: [...new Set(notices)], title: toc[0]?.title };
}
