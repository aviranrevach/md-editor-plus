import type { EventEmitter } from 'events';

/**
 * What a CompanionHost needs from the document behind one page. Two kinds exist:
 *  - CompanionDocument: a file on disk, watched for outside changes.
 *  - LspDocument: a live Zed buffer, kept in step through the language server.
 * Events: 'change' (the buffer text changed under the page) and 'saved'.
 */
export interface SessionDocument extends EventEmitter {
  readonly filePath: string;
  getText(): string;
  isDirty(): boolean;
  /** Replace the whole buffer with `markdown` (the serialiser's output). */
  applyText(markdown: string): void | Promise<void>;
  /** Flush to disk. Resolves false when the write failed. */
  save(): boolean | Promise<boolean>;
}
