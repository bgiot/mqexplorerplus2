# 06 — Queue dump (unload / load)

v1 writes and reads the text format of IBM SupportPac MO03 **qload**, which is the same format as the IBM MQ `dmpmqmsg` command (MQ 8+). Compatibility with both is a hard requirement (G4). Default file extension: `.qdump`.

## 1. File format

The file is line oriented text. v1 writes it as UTF-8 without BOM and reads it as UTF-8 (BOM tolerated). v2 works on bytes: what is in the MQMD text fields and in `S` and `T` lines goes through unchanged, whatever its character set.

### 1.1 General rules

- **DMP-001 [P]** Lines that are empty, whitespace-only, or start with `*` are comments and are ignored when reading.
- **DMP-002 [P]** A message is: an optional `N` line, zero or more attribute lines (`A`), then one or more data lines (`X`, `S`, `T`). The next `A` or `N` line starts a new message.
- **DMP-003 [P]** The first character of a line is the record type. Any other first character where a record is expected is an error ("Expected message attribute at line n" / "Expected message at line n").

- **DMP-004 [C]** Without attribute lines each message starts with an `N` line, as `dmpmqmsg` writes it. v1 left it out, and could not read its own file back.
- **DMP-007 [C]** Lines end with LF on every platform. v1 (Windows) wrote CR LF, which `dmpmqmsg` on Linux rejects ("Expected message attribute at line 4", checked with 10.0.1). v1 and v2 read both.

### 1.2 Header (written when "write header" is on)

```
* QLOAD (Dotc.MQ.Dump) Created:<local date time>
* Qmgr  = <queue manager name>
* Queue = <queue name>

```

- **DMP-005 [P]** The header is made of comments. The keyword `QLOAD` MUST stay in the first line (v1 comment: needed for compatibility): `dmpmqmsg` refuses a file without it, so the dialog and `mqx` say so when the header is left out **[N]**. v2 writes `* QLOAD (MQ Explorer Plus 2) Created:<ISO date time>`.
- **DMP-006 [P]** With "write message index" on, `* Index <n>` is written before each message.

### 1.3 Attribute lines (MQMD)

Format: `A <CODE> <value>` (code at columns 3–5, value from column 7). A line `A <CODE>` without value leaves the field at its default. An unknown code is an error ("Unrecognised attribute on line n").

| Code | MQMD field | Value | Notes |
|---|---|---|---|
| VER | Version | int | Written as `max(version, 2)` |
| RPT | Report | int | |
| MST | MsgType | int | |
| EXP | Expiry | int | |
| FDB | Feedback | int | |
| ENC | Encoding | int | |
| CCS | CodedCharSetId | int | |
| FMT | Format | text, 8 chars | Padded with NUL on read |
| PRI | Priority | int | |
| PER | Persistence | int | |
| MSI | MsgId | hex, 24 bytes | Subject to ID conversion (§3) |
| COI | CorrelId | hex, 24 bytes | Subject to ID conversion |
| BOC | BackoutCount | int | |
| RTQ | ReplyToQ | text, 48 | |
| RTM | ReplyToQMgr | text, 48 | |
| USR | UserIdentifier | text, 12 | |
| ACC | AccountingToken | hex, 32 | |
| AID | ApplIdentityData | text, 32 | Read only (v1 writes AIX). **v1 bug:** reads only 3 bytes; v2 reads 32 **[C]** |
| AIX | ApplIdentityData | hex | Written by v1 |
| PAT | PutApplType | int | |
| PAN | PutApplName | text, 28 | |
| PTD | PutDate | text, 8 (`YYYYMMDD`) | |
| PTT | PutTime | text, 8 (`HHMMSSTH`) | |
| AOD | ApplOriginData | text, 4 | Read only (v1 writes AOX) |
| AOX | ApplOriginData | hex | Written by v1 |
| GRP | GroupId | hex, 24 | Subject to ID conversion |
| MSQ | MsgSeqNumber | int | |
| OFF | Offset | int | |
| MSF | MsgFlags | int | |
| ORL | OriginalLength | int | |

- **DMP-010 [P]** Text values are written trimmed of trailing NULs (v1 `ToString(encoding).TrimEnd('\0')`) and, on read, NUL-padded to the field length. v2 writes the bytes MQ gives, unchanged, as `dmpmqmsg` does **[C]** (v1: UTF-8). Over a client connection that is UTF-8 (ARC-025); over a local one it is the CCSID of the queue manager. Loading puts the bytes of the file, so a dump with accents in these fields must be loaded over the same kind of connection.
- **DMP-011 [P]** Integers are decimal, invariant culture. A value that does not parse is an error ("Invalid message attribute value on line n").
- **DMP-012 [P]** "Write message descriptor" off → no `A` lines are written; messages load with a default MQMD.
- **DMP-013 [N]** `dmpmqmsg` can also write message property lines. v2 MUST at least skip unknown property records it can detect and SHOULD support them when properties are implemented (MSG-036). `dmpmqmsg` 10.0.1 was seen to write no such lines: properties come as an MQRFH2 header in the body, and v2 does the same (DMP-037). So an unknown record type stays an error.

### 1.4 Data lines

| Type | Syntax | Meaning |
|---|---|---|
| `X` | `X <hex>[ <anything>]` | Hex bytes. Leading spaces after `X` are skipped; reading stops at the first space, so an ASCII column after the hex is ignored. Upper or lower case hex accepted; an invalid digit is an error ("Badly formed HEX string on line n") |
| `S` | `S "<text>"` or `S <text>` | String bytes. Quoted form: `~"` is `"` and `~~` is `~`; any other `~x` is an error ("Unexpected escape sequence on line n"); text ends at the closing quote. Unquoted form: text up to the last non-space character |
| `T` | `T <text>` | Text from column 3 to end of line, written as is (v1 uses `WriteString`, i.e. the message CCSID; v2 takes the bytes of the file) **[C]** |

- **DMP-015 [P]** Data lines of one message are concatenated in order into the body.
- **DMP-016 [P]** `S` characters are written as single bytes (Latin-1 style: v1 `Convert.ToChar(byte)` on write and `Write(char)` on read). v2 MUST round-trip bytes 0x00–0xFF exactly in `S` lines.

### 1.5 Writing the body

- **DMP-020 [P]** "Data width" (default 25) = number of bytes per `X` line. Each `X` line is `X ` + `2 × width` hex digits (upper case), last line shorter.
- **DMP-021 [P]** "Add ASCII column": after the hex, pad to `width + 1` byte positions with two spaces each, then `<` + printable ASCII (32–126) or `.` per byte + `>`.
- **DMP-022 [P]** "ASCII file" (mixed mode): the body is split into runs. Runs of *invariant* characters (`a–z`, `A–Z`, `0–9` and ` '()+,-./:=?_`) are written as quoted `S` lines of at most `2 × width − 2` characters; other runs as `X` lines. The first run is always written as an `S` line (possibly `S ` empty) even when it is empty.
- **DMP-023 [P]** Otherwise the body is written only as `X` lines.
- **DMP-024 [P]** An empty line is written after each message.

## 2. Unload (create dump)

Dialog **Create Dump** **[P]**:

| Group | Option | Default |
|---|---|---|
| Source info | Queue name, depth, "only selected messages (N)" (enabled when messages are selected) | on when messages are selected **[C]** (v1: off) |
| Read settings | **Leave messages on queue** (browse) or remove them | leave |
| | Use transaction (only when removing), transaction size 1–999 999 999 | off, 100 |
| | Convert on get (`MQGMO_CONVERT`) with target CCSID and Encoding (empty = CCSID 0 `MQCCSI_Q_MGR`, Encoding 546 `MQENC_NATIVE`). A tooltip explains it **[N]** | off |
| Write settings | Write header, write message index, write message descriptor | on, off, on |
| | Data width (v1: fixed 25, not in the UI; v2 MAY expose it) **[C]** | 25 |
| | Add ASCII column, ASCII file (mixed `S`/`X`) | off, off |
| | Convert EBCDIC hex IDs to ASCII (MsgId, CorrelId, GroupId) | off |
| Destination | File name (`.qdump`) | |

- **DMP-030 [P]** The unload uses its own connection (ARC-011). Queue opened with `MQOO_BROWSE` (+ fail if quiescing), and `MQOO_INPUT_SHARED` only when removing, so a dump that leaves the messages needs no authority to get them **[C]**.
- **DMP-031 [P]** Each message is read with `MQGMO_BROWSE_NEXT | MQGMO_NO_WAIT | MQGMO_PROPERTIES_AS_Q_DEF`, MQGMO version 1, match on MsgId+CorrelId, not in group, not a segment, segmentation inhibited. With conversion: `MQGMO_CONVERT` with the requested CCSID/encoding in the MQMD.
- **DMP-032 [P]** When removing: after writing, the message under the cursor is removed with `MQGMO_MSG_UNDER_CURSOR` (syncpoint if "use transaction"). With transaction size N, commit every N messages and at the end.
- **DMP-033 [P]** "Only selected messages": the selected MsgIds become ID filters; each filter browses for that MsgId (match MsgId). Without a selection, the dialog has the filters **Correlation ID** and **Group ID** (`MQMO_MATCH_CORREL_ID`, `MQMO_MATCH_GROUP_ID`); with both, a message must match both. An ID has up to 48 hexadecimal digits, with or without spaces, and is filled up with zeros **[N]**.
- **DMP-034 [P]** `MQRC_NO_MSG_AVAILABLE` and `MQRC_NOT_CONVERTED` end the read loop (for a filter: skip to the next filter).
- **DMP-035 [C]** v2 MUST report how many messages were not converted instead of stopping silently on `MQRC_NOT_CONVERTED` (v1 stops the unload there). v2 writes them unconverted, with their own CCSID and encoding, and tells how many.
- **DMP-036 [P]** Progress shows the message count, cancellable. Result: "File '<name>' generated."
- **DMP-037 [C]** Messages are read with `MQGMO_PROPERTIES_FORCE_MQRFH2`, so message properties are in the file whatever `PROPCTL` the queue has.
- **DMP-038 [N]** When removing, a message leaves the queue only after it is in the file; the file is flushed to disk before each commit. After an error or a cancel the open transaction is backed out and its messages are cut from the file, so each message is in one place. If the connection is lost during a commit (or a removal without transaction), nobody knows the outcome: the messages stay in the file and the user is told how many may still be on the queue. A dump is written next to the destination. One that leaves the messages only replaces an existing file when it is complete. One that removes them gets its final name just before the first message leaves the queue; the file it replaces is kept beside it until the end, and comes back when no message was removed. When the file cannot be saved and all messages are still on the queue, nothing of it stays.
- **DMP-039 [C]** Selected messages are found by their IDs and token (MSG-012) from the start of the queue. v1 searched by MsgId from the cursor on, and missed those before it.

## 3. Load

Dialog **Load Dump** **[P]**:

| Option | Default |
|---|---|
| Source file (`.qdump`), validated on selection: "Dump file OK. It contains N message(s)." or "Dump file Invalid! <error>." | |
| Context: Default, **Set all**, Set identity, No context | Set all |
| Use transaction, transaction size | on, 100 |
| Convert ASCII hex IDs to EBCDIC (MsgId, CorrelId, GroupId) | off |

- **DMP-040 [P]** Validation parses the whole file in simulation mode (no MQ call) and counts messages; load is allowed only for a valid file.
- **DMP-041 [P]** Load uses its own connection. Open options per context: Set all → `MQOO_OUTPUT | MQOO_SET_ALL_CONTEXT` + `MQPMO_SET_ALL_CONTEXT`; Set identity → `MQOO_SET_IDENTITY_CONTEXT` + `MQPMO_SET_IDENTITY_CONTEXT`; No context → `MQPMO_NO_CONTEXT`; Default → plain output.
- **DMP-042 [P]** Each message is put with the MQMD from the file; syncpoint when "use transaction", committing every N and at the end.
- **DMP-043 [P]** Errors are shown with their line number; MQ errors keep the reason code. After an error or a cancel the open transaction is backed out, and the user is told how many messages are loaded and which message of the file had the problem.
- **DMP-044 [N]** Add "Pass all/identity context" only if needed (commented out in v1).

### 3.1 ID conversion

- **DMP-050 [P]** EBCDIC↔ASCII ID conversion converts the 24 ID bytes with the "EBCDIC code page" setting (default CP500) ↔ ASCII. It is applied to MSI, COI and GRP only, on write (EBCDIC→ASCII) or on load (ASCII→EBCDIC). Use case: IDs that are readable text created on z/OS. What has no counterpart becomes `?`, as in v1, so an ID that is not text is damaged for good: the dialog warns about it.

## 4. Test corpus

- **DMP-060 [N]** The `dump` package MUST have golden-file tests: files produced by v1 (all option combinations), by `dmpmqmsg`, and by `qload` (MO03) must parse to the expected MQMD and bytes; v2 output for the same input must be byte-identical to v1 output (except the header date and product name, the line ends (DMP-007) and the `N` lines (DMP-004)).

The files are in `packages/dump/golden`. Those of v1 are made by v1's own writer, compiled against stand-ins for the IBM classes (`v1-harness`). `qload` itself is no longer available; `dmpmqmsg` is its successor. Loading v2 files with `dmpmqmsg` was checked by hand.
