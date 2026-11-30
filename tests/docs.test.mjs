import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const docsDirectory = path.join(root, 'docs');
const productPath = path.join(docsDirectory, '产品设计.md');
const planPath = path.join(docsDirectory, '技术方案.md');
const product = readFileSync(productPath, 'utf8');
const plan = readFileSync(planPath, 'utf8');

function section(markdown, heading) {
  const lines = markdown.split(/\r?\n/);
  const start = lines.findIndex((line) => line === heading);
  assert.notEqual(start, -1, `缺少章节：${heading}`);
  const end = lines.findIndex((line, index) => index > start && /^## /.test(line));
  return lines.slice(start + 1, end < 0 ? undefined : end).join('\n');
}

function acceptanceIds(markdown) {
  return [...section(markdown, '## 验收标准').matchAll(/^(\d+)\.\s+\S/gm)]
    .map((match) => Number(match[1]));
}

function assertAcceptanceCoverage(productMarkdown, planMarkdown) {
  const expected = acceptanceIds(productMarkdown);
  assert.ok(expected.length > 0, '产品设计必须定义验收标准');
  const tableSection = section(planMarkdown, '## 8. 测试与验收');
  const rows = [...tableSection.matchAll(/^\|\s*(\d+)\s*\|([^\n]*)\|\s*$/gm)];
  const actual = rows.map((row) => Number(row[1]));
  assert.equal(new Set(actual).size, actual.length, '方案中有重复的验收编号');
  assert.deepEqual(actual.sort((a, b) => a - b), expected.sort((a, b) => a - b),
    '技术方案必须覆盖全部产品验收项，且不能出现无对应项的编号');
  for (const row of rows) {
    const cells = row[2].split('|').map((cell) => cell.trim());
    assert.equal(cells.length, 2, `验收项 ${row[1]} 必须包含验证方式和通过条件`);
    for (const cell of cells) {
      assert.ok(cell.length > 0 && !/^(?:TODO|TBD|待补充|待定|[-—])$/i.test(cell),
        `验收项 ${row[1]} 的验证方式或通过条件尚未填写`);
    }
  }
}

function markdownFiles(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const entryPath = path.join(directory, entry.name);
    if (entry.isDirectory()) return markdownFiles(entryPath);
    return entry.isFile() && entry.name.endsWith('.md') ? [entryPath] : [];
  });
}

test('技术方案逐项覆盖产品验收标准，并提供验证方式及通过条件', () => {
  assertAcceptanceCoverage(product, plan);
});

test('文档目录中的本地 Markdown 链接指向存在的文件', () => {
  for (const documentPath of markdownFiles(docsDirectory)) {
    const markdown = readFileSync(documentPath, 'utf8').replace(/```[^\n]*\n[\s\S]*?```/g, '');
    for (const match of markdown.matchAll(/\[[^\]\n]+\]\(([^)\n]+)\)/g)) {
      const target = match[1].trim();
      if (/^[a-z][a-z\d+.-]*:/i.test(target) || target.startsWith('#')) continue;
      const relativePath = decodeURIComponent(target.split('#')[0]);
      const resolved = path.resolve(path.dirname(documentPath), relativePath);
      assert.ok(existsSync(resolved) && statSync(resolved).isFile(),
        `${path.relative(root, documentPath)} 存在失效链接：${target}`);
    }
  }
});

test('覆盖检查能发现缺失或新增但未映射的产品验收项', () => {
  const missingRow = plan.replace(/^\| 1 \|.*\r?\n/m, '');
  assert.throws(() => assertAcceptanceCoverage(product, missingRow), /全部产品验收项/);
  const normalizedProduct = product.replace(/\r\n/g, '\n');
  const acceptance = section(normalizedProduct, '## 验收标准');
  const extendedProduct = normalizedProduct.replace(acceptance, `${acceptance.trimEnd()}\n7. 新增的产品验收要求。\n\n`);
  assert.throws(() => assertAcceptanceCoverage(extendedProduct, plan), /全部产品验收项/);
});

test('覆盖检查能发现重复编号和没有验证内容的验收项', () => {
  const duplicate = plan.replace(/^(\| 1 \|.*)$/m, '$1\n$1');
  assert.throws(() => assertAcceptanceCoverage(product, duplicate), /重复的验收编号/);
  const emptyMethod = plan.replace(/^\| 1 \|.*$/m, '| 1 | | 正文正确。 |');
  assert.throws(() => assertAcceptanceCoverage(product, emptyMethod), /尚未填写/);
  const placeholder = plan.replace(/^\| 1 \|.*$/m, '| 1 | 单元测试。 | 待补充 |');
  assert.throws(() => assertAcceptanceCoverage(product, placeholder), /尚未填写/);
});
