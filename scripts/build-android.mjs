import { promises as fs, existsSync } from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { randomBytes, createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import os from 'node:os';

const root = fileURLToPath(new URL('../', import.meta.url)), tools = path.join(root, '.android-tools'), env = { ...process.env };
const run = (file, args, options = {}) => { const result = spawnSync(file, args, { env, encoding: 'utf8', stdio: 'inherit', ...options }); if (result.error) throw result.error; if (result.status !== 0) throw new Error(`构建命令失败：${path.basename(file)}（${result.status}）`); return result; };
try {
  let localTools = tools, projectDirectory = path.join(root, 'android');
  if (process.platform === 'win32' && /[^\x00-\x7f]/.test(tools)) {
    await fs.mkdir(tools, { recursive: true });
    const link = path.join(os.tmpdir(), `jian-reader-build-${createHash('sha256').update(root).digest('hex').slice(0, 12)}`);
    if (!existsSync(link)) await fs.symlink(tools, link, 'junction');
    if ((await fs.realpath(link)).toLowerCase() !== (await fs.realpath(tools)).toLowerCase()) throw new Error('构建缓存目录已被其他文件占用。');
    localTools = link;
    const projectLink = path.join(os.tmpdir(), `jian-reader-project-${createHash('sha256').update(root).digest('hex').slice(0, 12)}`);
    if (!existsSync(projectLink)) await fs.symlink(root, projectLink, 'junction');
    if ((await fs.realpath(projectLink)).toLowerCase() !== (await fs.realpath(root)).toLowerCase()) throw new Error('构建源目录已被其他文件占用。');
    projectDirectory = path.join(projectLink, 'android');
    env.JIAN_ANDROID_PROJECT_LINK = projectLink;
    env.JIAN_ANDROID_SOURCE_ROOT = root.replace(/[\\/]$/, '');
  }
  if (!env.JAVA_HOME && existsSync(path.join(localTools, 'jdk'))) { const choices = await fs.readdir(path.join(localTools, 'jdk')); env.JAVA_HOME = path.join(localTools, 'jdk', choices.find((name) => name.startsWith('jdk-21')) || choices[0]); }
  const java = env.JAVA_HOME ? path.join(env.JAVA_HOME, 'bin', process.platform === 'win32' ? 'java.exe' : 'java') : 'java';
  const version = run(java, ['-version'], { stdio: 'pipe' });
  if (Number((version.stderr + version.stdout).match(/version "(\d+)/)?.[1] || 0) < 21) throw new Error('Android 构建需要 JDK 21 或更新版本，请设置 JAVA_HOME。');
  env.ANDROID_HOME ||= env.ANDROID_SDK_ROOT || (existsSync(path.join(localTools, 'sdk')) ? path.join(localTools, 'sdk') : '');
  if (!env.ANDROID_HOME) throw new Error('请安装 Android SDK 36，并设置 ANDROID_HOME。');
  env.ANDROID_SDK_ROOT = env.ANDROID_HOME; env.GRADLE_USER_HOME ||= path.join(localTools, 'gradle');
  const debug = process.argv.includes('--debug');
  if (!debug && !env.JIAN_ANDROID_KEYSTORE) {
    const directory = path.join(tools, 'signing'); await fs.mkdir(directory, { recursive: true });
    const metadata = path.join(directory, 'local-signing.json');
    let signing;
    if (existsSync(metadata)) signing = JSON.parse(await fs.readFile(metadata, 'utf8'));
    else { signing = { password: randomBytes(32).toString('hex'), alias: 'jian-reader' }; await fs.writeFile(metadata, JSON.stringify(signing), { flag: 'wx' }); }
    const keystore = path.join(directory, 'jian-reader.jks'), passwordFile = path.join(directory, 'password.txt');
    await fs.writeFile(passwordFile, signing.password);
    const keytool = env.JAVA_HOME ? path.join(env.JAVA_HOME, 'bin', process.platform === 'win32' ? 'keytool.exe' : 'keytool') : 'keytool';
    if (!existsSync(keystore)) run(keytool, ['-genkeypair', '-keystore', keystore, '-storepass:file', passwordFile, '-keypass:file', passwordFile, '-alias', signing.alias, '-keyalg', 'RSA', '-keysize', '3072', '-validity', '10000', '-dname', 'CN=Jian Reader Local Build']);
    env.JIAN_ANDROID_KEYSTORE = keystore; env.JIAN_ANDROID_STORE_PASSWORD = env.JIAN_ANDROID_KEY_PASSWORD = signing.password; env.JIAN_ANDROID_KEY_ALIAS = signing.alias;
  }
  const tasks = [debug ? ':app:assembleDebug' : ':app:assembleRelease', ':app:testDebugUnitTest', ':app:lintDebug', '--console=plain'];
  if (process.platform === 'win32') run('cmd.exe', ['/d', '/s', '/c', 'gradlew.bat', ...tasks], { cwd: projectDirectory });
  else run('sh', ['./gradlew', ...tasks], { cwd: projectDirectory });
  const { version: appVersion } = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
  const source = path.join(root, 'android/app/build/outputs/apk', debug ? 'debug/app-debug.apk' : 'release/app-release.apk');
  const output = path.join(root, 'release', `JianReader-${appVersion}-Android${debug ? '-QA' : ''}.apk`); await fs.mkdir(path.dirname(output), { recursive: true }); await fs.copyFile(source, output);
  const hash = createHash('sha256').update(await fs.readFile(output)).digest('hex'); await fs.writeFile(`${output}.sha256`, `${hash}  ${path.basename(output)}\n`);
  console.log(`Android APK: ${output}\nSHA-256: ${hash}`);
} catch (error) { console.error(error.message); process.exitCode = 1; }
