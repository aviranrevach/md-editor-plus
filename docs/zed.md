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

## Roadmap

Phase 2 is a Zed extension that ships this host as a Markdown language server. That gives
live sync with the unsaved Zed buffer (no save needed) and a code action to open the editor.
It is not part of this phase.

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
```
