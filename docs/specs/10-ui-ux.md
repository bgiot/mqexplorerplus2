# 10 — UI / UX

## 1. Shell

- **UI-001 [P]** Single main window with: menu bar, document tab area, global busy indicator, status bar.
- **UI-002 [C]** v1 uses a custom chrome window with a ribbon per document. v2 uses the native window frame (macOS traffic lights, Windows/Linux title bar) and a **compact toolbar per document** organised in the same groups as the v1 ribbon (Content, Filtering, Selection, Actions, …). A ribbon look is not required. The product name is in the title bar only: the page starts with the document tabs.
- **UI-003 [P]** On start, a **Start** tab (v1: Welcome) shows the version and the MQ client in use (footer), and quick actions (open local/remote queue manager or queue, recent connections).
- **UI-006 [C]** The app is called "MQ Explorer Plus 2", also in its installers, install folder, shortcuts and MQ connections (`APPLTAG`), so that it cannot be taken for v1, which can stay installed next to it. The "2" is part of the name: its own versions start at 1.0.0. So texts in the app and the guide say "MQ Explorer Plus 1" for v1, not "version 1". It has a new icon in the purple of v1: a magnifier that is also a Q, with the messages of a queue in it. It is a vector (`apps/desktop/build/icon.svg`; `pnpm --filter @mqx/desktop icons` makes the `.icns`, `.ico` and `.png` files from it). While developing on macOS, `dev` and `preview` run a copy of Electron with this name and icon.
- **UI-004 [N]** Light, dark and system themes, chosen in Settings.
- **UI-005 [N]** Window size, position and maximised state are restored.

## 2. Menus

| Menu | Item | Shortcut (Win/Linux · macOS) |
|---|---|---|
| File | Open Local Queue Manager… | Ctrl+O · ⌘O |
| | Open Remote Queue Manager… | Ctrl+Shift+O · ⇧⌘O |
| | Open Local Queue… | Ctrl+Q · ⌘⇧L **[C]** |
| | Open Remote Queue… | Ctrl+Shift+Q · ⌘⇧R **[C]** |
| | Recent Connections ▸ (list, Clear History) | |
| | Exit | Alt+F4 · ⌘Q |
| Edit | Settings… | Ctrl+, · ⌘, **[N]** |
| Tools | Parser Editor… | |
| Help | User Guide | |
| | Open Log Folder (NFR-032) | |
| | About MQ Explorer Plus 2 | |

- **UI-010 [C]** On macOS, ⌘Q must quit (platform rule), so the "open queue" shortcuts move as shown. Windows/Linux keep the v1 shortcuts. Settings and About go to the app menu on macOS.
- **UI-011 [P]** Local commands are disabled when no local queue manager installation is detected (CON-001).

## 3. Documents (tabs)

- **UI-020 [P]** Document kinds: Start, Queue manager (spec 04), Message list (spec 05), Parser editor (spec 07).
- **UI-021 [P]** Tab context menu: Close, Close All, Close All But This. When an action is running in a tab, or the parser editor has unsaved changes, one question covers all tabs to close: "Keep open" or "Close anyway".
- **UI-022 [P]** Opening something already open activates its tab (CON-014, CON-023).
- **UI-023 [N]** Tabs can be reordered by drag and drop; middle-click closes.
- **UI-024 [P]** Document-level keyboard: **F5** = refresh / search from top, **Ctrl+F5** = apply filter, **Enter** in a filter field = apply.

## 4. Feedback

- **UI-030 [P]** Long operations show a small progress bar in the footer of the document at once. After 1 s a pop-up over that document adds a title (e.g. "Forwarding messages…"), a larger bar, "x / n" when the total is known, and Cancel. The rest of the app stays usable. Reading object details shows only the footer bar, because the list can be used meanwhile (NFR-002) **[C]**. Put and CSV export show their progress in their own dialog **[C]**. The zones of the footer keep their place and width while numbers grow **[N]**. The status bar is one bar at the bottom of the window, with the sections of v1 in the same order **[P]**: "x of y selected" with "(from z)" during a search in the loaded messages; for messages also type, depth, uncommitted, display code page, Get and Put (green when allowed, red when inhibited); last update; connection; progress bar or automatic refresh countdown.
- **UI-031 [P]** Short blocking operations (connect, open dialog validation) show a global busy indicator.
- **UI-032 [P]** Errors during bulk operations are collected in a per-document **error panel** (list of messages, Close clears it) instead of one modal per error.
- **UI-033 [P]** Single errors show a modal error dialog with the MQ details (MQO-070) and a "copy details" button **[N]**.
- **UI-034 [P]** Confirmations use Yes/No dialogs with the exact texts given in specs 03–05. Destructive buttons are not the default button **[N]**.
- **UI-035 [P]** Completion messages for file outputs: "File '<name>' generated." with "Open folder" **[N]**.

## 5. Dialogs

| Dialog | OK label | Cancel label |
|---|---|---|
| Select Queue Manager… | Open | Close |
| Open queue | Ok | Cancel |
| Put Message | Put | Close |
| Create Dump | OK | Cancel |
| Load Dump | OK | Cancel |
| Csv Export | OK | Cancel |
| Stop Channel / Reset Channel / Resolve Channel | OK | Cancel |
| Settings | Save | Cancel |

- **UI-040 [P]** Dialog OK buttons are enabled only when the form is valid. Invalid fields show inline messages (v1 used the validation texts quoted in the specs).
- **UI-041 [P]** File pickers use native dialogs with the filters given in the specs (`.qdump`, `.csv`, `.txt`, `.mpd`/`.xml`, All).

## 6. Grid conventions

- **UI-050 [P]** Selection checkbox column, sortable headers, highlighted row for context actions, right-click context menu.
- **UI-051 [P]** Visual highlights: depth over threshold (warning colour), zero values greyed, inhibited get/put highlighted.
- **UI-052 [N]** Keyboard navigation in grids (arrows, Space toggles selection, Ctrl+A selects all, Delete triggers Delete… in message lists).
- **UI-053 [N]** Copy selected rows as text/CSV (Ctrl+C).

## 7. Accessibility

- **UI-060 [N]** Every action reachable by keyboard; visible focus; ARIA roles on grids/trees; colour is never the only signal (icons or text next to warning colours); contrast AA in both themes.
