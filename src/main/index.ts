import { app, BrowserWindow, dialog, ipcMain, Notification, powerMonitor } from 'electron';
import path from 'node:path';
import { promises as fs } from 'node:fs';
import { ImportQueue } from './batch';
import { BACKUP_LIMIT, exportBackup, parseBackup, previewBackup, mergeBackup } from './backup';
import { pathToFileURL } from 'node:url';
import { StateStore } from './store';
import { FileService } from './files';
import { CHANNEL, BOOK_EXTENSIONS, TXT_ENCODINGS, type BackupCommand, type ReaderState, type TxtEncoding } from '../shared/types';
import { ReadingClock } from '../core/timer';
import { fileId } from './identity';

if (process.env.READER_E2E === '1' && process.env.READER_USER_DATA) app.setPath('userData', process.env.READER_USER_DATA);
app.setName('简读');
app.setAppUserModelId('local.jian.reader');
const lock = app.requestSingleInstanceLock();
let window: BrowserWindow | null = null;
if (!lock) app.quit();
else {
  app.on('second-instance', () => { if (window?.isMinimized()) window.restore(); window?.show(); window?.focus(); });
  app.whenReady().then(async () => {
    const store = new StateStore(app.getPath('userData')); await store.load();
    const files = new FileService(store);
    const clock = new ReadingClock(store.state.timer, () => {
      window?.webContents.send(CHANNEL.alarm);
      try {
        if (Notification.isSupported()) new Notification({ title: '简读 · 阅读提醒', body: '设定的阅读提醒时间已到，休息一下眼睛吧。', silent: false }).show();
      } catch { /* The in-app reminder still works when system notifications are unavailable. */ }
      void persist().then((saved) => { if (saved.error) window?.webContents.send(CHANNEL.warning, saved.error); });
    });
    const rendererFile = path.join(__dirname, '../renderer/index.html');
    const rendererUrl = new URL(process.env.ELECTRON_RENDERER_URL || pathToFileURL(rendererFile).href).href;
    window = new BrowserWindow({
      width: 1180, height: 820, minWidth: 560, minHeight: 480, show: false,
      title: '简读', icon: path.join(app.getAppPath(), 'assets/icon.ico'), backgroundColor: '#f6f5f0', autoHideMenuBar: true,
      webPreferences: { preload: path.join(__dirname, '../preload/index.js'), sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false }
    });
    window.setMenu(null);
    const trusted = (event: Electron.IpcMainInvokeEvent | Electron.IpcMainEvent) => {
      if (!window || event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame || event.senderFrame.url !== rendererUrl) throw new Error('无效的通信来源。');
    };
    const persist = async () => {
      clock.checkpoint();
      try { await store.flush(); return {}; }
      catch { return { error: '无法保存设置或阅读进度，请检查数据目录的写入权限。当前阅读仍可继续。' }; }
    };
    let bootstrapped = false;
    ipcMain.handle(CHANNEL.bootstrap, async (event) => {
      trusted(event);
      const snapshot = () => ({ fontSize: store.state.fontSize, library: store.library(), preferences: store.state.preferences, timer: clock.snapshot(), warning: store.warning });
      if (bootstrapped) return { ...snapshot(), result: { status: 'cancelled' } };
      bootstrapped = true;
      clock.checkAlarm();
      const result = store.state.recent ? await files.open(store.state.recent.path) : { status: 'cancelled' };
      return { ...snapshot(), result };
    });
    let dialogRequest = 0;
    const batch = new ImportQueue(async (filename, active) => {
      const result = await files.open(filename, undefined, { active });
      if (result.status === 'opened') { const saved = await persist(); if (saved.error) window?.webContents.send(CHANNEL.warning, saved.error); }
      return result;
    }, () => files.invalidate(), (progress) => window?.webContents.send(CHANNEL.batch, { ...progress, library: store.library() }));
    const importPaths = (paths: string[]) => new Promise<Awaited<ReturnType<typeof files.open>>>((resolve) => {
      encodingCandidate = undefined;
      // Resolve as soon as the first book is ready. Remaining files continue in
      // the bounded background queue while that book can already be read.
      void batch.run(paths, async (result) => { resolve(result); }).then(resolve).catch(() => resolve({ status: 'error', message: '导入未完成，已成功记录仍保留。' }));
    });
    ipcMain.handle(CHANNEL.open, async (event) => {
      trusted(event);
      const request = ++dialogRequest; batch.stop(true);
      const selection = await dialog.showOpenDialog(window!, { title: '导入电子书或文档（可多选，最多 100 个）', properties: ['openFile', 'multiSelections'], filters: [{ name: '支持的电子书与文档', extensions: BOOK_EXTENSIONS }] });
      if (request !== dialogRequest) return { status: 'stale' };
      if (selection.canceled || !selection.filePaths.length) return { status: 'cancelled' };
      return importPaths(selection.filePaths);
    });
    ipcMain.handle(CHANNEL.drop, async (event, paths: unknown) => {
      trusted(event); ++dialogRequest; batch.stop(true);
      // Paths originate only from webUtils.getPathForFile in the preload.
      return importPaths(paths as string[]);
    });
    ipcMain.handle(CHANNEL.cancelBatch, (event) => { trusted(event); batch.stop(); });
    ipcMain.handle(CHANNEL.fullscreen, (event, action: unknown) => {
      trusted(event); if (action !== 'toggle' && action !== 'exit') throw new Error('无效的窗口操作。');
      window!.setFullScreen(action === 'toggle' && !window!.isFullScreen()); return window!.isFullScreen();
    });
    let backupCandidate: ReaderState | undefined;
    ipcMain.handle(CHANNEL.backup, async (event, command: BackupCommand) => {
      trusted(event);
      try {
        if (command?.action === 'export') {
          const destination = await dialog.showSaveDialog(window!, { title: '导出阅读数据（不包含电子书）', defaultPath: '简读-阅读数据.json', filters: [{ name: '简读数据备份', extensions: ['json'] }] });
          if (destination.canceled || !destination.filePath) return { cancelled: true };
          const target = fileId(destination.filePath);
          if (target === fileId(store.filename) || Object.values(store.state.files).some((record) => fileId(record.path) === target)) throw new Error('请为备份选择独立的 JSON 文件，不能覆盖原书或应用状态。');
          const content = exportBackup(store.state);
          if (Buffer.byteLength(content) > BACKUP_LIMIT) throw new Error('数据超过 16 MiB 导出限额。');
          const temp = `${destination.filePath}.tmp-${Date.now()}`;
          try { await fs.writeFile(temp, content, { encoding: 'utf8', flag: 'wx' }); await fs.rename(temp, destination.filePath); }
          catch (error) { await fs.unlink(temp).catch(() => {}); throw error; }
          return {};
        }
        if (command?.action === 'cancel') { backupCandidate = undefined; return { cancelled: true }; }
        if (command?.action === 'preview') {
          backupCandidate = undefined; ++dialogRequest; batch.stop(true); encodingCandidate = undefined;
          const selection = await dialog.showOpenDialog(window!, { title: '导入阅读数据', properties: ['openFile'], filters: [{ name: '简读数据备份', extensions: ['json'] }] });
          if (selection.canceled || !selection.filePaths[0]) return { cancelled: true };
          const stat = await fs.stat(selection.filePaths[0]); if (!stat.isFile() || stat.size > BACKUP_LIMIT) throw new Error('请选择不超过 16 MiB 的备份文件。');
          const incoming = parseBackup(await fs.readFile(selection.filePaths[0], 'utf8'));
          const preview = previewBackup(store.state, incoming); backupCandidate = incoming; return { preview };
        }
        if (command?.action === 'merge' && backupCandidate) {
          ++dialogRequest; batch.stop(true); encodingCandidate = undefined;
          await mergeBackup(store, backupCandidate, command.choices, command.settings); backupCandidate = undefined;
          return { library: store.library(), preferences: store.state.preferences, fontSize: store.state.fontSize };
        }
        throw new Error('请先选择备份并检查预览。');
      } catch (error) { return { error: `数据操作未完成，原记录已保留。${(error as Error).message}` }; }
    });
    let encodingCandidate: { id: string; encoding: TxtEncoding } | undefined;
    ipcMain.handle(CHANNEL.encoding, async (event, input) => {
      trusted(event);
      const record = input && store.record(input.id);
      if (!record || record.format !== 'txt' || record.needsVerification) return { status: 'error', message: '请先打开已确认的 TXT 文件。' };
      if (input.action === 'cancel') { encodingCandidate = undefined; files.invalidate(); return { status: 'cancelled' }; }
      if (input.action === 'preview' && TXT_ENCODINGS.includes(input.encoding)) {
        encodingCandidate = undefined; batch.stop(true);
        const result = await files.open(record.path, undefined, { preview: true, encoding: input.encoding });
        if (result.status === 'opened') encodingCandidate = { id: record.id, encoding: input.encoding }; return result;
      }
      if (input.action === 'confirm' && encodingCandidate?.id === record.id) {
        const candidate = encodingCandidate!; encodingCandidate = undefined;
        // FileService backs up and commits the encoding together with anchors.
        const result = await files.open(record.path, undefined, { encoding: candidate.encoding });
        if (result.status === 'opened') await persist(); return result;
      }
      return { status: 'error', message: '请先预览有效的编码。' };
    });
    ipcMain.handle(CHANNEL.library, async (event, id: unknown) => {
      trusted(event);
      encodingCandidate = undefined;
      const record = store.record(id);
      if (!record) return { status: 'error', message: '书库中找不到这本书，请重新导入。' };
      ++dialogRequest; batch.stop(true);
      const result = await files.open(record.path);
      if (result.status === 'opened') { const saved = await persist(); if (saved.error) window?.webContents.send(CHANNEL.warning, saved.error); }
      return result;
    });
    ipcMain.handle(CHANNEL.save, async (event, input: unknown) => {
      trusted(event);
      try { store.update(input); return await persist(); }
      catch { return { error: '阅读状态无效，未能保存。' }; }
    });
    let relocationCandidate: { id: string; filename: string } | undefined;
    ipcMain.handle(CHANNEL.relocate, async (event, id: unknown, asNew: unknown) => {
      trusted(event);
      if (typeof id !== 'string' || !store.record(id)) return { status: 'error', message: '书库中找不到这本书。' };
      if (asNew !== undefined && typeof asNew !== 'boolean') return { status: 'error', message: '无效的定位操作。' };
      if (asNew) {
        const candidate = relocationCandidate; relocationCandidate = undefined;
        if (!candidate || candidate.id !== id) return { status: 'error', message: '请先使用“定位文件”选择电子书。' };
        ++dialogRequest; batch.stop(true);
        const result = await files.open(candidate.filename); if (result.status === 'opened') await persist(); return result;
      }
      relocationCandidate = undefined;
      const request = ++dialogRequest; batch.stop(true);
      const selection = await dialog.showOpenDialog(window!, { title: '定位电子书（核对内容后保留原进度与书签）', properties: ['openFile'], filters: [{ name: '电子书与文档', extensions: BOOK_EXTENSIONS }] });
      if (request !== dialogRequest) return { status: 'stale' };
      if (selection.canceled || !selection.filePaths[0]) return { status: 'cancelled' };
      const result = await files.open(selection.filePaths[0], id);
      if (request === dialogRequest && result.status === 'error' && result.message.startsWith('无法确认是同一本书')) relocationCandidate = { id, filename: selection.filePaths[0] };
      return result;
    });
    ipcMain.handle(CHANNEL.manage, async (event, input) => {
      trusted(event);
      try { await store.manage(input); return { library: store.library() }; }
      catch (error) { return { library: store.library(), error: `操作未完成，旧记录已保留。${(error as Error).message}` }; }
    });
    ipcMain.handle(CHANNEL.preferences, async (event, input: unknown) => {
      trusted(event);
      try { store.preferences(input); return await persist(); } catch { return { error: '界面设置无效，未能保存。' }; }
    });
    ipcMain.handle(CHANNEL.bookmark, async (event, input: unknown) => {
      trusted(event);
      try { store.bookmark(input); return { ...await persist(), library: store.library() }; }
      catch (error) { return { error: (error as Error).message, library: store.library() }; }
    });
    ipcMain.handle(CHANNEL.timer, async (event, input: unknown) => {
      trusted(event);
      try { clock.command(input); return { ...await persist(), timer: clock.snapshot() }; }
      catch (error) { return { error: (error as Error).message, timer: clock.snapshot() }; }
    });
    const clockInterval = setInterval(() => { if (clock.snapshot().running) void persist().then((saved) => { if (saved.error) window?.webContents.send(CHANNEL.warning, saved.error); }); }, 30_000);
    clockInterval.unref();
    powerMonitor.on('resume', () => clock.checkAlarm());
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.on('will-navigate', (event) => event.preventDefault());
    window.webContents.on('will-attach-webview', (event) => event.preventDefault());
    window.once('ready-to-show', () => window?.show());
    let closing = false, allowed = false;
    const finishClose = async () => {
      if (allowed) return;
      allowed = true; batch.stop(true); clock.close(); clearInterval(clockInterval);
      const saved = await persist();
      if (saved.error && window) dialog.showMessageBoxSync(window, { type: 'warning', title: '阅读进度未保存', message: saved.error, detail: '关闭后，本次未保存的阅读进度可能丢失。' });
      window?.destroy();
    };
    ipcMain.on(CHANNEL.closeReady, (event) => { trusted(event); if (closing) void finishClose(); });
    window.on('close', (event) => {
      if (allowed) return;
      event.preventDefault();
      if (closing) return;
      closing = true;
      window?.webContents.send(CHANNEL.closing);
      // An unresponsive renderer cannot hold the application open indefinitely.
      setTimeout(() => { void finishClose(); }, 5000).unref();
    });
    window.on('closed', () => { window = null; });
    if (process.env.ELECTRON_RENDERER_URL) await window.loadURL(rendererUrl); else await window.loadFile(rendererFile);
  });
  app.on('window-all-closed', () => app.quit());
}
