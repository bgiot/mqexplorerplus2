# 05 — Messages

A **message list document** shows messages of one queue. It is opened from the queue list (Browse) or the Open Queue dialogs (CON-020). Title: `QUEUE@QMNAME`.

## 1. Layout

- **MSG-001 [P]** Ribbon groups: **Browse / Search**, **Search Criteria**, **Selection**, **Actions**, **Queue status**, **Dump**, **Parser**.
- **MSG-002 [P]** Upper part: message grid. Lower part: details of the highlighted message with tabs **Raw**, **Hex**, **XML**, **Json**, **Parser** (§4).
- **MSG-003 [P]** Status bar: connection info, queue depth, get/put status of the queue, last update time, total and selected message counts, display code page selector (CP-1252 / EBCDIC, §6).

## 2. Grid columns

| Column | Content |
|---|---|
| (checkbox) | Selection |
| # | Index: position of the message in browse order (1-based); continues from the last index when "continue" is used |
| Put Timestamp | `PutDate` + `PutTime` of the MQMD, shown in local time |
| Length | Message data length in bytes |
| Format | MQMD `Format` |
| Priority | MQMD `Priority` |
| CCSID | MQMD `CodedCharSetId` |
| Encoding | MQMD `Encoding` |
| Preview | Text with CR/LF removed (only for `MQSTR` messages), truncated to the column |
| Message Id / Message Id (bytes) | Message ID as text in the display code page / as hex |
| Correlation Id / Correlation Id (bytes) | Same for CorrelId |
| Group Id / Group Id (bytes) | Same for GroupId |
| Logical Seq # | MQMD `MsgSeqNumber` |

- **MSG-010 [P]** Columns are sortable. Selection: All, None, Invert, just before Delete, Forward and Export.
- **MSG-011 [N]** **Columns…** chooses the columns of all message lists; the choice is kept in the settings. Next to those above, which show by default, there are Message type, Persistent, Expiry (seconds left), Backout count, Reply-to queue, Reply-to queue manager, User ID, Put application, Put application type, Feedback and Report, the last three with the names of the MQ constants. `#` always shows. *Default* selects the columns above again. A list sorted by a column that is hidden goes back to queue order.
- **MSG-012 [C]** Several messages can have the same message ID and correlation ID. So each action on a message of a list finds it by these IDs and by the message token that the queue manager gave it: showing it, its properties, searching the loaded messages, Continue, export, delete, forward and unload. A token ends when the queue manager restarts: a message that was listed before then counts as no longer on the queue, until the list is refreshed. v1 takes the first message with the ID.

## 3. Browse and search

- **MSG-020 [P]** "Browse limit" field, default from settings (500); it is joined to the two buttons it counts for, with a tooltip instead of a label. Browsing opens the queue with `MQOO_BROWSE` and reads with `MQGMO_BROWSE_FIRST` then `MQGMO_BROWSE_NEXT` (no destructive get), stopping at the limit, at the end of the queue (`MQRC_NO_MSG_AVAILABLE`), or on cancel.
- **MSG-021 [P]** **Search queue from top (F5)**: clears the grid and browses from the first message. When search criteria are set, only matching messages are shown, but the limit counts *every browsed message*, matched or not.
- **MSG-022 [P]** **Continue search from last found**: positions the browse cursor on the last message in the grid (browse with `MQMO_MATCH_MSG_ID` on its MsgId), then continues with `BROWSE_NEXT`, appending to the grid. v2 continues after the last message *read*, matching or not, and finds it by its IDs and token (MSG-012) **[C]**. If that message no longer exists, browsing restarts from the top and the grid is emptied first.
- **MSG-023 [P]** **Search in cache (last resultset)**: applies the criteria to the messages already loaded, without reading the queue. The first in-cache search keeps a copy of the full result set; later in-cache searches filter that copy; a new browse discards it. The UI shows that results come from the cache, with "Show all loaded" to go back. v2 keeps summaries only (ARC-033), so for a text criterion the worker reads just the loaded messages again; one that is no longer on the queue is judged by its preview **[C]**.
- **MSG-024 [P]** Search criteria (AND):
  - **Text**: regular expression, case-insensitive, matched against the message text. Messages without text (non-`MQSTR` format) are **not** excluded by the text criterion. [P — keep, but the UI must state it]
  - **Priority**: exact value.
  - **Put timestamp from / to**: dates; `to` is inclusive of the whole day.
- **MSG-025 [P]** "Apply" re-runs the search; "Reset filters" empties the criteria **[C]**: v1 called it "Clear", which is also the word for emptying a queue.
- **Layout [C]:** the criteria and the search buttons are together in a panel above the list: the criteria first, each with its label above it, then the search buttons, the note about messages without text (when searching for text) and Reset filters. The selection and action buttons are below the panel, next to the list.
- **MSG-026 [P]** Progress during browse shows "Browsing messages… [n]" and can be cancelled (UI-030). The total is the queue depth or the limit, whichever is lower; it is not known for Continue. Before each browse the queue details (depth, get/put) are refreshed.
- **MSG-027 [C]** The text criterion is evaluated in the MQ worker on the decoded text so that only matches and summaries cross IPC (ARC-033).
- **MSG-028 [N]** **Search in** says what the text field is about: the text (MSG-024), or bytes in the data, the message ID, the correlation ID or the group ID. Bytes are typed in hexadecimal, with or without spaces, and match anywhere, but only from a whole byte. For data, the worker looks at the whole body of every message, whatever its format. A search in the loaded messages works the same; a message that is no longer on the queue then does not match bytes in the data.
- **MSG-029 [C]** v1 shows a "Multi-Thread" toggle (setting `browseMultiThread`) that the browse code does not use. v2 does not have it.

- **MSG-019 [C]** Browsing leaves out message properties (`MQGMO_NO_PROPERTIES`), so body, length and format are those the application put, whatever the queue's `PROPCTL`. The Properties tab (MSG-036) asks for them.

## 4. Message details viewers

- **MSG-030 [P] Raw**: message text (`MQSTR` only, decoded with the message CCSID, §6). Read-only, searchable (regex highlight), selectable, with **Copy raw data** to clipboard (NUL characters removed).
- **MSG-031 [P] Hex**: 16 bytes per row: offset, hex bytes, characters in the display code page (CP-1252 or EBCDIC). Non-printable characters shown as `.`. Of a longer message it shows the first 16,000,000 bytes, and says so **[C]**.
- **MSG-032 [P] XML**: if the text parses as XML, a formatted, collapsible tree/editor view; otherwise says that the text is not valid XML **[C]** (v1 showed `<not_an_xml_structure />`).
- **MSG-033 [P] Json**: if the text parses as JSON, a collapsible tree with type colouring and array lengths; otherwise says that the text is not valid JSON **[C]**. Numbers are shown as they are in the text, with all their digits **[C]**.
- **MSG-034 [P] Parser**: result of the loaded parser definition applied to the message text (spec 07). Shows the definition file name and a Load… action.
- **MSG-035 [C]** Viewers load the full body on demand (ARC-033); bodies over 1 MiB show a warning and the first part only, with "load all". Making the size a setting is optional. The raw view draws at most 2 MiB of text; copying takes everything loaded.
- **MSG-036 [N]** A **Properties** tab shows the message properties (name, value, type) and every field of the MQMD, with the name of the MQ constant where there is one. Both are read when the tab opens, for every message, text or not. Properties come as an MQRFH2 header (`MQGMO_PROPERTIES_FORCE_MQRFH2`), whose folders are read in any CCSID and encoding. Names in the `usr` folder are shown without it, others as `folder.name`. A folder that is not name and value pairs is shown as it is. Identifiers are in hexadecimal; the message, correlation and group ID are also shown as characters in the display code page, as in the list, or as "none" when they are not set. v1 did not show any of this.

## 5. Message actions

The buttons that open a dialog about the messages of the queue (Put, Delete, Forward, Export, Unload, Load) form one group, after the selection buttons. The Queue menu has the rest.

| Action | Targets | Behaviour |
|---|---|---|
| Delete… | Selected messages | Confirm "You are going to delete N message(s). Are you sure?". Open with `MQOO_INPUT_SHARED`, destructive get with `MQMO_MATCH_MSG_ID` and `MQMO_MATCH_CORREL_ID` per message, no syncpoint. Runs in the document with progress (UI-030) and can be cancelled between chunks of 100. Messages already gone (`2033`) are skipped silently. Then refresh **[P]** |
| Forward… | Selected messages | Pick destination queue (CON-024, same queue manager connection). Get each message under syncpoint by MsgId and put it under syncpoint to the destination. Runs in the document with progress (UI-030). Each group of 100 messages is one unit of work: committed together, or rolled back on any error. v1 used one unit of work for everything, which fails above about 5 000 messages with the default `MAXUMSGS(10000)` **[C]**. After an error or Cancel the messages not moved yet stay on the source, and the document says how many were moved **[C]**. Messages already gone are skipped. IDs, priority, persistence and message properties stay; put date and user are new, as in v1. If the connection is lost during the commit, the outcome is unknown and the error says so **[C]**. Then refresh **[P]** |
| Export… | Selected messages | CSV export (§5.1) **[P]** |
| Put Message… | Queue | Put dialog (§7) **[P]** |
| Clear (Delete Command) / Clear (Truncate Command) | Queue | As EXP-025, with the same confirmation, from the Queue menu **[P]** |
| Get Allow / Get Inhibit / Put Allow / Put Inhibit | Queue | As in spec 04 **[P]** |
| Unload… / Load… | Queue | Dump (spec 06) **[P]** |

- **MSG-040 [P]** Forward to a queue on another queue manager: v1 supports committing both connections (not atomic across queue managers). The v1 screens never offered it, and v2 does not either: only queues of the same queue manager can be chosen, which includes remote queue definitions.
- **MSG-041 [N]** The Forward dialog has the choice **Move** (default) or **Copy**. A copy reads the messages with browse, so the originals stay and no authority to get them is needed; the rest is as for a move: groups of 100 per unit of work, the same IDs and properties, the same queue is not allowed. The document tells how many were copied, also when all went well, because the list does not change.

### 5.1 CSV export

- **MSG-045 [P]** Dialog: destination file (`.csv`), chosen with its own button, and "include hex data"; Export then starts it. Exports the selected messages, or all shown if none is selected; the dialog says which and how many. When it is done, the dialog shows only the result: the file, how many messages it contains, Open folder and Close. After Cancel it says that no file was written **[C]**. The file is written under a temporary name and put in place when complete, so a cancelled export never damages an existing file **[C]**. Messages no longer on the queue are left out and counted.
- **MSG-046 [P]** Format: UTF-8 with BOM, comma separated, every value in double quotes, quotes doubled, lines ending in CR LF. Header row, quoted as well: `PutTimestamp,Format,Priority,Length,Data` plus `CCSID,Encoding,Hex` when hex is included. `PutTimestamp` format `yyyy-MM-dd-HH.mm.ss.ffffff` (local time). `Data` is the message text (empty for non-text). `Hex` is the full body in upper-case hex.
- **MSG-047 [P]** On success: message "File '<name>' generated."
- **MSG-048 [C]** Spreadsheet programs run a text that starts with `=`, `+`, `-`, `@`, a tab or a line break as a formula. Such a text gets an apostrophe before it, unless it is a number such as `-12.50`. `Hex` always has the bytes of the message.

## 6. Character sets

- **MSG-050 [P]** Message text decoding uses the MQMD CCSID, mapped to a JS decoder through a CCSID table (port of v1 `WsUtils.GetEncoding`, spec 08 §5). If decoding fails, fall back to Latin-1 decoding of the bytes. For CCSIDs 1200, 13488 and 17584 the byte order comes from the MQMD Encoding, as MQ itself does **[C]**. A byte order mark at the start stays in the text, so that positions are those of the message **[C]**.
- **MSG-051 [P]** Display code page selector for IDs and hex character column: **CP-1252** or **EBCDIC** (v1 used code page 500 for display; v2 uses the "EBCDIC code page" setting, default `CP500`).
- **MSG-052 [N]** The codepages package MUST include at least EBCDIC 037, 273, 277, 278, 280, 284, 285, 297, 500, 871, 1047, 1140–1149, the DOS code pages that Windows queue managers use by default (437, 850, 858, 852, 866 and others), all single-byte Windows/ISO code pages including IBM's euro numbers for them (5346–5354), Chinese 936/950, and UTF-8/UTF-16. Double-byte EBCDIC is optional. The tables are generated from glibc by `scripts/gen-single-byte-tables.sh`; it has none for CCSID 838 (Thai), which is shown as Latin-1.

## 7. Put message dialog

- **MSG-060 [P]** Shows the destination queue. Modes: **Single message**, **From text file** or **Whole file** (MSG-067 **[N]**).
- **MSG-061 [P]** Single: content (multi-line text, required, non-empty).
- **MSG-062 [P]** From text file: file picker (`.txt`); the file is read and validated, showing the number of lines; **each line becomes one message**; option "skip blank lines". The file is read as UTF-8 or UTF-16, else as windows-1252, up to 50 MiB. An unreadable file shows "We encountered an error reading the file!".
- **MSG-063 [P]** Properties: priority (required, 0–9 (MSG-066), default = "put priority" setting, 5), CCSID (required, default = queue manager CCSID, or 1208 when that is unknown), "set correlation ID" with a 48-hex-digit value (24 bytes), generated automatically when checked and empty (16 random bytes + first 8 repeated).
- **MSG-064 [P]** Messages are put with format `MQSTR` (unless changed, MSG-068), the given priority and CCSID; text encoded with that CCSID. When a character does not exist in it, nothing is put and the dialog names the character **[C]**. Messages are put one by one without syncpoint, as in v1; after an error the dialog tells how many were put, and a put is never repeated automatically after a lost connection. If a group ID is set, `MsgSeqNumber` is the logical sequence number, incremented per line in file mode (internal API, not shown in v1 UI).
- **MSG-065 [P]** "Close after put" option. If unchecked, the dialog stays open and shows "N message put @H:mm:ss".
- **MSG-066 [C]** Priority 0 is allowed (MQ allows 0–9); v1 restricted to 1–9.
- **MSG-067 [N]** **Whole file**: any file, up to 100 MiB, becomes one message. The dialog shows its name and size. **As text** reads it as in MSG-062 and writes it in the chosen CCSID; line breaks stay. Otherwise the bytes are put as they are, and the CCSID only describes them; the default format is then blank instead of `MQSTR`. *As text* is on by default only when the file is UTF-8 or UTF-16 without NUL characters, so other files are not changed by accident. The MQ worker reads the file; the page only knows its name.
- **MSG-068 [N]** **More options**, closed at first, for every mode: persistence (as the queue says, yes, no), expiry in seconds (blank = never), message type (datagram, request, reply, report), reply-to queue and queue manager, format. A request needs a reply-to queue. They go for every message of a file.
- **MSG-069 [N]** Message properties, also under More options: name, type (text, whole number, decimal, true/false) and value. They are put as the `usr` folder of an MQRFH2 header in UTF-8, as JMS does, which the queue manager turns into message properties. Names have letters, digits and `_`, do not start with a digit or `JMS`, and are used once.
