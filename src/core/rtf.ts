import iconv from 'iconv-lite';

export function readRtf(bytes: Buffer): string {
  if (bytes.length > 32 * 1024 ** 2) throw new Error('RTF 超过 32 MiB 输入限额。');
  const input = bytes.toString('latin1');
  if (!/^\{\\rtf1(?=[\\\s{])/.test(input)) throw new Error('RTF 文件头无效，请选择真正的 RTF 文档。');
  type State = { codepage: string; uc: number; skip: boolean; hidden: boolean; fontTable: boolean; fontId: number };
  let state: State = { codepage: 'cp1252', uc: 1, skip: false, hidden: false, fontTable: false, fontId: 0 };
  const stack: State[] = [], fonts = new Map<number, string>(), result: string[] = [], raw: number[] = [];
  let length = 0, fallback = 0, closed = false;
  const append = (text: string) => { if (state.skip || state.hidden || state.fontTable) return; length += text.length; if (length > 32 * 1024 ** 2) throw new Error('RTF 正文超限。'); result.push(text); };
  const flush = () => { if (raw.length) { const text = iconv.decode(Buffer.from(raw), state.codepage); if (text.includes('\ufffd')) throw new Error('RTF 中文代码页无法正确解码。'); append(text); raw.length = 0; } };
  const byte = (value: number) => { if (fallback > 0) { fallback--; return; } if (!state.skip && !state.hidden && !state.fontTable) raw.push(value); if (raw.length >= 8192 && value < 128) flush(); };
  const ignored = new Set(['fonttbl', 'colortbl', 'stylesheet', 'info', 'pict', 'object', 'objdata', 'datastore', 'themedata', 'listtable', 'listoverridetable', 'revtbl', 'filetbl', 'generator', 'fldinst', 'xmlopen', 'xmlattrname', 'xmlattrvalue']);
  for (let i = 0; i < input.length;) {
    const char = input[i++];
    if (closed) { if (!/\s/.test(char)) throw new Error('RTF 结束后存在无效内容。'); continue; }
    if (char === '{') { flush(); if (stack.length >= 256) throw new Error('RTF 嵌套层数超限。'); stack.push({ ...state }); continue; }
    if (char === '}') { flush(); const previous = stack.pop(); if (!previous) throw new Error('RTF 分组损坏。'); state = previous; if (!stack.length) closed = true; continue; }
    if (char === '\r' || char === '\n') continue;
    if (char !== '\\') { byte(char.charCodeAt(0)); continue; }
    const next = input[i++];
    if (next === undefined) throw new Error('RTF 控制结构不完整。');
    if (['\\', '{', '}'].includes(next)) { byte(next.charCodeAt(0)); continue; }
    if (next === "'") {
      const hex = input.slice(i, i + 2); if (!/^[\da-f]{2}$/i.test(hex)) throw new Error('RTF 十六进制字符损坏。'); byte(parseInt(hex, 16)); i += 2; continue;
    }
    flush();
    if (next === '*') { state.skip = true; continue; }
    if (!/[a-z]/i.test(next)) { if (fallback) fallback--; else if (next === '~') append('\u00a0'); else if (next === '_') append('‑'); continue; }
    let word = next;
    while (i < input.length && /[a-z]/i.test(input[i])) { word += input[i++]; if (word.length > 64) throw new Error('RTF 控制字超限。'); }
    let sign = 1; if (input[i] === '-') { sign = -1; i++; }
    const start = i; while (i < input.length && /\d/.test(input[i])) i++;
    if (i - start > 10) throw new Error('RTF 控制参数超限。');
    const value = i > start ? Number(input.slice(start, i)) * sign : undefined;
    if (input[i] === ' ') i++;
    if (word === 'bin') { if (value === undefined || value < 0 || i + value > input.length) throw new Error('RTF 二进制对象损坏。'); i += value; continue; }
    if (word === 'fonttbl') state.fontTable = true;
    if (ignored.has(word) || /^header|^footer/.test(word)) { state.skip = true; continue; }
    if (word === 'ansicpg') { const encoding = `cp${value}`; if (!iconv.encodingExists(encoding)) throw new Error('RTF 使用不支持的中文代码页。'); state.codepage = encoding; }
    else if (word === 'uc') { if (value === undefined || value < 0 || value > 16) throw new Error('RTF Unicode 回退长度无效。'); state.uc = value; }
    else if (word === 'u') { if (value === undefined || value < -32768 || value > 65535) throw new Error('RTF Unicode 字符无效。'); append(String.fromCharCode(value & 65535)); fallback = state.uc; }
    else if (word === 'f') { state.fontId = value ?? 0; if (!state.fontTable && fonts.has(state.fontId)) state.codepage = fonts.get(state.fontId)!; }
    else if (word === 'fcharset' && state.fontTable) { const code = ({ 0: 'cp1252', 128: 'cp932', 129: 'cp949', 134: 'cp936', 136: 'cp950', 204: 'cp1251' } as Record<number, string>)[value ?? 0]; if (code) fonts.set(state.fontId, code); }
    else if (word === 'v') state.hidden = value !== 0;
    else if (['par', 'line', 'row', 'page', 'sect'].includes(word)) append('\n');
    else if (['tab', 'cell'].includes(word)) append('\t');
    else if (word === 'emdash') append('—'); else if (word === 'endash') append('–'); else if (word === 'bullet') append('•');
    else if (word === 'lquote' || word === 'rquote') append(word === 'lquote' ? '‘' : '’');
    else if (word === 'ldblquote' || word === 'rdblquote') append(word === 'ldblquote' ? '“' : '”');
  }
  flush();
  if (stack.length || !closed) throw new Error('RTF 分组损坏或文件不完整。');
  const text = result.join(''); if (!/\S/u.test(text)) throw new Error('RTF 没有可提取的正文。'); return text;
}
