import { defineConfig, normalizePath } from 'vite';
import react from '@vitejs/plugin-react';
import { viteStaticCopy } from 'vite-plugin-static-copy';
import { resolve } from 'node:path';

const aliases: Record<string, string> = {
  'node:fs': resolve('src/mobile/fs.ts'), fs: resolve('src/mobile/fs.ts'),
  'node:crypto': resolve('src/mobile/crypto.ts'), crypto: resolve('src/mobile/crypto.ts')
};
const resolveAliases = () => Object.entries(aliases).map(([name, replacement]) => ({ find: new RegExp(`^${name.replace(':', '\\:')}\\/?$`), replacement }));
for (const [name, target] of Object.entries({ buffer: 'buffer/index.js', process: 'process/browser.js', path: 'path-browserify/index.js', stream: 'stream-browserify/index.js', zlib: 'browserify-zlib/lib/index.js', util: 'util/util.js', events: 'events/events.js', assert: 'assert/build/assert.js', string_decoder: 'string_decoder/lib/string_decoder.js' })) {
  aliases[name] = aliases[`node:${name}`] = resolve(`node_modules/${target}`);
}
export default defineConfig({
  root: resolve('src/mobile'), base: './', resolve: { alias: resolveAliases() }, define: { global: 'globalThis' },
  plugins: [react(), viteStaticCopy({ targets: [
    ...['cmaps', 'standard_fonts', 'wasm'].map((folder) => ({ src: normalizePath(resolve(`node_modules/pdfjs-dist/${folder}/*`)), dest: `pdf/${folder}`, rename: { stripBase: true as const } })),
    { src: normalizePath(resolve('node_modules/pdfjs-dist/LICENSE')), dest: 'pdf', rename: { stripBase: true, name: 'LICENSE_PDFJS' } }
  ] })],
  worker: { format: 'es' },
  build: { outDir: resolve('dist/android'), emptyOutDir: true, target: 'chrome109', chunkSizeWarningLimit: 2000 },
  server: { host: '127.0.0.1', port: 5174, strictPort: true }
});
