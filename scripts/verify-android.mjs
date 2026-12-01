import { existsSync, promises as fs } from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import os from 'node:os';
import { unzipSync } from 'fflate';
const root = fileURLToPath(new URL('../', import.meta.url)), tools = path.join(root, '.android-tools');
const { version } = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
const filename = process.argv[2] || path.join(root, 'release', `JianReader-${version}-Android.apk`);
const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT || path.join(tools, 'sdk');
const sdkVersions = (await fs.readdir(path.join(sdk, 'build-tools'))).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
const buildTools = path.join(sdk, 'build-tools', sdkVersions[0]);
const env = { ...process.env };
if (!env.JAVA_HOME && existsSync(path.join(tools, 'jdk'))) { const names = await fs.readdir(path.join(tools, 'jdk')); env.JAVA_HOME = path.join(tools, 'jdk', names[0]); }
const run = (file, args, batch = false) => {
  const result = spawnSync(batch && process.platform === 'win32' ? 'cmd.exe' : file, batch && process.platform === 'win32' ? ['/d', '/s', '/c', path.basename(file), ...args] : args, { env, encoding: 'utf8', cwd: buildTools });
  if (result.error || result.status !== 0) throw result.error || new Error(result.stderr || result.stdout);
  return result.stdout;
};
const bytes = await fs.readFile(filename), entries = unzipSync(bytes, { filter: ({ name }) => /^(assets\/capacitor.config.json|assets\/capacitor.plugins.json|assets\/public\/index.html|assets\/public\/assets\/.*\.m?js|assets\/public\/pdf\/(cmaps\/Adobe-GB1-UCS2.bcmap|standard_fonts\/LiberationSans-Regular.ttf|wasm\/openjpeg.wasm))$/.test(name) });
for (const name of ['assets/capacitor.config.json', 'assets/capacitor.plugins.json', 'assets/public/index.html', 'assets/public/pdf/cmaps/Adobe-GB1-UCS2.bcmap', 'assets/public/pdf/standard_fonts/LiberationSans-Regular.ttf', 'assets/public/pdf/wasm/openjpeg.wasm']) if (!entries[name]) throw new Error(`APK 缺少离线资源：${name}`);
for (const module of ['index', 'api', 'parser', 'worker', 'pdf.worker.min']) if (!Object.keys(entries).some((name) => name.startsWith(`assets/public/assets/${module}-`))) throw new Error(`APK 缺少离线模块：${module}`);
const configuration = JSON.parse(new TextDecoder().decode(entries['assets/capacitor.config.json']));
if (configuration.server?.url || configuration.android?.webContentsDebuggingEnabled) throw new Error('正式 APK 不能连接开发服务器或启用 WebView 调试。');
// Older SDK native tools cannot open non-ASCII archive paths on Windows.
const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'jian-apk-verify-'));
const portableApk = path.join(directory, 'reader.apk');
try {
await fs.copyFile(filename, portableApk);
const badging = run(path.join(buildTools, process.platform === 'win32' ? 'aapt.exe' : 'aapt'), ['dump', 'badging', portableApk]);
if (!badging.includes("package: name='local.jian.reader'") || !badging.includes(`versionName='${version}'`) || !badging.includes("sdkVersion:'24'") || badging.includes('application-debuggable')) throw new Error('APK 包名、版本、Android 下限或调试设置不正确。');
if (/MANAGE_EXTERNAL_STORAGE|READ_EXTERNAL_STORAGE|WRITE_EXTERNAL_STORAGE/.test(badging)) throw new Error('APK 不应申请广泛存储权限。');
const signature = run(path.join(buildTools, process.platform === 'win32' ? 'apksigner.bat' : 'apksigner'), ['verify', '--verbose', '--print-certs', portableApk], true);
run(path.join(buildTools, process.platform === 'win32' ? 'zipalign.exe' : 'zipalign'), ['-c', '-p', '4', portableApk]);
const sha256 = createHash('sha256').update(bytes).digest('hex');
if ((await fs.readFile(`${filename}.sha256`, 'utf8')).trim() !== `${sha256}  ${path.basename(filename)}`) throw new Error('APK 校验文件不匹配。');
const report = { file: filename, version, bytes: bytes.length, sha256, signature: signature.split(/\r?\n/).filter((line) => /Verified using|certificate SHA-256/.test(line)), offlineAssets: true, debug: false };
await fs.mkdir(path.join(root, 'test-results'), { recursive: true }); await fs.writeFile(path.join(root, 'test-results/android-package.json'), JSON.stringify(report, null, 2)); console.log(JSON.stringify(report, null, 2));
} finally { await fs.unlink(portableApk).catch(() => {}); await fs.rmdir(directory); }
