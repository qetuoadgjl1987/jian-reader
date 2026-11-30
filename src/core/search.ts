export interface SearchMatch { offset: number; length: number; page?: number }
// Search the complete source in yielding chunks. Cancellation is checked between
// chunks and overlapping input allows matches across chunk / virtual row edges.
export async function searchText(text: string, query: string, cancelled = () => false): Promise<SearchMatch[]> {
  if (!query) return [];
  const pattern = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'giu'), result: SearchMatch[] = [], size = 65536;
  let nextAllowed = 0;
  for (let start = 0; start < text.length; start += size) {
    if (cancelled()) return [];
    const part = text.slice(start, start + size + query.length); pattern.lastIndex = Math.max(0, nextAllowed - start);
    for (let match = pattern.exec(part); match && match.index < size; match = pattern.exec(part)) { result.push({ offset: start + match.index, length: match[0].length }); nextAllowed = start + match.index + match[0].length; }
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }
  return cancelled() ? [] : result;
}
