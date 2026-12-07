#!/usr/bin/env node
import * as fs from 'fs';
import * as path from 'path';
import { isMarkdownPath } from '../openPath';
import { startServer } from './server';
import { configDir, lockFilePath } from './paths';
import { LspServer } from './lspServer';
import { encodeMessage, MessageReader } from './lspProtocol';
import { openWindow, pingServer, readLock, removeLock, spawnServer, writeLock } from './launcher';

const HELP = `md-editor-plus-zed: open the MD Editor Plus block editor for a Markdown file, from Zed.

Usage
  md-editor-plus-zed open <file.md> [--print-url]   open the editor window (starts the host if needed)
  md-editor-plus-zed serve                          run the host in the foreground
  md-editor-plus-zed stop                           stop the running host
  md-editor-plus-zed --lsp                          run as a Markdown language server on stdio
                                                    (the Zed extension starts this for you)
  md-editor-plus-zed --help | --version

Environment
  MD_EDITOR_PLUS_EDITOR    command that opens a file in your text editor (default: zed)
  MD_EDITOR_PLUS_BROWSER   command that opens a URL as a window (default: a Chromium --app window,
                           then the system browser)
  MD_EDITOR_PLUS_CONFIG_DIR  settings folder (default: ~/.config/md-editor-plus)
`;

const cliPath = __filename;
const distDir = path.resolve(__dirname, '..');

function fail(message: string, code = 1): never {
  process.stderr.write(`md-editor-plus-zed: ${message}\n`);
  process.exit(code);
}

async function cmdServe(background: boolean): Promise<void> {
  const existing = readLock();
  if (existing && existing.pid !== process.pid && await pingServer(existing)) {
    if (!background) process.stdout.write(`already running on http://127.0.0.1:${existing.port}\n`);
    return;
  }
  const server = await startServer({
    distDir,
    settingsFile: path.join(configDir(), 'settings.json'),
    editorCommand: process.env.MD_EDITOR_PLUS_EDITOR || 'zed',
    openUrl: async (url) => { await openWindow(url); },
    onIdle: background ? () => { void shutdown(); } : undefined,
  });
  writeLock({ pid: process.pid, port: server.port, token: server.token });
  if (!background) process.stdout.write(`MD Editor Plus host on ${server.origin} (Ctrl+C to stop)\n`);
  const shutdown = async (): Promise<void> => {
    removeLock();
    await server.close();
    process.exit(0);
  };
  process.on('SIGINT', () => { void shutdown(); });
  process.on('SIGTERM', () => { void shutdown(); });
}

async function cmdOpen(args: string[]): Promise<void> {
  const printUrl = args.includes('--print-url');
  const files = args.filter((a) => !a.startsWith('--'));
  if (files.length !== 1) fail('open needs exactly one file path. Try: md-editor-plus-zed open notes.md', 2);
  const file = path.resolve(files[0]);
  if (!isMarkdownPath(file)) fail(`not a Markdown file: ${file}`, 2);
  if (!fs.existsSync(file)) {
    // Zed can pass a file it has not saved yet; the editor creates it on first save.
    try { fs.mkdirSync(path.dirname(file), { recursive: true }); } catch { /* the editor reports it */ }
  }
  let lock = readLock();
  if (!lock || !(await pingServer(lock))) lock = await spawnServer(cliPath);
  const url = `http://127.0.0.1:${lock.port}/${lock.token}/edit?file=${encodeURIComponent(file)}`;
  if (printUrl) { process.stdout.write(url + '\n'); return; }
  await openWindow(url);
}

/**
 * Language server mode for the Zed extension. stdout carries the protocol, so nothing else
 * may write to it. The Zed buffer is the source of truth; no file is written from here.
 */
async function cmdLsp(): Promise<void> {
  const server = new LspServer({
    send: (message) => { process.stdout.write(encodeMessage(message)); },
    distDir,
    settingsFile: path.join(configDir(), 'settings.json'),
    editorCommand: process.env.MD_EDITOR_PLUS_EDITOR || 'zed',
    openWindow: async (url) => { await openWindow(url); },
    exit: (code) => process.exit(code),
  });
  const reader = new MessageReader(
    (message) => server.handleMessage(message),
    (err) => process.stderr.write(`md-editor-plus-zed: bad LSP message: ${err.message}\n`),
  );
  process.stdin.on('data', (chunk: Buffer) => reader.push(chunk));
  // Zed closed the pipe: shut down without waiting for `exit`.
  process.stdin.on('end', () => { void server.dispose().then(() => process.exit(0)); });
  process.stdin.resume();
}

async function cmdStop(): Promise<void> {
  const lock = readLock();
  if (!lock) { process.stdout.write('not running\n'); return; }
  try { process.kill(lock.pid, 'SIGTERM'); process.stdout.write('stopped\n'); }
  catch { try { fs.unlinkSync(lockFilePath()); } catch { /* gone */ } process.stdout.write('not running\n'); }
}

async function main(): Promise<void> {
  const [cmd, ...rest] = process.argv.slice(2);
  switch (cmd) {
    case 'open': return cmdOpen(rest);
    case 'serve': return cmdServe(rest.includes('--background'));
    case 'stop': return cmdStop();
    case '--lsp': case 'lsp': return cmdLsp();
    case '--version': case '-v':
      process.stdout.write(`${(JSON.parse(fs.readFileSync(path.resolve(distDir, '..', 'package.json'), 'utf8')) as { version: string }).version}\n`);
      return;
    case undefined: case '--help': case '-h': case 'help':
      process.stdout.write(HELP);
      return;
    default:
      // A bare file path behaves like `open <file>`.
      if (!cmd.startsWith('-')) return cmdOpen([cmd, ...rest]);
      fail(`unknown option ${cmd}. Try --help.`, 2);
  }
}

main().catch((err) => fail((err as Error).message));
