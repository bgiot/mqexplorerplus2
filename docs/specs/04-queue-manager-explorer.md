# 04 — Queue manager explorer

A queue manager document has three tabs: **Queues**, **Channels**, **Listeners** **[P]**. Channels and Listeners are hidden for a static queue list (CON-013). Each tab loads lazily the first time it is shown and keeps its own state.

## 1. Common list behaviour (all three tabs)

- **EXP-001 [P]** Load: list object names with PCF (spec 08), then inquire each object's details. Names are trimmed and filtered by the document filter (CON-012). Default sort: name ascending. Columns are sortable by clicking the header.
- **EXP-002 [P]** Ribbon/toolbar groups: **Content** (Reload Ctrl+F5, Refresh F5), **Filtering** (filter fields), **Selection** (All, None, Invert), **Actions** (tab specific), **Statistics** (total and selected counts).
  **Layout [C]:** as in the message list (spec 05), the filters are together in a panel above the list, each with its label above it, with Reset filters on the right. Below the panel, next to the list: the selection buttons, the actions, and on the right Auto refresh, Refresh and Reload.
- **EXP-003 [P]** *Reload (Ctrl+F5)* re-reads the names (finds new/deleted objects). *Refresh (F5)* re-inquires details of the currently shown objects only. Client-side filters apply as they are changed **[C]**, so v2 has no Apply button here; v1 needed *Apply (Ctrl+F5)*. Shortcuts on macOS: UI-024.
- **EXP-004 [P]** Every row has a selection checkbox. Bulk actions apply to the checked rows. A checked row hidden by a filter does not count as selected **[C]**. The checkbox in the header selects all or none; *All*, *None* and *Invert* are one group of buttons just before the actions, as in v1, in all three lists. Right-click a row: context menu with the same actions for that single row, whatever is selected.
- **EXP-005 [P]** Bulk actions show a progress bar with "x / n" and a Cancel button; cancellation stops after the current object. Errors on one object are reported (error panel, spec 10) and do not stop the remaining objects unless the connection is broken. While an action runs, its tab does not refresh and starts no other action.
- **EXP-006 [P]** Status bar of the document: connection info (CON-016), last update time, total and selected counts. Also the CCSID (`unknown` when the queue manager does not tell it, MQO-001) and the command queue of the queue manager **[N]**: the document has no header, because its name is in the tab and in the connection info.
- **EXP-007 [P]** System objects are names starting with `SYSTEM.`. They are hidden unless "include system objects" is checked; the checkbox is shown only when the list contains system objects. It starts checked when the document was opened with a `SYSTEM.` prefix or a static queue list **[N]**, otherwise that list would look empty.
- **EXP-008 [P]** Inquiry failure for one object (for example not authorised) leaves its detail columns empty; the row stays.

### 1.1 Automatic refresh

- **EXP-010 [P]** A checkbox next to Refresh (v1: in the status bar) turns automatic refresh on/off for the active document; a countdown shows seconds until the next refresh. Interval = "auto refresh interval" setting (default 15 s).
- **EXP-011 [P]** When the countdown elapses, the active tab of the active queue manager document is refreshed (same as F5) only if the app is idle (no running operation, no modal dialog). Then the countdown restarts. Manual F5 also restarts it. It is off when a document opens.
- **EXP-012 [P]** Message list documents do not auto-refresh.

## 2. Queues tab

### 2.1 Columns

| Column | Source | Notes |
|---|---|---|
| Name | `MQCA_Q_NAME` | |
| Type | `MQIA_Q_TYPE` + `MQIA_USAGE` | Local, Transmission (local with usage XMITQ), Alias, Remote, Model, Unknown |
| Depth | `MQIA_CURRENT_Q_DEPTH` (queue status) | Local/Transmission only. **Warning highlight** when over threshold (EXP-030). Zero shown greyed |
| Max Depth | `MQIA_MAX_Q_DEPTH` | Local, Transmission, Model |
| Get | `MQIA_INHIBIT_GET` | Allowed (green background) / Inhibited (red background). Not for Remote |
| Put | `MQIA_INHIBIT_PUT` | Allowed (green background) / Inhibited (red background) |
| Open Read | `MQIA_OPEN_INPUT_COUNT` | Local/Transmission |
| Open Write | `MQIA_OPEN_OUTPUT_COUNT` | Local/Transmission |
| Uncommitted | `MQIACF_UNCOMMITTED_MSGS` | Local/Transmission; `?` when only the MQINQ fallback worked |
| Underlying Name | `MQCA_BASE_Q_NAME` | Alias |
| Remote Queue Name | `MQCA_REMOTE_Q_NAME` | Remote |
| Remote Queue Mgr Name | `MQCA_REMOTE_Q_MGR_NAME` | Remote |
| Transmission Queue | `MQCA_XMIT_Q_NAME` | Remote |

### 2.2 Filters

- **EXP-020 [P]** Filters (combined with AND, evaluated client-side, each change re-applies immediately): name contains (case-insensitive substring), type (any or one type), get status (any/allowed/inhibited), put status (any/allowed/inhibited), "with messages only" (depth > 0), include system queues.
- **EXP-021 [P]** Rows whose get/put status is unknown are not excluded by the get/put filters.

### 2.3 Actions

| Action | Applies to | Behaviour |
|---|---|---|
| Browse / Browse… | Highlighted queue or each selected queue | Opens a message list document per queue (spec 05) **[P]** |
| Get: allow / Get: inhibit | Selected or highlighted; not for Remote | PCF change queue `MQIA_INHIBIT_GET` (spec 08) then refresh row **[P]** |
| Put: allow / Put: inhibit | Selected or highlighted | PCF change queue `MQIA_INHIBIT_PUT` then refresh row **[P]** |
| Clear (Delete) | Selected or highlighted | Destructive get of every message until empty **[P]**. For Local, Transmission and Alias queues; an alias empties the queue behind it, and the confirmation says so. Progress shows the number deleted, and Cancel stops in between **[C]** |
| Clear (Truncate) | Selected or highlighted, only if every target supports truncate | PCF `MQCMD_CLEAR_Q`. Supported for Local and Transmission queues only **[P]**. MQ refuses it while a program has the queue open. v1 silently skipped queues with get inhibited; v2 truncates them, as MQ allows **[C]** |
| Put Message… | Highlighted | Opens the put dialog (spec 05 §7) **[P]** |

- **EXP-025 [P]** Clear asks: "You are going to empty the following queue(s): <names> (<TRUNCATE|DELETE> command). Are you sure?" Progress "Emptying queues…".
- **EXP-026 [P]** Get/Put changes show progress "Changing 'get' status…" / "Changing 'put' status…".
- **EXP-027 [N]** Destructive actions on queues with names starting `SYSTEM.` require typing the queue name to confirm, for each such queue.

### 2.4 Depth warning

- **EXP-030 [P]** Setting "queue depth warning threshold" (default `80%`). Format: an absolute number (`^\d+$`) or a percentage `0%`–`100%`. A depth is flagged when `depth > threshold` (absolute) or `depth > maxDepth × pct/100`. `0` or `0%` disables the warning. Changing the setting updates open documents immediately.

## 3. Channels tab

### 3.1 Columns

| Column | Source | Notes |
|---|---|---|
| Name | `MQCACH_CHANNEL_NAME` | |
| Type | `MQIACH_CHANNEL_TYPE` | AMQP, Client-connection, Server-connection, Sender, Receiver, Server, Requester, Cluster-sender, Cluster-receiver, MQTT **[N]**, Unknown |
| Status | `MQIACH_CHANNEL_STATUS` (current instance) | Inactive when no current status is returned; otherwise Disconnected, Inactive, Binding, Starting, Running, Stopping, Retrying, Stopped, Requesting, Paused, Initializing, Switching |
| In Doubt | `MQIACH_INDOUBT_STATUS` | Yes/No |
| Messages | `MQIACH_MSGS` | Since the channel started, added up over its current instances; empty when it is inactive. For a server-connection channel MQ counts MQI calls, as the tooltip says **[N]** |
| Last Message | `MQCACH_LAST_MSG_DATE`, `MQCACH_LAST_MSG_TIME` | The latest of the current instances, as `yyyy-mm-dd hh:mm:ss` in the time zone of the queue manager, which MQ does not tell. Empty when inactive or without messages **[N]** |
| Connection Name | `MQCACH_CONNECTION_NAME` | Sender, Server, Requester, Cluster-sender, Cluster-receiver |
| Transmission Queue | `MQCACH_XMIT_Q_NAME` | Sender, Server |

### 3.2 Filters

- **EXP-040 [P]** Name contains, type, status, "in-doubt only", include system channels.

### 3.3 Actions

| Action | Dialog | Behaviour |
|---|---|---|
| Start | none | `MQCMD_START_CHANNEL` for each target **[P]** |
| Stop… | Mode: Normal / Force / Terminate (`MQIACF_MODE` quiesce / force / terminate); "Set inactive" checkbox (`MQIACH_CHANNEL_STATUS = MQCHS_INACTIVE`) | `MQCMD_STOP_CHANNEL` **[P]** |
| Reset… | Message sequence number, required, default 1 | `MQCMD_RESET_CHANNEL`. Allowed for every type except AMQP and Server-connection **[P]**, nor MQTT and Client-connection **[C]** |
| Resolve… | Commit or Backout | `MQCMD_RESOLVE_CHANNEL` with `MQIDO_COMMIT` / `MQIDO_BACKOUT`. Allowed for Sender, Server, Cluster-sender **[P]** |

- **EXP-045 [P]** Reset/Resolve are disabled when a target channel type does not support them.
- **EXP-046 [P]** After an action the affected rows are refreshed. Channels and listeners are read once more after 2 s, because they take a moment to reach their new status **[C]**.
- **EXP-047 [N]** Stopping the channel the app itself is connected through shows a warning first: it ends the connection.
- **EXP-048 [C]** Start and Stop do not apply to Client-connection channels. Stopping a channel that is not running is not an error: MQ answers `MQRCCF_CHANNEL_NOT_ACTIVE` but marks it stopped.

## 4. Listeners tab

### 4.1 Columns

| Column | Source |
|---|---|
| Name | `MQCACH_LISTENER_NAME` |
| Protocol | `MQIACH_XMIT_PROTOCOL_TYPE`: TCP, LU62, NETBIOS, SPX |
| IP | `MQCACH_IP_ADDRESS` (TCP only) |
| Port | `MQIACH_PORT` (TCP only, shown when > 0) |
| Status | `MQIACH_LISTENER_STATUS`: Starting, Running, Stopping, Stopped, Retrying. No status returned → Stopped |

### 4.2 Filters and actions

- **EXP-050 [P]** Filters: name contains, status, include system listeners.
- **EXP-051 [P]** Start (`MQCMD_START_CHANNEL_LISTENER`), Stop (`MQCMD_STOP_CHANNEL_LISTENER`) after confirmation "Are you sure you want to stop these listener(s)?" with their names. Progress "Starting listeners…" / "Stopping listeners…".
- **EXP-052 [P]** If the queue manager rejects listener inquiry with `MQRCCF_CFH_COMMAND_ERROR` (for example a platform without listener objects), the tab shows an empty list, not an error.

## 5. New ideas (not required for 1.0)

- **EXP-090 [N]** Column chooser and saved column layout per tab.
- **EXP-091 [N]** Export the current list to CSV.
- **EXP-092 [N]** Queue details side panel with all attributes from `MQCMD_INQUIRE_Q` (read-only).
