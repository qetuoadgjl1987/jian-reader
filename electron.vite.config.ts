import { defineConfig, externalizeDepsPlugin } from 'electron-vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';
import { normalizePath } from 'vite';
import { viteStaticCopy } from 'vite-plugin-static-copy';

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    build: { rollupOptions: { input: { index: resolve('src/main/index.ts'), worker: resolve('src/main/worker.ts') } } }
  },
  preload: { plugins: [externalizeDepsPlugin()] },
  renderer: { server: { host: '127.0.0.1', port: 5173, strictPort: true }, plugins: [
    react(),
    viteStaticCopy({ targets: [
      ...['cmaps', 'standard_fonts', 'wasm'].map((folder) => ({ src: normalizePath(resolve(`node_modules/pdfjs-dist/${folder}/*`)), dest: `pdf/${folder}`, rename: { stripBase: true as const } })),
      { src: normalizePath(resolve('node_modules/pdfjs-dist/LICENSE')), dest: 'pdf', rename: { stripBase: true, name: 'LICENSE_PDFJS' } }
    ] }),
    {
      name: 'development-csp', apply: 'serve',
      transformIndexHtml: (html) => html.replace("script-src 'self'", "script-src 'self' 'unsafe-inline'").replace("connect-src 'self'", "connect-src 'self' ws://localhost:* ws://127.0.0.1:*")
    }
  ] }
});
