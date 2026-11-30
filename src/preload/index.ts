import { contextBridge, ipcRenderer } from 'electron';
import { CHANNEL, type DesktopAPI } from '../shared/types';
const api: DesktopAPI = {
  bootstrap: () => ipcRenderer.invoke(CHANNEL.bootstrap),
  openFile: () => ipcRenderer.invoke(CHANNEL.open),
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
