import * as fs from 'fs';
import * as path from 'path';
import { EventEmitter } from 'events';
import { matchFileConventions } from '../host/lineEndings';

const WATCH_DEBOUNCE_MS = 80;

/**
 * One Markdown file open in the companion: an in-memory buffer plus the disk
 * round trip. It plays the part VS Code's TextDocument plays for the VS Code host.
 *
 *  - applyText() changes the buffer (and keeps the file's line ending and final newline).
 *  - save() writes it atomically (temp file, then rename).
 *  - A watcher reloads the buffer when something else (Zed) changes the file.
 *
 * Events: 'change' (buffer text changed), 'saved' (buffer reached disk).
 * A later edit made outside wins over unsaved buffer edits: the page keeps its own
 * copy and shows its conflict banner when an 'update' arrives over local edits.
 */
export class CompanionDocument extends EventEmitter {
  private text = '';
  private diskText = '';
  private watcher: fs.FSWatcher | null = null;
  private watchTimer: ReturnType<typeof setTimeout> | null = null;
  private closed = false;
  refs = 0;

  private constructor(readonly filePath: string) { super(); }

  static open(filePath: string): CompanionDocument {
    const doc = new CompanionDocument(filePath);
    try {
      doc.diskText = fs.readFileSync(filePath, 'utf8');
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
      doc.diskText = ''; // a new file: created on first save
    }
    doc.text = doc.diskText;
    doc.startWatching();
    return doc;
  }

  getText(): string { return this.text; }
  isDirty(): boolean { return this.text !== this.diskText; }

  applyText(markdown: string): void {
    const next = matchFileConventions(this.text, markdown);
    if (next === this.text) return;
    this.text = next;
    this.emit('change');
  }

  /** Writes the buffer to disk. Resolves false when the write failed. */
  save(): boolean {
    if (!this.isDirty()) return true;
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

  /** Re-read the file and, if it differs from what we know, make it the buffer. */
  reloadFromDisk(): void {
    if (this.closed) return;
    let content: string;
    try {
      content = fs.readFileSync(this.filePath, 'utf8');
    } catch {
      return; // deleted or mid-rename; the next event will settle it
    }
    if (content === this.diskText) return; // our own write, or nothing changed
    this.diskText = content;
    if (content === this.text) return;
    this.text = content;
    this.emit('change');
  }

  close(): void {
    this.closed = true;
    if (this.watchTimer) clearTimeout(this.watchTimer);
    this.watcher?.close();
    this.watcher = null;
    this.removeAllListeners();
  }

  private startWatching(): void {
    const dir = path.dirname(this.filePath);
    const base = path.basename(this.filePath);
    try {
      // Watch the folder, not the file: editors that save by rename replace the inode.
      this.watcher = fs.watch(dir, { persistent: false }, (_event, name) => {
        if (name && name.toString() !== base) return;
        if (this.watchTimer) clearTimeout(this.watchTimer);
        this.watchTimer = setTimeout(() => { this.watchTimer = null; this.reloadFromDisk(); }, WATCH_DEBOUNCE_MS);
      });
      this.watcher.on('error', () => { /* watching is best effort; Refresh still works */ });
    } catch {
      this.watcher = null;
    }
  }
}

/** Write via a temp file in the same folder, then rename over the target. */
export function writeFileAtomic(target: string, data: string): void {
  let real = target;
  try { real = fs.realpathSync(target); } catch { /* new file */ }
  const dir = path.dirname(real);
  const tmp = path.join(dir, `.${path.basename(real)}.mdep-${process.pid}-${Date.now()}.tmp`);
  let mode: number | undefined;
  try { mode = fs.statSync(real).mode & 0o777; } catch { /* new file */ }
  try {
    fs.writeFileSync(tmp, data, { encoding: 'utf8', mode });
    fs.renameSync(tmp, real);
  } catch (err) {
    try { fs.unlinkSync(tmp); } catch { /* ignore */ }
    throw err;
  }
}
