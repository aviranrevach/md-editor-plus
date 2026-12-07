import { spawn, execFile } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

/** Run a command and collect stdout. Rejects on a non-zero exit or when the tool is missing. */
export function run(cmd: string, args: string[], input?: string, timeoutMs = 10000): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    const timer = setTimeout(() => { child.kill(); reject(new Error(`${cmd} timed out`)); }, timeoutMs);
    child.stdout?.on('data', (d) => { out += d.toString(); });
    child.stderr?.on('data', (d) => { err += d.toString(); });
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(out);
      else reject(new Error(`${cmd} exited with ${code}: ${err.slice(0, 200)}`));
    });
    if (input !== undefined) { child.stdin?.end(input); }
  });
}

/** Start a program and let it outlive us. Resolves once it has started. */
export function launchDetached(cmd: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: 'ignore', detached: true });
    child.once('error', reject);
    child.once('spawn', () => { child.unref(); resolve(); });
  });
}

/** True if `name` is an executable file on PATH (or an executable absolute path). */
export function which(name: string): string | null {
  if (path.isAbsolute(name)) {
    try { fs.accessSync(name, fs.constants.X_OK); return name; } catch { return null; }
  }
  const exts = process.platform === 'win32' ? (process.env.PATHEXT || '.EXE;.CMD').split(';') : [''];
  for (const dir of (process.env.PATH || '').split(path.delimiter)) {
    for (const ext of exts) {
      const candidate = path.join(dir, name + ext);
      try { fs.accessSync(candidate, fs.constants.X_OK); return candidate; } catch { /* next */ }
    }
  }
  return null;
}

/** Open a URL or file with the operating system's default handler. */
export function openWithSystemHandler(target: string): Promise<void> {
  if (process.platform === 'darwin') return launchDetached('open', [target]);
  if (process.platform === 'win32') return launchDetached('cmd', ['/c', 'start', '""', target]);
  return launchDetached('xdg-open', [target]);
}

/** Show a file or folder in the system file manager. */
export function revealInFileManager(p: string): Promise<void> {
  if (process.platform === 'darwin') return launchDetached('open', ['-R', p]);
  if (process.platform === 'win32') return launchDetached('explorer', [`/select,${p}`]);
  // No portable "select this file" on Linux: open the containing folder.
  let dir = p;
  try { if (!fs.statSync(p).isDirectory()) dir = path.dirname(p); } catch { dir = path.dirname(p); }
  return launchDetached('xdg-open', [dir]);
}

// ---------- clipboard ----------

const CLIPBOARD_TOOLS: Array<{ read: [string, string[]]; write: [string, string[]] }> = [
  { read: ['wl-paste', ['--no-newline']], write: ['wl-copy', []] },
  { read: ['xclip', ['-selection', 'clipboard', '-o']], write: ['xclip', ['-selection', 'clipboard']] },
  { read: ['xsel', ['--clipboard', '--output']], write: ['xsel', ['--clipboard', '--input']] },
  { read: ['pbpaste', []], write: ['pbcopy', []] },
];

/** Read the system clipboard as text, or null when no clipboard tool is available. */
export async function readClipboardText(): Promise<string | null> {
  if (process.platform === 'win32') {
    try { return (await run('powershell', ['-NoProfile', '-Command', 'Get-Clipboard -Raw'])).replace(/\r?\n$/, ''); } catch { return null; }
  }
  for (const t of CLIPBOARD_TOOLS) {
    if (!which(t.read[0])) continue;
    try { return await run(t.read[0], t.read[1]); } catch { /* try the next tool */ }
  }
  return null;
}

/** Write text to the system clipboard. Resolves false when no clipboard tool worked. */
export async function writeClipboardText(text: string): Promise<boolean> {
  if (process.platform === 'win32') {
    try { await run('clip', [], text); return true; } catch { return false; }
  }
  for (const t of CLIPBOARD_TOOLS) {
    if (!which(t.write[0])) continue;
    try {
      // wl-copy and xclip keep running to serve the selection; do not wait for them.
      await new Promise<void>((resolve, reject) => {
        const child = spawn(t.write[0], t.write[1], { stdio: ['pipe', 'ignore', 'ignore'], detached: true });
        child.once('error', reject);
        child.stdin?.on('error', () => { /* tool exited early */ });
        child.stdin?.end(text, () => { child.unref(); resolve(); });
      });
      return true;
    } catch { /* try the next tool */ }
  }
  return false;
}

// ---------- native file dialogs ----------

export interface DialogFilter { name: string; extensions: string[] }

/** Ask the desktop for a file to open. undefined = cancelled or no dialog tool available. */
export async function nativeOpenDialog(title: string, filter: DialogFilter, startDir: string): Promise<string | undefined> {
  const pattern = filter.extensions.map((e) => `*.${e}`);
  try {
    if (process.platform === 'darwin') {
      const types = filter.extensions.map((e) => `"${e}"`).join(',');
      const out = await run('osascript', ['-e', `POSIX path of (choose file with prompt "${title}" of type {${types}} default location POSIX file "${startDir}")`], undefined, 300000);
      return out.trim() || undefined;
    }
    if (process.platform === 'win32') return undefined;
    if (which('zenity')) {
      const out = await run('zenity', ['--file-selection', `--title=${title}`, `--filename=${startDir}/`, `--file-filter=${filter.name} | ${pattern.join(' ')}`], undefined, 300000);
      return out.trim() || undefined;
    }
    if (which('kdialog')) {
      const out = await run('kdialog', ['--getopenfilename', startDir, `${pattern.join(' ')}|${filter.name}`, '--title', title], undefined, 300000);
      return out.trim() || undefined;
    }
  } catch { /* cancelled (non-zero exit) or tool failed */ }
  return undefined;
}

/** Ask the desktop where to save. undefined = cancelled; null = no dialog tool available. */
export async function nativeSaveDialog(title: string, defaultPath: string, filter: DialogFilter): Promise<string | undefined | null> {
  const pattern = filter.extensions.map((e) => `*.${e}`);
  try {
    if (process.platform === 'darwin') {
      const out = await run('osascript', ['-e', `POSIX path of (choose file name with prompt "${title}" default name "${path.basename(defaultPath)}" default location POSIX file "${path.dirname(defaultPath)}")`], undefined, 300000);
      return out.trim() || undefined;
    }
    if (process.platform === 'win32') return null;
    if (which('zenity')) {
      const out = await run('zenity', ['--file-selection', '--save', '--confirm-overwrite', `--title=${title}`, `--filename=${defaultPath}`, `--file-filter=${filter.name} | ${pattern.join(' ')}`], undefined, 300000);
      return out.trim() || undefined;
    }
    if (which('kdialog')) {
      const out = await run('kdialog', ['--getsavefilename', defaultPath, `${pattern.join(' ')}|${filter.name}`, '--title', title], undefined, 300000);
      return out.trim() || undefined;
    }
    return null;
  } catch {
    return undefined;
  }
}

// ---------- git ----------

/** `git show HEAD:<file>` for a file, or rejects when untracked or not in a repository. */
export function gitShowHead(file: string): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile('git', ['-C', path.dirname(file), 'show', `HEAD:./${path.basename(file)}`],
      { maxBuffer: 64 * 1024 * 1024 }, (err, stdout) => (err ? reject(err) : resolve(stdout)));
  });
}

export const tmpDir = (): string => os.tmpdir();
