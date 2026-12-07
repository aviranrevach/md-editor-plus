// The editor's Markdown serialiser always emits "\n" and drops the file's final
// newline. VS Code hides both through its TextDocument (it keeps the document's EOL
// and the edit is a range replace). A host that writes straight to disk must restore
// them, otherwise every save rewrites the last line in git.

/** The dominant line ending of `text`, "\r\n" or "\n" (default "\n"). */
export function detectEol(text: string): '\r\n' | '\n' {
  const crlf = (text.match(/\r\n/g) ?? []).length;
  const lf = (text.match(/\n/g) ?? []).length - crlf;
  return crlf > lf ? '\r\n' : '\n';
}

/**
 * Make `next` (serialiser output) follow the conventions of `prev` (what is on
 * disk now): same line ending, and a final newline if `prev` had one.
 * Content that is empty stays empty.
 */
export function matchFileConventions(prev: string, next: string): string {
  if (next === '') return next;
  const eol = detectEol(prev);
  let out = next.replace(/\r\n/g, '\n');
  const prevEndsWithNewline = /\n$/.test(prev);
  if (prevEndsWithNewline && !out.endsWith('\n')) out += '\n';
  if (!prevEndsWithNewline && prev !== '' && out.endsWith('\n')) {
    // The file had no final newline; do not introduce one.
    out = out.replace(/\n+$/, '');
  }
  return eol === '\r\n' ? out.replace(/\n/g, '\r\n') : out;
}
