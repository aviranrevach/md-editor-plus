import { applyTextEdits, diffToEdits } from '../../src/companion/textDiff';

function check(a: string, b: string) {
  const edits = diffToEdits(a, b);
  expect(applyTextEdits(a, edits)).toBe(b);
  return edits;
}

describe('diffToEdits', () => {
  it('returns no edits for equal text', () => {
    expect(diffToEdits('a\nb\n', 'a\nb\n')).toEqual([]);
  });

  it('changes only the touched characters of one line', () => {
    const edits = check('# Title\n\nsome words here\nlast\n', '# Title\n\nsome other words here\nlast\n');
    expect(edits).toEqual([{ range: { start: { line: 2, character: 5 }, end: { line: 2, character: 5 } }, newText: 'other ' }]);
  });

  it('keeps two far-apart changes as two edits and leaves the text between untouched', () => {
    const middle = Array.from({ length: 50 }, (_, i) => `line ${i}`).join('\n');
    const a = `alpha\n${middle}\nomega\n`;
    const b = `ALPHA\n${middle}\nOMEGA\n`;
    const edits = check(a, b);
    expect(edits).toHaveLength(2);
    expect(edits[0].range.end.line).toBe(0);
    expect(edits[1].range.start.line).toBe(51);
  });

  it('inserts and deletes whole lines', () => {
    const ins = check('a\nc\n', 'a\nb\nc\n');
    expect(ins).toEqual([{ range: { start: { line: 1, character: 0 }, end: { line: 1, character: 0 } }, newText: 'b\n' }]);
    const del = check('a\nb\nc\n', 'a\nc\n');
    expect(del).toEqual([{ range: { start: { line: 1, character: 0 }, end: { line: 2, character: 0 } }, newText: '' }]);
  });

  it('handles a missing final newline and empty documents', () => {
    check('a\nb', 'a\nb\nc');
    check('a\nb\n', 'a\nb');
    check('', 'hello\n');
    check('hello\n', '');
    check('x', 'y');
  });

  it('never splits a surrogate pair', () => {
    const edits = check('a😀b\n', 'a😁b\n');
    for (const e of edits) {
      expect(e.newText).not.toMatch(/^[\udc00-\udfff]/);
      expect(e.newText).not.toMatch(/[\ud800-\udbff]$/);
    }
    check('😀\n', '😀😀\n');
  });

  it('counts columns in UTF-16 code units', () => {
    const edits = check('😀 word\n', '😀 words\n');
    expect(edits[0].range.start).toEqual({ line: 0, character: 7 });
  });

  it('is not a whole-document replace when a block moves', () => {
    const body = Array.from({ length: 30 }, (_, i) => `para ${i}\n`).join('\n');
    const a = `# H\n\n${body}\n- one\n- two\n`;
    const b = `# H\n\n${body}\n- one\n- two\n- three\n`;
    const edits = check(a, b);
    expect(edits).toHaveLength(1);
    expect(edits[0].range.start.line).toBeGreaterThan(50);
  });

  it('round-trips random edits', () => {
    let seed = 7;
    const rand = (n: number): number => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
    const words = ['alpha', 'beta', '', '# h', '- item', '😀', 'x y z', '|a|b|', '```'];
    for (let round = 0; round < 200; round += 1) {
      const lines = Array.from({ length: rand(12) }, () => words[rand(words.length)]);
      const a = lines.join('\n') + (rand(2) ? '\n' : '');
      const copy = [...lines];
      for (let k = rand(4); k > 0; k -= 1) {
        const at = rand(copy.length + 1);
        if (rand(2)) copy.splice(at, 0, words[rand(words.length)]); else copy.splice(at, 1);
      }
      if (copy.length && rand(3) === 0) copy[rand(copy.length)] += 'tail';
      const b = copy.join('\n') + (rand(2) ? '\n' : '');
      check(a, b);
    }
  });
});
