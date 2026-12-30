# 08 — MQ operations & PCF

This spec pins down the exact MQI/PCF behaviour of v1 so that `packages/mq-ibm` reproduces it. Constants are IBM MQ names (`cmqc.h`, `cmqcfc.h`).

## 1. Connection

| Case | v1 call | v2 (`ibmmq`) |
|---|---|---|
| Local default QM | `new MQQueueManager()` | `MQCONNX("")` standard bindings |
| Local named QM | `new MQQueueManager(name)` | `MQCONNX(name)` standard bindings |
| Remote | `new MQQueueManager(name, {host, port, channel, userId, password, transport})` | `MQCONNX(name)` with `MQCNO_CLIENT_BINDING`, MQCD (`ConnectionName = host(port)`, `ChannelName`), MQCSP when a user ID is set (CON-041), MQSCO for TLS (CON-050) |

- **MQO-001 [P]** After connect, read: queue manager name (trim trailing spaces), `MQIA_CODED_CHAR_SET_ID` (default CCSID), `MQIA_PLATFORM`, `MQCA_COMMAND_INPUT_Q_NAME` via `MQINQ` on the queue manager object. Over a client connection `MQINQ` answers with the CCSID of the client's computer, so there the app reads the CCSID with `MQCMD_INQUIRE_Q_MGR` and waits at most 5 s **[N]**. Without an answer, or with "Avoid PCF" (MQO-021), the CCSID is unknown.
- **MQO-002 [P]** Retry rule CON-060 wraps every operation below.
- **MQO-005 [N]** Texts in message descriptors (queue names, user, put application, identity and origin data) are shown in the CCSID of the queue manager over a local connection, where MQ does not translate them, and as UTF-8 over a client connection (ARC-025). Dumps keep their bytes (DMP-010).

## 2. Open options

| v1 mode | Options (always `+ MQOO_FAIL_IF_QUIESCING`) | Used by |
|---|---|---|
| ForBrowse | `MQOO_BROWSE` | browse, cursor positioning |
| ForBrowseCo | `MQOO_BROWSE | MQOO_CO_OP` | (reserved) |
| ForSet | `MQOO_SET` | get/put inhibit fallback |
| ForRead | `MQOO_INPUT_SHARED` | get, delete, clear by delete, forward source |
| ForWrite | `MQOO_OUTPUT` | put, forward destination, load (default context) |
| ForWriteSetAllContext | `MQOO_OUTPUT | MQOO_SET_ALL_CONTEXT` | load (set all) |
| ForWriteSetIdentityContext | `MQOO_OUTPUT | MQOO_SET_IDENTITY_CONTEXT` | load (set identity) |
| ForWritePassAllContext / PassIdentity | `MQOO_OUTPUT | MQOO_PASS_*_CONTEXT` | (reserved) |
| ForQuery | `MQOO_INQUIRE` | queue info fallback |
| ForBrowseAndRead | `MQOO_BROWSE | MQOO_INPUT_SHARED` | unload |

## 3. Operations

### 3.1 Object lists

| Operation | PCF command | Parameters | Response |
|---|---|---|---|
| Queue names | `MQCMD_INQUIRE_Q_NAMES` | `MQCA_Q_NAME` = `prefix*` or `*`; `MQIA_Q_TYPE` = `MQQT_ALL` | `MQCACF_Q_NAMES` (string list) |
| Channel names | `MQCMD_INQUIRE_CHANNEL_NAMES` | `MQCACH_CHANNEL_NAME` = `prefix*` or `*`; `MQIACH_CHANNEL_TYPE` = `MQCHT_ALL` | `MQCACH_CHANNEL_NAMES` |
| Listener names | `MQCMD_INQUIRE_LISTENER` | `MQCACH_LISTENER_NAME` = `prefix*` or `*` | `MQCACH_LISTENER_NAME` of each response |

- **MQO-010 [P]** Names are trimmed, then filtered by the document filter (CON-012).
- **MQO-011 [P]** Listener inquiry failing with `MQRCCF_CFH_COMMAND_ERROR` returns an empty list (EXP-052).

### 3.2 Queue details

1. `MQCMD_INQUIRE_Q` with `MQCA_Q_NAME` and `MQIACF_Q_ATTRS` = [`MQIA_Q_TYPE`, `MQIA_USAGE`, `MQCA_BASE_Q_NAME`, `MQIA_MAX_Q_DEPTH`, `MQIA_INHIBIT_GET`, `MQIA_INHIBIT_PUT`, `MQIA_DEF_PRIORITY`, `MQCA_REMOTE_Q_MGR_NAME`, `MQCA_REMOTE_Q_NAME`, `MQCA_XMIT_Q_NAME`].
2. For Local/Transmission: `MQCMD_INQUIRE_Q_STATUS` with `MQIACF_Q_STATUS_ATTRS` = [`MQIA_CURRENT_Q_DEPTH`, `MQIA_OPEN_INPUT_COUNT`, `MQIA_OPEN_OUTPUT_COUNT`, `MQIACF_UNCOMMITTED_MSGS`].
3. **Fallback [P]**: if PCF fails (for example no authority on the command queue), open the queue `ForQuery` and use `MQINQ` for type, base queue, max depth, usage, inhibit get/put, current depth, open input/output counts. Uncommitted is shown as `?`. If the fallback also fails, the error carries the PCF error as detail `PCFError`.
4. `MQRC_UNKNOWN_OBJECT_NAME` on refresh is ignored (queue deleted meanwhile; row keeps last values) **[P]**. v2 SHOULD mark the row as "deleted" **[N]**.

- **MQO-020 [P]** The queue default priority (`MQIA_DEF_PRIORITY`) is kept as the internal default for new messages when no priority is given.
- **MQO-021 [P]** Setting `avoidPCFWhenPossible` (v1 app.config, default false) skips PCF and uses only the MQI fallbacks. v2 keeps it as an advanced setting.

### 3.3 Queue changes

| Operation | PCF | MQI fallback |
|---|---|---|
| Get allow/inhibit | `MQCMD_CHANGE_Q`: `MQCA_Q_NAME`, `MQIA_Q_TYPE` (actual type), `MQIA_INHIBIT_GET` = `MQQA_GET_ALLOWED`/`MQQA_GET_INHIBITED` | `MQSET` `MQIA_INHIBIT_GET` with `ForSet` |
| Put allow/inhibit | same with `MQIA_INHIBIT_PUT` | `MQSET` `MQIA_INHIBIT_PUT` |
| Clear (truncate) | `MQCMD_CLEAR_Q`: `MQCA_Q_NAME` | none |
| Clear (delete) | none | `ForRead`, `MQGET` with `MQGMO_FAIL_IF_QUIESCING` until `2033` |

- **MQO-025 [C]** A model queue is never changed, emptied, browsed, put to or used as a destination through the MQI: opening it would create a dynamic queue, and a temporary one goes again with its messages.
- **MQO-026 [C]** Commands that change something (truncate, channel and listener commands) are not repeated after a lost connection once they were sent, because they may have run. The error says that the answer is missing. Get/put status changes may be repeated.

### 3.4 Channels

| Operation | PCF | Parameters |
|---|---|---|
| Details | `MQCMD_INQUIRE_CHANNEL` | `MQCACH_CHANNEL_NAME`, `MQIACF_CHANNEL_ATTRS` = [`MQCACH_CHANNEL_NAME`, `MQIACH_CHANNEL_TYPE`, `MQCACH_CONNECTION_NAME`, `MQCACH_XMIT_Q_NAME`] |
| Status | `MQCMD_INQUIRE_CHANNEL_STATUS` | `MQCACH_CHANNEL_NAME`, `MQIACH_CHANNEL_INSTANCE_TYPE` = `MQOT_CURRENT_CHANNEL`, `MQIACH_CHANNEL_INSTANCE_ATTRS` = [`MQCACH_CHANNEL_NAME`, `MQIACH_MSGS`, `MQCACH_LAST_MSG_DATE`, `MQCACH_LAST_MSG_TIME`, `MQIACH_CHANNEL_STATUS`, `MQIACH_INDOUBT_STATUS`]. Failure (no current instance) → status Inactive |
| Start | `MQCMD_START_CHANNEL` | `MQCACH_CHANNEL_NAME` |
| Stop | `MQCMD_STOP_CHANNEL` | `MQCACH_CHANNEL_NAME`, `MQIACF_MODE` = `MQMODE_QUIESCE` / `MQMODE_FORCE` / `MQMODE_TERMINATE`, optional `MQIACH_CHANNEL_STATUS` = `MQCHS_INACTIVE` |
| Reset | `MQCMD_RESET_CHANNEL` | `MQCACH_CHANNEL_NAME`, `MQIACH_MSG_SEQUENCE_NUMBER` |
| Resolve | `MQCMD_RESOLVE_CHANNEL` | `MQCACH_CHANNEL_NAME`, `MQIACH_IN_DOUBT` = `MQIDO_COMMIT` / `MQIDO_BACKOUT` |

- **MQO-030 [N]** Channel status `MQIACH_MSGS` and last message date/time are requested by v1 but not shown; v2 shows them as columns (spec 04 §3.1).

### 3.5 Listeners

| Operation | PCF | Parameters |
|---|---|---|
| Details | `MQCMD_INQUIRE_LISTENER` | `MQCACH_LISTENER_NAME` → `MQIACH_XMIT_PROTOCOL_TYPE`, `MQCACH_IP_ADDRESS`, `MQIACH_PORT` |
| Status | `MQCMD_INQUIRE_LISTENER_STATUS` | `MQCACH_LISTENER_NAME` → `MQIACH_LISTENER_STATUS` (`MQSVC_STATUS_*`); failure → Stopped |
| Start | `MQCMD_START_CHANNEL_LISTENER` | `MQCACH_LISTENER_NAME` |
| Stop | `MQCMD_STOP_CHANNEL_LISTENER` | `MQCACH_LISTENER_NAME` |

### 3.6 Messages

| Operation | Open | Get/Put options |
|---|---|---|
| Browse | ForBrowse | `MQGMO_BROWSE_FIRST` then `MQGMO_BROWSE_NEXT`, `FAIL_IF_QUIESCING`, no wait. Continue: first `BROWSE_FIRST` + `MQMO_MATCH_MSG_ID` on the last MsgId, then `BROWSE_NEXT` |
| Get (destructive, N) | ForRead | `FAIL_IF_QUIESCING`, no syncpoint |
| Delete by MsgId | ForRead | `FAIL_IF_QUIESCING`, `MQMO_MATCH_MSG_ID`; `2033` skipped |
| Forward | ForRead + destination ForWrite | Get: `FAIL_IF_QUIESCING | SYNCPOINT`, `MQMO_MATCH_MSG_ID`; Put: `FAIL_IF_QUIESCING | SYNCPOINT`; commit destination QM (if different) then source; rollback both on error |
| Put | ForWrite | `MQPMO_FAIL_IF_QUIESCING`; MQMD: `Format = MQFMT_STRING`, priority, CCSID, optional CorrelId, GroupId and MsgSeqNumber |

- **MQO-040 [P]** A refresh of the queue details follows every get, delete, forward (source and destination), put and clear.
- **MQO-041 [N]** Message properties are read as an MQRFH2 header (MSG-036). Browse uses a buffer that grows on `MQRC_TRUNCATED_MSG_FAILED` (v1 relies on the .NET client to size buffers).

## 4. PCF engine

- **MQO-050 [P]** Each command: open `SYSTEM.DEFAULT.MODEL.QUEUE` as a temporary dynamic reply queue (`MQOO_INPUT_AS_Q_DEF | MQOO_INQUIRE`), put the request to the command input queue (`MQOO_OUTPUT`, `MQPMO_NEW_MSG_ID`) with `MsgType = MQMT_REQUEST`, `Format = MQFMT_ADMIN`, `ReplyToQ` = the dynamic queue, then get replies with `MQGMO_WAIT` (30 s) matching `CorrelId = request MsgId`.
- **MQO-051 [P]** Header: distributed platforms `MQCFT_COMMAND`, `MQCFH_VERSION_1`; z/OS (`MQPL_ZOS`) `MQCFT_COMMAND_XR`, `MQCFH_VERSION_3`.
- **MQO-052 [P]** End of response: distributed → `MQCFH.Control == MQCFC_LAST`; z/OS → track `MQBACF_RESPONSE_SET` / `MQBACF_RESPONSE_ID` sets, finished when every response set has sent its last message.
- **MQO-053 [P]** Any reply with `CompCode != MQCC_OK` raises an error with that `CompCode`/`Reason` (PCF reason codes `MQRCCF_*`).
- **MQO-054 [C]** v1 opens and closes the reply queue for every command. v2 SHOULD open one reply queue per connection and reuse it (fewer temporary queues on busy QMs).
- **MQO-057 [N]** Least privilege: v2 opens every object with only the options it uses (for example the reply queue with input options only, no `MQOO_INQUIRE`), so the authorities a user needs are exactly those the features use. For messages: `+browse` to browse and export, `+put` to put, `+get` to delete, and both `+get` on the source and `+put` on the destination to forward. Browsing a queue manager needs: `+connect +inq +dsp` on the queue manager, `+put` on the command queue, `+get` on `SYSTEM.DEFAULT.MODEL.QUEUE`, and `+dsp` on the objects listed.
- **MQO-055 [P]** Calls on one connection are serialised (v1 uses a lock); in v2 the worker processes one MQ call at a time per connection.
- **MQO-056 [P]** PCF structures to implement: `MQCFH`, `MQCFIN`, `MQCFIL`, `MQCFST`, `MQCFSL`, `MQCFBS` (read and write), with the queue manager's encoding and CCSID.

## 5. CCSID → encoding table

- **MQO-060 [P]** Port v1 `WsUtils.GetEncoding` exactly. IBM CCSIDs are mapped to Windows code page numbers before decoding; unmapped CCSIDs are used as code page numbers directly. v2 adds IBM's numbers for the euro versions of the Windows code pages (5346–5354) and for 1363 and 1370 **[N]**.

| CCSID | Code page |
|---|---|
| 273, 277, 278, 280, 284, 285, 290, 297, 420, 423, 424, 838, 871, 880, 905, 1025 | CCSID + 20000 (EBCDIC 20xxx) |
| 813 | 28597 |
| 819 | 28591 |
| 912 | 28592 |
| 913 | 28593 |
| 915 | 28595 |
| 916 | 28598 |
| 920 | 28599 |
| 921 | 28603 |
| 923 | 28605 |
| 943 | 932 |
| 878 | 20866 |
| 954, 5050, 33722 | 51932 |
| 970 | 51949 |
| 1089 | 28596 |
| 1202 | 1200 |
| 1208 | 65001 (UTF-8) |
| 1232 | 65006 |
| 1234 | 65005 |
| 1381, 1383, 1386, 5488 | 54936 |
| 2022 | 50220 |
| 5601 | 949 |

`packages/codepages` then maps code page numbers to decoders (WHATWG `TextDecoder` labels or own single-byte tables for EBCDIC), with unit tests for every row.

## 6. Errors

- **MQO-070 [P]** Every MQ error shown to the user includes: message, completion code, reason code and reason name (`MQRC_*` / `MQRCCF_*`), plus details: `Queue`, `Connection` (connection info string), `Name` (queue manager name on connect), `PCFError` (when an MQI fallback failed after PCF).
- **MQO-071 [N]** Reason names come from the `ibmmq` constant table; unknown codes show the number only.
