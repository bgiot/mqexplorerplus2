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

- **MSG-010 [P]** Columns are sortable. Selection: All, None, Invert.
- **MSG-011 [N]** Additional MQMD columns available through a column chooser: Persistence, Expiry, Backout count, Reply-to queue / queue manager, User ID, Put application name/type, Message type, Feedback, Report.

## 3. Browse and search

- **MSG-020 [P]** "Browse limit" field, default from settings (500). Browsing opens the queue with `MQOO_BROWSE` and reads with `MQGMO_BROWSE_FIRST` then `MQGMO_BROWSE_NEXT` (no destructive get), stopping at the limit, at the end of the queue (`MQRC_NO_MSG_AVAILABLE`), or on cancel.
- **MSG-021 [P]** **Search queue from top (F5)**: clears the grid and browses from the first message. When search criteria are set, only matching messages are shown, but the limit counts *every browsed message*, matched or not.
- **MSG-022 [P]** **Continue search from last found**: positions the browse cursor on the last message in the grid (browse with `MQMO_MATCH_MSG_ID` on its MsgId), then continues with `BROWSE_NEXT`, appending to the grid. If that message no longer exists, browsing restarts from the top.
- **MSG-023 [P]** **Search in cache (last resultset)**: applies the criteria to the messages already loaded, without reading the queue. The first in-cache search keeps a copy of the full result set; later in-cache searches filter that copy; a new browse discards it. The UI shows that results come from the cache.
- **MSG-024 [P]** Search criteria (AND):
  - **Text**: regular expression, case-insensitive, matched against the message text. Messages without text (non-`MQSTR` format) are **not** excluded by the text criterion. [P — keep, but the UI must state it]
  - **Priority**: exact value.
  - **Put timestamp from / to**: dates; `to` is inclusive of the whole day.
- **MSG-025 [P]** "Apply" re-runs the search; "Clear" empties the criteria.
- **MSG-026 [P]** Progress during browse shows "Browsing messages… [n]" and can be cancelled. Before each browse the queue details (depth, get/put) are refreshed.
- **MSG-027 [C]** The text criterion is evaluated in the MQ worker on the decoded text so that only matches and summaries cross IPC (ARC-033).
- **MSG-028 [N]** Optional search on hex bytes (`MsgId`, `CorrelId`, body contains hex sequence).
- **MSG-029 [?]** v1 shows a "Multi-Thread" toggle (setting `browseMultiThread`) that the browse code does not use. v2 drops it unless Q-08 decides otherwise.

## 4. Message details viewers

- **MSG-030 [P] Raw**: message text (`MQSTR` only, decoded with the message CCSID, §6). Read-only, searchable (regex highlight), selectable, with **Copy raw data** to clipboard (NUL characters removed).
- **MSG-031 [P] Hex**: 16 bytes per row: offset, hex bytes, characters in the display code page (CP-1252 or EBCDIC). Non-printable characters shown as `.`.
- **MSG-032 [P] XML**: if the text parses as XML, a formatted, collapsible tree/editor view; otherwise shows `<not_an_xml_structure />`.
- **MSG-033 [P] Json**: if the text parses as JSON, a collapsible tree with type colouring and array lengths; otherwise empty.
- **MSG-034 [P] Parser**: result of the loaded parser definition applied to the message text (spec 07). Shows the definition file name and a Load… action.
- **MSG-035 [C]** Viewers load the full body on demand (ARC-033); bodies over a configurable size (default 10 MiB) show a warning and the first part only, with "load all".
- **MSG-036 [N]** A **Properties** tab shows the full MQMD and message properties (MQRFH2 / named properties retrieved with `MQGMO_PROPERTIES_IN_HANDLE`). v1 did not show them.

## 5. Message actions

| Action | Targets | Behaviour |
|---|---|---|
| Delete… | Selected messages | Confirm "You are going to delete N message(s). Are you sure?". Open with `MQOO_INPUT_SHARED`, destructive get with `MQMO_MATCH_MSG_ID` per message, no syncpoint. Messages already gone (`2033`) are skipped silently. Then refresh **[P]** |
| Forward… | Selected messages | Pick destination queue (CON-024, same queue manager connection). Get each message under syncpoint by MsgId and put it under syncpoint to the destination; commit at the end; on any error roll back both. Messages already gone are skipped. Then refresh **[P]** |
| Export… | Selected messages | CSV export (§5.1) **[P]** |
| Put Message… | Queue | Put dialog (§7) **[P]** |
| Clear (Delete Command) / Clear (Truncate Command) | Queue | As EXP-025, confirmation "You are going to empty the queue (<action>). Are you sure?" **[P]** |
| Get Allow / Get Inhibit / Put Allow / Put Inhibit | Queue | As in spec 04 **[P]** |
| Unload… / Load… | Queue | Dump (spec 06) **[P]** |

- **MSG-040 [P]** Forward to a queue on another queue manager: v1 supports committing both connections (not atomic across queue managers). v2 keeps it and warns that it is not atomic.
- **MSG-041 [N]** Forward option "copy" (browse + put, leave original) in addition to move.

### 5.1 CSV export

- **MSG-045 [P]** Dialog: destination file (`.csv`), "include hex data". Exports the selected messages (or all shown if none selected — confirm with Q-09; v1 exports the selected ones).
- **MSG-046 [P]** Format: UTF-8 with BOM, comma separated, every value in double quotes, quotes doubled. Header row `PutTimestamp,Format,Priority,Length,Data` plus `CCSID,Encoding,Hex` when hex is included. `PutTimestamp` format `yyyy-MM-dd-HH.mm.ss.ffffff` (local time). `Data` is the message text (empty for non-text). `Hex` is the full body in upper-case hex.
- **MSG-047 [P]** On success: message "File '<name>' generated."

## 6. Character sets

- **MSG-050 [P]** Message text decoding uses the MQMD CCSID, mapped to a JS decoder through a CCSID table (port of v1 `WsUtils.GetEncoding`, spec 08 §5). If decoding fails, fall back to Latin-1 decoding of the bytes.
- **MSG-051 [P]** Display code page selector for IDs and hex character column: **CP-1252** or **EBCDIC** (v1 used code page 500 for display; v2 uses the "EBCDIC code page" setting, default `CP500`).
- **MSG-052 [N]** The codepages package MUST include at least EBCDIC 037, 273, 277, 278, 280, 284, 285, 297, 500, 871, 1047, 1140–1149, plus all single-byte Windows/ISO code pages and UTF-8/UTF-16. Double-byte EBCDIC is optional (Q-10).

## 7. Put message dialog

- **MSG-060 [P]** Shows the destination queue. Modes: **Single message** or **From text file**.
- **MSG-061 [P]** Single: content (multi-line text, required, non-empty).
- **MSG-062 [P]** From text file: file picker (`.txt`); the file is read and validated, showing the number of lines; **each line becomes one message**; option "skip blank lines". An unreadable file shows "We encountered an error reading the file!".
- **MSG-063 [P]** Properties: priority (required, 1–9 [P: v1 range], default = "put priority" setting, 5), CCSID (required, default = queue manager CCSID), "set correlation ID" with a 48-hex-digit value (24 bytes), generated automatically when checked and empty (16 random bytes + first 8 repeated).
- **MSG-064 [P]** Messages are put with format `MQSTR`, the given priority and CCSID; text encoded with that CCSID. If a group ID is set, `MsgSeqNumber` is the logical sequence number, incremented per line in file mode (internal API, not shown in v1 UI).
- **MSG-065 [P]** "Close after put" option. If unchecked, the dialog stays open and shows "N message put @H:mm:ss".
- **MSG-066 [C]** Priority 0 SHOULD be allowed (MQ allows 0–9); v1 restricted to 1–9. Decide in Q-11.
- **MSG-067 [N]** Put from file mode "whole file as one message" and binary file put.
- **MSG-068 [N]** Optional MQMD fields: persistence, expiry, reply-to queue / queue manager, message type, format, and message properties.
