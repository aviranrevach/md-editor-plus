import { renderEditorHtml, escapeHtml } from '../../src/host/editorHtml';

describe('renderEditorHtml', () => {
  const html = renderEditorHtml({
    fileName: 'a<b>"&.md',
    scriptSrc: '/dist/webview.js',
    nonce: 'N0NCE',
    csp: "default-src 'none';",
    beforeBundle: '<script src="/shim.js"></script>',
  });

  it('escapes the file name', () => {
    expect(html).toContain('title="a&lt;b&gt;&quot;&amp;.md"');
    expect(html).not.toContain('a<b>');
  });
  it('puts the CSP, the shim and then the bundle in order', () => {
    expect(html).toContain(`<meta http-equiv="Content-Security-Policy" content="default-src 'none';">`);
    expect(html.indexOf('/shim.js')).toBeLessThan(html.indexOf('/dist/webview.js'));
    expect(html).toContain('<script nonce="N0NCE" src="/dist/webview.js"></script>');
  });
  it('keeps the element ids the bundle looks up', () => {
    for (const id of ['toolbar', 'editor', 'source-editor', 'save-indicator', 'open-vscode-btn', 'settings-panel']) {
      expect(html).toContain(`id="${id}"`);
    }
  });
  it('escapeHtml handles all five characters', () => {
    expect(escapeHtml(`&<>"'`)).toBe('&amp;&lt;&gt;&quot;&#39;');
  });
});
