export function textRange(element: Node, offset: number, length = 1): Range | null {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = []; let node: Node | null;
  while ((node = walker.nextNode())) nodes.push(node as Text);
  if (!nodes.length) return null;
  const point = (index: number): [Text, number] => {
    for (const text of nodes) { if (index < text.length) return [text, Math.max(0, index)]; index -= text.length; }
    const last = nodes.at(-1)!; return [last, last.length];
  };
  const [start, from] = point(offset), [end, to] = point(offset + length), range = document.createRange();
  range.setStart(start, from); range.setEnd(end, to); return range;
}
