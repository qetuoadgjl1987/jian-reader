import { afterEach, expect, it } from 'vitest';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { Worker } from 'node:worker_threads';
import { zipSync, strToU8 } from 'fflate';
import iconv from 'iconv-lite';
import { readDocx, readDoc, readMarkdown, readOdt, readOfficeFormat } from '../../src/core/formats';
import { readRtf } from '../../src/core/rtf';
import { openArchive, ARCHIVE_LIMITS } from '../../src/core/archive';
import { markdownImageLoader } from '../../src/main/markdown-images';
import { runParseWorker } from '../../src/main/parse-worker';
import { defaults, StateStore, validateState } from '../../src/main/store';
import { fileId } from '../../src/main/identity';
import { BOOK_FORMATS } from '../../src/shared/types';
import { makeDocx, makeOdt, makeMarkdown, makeRtf, docxEntries, odtEntries, png } from '../fixtures/formats';

const directories: string[] = [];
it('OpenOffice 生成的独立 ODT 样本：真实表格和内嵌图片', async () => {
  const table = await readOdt(await fs.readFile(path.resolve('tests/fixtures/odt/simpletable.odt')));
  expect(table.blocks.find((block) => block.cells)?.cells).toEqual([['Cell 1', 'Cell 2'], ['Cell 3 (bold)', 'Cell 4 (italic)']]);
  const images = await readOdt(await fs.readFile(path.resolve('tests/fixtures/odt/images.odt')));
  expect(images.blocks.some((block) => block.image?.src?.startsWith('data:image/'))).toBe(true);
});
async function directory() { const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'jian-format-unit-')); directories.push(dir); return dir; }
afterEach(async () => { for (const dir of directories.splice(0)) await fs.rm(dir, { recursive: true, force: true }); });
const noImage = async () => { throw new Error('no image'); };

it('DOCX 解析中文混合语言、标题层级、列表、表格和内嵌位图，生成连续偏移', async () => {
  const book = await readDocx(makeDocx(5));
  expect(book.text).toContain('中文与 English 第一段。'); expect(book.text).toContain('列表项目'); expect(book.text).toContain('杭州');
  expect(book.toc[0].title).toBe('文档阅读标题'); expect(book.toc[0].children[0].title).toBe('深入阅读');
  expect(book.blocks.find((block) => block.cells)?.cells).toEqual([['姓名', '城市'], ['读者', '杭州']]);
  expect(book.blocks.find((block) => block.image)?.image?.src).toMatch(/^data:image\/png;base64,/);
  expect(book.blocks.some((block) => block.kind === 'list')).toBe(true);
  for (let i = 0; i < book.blocks.length; i++) { expect(book.blocks[i].start).toBe(i ? book.blocks[i - 1].end : 0); expect(book.text.slice(book.blocks[i].start, book.blocks[i].end)).toBe(book.blocks[i].text); }
});
it('DOCX 拒绝损坏、缺失正文、空白、DTD、宏类型改名和加密容器', async () => {
  await expect(readDocx(Buffer.from('bad'))).rejects.toThrow('DOCX');
  const entries = docxEntries(1) as Record<string, Uint8Array>; delete entries['word/document.xml']; await expect(readDocx(Buffer.from(zipSync(entries)))).rejects.toThrow();
  const macro = docxEntries(1); macro['[Content_Types].xml'] = strToU8(new TextDecoder().decode(macro['[Content_Types].xml']).replace('wordprocessingml.document.main+xml', 'ms-word.document.macroEnabled.main+xml'));
  await expect(readDocx(Buffer.from(zipSync(macro)))).rejects.toThrow('宏');
  const dtd = docxEntries(1); dtd['word/document.xml'] = strToU8('<!DOCTYPE x [<!ENTITY a SYSTEM "file:///secret">]><x>&a;</x>'); await expect(readDocx(Buffer.from(zipSync(dtd)))).rejects.toThrow('DTD');
  const empty = docxEntries(0); empty['word/document.xml'] = strToU8('<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p/></w:body></w:document>'); await expect(readDocx(Buffer.from(zipSync(empty)))).rejects.toThrow('没有可提取');
  const encrypted = docxEntries(0) as Record<string, Uint8Array>; encrypted.EncryptionInfo = strToU8('encrypted'); await expect(readDocx(Buffer.from(zipSync(encrypted)))).rejects.toThrow('加密');
});
it('真实二进制 DOC 中文、段落及表格按阅读顺序提取，不能用 DOCX 冒充', async () => {
  const chinese = await readDoc(await fs.readFile('tests/fixtures/doc/chinese.doc'));
  expect(chinese.text).toContain('这是一个用来测试nodejs解析Word文档'); expect(chinese.text).toContain('\nThis is a test for parsing the Word file in node.');
  const table = await readDoc(await fs.readFile('tests/fixtures/doc/table.doc'));
  expect(table.text.indexOf('License')).toBeLessThan(table.text.indexOf('Can You Release Commercial Works?')); expect(table.text).toContain('\tGPL v3.0\tLGPL v3.0');
  await expect(readDoc(makeDocx(1))).rejects.toThrow('真实的二进制'); await expect(readDoc(Buffer.alloc(512))).rejects.toThrow('真实的二进制');
});
it('DOC 加密标记在正文提取前被拒绝，损坏 CFB 可恢复失败', async () => {
  const bytes = await fs.readFile('tests/fixtures/doc/chinese.doc'), at = bytes.indexOf(Buffer.from([0xec, 0xa5])); expect(at).toBeGreaterThan(511);
  bytes.writeUInt16LE(bytes.readUInt16LE(at + 10) | 0x0100, at + 10); await expect(readDoc(bytes)).rejects.toThrow('密码');
  await expect(readDoc(bytes.subarray(0, 512))).rejects.toThrow('DOC');
});
it('Markdown 标题、引用、表格、内联代码和代码块空白完整，原始 HTML 不执行', async () => {
  const book = await readMarkdown(Buffer.concat([makeMarkdown(3), Buffer.from('\n<script>window.evil=true</script>\n')]), async () => `data:image/png;base64,${png.toString('base64')}`);
  expect(book.blocks.find((block) => block.kind === 'code')?.text).toBe('    first = 1\n\tsecond = 2\n\n\n\n');
  expect(book.blocks.some((block) => block.inlineCode?.length)).toBe(true); expect(book.blocks.some((block) => block.kind === 'quote')).toBe(true);
  expect(book.toc[0].children[0].title).toBe('深入阅读'); expect(book.text).toContain('<script>window.evil=true</script>');
  expect(book.blocks.find((block) => block.cells)?.cells?.[1]).toEqual(['读者', '杭州']);
});
it('Markdown 主进程图片校验目录真实路径、符号链接、资源类型与缺失降级', async () => {
  const dir = await directory(), root = path.join(dir, 'book'), outside = path.join(dir, 'outside'); await fs.mkdir(root); await fs.mkdir(outside); await fs.writeFile(path.join(root, 'book.md'), '# 文档'); await fs.writeFile(path.join(root, 'inside.png'), png); await fs.writeFile(path.join(outside, 'private.png'), png); await fs.writeFile(path.join(root, 'bad.png'), '<script>evil</script>');
  await fs.symlink(outside, path.join(root, 'linked'), process.platform === 'win32' ? 'junction' : 'dir');
  const load = markdownImageLoader(path.join(root, 'book.md'));
  expect(await load('inside.png')).toMatch(/^data:image\/png/);
  for (const href of ['../outside/private.png', '%2e%2e/outside/private.png', 'linked/private.png', 'https://bad.test/img.png', 'file:///secret', path.join(outside, 'private.png'), 'bad.png', 'absent.png', 'data:image/png;base64,AA==']) await expect(load(href)).rejects.toThrow();
  const content = await readMarkdown(Buffer.from('# 正文\n\n![缺失](missing.png)\n\n可继续阅读'), load); expect(content.notices.join()).toContain('缺失'); expect(content.text).toContain('可继续阅读');
});
it('RTF 中文代码页十六进制、原始字节、Unicode 与嵌套分组正确', () => {
  const gbk = iconv.encode('中文段落', 'gbk'), hex = [...gbk].map((byte) => `\\'${byte.toString(16).padStart(2, '0')}`).join('');
  expect(readRtf(Buffer.from(`{\\rtf1\\ansi\\ansicpg936 ${hex}\\par {\\b English}\\tab Table\\cell Cell\\row \\uc1\\u20320?\\u22909?}`, 'ascii'))).toBe('中文段落\nEnglish\tTable\tCell\n你好');
  expect(readRtf(Buffer.concat([Buffer.from('{\\rtf1\\ansi\\ansicpg936 '), gbk, Buffer.from('}')]))).toBe('中文段落');
  expect(readRtf(Buffer.from('{\\rtf1\\ansi\\uc2\\u20320??\\u22909?? \\uc0\\u-10179\\u-8704}'))).toBe('你好 😀');
  expect(readRtf(makeRtf(2))).toContain('文档第0001段');
});
it('RTF 跳过字体表、图片和字段指令，保留表格正文并处理字体中文代码页', () => {
  const input = "{\\rtf1\\ansi{\\fonttbl{\\f0\\fcharset134 SimSun;}}\\f0 \\'d6\\'d0\\'ce\\'c4{\\*\\generator hidden;}{\\field{\\*\\fldinst HYPERLINK secret}{\\fldrslt link}}{\\pict\\bin3 {}}}visible}";
  const body = readRtf(Buffer.from(input)); expect(body).toBe('中文linkvisible'); expect(body).not.toContain('fonttbl');
});
it('RTF 拒绝伪装文本、错误分组、非法转义、过深与超限参数', () => {
  for (const input of ['plain', '{\\rtf1 missing', '{\\rtf1 text}extra', "{\\rtf1 \\'zz}", '{\\rtf1\\uc99 x}', '{\\rtf1\\bin99 x}', `{\\rtf1 ${'{'.repeat(260)}x${'}'.repeat(261)}`]) expect(() => readRtf(Buffer.from(input))).toThrow();
});
it('ODT 独立解析命名空间、中文、标题层级、列表、表格及内嵌图片', async () => {
  const book = await readOdt(makeOdt(2)); expect(book.text).toContain('中文与 English'); expect(book.text).toContain('杭州'); expect(book.toc[0].children[0].title).toBe('深入阅读');
  expect(book.blocks.find((block) => block.image)?.image?.src).toMatch(/^data:image\/png/);
  const alternate = odtEntries(1); alternate['content.xml'] = strToU8(new TextDecoder().decode(alternate['content.xml']).replace(/text:/g, 't:').replace('xmlns:text=', 'xmlns:t='));
  expect((await readOdt(Buffer.from(zipSync(alternate)))).text).toContain('中文与 English');
});
it('ODT 拒绝加密、错误包、XML 实体、重复表格超限；缺失图片明确提示', async () => {
  const missing = odtEntries(1) as Record<string, Uint8Array>; delete missing['Pictures/picture.png']; expect((await readOdt(Buffer.from(zipSync(missing)))).notices.join()).toContain('缺失');
  const encrypted = odtEntries(1); encrypted['META-INF/manifest.xml'] = strToU8('<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0"><manifest:encryption-data/></manifest:manifest>'); await expect(readOdt(Buffer.from(zipSync(encrypted)))).rejects.toThrow('加密');
  const bad = odtEntries(1); bad['content.xml'] = strToU8('<!DOCTYPE x [<!ENTITY xx SYSTEM "https://bad.test">]><x>&xx;</x>'); await expect(readOdt(Buffer.from(zipSync(bad)))).rejects.toThrow('DTD');
  const overflow = odtEntries(1); overflow['content.xml'] = strToU8(new TextDecoder().decode(overflow['content.xml']).replace('<table:table-row>', '<table:table-row table:number-rows-repeated="999999">')); await expect(readOdt(Buffer.from(zipSync(overflow)))).rejects.toThrow('超限');
  await expect(readOdt(makeDocx(1))).rejects.toThrow(); await expect(readOdt(Buffer.from('broken'))).rejects.toThrow('ODT');
});
it('共享 ZIP 校验读取量、条目量和单条大小，拒绝越界及损坏归档', async () => {
  const archive = await openArchive(Buffer.from(zipSync({ a: strToU8('abcde'), b: strToU8('12345') })), 'DOCX', { ...ARCHIVE_LIMITS, read: 8 });
  try { expect((await archive.read('a')).toString()).toBe('abcde'); await expect(archive.read('b')).rejects.toThrow('超限'); } finally { archive.close(); }
  await expect(openArchive(Buffer.from(zipSync({ a: strToU8('a'), b: strToU8('b') })), 'ODT', { ...ARCHIVE_LIMITS, entries: 1 })).rejects.toThrow('过大');
  const large = await openArchive(Buffer.from(zipSync({ a: strToU8('12345') })), 'ODT', { ...ARCHIVE_LIMITS, entry: 4 }); try { await expect(large.read('a')).rejects.toThrow('过大'); } finally { large.close(); }
  await expect(openArchive(Buffer.from(zipSync({ '../outside': strToU8('x') })), 'DOCX')).rejects.toThrow();
});
it('真实工作线程的处理超时和主动取消均可终止，不残留定时器', async () => {
  const script = "const {parentPort}=require('node:worker_threads');parentPort.on('message',()=>{});setInterval(()=>{},1000)";
  const stalled = new Worker(script, { eval: true }); await expect(runParseWorker(stalled, Buffer.alloc(1), 'doc', 'unused.doc', 30)).rejects.toThrow('处理超过'); await stalled.terminate();
  const cancelled = new Worker(script, { eval: true }), pending = expect(runParseWorker(cancelled, Buffer.alloc(1), 'rtf', 'unused.rtf')).rejects.toThrow('取消'); await cancelled.terminate(); await pending;
});
it('版本 3 数据迁移先备份，新格式均复用存储校验与独立书签', async () => {
  const dir = await directory(), previous = { ...defaults(), schemaVersion: 3 }; await fs.writeFile(path.join(dir, 'state.json'), JSON.stringify(previous));
  const store = new StateStore(dir); await store.load(); expect(store.state.schemaVersion).toBe(4); expect((await fs.readdir(dir)).some((name) => name.startsWith('state.json.v3-backup-'))).toBe(true);
  for (const format of BOOK_FORMATS) { const filename = path.resolve(`book.${format}`), id = fileId(filename); store.opened({ id, path: filename, format, length: 200, anchor: { offset: 11, top: 0 }, size: 100, mtimeMs: 1, readAt: 1, bookmarks: [] }); store.bookmark({ action: 'add', fileId: id, anchor: { offset: 20, top: 0 }, label: '收藏' }); }
  await store.flush(); expect(Object.values(validateState(JSON.parse(await fs.readFile(store.filename, 'utf8'))).files)).toHaveLength(BOOK_FORMATS.length);
  await expect(readOfficeFormat('rtf', Buffer.from('broken'), noImage)).rejects.toThrow('RTF 导入失败');
});
