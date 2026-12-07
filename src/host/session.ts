import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { isMarkdownPath, localPathFromHref, resolveClipboardCandidates } from '../openPath';
import { assetsFolderName, sanitizeImageFileName, dedupeFileName, relativeAssetPath, isImageFileName } from '../imageAssets';
import { ApplyingTracker } from '../applyingTracker';
import { assessWrite } from '../saveGuard';
import { inlineImagesAsDataUris } from '../exportInline';
import { findChromiumBinary, renderHtmlToPdf } from './exportPdf';
import { SETTING_KEYS, VIEW_DEFAULT_KEYS, type SettingKey } from './settings';
import type { HostAdapter } from './hostAdapter';

const AUTO_SAVE_MS = 1000;
const APPLY_KEY = 'doc';

type Msg = Record<string, unknown> & { type: string };

const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);

/**
 * The host side of one open document: everything the webview can ask for, written
 * against HostAdapter so the same logic drives the VS Code custom editor and the
 * standalone companion. The adapter calls documentChanged() / documentSaved() when
 * its buffer changes or reaches disk, and handleMessage() for every page message.
 */
export class DocumentSession {
  // Per-document echo suppression for our own applyText (see applyingTracker.ts).
  private readonly applying = new ApplyingTracker();
  private readonly openSnapshot: string;
  private autoSaveTimer: ReturnType<typeof setTimeout> | null = null;
  private conflictPaused = false;
  private pendingFlash = false;
  private disposed = false;

  constructor(private readonly host: HostAdapter) {
    // Content when the editor opened: the diff base fallback for untracked files.
    this.openSnapshot = host.getText();
  }

  // ---------- events from the adapter ----------

  /** The buffer changed. Pushes external changes to the page, skips our own echo. */
  documentChanged(): void {
    if (this.disposed || this.applying.isApplying(APPLY_KEY)) return;
    const text = this.host.getText();
    if (text.trim() === '') {
      // Diagnostic for the empty-on-open data-loss bug: an empty 'update' is about
      // to be pushed. The page refuses to apply one over content.
      console.warn('[md-editor-plus] document changed → posting EMPTY update', {
        path: this.host.filePath,
        isDirty: this.host.isDirty(),
      });
    }
    this.host.post({ type: 'update', markdown: text });
  }

  /** The buffer reached disk (from us or from anything else). */
  documentSaved(): void {
    if (this.disposed) return;
    // Sole emitter of the post-save 'saved'; saves from outside this session carry no flash.
    this.postSaveState('saved', this.pendingFlash);
    this.pendingFlash = false;
  }

  dispose(): void {
    this.disposed = true;
    this.cancelAutoSave();
    // Safety net for the close path: persist an edit the 1s auto-save hasn't flushed.
    if (this.host.isDirty() && !this.conflictPaused) void this.host.save();
  }

  // ---------- helpers ----------

  private postSaveState(state: 'saving' | 'saved' | 'failed', flash = false): void {
    this.host.post({ type: 'saveState', state, flash });
  }

  private cancelAutoSave(): void {
    if (this.autoSaveTimer) { clearTimeout(this.autoSaveTimer); this.autoSaveTimer = null; }
  }

  private scheduleAutoSave(): void {
    this.cancelAutoSave();
    this.autoSaveTimer = setTimeout(() => { this.autoSaveTimer = null; void this.saveToDisk(); }, AUTO_SAVE_MS);
  }

  // Re-assert the (untouched) buffer into the page after the save guard refused a
  // catastrophic write, so page, host and disk reconverge on the good content.
  private resyncPage(): void {
    this.host.post({ type: 'update', markdown: this.host.getText(), source: 'refresh' });
  }

  private docDir(): string { return path.dirname(this.host.filePath); }

  private resolveRel(rel: string): string {
    return path.resolve(this.docDir(), rel.replace(/^\.\//, ''));
  }

  private relFromDoc(abs: string): string {
    let rel = path.relative(this.docDir(), abs).split(path.sep).join('/');
    if (!rel.startsWith('.')) rel = `./${rel}`;
    return rel;
  }

  // Returns true if the edit was applied, false if the save guard refused it.
  private async applyEdit(markdown: string): Promise<boolean> {
    const prev = this.host.getText();
    const assessment = assessWrite(prev, markdown);
    if (assessment.verdict === 'wipe') {
      console.error('[md-editor-plus] save guard REFUSED a catastrophic write', {
        path: this.host.filePath,
        reason: assessment.reason,
        prevChars: prev.length,
        nextChars: markdown.length,
        stack: new Error().stack,
      });
      return false;
    }
    // try/finally so a failed apply can't leave the document stuck in "applying".
    this.applying.begin(APPLY_KEY);
    try {
      await this.host.applyText(markdown);
    } finally {
      this.applying.end(APPLY_KEY);
    }
    return true;
  }

  // Writes the in-memory buffer to disk. Gated on conflict: while a conflict banner
  // is up the page pauses us, so we never overwrite an external change with the
  // user's un-reconciled version.
  private async saveToDisk(flash = false): Promise<void> {
    if (this.conflictPaused) return;
    if (!this.host.isDirty()) {
      // Nothing to write; report 'saved' directly (no save event will fire).
      this.postSaveState('saved', flash);
      return;
    }
    this.postSaveState('saving');
    this.pendingFlash = flash;
    try {
      const ok = await this.host.save();
      if (!ok) { this.pendingFlash = false; this.postSaveState('failed'); return; }
      void this.sendDiffBase();
    } catch (err) {
      this.pendingFlash = false;
      console.error('[md-editor-plus] save failed', err);
      this.postSaveState('failed');
    }
  }

  private sendInit(): void {
    const h = this.host;
    h.post({
      type: 'init',
      markdown: h.getText(),
      mediaBaseUri: h.mediaBaseUri(),
      documentPath: h.displayPath(),
      documentDir: h.isFile ? this.docDir() : '',
      workspaceName: h.workspaceName(),
      defaults: h.getSettings(),
    });
    void this.sendDiffBase();
  }

  private async sendDiffBase(): Promise<void> {
    try {
      const base = await this.host.resolveDiffBase(this.openSnapshot);
      this.host.post({ type: 'diffBase', content: base.content, label: base.label });
    } catch {
      // base unavailable (no git, etc.) — the diff map simply shows nothing
    }
  }

  private async openMarkdownChecked(p: string): Promise<void> {
    if (!isMarkdownPath(p)) {
      await this.host.error("MD Editor Plus: that doesn't look like a markdown file.");
      return;
    }
    await this.host.openMarkdown(p);
  }

  private async firstExisting(candidates: string[]): Promise<string | null> {
    for (const c of candidates) {
      if (await this.host.fs.exists(c)) return c;
    }
    return null;
  }

  private inlineExportImages(html: string): Promise<string> {
    return inlineImagesAsDataUris(html, async (relPath) => {
      if (/^(?:https?:|data:|\/\/)/i.test(relPath)) return null;
      if (!this.host.isFile) return null;
      try {
        return await this.host.fs.readFile(this.resolveRel(relPath));
      } catch {
        return null;
      }
    });
  }

  private async writeSetting(key: unknown, value: unknown): Promise<void> {
    if (typeof key !== 'string' || !(SETTING_KEYS as string[]).includes(key)) return;
    await this.host.updateSetting(key as SettingKey, value);
  }

  // ---------- message dispatch ----------

  async handleMessage(msg: Msg): Promise<void> {
    const h = this.host;
    switch (msg.type) {
      case 'ready':
        // Only now is it safe to send 'init': earlier posts race the page load.
        this.sendInit();
        return;

      case 'openFullDiff':
        // The diff is a read-only preview; never flush the live markdown into the
        // document (that marked an untouched file "modified", c56).
        await h.openFullDiff(
          { baseContent: str(msg.baseContent), baseLabel: str(msg.baseLabel), currentMarkdown: str(msg.markdown) },
          this.openSnapshot,
        );
        return;

      case 'edit': {
        const markdown = str(msg.markdown);
        if (markdown === undefined) return;
        if (!(await this.applyEdit(markdown))) { this.resyncPage(); return; }
        this.scheduleAutoSave();
        return;
      }

      case 'save': {
        const markdown = str(msg.markdown);
        if (markdown !== undefined) {
          if (!(await this.applyEdit(markdown))) {
            this.resyncPage(); this.cancelAutoSave(); this.postSaveState('saved', true);
            return;
          }
        }
        this.cancelAutoSave();
        await this.saveToDisk(true);
        return;
      }

      case 'conflictPause':
        this.conflictPaused = Boolean(msg.paused);
        if (this.conflictPaused) this.cancelAutoSave();
        return;

      case 'saveDefaults': {
        const d = msg.defaults as Record<string, unknown> | undefined;
        if (!d) return;
        await Promise.all(VIEW_DEFAULT_KEYS.map((k) => h.updateSetting(k, d[k])));
        await h.info('MD Editor Plus: current view saved as default');
        return;
      }

      case 'resetDefaults':
        for (const k of VIEW_DEFAULT_KEYS) await h.resetSetting(k);
        await h.info('MD Editor Plus: defaults reset');
        return;

      case 'saveOutlineVisible':
      case 'saveStructureMapVisible':
      case 'saveFrontmatterVisible':
      case 'saveSourceWordWrap': {
        if (typeof msg.value !== 'boolean') return;
        const key = msg.type.replace(/^save/, '');
        await this.writeSetting(key.charAt(0).toLowerCase() + key.slice(1), msg.value);
        return;
      }

      case 'openInFinder':
        await h.revealInFileManager(h.filePath);
        return;

      case 'openInVscodeEditor':
        await h.openInTextEditor();
        return;

      case 'openFromClipboard': {
        const raw = (await h.readClipboard()).trim();
        if (!raw) { await h.error('MD Editor Plus: clipboard is empty.'); return; }
        const found = await this.firstExisting(resolveClipboardCandidates(raw, this.docDir(), h.workspaceRoot()));
        if (!found) { await h.error(`MD Editor Plus: no file found at ${raw}`); return; }
        await this.openMarkdownChecked(found);
        return;
      }

      case 'browseMarkdown': {
        const picked = await h.pickMarkdownFile();
        if (picked) await this.openMarkdownChecked(picked);
        return;
      }

      case 'openExternal': {
        const url = msg.url;
        if (typeof url !== 'string') return;
        const local = localPathFromHref(url);
        if (local) {
          const found = await this.firstExisting(resolveClipboardCandidates(local, this.docDir(), h.workspaceRoot()));
          if (!found) { await h.error(`MD Editor Plus: no file found at ${local}`); return; }
          if (isMarkdownPath(found)) await this.openMarkdownChecked(found);
          else await h.openFile(found);
          return;
        }
        try { await h.openUrl(url); } catch { /* ignore */ }
        return;
      }

      case 'copyContent':
        await h.writeClipboard(h.getText());
        await h.info('Page content copied to clipboard');
        return;

      case 'copyFilePath':
        await h.writeClipboard(h.filePath);
        await h.info('File path copied to clipboard');
        return;

      case 'copyText': {
        const text = str(msg.text);
        if (text === undefined) return;
        await h.writeClipboard(text);
        const toast = str(msg.toast);
        await h.info(toast && toast.length > 0 ? toast : 'Copied to clipboard');
        return;
      }

      case 'toast': {
        const note = str(msg.text);
        if (!note) return;
        await h.info(note);
        return;
      }

      case 'installSkill':
        await this.installSkill(msg);
        return;

      case 'downloadSkill': {
        const skillMd = str(msg.skillMd);
        if (skillMd === undefined) return;
        const target = await h.chooseSavePath({
          defaultPath: path.join(this.docDir(), 'SKILL.md'),
          filterName: 'Markdown',
          extensions: ['md'],
          label: 'Save skill',
          title: 'Download blocks skill (place it in a md-editor-blocks/ folder in your skills dir)',
        });
        if (!target) return;
        try {
          await h.fs.writeFile(target, Buffer.from(skillMd, 'utf8'));
        } catch (err) {
          await h.error(`MD Editor Plus: save failed — ${(err as Error).message}`);
          return;
        }
        await h.info(`Saved ${path.basename(target)}`);
        return;
      }

      case 'refresh':
        // Force a resync if the page suspects it has drifted from the buffer.
        h.post({ type: 'update', markdown: h.getText(), source: 'refresh' });
        return;

      case 'exportPdf':
        await this.exportPdf(msg);
        return;

      case 'exportHtml':
        await this.exportHtml(msg);
        return;

      case 'duplicate': {
        const name = path.basename(h.filePath).replace(/(\.md)$/i, '') + ' copy.md';
        const target = path.join(this.docDir(), name);
        await h.fs.writeFile(target, Buffer.from(h.getText(), 'utf8'));
        await h.openMarkdown(target);
        return;
      }

      case 'saveImage':
      case 'revealImage':
      case 'copyImagePath':
      case 'readImageBytes':
      case 'pickProjectImage':
      case 'embedImageFromClipboard':
        await this.handleImageMessage(msg);
        return;

      default:
        return;
    }
  }

  // ---------- larger handlers ----------

  private async installSkill(msg: Msg): Promise<void> {
    const h = this.host;
    const skillMd = str(msg.skillMd);
    if (skillMd === undefined) return;
    let baseDir: string;
    if (msg.scope === 'global') {
      baseDir = path.join(os.homedir(), '.claude', 'skills');
    } else {
      const root = h.workspaceRoot();
      if (!root) {
        await h.error('MD Editor Plus: no workspace folder for a project skill. Use Global or Download.');
        return;
      }
      baseDir = path.join(root, '.claude', 'skills');
    }
    const skillDir = path.join(baseDir, 'md-editor-blocks');
    const target = path.join(skillDir, 'SKILL.md');
    if (await h.fs.exists(target)) {
      if (!(await h.confirmReplace(`A blocks skill already exists at ${target}. Replace it?`))) return;
    }
    try {
      await h.fs.mkdirp(skillDir);
      await h.fs.writeFile(target, Buffer.from(skillMd, 'utf8'));
    } catch (err) {
      await h.error(`MD Editor Plus: skill install failed — ${(err as Error).message}`);
      return;
    }
    if (await h.infoWithAction(`Blocks skill installed → ${target}`, 'Reveal')) {
      await h.revealInFileManager(target);
    }
  }

  private async exportHtml(msg: Msg): Promise<void> {
    const h = this.host;
    const rawHtml = str(msg.html);
    if (!rawHtml) return;
    const html = await this.inlineExportImages(rawHtml);
    const base = path.basename(h.filePath).replace(/\.[^.]+$/, '');
    const target = await h.chooseSavePath({
      defaultPath: path.join(this.docDir(), `${base}.html`),
      filterName: 'HTML',
      extensions: ['html', 'htm'],
      label: 'Export',
      title: 'Export as HTML',
    });
    if (!target) return;
    try {
      await h.fs.writeFile(target, Buffer.from(html, 'utf8'));
    } catch (err) {
      await h.error(`MD Editor Plus: export failed — ${(err as Error).message}`);
      return;
    }
    if (await h.infoWithAction(`Exported to ${path.basename(target)}`, 'Open')) {
      await h.openWithSystem(target);
    }
  }

  private async exportPdf(msg: Msg): Promise<void> {
    const h = this.host;
    const rawHtml = str(msg.html);
    if (!rawHtml) return;
    const html = await this.inlineExportImages(rawHtml);
    const base = (str(msg.filename) ?? 'document.md')
      .replace(/\.[^.]+$/, '')
      .replace(/[^a-zA-Z0-9_.\-]+/g, '_') || 'document';

    const chromePath = findChromiumBinary();
    if (chromePath) {
      // Direct headless PDF — one click, no print dialog.
      const target = await h.chooseSavePath({
        defaultPath: path.join(this.docDir(), `${base}.pdf`),
        filterName: 'PDF',
        extensions: ['pdf'],
        label: 'Export',
        title: 'Export as PDF',
      });
      if (!target) return;
      const tmpHtml = path.join(os.tmpdir(), `md-editor-plus-${Date.now()}-${base}.html`);
      try {
        await h.fs.writeFile(tmpHtml, Buffer.from(html, 'utf8'));
        await renderHtmlToPdf(chromePath, tmpHtml, target);
      } catch (err) {
        await h.error(`MD Editor Plus: PDF export failed — ${(err as Error).message}`);
        return;
      } finally {
        try { fs.unlinkSync(tmpHtml); } catch { /* ignore */ }
      }
      if (await h.infoWithAction(`Exported to ${path.basename(target)}`, 'Open')) {
        await h.openWithSystem(target);
      }
      return;
    }

    // Fallback: open in the default browser with an auto-print script.
    const autoPrintHtml = html.replace(
      '</body>',
      `<script>window.addEventListener('load', () => setTimeout(window.print, 250));</script></body>`,
    );
    const tmpPath = path.join(os.tmpdir(), `md-editor-plus-${Date.now()}-${base}.html`);
    try {
      await h.fs.writeFile(tmpPath, Buffer.from(autoPrintHtml, 'utf8'));
    } catch (err) {
      await h.error(`MD Editor Plus: PDF export failed — ${(err as Error).message}`);
      return;
    }
    await h.openWithSystem(tmpPath);
    await h.info('No Chromium browser found for direct export — opened in your browser. Pick "Save as PDF" in the print dialog.');
  }

  private async handleImageMessage(msg: Msg): Promise<void> {
    const h = this.host;
    const requestId = str(msg.requestId) ?? '';
    const replyType = ({
      saveImage: 'imageSaved',
      revealImage: 'imageRevealed',
      copyImagePath: 'imagePathCopied',
      readImageBytes: 'imageBytesRead',
      pickProjectImage: 'projectImagePicked',
      embedImageFromClipboard: 'clipboardImageResolved',
    } as Record<string, string>)[msg.type];
    const reply = (extra: Record<string, unknown>): void =>
      h.post({ type: replyType, requestId, ...extra });
    const relPath = str(msg.relPath);

    try {
      switch (msg.type) {
        case 'saveImage': {
          const name = str(msg.name);
          const b64 = str(msg.bytesBase64);
          if (!requestId || name === undefined || b64 === undefined) { reply({ error: 'bad saveImage request' }); return; }
          if (!h.isFile) { reply({ error: 'cannot save images for an unsaved document — save the file first' }); return; }
          // Buffer.from(..,'base64') silently truncates invalid input, which would
          // write a corrupt file. Reject anything that isn't well-formed base64.
          if (!/^[A-Za-z0-9+/]*={0,2}$/.test(b64) || b64.length % 4 !== 0) { reply({ error: 'invalid image data' }); return; }
          const folderName = assetsFolderName(path.basename(h.filePath));
          const folder = path.join(this.docDir(), folderName);
          await h.fs.mkdirp(folder);
          let existing: string[] = [];
          try { existing = await h.fs.readDir(folder); } catch { /* empty/new folder */ }
          const finalName = dedupeFileName(sanitizeImageFileName(name), existing);
          await h.fs.writeFile(path.join(folder, finalName), Buffer.from(b64, 'base64'));
          reply({ relPath: relativeAssetPath(folderName, finalName) });
          return;
        }
        case 'revealImage': {
          if (!requestId || relPath === undefined) { reply({ error: 'bad revealImage request' }); return; }
          if (!h.isFile) { reply({ error: 'save the file first' }); return; }
          await h.revealInFileManager(this.resolveRel(relPath));
          reply({ ok: true });
          return;
        }
        case 'copyImagePath': {
          if (!requestId || relPath === undefined) { reply({ error: 'bad copyImagePath request' }); return; }
          if (!h.isFile) { reply({ error: 'save the file first' }); return; }
          await h.writeClipboard(this.resolveRel(relPath));
          void h.info('Copied image path');
          reply({ ok: true });
          return;
        }
        case 'readImageBytes': {
          // The page can't fetch() local resources, so the host reads the bytes.
          if (!requestId || relPath === undefined) { reply({ error: 'bad readImageBytes request' }); return; }
          if (/^(?:https?:|data:)/i.test(relPath)) { reply({ error: 'not a local image' }); return; }
          if (!h.isFile) { reply({ error: 'save the file first' }); return; }
          const data = await h.fs.readFile(this.resolveRel(relPath));
          reply({ bytesBase64: Buffer.from(data).toString('base64') });
          return;
        }
        case 'pickProjectImage': {
          if (!requestId) { reply({ error: 'bad pickProjectImage request' }); return; }
          const picked = await h.pickImageFile();
          if (!picked) { reply({ canceled: true }); return; }
          reply({ relPath: this.relFromDoc(picked) });
          return;
        }
        case 'embedImageFromClipboard': {
          if (!requestId) { reply({ error: 'bad embedImageFromClipboard request' }); return; }
          const raw = (await h.readClipboard()).trim();
          if (!raw) { reply({ error: 'Clipboard is empty.' }); return; }
          // A web or data URL is used directly as the image source.
          if (/^(https?:|data:image\/)/i.test(raw)) { reply({ src: raw }); return; }
          const found = await this.firstExisting(resolveClipboardCandidates(raw, this.docDir(), h.workspaceRoot()));
          if (!found) { reply({ error: `No image found for “${raw}”.` }); return; }
          if (!isImageFileName(found)) { reply({ error: 'That file is not an image.' }); return; }
          reply({ src: this.relFromDoc(found) });
          return;
        }
      }
    } catch (err) {
      reply({ error: (err as Error).message });
    }
  }
}
