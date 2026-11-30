import { createRequire } from 'node:module';
import path from 'node:path';
import { build, Platform } from 'electron-builder';

// Resolve Electron through its supported installer so builds reuse the same
// pinned runtime as development/tests instead of downloading it a second time.
const require = createRequire(import.meta.url);
const executable = require('electron');
await build({
  targets: Platform.WINDOWS.createTarget(process.argv.includes('--dir') ? 'dir' : 'nsis'),
  config: { electronDist: path.dirname(executable) }
});
