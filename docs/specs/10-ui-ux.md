# 10 — UI / UX

## 1. Shell

- **UI-001 [P]** Single main window with: menu bar, document tab area, global busy indicator, status bar.
- **UI-002 [C]** v1 uses a custom chrome window with a ribbon per document. v2 uses the native window frame (macOS traffic lights, Windows/Linux title bar) and a **compact toolbar per document** organised in the same groups as the v1 ribbon (Content, Filtering, Selection, Actions, …). A ribbon look is not required. The product name is in the title bar only: the page starts with the document tabs.
- **UI-003 [P]** On start, a **Start** tab (v1: Welcome) shows the version and the MQ client in use (footer), and quick actions (open local/remote queue manager or queue, recent connections).
- **UI-006 [C]** The app is called "MQ Explorer Plus 2", also in its installers, install folder, shortcuts and MQ connections (`APPLTAG`), so that it cannot be taken for v1, which can stay installed next to it. The "2" is part of the name: its own versions start at 1.0.0. So texts in the app and the guide say "MQ Explorer Plus 1" for v1, not "version 1". It has a new icon in the purple of v1: a magnifier that is also a Q, with the messages of a queue in it. It is a vector (`apps/desktop/build/icon.svg`; `pnpm --filter @mqx/desktop icons` makes the `.icns`, `.ico` and `.png` files from it). While developing on macOS, `dev` and `preview` run a copy of Electron with this name and icon.
- **UI-007 [N]** The app runs once per user, because its copies would overwrite the settings and passwords of each other. Starting it again shows the window that is there; on macOS it opens a new one when there is none.
- **UI-004 [N]** Light, dark and system themes, chosen in Settings.
- **UI-005 [N]** The size, position and maximised state of the window are restored, on the screen where it was. At the first start it is 1200 × 800 on the main screen. The screens can have changed since:
  - The place is in view, also across two screens: the window opens there.
  - Its screen is gone: it opens in the middle of the main screen, maximised if it was. The old place stays saved until the window is moved or resized, so it returns when the screen is back.
  - Only a part is in view, for example at a lower resolution: it moves into the screen that shows most of it.
  - It gets smaller only when it does not fit. Full screen is not restored. On Linux with Wayland, apps cannot choose their position, so only the size is restored.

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
| View | Refresh | F5 · ⌘R **[N]** |
| | Reload | Ctrl+F5 · ⌥⌘R **[N]** |
| Tools | Parser Editor… | |
| Help | User Guide, on the website (NFR-042) | |
| | Check for Updates… (UI-080) | |
| | Open Log Folder (NFR-032) | |
| | About MQ Explorer Plus 2 | |

- **UI-010 [C]** On macOS, ⌘Q must quit (platform rule), so the "open queue" shortcuts move as shown. Windows/Linux keep the v1 shortcuts. Settings, About and Check for Updates go to the app menu on macOS.
- **UI-011 [P]** Local commands are disabled when no local queue manager installation is detected (CON-001).

## 3. Documents (tabs)

- **UI-020 [P]** Document kinds: Start, Queue manager (spec 04), Message list (spec 05), Parser editor (spec 07).
- **UI-021 [P]** Tab context menu: Move Left, Move Right (UI-023), Close, Close All, Close All But This. When an action is running in a tab, or the parser editor has unsaved changes, one question covers all tabs to close: "Keep open" or "Close anyway".
- **UI-022 [P]** Opening something already open activates its tab (CON-014, CON-023).
- **UI-023 [N]** Tabs can be reordered by drag and drop, or with Move Left and Move Right in their menu. A line shows where the tab will go; dropping it outside the tab bar changes nothing. Start always stays first: it cannot be moved, and a tab dropped on it becomes the first after it. The order is not kept after the app closes. Middle-click closes a tab.
- **UI-024 [P]** Document-level keyboard: **F5**, on macOS also **⌘R** = refresh / search from top; **Ctrl+F5**, on macOS **⌥⌘R** = reload the list of objects **[C]**. v1 applied the filters with Ctrl+F5; in v2 they apply as they are changed (EXP-003). On macOS, ⌘F5 is left alone because it switches VoiceOver. **Enter** in the text field of a message list = search from top. The tooltips and the View menu show the shortcuts of the system in use. The menu items are disabled when the visible document cannot do it: a message list has Refresh only, Start and the parser editor have neither, nor does a lost connection.

## 4. Feedback

- **UI-030 [P]** Long operations show a thin progress line under the column headers of the list at once. v1 had a small bar in the footer; the line is easier to see and nothing moves for it **[C]**. After 1 s a pop-up over that document adds a title (e.g. "Forwarding messages…"), a larger bar, "x / n" when the total is known, and Cancel. From the start, nothing else in that tab takes the mouse or the keyboard, however short the work is: only Cancel works. All other tabs stay usable, also those of the other object types of the same queue manager. This also goes for reading a list and its details, where Cancel keeps what was read so far. Automatic refresh shows only the line and locks nothing **[C]**. The line stays for at least half a second, so quick work can be seen; the result does not wait for it, and the document is free as soon as the work ends **[N]**. Meanwhile the document has the waiting cursor, except for automatic refresh. Put and CSV export show their progress in their own dialog **[C]**. The zones of the footer keep their place and width while numbers grow; the connection takes the space that is left, and the countdown takes its room from the connection alone **[N]**. In a small window, once the connection is down to its smallest width, the zones shrink to their texts, which are never cut off; only then can they move a little when a number gets longer **[N]**. On macOS the sections stay clear of the rounded corners of the window **[N]**. The status bar is one bar at the bottom of the window, with the sections of v1 **[P]**. Last update comes first, so it is at the same place in every tab **[C]**; then "x of y selected" with "(from z)" during a search in the loaded messages; for messages also type, depth, uncommitted, display code page, Get and Put (green when allowed, red when inhibited); for objects also CCSID and the name of the command queue **[N]**; connection (these two have their title as tooltip, followed by the full text when it is cut off); automatic refresh countdown, or why a search stopped.
- **UI-031 [P]** Short blocking operations (connect, checking a queue, put, CSV export) show the waiting cursor over the Start page or the dialog that waits, and what is going on in the button, e.g. "Connecting…". Their fields and buttons are locked until it ends, except the button that cancels; then the focus goes back to where it was. The other tabs stay usable **[C]**.
- **UI-032 [P]** Errors during bulk operations are collected in a per-document **error panel** (list of messages, Close clears it) instead of one modal per error.
- **UI-033 [P]** Single errors show the MQ details (MQO-070) where they happen. **Copy details** copies the message, the completion and reason code and what the action was about, such as the queue and the connection, never a password. It is also in the error panel, for all its errors **[N]**.
- **UI-034 [P]** Confirmations use Yes/No dialogs with the exact texts given in specs 03–05. Destructive buttons are not the default button **[N]**.
- **UI-035 [P]** Completion messages for file outputs: "File '<name>' generated." with **Open folder**, which shows the file in the file manager of the system: after a dump and after a CSV export. The page only knows an id of the file, not its path **[N]**.
- **UI-036 [N]** Work of more than a second also shows outside its document: a turning circle takes the place of the icon in its tab, and the icon of the app has a progress bar, in the Dock on macOS and in the taskbar on Windows (on Linux it depends on the desktop). With several at once, the bar shows their average. When it is not known how much there is to do, only Windows shows a moving bar; elsewhere there is none. Automatic refresh shows neither.

## 5. Dialogs

| Dialog | OK label | Cancel label |
|---|---|---|
| Select Queue Manager… | Open | Close |
| Open queue | Ok | Cancel |
| Put Message | Put | Close |
| Create Dump | OK | Cancel |
| Load Dump | OK | Cancel |
| CSV export | Export | Cancel |
| Stop Channel / Reset Channel / Resolve Channel | OK | Cancel |
| Settings | Save | Cancel |

- **UI-040 [C]** The button that confirms a form stays enabled while something is missing or wrong, in every dialog and in the connection form. Choosing it then does nothing but show what to correct: each such field gets a red border and a message that says what is needed, a closed section with such a field opens, and the first one gets the focus. A wrong value is marked as soon as it is typed, a field that is still empty only after the button was chosen. A mark goes away as soon as the field is right. v1 disabled the button, often without a reason. The button is still disabled while work is going on, when there is no MQ to connect with (CON-001, ARC-023), and until the names of SYSTEM queues to empty are typed (EXP-027).
- **UI-041 [P]** File pickers use native dialogs with the filters given in the specs (`.qdump`, `.csv`, `.txt`, `.mpd`/`.xml`, All).

## 6. Grid conventions

- **UI-050 [P]** Selection checkbox column, sortable headers, highlighted row for context actions, right-click context menu.
- **UI-051 [P]** Visual highlights: depth over threshold (warning colour), zero values greyed, inhibited get/put highlighted.
- **UI-052 [N]** Keyboard in lists: the arrow keys, Page Up, Page Down, Home and End move the current row, which is highlighted and stays in view. With Shift they also select the rows from where Shift was first used; going back deselects them again, and other selected rows stay selected. Space selects or deselects the current row, Ctrl+A (⌘A on macOS) selects all rows shown, and Enter opens the current queue, like a double-click. Delete does nothing, so that no message is deleted by accident.
- **UI-053 [N]** Copy selected rows as text/CSV (Ctrl+C).
- **UI-054 [N]** The tooltip of a cell has its full text; a cell with an icon or other markup has one only when it is cut off.

## 7. Icons

- **UI-070 [N]** Icons stand next to a text, never instead of it, and only where they help to find something: document tabs, object type tabs, actions on messages and objects, Search from top, Refresh, Reload, the status of channels and listeners, and whether get and put are allowed (green open lock) or inhibited (red closed lock), with the same locks in the menus that change it. Start is green and Stop is red, and so is the icon of the status "Stopped". All/None/Invert have none. Icons take the colour of the text; a status icon has its own shape as well as its own colour (UI-060). They are drawn for this app, so there is no icon package.

## 8. Accessibility

- **UI-060 [N]** Every action reachable by keyboard; visible focus; ARIA roles on grids/trees; colour is never the only signal (icons or text next to warning colours); contrast AA in both themes.

## 9. New versions

- **UI-080 [N]** A new version (ARC-042) shows as one line, whatever tab is open: "Version 1.0.1 is available. You have 1.0.0." It lies over the tab at the bottom, just above the footer and as wide as the lists, with the text and the buttons at the left, so nothing moves when it comes. It does not take the focus. What it covers can be seen after closing it. A progress pop-up (UI-030) goes before it.
  - **×** closes the line, until the app starts again or there is a later version.
  - **What's new** opens the release page in the browser. **Download** lets the browser get the installer for this system; on Linux, where there are three kinds, it opens the release page. It also closes the line. **Skip this version** hides the line until there is a later version.
  - **Check for Updates…** in the menu looks at once and always answers: the new version, with What's new and Download, also when it was skipped; that there is none; or why it could not look, with Try again.
  - The newest version counts. Pre-releases count only with their setting on, for the line as well as for the menu. A changed setting applies at once to what was found before.
  - With the setting off, the app does not look by itself and there is no line; the menu item still works.
