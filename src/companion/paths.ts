import * as os from 'os';
import * as path from 'path';
import * as fs from 'fs';

/** Where the companion keeps its settings file. */
export function configDir(env: NodeJS.ProcessEnv = process.env): string {
  if (env.MD_EDITOR_PLUS_CONFIG_DIR) return env.MD_EDITOR_PLUS_CONFIG_DIR;
  if (process.platform === 'win32' && env.APPDATA) return path.join(env.APPDATA, 'md-editor-plus');
  return path.join(env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'md-editor-plus');
}

/** Where the companion keeps its browser profile (a dedicated one, so app windows can be reused). */
export function stateDir(env: NodeJS.ProcessEnv = process.env): string {
  if (env.MD_EDITOR_PLUS_STATE_DIR) return env.MD_EDITOR_PLUS_STATE_DIR;
  if (process.platform === 'win32' && env.LOCALAPPDATA) return path.join(env.LOCALAPPDATA, 'md-editor-plus');
  return path.join(env.XDG_STATE_HOME || path.join(os.homedir(), '.local', 'state'), 'md-editor-plus');
}

/** The file that tells the launcher which server is running, and its access token. */
export function lockFilePath(env: NodeJS.ProcessEnv = process.env): string {
  if (env.MD_EDITOR_PLUS_LOCK_FILE) return env.MD_EDITOR_PLUS_LOCK_FILE;
  const uid = typeof process.getuid === 'function' ? String(process.getuid()) : (env.USERNAME || 'user');
  const dir = env.XDG_RUNTIME_DIR || os.tmpdir();
  return path.join(dir, `md-editor-plus-zed-${uid}.json`);
}

/** The nearest ancestor of `file` that looks like a project root, or undefined. */
export function findProjectRoot(file: string): string | undefined {
  let dir = path.dirname(file);
  for (;;) {
    for (const marker of ['.git', '.zed']) {
      try { fs.statSync(path.join(dir, marker)); return dir; } catch { /* keep looking */ }
    }
    const parent = path.dirname(dir);
    if (parent === dir) return undefined;
    dir = parent;
  }
}

/** True if `child` is `root` or inside it (both absolute, already resolved). */
export function isInside(root: string, child: string): boolean {
  const rel = path.relative(root, child);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

/** URL path (with leading slash, forward slashes, percent-encoded) for an absolute file path. */
export function fsToUrlPath(abs: string): string {
  const fwd = abs.split(path.sep).join('/');
  const withSlash = fwd.startsWith('/') ? fwd : `/${fwd}`;
  return withSlash.split('/').map((s) => encodeURIComponent(s)).join('/');
}

/** Inverse of fsToUrlPath. Returns null for malformed input. */
export function urlPathToFs(urlPath: string): string | null {
  try {
    const decoded = urlPath.split('/').map((s) => decodeURIComponent(s)).join('/');
    if (decoded.includes('\0')) return null;
    if (process.platform === 'win32') return decoded.replace(/^\/([A-Za-z]:)/, '$1').split('/').join('\\');
    return decoded;
  } catch {
    return null;
  }
}
