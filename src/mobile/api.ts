import { Buffer } from 'buffer';
import { App as NativeApp } from '@capacitor/app';
import { LocalNotifications } from '@capacitor/local-notifications';
import { SystemBars, SystemBarsStyle } from '@capacitor/core';
import { StateStore } from '../main/store';
import { ImportQueue } from '../main/batch';
import { exportBackup, parseBackup, previewBackup, mergeBackup, BACKUP_LIMIT } from '../main/backup';
import { ReadingClock } from '../core/timer';
import { clampPosition } from '../core/position';
import { BOOK_FORMATS, FORMAT_LABEL, TXT_ENCODINGS, type DesktopAPI, type ReaderState, type OpenResult, type ReaderDocument, type BatchProgress, type BookFormat, type TxtEncoding, type FileRecord } from '../shared/types';
import type { Parsed } from '../main/parse-worker';
import { promises as fs } from './fs';
import { createHash } from './crypto';
import { pick, sourceFromFile, sourcePath, exportData, fullscreen, isAndroid, type SourceFile } from './native';

export const mobileLimit = (format: BookFormat) => (['md', 'html'].includes(format) ? 8 : ['doc', 'rtf'].includes(format) ? 16 : format === 'pdf' ? 256 : 32) * 1024 ** 2;
const formatOf = (name: string): BookFormat => { const extension = name.split('.').at(-1)?.toLowerCase(); const format = extension === 'markdown' ? 'md' : extension === 'htm' ? 'html' : extension; if (!(BOOK_FORMATS as readonly string[]).includes(format || '')) throw new Error(`请选择 ${FORMAT_LABEL} 文件。`); return format as BookFormat; };
const subscribers = <T>() => { const listeners = new Set<(value: T) => void>(); return { emit(value: T) { for (const callback of listeners) callback(value); }, on(callback: (value: T) => void) { listeners.add(callback); return () => { listeners.delete(callback); }; } }; };
const cancelled: OpenResult = { status: 'cancelled' };

export async function createMobileAPI(): Promise<DesktopAPI> {
  let firstRun = false;
  try { await fs.readFile('/reader/state.json'); } catch (error) { firstRun = (error as { code?: string }).code === 'ENOENT'; }
  const store = new StateStore('/reader'); await store.load();
  if (firstRun) store.preferences({ sidebarVisible: matchMedia('(min-width: 900px)').matches, pdfMode: 'width' });
  const alarms = subscribers<void>(), warnings = subscribers<string>(), batches = subscribers<BatchProgress>(), backs = subscribers<void>(), background = subscribers<void>();
  let revision = 0, stopParse: (() => void) | undefined, backupCandidate: ReaderState | undefined, encodingCandidate: { id: string; encoding: TxtEncoding } | undefined;
  let relocationCandidate: SourceFile | undefined, fullscreenActive = false;
  const sources = new Map<string, SourceFile>();
  const library = () => store.library().map((entry) => ({ ...entry, name: entry.name.split(/[\\/]/).at(-1)! }));
  const clock = new ReadingClock(store.state.timer, () => { alarms.emit(); void persist().catch((error) => warnings.emit(error.message)); if (isAndroid) void LocalNotifications.cancel({ notifications: [{ id: 7101 }] }).catch(() => {}); });
  const systemTheme = matchMedia('(prefers-color-scheme: dark)');
  const appearance = () => {
    const theme = store.state.preferences.theme;
    if (isAndroid) void SystemBars.setStyle({ style: (theme === 'dark' || (theme === 'system' && systemTheme.matches)) ? SystemBarsStyle.Dark : SystemBarsStyle.Light }).catch(() => {});
  };
  systemTheme.addEventListener('change', appearance); appearance();
  const persist = async () => { clock.checkpoint(); await store.flush(); };
  const invalidate = () => { revision++; stopParse?.(); stopParse = undefined; };
  const parse = (bytes: Uint8Array, format: BookFormat, encoding?: TxtEncoding): Promise<Parsed> => {
    if (format === 'pdf') {
      if (!Buffer.from(bytes.subarray(0, 1024)).includes(Buffer.from('%PDF-'))) return Promise.reject(new Error('PDF 文件头无效，文件可能损坏。'));
      return Promise.resolve({ encoding: 'PDF', blocks: [], length: 1, empty: false, contentVersion: 1, pdfData: bytes });
    }
    return new Promise((resolve, reject) => {
      const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
      const finish = (error?: Error, result?: Parsed) => { clearTimeout(timeout); worker.terminate(); if (stopParse === abort) stopParse = undefined; if (error) reject(error); else resolve(result!); };
      const abort = () => finish(new Error('读取已取消。'));
      const timeout = setTimeout(() => finish(new Error('文档处理超过 30 秒，请选择较小文件或导出为 PDF。')), 30000);
      stopParse = abort; worker.onerror = (event) => finish(new Error(`无法解析文档：${event.message}`));
      worker.onmessage = ({ data }: MessageEvent<Parsed & { error?: string }>) => data.error ? finish(new Error(data.error)) : finish(undefined, data);
      // Keep original bytes for the immutable private content cache.
      const copy = bytes.slice(); worker.postMessage({ bytes: copy, format, encoding }, [copy.buffer]);
    });
  };
  const openBytes = async (filename: string, bytes: Uint8Array, options: { previous?: FileRecord; active?: boolean; preview?: boolean; encoding?: TxtEncoding; relocate?: boolean; storedHash?: string } = {}): Promise<OpenResult> => {
    const token = ++revision; stopParse?.();
    try {
      const format = formatOf(filename); if (bytes.length > mobileLimit(format)) throw new Error(`${format.toUpperCase()} 超过移动端 ${mobileLimit(format) / 1024 ** 2} MiB 限额。`);
      const previous = options.previous || Object.values(store.state.files).find((record) => record.path === filename);
      const rawHash = createHash('sha256').update(bytes).digest('hex') as string;
      const parsed = await parse(bytes, format, options.encoding ?? previous?.txtEncoding);
      if (token !== revision) return { status: 'stale' };
      const fingerprint = parsed.fingerprint || rawHash;
      if (options.relocate && (!previous?.fingerprint || previous.format !== format || previous.fingerprint !== fingerprint)) throw new Error('无法确认是同一本书：所选内容不同，原记录已保留。');
      const id = previous?.id || createHash('sha256').update(filename).digest('hex') as string;
      const anchor = clampPosition(previous?.anchor || { offset: 0, top: 0 }, format === 'pdf' ? previous?.length || 1 : parsed.length, format);
      const document: ReaderDocument = { ...parsed, id, name: filename.split('/').at(-1)!, anchor, changed: !!previous?.recovery, format, txtEncoding: options.encoding ?? previous?.txtEncoding ?? 'auto', length: format === 'pdf' ? previous?.length || 1 : parsed.length };
      if (options.preview) return { status: 'opened', document, library: library() };
      const changed = !!previous && (previous.fingerprint !== fingerprint || previous.contentVersion !== parsed.contentVersion);
      const recovery = previous?.recovery || (changed ? { anchor: previous!.anchor, bookmarks: previous!.bookmarks, length: previous!.length, fingerprint: previous!.fingerprint, contentVersion: previous!.contentVersion } : undefined);
      if (previous && (changed || options.relocate || options.encoding)) await store.backup();
      if (token !== revision) return { status: 'stale' };
      const record: FileRecord = { id, path: filename, size: bytes.length, mtimeMs: 0, length: document.length, anchor, readAt: options.active === false ? previous?.readAt || 0 : Date.now(), format, title: parsed.title, bookmarks: structuredClone(previous?.bookmarks || []), fingerprint, contentVersion: parsed.contentVersion, recovery, mobileContent: rawHash, ...(format === 'txt' ? { txtEncoding: document.txtEncoding } : {}) };
      if (options.storedHash !== rawHash) await fs.writeFile(`/content/${rawHash}`, bytes);
      if (token !== revision) return { status: 'stale' };
      const oldRecord = store.state.files[id], oldRecent = store.state.recent;
      store.opened(record, options.active !== false);
      try { await persist(); } catch (error) { if (oldRecord) store.state.files[id] = oldRecord; else delete store.state.files[id]; store.state.recent = oldRecent; throw error; }
      return { status: 'opened', document: { ...document, changed: !!recovery }, library: library() };
    } catch (error) { return token !== revision ? { status: 'stale' } : { status: 'error', message: (error as Error).message || '无法读取或保存，请检查可用存储空间。' }; }
  };
  const openStored = async (id: string): Promise<OpenResult> => {
    const record = store.record(id);
    if (!record) return { status: 'error', message: '书库中找不到这本书。' };
    if (record.needsVerification || !record.mobileContent) return { status: 'error', message: '请使用书库“定位文件”选择并核对原始电子书。' };
    try { return await openBytes(record.path, await fs.readFile(`/content/${record.mobileContent}`), { storedHash: record.mobileContent }); }
    catch { return { status: 'error', message: '应用内副本不可用，请使用“定位文件”重新导入。' }; }
  };
  const queue = new ImportQueue(async (filename, active) => {
    const source = sources.get(filename); if (!source) return { status: 'error', message: '所选文件已失效。' };
    const token = revision;
    try { const format = formatOf(source.name); const bytes = await source.read(mobileLimit(format), () => token !== revision); if (token !== revision) return { status: 'stale' }; return await openBytes(filename, bytes, { active }); }
    catch (error) { return token !== revision ? { status: 'stale' } : { status: 'error', message: (error as Error).message }; }
    finally { await source.release().catch(() => {}); }
  }, invalidate, (progress) => batches.emit({ ...progress, library: library() }));
  const importSources = (selected: SourceFile[]): Promise<OpenResult> => {
    if (!selected.length) return Promise.resolve(cancelled);
    if (selected.length > 100) { void Promise.all(selected.map((source) => source.release())); return Promise.resolve({ status: 'error', message: '每次最多导入 100 个文件。' }); }
    const paths = selected.map((source) => { const filename = sourcePath(source); sources.set(filename, source); return filename; });
    return new Promise((resolve) => {
      void queue.run(paths, async (result) => resolve(result)).then(resolve).catch((error) => resolve({ status: 'error', message: error.message })).finally(() => { for (const source of selected) { if (sources.get(sourcePath(source)) === source) sources.delete(sourcePath(source)); void source.release().catch(() => {}); } });
    });
  };
  const mutation = async (operation: () => void) => { try { operation(); await persist(); return {}; } catch (error) { return { error: (error as Error).message || '未能保存，请检查存储空间。' }; } };
  const api: DesktopAPI = {
    platform: isAndroid ? 'android' : 'web', get fullscreenActive() { return fullscreenActive; },
    async bootstrap() { clock.checkAlarm(); return { fontSize: store.state.fontSize, result: store.state.recent ? await openStored(store.state.recent.id) : cancelled, library: library(), preferences: store.state.preferences, timer: clock.snapshot(), warning: store.warning }; },
    async openFile() { queue.stop(true); encodingCandidate = undefined; try { return await importSources(await pick('books')); } catch (error) { return { status: 'error', message: (error as Error).message }; } },
    async importDropped(files) { queue.stop(true); if (!Array.isArray(files) || files.some((file) => !(file instanceof File))) return { status: 'error', message: '只能导入已选择的本地文件。' }; return importSources(files.map(sourceFromFile)); },
    async cancelImport() { queue.stop(); }, onBatch: batches.on,
    async openLibrary(id) { queue.stop(true); encodingCandidate = undefined; return openStored(id); },
    async fullscreen(action) { const next = action === 'toggle' && !fullscreenActive; await fullscreen(next); fullscreenActive = next; return next; },
    async relocate(id, asNew) {
      queue.stop(true); const record = store.record(id); if (!record) return { status: 'error', message: '找不到原记录。' };
      try {
        const source = asNew ? relocationCandidate : (await pick('relocate'))[0]; if (!source) return cancelled;
        if (asNew) { relocationCandidate = undefined; return importSources([source]); }
        const token = revision, bytes = await source.read(mobileLimit(formatOf(source.name)), () => token !== revision);
        const result = await openBytes(sourcePath(source), bytes, { previous: record, relocate: true });
        if (result.status === 'error' && result.message.startsWith('无法确认是同一本书')) relocationCandidate = { ...source, read: async () => bytes, release: async () => {} };
        await source.release().catch(() => {}); return result;
      } catch (error) { return { status: 'error', message: (error as Error).message }; }
    },
    async save(input) { return mutation(() => store.update(input)); },
    async setPreferences(input) { const result = await mutation(() => store.preferences(input)); appearance(); return result; },
    async bookmark(input) { return { ...await mutation(() => store.bookmark(input)), library: library() }; },
    async manage(input) { try { const content = store.record(input.fileId)?.mobileContent; await store.manage(input); if (input.action === 'remove' && content && !Object.values(store.state.files).some((record) => record.mobileContent === content)) await fs.unlink(`/content/${content}`); return { library: library() }; } catch (error) { return { library: library(), error: (error as Error).message }; } },
    async encoding(input) {
      const record = store.record(input.id); if (!record || record.format !== 'txt' || !record.mobileContent || record.needsVerification) return { status: 'error', message: '请先打开 TXT 文件。' };
      if (input.action === 'cancel') { encodingCandidate = undefined; invalidate(); return cancelled; }
      if (input.action === 'preview' && TXT_ENCODINGS.includes(input.encoding!)) {
        queue.stop(true); encodingCandidate = undefined;
        const result = await openBytes(record.path, await fs.readFile(`/content/${record.mobileContent}`), { previous: record, preview: true, encoding: input.encoding });
        if (result.status === 'opened') encodingCandidate = { id: record.id, encoding: input.encoding! }; return result;
      }
      if (input.action === 'confirm' && encodingCandidate?.id === record.id) { const encoding = encodingCandidate.encoding; encodingCandidate = undefined; return openBytes(record.path, await fs.readFile(`/content/${record.mobileContent}`), { previous: record, encoding }); }
      return { status: 'error', message: '请先预览有效编码。' };
    },
    async backup(command) {
      try {
        if (command.action === 'export') { await persist(); const data = exportBackup(store.state); if (Buffer.byteLength(data) > BACKUP_LIMIT) throw new Error('备份超过 16 MiB。'); return await exportData(data); }
        if (command.action === 'cancel') { backupCandidate = undefined; return { cancelled: true }; }
        if (command.action === 'preview') {
          queue.stop(true); backupCandidate = undefined; const source = (await pick('backup'))[0]; if (!source) return { cancelled: true };
          try { const bytes = await source.read(BACKUP_LIMIT, () => false); const state = parseBackup(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); const preview = previewBackup(store.state, state); backupCandidate = state; return { preview }; }
          finally { await source.release().catch(() => {}); }
        }
        if (command.action === 'merge' && backupCandidate) { queue.stop(true); await mergeBackup(store, backupCandidate, command.choices, command.settings); backupCandidate = undefined; appearance(); return { library: library(), preferences: store.state.preferences, fontSize: store.state.fontSize }; }
        throw new Error('请先选择备份并检查预览。');
      } catch (error) { return { error: `操作未完成，原记录保留。${(error as Error).message}` }; }
    },
    async timer(input) {
      try {
        clock.command(input); await persist();
        if (isAndroid && (input.action === 'setAlarm' || input.action === 'cancelAlarm')) {
          await LocalNotifications.cancel({ notifications: [{ id: 7101 }] });
          if (input.action === 'setAlarm') {
            const permission = await LocalNotifications.requestPermissions();
            if (permission.display !== 'granted') warnings.emit('系统通知未授权，应用内提醒仍有效；可在 Android 设置中开启通知。');
            else await LocalNotifications.schedule({ notifications: [{ id: 7101, title: '简读 · 阅读提醒', body: '阅读提醒时间到了，休息一下眼睛吧。', schedule: { at: new Date(input.at), allowWhileIdle: true }, channelId: 'reading-reminders' }] });
          }
        }
        return { timer: clock.snapshot() };
      } catch (error) { return { error: (error as Error).message, timer: clock.snapshot() }; }
    },
    onAlarm: alarms.on, onWarning: warnings.on, onClosing: () => () => {}, closeReady: () => {}, onBack: backs.on, onBackground: background.on,
    async minimize() { if (isAndroid) await NativeApp.minimizeApp(); }
  };
  const checkpoint = () => { background.emit(); void persist().catch((error) => warnings.emit(error.message)); };
  document.addEventListener('visibilitychange', () => { if (document.hidden) checkpoint(); else clock.checkAlarm(); });
  window.addEventListener('pagehide', checkpoint);
  setInterval(() => { if (clock.snapshot().running) void persist().catch((error) => warnings.emit(error.message)); }, 30000);
  if (isAndroid) {
    await NativeApp.addListener('backButton', () => backs.emit());
    await NativeApp.addListener('appStateChange', ({ isActive }) => { if (isActive) clock.checkAlarm(); else checkpoint(); });
    await LocalNotifications.createChannel({ id: 'reading-reminders', name: '阅读提醒', importance: 4, sound: 'default' });
    await LocalNotifications.addListener('localNotificationReceived', () => clock.checkAlarm());
    await LocalNotifications.addListener('localNotificationActionPerformed', () => clock.checkAlarm());
  }
  return api;
}
