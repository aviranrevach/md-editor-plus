import * as fs from 'fs';
import * as http from 'http';
import * as path from 'path';
import { randomBytes, randomUUID, timingSafeEqual } from 'crypto';
import type { AddressInfo } from 'net';
import { isMarkdownPath } from '../openPath';
import type { DiffBase } from '../diffBase';
import { makeNonce, renderEditorHtml, escapeHtml } from '../host/editorHtml';
import { DocumentSession } from '../host/session';
import { CompanionDocument } from './document';
import type { SessionDocument } from './sessionDocument';
import { CompanionHost, type CompanionContext } from './host';
import { SettingsStore } from './settingsStore';
import { isInside, urlPathToFs } from './paths';
import { renderShim } from './shim';

const MAX_BODY = 128 * 1024 * 1024;   // base64 images and exported HTML can be large
const SESSION_GRACE_MS = 60_000;      // a page that never connects its event stream is dropped after this
const IDLE_EXIT_MS = 45_000;          // the server exits this long after its last window closes

const MIME: Record<string, string> = {
  '.js': 'text/javascript; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.svg': 'image/svg+xml', '.bmp': 'image/bmp', '.avif': 'image/avif',
  '.ico': 'image/x-icon', '.pdf': 'application/pdf', '.mp4': 'video/mp4', '.webm': 'video/webm',
};

interface Session {
  id: string;
  doc: SessionDocument;
  /** False when the document belongs to someone else (the language server) and must outlive the page. */
  ownsDoc: boolean;
  host: CompanionHost;
  core: DocumentSession;
  stream: http.ServerResponse | null;
  everConnected: boolean;
  dropTimer: ReturnType<typeof setTimeout> | null;
  detach: () => void;
}

interface DiffPage { title: string; base: DiffBase; current: string }

export interface ServerOptions {
  /** Folder holding webview.js and diffPane.js. */
  distDir: string;
  settingsFile: string;
  editorCommand: string;
  /** Launch a window on a URL. Injected so tests and --print-url can skip the browser. */
  openUrl: (url: string) => Promise<void>;
  /** Called when the server has been idle with no windows. */
  onIdle?: () => void;
  idleExitMs?: number;
  /** A live document for a file (a Zed buffer), if there is one; otherwise the file on disk is used. */
  lookupDocument?: (file: string) => SessionDocument | undefined;
}

export interface RunningServer {
  port: number;
  token: string;
  origin: string;
  /** URL of the editor page for a Markdown file. */
  editUrl(file: string): string;
  sessionCount(): number;
  close(): Promise<void>;
}

function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

function send(res: http.ServerResponse, status: number, body: string | Buffer, type = 'text/plain; charset=utf-8', extra: Record<string, string> = {}): void {
  res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...extra });
  res.end(body);
}

function readBody(req: http.IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY) { reject(new Error('body too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

export async function startServer(opts: ServerOptions, listenPort = 0): Promise<RunningServer> {
  const token = randomBytes(24).toString('hex');
  const settings = new SettingsStore(opts.settingsFile);
  const documents = new Map<string, CompanionDocument>();
  const sessions = new Map<string, Session>();
  const diffs = new Map<string, DiffPage>();
  let idleTimer: ReturnType<typeof setTimeout> | null = null;
  let origin = '';
  let port = 0;

  const ctx = (): CompanionContext => ({
    origin,
    token,
    settings,
    editorCommand: opts.editorCommand,
    openWindow: (file) => opts.openUrl(editUrl(file)),
    openDiffWindow: async (title, base, current) => {
      const id = randomUUID();
      diffs.set(id, { title, base, current });
      await opts.openUrl(`${origin}/${token}/diff/${id}`);
    },
  });

  const editUrl = (file: string): string =>
    `${origin}/${token}/edit?file=${encodeURIComponent(path.resolve(file))}`;

  const armIdle = (): void => {
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = null;
    if (sessions.size === 0 && diffs.size === 0 && opts.onIdle) {
      idleTimer = setTimeout(() => { if (sessions.size === 0) opts.onIdle?.(); }, opts.idleExitMs ?? IDLE_EXIT_MS);
      idleTimer.unref();
    }
  };

  const openDocument = (file: string): CompanionDocument => {
    let doc = documents.get(file);
    if (!doc) { doc = CompanionDocument.open(file); documents.set(file, doc); }
    doc.refs += 1;
    return doc;
  };

  const releaseDocument = (doc: CompanionDocument): void => {
    doc.refs -= 1;
    if (doc.refs <= 0) { doc.close(); documents.delete(doc.filePath); }
  };

  const endSession = (s: Session): void => {
    if (!sessions.delete(s.id)) return;
    if (s.dropTimer) clearTimeout(s.dropTimer);
    s.detach();
    s.core.dispose();          // flushes an unsaved edit
    s.host.dispose();
    try { s.stream?.end(); } catch { /* already closed */ }
    if (s.ownsDoc) releaseDocument(s.doc as CompanionDocument);
    armIdle();
  };

  const createSession = (file: string): Session => {
    const live = opts.lookupDocument?.(file);
    const doc: SessionDocument = live ?? openDocument(file);
    const host = new CompanionHost(doc, ctx());
    const core = new DocumentSession(host);
    const onChange = (): void => core.documentChanged();
    const onSaved = (): void => core.documentSaved();
    doc.on('change', onChange);
    doc.on('saved', onSaved);
    const s: Session = {
      id: randomUUID(), doc, ownsDoc: !live, host, core, stream: null, everConnected: false, dropTimer: null,
      detach: () => { doc.off('change', onChange); doc.off('saved', onSaved); },
    };
    s.dropTimer = setTimeout(() => { if (!s.everConnected) endSession(s); }, SESSION_GRACE_MS);
    s.dropTimer.unref();
    sessions.set(s.id, s);
    if (idleTimer) { clearTimeout(idleTimer); idleTimer = null; }
    return s;
  };

  const connectStream = (s: Session, res: http.ServerResponse): void => {
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-store',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    });
    res.write(': connected\n\n');
    s.stream?.end();          // a reload replaces the previous stream
    s.stream = res;
    s.everConnected = true;
    if (s.dropTimer) { clearTimeout(s.dropTimer); s.dropTimer = null; }
    s.host.attachSink((m) => { res.write(`data: ${JSON.stringify(m)}\n\n`); });
    const keepAlive = setInterval(() => { try { res.write(': ping\n\n'); } catch { /* closed */ } }, 20000);
    res.on('close', () => {
      clearInterval(keepAlive);
      if (s.stream !== res || !sessions.has(s.id)) return;  // replaced by a reload, or already ended
      s.stream = null;
      s.host.attachSink(null);
      // Give a reload a moment to reconnect before tearing the session down.
      s.dropTimer = setTimeout(() => endSession(s), 5000);
      s.dropTimer.unref();
    });
  };

  const csp = (): string =>
    `default-src 'none'; style-src 'self' 'unsafe-inline'; script-src 'self'; img-src 'self' data: https:; font-src 'self' data:; connect-src 'self'`;

  const pageHeaders = { 'content-security-policy': csp(), 'referrer-policy': 'no-referrer' };

  const serveFile = async (res: http.ServerResponse, urlPath: string): Promise<void> => {
    const abs = urlPathToFs(urlPath);
    if (!abs || !path.isAbsolute(abs)) { send(res, 400, 'bad path'); return; }
    let real: string;
    try { real = fs.realpathSync(abs); } catch { send(res, 404, 'not found'); return; }
    const allowed = [...sessions.values()].some((s) => s.host.allowedRoots().some((r) => isInside(r, real)));
    if (!allowed) { send(res, 403, 'outside the open project'); return; }
    const type = MIME[path.extname(real).toLowerCase()];
    if (!type) { send(res, 415, 'unsupported file type'); return; }
    try {
      const data = await fs.promises.readFile(real);
      // sandbox: an SVG opened directly cannot run script.
      send(res, 200, data, type, { 'content-security-policy': 'sandbox' });
    } catch { send(res, 404, 'not found'); }
  };

  const handle = async (req: http.IncomingMessage, res: http.ServerResponse): Promise<void> => {
    // DNS-rebinding guard: only our own loopback origin may talk to us.
    const hostHeader = (req.headers.host ?? '').toLowerCase();
    if (hostHeader !== `127.0.0.1:${port}` && hostHeader !== `localhost:${port}`) { send(res, 403, 'forbidden'); return; }
    const url = new URL(req.url ?? '/', origin);
    const parts = url.pathname.split('/').filter(Boolean);
    if (parts.length === 0 || !safeEqual(parts[0], token)) { send(res, 404, 'not found'); return; }
    const route = parts.slice(1);
    const method = req.method ?? 'GET';

    if (method === 'GET' && route[0] === 'ping') { send(res, 200, JSON.stringify({ app: 'md-editor-plus-zed', pid: process.pid }), 'application/json'); return; }

    if (method === 'GET' && route[0] === 'dist' && route.length === 2 && /^(webview|diffPane)\.js$/.test(route[1])) {
      try { send(res, 200, await fs.promises.readFile(path.join(opts.distDir, route[1])), MIME['.js']); }
      catch { send(res, 404, 'bundle not built: run npm run compile'); }
      return;
    }

    if (method === 'GET' && route[0] === 'edit') {
      const file = url.searchParams.get('file') ?? '';
      if (!path.isAbsolute(file) || !isMarkdownPath(file)) { send(res, 400, 'file must be an absolute path to a Markdown file'); return; }
      let s: Session;
      try { s = createSession(file); }
      catch (err) { send(res, 500, `cannot open ${file}: ${(err as Error).message}`); return; }
      const base = `/${token}/s/${s.id}`;
      const html = renderEditorHtml({
        fileName: path.basename(file),
        scriptSrc: `/${token}/dist/webview.js`,
        nonce: makeNonce(),
        csp: csp(),
        beforeBundle: `<script src="${base}/shim.js"></script>`,
      }).replace('<title>MD Editor Plus</title>', `<title>${escapeHtml(path.basename(file))} — MD Editor Plus</title>`);
      send(res, 200, html, 'text/html; charset=utf-8', pageHeaders);
      return;
    }

    if (method === 'GET' && route[0] === 'diff' && route[1] && route.length === 2) {
      if (!diffs.has(route[1])) { send(res, 404, 'not found'); return; }
      send(res, 200, renderDiffHtml(diffs.get(route[1])!.title, `/${token}/dist/diffPane.js`, `/${token}/diff/${route[1]}/shim.js`), 'text/html; charset=utf-8', pageHeaders);
      return;
    }
    if (method === 'GET' && route[0] === 'diff' && route[1] && route[2] === 'shim.js') {
      const page = diffs.get(route[1]);
      if (!page) { send(res, 404, 'not found'); return; }
      send(res, 200, renderDiffShim(page), MIME['.js']);
      return;
    }

    if (route[0] === 'fs' && method === 'GET') {
      await serveFile(res, '/' + parts.slice(2).join('/'));
      return;
    }

    if (route[0] === 's' && route[1]) {
      const s = sessions.get(route[1]);
      if (!s) { send(res, 404, 'unknown session'); return; }
      if (method === 'GET' && route[2] === 'shim.js') {
        send(res, 200, renderShim({ base: `/${token}/s/${s.id}`, editorName: editorName(opts.editorCommand) }), MIME['.js']);
        return;
      }
      if (method === 'GET' && route[2] === 'events') { connectStream(s, res); return; }
      if (method === 'POST' && route[2] === 'msg') {
        const origin_ = req.headers.origin;
        if (origin_ && origin_ !== origin) { send(res, 403, 'forbidden'); return; }
        let msg: unknown;
        try { msg = JSON.parse(await readBody(req)); } catch { send(res, 400, 'bad json'); return; }
        if (!msg || typeof msg !== 'object' || typeof (msg as { type?: unknown }).type !== 'string') { send(res, 400, 'bad message'); return; }
        const m = msg as { type: string; id?: string; value?: unknown };
        if (m.type === 'hostReply') { if (typeof m.id === 'string') s.host.reply(m.id, m.value); send(res, 204, ''); return; }
        // Reply before the (possibly long) handler finishes; replies travel over the event stream.
        send(res, 204, '');
        try { await s.core.handleMessage(m as { type: string }); }
        catch (err) { console.error('[md-editor-plus] handler failed', m.type, err); }
        return;
      }
    }

    send(res, 404, 'not found');
  };

  const server = http.createServer((req, res) => {
    handle(req, res).catch((err) => {
      console.error('[md-editor-plus] request failed', err);
      if (!res.headersSent) send(res, 500, 'internal error'); else res.end();
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(listenPort, '127.0.0.1', () => resolve());
  });
  port = (server.address() as AddressInfo).port;
  origin = `http://127.0.0.1:${port}`;
  armIdle();

  return {
    port, token, origin, editUrl,
    sessionCount: () => sessions.size,
    close: async () => {
      for (const s of [...sessions.values()]) endSession(s);
      if (idleTimer) clearTimeout(idleTimer);
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

function editorName(command: string): string {
  const name = path.basename(command.split(/\s+/)[0] || 'editor');
  return name.charAt(0).toUpperCase() + name.slice(1);
}

function renderDiffHtml(title: string, scriptSrc: string, shimSrc: string): string {
  return `<!DOCTYPE html>
<html lang="en"><head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${escapeHtml(title)}</title>
</head><body>
  <div id="diff-rail"></div>
  <div id="diff-panes">
    <div class="diff-pane">
      <div class="diff-pane-hd"><span id="diff-left-label">Base</span></div>
      <div id="diff-left" class="diff-pane-body"></div>
    </div>
    <div class="diff-pane">
      <div class="diff-pane-hd">Current</div>
      <div id="diff-right" class="diff-pane-body"></div>
    </div>
  </div>
  <script src="${shimSrc}"></script>
  <script src="${scriptSrc}"></script>
</body></html>`;
}

/** The diff page has no live host: answer its "ready" with the two sides directly. */
function renderDiffShim(page: DiffPage): string {
  const init = JSON.stringify({ type: 'init', base: page.base.content, baseLabel: page.base.label, current: page.current });
  return `(function () {
  window.acquireVsCodeApi = function () {
    return { postMessage: function (m) { if (m && m.type === 'ready') window.postMessage(${init.replace(/</g, '\\u003c')}, window.location.origin); } };
  };
  var dark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)');
  document.addEventListener('DOMContentLoaded', function () { document.body.classList.toggle('vscode-dark', !!(dark && dark.matches)); });
})();
`;
}
