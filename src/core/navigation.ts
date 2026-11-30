import type { Anchor, TextBlock, TocEntry } from '../shared/types';

export function detectChapters(blocks: TextBlock[]): TocEntry[] {
  const result: TocEntry[] = [];
  for (const block of blocks) {
    let offset = block.start;
    for (const line of block.text.split('\n')) {
      const title = line.trim();
      if (title.length <= 80 && /^(?:第[零〇一二三四五六七八九十百千万两\d]+[章回节卷部篇].*|(?:chapter|part)\s+[\divxlc]+(?:\b.*)?|序章|序言|前言|后记|尾声)$/i.test(title)) result.push({ title, anchor: { offset: offset + line.indexOf(title), top: 0 }, children: [] });
      offset += line.length + 1;
      if (result.length >= 10000) return result;
    }
  }
  return result;
}

// Only whitespace differences can be migrated automatically. Keep the original
// snapshot when the textual sequence changed or cannot be proved equivalent.
export function mapLegacyAnchors(oldText: string, newText: string, anchors: Anchor[]): Anchor[] | null {
  const oldPositions: number[] = [], newPositions: number[] = [];
  for (let i = 0; i < oldText.length; i++) if (!/\s/u.test(oldText[i])) oldPositions.push(i);
  for (let i = 0; i < newText.length; i++) if (!/\s/u.test(newText[i])) newPositions.push(i);
  if (oldPositions.length !== newPositions.length || oldPositions.some((pos, i) => oldText[pos] !== newText[newPositions[i]])) return null;
  return anchors.map((anchor) => {
    let lo = 0, hi = oldPositions.length;
    while (lo < hi) { const mid = (lo + hi) >>> 1; if (oldPositions[mid] < anchor.offset) lo = mid + 1; else hi = mid; }
    return { offset: newPositions[Math.min(lo, newPositions.length - 1)] ?? 0, top: anchor.top };
  });
}

export class NavigationHistory {
  private entries = new Map<string, Anchor[]>();
  push(id: string, anchor: Anchor) {
    const stack = this.entries.get(id) || [], last = stack.at(-1);
    if (!last || last.offset !== anchor.offset || Math.abs(last.top - anchor.top) > 1) stack.push({ ...anchor });
    if (stack.length > 100) stack.shift(); this.entries.set(id, stack);
  }
  pop(id: string) { return this.entries.get(id)?.pop(); }
  has(id: string) { return !!this.entries.get(id)?.length; }
  clear(id: string) { this.entries.delete(id); }
}

export function fitPdfScale(mode: 'manual' | 'width' | 'page', width: number, height: number, ratio: number, manual: number) {
  return mode === 'manual' ? manual : mode === 'width' ? 1 : Math.max(0.05, Math.min(1, (height - 60) / Math.max(1, width * ratio)));
}
