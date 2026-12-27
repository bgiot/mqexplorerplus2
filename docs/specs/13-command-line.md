# 13 — Command line

`mqx` does from a script what the app does in its window. It is a program of its own, on the same packages as the app, so both behave the same.

```text
mqx queues list --qm QM1 --host mq.example --channel DEV.ADMIN.SVRCONN --user admin --password-file secret.txt --json
```

## 1. Program

- **CLI-001 [N]** `mqx` runs on Node.js without Electron, so it needs no display. It MUST NOT import Electron or React. MQ calls go through `mq-core` and `mq-ibm`, like those of the app.
- **CLI-002 [N]** A command is an object and an action, followed by names and options: `mqx <object> <action> [name…] [options]`. `mqx --help`, `mqx <object> --help` and `mqx <object> <action> --help` explain them without connecting. `mqx --version` prints the version.
- **CLI-003 [N]** Everything about a command line is checked before connecting: unknown options, missing names, impossible values.
- **CLI-004 [N]** The first process checks the command and chooses the MQ client (ARC-021, ARC-024); a second one, started with the environment for that client (ARC-025), makes the connection. Ending the first ends the second. The MQ client uses UTF-8 (ARC-025), so a scheduled job without a locale works like a terminal.

## 2. Connection

- **CLI-010 [N]** The connection is always given with the command, as options or in the environment (CLI-016). `mqx` keeps no connections, reads none from the app, and saves nothing.
- **CLI-011 [N]** `--qm` names the queue manager. Then one of: `--host` and `--channel`, with `--port` (1414); `--ccdt`; or `--local` for a queue manager on this computer.
- **CLI-012 [N]** `--user` sends a user ID and password (CON-041). Without it the MQ client sends the user who is logged on (CON-040).
- **CLI-013 [N]** The password is in `--password`, or in the file of `--password-file`, where `-` is the standard input. Without these there is a hidden question, but only on a terminal. Elsewhere the command ends as a wrong command, so a script never waits. The help says that other users of the computer may see `--password`. The password of a key repository works the same, with `--tls-key-password` and `--tls-key-password-file`, but is never asked for.
- **CLI-014 [N]** TLS (CON-050): `--tls-cipher`, `--tls-key-repository`, `--tls-certificate`, `--tls-peer`, `--tls-fips`. Security exit (CON-052): `--exit`, `--exit-data`.
- **CLI-015 [N]** `--connect-timeout` (60 seconds) limits the time to connect. `--avoid-pcf` works as SET-001 says. `--mq-client` is `auto`, `installed` or a folder (ARC-021).
- **CLI-016 [N]** Every option, also of the commands below, can be set in the environment: `MQX_` and its name in capitals, with `_` for `-`, such as `MQX_QM` and `MQX_TLS_CIPHER`. A switch is `true` or `false`. An empty variable counts as not set. The command line goes first: an option on it also turns off the variables it excludes, so `--local` works while `MQX_HOST` is set. Names of objects are always on the command line, and so are the options that allow more to be lost: `--yes`, `--all`, `--remove` of `dumps create`, and `--system` of `queues empty`. An option that can be repeated has one value per line in its variable.

## 3. Output

- **CLI-020 [N]** Results go to the standard output, everything else to the standard error output. The default is a table for people; its layout may change. `--json` is for scripts: lists are arrays, times are in UTC as ISO 8601, and an error is an object `{"error": …}` on the standard error output.
- **CLI-021 [N]** Control characters from a message or an object are not sent to a terminal as they are, since they could change what it shows. A file or another program gets the text unchanged from `messages show`.
- **CLI-022 [N]** Exit codes: 0 done; 1 failed; 2 wrong command; 3 not authorised (`MQRC_NOT_AUTHORIZED`); 4 the queue, channel, listener or message does not exist; 5 no connection. An empty list is not a failure. After Ctrl+C the code is 130.
- **CLI-023 [N]** Details of one object in a list that cannot be read (EXP-008) are a warning, or `error` in its row with `--json`. For `show` they are a failure.
- **CLI-024 [N]** A file is only replaced with `--force`, and only by a complete one.

## 4. Commands that read

| Command | Does |
|---|---|
| `qm show` | Name, platform and command queue of the queue manager; also a test of the connection |
| `queues list`, `channels list`, `listeners list` | Objects with their details, with the filters of the app (EXP-020, EXP-040, EXP-050) |
| `queues show`, `channels show`, `listeners show` | The named objects |
| `messages list <queue>` | Messages, with the search criteria of the app (MSG-024, MSG-028) |
| `messages show <queue> <message ID>` | The body: text, or bytes in hexadecimal. `--output` writes the bytes as they are to a file |
| `messages properties <queue> <message ID>` | Its MQMD and message properties (MSG-036) |
| `messages parse <queue> <message ID>` | Its text, split with a definition (spec 07) |
| `messages export <queue> <file>` | CSV export (MSG-046) |

- **CLI-030 [N]** These commands never remove or change anything on the queue manager. The search options are `--text`, `--hex`, `--hex-in`, `--priority`, `--from`, `--before` and `--limit`.
- **CLI-031 [N]** A message is found by its message ID; the first one on the queue counts. `--correl-id` tells messages with the same ID apart.
- **CLI-032 [N]** `--limit` is a number of results. Without it the whole queue is read.
- **CLI-033 [N]** `--from` and `--before` take a date, or a date and time, in local time unless they have a time zone.
- **CLI-034 [N]** When the connection is lost while reading, a list or export goes on after the last message read. If that message is gone, it cannot, and the command ends with an error (code 5) instead of giving messages twice; an export then leaves no file.

## 5. Commands that change something

| Command | Does |
|---|---|
| `queues set <queue>…` | `--get` and `--put`, each `allowed` or `inhibited` (spec 04 §2.3) |
| `queues empty <queue>…` | Deletes the messages one by one, or all at once with `--truncate` |
| `channels start`, `stop`, `reset`, `resolve <channel>…` | As in the app (spec 04 §3.3): `--mode` and `--inactive` for stop, `--sequence` for reset, `--action` for resolve, which is required |
| `listeners start`, `stop <listener>…` | As in the app (EXP-051) |
| `messages put <queue>` | Puts `--message`, a whole `--file`, or each line of `--lines`, with the options of the app (MSG-060 to MSG-069) |
| `messages copy`, `messages move <queue> <destination> [message ID…]` | Forward (MSG-041) |
| `messages delete <queue> [message ID…]` | Deletes messages |
| `dumps create <queue> <file> [message ID…]` | Create Dump (spec 06 §2); `--remove` takes the messages off the queue |
| `dumps check <file>` | Validates a dump file; needs no connection |
| `dumps load <queue> <file>` | Load Dump (spec 06 §3) |

- **CLI-040 [N]** What removes messages or stops something asks first, and says what it will do: `messages move`, `messages delete`, `queues empty`, `dumps create --remove`, and `stop`, `reset` and `resolve`. `--yes` answers in advance. Without it and without a terminal the command ends as a wrong command, before connecting.
- **CLI-041 [N]** `--dry-run` goes with every command of this section except `dumps check`. It reads and checks everything, tells what would be done and changes nothing, also with `--yes`.
- **CLI-042 [N]** `messages copy`, `move` and `delete` need to know which messages: message IDs, search options (CLI-030), or `--all`. Nothing given is a wrong command. `dumps create` takes the whole queue by default, and also has the filters `--correl-id` and `--group-id` (DMP-033).
- **CLI-043 [N]** The messages are looked up first, so those that arrive later are left alone. A message ID that is not on the queue ends the command before anything changes.
- **CLI-044 [N]** For a choice of messages, a criterion must be met for certain. Unlike in a list (MSG-023), a message without text does not match `--text`, and one without a put time does not match `--from` or `--before`. How many were left out is told.
- **CLI-045 [N]** The messages found are the ones changed, also when others have the same message ID and correlation ID (MSG-012).
- **CLI-046 [N]** Messages are moved and copied in groups of 100, each in one unit of work, and deleted in groups of 100. Ctrl+C stops between two groups. An error tells how many messages were done.
- **CLI-047 [N]** Commands with several objects check all of them first: one that does not exist or that the change does not apply to ends the command before anything changes. Then each is changed in turn, and an error with one does not stop the others, except a lost connection. The result says for each what happened; the exit code is that of the first error.
- **CLI-048 [N]** `queues empty` needs `--system` for queues whose name starts with `SYSTEM.` (EXP-027), also when an alias points to one.
- **CLI-049 [N]** Texts are put in CCSID 1208 (UTF-8) unless `--ccsid` says otherwise. `--file` is put as text only when it surely is text (MSG-067); `--as` decides otherwise. `-` is the standard input. `--property name=value` can be repeated; `name:type=value` has the type `text`, `integer`, `decimal` or `boolean`.
- **CLI-050 [N]** Dumps use transactions of 100 messages when they remove or load; `--transaction-size` changes that, and 0 means none. `dumps load` checks the whole file first (DMP-040).
