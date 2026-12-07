import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { randomUUID } from 'crypto';
import type { DiffBase } from '../diffBase';
import { resolveDiffBase } from '../diffBase';
import { MARKDOWN_EXTENSIONS } from '../openPath';
import type { HostAdapter, HostFs, SaveDialogOptions } from '../host/hostAdapter';
import type { SettingKey } from '../host/settings';
import type { SessionDocument } from './sessionDocument';
import { SettingsStore } from './settingsStore';
import { findProjectRoot, fsToUrlPath, isInside } from './paths';
import {
  gitShowHead, launchDetached, nativeOpenDialog, nativeSaveDialog, openWithSystemHandler,
  readClipboardText, revealInFileManager, which, writeClipboardText,
} from './system';

type Prompt = { resolve: (value: unknown) => void; timer: ReturnType<typeof setTimeout> };

export interface CompanionContext {
  origin: string;      // http://127.0.0.1:PORT
  token: string;
  settings: SettingsStore;
  /** The command that opens a file in the text editor, e.g. "zed". */
  editorCommand: string;
  /** Open another Markdown file in a new companion window. */
  openWindow(file: string): Promise<void>;
  /** Open the rendered two-pane diff in a new window. */
  openDiffWindow(title: string, base: DiffBase, current: string): Promise<void>;
}

/** Resolve `p` and any symlinks in its existing part, so a symlink cannot escape a root. */
function realish(p: string): string {
  const abs = path.resolve(p);
  const rest: string[] = [];
  let cur = abs;
  for (;;) {
    try { return path.join(fs.realpathSync(cur), ...rest.reverse()); } catch { /* go up */ }
    const parent = path.dirname(cur);
    if (parent === cur) return abs;
    rest.push(path.basename(cur));
    cur = parent;
  }
}

/** The companion's side of one page: a HostAdapter over a CompanionDocument and an SSE stream. */
export class CompanionHost implements HostAdapter {
  readonly fs: HostFs;
  private readonly root: string;
  private readonly prompts = new Map<string, Prompt>();
  private outbox: Array<Record<string, unknown>> = [];
  private sink: ((message: Record<string, unknown>) => void) | null = null;

  constructor(readonly doc: SessionDocument, private readonly ctx: CompanionContext) {
    this.root = findProjectRoot(doc.filePath) ?? path.dirname(doc.filePath);
    this.fs = this.makeFs();
  }

  /** Folders this page may read from and write into, and may load images from. */
  allowedRoots(): string[] {
    return [this.root, path.dirname(this.filePath)].map(realish);
  }

  /** Writes allowed beyond the project: the Claude skills folder and our own export temp files. */
  private extraWriteAllowed(real: string): boolean {
    if (isInside(realish(path.join(os.homedir(), '.claude', 'skills')), real)) return true;
    return path.dirname(real) === realish(os.tmpdir()) && path.basename(real).startsWith('md-editor-plus-');
  }

  private makeFs(): HostFs {
    const guard = (p: string): string => {
      const real = realish(p);
      if (!this.allowedRoots().some((r) => isInside(r, real)) && !this.extraWriteAllowed(real)) {
        throw new Error(`access outside the project folder is blocked: ${p}`);
      }
      return p;
    };
    return {
      exists: async (p) => { try { await fs.promises.stat(p); return true; } catch { return false; } },
      readFile: (p) => fs.promises.readFile(guard(p)),
      writeFile: (p, data) => fs.promises.writeFile(guard(p), data),
      mkdirp: async (p) => { await fs.promises.mkdir(guard(p), { recursive: true }); },
      readDir: (p) => fs.promises.readdir(guard(p)),
    };
  }

  // ---- connection to the page ----

  /** Called by the server when the page's event stream connects (null when it drops). */
  attachSink(sink: ((message: Record<string, unknown>) => void) | null): void {
    this.sink = sink;
    if (sink) {
      const queued = this.outbox;
      this.outbox = [];
      for (const m of queued) sink(m);
    }
  }

  post(message: Record<string, unknown>): void {
    if (this.sink) this.sink(message);
    else this.outbox.push(message);
  }

  /** The page answered a host prompt (toast action, confirm, clipboard). */
  reply(id: string, value: unknown): void {
    const p = this.prompts.get(id);
    if (!p) return;
    clearTimeout(p.timer);
    this.prompts.delete(id);
    p.resolve(value);
  }

  private ask(kind: string, payload: Record<string, unknown>, timeoutMs: number, fallback: unknown): Promise<unknown> {
    const id = randomUUID();
    return new Promise((resolve) => {
      const timer = setTimeout(() => { this.prompts.delete(id); resolve(fallback); }, timeoutMs);
      this.prompts.set(id, { resolve, timer });
      this.post({ type: 'hostPrompt', id, kind, ...payload });
    });
  }

  // ---- identity ----

  get filePath(): string { return this.doc.filePath; }
  get isFile(): boolean { return true; }
  workspaceRoot(): string | undefined { return findProjectRoot(this.filePath); }
  workspaceName(): string | null {
    const r = this.workspaceRoot();
    return r ? path.basename(r) : null;
  }
  displayPath(): string {
    const r = this.workspaceRoot();
    return r ? path.relative(r, this.filePath).split(path.sep).join('/') : path.basename(this.filePath);
  }
  mediaBaseUri(): string {
    return `${this.ctx.origin}/${this.ctx.token}/fs${fsToUrlPath(path.dirname(this.filePath))}/`;
  }

  // ---- buffer ----

  getText(): string { return this.doc.getText(); }
  isDirty(): boolean { return this.doc.isDirty(); }
  async applyText(markdown: string): Promise<void> { await this.doc.applyText(markdown); }
  async save(): Promise<boolean> { return this.doc.save(); }

  // ---- settings ----

  getSettings(): Record<SettingKey, unknown> { return this.ctx.settings.getAll(); }
  async updateSetting(key: SettingKey, value: unknown): Promise<void> { this.ctx.settings.update(key, value); }
  async resetSetting(key: SettingKey): Promise<void> { this.ctx.settings.update(key, undefined); }

  // ---- user interface (rendered by the page) ----

  async info(text: string): Promise<void> { this.post({ type: 'hostPrompt', kind: 'toast', text, level: 'info' }); }
  async error(text: string): Promise<void> { this.post({ type: 'hostPrompt', kind: 'toast', text, level: 'error' }); }
  async infoWithAction(text: string, action: string): Promise<boolean> {
    return (await this.ask('toastAction', { text, action }, 15000, false)) === true;
  }
  async confirmReplace(text: string): Promise<boolean> {
    return (await this.ask('confirm', { text }, 120000, false)) === true;
  }

  // ---- operating system ----

  async readClipboard(): Promise<string> {
    const text = await readClipboardText();
    if (text !== null) return text;
    // No clipboard tool installed: ask the page, which has navigator.clipboard.
    const viaPage = await this.ask('clipboardRead', {}, 5000, '');
    return typeof viaPage === 'string' ? viaPage : '';
  }
  async writeClipboard(text: string): Promise<void> {
    if (await writeClipboardText(text)) return;
    await this.ask('clipboardWrite', { text }, 5000, false);
  }
  revealInFileManager(p: string): Promise<void> { return revealInFileManager(p); }
  async openUrl(url: string): Promise<void> {
    // Only web and mail links leave the machine this way; never file: or custom schemes.
    if (!/^(https?:|mailto:)/i.test(url)) throw new Error('unsupported link type');
    await openWithSystemHandler(url);
  }
  openFile(p: string): Promise<void> { return this.openInEditor(p); }
  openWithSystem(p: string): Promise<void> { return openWithSystemHandler(p); }
  openMarkdown(p: string): Promise<void> { return this.ctx.openWindow(p); }
  openInTextEditor(): Promise<void> { return this.openInEditor(this.filePath); }

  private async openInEditor(p: string): Promise<void> {
    const [cmd, ...args] = this.ctx.editorCommand.split(/\s+/).filter(Boolean);
    if (!cmd || !which(cmd)) {
      await this.error(`MD Editor Plus: "${this.ctx.editorCommand}" was not found on PATH. Set MD_EDITOR_PLUS_EDITOR to your editor command.`);
      return;
    }
    await launchDetached(cmd, [...args, p]);
  }

  // ---- dialogs ----

  async pickMarkdownFile(): Promise<string | undefined> {
    const picked = await nativeOpenDialog(
      'Open Markdown File',
      { name: 'Markdown', extensions: MARKDOWN_EXTENSIONS.map((e) => e.replace(/^\./, '')) },
      this.root,
    );
    if (!picked) {
      await this.info('Open a file from Zed instead (the md-editor-plus-zed task), or copy a path and use "Open path from clipboard".');
    }
    return picked;
  }

  async pickImageFile(): Promise<string | undefined> {
    const picked = await nativeOpenDialog(
      'Pick an image from your project',
      { name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'avif', 'ico'] },
      this.root,
    );
    if (!picked) await this.info('No file dialog available (install zenity or kdialog), or the dialog was cancelled.');
    return picked;
  }

  async chooseSavePath(o: SaveDialogOptions): Promise<string | undefined> {
    const chosen = await nativeSaveDialog(o.title, o.defaultPath, { name: o.filterName, extensions: o.extensions });
    if (chosen !== null) return chosen;
    // No dialog tool: save next to the document under a name that is not taken.
    const ext = path.extname(o.defaultPath);
    const stem = o.defaultPath.slice(0, o.defaultPath.length - ext.length);
    let candidate = o.defaultPath;
    for (let n = 1; fs.existsSync(candidate); n += 1) candidate = `${stem} (${n})${ext}`;
    return candidate;
  }

  // ---- diff ----

  async resolveDiffBase(snapshot: string): Promise<DiffBase> {
    return resolveDiffBase({
      fsPath: this.filePath,
      uri: null,
      gitApi: { getRepository: () => ({ show: () => gitShowHead(this.filePath) }) },
      snapshot,
    });
  }

  async openFullDiff(
    msg: { baseContent?: string; baseLabel?: string; currentMarkdown?: string },
    snapshot: string,
  ): Promise<void> {
    const base: DiffBase = msg.baseContent !== undefined
      ? { content: msg.baseContent, label: msg.baseLabel ?? 'On disk' }
      : await this.resolveDiffBase(snapshot);
    const current = msg.currentMarkdown ?? this.getText();
    await this.ctx.openDiffWindow(
      `${path.basename(this.filePath)} — changes since ${base.label}`, base, current);
  }

  dispose(): void {
    for (const p of this.prompts.values()) { clearTimeout(p.timer); p.resolve(false); }
    this.prompts.clear();
  }
}
