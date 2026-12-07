import { detectEol, matchFileConventions } from '../../src/host/lineEndings';

describe('detectEol', () => {
  it('defaults to LF', () => { expect(detectEol('')).toBe('\n'); expect(detectEol('a\nb\n')).toBe('\n'); });
  it('detects CRLF', () => { expect(detectEol('a\r\nb\r\n')).toBe('\r\n'); });
  it('uses the majority for mixed files', () => { expect(detectEol('a\r\nb\nc\n')).toBe('\n'); });
});

describe('matchFileConventions', () => {
  it('restores the final newline the serialiser drops', () => {
    expect(matchFileConventions('# A\n', '# A edited')).toBe('# A edited\n');
  });
  it('does not add a final newline to a file that had none', () => {
    expect(matchFileConventions('# A', '# A\n')).toBe('# A');
  });
  it('keeps CRLF files CRLF', () => {
    expect(matchFileConventions('a\r\nb\r\n', 'a\nb\nc')).toBe('a\r\nb\r\nc\r\n');
  });
  it('does not double the newline when it is already there', () => {
    expect(matchFileConventions('a\n', 'a\nb\n')).toBe('a\nb\n');
  });
  it('leaves new and emptied files alone', () => {
    expect(matchFileConventions('', 'hello')).toBe('hello');
    expect(matchFileConventions('hello\n', '')).toBe('');
  });
});
