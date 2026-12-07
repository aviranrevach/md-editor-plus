import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { CompanionDocument } from '../../src/companion/document';

let dir: string;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdep-doc-')); });
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

function open(content: string | null, name = 'a.md'): CompanionDocument {
  const file = path.join(dir, name);
  if (content !== null) fs.writeFileSync(file, content);
  return CompanionDocument.open(file);
}

describe('CompanionDocument', () => {
  it('saves edits and keeps the original final newline', () => {
    const doc = open('# A\n');
    doc.applyText('# A edited');
    expect(doc.isDirty()).toBe(true);
    expect(doc.save()).toBe(true);
    expect(fs.readFileSync(path.join(dir, 'a.md'), 'utf8')).toBe('# A edited\n');
    expect(doc.isDirty()).toBe(false);
    doc.close();
  });

  it('keeps CRLF line endings', () => {
    const doc = open('a\r\nb\r\n');
    doc.applyText('a\nb\nc');
    doc.save();
    expect(fs.readFileSync(path.join(dir, 'a.md'), 'utf8')).toBe('a\r\nb\r\nc\r\n');
    doc.close();
  });

  it('is not dirty when the applied text equals the file', () => {
    const doc = open('# A\n');
    doc.applyText('# A'); // serialiser output for an unchanged page
    expect(doc.isDirty()).toBe(false);
    doc.close();
  });

  it('creates a missing file on first save', () => {
    const doc = open(null, 'new.md');
    doc.applyText('hello');
    expect(doc.save()).toBe(true);
    expect(fs.readFileSync(path.join(dir, 'new.md'), 'utf8')).toBe('hello');
    doc.close();
  });

  it('leaves no temp files behind', () => {
    const doc = open('x\n');
    doc.applyText('y');
    doc.save();
    expect(fs.readdirSync(dir)).toEqual(['a.md']);
    doc.close();
  });

  it('writes through a symlink instead of replacing it', () => {
    const real = path.join(dir, 'real.md');
    fs.writeFileSync(real, 'one\n');
    const link = path.join(dir, 'link.md');
    fs.symlinkSync(real, link);
    const doc = CompanionDocument.open(link);
    doc.applyText('two');
    doc.save();
    expect(fs.lstatSync(link).isSymbolicLink()).toBe(true);
    expect(fs.readFileSync(real, 'utf8')).toBe('two\n');
    doc.close();
  });

  it('picks up an external change and emits change once', () => {
    const doc = open('old\n');
    const changes = jest.fn();
    doc.on('change', changes);
    fs.writeFileSync(path.join(dir, 'a.md'), 'new from zed\n');
    doc.reloadFromDisk();
    expect(doc.getText()).toBe('new from zed\n');
    expect(changes).toHaveBeenCalledTimes(1);
    doc.reloadFromDisk();
    expect(changes).toHaveBeenCalledTimes(1);
    doc.close();
  });

  it('does not echo its own write back as an external change', () => {
    const doc = open('old\n');
    doc.applyText('mine');
    doc.save();
    const changes = jest.fn();
    doc.on('change', changes);
    doc.reloadFromDisk();
    expect(changes).not.toHaveBeenCalled();
    doc.close();
  });

  it('notices changes through the file watcher', async () => {
    const doc = open('old\n');
    let timer: NodeJS.Timeout | undefined;
    const changed = new Promise<void>((resolve, reject) => {
      doc.once('change', () => resolve());
      timer = setTimeout(() => reject(new Error('no change event')), 3000);
    });
    fs.writeFileSync(path.join(dir, 'a.md'), 'watched\n');
    await changed.finally(() => clearTimeout(timer));
    expect(doc.getText()).toBe('watched\n');
    doc.close();
  });
});
