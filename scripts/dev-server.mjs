// Use the actual renderer configuration without launching a second Electron application.
import { resolveConfig } from 'electron-vite';
import { createServer } from 'vite';
const config = await resolveConfig({}, 'serve', 'development');
const server = await createServer({ ...config.config.renderer, configFile: false });
await server.listen();
