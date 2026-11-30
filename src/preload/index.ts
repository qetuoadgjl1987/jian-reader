import { contextBridge, ipcRenderer, webUtils } from 'electron';
import { CHANNEL, type DesktopAPI } from '../shared/types';
const api: DesktopAPI = {
  bootstrap: () => ipcRenderer.invoke(CHANNEL.bootstrap),
  openFile: () => ipcRenderer.invoke(CHANNEL.open),
  importDropped: (files) => {
    if (!Array.isArray(files) || files.length > 100) return Promise.resolve({ status: 'error', message: '每次最多拖入 100 个本地文件。' });
    try {
      const paths = files.map((file) => webUtils.getPathForFile(file));
      if (paths.some((value) => !value)) throw new Error('请选择本地文件。');
      return ipcRenderer.invoke(CHANNEL.drop, paths);
    } catch { return Promise.resolve({ status: 'error', message: '只能拖入本地文件，不支持网页文本或 URL。' }); }
  },
  cancelImport: () => ipcRenderer.invoke(CHANNEL.cancelBatch),
  onBatch: (callback) => { const listener = (_: unknown, value: Parameters<typeof callback>[0]) => callback(value); ipcRenderer.on(CHANNEL.batch, listener); return () => ipcRenderer.removeListener(CHANNEL.batch, listener); },
  fullscreen: (action) => ipcRenderer.invoke(CHANNEL.fullscreen, action),
  backup: (command) => ipcRenderer.invoke(CHANNEL.backup, command),
  encoding: (input) => ipcRenderer.invoke(CHANNEL.encoding, input),
  openLibrary: (id) => ipcRenderer.invoke(CHANNEL.library, id),
  relocate: (id, asNew) => ipcRenderer.invoke(CHANNEL.relocate, id, asNew),
  manage: (input) => ipcRenderer.invoke(CHANNEL.manage, input),
  save: (input) => ipcRenderer.invoke(CHANNEL.save, input),
  setPreferences: (input) => ipcRenderer.invoke(CHANNEL.preferences, input),
  bookmark: (input) => ipcRenderer.invoke(CHANNEL.bookmark, input),
  timer: (input) => ipcRenderer.invoke(CHANNEL.timer, input),
  onAlarm: (callback) => { const listener = () => callback(); ipcRenderer.on(CHANNEL.alarm, listener); return () => ipcRenderer.removeListener(CHANNEL.alarm, listener); },
  onClosing: (callback) => {
    const listener = () => callback(); ipcRenderer.on(CHANNEL.closing, listener);
    return () => ipcRenderer.removeListener(CHANNEL.closing, listener);
  },
  closeReady: () => ipcRenderer.send(CHANNEL.closeReady),
  onWarning: (callback) => {
    const listener = (_: unknown, message: string) => callback(message); ipcRenderer.on(CHANNEL.warning, listener);
    return () => ipcRenderer.removeListener(CHANNEL.warning, listener);
  }
};
contextBridge.exposeInMainWorld('reader', api);
