import * as path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import { isMarkdownPath } from '../openPath';
import { LspDocument } from './lspDocument';
import type { JsonRpcMessage } from './lspProtocol';
import { startServer, type RunningServer } from './server';
import type { SessionDocument } from './sessionDocument';
import type { TextEdit } from './textDiff';

export const OPEN_COMMAND = 'md-editor-plus.open';
export const OPEN_TITLE = 'Open in MD Editor Plus';
export const OPEN_KIND = 'source.mdEditorPlus.open';

const REQUEST_TIMEOUT_MS = 10_000;

export interface LspServerOptions {
  /** Write one message to the client (Zed). */
  send(message: JsonRpcMessage): void;
  distDir: string;
  settingsFile: string;
  editorCommand: string;
  /** Open a URL in an app window of our own. Used when Zed cannot show documents. */
  openWindow(url: string): Promise<void>;
  /** Called on the `exit` notification. */
  exit(code: number): void;
  /** Document change debounce, passed to LspDocument. */
  debounceMs?: number;
  syncWaitMs?: number;
  requestTimeoutMs?: number;
}

interface ClientCapabilities {
  workspace?: { applyEdit?: boolean };
  window?: { showDocument?: { support?: boolean } };
}

interface InitOptions {
  /** "showDocument" (default): Zed opens the editor URL. "appWindow": we open an app window. */
  openMode?: string;
}

type Pending = { resolve: (value: unknown) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> };

function log(text: string): void {
  process.stderr.write(`[md-editor-plus lsp] ${text}\n`);
}

/**
 * The companion host as a Markdown language server, for Zed's extension.
 *
 * It does three things: it keeps a copy of every open Markdown buffer (full-text sync),
 * it offers the code action "Open in MD Editor Plus", and it serves the editor over the
 * usual loopback HTTP host, using those buffers instead of files on disk. Edits made in the
 * editor go back to Zed as workspace/applyEdit text edits.
 *
 * Transport-agnostic: feed it messages with handleMessage(), it writes through options.send.
 */
export class LspServer {
  private readonly docs = new Map<string, LspDocument>();
  private readonly pending = new Map<number | string, Pending>();
  private nextId = 1;
  private capabilities: ClientCapabilities = {};
  private initOptions: InitOptions = {};
  private shutdownRequested = false;
  private host: Promise<RunningServer> | null = null;

  constructor(private readonly options: LspServerOptions) {}

  // ---- incoming messages ----

  handleMessage(message: JsonRpcMessage): void {
    if (message.method === undefined) {
      this.handleResponse(message);
      return;
    }
    const { method, id } = message;
    if (id !== undefined && id !== null) {
      this.handleRequest(method, message.params, id);
    } else {
      this.handleNotification(method, message.params);
    }
  }

  private handleResponse(message: JsonRpcMessage): void {
    if (message.id === undefined || message.id === null) return;
    const p = this.pending.get(message.id);
    if (!p) return;
    clearTimeout(p.timer);
    this.pending.delete(message.id);
    if (message.error) p.reject(new Error(message.error.message));
    else p.resolve(message.result);
  }

  private handleRequest(method: string, params: unknown, id: number | string): void {
    const reply = (result: unknown): void => this.options.send({ id, result });
    const fail = (code: number, text: string): void => this.options.send({ id, error: { code, message: text } });
    switch (method) {
      case 'initialize':
        reply(this.initialize(params));
        return;
      case 'shutdown':
        this.shutdownRequested = true;
        reply(null);
        return;
      case 'textDocument/codeAction':
        reply(this.codeActions(params));
        return;
      case 'workspace/executeCommand':
        this.executeCommand(params).then(() => reply(null), (err: Error) => fail(-32603, err.message));
        return;
      default:
        fail(-32601, `method not supported: ${method}`);
    }
  }

  private handleNotification(method: string, params: unknown): void {
    switch (method) {
      case 'textDocument/didOpen': this.didOpen(params); return;
      case 'textDocument/didChange': this.didChange(params); return;
      case 'textDocument/didSave': this.didSave(params); return;
      case 'textDocument/didClose': this.didClose(params); return;
      case 'exit':
        void this.dispose().then(() => this.options.exit(this.shutdownRequested ? 0 : 1));
        return;
      default:
        // initialized, workspace/didChangeConfiguration, $/cancelRequest ...: nothing to do.
    }
  }

  // ---- lifecycle ----

  private initialize(params: unknown): unknown {
    const p = (params ?? {}) as { capabilities?: ClientCapabilities; initializationOptions?: InitOptions };
    this.capabilities = p.capabilities ?? {};
    this.initOptions = p.initializationOptions && typeof p.initializationOptions === 'object' ? p.initializationOptions : {};
    return {
      capabilities: {
        // Full text on every change: the simplest sync that lets us keep an exact copy.
        textDocumentSync: { openClose: true, change: 1, save: { includeText: false } },
        codeActionProvider: { codeActionKinds: [OPEN_KIND] },
        executeCommandProvider: { commands: [OPEN_COMMAND] },
      },
      serverInfo: { name: 'md-editor-plus-lsp' },
    };
  }

  async dispose(): Promise<void> {
    for (const p of this.pending.values()) { clearTimeout(p.timer); p.reject(new Error('server closed')); }
    this.pending.clear();
    for (const d of this.docs.values()) d.close();
    this.docs.clear();
    const host = this.host;
    this.host = null;
    if (host) await (await host.catch(() => null))?.close();
  }

  // ---- document sync ----

  private filePathOf(uri: string): string | null {
    if (!uri.startsWith('file:')) return null;
    try {
      const file = fileURLToPath(uri);
      return isMarkdownPath(file) ? file : null;
    } catch { return null; }
  }

  private didOpen(params: unknown): void {
    const td = (params as { textDocument?: { uri?: string; text?: string; version?: number } })?.textDocument;
    if (!td?.uri || typeof td.text !== 'string') return;
    const file = this.filePathOf(td.uri);
    if (!file) return;
    this.docs.get(td.uri)?.close();
    this.docs.set(td.uri, new LspDocument(td.uri, file, td.text, td.version ?? 0, {
      applyEdit: (uri, version, edits) => this.applyEdit(uri, version, edits),
    }, { debounceMs: this.options.debounceMs, syncWaitMs: this.options.syncWaitMs }));
  }

  private didChange(params: unknown): void {
    const p = params as { textDocument?: { uri?: string; version?: number }; contentChanges?: Array<{ text?: string; range?: unknown }> };
    const doc = p?.textDocument?.uri ? this.docs.get(p.textDocument.uri) : undefined;
    if (!doc || !p.contentChanges?.length) return;
    // We asked for full-text sync, so the last change holds the whole document.
    const last = p.contentChanges[p.contentChanges.length - 1];
    if (typeof last.text !== 'string' || last.range !== undefined) { log('ignoring a ranged change; full-text sync was requested'); return; }
    doc.setText(last.text, p.textDocument?.version ?? 0);
  }

  private didSave(params: unknown): void {
    const uri = (params as { textDocument?: { uri?: string } })?.textDocument?.uri;
    if (uri) this.docs.get(uri)?.markSaved();
  }

  private didClose(params: unknown): void {
    const uri = (params as { textDocument?: { uri?: string } })?.textDocument?.uri;
    const doc = uri ? this.docs.get(uri) : undefined;
    if (!uri || !doc) return;
    this.docs.delete(uri);
    // Open editor windows keep working: the document now follows the file on disk.
    doc.closeBuffer();
  }

  /** The live buffer for a file, if Zed has it open. Used by the editor host. */
  lookupDocument = (file: string): SessionDocument | undefined => {
    const wanted = path.resolve(file);
    for (const doc of this.docs.values()) if (path.resolve(doc.filePath) === wanted) return doc;
    return undefined;
  };

  // ---- code action and command ----

  private codeActions(params: unknown): unknown[] {
    const p = params as { textDocument?: { uri?: string }; context?: { only?: string[] } };
    const uri = p?.textDocument?.uri;
    if (!uri || !this.filePathOf(uri)) return [];
    const only = p.context?.only;
    if (only && !only.some((k) => OPEN_KIND === k || OPEN_KIND.startsWith(`${k}.`))) return [];
    return [{
      title: OPEN_TITLE,
      kind: OPEN_KIND,
      command: { title: OPEN_TITLE, command: OPEN_COMMAND, arguments: [uri] },
    }];
  }

  private async executeCommand(params: unknown): Promise<void> {
    const p = params as { command?: string; arguments?: unknown[] };
    if (p?.command !== OPEN_COMMAND) throw new Error(`unknown command ${String(p?.command)}`);
    const uri = p.arguments?.[0];
    const file = typeof uri === 'string' ? this.filePathOf(uri) : null;
    if (!file) throw new Error('MD Editor Plus opens Markdown files only');
    const host = await this.ensureHost();
    await this.openEditor(host.editUrl(file));
  }

  /** Show the editor page: Zed opens the URL (window/showDocument, external), or we open an app window. */
  private async openEditor(url: string): Promise<void> {
    const zedCanShow = this.capabilities.window?.showDocument?.support === true;
    if (this.initOptions.openMode !== 'appWindow' && zedCanShow) {
      try {
        const result = await this.request('window/showDocument', { uri: url, external: true, takeFocus: true }) as { success?: boolean } | null;
        if (result?.success !== false) return;
      } catch (err) {
        log(`window/showDocument failed: ${(err as Error).message}`);
      }
    }
    await this.options.openWindow(url);
  }

  private ensureHost(): Promise<RunningServer> {
    if (!this.host) {
      this.host = startServer({
        distDir: this.options.distDir,
        settingsFile: this.options.settingsFile,
        editorCommand: this.options.editorCommand,
        openUrl: (url) => this.openEditor(url),
        lookupDocument: this.lookupDocument,
      });
      this.host.catch(() => { this.host = null; });
    }
    return this.host;
  }

  // ---- requests to Zed ----

  private request(method: string, params: unknown): Promise<unknown> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`${method} timed out`));
      }, this.options.requestTimeoutMs ?? REQUEST_TIMEOUT_MS);
      timer.unref();
      this.pending.set(id, { resolve, reject, timer });
      this.options.send({ id, method, params });
    });
  }

  /** workspace/applyEdit, as a versioned documentChanges edit so Zed rebases it if the user kept typing. */
  private async applyEdit(uri: string, version: number, edits: TextEdit[]): Promise<boolean> {
    if (this.capabilities.workspace?.applyEdit === false) return false;
    const result = await this.request('workspace/applyEdit', {
      label: 'MD Editor Plus',
      edit: { documentChanges: [{ textDocument: { uri, version }, edits }] },
    }) as { applied?: boolean } | null;
    return result?.applied === true;
  }
}

export function fileUri(file: string): string { return pathToFileURL(file).toString(); }
