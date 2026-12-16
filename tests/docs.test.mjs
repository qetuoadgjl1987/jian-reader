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

test('README 区分源码与已发布 Windows 版本，下载及校验对应实际发布', () => {
  const manifest = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
  const readme = readFileSync(path.join(root, 'README.md'), 'utf8');
  const publishedVersion = readme.match(/Windows 已发布版本：\*\*(\d+\.\d+\.\d+)\*\*/)?.[1];
  assert.ok(publishedVersion, '必须明确 Windows 已公开发布版本，不能把本地构建当作已发布');
  assert.ok(readme.includes('release/' + manifest.build.win.artifactName
    .replace('${version}', manifest.version).replace('${ext}', 'exe')), '本地安装包必须对应源码版本');
  assert.ok(readme.includes(`当前源码版本 **${manifest.version}**`));
  const installer = manifest.build.win.artifactName
    .replace('${version}', publishedVersion).replace('${ext}', 'exe');
  const repository = 'https://github.com/qetuoadgjl1987/jian-reader';
  const links = [...readme.matchAll(/\[[^\]\n]+\]\(([^)\n]+)\)/g)].map((match) => match[1]);
  assert.ok(links.includes(`${repository}/releases/latest`), '必须提供最新发布入口');
  assert.ok(links.includes(`${repository}/releases/download/v${publishedVersion}/${installer}`),
    '下载链接必须匹配已发布版本和 electron-builder 的安装包名称');
  assert.ok(readme.includes(`Get-FileHash .\\${installer} -Algorithm SHA256`),
    '校验命令必须引用实际安装包');
  assert.ok(links.includes(`${repository}/releases/download/v${publishedVersion}/SHA256SUMS.txt`),
    '安装包和校验清单必须来自同一版 Release');
});

test('Android 下载与校验对应发布版本，本地 APK 对应原生与源码版本', () => {
  const manifest = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
  const readme = readFileSync(path.join(root, 'README.md'), 'utf8');
  const gradle = readFileSync(path.join(root, 'android/app/build.gradle'), 'utf8');
  const published = readme.match(/Android 已发布版本：\*\*(\d+\.\d+\.\d+)\*\*/)?.[1];
  assert.ok(published);
  const apk = `JianReader-${published}-Android.apk`;
  const release = `https://github.com/qetuoadgjl1987/jian-reader/releases/download/v${published}`;
  assert.ok(readme.includes(`release/JianReader-${manifest.version}-Android.apk`));
  const links = [...readme.matchAll(/\[[^\]\n]+\]\(([^)\n]+)\)/g)].map((match) => match[1]);
  assert.deepEqual(links.filter((link) => link.endsWith('.apk')), [`${release}/${apk}`],
    'APK 下载入口必须是当前版本的正式发布附件，不能指向忽略目录或 QA 包');
  assert.ok(links.includes(`${release}/${apk}.sha256`), '必须提供同版本 APK 校验附件');
  assert.ok(links.includes(`${release}/SHA256SUMS.txt`), '校验清单必须包含当前 Android 发布版本');
  assert.match(readme, /锁形按钮.*禁用双指缩放.*锁定时仍可用加减按钮/);
  assert.ok(readme.includes(`Get-FileHash .\\${apk} -Algorithm SHA256`));
  assert.equal(gradle.match(/versionName "([^"]+)"/)?.[1], manifest.version,
    'Android 安装版本必须与源码版本一致');
  assert.match(readme, /Android 16 平板.*PDF 导入.*仍需另行验证/,
    '区分已验证的平板导入和未测试的原生操作');
});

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
  assert.equal(new Set(expected).size, expected.length, '产品设计中有重复的验收编号');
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

function assertIncrementalCoverage(planMarkdown) {
  const incremental = section(planMarkdown, '## 10. 后续增量需求（1.2 已实现）');
  const expected = [
    ['N-01', /目录.*进度/],
    ['N-02', /排版.*主题/],
    ['N-03', /EPUB.*图文/],
    ['N-04', /书内搜索/],
    ['N-05', /PDF.*阅读操作/],
    ['N-06', /书库管理/],
    ['N-07', /保护进度与书签/],
    ['N-08', /重新定位/],
    ['N-09', /返回上一阅读位置/]
  ];
  const rows = [...incremental.matchAll(/^\|\s*(N-\d{2})\s*\|([^\n]*)\|\s*$/gm)];
  const actual = rows.map((row) => row[1]);
  assert.equal(new Set(actual).size, actual.length, '增量需求中有重复编号');
  assert.deepEqual(actual.sort(), expected.map(([id]) => id).sort(),
    '必须覆盖全部已确认增量需求，使用独立 N 编号');
  for (const [id, feature] of expected) {
    const row = rows.find((item) => item[1] === id);
    const cells = row[2].split('|').map((cell) => cell.trim());
    assert.equal(cells.length, 4, `${id} 必须说明需求、已有基础、新增工作和增量验证`);
    assert.match(cells[0], feature, `${id} 缺少对应的已确认需求`);
    for (const cell of cells) {
      assert.ok(cell.length > 0 && !/^(?:TODO|TBD|待补充|待定|[-—])$/i.test(cell),
        `${id} 的已有基础、新增工作或增量验证尚未填写`);
    }
  }
  assert.match(incremental, /当前产品设计为 1\.4.*历史 1\.1 验收记录保持原样/,
    '当前交付必须与历史验收区分');
  const acceptance = section(planMarkdown, '## 8. 测试与验收');
  for (const [id] of expected) {
    assert.match(acceptance, new RegExp(`^\\|\\s*${Number(id.slice(2)) + 12}\\s*\\|[^\\n]*${id}`, 'm'), `${id} 必须映射至正式验收表`);
  }
  for (const id of ['N-03', 'N-07', 'N-08']) {
    assert.match(incremental, new RegExp(`^- \\*\\*${id} [^\\n]*(?:替换|扩展)第`, 'm'),
      `${id} 必须明确对应旧规则的替换或扩展关系`);
  }
}

function assertPendingFormatCoverage(planMarkdown) {
  const pending = section(planMarkdown, '## 11. 新增格式要求（1.3 已实现）');
  const expected = [
    ['N-10', /\.docx\b/],
    ['N-11', /\.doc\b/],
    ['N-12', /Markdown.*\.md\b/],
    ['N-13', /RTF.*\.rtf\b/],
    ['N-14', /ODT.*\.odt\b/]
  ];
  const rows = [...pending.matchAll(/^\|\s*(N-\d{2})\s*\|([^\n]*)\|\s*$/gm)];
  const actual = rows.map((row) => row[1]);
  assert.equal(new Set(actual).size, actual.length, '新增格式存在重复需求编号');
  assert.deepEqual(actual.sort(), expected.map(([id]) => id).sort(),
    '必须分别覆盖五种已确认新增格式');
  for (const [id, format] of expected) {
    const cells = rows.find((row) => row[1] === id)[2].split('|').map((cell) => cell.trim());
    assert.equal(cells.length, 4, `${id} 必须包含格式、复用基础、新增边界和验证`);
    assert.match(cells[0], format, `${id} 必须对应正确的文件格式`);
    for (const cell of cells) {
      assert.ok(cell.length > 0 && !/^(?:TODO|TBD|待补充|待定|[-—])$/i.test(cell),
        `${id} 的复用基础、新增边界或验证尚未填写`);
    }
  }
  const acceptance = section(planMarkdown, '## 8. 测试与验收');
  for (const [id] of expected) assert.match(acceptance, new RegExp(`^\\|\\s*${Number(id.slice(2)) + 12}\\s*\\|[^\\n]*${id}`, 'm'));
  assert.match(pending, /只读阅读能力/);
  assert.match(pending, /1\.3 已完成五种格式/,
    '当前格式交付状态必须明确');
  assert.doesNotMatch(pending, /其他候选（待确认|这些候选与 N-10/,
    '已确认的 Markdown、RTF、ODT 不能继续标为候选');
  assert.doesNotMatch(section(planMarkdown, '## 10. 后续增量需求（1.2 已实现）'), /N-1[0-4]/,
    '未实现的新格式不能混入已完成的九项增量');
}

function assertReadingExperienceCoverage(planMarkdown) {
  const pending = section(planMarkdown, '## 12. 使用体验与 HTML 增量要求（1.3 已实现）');
  const expected = [
    ['N-15', /拖拽.*批量导入/],
    ['N-16', /全屏.*阅读/],
    ['N-17', /阅读数据导出.*导入/],
    ['N-18', /TXT.*编码选择/],
    ['N-19', /HTML.*HTM.*只读阅读/]
  ];
  const rows = [...pending.matchAll(/^\|\s*(N-\d{2})\s*\|([^\n]*)\|\s*$/gm)];
  const actual = rows.map((row) => row[1]);
  assert.equal(new Set(actual).size, actual.length, '第 12 节存在重复需求编号');
  assert.deepEqual(actual.sort(), expected.map(([id]) => id).sort(),
    '第 12 节必须且仅覆盖用户确认的五项增量');
  for (const [id, feature] of expected) {
    const cells = rows.find((row) => row[1] === id)[2].split('|').map((cell) => cell.trim());
    assert.equal(cells.length, 4, `${id} 必须包含需求、复用基础、新增边界和验证`);
    assert.match(cells[0], feature, `${id} 必须对应用户确认的需求`);
    for (const cell of cells) {
      assert.ok(cell.length > 0 && !/^(?:TODO|TBD|待补充|待定|[-—])$/i.test(cell),
        `${id} 的复用基础、新增边界或验证尚未填写`);
    }
  }
  const acceptance = section(planMarkdown, '## 8. 测试与验收');
  for (const [id] of expected) assert.match(acceptance, new RegExp(`^\\|\\s*${Number(id.slice(2)) + 12}\\s*\\|[^\\n]*${id}`, 'm'));
  for (const heading of ['## 10. 后续增量需求（1.2 已实现）', '## 11. 新增格式要求（1.3 已实现）']) {
    assert.doesNotMatch(section(planMarkdown, heading), /N-1[5-9]/,
      '第 12 节需求不能混入已完成工作或重复列入第 11 节');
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

test('Android 文档明确适配、存储、格式限制与原生设备验证边界', () => {
  const mobile = section(plan, '## 13. Android 手机 / 平板支持（1.4）');
  const mobileProduct = section(product, '## Android 手机与平板');
  const record = readFileSync(path.join(docsDirectory, '验收记录-1.4.md'), 'utf8');
  for (const [id, acceptance] of [['N-20', 32], ['N-21', 33], ['N-22', 34]]) {
    assert.match(mobile, new RegExp(`^\\| ${id} \\|.*正式验收 ${acceptance}`, 'm'));
    assert.match(section(plan, '## 8. 测试与验收'), new RegExp(`^\\| ${acceptance} \\| ${id}`, 'm'));
  }
  for (const text of [mobile, mobileProduct]) {
    assert.match(text, /900/);
    assert.match(text, /私有/);
    assert.match(text, /Markdown \/ HTML/);
    assert.match(text, /8 MiB/);
    assert.match(text, /通知/);
    assert.match(text, /延迟/);
    assert.match(text, /定位/);
  }
  assert.match(mobile, /minSdk 24/);
  assert.match(mobile, /256 KiB/);
  assert.match(mobile, /签名密钥/);
  assert.match(record, /未安装或运行 APK/);
  assert.match(record, /浏览器测试仅证明/);
});

test('九项增量保留需求追踪，并映射至当前正式验收', () => {
  assertIncrementalCoverage(plan);
});

test('五种已确认只读格式分别定义边界，并与已实现增量分开管理', () => {
  assertPendingFormatCoverage(plan);
});

test('新增格式检查能发现遗漏、重复及缺少复用或验证边界', () => {
  for (const id of ['N-10', 'N-11', 'N-12', 'N-13', 'N-14']) {
    const missing = plan.replace(new RegExp(`^\\| ${id} \\|.*(?:\\r?\\n|$)`, 'm'), '');
    assert.throws(() => assertPendingFormatCoverage(missing), /五种已确认新增格式/);
  }
  const duplicate = plan.replace(/^(\| N-10 \|.*)$/m, '$1\n$1');
  assert.throws(() => assertPendingFormatCoverage(duplicate), /重复需求编号/);
  const missingReuse = plan.replace(/^\| N-11 \|.*$/m,
    '| N-11 | Word `.doc` | | 提取正文。 | 中文可读。 |');
  assert.throws(() => assertPendingFormatCoverage(missingReuse), /尚未填写/);
  const missingVerification = plan.replace(/^\| N-11 \|.*$/m,
    '| N-11 | Word `.doc` | 复用文本阅读。 | 提取正文。 | 待补充 |');
  assert.throws(() => assertPendingFormatCoverage(missingVerification), /尚未填写/);
});

test('新增格式检查拒绝把已确认格式继续标为候选', () => {
  const staleCandidate = plan.replace('### 11.3 实施顺序与验收',
    '### 11.4 其他候选（待确认，不纳入已确认范围）\n\nMarkdown、RTF、ODT。\n\n### 11.3 实施顺序与验收');
  assert.throws(() => assertPendingFormatCoverage(staleCandidate), /不能继续标为候选/);
});

test('第 12 节完整记录选定的五项增量，并区分复用范围和验证', () => {
  assertReadingExperienceCoverage(plan);
});

test('第 12 节检查发现遗漏、重复及未填写的复用或验证内容', () => {
  for (const id of ['N-15', 'N-16', 'N-17', 'N-18', 'N-19']) {
    const missing = plan.replace(new RegExp(`^\\| ${id} \\|.*(?:\\r?\\n|$)`, 'm'), '');
    assert.throws(() => assertReadingExperienceCoverage(missing), /五项增量/);
  }
  const duplicate = plan.replace(/^(\| N-15 \|.*)$/m, '$1\n$1');
  assert.throws(() => assertReadingExperienceCoverage(duplicate), /重复需求编号/);
  const missingReuse = plan.replace(/^\| N-18 \|.*$/m,
    '| N-18 | TXT 手动编码选择 | | 新增预览。 | 确认后中文可读。 |');
  assert.throws(() => assertReadingExperienceCoverage(missingReuse), /尚未填写/);
  const missingVerification = plan.replace(/^\| N-19 \|.*$/m,
    '| N-19 | HTML / HTM 只读阅读 | 复用受控正文。 | 提取正文。 | 待补充 |');
  assert.throws(() => assertReadingExperienceCoverage(missingVerification), /尚未填写/);
});

test('增量检查能发现遗漏、重复编号及未填写的复用范围或验证', () => {
  const missing = plan.replace(/^\| N-07 \|.*\r?\n/m, '');
  assert.throws(() => assertIncrementalCoverage(missing), /全部已确认增量需求/);
  const duplicate = plan.replace(/^(\| N-08 \|.*)$/m, '$1\n$1');
  assert.throws(() => assertIncrementalCoverage(duplicate), /重复编号/);
  const missingReuse = plan.replace(/^\| N-09 \|.*$/m,
    '| N-09 | 返回上一阅读位置；中 | | 保存来源锚点。 | 返回后位置正确。 |');
  assert.throws(() => assertIncrementalCoverage(missingReuse), /尚未填写/);
  const missingVerification = plan.replace(/^\| N-09 \|.*$/m,
    '| N-09 | 返回上一阅读位置；中 | 复用锚点。 | 保存来源锚点。 | 待补充 |');
  assert.throws(() => assertIncrementalCoverage(missingVerification), /尚未填写/);
});

test('1.1 格式、书库、计时、闹钟、书签和迁移纳入正式验收及验证表', () => {
  const acceptance = section(product, '## 验收标准');
  const requirements = [...acceptance.matchAll(/^(\d+)\.\s+(.+)$/gm)];
  const verification = section(plan, '## 8. 测试与验收');
  const features = [
    { name: 'EPUB / PDF', pattern: /EPUB.*PDF/ },
    { name: '可隐藏书库', pattern: /书库/ },
    { name: '阅读计时', pattern: /阅读计时/ },
    { name: '闹钟', pattern: /闹钟/ },
    { name: '书签操作', pattern: /书签.*添加.*跳转.*删除/ },
    { name: '旧版迁移', pattern: /迁移/ }
  ];
  for (const { name, pattern } of features) {
    const requirement = requirements.find((item) => pattern.test(item[2]));
    assert.ok(requirement, `${name} 必须纳入产品正式验收，不能仅放在补充章节`);
    const row = verification.match(new RegExp(`^\\|\\s*${requirement[1]}\\s*\\|[^\\n]*$`, 'm'));
    assert.ok(row, `${name} 缺少对应验证表行`);
    assert.match(row[0], pattern, `${name} 的验证方式和通过条件必须涵盖该功能`);
  }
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
  const nextId = Math.max(...acceptanceIds(product)) + 1;
  const extendedProduct = normalizedProduct.replace(acceptance, `${acceptance.trimEnd()}\n${nextId}. 新增的产品验收要求。\n\n`);
  assert.throws(() => assertAcceptanceCoverage(extendedProduct, plan), /全部产品验收项/);
});

test('覆盖检查逐项发现扩展验收行遗漏', () => {
  const addedIds = acceptanceIds(product).filter((id) => id > 6);
  assert.ok(addedIds.length > 0, '必须保留原六项基础验收并补充扩展验收项');
  for (const id of addedIds) {
    const missingRow = plan.replace(new RegExp(`^\\|\\s*${id}\\s*\\|.*(?:\\r?\\n|$)`, 'm'), '');
    assert.throws(() => assertAcceptanceCoverage(product, missingRow), /全部产品验收项/,
      `删除新增验收项 ${id} 的验证行后必须检查失败`);
  }
});

test('覆盖检查能发现重复编号和没有验证内容的验收项', () => {
  const duplicate = plan.replace(/^(\| 1 \|.*)$/m, '$1\n$1');
  assert.throws(() => assertAcceptanceCoverage(product, duplicate), /重复的验收编号/);
  const duplicateProduct = product.replace(/^(1\. .*)$/m, '$1\n$1');
  assert.throws(() => assertAcceptanceCoverage(duplicateProduct, plan), /重复的验收编号/);
  const emptyMethod = plan.replace(/^\| 1 \|.*$/m, '| 1 | | 正文正确。 |');
  assert.throws(() => assertAcceptanceCoverage(product, emptyMethod), /尚未填写/);
  const placeholder = plan.replace(/^\| 1 \|.*$/m, '| 1 | 单元测试。 | 待补充 |');
  assert.throws(() => assertAcceptanceCoverage(product, placeholder), /尚未填写/);
});
