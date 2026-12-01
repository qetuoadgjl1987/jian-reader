import React from 'react';
import { createRoot } from 'react-dom/client';
import { App } from '../renderer/src/App';
import { Buffer } from 'buffer';
import process from 'process';
import '../renderer/src/style.css';
import './mobile.css';

async function start() {
  Object.assign(globalThis, { Buffer, process });
  try { window.reader = await (await import('./api')).createMobileAPI(); document.documentElement.dataset.platform = window.reader.platform; createRoot(document.getElementById('root')!).render(<App />); }
  catch { document.getElementById('root')!.textContent = '无法初始化本地存储。请检查设备存储空间，重新打开简读。'; }
}
void start();
