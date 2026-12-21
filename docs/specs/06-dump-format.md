# 06 — Queue dump (unload / load)

v1 writes and reads the text format of IBM SupportPac MO03 **qload**, which is the same format as the IBM MQ `dmpmqmsg` command (MQ 8+). Compatibility with both is a hard requirement (G4). Default file extension: `.qdump`.

## 1. File format

The file is line oriented text. v1 writes it as UTF-8 without BOM and reads it as UTF-8 (BOM tolerated).

### 1.1 General rules

- **DMP-001 [P]** Lines that are empty, whitespace-only, or start with `*` are comments and are ignored when reading.
- **DMP-002 [P]** A message is: an optional `N` line, zero or more attribute lines (`A`), then one or more data lines (`X`, `S`, `T`). The next `A` or `N` line starts a new message.
- **DMP-003 [P]** The first character of a line is the record type. Any other first character where a record is expected is an error ("Expected message attribute at line n" / "Expected message at line n").

### 1.2 Header (written when "write header" is on)

```
* QLOAD (Dotc.MQ.Dump) Created:<local date time>
* Qmgr  = <queue manager name>
* Queue = <queue name>

```

- **DMP-005 [P]** The header is made of comments. The keyword `QLOAD` MUST stay in the first line (v1 comment: needed for compatibility). v2 writes `* QLOAD (MQ Explorer Plus 2) Created:<ISO date time>`.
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

- **DMP-010 [P]** Text values are written trimmed of trailing NULs (v1 `ToString(encoding).TrimEnd('\0')`) and, on read, NUL-padded to the field length. v1 encodes text fields as UTF-8; v2 MUST do the same so round trips are identical.
- **DMP-011 [P]** Integers are decimal, invariant culture. A value that does not parse is an error ("Invalid message attribute value on line n").
- **DMP-012 [P]** "Write message descriptor" off → no `A` lines are written; messages load with a default MQMD.
- **DMP-013 [N]** `dmpmqmsg` can also write message property lines. v2 MUST at least skip unknown property records it can detect (Q-12) and SHOULD support them when properties are implemented (MSG-036).

### 1.4 Data lines

| Type | Syntax | Meaning |
|---|---|---|
| `X` | `X <hex>[ <anything>]` | Hex bytes. Leading spaces after `X` are skipped; reading stops at the first space, so an ASCII column after the hex is ignored. Upper or lower case hex accepted; an invalid digit is an error ("Badly formed HEX string on line n") |
| `S` | `S "<text>"` or `S <text>` | String bytes. Quoted form: `~"` is `"` and `~~` is `~`; any other `~x` is an error ("Unexpected escape sequence on line n"); text ends at the closing quote. Unquoted form: text up to the last non-space character |
| `T` | `T <text>` | Text from column 3 to end of line, written as is (v1 uses `WriteString`, i.e. the message CCSID) |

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
| Source info | Queue name, depth, "only selected messages (N)" (enabled when messages are selected) | off |
| Read settings | **Leave messages on queue** (browse) or remove them | leave |
| | Use transaction (only when removing), transaction size 1–999 999 999 | off, 100 |
| | Convert on get (`MQGMO_CONVERT`) with target CCSID and Encoding (empty = CCSID 0 `MQCCSI_Q_MGR`, Encoding 546 `MQENC_NATIVE`) | off |
| Write settings | Write header, write message index, write message descriptor | on, off, on |
| | Data width (v1: fixed 25, not in the UI; v2 MAY expose it) **[C]** | 25 |
| | Add ASCII column, ASCII file (mixed `S`/`X`) | off, off |
| | Convert EBCDIC hex IDs to ASCII (MsgId, CorrelId, GroupId) | off |
| Destination | File name (`.qdump`) | |

- **DMP-030 [P]** The unload uses its own connection (ARC-011). Queue opened with `MQOO_BROWSE | MQOO_INPUT_SHARED` (+ fail if quiescing).
- **DMP-031 [P]** Each message is read with `MQGMO_BROWSE_NEXT | MQGMO_NO_WAIT | MQGMO_PROPERTIES_AS_Q_DEF`, MQGMO version 1, match on MsgId+CorrelId, not in group, not a segment, segmentation inhibited. With conversion: `MQGMO_CONVERT` with the requested CCSID/encoding in the MQMD.
- **DMP-032 [P]** When removing: after writing, the message under the cursor is removed with `MQGMO_MSG_UNDER_CURSOR` (syncpoint if "use transaction"). With transaction size N, commit every N messages and at the end.
- **DMP-033 [P]** "Only selected messages": the selected MsgIds become ID filters; each filter browses for that MsgId (match MsgId). CorrelId and GroupId filters exist in the engine (GroupId uses MQGMO version 2 and `MQMO_MATCH_GROUP_ID`) and SHOULD be exposed in the UI **[N]**.
- **DMP-034 [P]** `MQRC_NO_MSG_AVAILABLE` and `MQRC_NOT_CONVERTED` end the read loop (for a filter: skip to the next filter).
- **DMP-035 [C]** v2 MUST report how many messages were not converted instead of stopping silently on `MQRC_NOT_CONVERTED` (v1 stops the unload there). Option: write them unconverted.
- **DMP-036 [P]** Progress shows the message count, cancellable. Result: "File '<name>' generated."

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
- **DMP-043 [P]** Errors are shown with their line number; MQ errors keep the reason code.
- **DMP-044 [N]** Add "Pass all/identity context" only if needed (commented out in v1).

### 3.1 ID conversion

- **DMP-050 [P]** EBCDIC↔ASCII ID conversion converts the 24 ID bytes with the "EBCDIC code page" setting (default CP500) ↔ ASCII. It is applied to MSI, COI and GRP only, on write (EBCDIC→ASCII) or on load (ASCII→EBCDIC). Use case: IDs that are readable text created on z/OS.

## 4. Test corpus

- **DMP-060 [N]** The `dump` package MUST have golden-file tests: files produced by v1 (all option combinations), by `dmpmqmsg`, and by `qload` (MO03) must parse to the expected MQMD and bytes; v2 output for the same input must be byte-identical to v1 output (except the header date and product name).
