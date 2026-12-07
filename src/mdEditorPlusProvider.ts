import * as vscode from 'vscode';
import * as path from 'path';
import { MARKDOWN_EXTENSIONS } from './openPath';
import { openFullDiff, resolveBaseForDocument } from './diffViewer';
import type { DiffBase } from './diffBase';
import { DocumentSession } from './host/session';
import { renderEditorHtml, makeNonce } from './host/editorHtml';
import { DEFAULT_SETTINGS, SETTING_KEYS, type SettingKey } from './host/settings';
import type { HostAdapter, HostFs, SaveDialogOptions } from './host/hostAdapter';

/** HostFs on top of workspace.fs, so remote and virtual workspaces keep working. */
const vscodeFs: HostFs = {
  async exists(p) {
    try { await vscode.workspace.fs.stat(vscode.Uri.file(p)); return true; } catch { return false; }
  },
  readFile: (p) => Promise.resolve(vscode.workspace.fs.readFile(vscode.Uri.file(p))),
  writeFile: (p, data) => Promise.resolve(vscode.workspace.fs.writeFile(vscode.Uri.file(p), data)),
  mkdirp: (p) => Promise.resolve(vscode.workspace.fs.createDirectory(vscode.Uri.file(p))),
  async readDir(p) {
    return (await vscode.workspace.fs.readDirectory(vscode.Uri.file(p))).map(([n]) => n);
  },
};

/** The VS Code side of one open document: a HostAdapter over a TextDocument and WebviewPanel. */
class VsCodeHost implements HostAdapter {
  readonly fs = vscodeFs;

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly document: vscode.TextDocument,
    private readonly webview: vscode.Webview,
    private readonly docDirUri: vscode.Uri,
  ) {}

  get filePath(): string { return this.document.uri.fsPath; }
  get isFile(): boolean { return this.document.uri.scheme.startsWith('file'); }
  workspaceRoot(): string | undefined {
    return vscode.workspace.getWorkspaceFolder(this.document.uri)?.uri.fsPath;
  }
  workspaceName(): string | null {
    return vscode.workspace.getWorkspaceFolder(this.document.uri)?.name ?? null;
  }
  displayPath(): string { return vscode.workspace.asRelativePath(this.document.uri); }
  mediaBaseUri(): string {
    return this.webview.asWebviewUri(this.docDirUri).toString().replace(/\/?$/, '/');
  }

  getText(): string { return this.document.getText(); }
  isDirty(): boolean { return this.document.isDirty; }
  async applyText(markdown: string): Promise<void> {
    const edit = new vscode.WorkspaceEdit();
    edit.replace(this.document.uri, new vscode.Range(0, 0, this.document.lineCount, 0), markdown);
    await vscode.workspace.applyEdit(edit);
  }
  save(): Promise<boolean> { return Promise.resolve(this.document.save()); }

  post(message: Record<string, unknown>): void { void this.webview.postMessage(message); }

  getSettings(): Record<SettingKey, unknown> {
    const cfg = vscode.workspace.getConfiguration('mdEditorPlus');
    const out = {} as Record<SettingKey, unknown>;
    for (const k of SETTING_KEYS) out[k] = cfg.get(k, DEFAULT_SETTINGS[k]);
    return out;
  }
  async updateSetting(key: SettingKey, value: unknown): Promise<void> {
    await vscode.workspace.getConfiguration('mdEditorPlus').update(key, value, vscode.ConfigurationTarget.Global);
  }
  async resetSetting(key: SettingKey): Promise<void> {
    const cfg = vscode.workspace.getConfiguration('mdEditorPlus');
    // Clear at all scopes so the package.json defaults take over.
    for (const target of [
      vscode.ConfigurationTarget.Global,
      vscode.ConfigurationTarget.Workspace,
      vscode.ConfigurationTarget.WorkspaceFolder,
    ]) {
      await cfg.update(key, undefined, target).then(() => {}, () => {});
    }
  }

  async info(text: string): Promise<void> { await vscode.window.showInformationMessage(text); }
  async infoWithAction(text: string, action: string): Promise<boolean> {
    return (await vscode.window.showInformationMessage(text, action)) === action;
  }
  async error(text: string): Promise<void> { await vscode.window.showErrorMessage(text); }
  async confirmReplace(text: string): Promise<boolean> {
    const overwrite = 'Overwrite';
    return (await vscode.window.showWarningMessage(text, { modal: true }, overwrite)) === overwrite;
  }

  readClipboard(): Promise<string> { return Promise.resolve(vscode.env.clipboard.readText()); }
  writeClipboard(text: string): Promise<void> { return Promise.resolve(vscode.env.clipboard.writeText(text)); }
  async revealInFileManager(p: string): Promise<void> {
    await vscode.commands.executeCommand('revealFileInOS', vscode.Uri.file(p));
  }
  async openUrl(url: string): Promise<void> { await vscode.env.openExternal(vscode.Uri.parse(url)); }
  async openFile(p: string): Promise<void> {
    await vscode.commands.executeCommand('vscode.open', vscode.Uri.file(p));
  }
  async openWithSystem(p: string): Promise<void> { await vscode.env.openExternal(vscode.Uri.file(p)); }
  async openMarkdown(p: string): Promise<void> {
    await vscode.commands.executeCommand('vscode.openWith', vscode.Uri.file(p), MdEditorPlusProvider.viewType);
  }
  async openInTextEditor(): Promise<void> {
    await vscode.commands.executeCommand('vscode.openWith', this.document.uri, 'default');
  }

  async pickMarkdownFile(): Promise<string | undefined> {
    const exts = MARKDOWN_EXTENSIONS.map((e) => e.replace(/^\./, ''));
    const files = await vscode.workspace.findFiles(
      `**/*.{${exts.join(',')}}`,
      '{**/node_modules/**,**/.git/**,**/dist/**}',
    );
    const BROWSE = '$(folder-opened) Browse on disk…';
    type Item = vscode.QuickPickItem & { uri?: vscode.Uri };
    const items: Item[] = [
      { label: BROWSE, alwaysShow: true },
      ...files
        .slice()
        .sort((a, b) => a.fsPath.localeCompare(b.fsPath))
        .map((uri) => ({
          label: path.basename(uri.fsPath),
          detail: vscode.workspace.asRelativePath(uri),
          uri,
        })),
    ];
    const pick = await vscode.window.showQuickPick(items, {
      title: 'Open Markdown File',
      placeHolder: 'Pick a markdown file, or browse on disk…',
      matchOnDetail: true,
    });
    if (!pick) return undefined;
    if (pick.uri) return pick.uri.fsPath;
    const chosen = await vscode.window.showOpenDialog({
      canSelectFiles: true,
      canSelectFolders: false,
      canSelectMany: false,
      filters: { Markdown: exts },
      title: 'Open Markdown File',
      openLabel: 'Open',
    });
    return chosen?.[0]?.fsPath;
  }

  async pickImageFile(): Promise<string | undefined> {
    const ws = vscode.workspace.getWorkspaceFolder(this.document.uri);
    const picked = await vscode.window.showOpenDialog({
      canSelectFiles: true,
      canSelectFolders: false,
      canSelectMany: false,
      defaultUri: ws?.uri ?? this.docDirUri,
      filters: { Images: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'avif', 'ico'] },
      title: 'Pick an image from your project',
      openLabel: 'Insert image',
    });
    return picked?.[0]?.fsPath;
  }

  async chooseSavePath(o: SaveDialogOptions): Promise<string | undefined> {
    const target = await vscode.window.showSaveDialog({
      defaultUri: vscode.Uri.file(o.defaultPath),
      filters: { [o.filterName]: o.extensions },
      saveLabel: o.label,
      title: o.title,
    });
    return target?.fsPath;
  }

  resolveDiffBase(snapshot: string): Promise<DiffBase> {
    return resolveBaseForDocument(this.document, snapshot);
  }
  openFullDiff(
    msg: { baseContent?: string; baseLabel?: string; currentMarkdown?: string },
    snapshot: string,
  ): Promise<void> {
    return openFullDiff(this.context, this.document, msg, snapshot);
  }
}

export class MdEditorPlusProvider implements vscode.CustomTextEditorProvider {
  static readonly viewType = 'md-editor-plus.editor';

  constructor(
    private readonly _extensionUri: vscode.Uri,
    private readonly _context: vscode.ExtensionContext,
  ) {}

  public static register(context: vscode.ExtensionContext): vscode.Disposable {
    const provider = new MdEditorPlusProvider(context.extensionUri, context);
    return vscode.window.registerCustomEditorProvider(
      MdEditorPlusProvider.viewType,
      provider,
      {
        webviewOptions: { retainContextWhenHidden: true },
        supportsMultipleEditorsPerDocument: false,
      }
    );
  }

  async resolveCustomTextEditor(
    document: vscode.TextDocument,
    webviewPanel: vscode.WebviewPanel,
    _token: vscode.CancellationToken
  ): Promise<void> {
    const docDir = vscode.Uri.joinPath(document.uri, '..');
    const wsFolder = vscode.workspace.getWorkspaceFolder(document.uri);
    const localResourceRoots: vscode.Uri[] = [
      vscode.Uri.joinPath(this._extensionUri, 'dist'),
      docDir,
    ];
    if (wsFolder) localResourceRoots.push(wsFolder.uri);

    webviewPanel.webview.options = { enableScripts: true, localResourceRoots };
    webviewPanel.webview.html = this._getHtml(webviewPanel.webview, document);

    const host = new VsCodeHost(this._context, document, webviewPanel.webview, docDir);
    const session = new DocumentSession(host);
    const key = document.uri.toString();

    const onDocChange = vscode.workspace.onDidChangeTextDocument((e) => {
      if (e.document.uri.toString() === key) session.documentChanged();
    });
    const onDocSave = vscode.workspace.onDidSaveTextDocument((doc) => {
      if (doc.uri.toString() === key) session.documentSaved();
    });
    const onMessage = webviewPanel.webview.onDidReceiveMessage((msg) => {
      void session.handleMessage(msg);
    });

    webviewPanel.onDidDispose(() => {
      onDocChange.dispose();
      onDocSave.dispose();
      onMessage.dispose();
      session.dispose();
    });

    // 'init' is sent in response to the webview's 'ready' handshake (handled by the
    // session), not here, so it can't arrive before the webview is listening.
  }

  private _getHtml(webview: vscode.Webview, document: vscode.TextDocument): string {
    const scriptUri = webview.asWebviewUri(vscode.Uri.joinPath(this._extensionUri, 'dist', 'webview.js'));
    const nonce = makeNonce();
    return renderEditorHtml({
      fileName: document.uri.path.split('/').pop() ?? 'untitled.md',
      scriptSrc: scriptUri.toString(),
      nonce,
      csp: `default-src 'none';
             style-src ${webview.cspSource} 'unsafe-inline';
             script-src 'nonce-${nonce}';
             img-src ${webview.cspSource} data: https:;`,
    });
  }
}
