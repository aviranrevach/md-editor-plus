/**
 * Turns "old text → new text" into a few small LSP text edits, so Zed keeps the cursor,
 * the selections and the undo history of everything the edit did not touch. A whole
 * document replace would reset all of them.
 *
 * Positions are LSP positions: zero-based line, UTF-16 code unit column. Lines end at "\n".
 */
export interface Position { line: number; character: number }
export interface Range { start: Position; end: Position }
export interface TextEdit { range: Range; newText: string }

/** Above this many cells the line diff is skipped and the changed block is one edit. */
const MAX_LCS_CELLS = 4_000_000;

/** Lines with their "\n" kept, so joining them gives the text back. */
function splitLines(text: string): string[] {
  return text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
}

function lineStarts(text: string): number[] {
  const starts = [0];
  for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) starts.push(i + 1);
  return starts;
}

function positionAt(starts: number[], offset: number): Position {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid] <= offset) lo = mid; else hi = mid - 1;
  }
  return { line: lo, character: offset - starts[lo] };
}

function offsetAt(starts: number[], text: string, pos: Position): number {
  if (pos.line >= starts.length) return text.length;
  return Math.min(starts[pos.line] + pos.character, text.length);
}

/** Matching line runs between `a` and `b`, as the changed blocks between them. */
function changedBlocks(a: string[], b: string[]): Array<[number, number, number, number]> {
  const n = a.length;
  const m = b.length;
  if (n === 0 || m === 0 || n * m > MAX_LCS_CELLS) return [[0, n, 0, m]];
  const w = m + 1;
  // lcs[i * w + j] = length of the longest common subsequence of a[i..] and b[j..].
  const lcs = new Uint32Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      lcs[i * w + j] = a[i] === b[j]
        ? lcs[(i + 1) * w + j + 1] + 1
        : Math.max(lcs[(i + 1) * w + j], lcs[i * w + j + 1]);
    }
  }
  const blocks: Array<[number, number, number, number]> = [];
  let i = 0;
  let j = 0;
  let open: [number, number] | null = null;
  const close = (): void => {
    if (open) { blocks.push([open[0], i, open[1], j]); open = null; }
  };
  while (i < n || j < m) {
    if (i < n && j < m && a[i] === b[j]) { close(); i += 1; j += 1; continue; }
    if (!open) open = [i, j];
    if (j < m && (i >= n || lcs[i * w + j + 1] >= lcs[(i + 1) * w + j])) j += 1; else i += 1;
  }
  close();
  return blocks;
}

function isHighSurrogate(code: number): boolean { return code >= 0xd800 && code <= 0xdbff; }
function isLowSurrogate(code: number): boolean { return code >= 0xdc00 && code <= 0xdfff; }

/** Edits that turn `oldText` into `newText`. Empty when they are equal. */
export function diffToEdits(oldText: string, newText: string): TextEdit[] {
  if (oldText === newText) return [];
  const a = splitLines(oldText);
  const b = splitLines(newText);
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head += 1;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail += 1;

  const starts = lineStarts(oldText);
  // Character offset where line k begins in each text.
  const oldOffsets: number[] = [0];
  for (const line of a) oldOffsets.push(oldOffsets[oldOffsets.length - 1] + line.length);
  const newOffsets: number[] = [0];
  for (const line of b) newOffsets.push(newOffsets[newOffsets.length - 1] + line.length);

  const midA = a.slice(head, a.length - tail);
  const midB = b.slice(head, b.length - tail);
  const edits: TextEdit[] = [];
  for (const [i0, i1, j0, j1] of changedBlocks(midA, midB)) {
    let oldStart = oldOffsets[head + i0];
    let oldEnd = oldOffsets[head + i1];
    let replacement = newText.slice(newOffsets[head + j0], newOffsets[head + j1]);
    // Trim what the block shares at both ends, down to single characters.
    const removed = oldText.slice(oldStart, oldEnd);
    let pre = 0;
    const maxPre = Math.min(removed.length, replacement.length);
    while (pre < maxPre && removed.charCodeAt(pre) === replacement.charCodeAt(pre)) pre += 1;
    if (pre > 0 && isHighSurrogate(removed.charCodeAt(pre - 1))) pre -= 1;
    let post = 0;
    const maxPost = Math.min(removed.length, replacement.length) - pre;
    while (post < maxPost && removed.charCodeAt(removed.length - 1 - post) === replacement.charCodeAt(replacement.length - 1 - post)) post += 1;
    if (post > 0 && isLowSurrogate(removed.charCodeAt(removed.length - post))) post -= 1;
    oldStart += pre;
    oldEnd -= post;
    replacement = replacement.slice(pre, replacement.length - post);
    if (oldStart === oldEnd && replacement === '') continue;
    edits.push({
      range: { start: positionAt(starts, oldStart), end: positionAt(starts, oldEnd) },
      newText: replacement,
    });
  }
  return edits;
}

/** Apply LSP edits (all positions refer to `text`) and return the result. */
export function applyTextEdits(text: string, edits: TextEdit[]): string {
  const starts = lineStarts(text);
  const spans = edits
    .map((e) => ({ from: offsetAt(starts, text, e.range.start), to: offsetAt(starts, text, e.range.end), text: e.newText }))
    .sort((x, y) => x.from - y.from || x.to - y.to);
  let out = '';
  let at = 0;
  for (const s of spans) {
    out += text.slice(at, s.from) + s.text;
    at = s.to;
  }
  return out + text.slice(at);
}
