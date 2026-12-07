//! MD Editor Plus for Zed.
//!
//! Zed extensions cannot show a custom editor or a webview, so the editor itself runs in its
//! own window. This extension only starts the companion host as a Markdown language server.
//! The host is not bundled (Zed's registry rules forbid bundling a language server): it is
//! found in the user's environment, the way the docs ask for.
//!
//! Where the host comes from, first match wins:
//!   1. `lsp.md-editor-plus-lsp.binary.path` in Zed settings, run as given.
//!   2. `lsp.md-editor-plus-lsp.settings.host_path`, a path to `md-editor-plus-zed.js`,
//!      run through Zed's own Node.js.
//!   3. `md-editor-plus-zed` on the PATH (from `npm link`), run through Zed's own Node.js.

use zed_extension_api::{self as zed, serde_json, settings::LspSettings, LanguageServerId, Result};

const SERVER_ID: &str = "md-editor-plus-lsp";
const HOST_COMMAND: &str = "md-editor-plus-zed";
const LSP_FLAG: &str = "--lsp";

const NOT_FOUND: &str = "MD Editor Plus: the host `md-editor-plus-zed` was not found. \
Install it (git clone https://github.com/aviranrevach/md-editor-plus, then `npm install`, \
`npm run compile` and `npm link`), or set \
`lsp.md-editor-plus-lsp.settings.host_path` to the full path of bin/md-editor-plus-zed.js. \
See docs/zed.md.";

struct MdEditorPlusExtension;

/// The `host_path` string from `lsp.md-editor-plus-lsp.settings`, if the user set one.
fn host_path_setting(settings: &Option<serde_json::Value>) -> Option<String> {
    settings
        .as_ref()?
        .get("host_path")?
        .as_str()
        .map(str::trim)
        .filter(|p| !p.is_empty())
        .map(str::to_string)
}

/// Where the host script is, if it is not set by a binary override.
fn find_host_script(host_path: Option<String>, worktree: &zed::Worktree) -> Result<String> {
    host_path
        .or_else(|| worktree.which(HOST_COMMAND))
        .ok_or_else(|| NOT_FOUND.to_string())
}

impl zed::Extension for MdEditorPlusExtension {
    fn new() -> Self {
        MdEditorPlusExtension
    }

    fn language_server_command(
        &mut self,
        language_server_id: &LanguageServerId,
        worktree: &zed::Worktree,
    ) -> Result<zed::Command> {
        let settings = LspSettings::for_worktree(SERVER_ID, worktree).ok();
        let env = worktree.shell_env();

        // 1. An explicit binary in the user's settings wins.
        if let Some(binary) = settings.as_ref().and_then(|s| s.binary.as_ref()) {
            if let Some(path) = binary.path.clone() {
                return Ok(zed::Command {
                    command: path,
                    args: binary
                        .arguments
                        .clone()
                        .unwrap_or_else(|| vec![LSP_FLAG.to_string()]),
                    env,
                });
            }
        }

        // 2 and 3. A script run through the Node.js that Zed manages.
        let host_path = settings.as_ref().and_then(|s| host_path_setting(&s.settings));
        let script = find_host_script(host_path, worktree)?;
        let _ = language_server_id; // one server per extension; the id is always SERVER_ID
        Ok(zed::Command {
            command: zed::node_binary_path()?,
            args: vec![script, LSP_FLAG.to_string()],
            env,
        })
    }
}

zed::register_extension!(MdEditorPlusExtension);
