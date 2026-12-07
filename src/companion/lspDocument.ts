import * as fs from 'fs';
import { EventEmitter } from 'events';
import { matchFileConventions } from '../host/lineEndings';
import { writeFileAtomic } from './document';
import type { SessionDocument } from './sessionDocument';
import { diffToEdits, type TextEdit } from './textDiff';

/** How LspDocument reaches Zed. Resolves true when Zed applied the edit. */
export interface LspDocumentHooks {
  applyEdit(uri: string, version: number, edits: TextEdit[]): Promise<boolean>;
}

export interface LspDocumentOptions {
  /** Wait this long after a change from Zed before telling the page (typing arrives in bursts). */
  debounceMs?: number;
  /** After sending an edit, wait this long for Zed to report the new buffer version. */
  syncWaitMs?: number;
}

/**
 * One Markdown file open in Zed, seen through the language server.
 *
 * While Zed has the file open, Zed's buffer is the source of truth, not the file on disk:
 *  - setText() takes the full text from didChange.
 *  - applyText() sends the page's edit back as minimal text edits (workspace/applyEdit),
 *    so Zed keeps the cursor and the undo history. It never writes the file; Zed saves.
 * When Zed closes the buffer, the document falls back to the file on disk, and then
 * behaves like CompanionDocument: edits are written atomically.
 */
export class LspDocument extends EventEmitter implements SessionDocument {
  private text: string;
  private version: number;
  private diskText = '';
  private mode: 'buffer' | 'disk' = 'buffer';
  private emitTimer: ReturnType<typeof setTimeout> | null = null;
  private queue: Promise<void> = Promise.resolve();
  private versionWaiters: Array<() => void> = [];
  // The session ignores 'change' while it applies a page edit (that is how it skips its own
  // echo). A real change from Zed that lands in that window would be lost, so hold it back
  // and send it once the edit is done.
  private inflight = 0;
  private heldChange = false;
  private readonly debounceMs: number;
  private readonly syncWaitMs: number;

  constructor(
    readonly uri: string,
    readonly filePath: string,
    text: string,
    version: number,
    private readonly hooks: LspDocumentHooks,
    options: LspDocumentOptions = {},
  ) {
    super();
    this.text = text;
    this.version = version;
    this.debounceMs = options.debounceMs ?? 120;
    this.syncWaitMs = options.syncWaitMs ?? 300;
  }

  getText(): string { return this.text; }
  /** In buffer mode Zed owns saving, so there is never a pending write for us. */
  isDirty(): boolean { return this.mode === 'disk' && this.text !== this.diskText; }
  isBufferOpen(): boolean { return this.mode === 'buffer'; }

  // ---- from Zed ----

  /** didChange: Zed's buffer now holds `text`. */
  setText(text: string, version: number): void {
    this.version = version;
    const waiters = this.versionWaiters;
    this.versionWaiters = [];
    for (const wake of waiters) wake();
    if (text === this.text) return; // the echo of our own edit
    this.text = text;
    this.scheduleChange();
  }

  /** didSave: Zed wrote the buffer to disk. */
  markSaved(): void {
    if (this.mode === 'buffer') this.emit('saved');
  }

  /** didClose: the buffer is gone; the file on disk is the truth again. */
  closeBuffer(): void {
    if (this.mode === 'disk') return;
    this.mode = 'disk';
    try { this.diskText = fs.readFileSync(this.filePath, 'utf8'); } catch { this.diskText = ''; }
    if (this.diskText !== this.text) {
      this.text = this.diskText;
      this.flushChange();
    }
  }

  // ---- from the page ----

  applyText(markdown: string): Promise<void> {
    // One edit at a time: each is computed against the text and version the last one left.
    this.inflight += 1;
    const run = this.queue.then(() => this.applyNow(markdown));
    this.queue = run.catch(() => { /* a failed edit must not block the next */ });
    const settle = (): void => {
      this.inflight -= 1;
      // Let the session leave its "applying" state first.
      if (this.inflight === 0 && this.heldChange) setTimeout(() => this.emitChange(), 0);
    };
    run.then(settle, settle);
    return run;
  }

  save(): boolean {
    if (this.mode === 'buffer') return true; // Zed saves its own buffer
    if (this.text === this.diskText) return true;
    try {
      writeFileAtomic(this.filePath, this.text);
    } catch (err) {
      console.error('[md-editor-plus] write failed', err);
      return false;
    }
    this.diskText = this.text;
    this.emit('saved');
    return true;
  }

  close(): void {
    if (this.emitTimer) clearTimeout(this.emitTimer);
    this.emitTimer = null;
    this.removeAllListeners();
  }

  // ---- internals ----

  private async applyNow(markdown: string): Promise<void> {
    const before = this.text;
    const next = matchFileConventions(before, markdown);
    if (next === before) return;
    if (this.mode === 'disk') {
      this.text = next;
      this.flushChange();
      return;
    }
    const edits = diffToEdits(before, next);
    if (edits.length === 0) return;
    const sentAt = this.version;
    this.text = next; // optimistic: Zed's didChange echo will match it and be ignored
    let applied = false;
    try {
      applied = await this.hooks.applyEdit(this.uri, sentAt, edits);
    } catch (err) {
      console.error('[md-editor-plus] workspace/applyEdit failed', err);
    }
    if (!applied) {
      console.error('[md-editor-plus] Zed did not apply the edit; restoring the page from the Zed buffer');
      if (this.text === next) {
        this.text = before;
        this.flushChange();
      }
      return;
    }
    // Zed reports the new version with its didChange. The next edit needs it.
    if (this.version === sentAt) await this.waitForVersion();
  }

  private waitForVersion(): Promise<void> {
    return new Promise((resolve) => {
      const timer = setTimeout(done, this.syncWaitMs);
      function done(): void { clearTimeout(timer); resolve(); }
      this.versionWaiters.push(done);
    });
  }

  private scheduleChange(): void {
    if (this.emitTimer) clearTimeout(this.emitTimer);
    if (this.debounceMs <= 0) { this.emitTimer = null; this.emitChange(); return; }
    this.emitTimer = setTimeout(() => { this.emitTimer = null; this.emitChange(); }, this.debounceMs);
  }

  private flushChange(): void {
    if (this.emitTimer) clearTimeout(this.emitTimer);
    this.emitTimer = null;
    this.emitChange();
  }

  private emitChange(): void {
    if (this.inflight > 0) { this.heldChange = true; return; }
    this.heldChange = false;
    this.emit('change');
  }
}
