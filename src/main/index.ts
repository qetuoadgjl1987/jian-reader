import { app, BrowserWindow, dialog, ipcMain, Notification, powerMonitor } from 'electron';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { StateStore } from './store';
import { FileService } from './files';
import { CHANNEL } from '../shared/types';
import { ReadingClock } from '../core/timer';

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
    ipcMain.handle(CHANNEL.open, async (event) => {
      trusted(event);
      const request = ++dialogRequest;
      files.invalidate();
      const selection = await dialog.showOpenDialog(window!, { title: '导入电子书', properties: ['openFile'], filters: [{ name: '电子书（TXT / EPUB / PDF）', extensions: ['txt', 'epub', 'pdf'] }, { name: 'EPUB 电子书', extensions: ['epub'] }, { name: 'PDF 文档', extensions: ['pdf'] }, { name: 'TXT 文本', extensions: ['txt'] }] });
      if (request !== dialogRequest) return { status: 'stale' };
      if (selection.canceled || !selection.filePaths[0]) return { status: 'cancelled' };
      const result = await files.open(selection.filePaths[0]);
      if (result.status === 'opened') { const saved = await persist(); if (saved.error) window?.webContents.send(CHANNEL.warning, saved.error); }
      return result;
    });
    ipcMain.handle(CHANNEL.library, async (event, id: unknown) => {
      trusted(event);
      const record = store.record(id);
      if (!record) return { status: 'error', message: '书库中找不到这本书，请重新导入。' };
      ++dialogRequest; files.invalidate();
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
        ++dialogRequest; files.invalidate();
        const result = await files.open(candidate.filename); if (result.status === 'opened') await persist(); return result;
      }
      relocationCandidate = undefined;
      const request = ++dialogRequest; files.invalidate();
      const selection = await dialog.showOpenDialog(window!, { title: '定位电子书（核对内容后保留原进度与书签）', properties: ['openFile'], filters: [{ name: '电子书', extensions: ['txt', 'epub', 'pdf'] }] });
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
      allowed = true; files.invalidate(); clock.close(); clearInterval(clockInterval);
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
