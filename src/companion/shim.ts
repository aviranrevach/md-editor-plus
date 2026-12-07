/**
 * The script that stands in for VS Code's webview bridge. It runs before the editor
 * bundle and defines acquireVsCodeApi(), so the bundle works unchanged:
 *   page -> host : POST /<token>/s/<sid>/msg   (ordered, one at a time)
 *   host -> page : Server-Sent Events, re-posted as window 'message' events
 * It also draws host toasts and answers host prompts (confirm, clipboard).
 */
export function renderShim(opts: { base: string; editorName: string }): string {
  return `(function () {
  'use strict';
  var BASE = ${JSON.stringify(opts.base)};
  var EDITOR = ${JSON.stringify(opts.editorName)};

  // ---- page -> host, strictly in order so "edit" can never overtake "save" ----
  var chain = Promise.resolve();
  function send(message) {
    var body = JSON.stringify(message);
    chain = chain.then(function () {
      return fetch(BASE + '/msg', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: body,
        keepalive: body.length < 60000
      }).catch(function () { /* the status banner covers a dead host */ });
    });
  }
  window.acquireVsCodeApi = function () {
    var state;
    return {
      postMessage: send,
      getState: function () { return state; },
      setState: function (s) { state = s; }
    };
  };

  // ---- theme: "Sync with IDE" follows the operating system here ----
  var dark = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  function syncTheme() {
    if (document.body) document.body.classList.toggle('vscode-dark', !!(dark && dark.matches));
  }
  document.addEventListener('DOMContentLoaded', function () {
    syncTheme();
    var btn = document.getElementById('open-vscode-btn');
    if (btn) btn.setAttribute('data-tip', 'Open in ' + EDITOR + ' text editor');
  });
  if (dark && dark.addEventListener) dark.addEventListener('change', syncTheme);

  // ---- toasts ----
  var host;
  function ensureHost() {
    if (host) return host;
    var style = document.createElement('style');
    style.textContent =
      '#mdep-toasts{position:fixed;left:50%;bottom:20px;transform:translateX(-50%);z-index:99999;display:flex;flex-direction:column;gap:8px;align-items:center;pointer-events:none}' +
      '.mdep-toast{pointer-events:auto;display:flex;gap:12px;align-items:center;background:#202020;color:#fff;font:13px/1.4 system-ui,sans-serif;padding:9px 14px;border-radius:8px;box-shadow:0 4px 18px rgba(0,0,0,.3);max-width:80vw}' +
      '.mdep-toast.error{background:#8c1d1d}' +
      '.mdep-toast button{font:inherit;background:#fff;color:#202020;border:0;border-radius:5px;padding:3px 10px;cursor:pointer}';
    document.head.appendChild(style);
    host = document.createElement('div');
    host.id = 'mdep-toasts';
    document.body.appendChild(host);
    return host;
  }
  function toast(text, level, action, onAction, ms) {
    var el = document.createElement('div');
    el.className = 'mdep-toast' + (level === 'error' ? ' error' : '');
    var label = document.createElement('span');
    label.textContent = text;
    el.appendChild(label);
    function close() { if (el.parentNode) el.parentNode.removeChild(el); }
    if (action) {
      var b = document.createElement('button');
      b.textContent = action;
      b.onclick = function () { onAction(true); close(); };
      el.appendChild(b);
    }
    ensureHost().appendChild(el);
    setTimeout(function () { close(); if (onAction) onAction(false); }, ms || (level === 'error' ? 8000 : 3500));
  }
  function reply(id, value) { send({ type: 'hostReply', id: id, value: value }); }

  function onPrompt(m) {
    var answered = false;
    function once(v) { if (!answered) { answered = true; reply(m.id, v); } }
    if (m.kind === 'toast') { toast(m.text, m.level); return; }
    if (m.kind === 'toastAction') { toast(m.text, 'info', m.action, once, 15000); return; }
    if (m.kind === 'confirm') { once(window.confirm(m.text)); return; }
    if (m.kind === 'clipboardWrite') {
      (navigator.clipboard ? navigator.clipboard.writeText(m.text) : Promise.reject())
        .then(function () { once(true); }, function () { toast('Could not copy: install wl-clipboard or xclip.', 'error'); once(false); });
      return;
    }
    if (m.kind === 'clipboardRead') {
      (navigator.clipboard ? navigator.clipboard.readText() : Promise.reject())
        .then(function (t) { once(t); }, function () { toast('Could not read the clipboard: install wl-clipboard or xclip.', 'error'); once(''); });
    }
  }

  // ---- host -> page ----
  var banner;
  function status(text) {
    if (!text) { if (banner && banner.parentNode) banner.parentNode.removeChild(banner); banner = null; return; }
    if (!banner) {
      banner = document.createElement('div');
      banner.style.cssText = 'position:fixed;top:0;left:0;right:0;z-index:99999;background:#8c1d1d;color:#fff;font:13px system-ui,sans-serif;padding:6px 12px;text-align:center';
      (document.body || document.documentElement).appendChild(banner);
    }
    banner.textContent = text;
  }
  var es = new EventSource(BASE + '/events');
  es.onopen = function () { status(''); };
  es.onerror = function () {
    status('Lost connection to the MD Editor Plus host. Edits are not being saved. Reopen this file from ' + EDITOR + '.');
  };
  es.onmessage = function (e) {
    var m;
    try { m = JSON.parse(e.data); } catch (_) { return; }
    if (m && m.type === 'hostPrompt') { onPrompt(m); return; }
    window.postMessage(m, window.location.origin);
  };
})();
`;
}
