import { fsToUrlPath, isInside, urlPathToFs, findProjectRoot } from '../../src/companion/paths';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

describe('url paths', () => {
  it('round-trips awkward names', () => {
    const p = '/home/me/My Notes/ünï #1/a b.md';
    expect(urlPathToFs(fsToUrlPath(p))).toBe(p);
    expect(fsToUrlPath(p)).not.toMatch(/[ #]/);
  });
  it('rejects malformed escapes and NUL', () => {
    expect(urlPathToFs('/a/%E0%A4%A')).toBeNull();
    expect(urlPathToFs('/a/%00')).toBeNull();
  });
});

describe('isInside', () => {
  it('accepts the root and children', () => {
    expect(isInside('/a/b', '/a/b')).toBe(true);
    expect(isInside('/a/b', '/a/b/c/d')).toBe(true);
  });
  it('rejects siblings and parents', () => {
    expect(isInside('/a/b', '/a/bc')).toBe(false);
    expect(isInside('/a/b', '/a')).toBe(false);
    expect(isInside('/a/b', '/a/b/../c')).toBe(false);
  });
});

describe('findProjectRoot', () => {
  it('finds the folder holding .git or .zed', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mdep-root-'));
    fs.mkdirSync(path.join(root, '.zed'));
    fs.mkdirSync(path.join(root, 'docs', 'deep'), { recursive: true });
    expect(findProjectRoot(path.join(root, 'docs', 'deep', 'x.md'))).toBe(root);
    fs.rmSync(root, { recursive: true, force: true });
  });
});
