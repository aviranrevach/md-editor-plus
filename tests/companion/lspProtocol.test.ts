import { encodeMessage, MessageReader, type JsonRpcMessage } from '../../src/companion/lspProtocol';

describe('LSP framing', () => {
  it('encodes with a byte length, not a character length', () => {
    const buf = encodeMessage({ id: 1, result: 'é😀' });
    const text = buf.toString('utf8');
    const len = Number(/Content-Length: (\d+)/.exec(text)![1]);
    expect(buf.length - buf.indexOf('\r\n\r\n') - 4).toBe(len);
  });

  it('reads messages split across chunks and several in one chunk', () => {
    const got: JsonRpcMessage[] = [];
    const reader = new MessageReader((m) => got.push(m));
    const a = encodeMessage({ id: 1, method: 'a', params: { s: 'é😀' } });
    const b = encodeMessage({ method: 'b' });
    const all = Buffer.concat([a, b]);
    reader.push(all.subarray(0, 7));
    reader.push(all.subarray(7, a.length + 3));
    reader.push(all.subarray(a.length + 3));
    expect(got.map((m) => m.method)).toEqual(['a', 'b']);
    expect((got[0].params as { s: string }).s).toBe('é😀');
  });

  it('reports a bad body and keeps reading', () => {
    const errors: string[] = [];
    const got: JsonRpcMessage[] = [];
    const reader = new MessageReader((m) => got.push(m), (e) => errors.push(e.message));
    reader.push(Buffer.from('Content-Length: 3\r\n\r\n{x}'));
    reader.push(encodeMessage({ method: 'ok' }));
    expect(errors).toHaveLength(1);
    expect(got.map((m) => m.method)).toEqual(['ok']);
  });
});
