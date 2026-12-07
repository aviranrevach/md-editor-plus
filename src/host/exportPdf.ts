import * as os from 'os';
import * as path from 'path';
import * as fs from 'fs';
import { spawn } from 'child_process';

const CHROME_PATHS: Record<NodeJS.Platform, string[]> = {
  darwin: [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/Applications/Arc.app/Contents/MacOS/Arc',
  ],
  linux: [
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/microsoft-edge',
    '/usr/bin/brave-browser',
  ],
  win32: [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\BraveSoftware\\Brave-Browser\\Application\\brave.exe',
  ],
  aix: [], freebsd: [], openbsd: [], sunos: [], android: [], haiku: [], cygwin: [], netbsd: [],
};

export function findChromiumBinary(): string | null {
  const candidates = CHROME_PATHS[os.platform()] ?? [];
  for (const p of candidates) {
    try {
      fs.accessSync(p, fs.constants.X_OK);
      return p;
    } catch { /* try next */ }
  }
  return null;
}

export function renderHtmlToPdf(chromePath: string, htmlPath: string, pdfPath: string): Promise<void> {
  return new Promise((resolve, reject) => {
    // A throwaway, unique --user-data-dir is essential: modern Chrome maps
    // --headless to "new headless", which otherwise shares the user's default
    // profile. If Chrome is already running (the common case), that profile is
    // locked and the headless launch fails to render — the classic "export PDF
    // does nothing" bug. A private profile dir sidesteps the lock entirely.
    const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'md-editor-plus-chrome-'));
    const proc = spawn(chromePath, [
      '--headless',
      `--user-data-dir=${profileDir}`,
      '--disable-gpu',
      '--no-sandbox',
      '--no-pdf-header-footer',
      '--virtual-time-budget=2000',
      `--print-to-pdf=${pdfPath}`,
      `file://${htmlPath}`,
    ], { stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    proc.stderr?.on('data', (d) => { stderr += d.toString(); });
    const cleanup = () => { try { fs.rmSync(profileDir, { recursive: true, force: true }); } catch { /* ignore */ } };
    proc.on('error', (err) => { cleanup(); reject(err); });
    proc.on('close', (code) => {
      cleanup();
      if (code === 0) resolve();
      else reject(new Error(`Chrome exited with code ${code}: ${stderr.slice(0, 400)}`));
    });
  });
}
