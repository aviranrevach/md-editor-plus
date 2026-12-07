# MD Editor Plus for Zed (companion editor)

Zed extensions cannot show a custom editor tab or a webview today (see
[zed-industries/zed#21208](https://github.com/zed-industries/zed/issues/21208)), so
MD Editor Plus cannot run inside Zed as an extension. This companion gives Zed users the
same block editor in **its own window**, opened from Zed with a key.

```
Zed  ──alt-m──▶  md-editor-plus-zed open $ZED_FILE  ──▶  local host (127.0.0.1)  ──▶  editor window
 ▲                                                          │  edits autosave to disk
 └──────────── Zed reloads the file when it changes ◀───────┘
```

It is the same editor UI and Markdown round trip as the VS Code extension. Only the host
differs: a small Node server in `src/companion/` replaces the VS Code custom editor.

There are two ways to use it. They share the same host and you can use both:

| | Task and key (setup below) | Zed extension (see "Zed extension") |
|---|---|---|
| Open the editor | `alt-m` runs a Zed task | Code action "Open in MD Editor Plus" |
| What the editor shows | The file on disk. Zed saves first. | The live Zed buffer, saved or not. |
| Edits in the editor | Autosave to the file | Go into the Zed buffer. You save in Zed. |
| Needs | `md-editor-plus-zed` on the PATH | The same, plus the extension |

## Requirements

- Node.js 18 or newer.
- A Chromium-family browser (Chrome, Chromium, Edge, Brave) for a chrome-less app window.
  Without one the editor opens in your default browser.
- Optional, for copy and paste on Linux: `wl-clipboard` or `xclip`. For file dialogs on Linux:
  `zenity` or `kdialog`.

## Install

```sh
git clone https://github.com/aviranrevach/md-editor-plus.git
cd md-editor-plus
npm install
npm run compile      # builds dist/webview.js and the host
npm link             # puts `md-editor-plus-zed` on your PATH
md-editor-plus-zed --help
```

Without `npm link`, use the full path to `bin/md-editor-plus-zed.js` in the task below.

## Connect it to Zed

Add a task. Open the file with the `zed: open tasks` action, or edit `~/.config/zed/tasks.json`:

```json
[
  {
    "label": "MD Editor Plus",
    "command": "md-editor-plus-zed",
    "args": ["open", "$ZED_FILE"],
    "save": "current",
    "reveal": "never",
    "hide": "always",
    "use_new_terminal": false,
    "allow_concurrent_runs": true,
    "show_summary": false,
    "show_command": false
  }
]
```

`"save": "current"` makes Zed save the open buffer first, so Zed holds no unsaved edits that
could conflict with the editor window.

Bind it to a key in `~/.config/zed/keymap.json` (`zed: open keymap file`). This binding only
applies to Markdown files:

```json
[
  {
    "context": "Editor && extension == md",
    "bindings": {
      "alt-m": ["task::Spawn", { "task_name": "MD Editor Plus" }]
    }
  }
]
```

Use `"extension == md || extension == markdown"` to cover more file types. You can also run
the task from the command palette: `task: spawn`, then `MD Editor Plus`.

The first run starts the host in the background. Later runs reuse it and open another window.
The host exits about 45 seconds after the last window closes.

## How it behaves

- **Saving.** Edits autosave to the file one second after you stop typing. The file is written
  atomically (temp file, then rename), keeps its line endings (LF or CRLF) and keeps its
  final newline.
- **Edits from Zed.** The host watches the file. When Zed saves a change, the editor window
  updates. If you have edits in the window that are not yet saved, the editor shows its
  usual conflict banner and pauses saving until you resolve it.
- **Edits in the window.** Zed reloads the file by itself, as long as the Zed buffer has no
  unsaved changes. If it does, Zed shows its own "file changed on disk" conflict. This is
  why the task saves the current buffer first.
- **"Open in Zed" button.** The toolbar button that says "Open in VS Code" in VS Code runs
  `zed <file>` here. Set `MD_EDITOR_PLUS_EDITOR` to use another editor command.
- **Theme.** "Sync with IDE" follows your operating system light or dark mode.
- **Settings.** Display settings (the Aa panel) are stored in
  `~/.config/md-editor-plus/settings.json`.
- **Diff.** "View changes" compares with git `HEAD`, or with the file as it was when the
  window opened, and opens in a second window.

### Differences from the VS Code extension

- It is a separate window, not a Zed tab. Zed splits and Zed key bindings do not apply inside it.
- Save and open dialogs use `zenity`, `kdialog` (Linux) or `osascript` (macOS) when present.
  Without them, exports save next to the document under a free name and "Browse on disk" shows
  a hint instead of a dialog. There is no native dialog on Windows yet; use
  "Open path from clipboard".
- The window can read and write files only inside the project folder (the nearest folder with
  `.git` or `.zed`, or the document's folder), plus the Claude skills folder when you install
  a skill.

## Command line

```
md-editor-plus-zed open <file.md> [--print-url]   open the editor window
md-editor-plus-zed serve                          run the host in the foreground
md-editor-plus-zed stop                           stop the background host
```

| Variable | Meaning |
|---|---|
| `MD_EDITOR_PLUS_EDITOR` | Command that opens a file in your text editor. Default `zed`. |
| `MD_EDITOR_PLUS_BROWSER` | Command that opens a URL as a window. The URL is appended. Default: a Chromium `--app` window, then the system browser. |
| `MD_EDITOR_PLUS_CONFIG_DIR` | Settings folder. Default `~/.config/md-editor-plus`. |
| `MD_EDITOR_PLUS_STATE_DIR` | Browser profile folder for the app window. |
| `MD_EDITOR_PLUS_LOCK_FILE` | Where the host publishes its port and access token. |

## Security

The host listens on `127.0.0.1` only, on a random port, and every URL carries a random
192-bit token. It rejects requests whose `Host` or `Origin` is not its own loopback
address (this blocks DNS rebinding and other sites). The lock file that holds the token is
created with mode `0600`. Pages load with a strict Content-Security-Policy.

## Zed extension (live buffer sync)

The extension in `zed-extension/` starts the same host as a Markdown language server. Zed then
shares its **unsaved buffer** with the editor window, so you do not need to save first.

```
Zed buffer  ◀──── workspace/applyEdit (small text edits) ────  editor window
    │
    └──── textDocument/didChange (full text) ────────────────▶  editor window
```

- **Open.** Put the cursor in a Markdown file and open the code actions menu
  (`editor: toggle code actions`, default `cmd-.` or `ctrl-.`). Choose **Open in MD Editor
  Plus**. The server sends `window/showDocument` with `external: true`, so Zed opens the editor
  page with your system handler, normally your default browser.
- **Zed to the editor.** Every change in the Zed buffer reaches the window a moment later. If you
  have edits in the window that Zed has not seen yet, the editor shows its usual conflict banner.
- **Editor to Zed.** Edits in the window go to Zed as `workspace/applyEdit` with a few small
  text edits, never a whole-document replace. Zed keeps your cursor, selections and undo history.
  One undo in Zed reverts one editor change.
- **Saving.** The Zed buffer is the source of truth. The server never writes the file while Zed has
  it open. Save in Zed as usual. The window says "Saved" when its edit reached the Zed buffer.
- **Closing the buffer.** If you close the file in Zed, the window follows the file on disk from
  then on and autosaves to it, as in the task mode.

### Install

1. Install the host, as in "Install" above (`npm install`, `npm run compile`, `npm link`).
2. Install Rust with [rustup](https://www.rust-lang.org/tools/install). Zed builds the extension
   itself and adds the `wasm32-wasip2` target.
3. In Zed, run `zed: install dev extension` and pick the `zed-extension/` folder of this repository.
   The first build downloads the Zed extension API and takes a few minutes. Watch `zed: open log`
   if it fails.
4. Open a Markdown file. The language server **MD Editor Plus** starts with it. Zed lists it under
   the language server menu in the status bar.

The extension does not bundle the host. It looks for it in this order:

1. `lsp.md-editor-plus-lsp.binary.path` (and `arguments`, default `["--lsp"]`) in your Zed settings.
2. `lsp.md-editor-plus-lsp.settings.host_path`, the full path to `bin/md-editor-plus-zed.js`.
   Zed runs it with its own Node.js.
3. `md-editor-plus-zed` on the PATH, run with Zed's own Node.js.

```json
{
  "lsp": {
    "md-editor-plus-lsp": {
      "settings": { "host_path": "/home/you/src/md-editor-plus/bin/md-editor-plus-zed.js" },
      "initialization_options": { "openMode": "showDocument" }
    }
  }
}
```

`openMode` is `"showDocument"` (default: Zed opens the page) or `"appWindow"` (the host opens
the Chromium `--app` window itself, as the task does). The host also uses the app window when
your Zed does not offer `window/showDocument`.

To run the server on its own, for example to read its output: `md-editor-plus-zed --lsp`. It
speaks the Language Server Protocol on stdin and stdout and logs to stderr.

### Notes

- **Registry.** The extension ID is `md-editor-plus-lsp`, which follows the registry rule for
  language-server-only extensions (no `zed` or `extension` in the ID, a `-lsp` suffix). It is
  not published to the Zed registry yet. It uses extension API 0.8.0, which is not on crates.io
  yet, so `Cargo.toml` pins the `zed_extension_api` crate to a commit of the Zed repository.
- **Both modes at once.** Do not run the task on a file while the same file is open in the
  extension window. The task window reads the disk and would show an older text than Zed's buffer.
- **Many Zed windows.** Zed runs one language server per project window, and each one has its own
  host and page URL.

## Architecture

```
src/host/                 editor-independent host logic (no vscode import)
  session.ts              the message protocol for one document, written against HostAdapter
  hostAdapter.ts          what a host must provide (files, clipboard, settings, dialogs, buffer)
  editorHtml.ts           the page markup, shared by both hosts
  lineEndings.ts          keeps LF/CRLF and the final newline
src/mdEditorPlusProvider.ts   VS Code host: HostAdapter over TextDocument + WebviewPanel
src/companion/            standalone host
  server.ts               127.0.0.1 HTTP: page, bundle, images, events (SSE) and messages (POST)
  host.ts                 HostAdapter over a file on disk
  document.ts             buffer, atomic save, file watcher
  shim.ts                 defines acquireVsCodeApi() so the webview bundle runs unchanged
  launcher.ts, cli.ts     `md-editor-plus-zed`
  sessionDocument.ts      what a page needs from its document (a file or a Zed buffer)
  lspServer.ts            language server: sync, code action, showDocument, applyEdit
  lspDocument.ts          a document that follows the Zed buffer
  lspProtocol.ts          JSON-RPC framing over stdio
  textDiff.ts             old text and new text to minimal LSP text edits
zed-extension/            Rust WASM Zed extension: starts `md-editor-plus-zed --lsp`
```
