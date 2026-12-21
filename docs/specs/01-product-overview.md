# 01 — Product overview

## 1. Purpose

MQ Explorer Plus is a power tool for people who operate IBM MQ: browse and manipulate messages, inspect and act on queues, channels and listeners, and save/restore queue contents to files. It complements IBM MQ Explorer with faster, message-centric workflows.

v2 is a full rewrite with the same purpose, running on Windows, Linux and macOS.

## 2. Users

| Persona | Typical tasks |
|---|---|
| MQ administrator | Check queue depths, inhibit get/put, clear queues, start/stop/reset/resolve channels, start/stop listeners |
| Application support / ops | Find a message by content, inspect it (text, hex, XML, JSON), delete or forward faulty messages, unload a DLQ to a file and reload it later |
| Developer / tester | Put test messages (single or one-per-line from a file), parse fixed-width legacy payloads, compare EBCDIC/ASCII content |

## 3. Goals

- **G1 — Parity.** Every v1 feature listed in specs 03–10 is available in v2 with the same behaviour unless marked [C].
- **G2 — Cross-platform.** Windows x64, Linux x64, macOS arm64 (and x64 if the MQ client allows it), from one code base. On Windows and Linux the app works out of the box, with the IBM MQ client bundled (ARC-041); on macOS the user installs IBM's MQ toolkit (ARC-044).
- **G3 — Authentication that works.** Remote connections MUST support the same identity behaviour as v1 on Windows (the logged-on user flowed by the native MQ client), plus user ID/password and TLS. See spec 03.
- **G4 — File compatibility.** Dump files written by v1 (and by IBM `dmpmqmsg` / SupportPac MO03 `qload`) load in v2, and v2 dumps load in v1 and `dmpmqmsg`. Parser definitions (`.mpd`) from v1 open unchanged.
- **G5 — Responsive UI.** Long MQ operations never freeze the window, show progress and can be cancelled.

## 4. Non-goals (v2.0)

- Creating, altering or deleting MQ object definitions (queues, channels, listeners, topics). v1 does not do it either.
- Publish/subscribe, topics, subscriptions.
- Queue manager lifecycle (start/stop a queue manager, `crtmqm`, …).
- z/OS-specific administration beyond what v1 handles (v1 only switches the PCF header for z/OS; see spec 08).
- A web or multi-user server version. The architecture SHOULD keep the MQ layer UI-independent so a web front end remains possible later (spec 02).

## 5. Platforms and prerequisites

| Item | Requirement |
|---|---|
| OS | Windows 10/11 x64, mainstream Linux x64 (deb/rpm/AppImage), macOS 13+ |
| IBM MQ client | Windows x64 and Linux x64: bundled with the app (the IBM MQ C redistributable client, ARC-041); an installed client can be chosen instead in settings. macOS: the IBM MQ toolkit must be installed by the user (ARC-044). An installed client must be 9.2 or later (Q-02). See spec 02 §4 and §6 |
| Local queue managers | "Local" (bindings) connections are possible only on a machine where a queue manager is installed; the UI hides or disables local actions otherwise (spec 03) |

## 6. Feature map (v1 → v2)

| Area | v1 feature | Spec |
|---|---|---|
| Connections | Open local / remote queue manager, open single local / remote queue, recent connections, object name prefix filter, static queue list | 03 |
| Queues | List with type/depth/max depth/get/put/open counts/uncommitted/alias base/remote info, filters, depth warning threshold, get/put inhibit, clear (delete or truncate), put message, browse | 04 |
| Channels | List with type/status/in-doubt/connection name/xmit queue, filters, start, stop (mode, inactive), reset (sequence #), resolve (commit/backout) | 04 |
| Listeners | List with protocol/IP/port/status, filters, start, stop | 04 |
| Messages | Browse with limit, continue from last, search (regex text, priority, put date range), search in cache, selection, delete, forward to another queue, CSV export, copy raw data, Raw/Hex/XML/JSON/Parser views, CP-1252 or EBCDIC display | 05 |
| Put | Single message or one message per line of a text file, priority, CCSID, optional correlation ID | 05 |
| Dump | Unload (browse or destructive, transactions, ID filters, conversion, layout options), load (context mode, transactions, ASCII↔EBCDIC ID conversion), validation before load | 06 |
| Parser | Fixed-width parser definitions with fields, constants, groups, loops, switches, reusable parts; editor with live test | 07 |
| Settings | Browse limit, auto-refresh interval, default put priority, default port/channel, depth warning threshold, max recent connections, EBCDIC code page | 09 |
