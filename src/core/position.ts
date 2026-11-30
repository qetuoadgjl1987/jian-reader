import type { Anchor, BookFormat, TextBlock } from '../shared/types';
export function clampAnchor(value: unknown, length: number): Anchor {
  const item = value as Partial<Anchor> | null;
  return {
    offset: Math.max(0, Math.min(Math.max(0, length - 1), Number.isFinite(item?.offset) ? Math.floor(item!.offset!) : 0)),
    top: Math.max(-2000, Math.min(2000, Number.isFinite(item?.top) ? item!.top! : 0))
  };
}
export function clampPosition(value: unknown, length: number, format: BookFormat): Anchor {
  const anchor = clampAnchor(value, length);
  return format === 'pdf' ? { offset: anchor.offset, top: Math.max(0, Math.min(1, anchor.top)) } : anchor;
}
export function blockAt(blocks: Pick<TextBlock, 'start' | 'end'>[], offset: number): number {
  let lo = 0, hi = blocks.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (blocks[mid].end <= offset) lo = mid + 1; else hi = mid;
  }
  return lo;
}
