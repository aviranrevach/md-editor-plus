import * as fs from 'fs';
import * as path from 'path';
import { spawn } from 'child_process';
import { findChromiumBinary } from '../host/exportPdf';
import { launchDetached, openWithSystemHandler, which } from './system';
import { lockFilePath, stateDir } from './paths';

export interface LockInfo { pid: number; port: number; token: string }

export function readLock(file = lockFilePath()): LockInfo | null {
  try {
    const v = JSON.parse(fs.readFileSync(file, 'utf8')) as Partial<LockInfo>;
    if (typeof v.pid === 'number' && typeof v.port === 'number' && typeof v.token === 'string') return v as LockInfo;
  } catch { /* none */ }
  return null;
}

export function writeLock(info: LockInfo, file = lockFilePath()): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(info), { mode: 0o600 });
  fs.renameSync(tmp, file);
}

export function removeLock(pid = process.pid, file = lockFilePath()): void {
  const cur = readLock(file);
  if (cur && cur.pid === pid) { try { fs.unlinkSync(file); } catch { /* gone */ } }
}

/** Ask a running server (from the lock file) to prove it is alive. */
export async function pingServer(info: LockInfo): Promise<boolean> {
  try {
    const res = await fetch(`http://127.0.0.1:${info.port}/${info.token}/ping`, { signal: AbortSignal.timeout(1500) });
    if (!res.ok) return false;
    const body = await res.json() as { app?: string };
    return body.app === 'md-editor-plus-zed';
  } catch {
    return false;
  }
}

/**
 * Open `url` in its own window. Order: $MD_EDITOR_PLUS_BROWSER (a command, URL appended),
 * then a Chromium-family browser in --app mode with a dedicated profile (a chrome-less
 * window, reused across files), then the system default browser.
 */
export async function openWindow(url: string, env: NodeJS.ProcessEnv = process.env): Promise<string> {
  if (env.MD_EDITOR_PLUS_BROWSER) {
    const [cmd, ...args] = env.MD_EDITOR_PLUS_BROWSER.split(/\s+/).filter(Boolean);
    await launchDetached(cmd, [...args, url]);
    return cmd;
  }
  const chromium = findBrowserBinary();
  if (chromium) {
    const profile = path.join(stateDir(env), 'browser-profile');
    fs.mkdirSync(profile, { recursive: true });
    await launchDetached(chromium, [
      `--app=${url}`,
      `--user-data-dir=${profile}`,
      '--window-size=1100,900',
      '--no-first-run',
      '--no-default-browser-check',
    ]);
    return chromium;
  }
  await openWithSystemHandler(url);
  return 'system browser';
}

const BROWSER_NAMES = [
  'google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser',
  'microsoft-edge', 'microsoft-edge-stable', 'brave-browser', 'brave',
];

function findBrowserBinary(): string | null {
  for (const name of BROWSER_NAMES) {
    const found = which(name);
    if (found) return found;
  }
  return findChromiumBinary();
}

/** Start the server as a detached background process and wait for it to publish its lock. */
export async function spawnServer(cliPath: string, lockFile = lockFilePath(), timeoutMs = 8000): Promise<LockInfo> {
  const child = spawn(process.execPath, [cliPath, 'serve', '--background'], { stdio: 'ignore', detached: true });
  child.unref();
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const lock = readLock(lockFile);
    if (lock && lock.pid === child.pid && await pingServer(lock)) return lock;
    await new Promise((r) => setTimeout(r, 80));
  }
  throw new Error('the MD Editor Plus host did not start in time');
}
