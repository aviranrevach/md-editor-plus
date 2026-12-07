import * as fs from 'fs';
import * as http from 'http';
import * as os from 'os';
import * as path from 'path';
import { startServer, type RunningServer } from '../../src/companion/server';
import { fsToUrlPath } from '../../src/companion/paths';

let tmp: string;
let proj: string;
let server: RunningServer;
const opened: string[] = [];

beforeEach(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mdep-srv-'));
  proj = path.join(tmp, 'proj');
  fs.mkdirSync(path.join(proj, '.git'), { recursive: true });
  fs.writeFileSync(path.join(proj, 'note.md'), '# Note\n');
  fs.writeFileSync(path.join(proj, 'pic.png'), 'PNGDATA');
  fs.writeFileSync(path.join(tmp, 'secret.png'), 'SECRET');
  const dist = path.join(tmp, 'dist');
  fs.mkdirSync(dist);
  fs.writeFileSync(path.join(dist, 'webview.js'), '/* bundle */');
  server = await startServer({
    distDir: dist,
    settingsFile: path.join(tmp, 'settings.json'),
    editorCommand: 'zed',
    openUrl: async (u) => { opened.push(u); },
  });
});
afterEach(async () => { await server.close(); fs.rmSync(tmp, { recursive: true, force: true }); opened.length = 0; });

function get(url: string, headers: http.OutgoingHttpHeaders = {}): Promise<{ status: number; body: string; headers: http.IncomingHttpHeaders }> {
  return new Promise((resolve, reject) => {
    http.get(url, { headers }, (res) => {
      let body = '';
      res.on('data', (c) => { body += c; });
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body, headers: res.headers }));
    }).on('error', reject);
  });
}

function post(url: string, json: unknown, headers: http.OutgoingHttpHeaders = {}): Promise<number> {
  return new Promise((resolve, reject) => {
    const req = http.request(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers } }, (res) => {
      res.resume(); res.on('end', () => resolve(res.statusCode ?? 0));
    });
    req.on('error', reject);
    req.end(JSON.stringify(json));
  });
}

/** Open an editor page and return its session URL base plus an event collector. */
async function openPage(file: string) {
  const page = await get(server.editUrl(file));
  const sid = /\/s\/([0-9a-f-]{36})\/shim\.js/.exec(page.body)?.[1];
  const base = `${server.origin}/${server.token}/s/${sid}`;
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
  req.on('error', () => { /* closed by the test */ });
  const waitFor = async (type: string, ms = 3000): Promise<Record<string, any>> => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      const hit = events.find((e) => e.type === type);
      if (hit) return hit;
      await new Promise((r) => setTimeout(r, 25));
    }
    throw new Error(`no ${type} event; got ${events.map((e) => e.type)}`);
  };
  return { page, base, events, waitFor, close: () => req.destroy() };
}

describe('companion server', () => {
  it('serves the editor page with the bridge shim, bundle and a strict CSP', async () => {
    const { page, close } = await openPage(path.join(proj, 'note.md'));
    expect(page.status).toBe(200);
    expect(page.body).toContain('<title>note.md — MD Editor Plus</title>');
    expect(page.body).toMatch(/shim\.js"><\/script><script nonce="[^"]+" src="\/[0-9a-f]+\/dist\/webview\.js">/);
    expect(page.headers['content-security-policy']).toContain("default-src 'none'");
    expect(page.headers['content-security-policy']).not.toContain("'unsafe-eval'");
    close();
  });

  it('answers ready with init, then edit + save reach the file with the final newline', async () => {
    const file = path.join(proj, 'note.md');
    const p = await openPage(file);
    expect(await post(`${p.base}/msg`, { type: 'ready' })).toBe(204);
    const init = await p.waitFor('init');
    expect(init.markdown).toBe('# Note\n');
    expect(init.mediaBaseUri).toBe(`${server.origin}/${server.token}/fs${fsToUrlPath(proj)}/`);
    expect(init.documentPath).toBe('note.md');
    expect(init.workspaceName).toBe('proj');

    await post(`${p.base}/msg`, { type: 'edit', markdown: '# Note edited' });
    await post(`${p.base}/msg`, { type: 'save', markdown: '# Note edited' });
    const saved = await p.waitFor('saveState');
    expect(saved).toBeTruthy();
    for (let i = 0; i < 40 && fs.readFileSync(file, 'utf8') !== '# Note edited\n'; i += 1) await new Promise((r) => setTimeout(r, 50));
    expect(fs.readFileSync(file, 'utf8')).toBe('# Note edited\n');
    p.close();
  });

  it('pushes an external file change to the page as an update', async () => {
    const file = path.join(proj, 'note.md');
    const p = await openPage(file);
    await post(`${p.base}/msg`, { type: 'ready' });
    await p.waitFor('init');
    fs.writeFileSync(file, '# From Zed\n');
    const upd = await p.waitFor('update');
    expect(upd.markdown).toBe('# From Zed\n');
    p.close();
  });

  it('serves project images and blocks files outside the project', async () => {
    const p = await openPage(path.join(proj, 'note.md'));
    const ok = await get(`${server.origin}/${server.token}/fs${fsToUrlPath(path.join(proj, 'pic.png'))}`);
    expect(ok.status).toBe(200);
    expect(ok.body).toBe('PNGDATA');
    expect(ok.headers['content-security-policy']).toBe('sandbox');
    const escape = await get(`${server.origin}/${server.token}/fs${fsToUrlPath(path.join(tmp, 'secret.png'))}`);
    expect(escape.status).toBe(403);
    const dotdot = await get(`${server.origin}/${server.token}/fs${fsToUrlPath(proj)}/../secret.png`);
    expect([403, 404]).toContain(dotdot.status);
    p.close();
  });

  it('blocks the host-side file API from reaching outside the project', async () => {
    const p = await openPage(path.join(proj, 'note.md'));
    await post(`${p.base}/msg`, { type: 'ready' });
    await p.waitFor('init');
    await post(`${p.base}/msg`, { type: 'readImageBytes', requestId: 'q', relPath: '../secret.png' });
    const r = await p.waitFor('imageBytesRead');
    expect(r.error).toMatch(/outside the project/);
    expect(r.bytesBase64).toBeUndefined();
    p.close();
  });

  it('rejects a wrong token, a foreign Host header and a foreign Origin', async () => {
    expect((await get(`${server.origin}/nope/ping`)).status).toBe(404);
    expect((await get(`${server.origin}/${server.token}/ping`, { host: 'evil.example' })).status).toBe(403);
    const p = await openPage(path.join(proj, 'note.md'));
    expect(await post(`${p.base}/msg`, { type: 'ready' }, { origin: 'http://evil.example' })).toBe(403);
    p.close();
  });

  it('refuses non-Markdown and relative paths', async () => {
    expect((await get(server.editUrl(path.join(proj, 'pic.png')))).status).toBe(400);
    expect((await get(`${server.origin}/${server.token}/edit?file=note.md`)).status).toBe(400);
  });

  it('tells the page where the bundle is and 404s unknown bundle names', async () => {
    expect((await get(`${server.origin}/${server.token}/dist/webview.js`)).body).toBe('/* bundle */');
    expect((await get(`${server.origin}/${server.token}/dist/../../etc/passwd`)).status).toBe(404);
  });

  it('opens a linked markdown file in a new window through the launcher hook', async () => {
    fs.writeFileSync(path.join(proj, 'other.md'), '# Other\n');
    const p = await openPage(path.join(proj, 'note.md'));
    await post(`${p.base}/msg`, { type: 'ready' });
    await p.waitFor('init');
    await post(`${p.base}/msg`, { type: 'openExternal', url: './other.md' });
    for (let i = 0; i < 40 && opened.length === 0; i += 1) await new Promise((r) => setTimeout(r, 25));
    expect(opened[0]).toBe(server.editUrl(path.join(proj, 'other.md')));
    p.close();
  });
});
