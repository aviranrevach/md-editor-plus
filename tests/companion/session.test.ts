import { DocumentSession } from '../../src/host/session';
import type { HostAdapter, HostFs } from '../../src/host/hostAdapter';
import { DEFAULT_SETTINGS } from '../../src/host/settings';

// A tiny in-memory host: the same contract the VS Code and companion hosts implement.
function makeHost(initial: string) {
  const files = new Map<string, string>();
  let text = initial;
  let disk = initial;
  const posted: Array<Record<string, unknown>> = [];
  const settings: Record<string, unknown> = { ...DEFAULT_SETTINGS };
  const fs: HostFs = {
    exists: async (p) => files.has(p),
    readFile: async (p) => Buffer.from(files.get(p) ?? ''),
    writeFile: async (p, d) => { files.set(p, Buffer.from(d).toString('utf8')); },
    mkdirp: async () => {},
    readDir: async () => [],
  };
  const host = {
    filePath: '/proj/doc.md',
    isFile: true,
    fs,
    workspaceRoot: () => '/proj',
    workspaceName: () => 'proj',
    displayPath: () => 'doc.md',
    mediaBaseUri: () => 'http://x/media/',
    getText: () => text,
    isDirty: () => text !== disk,
    applyText: jest.fn(async (m: string) => { text = m; }),
    save: jest.fn(async () => { disk = text; return true; }),
    post: (m: Record<string, unknown>) => { posted.push(m); },
    getSettings: () => settings,
    updateSetting: jest.fn(async (k: string, v: unknown) => { settings[k] = v; }),
    resetSetting: jest.fn(async () => {}),
    info: jest.fn(async () => {}),
    error: jest.fn(async () => {}),
    infoWithAction: jest.fn(async () => false),
    confirmReplace: jest.fn(async () => true),
    readClipboard: jest.fn(async () => ''),
    writeClipboard: jest.fn(async () => {}),
    revealInFileManager: jest.fn(async () => {}),
    openUrl: jest.fn(async () => {}),
    openFile: jest.fn(async () => {}),
    openWithSystem: jest.fn(async () => {}),
    openMarkdown: jest.fn(async () => {}),
    openInTextEditor: jest.fn(async () => {}),
    pickMarkdownFile: jest.fn(async () => undefined),
    pickImageFile: jest.fn(async () => undefined),
    chooseSavePath: jest.fn(async () => undefined),
    resolveDiffBase: jest.fn(async () => ({ content: 'base', label: 'HEAD (last commit)' })),
    openFullDiff: jest.fn(async () => {}),
  };
  return { host: host as unknown as HostAdapter & typeof host, posted, files, settings, setDisk: (t: string) => { disk = t; }, setText: (t: string) => { text = t; } };
}

const last = (posted: Array<Record<string, unknown>>, type: string) =>
  [...posted].reverse().find((m) => m.type === type);

afterEach(() => { jest.useRealTimers(); });

describe('DocumentSession', () => {
  it('answers ready with init (document, settings, media base) and a diff base', async () => {
    const t = makeHost('# Hi\n');
    const s = new DocumentSession(t.host);
    await s.handleMessage({ type: 'ready' });
    const init = last(t.posted, 'init') as Record<string, any>;
    expect(init.markdown).toBe('# Hi\n');
    expect(init.mediaBaseUri).toBe('http://x/media/');
    expect(init.documentPath).toBe('doc.md');
    expect(init.documentDir).toBe('/proj');
    expect(init.defaults.pageWidth).toBe(800);
    await new Promise((r) => setImmediate(r));
    expect(last(t.posted, 'diffBase')).toMatchObject({ content: 'base' });
    s.dispose();
  });

  it('applies an edit, then auto-saves after one second', async () => {
    jest.useFakeTimers();
    const t = makeHost('a');
    const s = new DocumentSession(t.host);
    await s.handleMessage({ type: 'edit', markdown: 'ab' });
    expect(t.host.applyText).toHaveBeenCalledWith('ab');
    expect(t.host.save).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(1000);
    expect(t.host.save).toHaveBeenCalledTimes(1);
    s.dispose();
  });

  it('save applies the markdown, writes, and flashes once the host reports it saved', async () => {
    const t = makeHost('a');
    const s = new DocumentSession(t.host);
    await s.handleMessage({ type: 'save', markdown: 'ab' });
    expect(t.host.save).toHaveBeenCalled();
    expect(last(t.posted, 'saveState')).toMatchObject({ state: 'saving' });
    s.documentSaved();
    expect(last(t.posted, 'saveState')).toMatchObject({ state: 'saved', flash: true });
    s.dispose();
  });

  it('refuses a catastrophic wipe and re-sends the untouched content', async () => {
    const t = makeHost('x'.repeat(500));
    const s = new DocumentSession(t.host);
    const err = jest.spyOn(console, 'error').mockImplementation(() => {});
    await s.handleMessage({ type: 'edit', markdown: '' });
    expect(t.host.applyText).not.toHaveBeenCalled();
    expect(last(t.posted, 'update')).toMatchObject({ markdown: 'x'.repeat(500), source: 'refresh' });
    err.mockRestore();
    s.dispose();
  });

  it('does not write while a conflict banner has paused saving', async () => {
    const t = makeHost('a');
    const s = new DocumentSession(t.host);
    await s.handleMessage({ type: 'conflictPause', paused: true });
    await s.handleMessage({ type: 'save', markdown: 'ab' });
    expect(t.host.save).not.toHaveBeenCalled();
    s.dispose();
  });

  it('forwards buffer changes to the page but not its own edit echo', async () => {
    const t = makeHost('a');
    const s = new DocumentSession(t.host);
    t.host.applyText.mockImplementationOnce(async (m: string) => { t.setText(m); s.documentChanged(); });
    await s.handleMessage({ type: 'edit', markdown: 'ab' });
    expect(t.posted.filter((m) => m.type === 'update')).toHaveLength(0);
    t.setText('external');
    s.documentChanged();
    expect(last(t.posted, 'update')).toMatchObject({ markdown: 'external' });
    s.dispose();
  });

  it('saves the view defaults and a single visibility setting', async () => {
    const t = makeHost('a');
    const s = new DocumentSession(t.host);
    await s.handleMessage({ type: 'saveDefaults', defaults: { theme: 'dark', pageWidth: 1000 } });
    expect(t.settings.theme).toBe('dark');
    expect(t.settings.pageWidth).toBe(1000);
    await s.handleMessage({ type: 'saveOutlineVisible', value: true });
    expect(t.settings.outlineVisible).toBe(true);
    await s.handleMessage({ type: 'saveOutlineVisible', value: 'yes' }); // wrong type is ignored
    expect(t.settings.outlineVisible).toBe(true);
    s.dispose();
  });

  it('saves a pasted image next to the document and replies with its path', async () => {
    const t = makeHost('a');
    const s = new DocumentSession(t.host);
    await s.handleMessage({ type: 'saveImage', requestId: 'r1', name: 'pic.png', bytesBase64: Buffer.from('PNG!').toString('base64') });
    const reply = last(t.posted, 'imageSaved') as Record<string, any>;
    expect(reply.requestId).toBe('r1');
    expect(reply.relPath).toMatch(/\.assets\/pic\.png$/);
    expect([...t.files.keys()].some((k) => k.endsWith('pic.png'))).toBe(true);
    s.dispose();
  });

  it('rejects malformed base64 for an image', async () => {
    const t = makeHost('a');
    const s = new DocumentSession(t.host);
    await s.handleMessage({ type: 'saveImage', requestId: 'r2', name: 'x.png', bytesBase64: '@@@' });
    expect(last(t.posted, 'imageSaved')).toMatchObject({ requestId: 'r2', error: 'invalid image data' });
    s.dispose();
  });

  it('opens another markdown file through the host and refuses a non-markdown one', async () => {
    const t = makeHost('a');
    t.files.set('/proj/other.md', 'x');
    t.files.set('/proj/other.txt', 'x');
    const s = new DocumentSession(t.host);
    t.host.readClipboard.mockResolvedValueOnce('/proj/other.md');
    await s.handleMessage({ type: 'openFromClipboard' });
    expect(t.host.openMarkdown).toHaveBeenCalledWith('/proj/other.md');
    t.host.readClipboard.mockResolvedValueOnce('/proj/other.txt');
    await s.handleMessage({ type: 'openFromClipboard' });
    expect(t.host.error).toHaveBeenCalled();
    expect(t.host.openMarkdown).toHaveBeenCalledTimes(1);
    s.dispose();
  });

  it('flushes an unsaved edit when disposed', async () => {
    const t = makeHost('a');
    const s = new DocumentSession(t.host);
    t.setText('edited');
    s.dispose();
    expect(t.host.save).toHaveBeenCalled();
  });
});
