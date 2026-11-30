import { contextBridge, ipcRenderer } from 'electron';
import { CHANNEL, type DesktopAPI } from '../shared/types';
const api: DesktopAPI = {
  bootstrap: () => ipcRenderer.invoke(CHANNEL.bootstrap),
  openFile: () => ipcRenderer.invoke(CHANNEL.open),
  save: (input) => ipcRenderer.invoke(CHANNEL.save, input),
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
