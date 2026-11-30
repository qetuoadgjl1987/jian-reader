import { describe, expect, it } from 'vitest';
import iconv from 'iconv-lite';
import { decodeText, splitText } from '../../src/core/text';

describe('中文文本解码', () => {
  const text = '　　第一章：你好，世界！\n\nEnglish 123\n尾行\n';
  it.each(['utf8', 'gbk', 'gb18030'])('%s 保留缩进、空行和尾换行', (encoding) => {
    expect(decodeText(iconv.encode(text, encoding)).text).toBe(text);
  });
  it('UTF-8 BOM 移除且严格校验；四字节 GB18030 字符可读取', () => {
    expect(decodeText(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(text)])).text).toBe(text);
    const rare = '中文𠀀与😀';
    expect(decodeText(iconv.encode(rare, 'gb18030'))).toEqual({ text: rare, encoding: 'GB18030' });
    expect(() => decodeText(Buffer.from([0xef, 0xbb, 0xbf, 0xff]))).toThrow('解码');
  });
  it('规范换行但不 trim，空文件和空白文件可继续处理', () => {
    expect(decodeText(Buffer.from(' \r\n甲\r乙\n\n')).text).toBe(' \n甲\n乙\n\n');
    expect(decodeText(Buffer.alloc(0)).text).toBe('');
    expect(decodeText(Buffer.from('　 \t\n')).text).toBe('　 \t\n');
  });
  it.each([[0x81], [0x81, 0x30, 0x81], [0xff, 0xff], [0x41, 0, 0x42], [1, 2, 3]])('拒绝损坏或二进制样本 %j', (...bytes) => {
    expect(() => decodeText(Buffer.from(bytes))).toThrow('解码');
  });
  it('不把可疑替换符当作已正确解码', () => { expect(() => decodeText(Buffer.from('坏\ufffd'))).toThrow('解码'); });
});
describe('稳定 UTF-16 文本分块', () => {
  it('完整重组混合文本，偏移连续且不拆开代理对', () => {
    const text = ('　中😀𠀀\n\n' + '长'.repeat(7000)).repeat(6);
    const blocks = splitText(text);
    expect(blocks.map((block) => block.text).join('')).toBe(text);
    for (let i = 0; i < blocks.length; i++) {
      const block = blocks[i];
      expect(block.start).toBe(i ? blocks[i - 1].end : 0);
      expect(block.end - block.start).toBeLessThanOrEqual(2048);
      expect(block.text).toBe(text.slice(block.start, block.end));
      expect(/[\uD800-\uDBFF]$/.test(block.text)).toBe(false);
    }
  });
  it('优先在换行分块；空文本没有块；限制值必须合法', () => {
    expect(splitText('12345\nabcdef', 8).map((item) => item.text)).toEqual(['12345\n', 'abcdef']);
    expect(splitText('')).toEqual([]);
    expect(() => splitText('a', 0)).toThrow();
  });
  it('20 MiB 中文长段落产生有界数量的文本块', () => {
    const text = '中'.repeat(Math.ceil(20 * 1024 * 1024 / 3));
    const blocks = splitText(text);
    expect(blocks.length).toBeLessThan(3500);
    expect(blocks.at(-1)!.end).toBe(text.length);
  });
});
