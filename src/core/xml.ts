import { DOMParser, type Document, type Element, type Node } from '@xmldom/xmldom';
export type { Document, Element, Node };

export function xml(bytes: Buffer | string): Document {
  const text = typeof bytes === 'string' ? bytes : new TextDecoder(bytes[0] === 255 && bytes[1] === 254 ? 'utf-16le' : bytes[0] === 254 && bytes[1] === 255 ? 'utf-16be' : 'utf-8', { fatal: true }).decode(bytes);
  if (/<!\s*(?:DOCTYPE|ENTITY)\b/i.test(text)) throw new Error('XML 不允许 DTD 或外部实体。');
  return new DOMParser({ onError: (_level, message) => { throw new Error(`XML 损坏：${message}`); } }).parseFromString(text, 'application/xml');
}
export function elements(node: Node): Element[] { return Array.from(node.childNodes).filter((child): child is Element => child.nodeType === 1); }
export const escapeHtml = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
