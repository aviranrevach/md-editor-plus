# Change Log

All notable changes to **MD Editor Plus** are documented here.
The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- **Zed companion** — `md-editor-plus-zed` opens the block editor in its own window for any Markdown file, so Zed users can use it too (Zed extensions cannot host a custom editor yet). It runs a local host on `127.0.0.1`, autosaves to the file with its line endings and final newline kept, and follows edits made in Zed. Bind it to a key with a Zed task: see [docs/zed.md](docs/zed.md).

### Developer

- The VS Code host is split from the editor logic. The message protocol now lives in `src/host/` behind a `HostAdapter` interface; the VS Code provider is an adapter over it. No change for VS Code users.

## [0.9.4] - 2026-11-15

### Added

- **Image paths** — local images show their absolute file path underneath, with buttons to copy the path and reveal it in the file manager. The path is never included when copying the page or exporting. Toggle it with the "Show image paths" display setting (`mdEditorPlus.showImagePaths`).

## [0.9.3] - 2026-11-01

### Developer

- Merging to `main` now publishes to the VS Code Marketplace and Open VSX automatically (`.github/workflows/publish.yml`): it runs the tests, bumps the patch version, publishes, tags the commit and creates a GitHub release with the `.vsix` attached. The release notes come from this file's section for the version. No user-facing changes.

## [0.9.2] - 2026-11-01

### Added

- **Frontmatter fields row** — a row above the document shows the frontmatter fields, with a toolbar toggle to show or hide it. The default is set by `mdEditorPlus.frontmatterVisible`.
- **Open in VS Code's native editor** — a toolbar button opens the current file in the regular VS Code text editor.
- **Mermaid diagram rendering** — fenced `mermaid` blocks render as diagrams. Newlines in the block's source are now encoded safely so markdown-it no longer breaks them.
- **Notion-style math equations** — `/math`, `/latex`, `/equation`, and `/公式` now surface **Block equation**, **Inline equation**, and **Block equation · Turn into** commands with a rendered KaTeX preview beside the picker. Inline insertion works at the cursor or from selected text; conversion preserves the current block text as LaTeX. Equations also support `$$...$$`, `⌘/Ctrl+Shift+E`, and the bubble menu's **√x** action; render locally with KaTeX; support `$...$`, `$$...$$`, `\(...\)`, `\[...\]`, and mhchem `\ce` / `\pu`; and round-trip to Markdown without becoming images or HTML. Click-to-edit provides live preview, source copy, arrow-key exit, and inline-to-block conversion. Formula source is included in search and copy; rendered math also works in read-only pages, boards, rendered diffs, and standalone HTML/PDF exports.
- **Copy & Copy as plain text (c23)** — the selection toolbar can copy your selection with formatting intact (**Copy**) or as clean unformatted text (**Copy as plain text**), fixing selections that used to paste in with the wrong styling. Both live in the ⋯ menu (see below). (c23)
- **Delete a property from the column menu (c3)** — the board table's column **⋯** menu gained **Delete property**, so a column can be removed from where you're already looking at it instead of only from the Properties popover. It drops the column and its values on every card, and asks for confirmation first when cards actually hold data (naming how many). Unavailable for the built-in Title, Status and Description fields. (c3)

### Changed

- **Sort is now a dropdown in the column menu (c4)** — the column **⋯** menu's *Sort* row shows the column's current sort at a glance (**None**, **Ascending**, **Descending**) and its flyout offers those same three choices with a ✓ on the active one. Previously it read *Ascending · Descending · Clear sort* with no indication of what was in effect, so you had to sort and watch the table to find out. Picking *None* clears the sort — and on a column that isn't the sorted one it now correctly does nothing, instead of clearing the sort another column owned. (c4)

- **Slimmer selection toolbar** — the floating text toolbar is now two tidy rows: character formatting on top (Bold, Italic, Underline, Strikethrough, Inline code), and Link, Text color, Highlight, Emoji plus a **⋯** menu below. The standalone AI button and the two Copy buttons moved into that **⋯** menu (**Turn into**, **Turn into using AI**, **Copy**, **Copy as plain text**), so the bar covers less of your text.

### Fixed

- **Relative links open from the link popover** — clicking a relative markdown link (like `./other.md` or `docs/spec.md`) now opens the file, resolving it against the document's folder and the workspace root. Markdown files open in MD Editor Plus and other files in the default editor. A missing file shows an error instead of doing nothing.
- **Kanban boards follow the light/dark theme** — board colours now respect the active theme instead of staying in one mode.
- **HTML/PDF export keeps images outside the document folder** — images located outside the document's own folder are now embedded instead of dropped.
- **Toolbar icons** — the VS Code and Copy as plain text icons now match the monochrome style of the rest of the toolbar.
- **Pasting into a card description no longer shows raw code in board views (c9)** — a description is edited in the side panel with the *full* block editor, so it can hold headings, lists, tables, fenced code and pasted rich text. The table view's **Description** column and the kanban card preview only understood *inline* Markdown, so every block construct was printed as literal syntax — a pasted code block showed its ` ``` ` fences, a table showed its `|` pipes, a list showed its bullets. It looked correct in the panel and wrong on the board. Both previews now flatten the block layer first: a code block reads as `code`, a table as its cell values, headings and list markers drop away, and lines join with ` • `. Inline styling (bold, italic, links, color, thumbnails) still renders as before. (c9)
- **Resized images and pasted links render in board previews (c9)** — a resized image is stored as `<img src="…" width="N">` and a pasted link can keep its `<a href="…">` tag; board cells printed both as raw tags. They now render as a thumbnail and a real link.
- **Search scroll in Code view (c58)** — searching in Code view updated the match counter but never scrolled to the match. Its code block could silently become its own (never-scrolling) scroll container, and the jump ran before the line-number gutter finished redrawing. Find now scrolls to the match in Code view. (c58)
- **Arrowing through a long menu now scrolls it (c53)** — in the block picker (`+` / `⌘/` / the drag-handle actions and its *Turn into ▸* flyout), holding ↓ moved the highlight but never scrolled the list, so the selected row walked off the bottom and slid behind the sticky footer — you were navigating blind. The menu now follows the highlight, keeping the active row clear of the footer, and scrolls only when the row is genuinely out of view. (c53)
- **Card description: no missing cursor, and one empty-state hint instead of two (c25)** — two problems in the card side panel's description. **The cursor:** read-only was read once when the panel opened and then re-applied on every re-render (any property / status / tag edit re-renders it), so a read-only toggle after opening was never noticed — the description kept getting re-locked and clicking it gave no blinking cursor and no typing. Worse, a panel opened while locked kept throwaway save callbacks, so after unlocking you could type and every keystroke was silently discarded. The panel now reads the live read-only state on every render and checks it again on each save. **The hint:** the empty description showed *both* "Add a description to this card…" and "Start writing, or press / for commands" printed over each other. The second came from the click-below-to-add-a-block hint added in c51, which the earlier c50 fix didn't cover. Clicking below the description still adds a block; only the duplicate hint is gone. (c25)
- **A pasted or inserted board can no longer steal another board's identity (c59)** — every board carries an `id` on its `board:start` marker, and two boards sharing one make the app treat them as the same board: focus, scroll and measure work aimed at one could land on the other. Copying a board and pasting it reproduced its id verbatim, and inserting a board from the picker rolled a random id without checking the ids already in the file. A pasted board that collides now gets a fresh id (its content untouched), inserting mints against the ids already present, and the kanban "add column" step targets its *own* board directly instead of looking one up by id. The **Duplicate** action on the drag handle already re-minted correctly and is unchanged. (c59)
- **Status options no longer get "linked" — and you can reorder them (c19)** — editing a board status used to be able to silently change a *different* status with the same name, there was no way to reorder statuses, and the behavior differed by entry point. Three fixes, all at the shared options editor so every entry point (the table column header **and** the ⋯ → Properties → Edit options menu) and every field kind (the built-in **Status** and custom status fields) get them at once: (1) two options on a field can never share a name — renaming onto an existing name is rejected with a brief shake instead of merging them; (2) **drag a status by its grip to reorder it** — each option row shows an always-visible ⠿ grip (matching the table row grip); a blue drop-line shows where it lands; for the built-in Status this also sets the kanban column order; (3) the Properties-menu "Edit options" path is confirmed working end-to-end, including the new-field "States" editor, which now enforces the same uniqueness + reorder rules. (c19)
- **Floating popovers/menus no longer jump to the top-left corner** — when a popover's anchor was removed from the page while the popover was open (e.g. adding a status option re-renders the board and replaces the column header it was anchored to), a size change could re-measure the now-detached anchor as position `(0,0)` and fling the popover to the corner. Placement now keeps the current position when the anchor is gone, protecting every popover and menu that uses the shared positioning helper. (c19)
- **No more false "changed outside the editor" banner while editing a card description (c41)** — editing a board card's description could pop the conflict banner claiming the file was changed elsewhere, when *both* changes were your own. The card-description edit takes a long, double-debounced path (detached editor → board → main editor), so the host's echo of an *earlier* keystroke could arrive late and out of order — after the editor had already moved on — and get mistaken for an external write. The webview now remembers the **last several versions it sent** (not just the most recent one) and recognizes a stale, reordered echo as its own, deduping it instead of raising a conflict. Genuinely external changes still surface the banner. (c41)

### Developer

- The column menu reuses the Properties panel's `deleteFieldWithConfirm`, and `deleteFieldFromBoard` now routes through `boardOps.deleteField` — so a deleted field is also scrubbed from every view (columns, hidden, sort, groupBy, widths) on *both* entry points, instead of leaving dangling references behind on the Properties path. `menu.ts` renders an item's `trailing` element before the submenu caret so a value hint reads "Sort  Ascending ›" (10 tests in `boardColumnMenu.test.ts`).
- New `boardBodyPreview.ts` — a pure `flattenMarkdownLines()` / `flattenMarkdownToInline()` shared by the table Description column and the kanban card preview, so both views agree on how a body reads as one line (38 tests).
- `menuPosition.ts` gains `computeListScrollTop()` (pure, 14 tests) + `scrollRowIntoView()` for keyboard-nav scrolling — it already owned the height cap and `.is-scroll` that create the scroll container. It moves `scrollTop` rather than calling `scrollIntoView()`, which can scroll the page and trip the popover registry's window-scroll dismissal, closing the menu being navigated. The c34 guardrail now also asserts menus don't hand-roll this.
- `boardInlineRender.ts` hardens rendered links: only `http`, `https`, `mailto` and `tel` schemes (plus relative paths and anchors) become a live `href` — `javascript:` and `data:` URLs are dropped while the link text still renders.
- Board id de-duplication (c59) runs in the board node's `transformPasted` — clipboard and drop only, never on load, so opening a file that already contains a collision can't dirty it (the c28/c56 phantom-dirty family). Reordering a board by dragging keeps its id; an Option-drag (Ctrl elsewhere) is a real duplicate and gets a fresh one. That copy-vs-move test reads the modifier off the **drop** event, matching what ProseMirror itself does — `view.dragging.move` is frozen at dragstart and is stale the moment you press Option mid-drag, which is how option-dragging actually happens. New `boardIdOf()` / `replaceBoardId()` in `boardModel.ts` swap the id surgically instead of a parse → serialize round-trip that would renormalize the region. The block-format reference now tells AI authors the board id must be unique — regenerate an installed blocks skill (⋯ → **Create blocks skill…**) to pick that up, since the shipped copy hardcoded `b1`. 26 new tests.

## [0.9.1] - 2026-07-01

### Changed

- **Exports are now self-contained (c15)** — **Export to HTML** and **Export to PDF** now embed every local image directly in the file as a `data:` URI. The exported file is fully portable — images show even when it's moved, emailed, or opened outside your workspace. Previously images pointed at internal editor URLs that only resolved inside VS Code, so a standalone export showed blank/broken images.

### Fixed

- **Export to PDF now works when a browser is already open (c15)** — PDF export shells out to headless Chrome/Edge, which on modern browsers shares your everyday profile. If that browser was already running, the profile was locked and the export silently produced nothing. It now renders in a private throwaway profile, so the PDF is created whether or not your browser is open. (c15)
- **Boards export cleanly (c15)** — exporting a board-heavy document used to dump all the interactive chrome into the static file: the view switcher, `+ New card` / `+ Add row` buttons, `⋯` menus, drag handles, and hidden layout mirrors that duplicated card and column text as loose runs. Exports now strip that chrome and keep the board's active view (kanban stays kanban, table stays table) with its real content — status/tag pills, card text, everything. (c15)

### Developer

- The `.vsix` package no longer bundles the `.worktrees/` dev folder — added it to `.vscodeignore`. The packaged extension dropped from 378 files (10.67 MB) to 29 files (4.71 MB).

## [0.9.0] - 2026-07-01

### Added

- **Rendered two-pane diff (c57)** — the diff view now renders both sides through the
  editor — formatted text, callouts, boards, images — instead of VS Code's
  plain-text diff. Changed blocks are tinted, paired blocks align with filler
  gaps, and a change rail jumps between edits.

### Changed

- The diff (↔) toolbar action now opens the rendered two-pane diff in a panel
  beside the editor, replacing the native text diff.

### Fixed

- **Diff-map rail now shows real changes (c55 fix)** — the structure-map change rail was marking *every* block as "added" (green) on every document, even with no changes since your last commit, and it never showed modified or removed. Its base side was computed by re-parsing the committed text the wrong way and silently came up empty, so everything read as new. It now renders the base through the editor's real load path and compares correctly — added (green), modified (amber), removed (red), and nothing at all when a file genuinely matches its last commit. (c55)
- **Catastrophic saves are now refused, not written (c48)** — a last line of defense for the save data-loss family. A save that would replace your real content with **nothing**, or make an entire **board vanish** (the c37 fragment signature), is now **refused at the write path** instead of being silently written to disk while the editor claims "Saved" — the untouched content snaps straight back into the editor so nothing diverges. Only these never-legitimate writes are blocked; ordinary edits, row deletions, and shrinking a doc are untouched. The rarer "reverted on open" path stays instrumented (it needs a live repro before a root-cause fix). (c48)
- **"Turn into" (and Delete / Duplicate) on the dragger for every block type (c49)** — clicking a block's **⠿ dragger** now opens the full action menu — **Turn into · Duplicate · Delete** — for *all* block types, including boards, images, diagrams, dividers, and toggles. The menu used to silently fall back to "insert a new block" over those (atomic) blocks because it couldn't locate the block under the handle; it now finds the block reliably. (c49)
- **Board cells respect read-only (c47)** — turning **read-only** on now truly locks the whole board. Previously a board's text cells and column headers stayed editable after the toggle (their edit listeners went stale), which let you keep editing a "locked" doc and masked c44. Cell and header editing now check read-only **live** and refuse to enter edit mode, and the board re-renders the instant you flip the switch — both ways — so its add-row / edit affordances always match the lock state. (c47)
- **Toggles stay intact across saves** — a collapsible toggle no longer duplicates its title text (`ToggleToggleToggle…`) or doubles a following horizontal rule (`---`) every time the file is saved. The toggle's summary is now kept out of its body when parsed, and a blank line is emitted after the block so a trailing `---` isn't absorbed into it.
- **Opening the diff no longer marks the file "modified" (c56)** — clicking **Show Diff** (the ↔ toggle) used to flip a clean file to *modified* without you changing anything — and only from one pane when the file was open in two, since each pane serialized its own model slightly differently. The diff was writing the webview's current text back into the document just to capture unsaved edits. It no longer does: the diff is a read-only preview that takes the webview's live text straight into its "current" side, so unsaved sections still show (the c54 behavior) but your document is never touched. (c56)

## [0.8.0] - 2026-06-25

### Added

- **Diff map — change marks on the structure rail (c55)** — the structure-map rail now paints a VS Code-minimap-style overview of what's changed since your last commit: **green** for added blocks, **amber** (`#F5A623`) for modified, **red** for removed (a short stub at the seam). Each mark sits at its block's real rendered position — **click one to jump** there (a removed-block mark jumps to where it was), **hover** for "Added / Modified / Removed". Marks recompute as you type and after each save, recolor per theme, show only when there are changes vs your last commit, and hide in Code view with the rest of the rail. For files not in git, they fall back to comparing against the on-disk / session version. (c55)
- **Structure map — navigation rail (c54)** — a slim rail down the right edge of the editor showing a **tick for every heading** (wider/bolder for H1, fainter for H3) plus a **translucent box** marking your current viewport. **Click a tick** to jump to that heading, **drag the box** to scroll, **hover a tick** for its text. Toggle it from the new toolbar button (next to Outline); your on/off choice persists like the other view settings. It reuses the document outline (so it never re-scans the page), recolors to match every theme, and tucks away automatically in Code view. (c54)
- **Formatting toolbar inside board cells (c52)** — selecting a word while editing a board **text cell** (or a text property in the **side panel**) now pops a small formatting toolbar, the board's counterpart to the document bubble menu. It offers **Bold · Italic · Strikethrough · Inline code · Highlight · Link · Text color** — each wraps your selection in the matching markdown, which renders as styled text the moment you click away (building on the c27 inline-style rendering). **Link** drops a `[text](url)` with the `url` ready to type over, right in the cell — no popup. Every action keeps your cursor in the cell, so the edit is never interrupted. Structural labels (column / board / field names) and the plain-input kanban card title are intentionally left out, so styling can never corrupt a column's identity. (c52)

### Fixed

- **Full diff now catches unsaved edits and renders as a real diff (c54)** — two fixes to **Show Diff**. First, edits you just typed are flushed into the document before the diff opens, so a brand-new section is no longer invisible in the comparison. Second, both sides of the diff now open in VS Code's **native text-diff editor** (red/green line markers) instead of two rendered MD Editor Plus webviews — the panes used to claim the `*.md` custom editor, which showed no diff highlighting and broke the base-side image (a text diff shows the raw markdown instead). (c54)
- **Single description placeholder in the card panel (c50)** — opening a board card with an empty description no longer shows two overlapping placeholder hints. The panel now displays only its own "Add a description to this card…" prompt; the generic editor hint is suppressed inside the card panel. (c50)

## [0.7.1] - 2026-06-20

### Added

- **Per-column Filter shortcut + tidier column menu (c39)** — a board column's **⋯ menu** now leads with **Filter** (on status / tag columns), which opens a small **mini-filter** for just that column: the field's value chips, a **Clear** that resets only that field, and an **All filters…** link down to the full filter panel. Toggling a chip hides cards live and keeps the toolbar filter's count badge in sync — it edits the same session filter. The menu was also reorganized so the "shape what you see" actions sit together up top — **Filter · Group by this · Sort** (the three sort options now tuck into a single **Sort ▸** flyout) — with **Rename · Edit options · Reset column width · Hide column** below a divider. (c39)
- **Row & column handles + cell selection for regular tables (c46)** — plain markdown tables now have Notion-style edge handles. **Hover a cell** → a thin stroke marks its **row** (left edge) and **column** (top edge); drift toward an edge (a forgiving zone — no precision needed) and a **⠿ grip emerges**. **Click** the grip to select the whole row/column and open its menu — rows: **Insert row above / below**, **Duplicate row**, **Delete row**; columns: **Insert column left / right**, **Duplicate column**, **Delete column** — or **drag** a stroke to reorder. Hovering a row highlights just that **row** (not the whole table). Tables also gained a real **selection state** drawn as a **blue outline box** on the edges (like the board, never a fill): the cell you click, a selected row/column, or a **drag across cells / shift-click** range. The header row stays first (its menu only offers **Insert row below**; it can't be dragged or deleted), and a table always keeps at least one column. Handles only show when the document is editable and never appear on board tables (which have their own). The margin block handle still moves the whole table. (c46)
- **Click below the page to add a block (c51)** — clicking the empty space beneath the last block now lands your cursor in a new paragraph, so you can always keep typing at the bottom of a doc. Previously this was a no-op whenever the document ended in a block with no place for the caret (a board, code block, image, or table). **Hovering** that area first previews a faint "Start writing, or press / for commands" hint so it reads as clickable before you click. If the doc already ends in an empty paragraph, the click just focuses it instead of stacking another. In **read-only** docs nothing is shown and nothing is added — and the empty-state hint no longer appears there either, since you can't write. (c51)

### Fixed

- **Text styles now show inside board views (c27)** — bold, italic, strikethrough, inline `code`, ==highlight==, links and text color now render properly across the board: **table cells**, the **Description** column, and **kanban cards** (title, body preview, and field chips). Previously a cell containing `**bold**` or a colored word showed the raw markdown characters instead of the styled text. Editing a cell still works on the plain markdown, so nothing about how your text is stored changes — only how it's displayed. (c27)

## [0.7.0] - 2026-06-20

### Added

- **Empty-state hint and plain `/` trigger (c42)** — empty blocks now show a hint: "Start writing, or press / for commands". Typing `/` on an empty block opens the block picker; `⌘/` continues to work everywhere.
- **Board table row actions (c36)** — hover a row and **click the ⠿ grip** to open a row menu: **Open in side panel**, **Duplicate**, **Insert row above / below**, and **Delete row**. Dragging the grip still reorders, and in a grouped table **dragging a row into another group now re-assigns its group field** (like moving a kanban card between columns). The grip stays clickable even when the table is sorted — only the Insert options hide, since position is computed there. (c36)

### Changed

- **Notion-style block handle (c42)** — the gutter `⠿` handle is now a larger SVG ＋ and a 6-dot drag grip, each with a soft rounded background that appears on hover only, aligned to each block's first line.
- **Block picker looks like Notion now (c43)** — the `+` / slash menu got a visual pass: **flat borderless icons** (no more boxed icon tiles), **tighter rows** with less padding, and calm **sentence-case section labels**. Each row shows its **markdown shortcut** on the right (`#`, `##`, `-`, `1.`, …), and a small **caption-sized footer** spells out the keys — `↑↓ Navigate · ↵ Select · esc Close` (and `esc Back` inside a drill-down). Same behavior, friendlier look. (c43)
- **Turn into opens a side panel, Notion-style** — in the `⠿` block action menu, **Turn into** is now a single button that reveals its convert targets (and the **✨ Using AI** section) in a **flyout panel beside the menu** instead of replacing the list in place. Hover it or press `→` to open the panel; `←` / `esc` steps back; `↑↓` move within whichever panel you're in, and the footer hint flips to `esc Back` while you're in the targets. Typing still collapses everything into one flat filtered list. The panel flips to the left when there's no room on the right.
- **Menus now share one component** — every click-anchored menu (tags picker, the + / slash menu and its drill-downs, board table & kanban column menus, status dropdowns, the Properties / field-action / add-property menus, the status-options editor, the callout menu, the board view switcher, the filter panel, the image manager) is built on a single shared `Popover` primitive and `Menu` builder. Behavior is now consistent everywhere: open/close, outside-click **and Escape** dismissal, only one menu open at a time, drill-downs, and the edge-aware positioning + scrollbar from before. Internal refactor — no change to what menus do, only how they're built. (Popover component)
- **Read-only is now a real toggle** — the "Read only" control in the ⋯ menu is a proper on/off switch (like the other settings), not a button with a hard-to-read blue highlight. (c45)

### Fixed

- **Menus no longer crop off-screen** — every popover, dropdown, and drill-down (the + / slash menu and its **Turn into** drill-downs, the board table & kanban **column menus**, the **tags picker**, status dropdowns, the **Properties** and add-property menus, the date picker, the callout menu, the board **view switcher**, the **Filter** panel, the **display / appearance** panel, and the link popover) now positions through one shared helper. A menu opened near a screen edge **flips** to the other side, **nudges** itself fully on-screen, and **never covers the button that opened it**. A menu taller than the space available caps its height and scrolls inside instead of running off the bottom. (c34)
- **One consistent menu scrollbar** — menus that scroll now use a single hidden-until-hover scrollbar (matching the board columns), and a scrollbar only appears when the menu's content genuinely overflows — no more phantom scrollbar when everything already fits. (c34)
- **Read-only can no longer get silently stuck** — it used to be a global setting that, once on, locked every file in every window until you found and unflipped it (with no indication, which made the editor feel broken). Now read-only never persists: every file opens editable, and you opt in per session. When it *is* on, a 🔒 "Read only" pill shows in the toolbar (click to unlock), and trying to type pops a "This file is read-only — Enable editing?" notification. (c44)

## [0.6.0] - 2026-06-18

### Added

- **Plain table block** — a simple Markdown table is back as its own block in the **+ / slash menu** and the dragger **Turn into** menu, listed under **Lists** alongside the board blocks. Inserting it drops a 3×3 grid with a header row; it round-trips as standard `| col | col |` Markdown. Distinct from **Board: Table** (the database-style board), so typing `table` in the picker now surfaces both. (c32)
- **Turn a table into a board** — **Turn into → Board: Table** converts a plain Markdown table into a board: the header row becomes the columns, each body row becomes a card, and the first column becomes the card titles. The board opens in table view; flip it to Kanban with the existing view toggle. (c31)
- **AI transforms in the dragger Turn-into** — the ⠿ block-handle **Turn into** menu now has a **✨ Using AI** section (Ask AI…, Board: Kanban, Mermaid diagram, Summary, Action items, Outline, Timeline), mirroring the text-selection bubble menu. Targets that already have a deterministic converter (Table, Board: Table) aren't duplicated under AI. (c33)
- **Image file actions** — the image menu's folder control is now a drill-down offering **Reveal in Finder** and **Copy path** (the path is copied through the host clipboard via a webview bridge). (c38)

### Fixed

- **Save could wipe the file to a fragment** — the card-description editor is now isolated so a save can no longer truncate the whole file down to a single card's content. (c37)

## [0.5.5] - 2026-06-17

### Added

- **Image controls** — click any image in the document body to reveal a small menu styled like the text bubble menu (one row of actions, one row of sizes): drag the **resize grips** on the image's left/right edges (or pick S / M / L / Full) to resize, **Replace** to swap it via the drill-down picker (upload / browse / clipboard), **Compress** to re-encode it locally (canvas pass, no server round-trip; never writes a larger file — its tooltip shows the current file size and, after compressing, the saving, e.g. `1.2 MB → 410 KB`), **Reveal in Finder** to open the containing folder, and **Remove** to delete the node. Resized images are stored as a standard HTML `<img src="…" width="…">` so they render at the right size everywhere the file is read (GitHub, Obsidian, VS Code preview, other editors); images that have never been resized continue to round-trip as plain `![](src)` Markdown. The board image manager (table and kanban image cells) also gained per-thumbnail **Compress** and **Reveal in Finder** actions. (Image bytes are read through the extension, since the webview's content-security policy blocks `fetch()` of local files.)
- **Smart typography everywhere you type** — type `->` / `<-` and they turn into `→` / `←` as you go (plus `<->` → `↔`, `=>` → `⇒`, `--` → `—`, `...` → `…`, and `(c)` / `(r)` / `(tm)` → `©` / `®` / `™`), Notion-style. Previously this only fired in the rich-text body; it now also works in **board table cells, the Title column, card titles, the "new card" input, and column/field rename**. Code spans and code blocks are left untouched, and the whole thing honours the Visual-settings toggle. Arrows in board cells also render in the correct text font now (they were falling through to a heavier symbol-font fallback, so a `→` in a table looked like a mismatched icon next to one in the body).
- **Add image — four ways in** — the **Image** block now drills down inside the block picker (like Callout) instead of doing nothing: **Upload from computer** (copied into a per-note `<note>.assets/` folder next to your file), **Browse project** (native file picker showing real folders, referenced in place — no duplicate copy), **Embed link** (an in-window field for a URL or project path), and **Embed from clipboard** (use the image link already on your clipboard). Uploaded files get a clean relative link (`![](./Note.assets/photo.png)`), so your Markdown stays portable and the image survives closing and reopening the file. Filenames are kept readable, with a `-2` suffix only when there's a name clash. _(Known issue: "Embed link" isn't inserting reliably in the editor yet — tracked in the backlog.)_
- **Paste images into the body** — paste an image from the clipboard (⌘V / Ctrl+V) anywhere in the document and it's saved into the per-note `<note>.assets/` folder and inserted inline, named `pasted-YYYY-MM-DD.<ext>`. _(Dragging an image file in from Finder is a known limitation: VS Code's workbench opens the dropped file in a tab before the editor can catch it — use paste, or the Image block's Upload, for now.)_
- **Images in boards** — boards now do images three ways: a new **Image column type** (pick "Image" when adding a column) whose cells show a thumbnail with a **+N** badge for extras — click to add via Upload / Browse project / clipboard; **inline thumbnails** for any `![](…)` image link inside a text or Description cell; and a **card cover** on the kanban view, taken automatically from the first image in a card's body. Image cells store clean relative links and round-trip safely.
- **Save status indicator + auto-save** — a condensed indicator sits next to the filename and always tells you the truth about your file: `• Unsaved` the instant you type, `⟳ Saving…` while it writes, and `✓ Saved` at rest (it shows `✓ Saved` from the moment a file opens). Edits now **auto-save to disk ~1 second after you stop typing** — no action needed. Pressing **⌘S / Ctrl+S** saves immediately and gives the indicator a brief confirming pulse. Works in both Preview and Code views (⌘S saves whichever view is active).
- **External-edit safety** — if the file changes on disk (git, sync, another app) while you have unsaved edits, **auto-save pauses** and the existing conflict banner (Reload from disk / Keep my version) lets you choose — your version is never silently overwritten.
- **See what changed before resolving a conflict** — the external-edit conflict banner now has a red **"N changes"** pill that expands a row-aligned, side-by-side diff of just the changed lines: the **on-disk** version on the left (red), **your unsaved edits** on the right (green), each column labelled by the button that keeps it, with hatched gaps where a line exists on only one side. Choosing *Reload from disk* vs *Keep my version* is now an informed decision instead of a blind one.
- **Full diff viewer** — a toolbar **diff** button (and the conflict banner's **Open full diff**) opens VS Code's **native** diff editor comparing the current file against the **last commit** — or, when the file isn't in git, against the version from **when you opened it**. It's the real VS Code diff (minimap, synchronized scroll, intra-line highlighting), not a reimplementation.

### Changed

- **Board card `id` is read-only and uses a canonical `C<n>` scheme** — the table's `id` column now always shows each card's real id (never blank), rendered read-only but still selectable/copyable, styled as a muted system field, and defaulting to a compact width. New ids continue from the highest existing number and **match the case the file already uses** (a file written with lowercase `c<n>` keeps minting lowercase; otherwise `C<n>`). Card ids are **preserved exactly as written** — the editor no longer rewrites their case on save — and table cells are matched to their `<!-- board:body id="…" -->` anchors case-insensitively, so every card stays linked to its description and an untouched board round-trips byte-for-byte. Both card-creation paths (table and kanban inline-add) and the serialize fallback share one case-aware id minter.

### Fixed

- **Block dragger menu is consistent for every block type** — clicking the ⠿ handle now opens one Notion-style action menu: **Turn into**, **Duplicate**, and **Delete**, for callouts, boards, toggles, images — everything. Previously some blocks (callouts especially) dropped you straight into their own options with no way back out to convert and no Duplicate/Delete. One search box at the top filters everything at once: leave it empty for the grouped menu, or type to jump straight to an action or a turn-into target (`h1` → Heading 1, `warning` → Warning callout). **Duplicate** copies the block right below it; duplicating a **board** mints a fresh board id so the copy stays independent and saves cleanly.
- **Paste an image into a board text cell** — pasting an image while editing a text/Notes cell now saves it and inserts a `![](…)` link (shown as a colored token while editing, a small thumbnail otherwise) instead of dropping a full-size image that vanished on save. Editable cells also show the text caret again, and a cell with an image link reliably re-renders its thumbnail after you click away.
- **Board image cells: thumbnails that wouldn't load, and no way to remove them** — image filenames with parentheses or other special characters (e.g. `Image (1).png`) produced a markdown link that got truncated at the first `)`, so the thumbnail silently failed to load (blank cell). Filenames are now URL-safe and the link parser tolerates parentheses. Clicking an image cell also now opens a small manager — your images as thumbnails, each removable, plus the add options — and a cell shows several thumbnails side by side (overflow collapses to `+N`). The empty state is a proper icon, and a thumbnail that still can't load shows a visible marker instead of blank space.
- **Add image did nothing when clicked** — the **Image** block used the browser's `window.prompt` to ask for a URL, which VS Code webviews silently block, so picking *Image* from the block picker had no effect at all. Replaced with the in-webview picker described above (upload / browse / embed link).
- **Data loss on close (the big one)** — edits made in the last moment before closing a tab could be lost: the editor buffered changes in a 500 ms debounce that was *discarded* on close instead of flushed, and edits only ever reached VS Code's in-memory copy, never disk, unless you manually saved. Now pending edits are flushed on blur / tab-close / window-hide (for both the Preview and Code editors), and the extension persists them to disk. Closing and reopening a file shows your latest edits.
- **"Saved" that lied / vanishing board rows** — adding rows in a board's **table view** could show the row in the editor while it never reached the document underneath, so the file displayed **✓ Saved** yet the new rows were never written to disk (and were lost on reload). The board's edit was being silently dropped whenever its position pointer was momentarily unavailable during a re-render (common when another tab/process touches the file); it now retries instead of dropping — and logs loudly if it genuinely can't commit — so what you see is what's saved.
- **Phantom "unsaved changes" / spurious conflict prompts** — opening a board whose ids were lowercase (`c8`) immediately marked the file "unsaved", because saving rewrote every id to the canonical uppercase (`C8`) and the document no longer matched disk. Board serialization is now idempotent — it preserves ids exactly as written — so an untouched board produces byte-identical output and the editor stops flagging changes you never made.

## [0.5.4] - 2026-06-06

### Changed

- **README refresh** — replaced the static hero image with an animated walkthrough GIF (linking through to the full video), added a Kanban-board demo GIF under the Boards section and a Table-board screenshot under Table view, swapped the ASCII toolbar diagram for a real screenshot, added "see below" jump-links on the showpiece features (Boards, Mermaid), and added a footer credit. Documentation only — no code changes.

## [0.5.3] - 2026-06-05

### Added

- **Multiple status columns** — a board is no longer limited to one Status. Add any number of `status` columns (e.g. *Impact*, *Priority*), each owning its own set of states with colors. Edit a column's states (add / rename / recolor / delete) from three places — the new-column popover (set them at creation), the column header `⋯`, and the property `⋯` in the More panel — all opening the same options editor. Clicking a state now sets the column you clicked, independently of Status (previously every status cell wrote to a hardcoded `Status` field). Each extra column's states persist via a new `field-options` attribute on `board:start`; existing boards open unchanged.
- **Color palette expanded 6 → 10** — added orange, teal, indigo, and pink alongside gray, blue, amber, emerald, red, purple, available wherever a board color is picked (kanban columns, status states, tags, group bands).
- **Group the table by any status or tag** — *Group by this* (column `⋯`) stacks rows into sections, each a full-width band tinted in that group's real color and ordered by the field's own options (tags group one section per tag, with a multi-tag card appearing under each of its tags). Tighter rows, and a *Remove grouping* entry on the grouped column. Status sorting now follows each field's own state order, too.
- **Managed, colored multi-select tags** — `tags` columns become a defined set with colors instead of plain gray free text. Clicking a tag cell opens a checklist picker (toggle tags on/off, or type to create a new one); new tags auto-pick a stable color you can change later. Rename / recolor / delete the whole set from **Edit options**, with renames and deletes propagating across every card. Existing boards derive their tag set (auto-colored) on load. Round-trips via the same `field-options` attribute.
- **Preview in Create blocks skill** — the skill panel now has a **Preview** button that expands a read-only, scrollable view of the exact `SKILL.md` it will write, updating live as you tick/untick blocks. Lets you see what lands on disk before committing to **Create skill** — no surprise file. Purely client-side (the markdown is generated by `buildSkill()`); destinations are unchanged.

### Changed

- **Broader trigger wording for the generated blocks skill** — the `SKILL.md` description now lists the synonyms people actually type (project/task/sprint board, database view, flowchart/graph, the specific callout names, expandable/collapsible) so the user's AI recognizes a match more reliably, while staying anchored to "MD Editor Plus" + Markdown files so the app-specific board format never hijacks generic markdown.
- **Find in page (⌘F / Ctrl+F)** — a Notion-style find bar for the editor. VS Code's native find can't reach inside a custom-editor webview, so this is a built-in search over the document. Highlights every match with a live `3 / 12` count, <kbd>Enter</kbd> / <kbd>Shift+Enter</kbd> (or ↑ ↓) navigates, <kbd>Esc</kbd> closes. Also reachable from the `⋯` menu as **Find in page**.
  - **Searches the document model, not the DOM**, via a ProseMirror decoration plugin — so it finds text inside a *collapsed* toggle, then auto-expands the toggle and scrolls the match into view. Decorations never touch content, so highlighting can't dirty the file.
  - **Works in both views** — Preview and Code. Switching views while the bar is open moves the search to the now-active editor.
  - **Searches inside boards too** — card titles, body previews, visible field/tag values, column names, and the board name. A board is an atom node that renders its own DOM and tells ProseMirror to ignore mutations inside it, so board matches are painted with the **CSS Custom Highlight API** (no DOM mutation — safe alongside the board's re-renders) and the matched card is scrolled into view. A coordinator merges ProseMirror and board matches into one list ordered top-to-bottom, so the count and Enter/Shift+Enter navigation flow through everything in visual order. (If the runtime lacks the Highlight API, board matches just aren't highlighted; the rest of search still works.)
  - Case-insensitive plain-text matching (no regex/replace in this version).
  - Match-finding is a pure function ([src/webview/search.ts](src/webview/search.ts)); board DOM scanning is covered by jsdom tests. See [tests/search.test.ts](tests/search.test.ts) and [tests/boardSearch.test.ts](tests/boardSearch.test.ts).

### Fixed

- **Webview init-race blank screen** — the webview occasionally rendered blank on reload because init could fire before the host was ready. Added a handshake so the editor waits for the host before initializing, eliminating the intermittent blank screen.

## [0.5.2] - 2026-06-02

### Added

- **Turn selection into… (using AI)** — select a run of blocks and the ✨ AI button in the bubble menu (or the **Using AI** group in *Turn into*) builds a ready-to-paste prompt for a **file-aware AI** (Claude Code, Cursor, the VS Code AI). The prompt carries the file path, the selection's location (line + text anchors), and the app's *exact* block grammar so the AI's output round-trips into a real board/table/diagram. **No network, no API keys — the prompt travels through the clipboard, nothing else.**
  - Targets: **Ask AI…** (free-form conversation), **Table**, **Board: Kanban**, **Board: Table**, **Mermaid diagram**, and the plain-markdown "thinking" transforms **Summary**, **Action items**, **Outline**, **Timeline**.
  - Placement via a segmented control — **Add below** (default), **Replace**, or **Custom** (leaves placement open so you direct it in the chat). The chosen mode is reflected in the prompt.
  - Prompts are ordered context → format spec → rules → **action last**, so the cursor lands where you'd keep typing; Ask AI / Custom end open on purpose.
  - Hardened against agents that reply "done" without acting — the prompt asks them to either edit the file or output the block, never just acknowledge.
  - A small panel previews the exact prompt (read-only) with a 3-step "what to do next", and copies it to the clipboard.
- **Delete blocks** — remove any block from the **⠿ dragger menu** ("Delete"), a board from its **⋯ menu** ("Delete board"), a Mermaid diagram from its **⋯ menu** ("Delete"), or select a board and press **Delete / Backspace** (click the board's chrome to select it; it shows a selected outline).
- **Create blocks skill** — a ⋯-menu action ("Create blocks skill…") that generates a reusable **Claude Skill** (`SKILL.md`) documenting the exact grammar for this app's blocks (Kanban/Table boards, Mermaid, Callouts, Toggles). Tick which blocks to include, then **Install in project** (`.claude/skills/`), **Install globally** (`~/.claude/skills/`), or **Download**. The grammar is shared with the ✨ AI prompts via a single source of truth, and the board examples are proven to round-trip through the parser. No network — local file write only.
- **End-to-end pipeline regression test** ([tests/board/pipeline.test.ts](tests/board/pipeline.test.ts)) — runs the full chain `preprocess → markdown-it → DOMParser → parseBoardSource` and asserts every card survives. Covers single board, multi-word column names ("Up Next", "In Progress"), two boards in one file, and boards with `board:body` blocks attached. Locks the fix in.

### Fixed

- **Critical: board card data lost on file reopen** — boards in markdown files round-tripped through the editor were silently losing every card on the second open. Root cause: `preprocessMarkdownBoards` wrapped the board region in `<div data-board source="...">` without escaping newlines inside the attribute. markdown-it (used by tiptap-markdown) saw the multi-line attribute, terminated the HTML block at the blank line inside it, parsed the markdown table as a sibling, and the browser then dropped the entire malformed `<div>` from the DOM. With no `<div data-board>` in the DOM, TipTap had nothing to attach the source to, the board rendered empty, and the next autosave overwrote the file with the empty state. Fixed by escaping `\n` → `&#10;` in `htmlEscape` so the source attribute is single-line — markdown-it now sees a complete `<div>` and the browser parses it cleanly. `getAttribute('source')` decodes `&#10;` back to `\n`, so `parseBoardSource` sees the same string it always did.

### Developer

- `F5` ("Run Extension") opens `demo-tester.md` in the Extension Development Host.

## [0.5.1] - 2026-05-28

### Added

- **Responsive header/chrome** — two media-query tiers keep the toolbar usable at narrow editor widths:
  - **≤ 900px:** Preview/Code labels drop to icons-only inside the segmented pill; filename `max-width` tightens (50vw → 30vw) so it stops colliding with the right-side reload / Aa / ⋯ trio.
  - **≤ 640px:** outline panel + its toolbar button auto-collapse (the 240px gutter would otherwise leave < 400px for content); the Preview/Code segmented pair collapses to a single "tap to switch" icon (only the *inactive* view's icon shows — like a dark-mode toggle that shows the sun when you're in dark mode); segmented pill background drops so the lone icon reads as a plain icon button; filename left-aligns (was absolute-centered) and the logo shrinks; dedicated refresh button hides and gains a **Reload from disk** entry in the ⋯ menu so the action stays reachable.
- **`.conflict-banner` reset at ≤ 640px** — when the outline auto-collapses, the banner's `left: 240px` offset is reset to `0` so it doesn't leave a visible gap on the left.

### Changed

- **Logo margins at ≤ 640px** — small left margin added so the logo doesn't sit flush against the toolbar edge; right margin trimmed so it isn't over-spaced against the view-toggle icon.

## [0.5.0] - 2026-05-27

### Added

- **Whiteboard slash-menu entry** — type `/whiteboard` (or `/mermaid` / `/diagram` / `/flowchart` / `/graph` / `/canvas`) to drop a freeform mermaid canvas onto the page with three starter nodes (Idea → Next → Done). Lives in **Media & blocks** with a Phosphor chalkboard icon. The visual-edit palette opens automatically on insert so you can drag, connect, and style immediately — no manual `/code` + language flip needed.

### Changed

- **Light-theme node fills** — diagram node fills bump from `#eef2ff` (Tailwind indigo-50) to `#dbeafe` (blue-100). Better contrast against the visual-edit backdrop and white previews; still well above WCAG AAA for text contrast. Applies to every mermaid block in light mode, not just whiteboard.
- **Dot-grid pattern removed** from visual-edit mode — the bounded dotted region was reading as a hard canvas boundary. The pane is now a clean tinted backdrop.
- **Visual-edit canvas behavior** — the viewport lock now defaults to OFF, so the SVG viewBox auto-grows as you drag nodes outward; the frame stays the same physical size. Inner SVG uses `overflow: visible` so dragged content extends to the frame edge during drag (clipped by the `.mb` frame so it never overlaps surrounding markdown). Pane height bumped to `70vh` in visual mode for substantially more drag room.
- **Zoom step halved** (0.10 → 0.05) for in/out controls and Cmd+/`-`; wheel-zoom caps per-event delta so trackpad pinches and wheel mice both feel proportional instead of jumping.

### Fixed

- **Visual-edit first-paint canvas race** — `createVisualEditor` no longer engages the lock before the SVG has rendered. The lock is captured lazily on the first re-render that has real content. Eliminates the "canvas inside a canvas" frame users hit on whiteboard insert.
- **Mermaid `style.maxWidth` override** — mermaid sets an inline `style="max-width: <natural>px"` on every render that was clamping the SVG to its natural-content width after every drag. The visual-edit fit and viewBox stamp now reset `style.maxWidth = '100%'` alongside width/height.

## [0.4.2] - 2026-05-17

### Added

- **Sync conflict banner** — when the file changes on disk while you have unsaved edits, a banner offers to keep your version or reload. Scroll position is preserved across external updates, and a **Refresh** action reloads the file on demand.
- **Read only mode** — lock the document against edits.
- **Word wrap toggle** for the editor.

### Changed

- **Read only moved into the ⋯ menu**, and the refresh icon was cleaned up.

## [0.3.0] - 2026-05-11

### Added

- **Outline panel** — a Google Docs style outline of the document's headings with scroll-spy that highlights the section you're reading.
- **Export to HTML and PDF** — available from a cascading Export submenu.

## [0.2.0] - 2026-05-10

### Added

- **RTL / bidirectional support** — Hebrew, Arabic, and other RTL scripts auto-detected per block. Standalone paragraphs, headings, blockquotes, callouts, table cells, and toggles get their own direction based on the first strong character. Lists detect once at the list level so all bullets, numbers, and task checkboxes stay on the same side as the first item — no mixed-side markers within a single list. Toggle disclosure caret swaps from `▶` to `◀` in RTL contexts. Code blocks and the source view stay forced to LTR.
- **Sync with selector** — replaces the old "Sync with system" toggle with a 3-way **Off / OS / IDE** segmented control in the Aa panel. **OS** follows `prefers-color-scheme`, **IDE** follows the host editor's color theme. Existing `mdEditorPlus.theme = "auto"` settings are silently migrated to **IDE**.

### Fixed

- **Toggle disclosure click** — `<details>` now opens and stays open when its triangle is clicked. Was previously intercepted by ProseMirror's edit handling and snapped closed by the mutation observer.
- **Block picker / callout menu / drag-handle tooltip positioning** — popovers now appear correctly even after the document has been scrolled. Fixed coordinate math that incorrectly added `window.scrollX/Y` to `position: fixed` element coordinates.
- **Block picker scroll dismiss** — wheel-scrolling inside the block picker's own list no longer dismisses it. The capture-phase scroll listener now ignores events whose target is inside the picker, plus `overscroll-behavior: contain` keeps the scroll from chaining to the document.
- **Adjacent callouts merging** — back-to-back GFM callouts (`> [!NOTE]` blocks) no longer collapse into a single block when separated by no blank line. The preprocessor stops body collection at a new `[!TYPE]` header, and the serializer now emits a blank line after each callout so saved files round-trip correctly.

## [0.1.1] - 2026-05-09

### Changed

- README rewrite — adds hero screenshot, three feature shots (display settings, code blocks, bubble menu), a structured Features section, and folds the "Coming from Notion" subsection into the "Why use it" bullets.

## [0.1.0] - 2026-05-09

### Added

#### Core editor
- Notion-style WYSIWYG editor for `.md` / `.markdown` / `.mdown` / `.mkd` / `.mdx` files via a custom editor.
- Source view alongside the rendered view, with syntax-highlighted Markdown via lowlight.
- Lossless YAML / TOML frontmatter handling with a "Frontmatter · N lines" pill that jumps to Source view.

#### Blocks
- Block picker (`⌘/` or `Ctrl+/`) with rich icons: paragraph, H1–H3, bullet/numbered/task lists, image, callout, toggle, blockquote, code block, divider.
- Drag handle (`⠿`) in the gutter to reorder any block.
- Bubble menu on text selection: bold, italic, underline, strikethrough, inline code, link, color, highlight, emoji, plus a "Turn into" submenu.
- Task lists with interactive checkboxes that round-trip Markdown.
- GFM tables.
- Code blocks with language label, copy button, line-number gutter, drag-to-reorder lines, smart-paste fence stripping, and an optional **Show more / Show less** collapse for long blocks.
- GFM callouts (`> [!NOTE]`, `> [!WARNING]`, `> [!TIP]`, `> [!IMPORTANT]`, `> [!CAUTION]`).
- Toggle blocks (collapsible `<details>`).

#### Toolbar
- Brand logo, view segmented control (Preview / Code, with animated active label), centered filename, settings (Aa) and actions (⋯) buttons.
- Idle-fade toolbar — drops to 50% opacity until the cursor is within 150 px of the top of the viewport.
- Filename hover opens an actions menu centered under the filename.
- Three-dots click opens an actions menu pinned to the top-right.

#### Settings panel (Aa)
- Four themes: Light, Claude, Sepia, Dark — with rich color-swatch tooltip previews.
- "Sync with system" toggle.
- Page-width slider (600–1400 px) with magnetic snap stops at 600 / 800 / 1000 / 1200 / 1400 and a live value pill.
- Full-width override toggle (auto-disables when slider is touched).
- Text-size segmented control (S / M / L / XL) with rich live-preview tooltips.
- Font segmented control (Sans / Serif / Mono) with rich live-preview tooltips.
- Code-block toggles: Always dark code snippets, Always dark code view, Full width in Code view, Shorten code snippets.
- **Save view as default** + **Reset** footer — every setting is runtime-only until explicitly saved to User-scope settings.

#### Actions menu
- Copy page content
- Copy file path
- Duplicate (creates `name copy.md` next to the file)
- Open in Finder / Explorer

#### Polish
- Custom tooltip system across the whole UI, with rich previews for theme, font, and text-size buttons and `<kbd>` shortcut hints in the bubble menu.
- Animated dropdowns (`scale + translateY` ease-out) for both Settings and Actions panels.
- Theme-aware scrollbars in code blocks.
- Smart preview/code toggling that tears down stray bubble menus / drop-lines on view switch.

#### Commands
- `MD Editor Plus: Open Block View`
- `MD Editor Plus: Open Source View`

#### Settings (`mdEditorPlus.*`)
- `theme`, `font`, `textSize`, `pageWidth`, `fullWidth`
- `alwaysDarkCode`, `alwaysDarkSource`, `sourceFullWidth`, `shortenCodeSnippets`

[Unreleased]: https://github.com/aviranrevach/md-editor-plus/compare/v0.9.4...HEAD
[0.9.4]: https://github.com/aviranrevach/md-editor-plus/compare/v0.9.3...v0.9.4
[0.9.3]: https://github.com/aviranrevach/md-editor-plus/compare/v0.9.2...v0.9.3
[0.9.2]: https://github.com/aviranrevach/md-editor-plus/compare/v0.9.1...v0.9.2
[0.9.1]: https://github.com/aviranrevach/md-editor-plus/compare/v0.9.0...v0.9.1
[0.9.0]: https://github.com/aviranrevach/md-editor-plus/compare/v0.8.0...v0.9.0
[0.8.0]: https://github.com/aviranrevach/md-editor-plus/compare/v0.7.1...v0.8.0
[0.7.1]: https://github.com/aviranrevach/md-editor-plus/compare/v0.7.0...v0.7.1
[0.7.0]: https://github.com/aviranrevach/md-editor-plus/compare/v0.6.0...v0.7.0
[0.6.0]: https://github.com/aviranrevach/md-editor-plus/compare/v0.5.5...v0.6.0
[0.5.5]: https://github.com/aviranrevach/md-editor-plus/compare/v0.5.4...v0.5.5
[0.5.4]: https://github.com/aviranrevach/md-editor-plus/compare/v0.5.3...v0.5.4
[0.5.3]: https://github.com/aviranrevach/md-editor-plus/compare/v0.5.2...v0.5.3
[0.5.2]: https://github.com/aviranrevach/md-editor-plus/compare/v0.5.1...v0.5.2
[0.5.1]: https://github.com/aviranrevach/md-editor-plus/compare/v0.5.0...v0.5.1
[0.5.0]: https://github.com/aviranrevach/md-editor-plus/compare/v0.4.2...v0.5.0
[0.4.2]: https://github.com/aviranrevach/md-editor-plus/compare/v0.3.0...v0.4.2
[0.3.0]: https://github.com/aviranrevach/md-editor-plus/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/aviranrevach/md-editor-plus/compare/v0.1.1...v0.2.0
[0.1.1]: https://github.com/aviranrevach/md-editor-plus/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/aviranrevach/md-editor-plus/releases/tag/v0.1.0
