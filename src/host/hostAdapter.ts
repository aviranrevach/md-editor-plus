import type { DiffBase } from '../diffBase';
import type { SettingKey } from './settings';

/** Local filesystem access, by absolute path. VS Code backs it with workspace.fs. */
export interface HostFs {
  exists(p: string): Promise<boolean>;
  readFile(p: string): Promise<Uint8Array>;
  writeFile(p: string, data: Uint8Array): Promise<void>;
  mkdirp(p: string): Promise<void>;
  readDir(p: string): Promise<string[]>;
}

export interface SaveDialogOptions {
  defaultPath: string;
  filterName: string;
  extensions: string[];
  title: string;
  label: string;
}

/**
 * Everything a DocumentSession needs from the editor it runs in. One adapter
 * serves one open document. The VS Code provider and the standalone companion
 * host each implement it; the message protocol lives in DocumentSession.
 */
export interface HostAdapter {
  // ---- document identity ----
  /** Absolute path of the document, or '' when it is not a local file. */
  readonly filePath: string;
  readonly isFile: boolean;
  workspaceRoot(): string | undefined;
  workspaceName(): string | null;
  /** Path shown in the UI, relative to the workspace when there is one. */
  displayPath(): string;
  /** URL prefix the page uses to load files from the document's folder. */
  mediaBaseUri(): string;

  // ---- buffer ----
  getText(): string;
  isDirty(): boolean;
  /** Replace the whole buffer with `markdown` (in memory; not yet on disk). */
  applyText(markdown: string): Promise<void>;
  /** Flush the buffer to disk. Resolves false when the write failed. */
  save(): Promise<boolean>;

  // ---- page ----
  post(message: Record<string, unknown>): void;

  // ---- settings ----
  getSettings(): Record<SettingKey, unknown>;
  updateSetting(key: SettingKey, value: unknown): Promise<void>;
  resetSetting(key: SettingKey): Promise<void>;

  // ---- user interface ----
  info(text: string): Promise<void>;
  /** Show `text` with one action button. Resolves true if the user took it. */
  infoWithAction(text: string, action: string): Promise<boolean>;
  error(text: string): Promise<void>;
  /** Ask before replacing something. Resolves true to go ahead. */
  confirmReplace(text: string): Promise<boolean>;

  // ---- operating system ----
  readClipboard(): Promise<string>;
  writeClipboard(text: string): Promise<void>;
  revealInFileManager(p: string): Promise<void>;
  openUrl(url: string): Promise<void>;
  /** Open a local non-Markdown file the way the host normally would. */
  openFile(p: string): Promise<void>;
  /** Open a local file with the operating system's default application. */
  openWithSystem(p: string): Promise<void>;
  /** Open a Markdown file in this editor. */
  openMarkdown(p: string): Promise<void>;
  /** Open this document in the host's plain text editor. */
  openInTextEditor(): Promise<void>;

  // ---- dialogs (resolve undefined when cancelled or unsupported) ----
  pickMarkdownFile(): Promise<string | undefined>;
  pickImageFile(): Promise<string | undefined>;
  chooseSavePath(options: SaveDialogOptions): Promise<string | undefined>;

  // ---- files ----
  readonly fs: HostFs;

  // ---- diff ----
  resolveDiffBase(snapshot: string): Promise<DiffBase>;
  openFullDiff(
    msg: { baseContent?: string; baseLabel?: string; currentMarkdown?: string },
    snapshot: string,
  ): Promise<void>;
}
