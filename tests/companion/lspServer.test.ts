import * as fs from 'fs';
import * as http from 'http';
import * as os from 'os';
import * as path from 'path';
import { pathToFileURL } from 'url';
import { LspServer, OPEN_COMMAND, OPEN_TITLE } from '../../src/companion/lspServer';
import type { JsonRpcMessage } from '../../src/companion/lspProtocol';
import { applyTextEdits, type TextEdit } from '../../src/companion/textDiff';

let tmp: string;
let proj: string;
let file: string;
let uri: string;
let sent: JsonRpcMessage[];
let windows: string[];
let lsp: LspServer;
let nextClientId = 100;

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until<T>(fn: () => T | undefined, ms = 3000): Promise<T> {
  const t0 = Date.now();
  for (;;) {
    const v = fn();
    if (v !== undefined) return v;
    if (Date.now() - t0 > ms) throw new Error('timed out');
    await wait(15);
  }
}

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mdep-lsp-'));
  proj = path.join(tmp, 'proj');
  fs.mkdirSync(path.join(proj, '.git'), { recursive: true });
  file = path.join(proj, 'note.md');
  fs.writeFileSync(file, '# On disk\n');
  uri = pathToFileURL(file).toString();
  sent = [];
  windows = [];
  lsp = new LspServer({
    send: (m) => { sent.push(m); },
    distDir: path.join(tmp, 'dist'),
    settingsFile: path.join(tmp, 'settings.json'),
    editorCommand: 'zed',
    openWindow: async (u) => { windows.push(u); },
    exit: () => { /* tests do not exit */ },
    debounceMs: 0,
    syncWaitMs: 20,
    requestTimeoutMs: 2000,
  });
});
afterEach(async () => { await lsp.dispose(); fs.rmSync(tmp, { recursive: true, force: true }); });

function initialize(capabilities: Record<string, unknown> = { workspace: { applyEdit: true }, window: { showDocument: { support: true } } }, initializationOptions?: unknown) {
  lsp.handleMessage({ id: 1, method: 'initialize', params: { capabilities, initializationOptions } });
  lsp.handleMessage({ method: 'initialized', params: {} });
}
const open = (text: string, version = 1) =>
  lsp.handleMessage({ method: 'textDocument/didOpen', params: { textDocument: { uri, languageId: 'markdown', version, text } } });
const change = (text: string, version: number) =>
  lsp.handleMessage({ method: 'textDocument/didChange', params: { textDocument: { uri, version }, contentChanges: [{ text }] } });
const requestsOf = (method: string) => sent.filter((m) => m.method === method);
const respond = (id: number | string | null | undefined, result: unknown) => lsp.handleMessage({ id: id as number, result });

async function pageFor(editUrl: string) {
  const html = await new Promise<string>((resolve, reject) => {
    http.get(editUrl, (res) => { let b = ''; res.on('data', (c) => { b += c; }); res.on('end', () => resolve(b)); }).on('error', reject);
  });
  const sid = /\/s\/([0-9a-f-]{36})\/shim\.js/.exec(html)![1];
  const base = `${new URL(editUrl).origin}/${editUrl.split('/')[3]}/s/${sid}`;
  const events: Array<Record<string, any>> = [];
  const req = http.get(`${base}/events`, (res) => {
    let buf = '';
    res.on('data', (c) => {
      buf += c;
      for (let i; (i = buf.indexOf('\n\n')) >= 0;) {
        const block = buf.slice(0, i); buf = buf.slice(i + 2);
        if (block.startsWith('data: ')) events.push(JSON.parse(block.slice(6)));
      }
    });
  });
  req.on('error', () => { /* closed */ });
  const post = (json: unknown) => new Promise<void>((resolve, reject) => {
    const r = http.request(`${base}/msg`, { method: 'POST', headers: { 'content-type': 'application/json' } }, (res) => { res.resume(); res.on('end', () => resolve()); });
    r.on('error', reject); r.end(JSON.stringify(json));
  });
  return { events, post, close: () => req.destroy(), event: (type: string) => until(() => events.find((e) => e.type === type)) };
}

/** Run the code action's command and return the URL Zed was asked to open. */
async function openEditorUrl(): Promise<string> {
  lsp.handleMessage({ id: 2, method: 'workspace/executeCommand', params: { command: OPEN_COMMAND, arguments: [uri] } });
  const show = await until(() => requestsOf('window/showDocument')[0]);
  respond(show.id, { success: true });
  await until(() => sent.find((m) => m.id === 2));
  return (show.params as { uri: string }).uri;
}

describe('LSP mode: setup and code action', () => {
  it('advertises full-text sync, the code action and the command', () => {
    initialize();
    const caps = (sent[0].result as { capabilities: any }).capabilities;
    expect(caps.textDocumentSync).toMatchObject({ openClose: true, change: 1 });
    expect(caps.codeActionProvider).toBeTruthy();
    expect(caps.executeCommandProvider.commands).toEqual([OPEN_COMMAND]);
  });

  it('offers "Open in MD Editor Plus" for a Markdown file only', () => {
    initialize();
    lsp.handleMessage({ id: 5, method: 'textDocument/codeAction', params: { textDocument: { uri }, range: {}, context: { diagnostics: [] } } });
    const actions = sent.find((m) => m.id === 5)!.result as any[];
    expect(actions).toHaveLength(1);
    expect(actions[0]).toMatchObject({ title: OPEN_TITLE, command: { command: OPEN_COMMAND, arguments: [uri] } });

    lsp.handleMessage({ id: 6, method: 'textDocument/codeAction', params: { textDocument: { uri: 'file:///x/main.rs' }, range: {}, context: { diagnostics: [] } } });
    expect(sent.find((m) => m.id === 6)!.result).toEqual([]);

    lsp.handleMessage({ id: 7, method: 'textDocument/codeAction', params: { textDocument: { uri }, range: {}, context: { diagnostics: [], only: ['quickfix'] } } });
    expect(sent.find((m) => m.id === 7)!.result).toEqual([]);
  });

  it('sends window/showDocument with external: true that points at the editor page', async () => {
    initialize();
    open('# Buffer\n');
    const url = await openEditorUrl();
    const show = requestsOf('window/showDocument')[0];
    expect(show.params).toMatchObject({ external: true, takeFocus: true });
    expect(url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/[0-9a-f]+\/edit\?file=/);
    expect(decodeURIComponent(url.split('file=')[1])).toBe(file);
    expect(windows).toEqual([]);
  });

  it('opens an app window instead when Zed cannot show documents or the user asks for it', async () => {
    initialize({ workspace: { applyEdit: true } });
    open('# Buffer\n');
    lsp.handleMessage({ id: 2, method: 'workspace/executeCommand', params: { command: OPEN_COMMAND, arguments: [uri] } });
    await until(() => sent.find((m) => m.id === 2));
    expect(requestsOf('window/showDocument')).toHaveLength(0);
    expect(windows).toHaveLength(1);
  });

  it('rejects an unknown command and a non-Markdown file', async () => {
    initialize();
    lsp.handleMessage({ id: 3, method: 'workspace/executeCommand', params: { command: 'nope', arguments: [] } });
    lsp.handleMessage({ id: 4, method: 'workspace/executeCommand', params: { command: OPEN_COMMAND, arguments: ['file:///x/a.txt'] } });
    expect((await until(() => sent.find((m) => m.id === 3))).error).toBeTruthy();
    expect((await until(() => sent.find((m) => m.id === 4))).error).toBeTruthy();
  });
});

describe('LSP mode: live buffer sync', () => {
  it('shows the Zed buffer, not the file on disk, and pushes didChange to the page', async () => {
    initialize();
    open('# Buffer, not saved\n');
    const page = await pageFor(await openEditorUrl());
    await page.post({ type: 'ready' });
    expect((await page.event('init')).markdown).toBe('# Buffer, not saved\n');

    change('# Buffer, not saved\n\nnew paragraph\n', 2);
    const upd = await page.event('update');
    expect(upd.markdown).toBe('# Buffer, not saved\n\nnew paragraph\n');
    expect(fs.readFileSync(file, 'utf8')).toBe('# On disk\n');
    page.close();
  });

  it('sends an editor edit back as a minimal, versioned workspace/applyEdit', async () => {
    initialize();
    const before = '# Title\n\nfirst line\nsecond line\nthird line\n';
    open(before, 7);
    const page = await pageFor(await openEditorUrl());
    await page.post({ type: 'ready' });
    await page.event('init');

    // The serialiser output has no final newline; the buffer's final newline must survive.
    await page.post({ type: 'edit', markdown: '# Title\n\nfirst line\nsecond line edited\nthird line' });
    const apply = await until(() => requestsOf('workspace/applyEdit')[0]);
    const change0 = (apply.params as any).edit.documentChanges[0];
    expect(change0.textDocument).toEqual({ uri, version: 7 });
    const edits: TextEdit[] = change0.edits;
    expect(edits).toEqual([{ range: { start: { line: 3, character: 11 }, end: { line: 3, character: 11 } }, newText: ' edited' }]);
    expect((apply.params as any).edit.changes).toBeUndefined();
    expect(applyTextEdits(before, edits)).toBe('# Title\n\nfirst line\nsecond line edited\nthird line\n');

    // Zed applies it and reports the new version.
    respond(apply.id, { applied: true });
    change('# Title\n\nfirst line\nsecond line edited\nthird line\n', 8);
    // The echo is not pushed back to the page as an update.
    await wait(60);
    expect(page.events.filter((e) => e.type === 'update')).toHaveLength(0);
    // Zed owns saving: no write happened.
    expect(fs.readFileSync(file, 'utf8')).toBe('# On disk\n');
    page.close();
  });

  it('computes the next edit against the buffer the first one left, with the new version', async () => {
    initialize();
    open('one\ntwo\n', 1);
    const page = await pageFor(await openEditorUrl());
    await page.post({ type: 'ready' });
    await page.event('init');

    await page.post({ type: 'edit', markdown: 'one!\ntwo' });
    await page.post({ type: 'edit', markdown: 'one!\ntwo!' });
    const first = await until(() => requestsOf('workspace/applyEdit')[0]);
    expect(requestsOf('workspace/applyEdit')).toHaveLength(1); // the second waits for the first
    respond(first.id, { applied: true });
    change('one!\ntwo\n', 2);
    const second = await until(() => requestsOf('workspace/applyEdit')[1]);
    const c = (second.params as any).edit.documentChanges[0];
    expect(c.textDocument.version).toBe(2);
    expect(applyTextEdits('one!\ntwo\n', c.edits)).toBe('one!\ntwo!\n');
    respond(second.id, { applied: true });
    page.close();
  });

  it('restores the page from the Zed buffer when Zed refuses the edit', async () => {
    initialize();
    open('keep me\n', 1);
    const page = await pageFor(await openEditorUrl());
    await page.post({ type: 'ready' });
    await page.event('init');
    await page.post({ type: 'edit', markdown: 'changed' });
    const apply = await until(() => requestsOf('workspace/applyEdit')[0]);
    respond(apply.id, { applied: false });
    const upd = await page.event('update');
    expect(upd.markdown).toBe('keep me\n');
    page.close();
  });

  it('follows the file on disk after Zed closes the buffer', async () => {
    initialize();
    open('# Unsaved in Zed\n', 1);
    const page = await pageFor(await openEditorUrl());
    await page.post({ type: 'ready' });
    await page.event('init');

    lsp.handleMessage({ method: 'textDocument/didClose', params: { textDocument: { uri } } });
    const upd = await page.event('update');
    expect(upd.markdown).toBe('# On disk\n');

    await page.post({ type: 'save', markdown: '# Written by the editor' });
    await until(() => (fs.readFileSync(file, 'utf8') === '# Written by the editor\n' ? true : undefined));
    expect(requestsOf('workspace/applyEdit')).toHaveLength(0);
    page.close();
  });

  it('answers requests it does not know with MethodNotFound and shuts down cleanly', () => {
    initialize();
    lsp.handleMessage({ id: 9, method: 'textDocument/hover', params: {} });
    expect(sent.find((m) => m.id === 9)!.error!.code).toBe(-32601);
    lsp.handleMessage({ id: 10, method: 'shutdown' });
    expect(sent.find((m) => m.id === 10)).toMatchObject({ result: null });
  });
});
