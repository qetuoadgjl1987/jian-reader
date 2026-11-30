import { expect, it } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import { htmlToText, readEpub } from '../../src/core/epub';
import { epubEntries, makeEpub } from '../fixtures/books';

it('按 spine 而非压缩包或 manifest 顺序读取 EPUB，并保留章节段落', async () => {
  const book = await readEpub(makeEpub());
  expect(book.title).toBe('山间来信');
  expect(book.text.startsWith('第一章 初见\n\n甲第00000段')).toBe(true);
  expect(book.text.indexOf('第二章 晚风')).toBeGreaterThan(book.text.indexOf('甲第01499段'));
  expect(book.text).not.toContain('epubExecuted'); expect(book.text).not.toContain('隐藏文字'); expect(book.text).not.toContain('不应进入正文');
});
it('提取正文时不执行 HTML，保留行内文本、换行和图片替代文字', () => {
  expect(htmlToText('<h1>标题</h1><p>甲<strong>乙</strong> &amp; 丙<br/>丁</p><img alt="地图"/><script>alert(1)</script>')).toBe('标题\n\n甲乙 & 丙\n丁\n\n［地图］');
});
it('损坏、缺失章节或外部正文链接会明确拒绝', async () => {
  await expect(readEpub(Buffer.from('bad'))).rejects.toThrow('EPUB');
  const missing = epubEntries(); delete (missing as Record<string, Uint8Array>)['OEBPS/one.xhtml'];
  await expect(readEpub(Buffer.from(zipSync(missing)))).rejects.toThrow('缺失');
  const external = epubEntries(); external['OEBPS/book.opf'] = strToU8(new TextDecoder().decode(external['OEBPS/book.opf']).replace('one.xhtml', 'https://example.com/book.xhtml'));
  await expect(readEpub(Buffer.from(zipSync(external)))).rejects.toThrow('外部');
});
it('拒绝加密章节，同时允许不影响正文的字体混淆', async () => {
  const entries = epubEntries() as Record<string, Uint8Array>;
  entries['META-INF/encryption.xml'] = strToU8('<encryption><EncryptedData><CipherData><CipherReference URI="OEBPS/one.xhtml"/></CipherData></EncryptedData></encryption>');
  await expect(readEpub(Buffer.from(zipSync(entries)))).rejects.toThrow('加密保护');
  entries['META-INF/encryption.xml'] = strToU8('<encryption><EncryptedData><CipherData><CipherReference URI="OEBPS/fonts/font.otf"/></CipherData></EncryptedData></encryption>');
  expect((await readEpub(Buffer.from(zipSync(entries)))).title).toBe('山间来信');
});
