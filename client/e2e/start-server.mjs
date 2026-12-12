// Starts the real Python server for the E2E run on a fresh, throwaway data dir
// (never the real data/documents). Used by playwright.config.js `webServer`.
import { spawn } from 'node:child_process';
import { rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const port = process.env.E2E_WS_PORT || '8181';
const dataDir = path.join(root, 'data', 'e2e-documents');

rmSync(dataDir, { recursive: true, force: true });

const python = process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
const server = spawn(python, [path.join(root, 'server_py', 'main.py'), port, dataDir], {
  stdio: 'inherit',
});

const stop = () => server.kill();
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
process.on('exit', stop);
server.on('exit', (code) => process.exit(code ?? 0));
