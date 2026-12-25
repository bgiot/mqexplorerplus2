# 13 — Command line

`mqx` does from a script what the app does in its window. It is a program of its own, on the same packages as the app, so both behave the same.

```text
mqx queues list --qm QM1 --host mq.example --channel DEV.ADMIN.SVRCONN --user admin --password-file secret.txt --json
```

## 1. Program

- **CLI-001 [N]** `mqx` runs on Node.js without Electron, so it needs no display. It MUST NOT import Electron or React. MQ calls go through `mq-core` and `mq-ibm`, like those of the app.
- **CLI-002 [N]** A command is an object and an action, followed by names and options: `mqx <object> <action> [name…] [options]`. `mqx --help`, `mqx <object> --help` and `mqx <object> <action> --help` explain them without connecting. `mqx --version` prints the version.
- **CLI-003 [N]** Everything about a command line is checked before connecting: unknown options, missing names, impossible values.
- **CLI-004 [N]** The first process checks the command and chooses the MQ client (ARC-021, ARC-024); a second one, started with the environment for that client (ARC-025), makes the connection. Ending the first ends the second. On Linux and macOS the MQ client uses UTF-8 (`MQCCSID` 1208, unless it is set), so a scheduled job without a locale works like a terminal.

## 2. Connection

- **CLI-010 [N]** The connection is always given with the command, as options or in the environment (CLI-016). `mqx` keeps no connections, reads none from the app, and saves nothing.
- **CLI-011 [N]** `--qm` names the queue manager. Then one of: `--host` and `--channel`, with `--port` (1414); `--ccdt`; or `--local` for a queue manager on this computer.
- **CLI-012 [N]** `--user` sends a user ID and password (CON-041). Without it the MQ client sends the user who is logged on (CON-040).
- **CLI-013 [N]** The password is in `--password`, or in the file of `--password-file`, where `-` is the standard input. Without these there is a hidden question, but only on a terminal. Elsewhere the command ends as a wrong command, so a script never waits. The help says that other users of the computer may see `--password`. The password of a key repository works the same, with `--tls-key-password` and `--tls-key-password-file`, but is never asked for.
- **CLI-014 [N]** TLS (CON-050): `--tls-cipher`, `--tls-key-repository`, `--tls-certificate`, `--tls-peer`, `--tls-fips`. Security exit (CON-052): `--exit`, `--exit-data`.
- **CLI-015 [N]** `--connect-timeout` (60 seconds) limits the time to connect. `--avoid-pcf` works as SET-001 says. `--mq-client` is `auto`, `installed` or a folder (ARC-021).
- **CLI-016 [N]** Every option, also of the commands below, can be set in the environment: `MQX_` and its name in capitals, with `_` for `-`, such as `MQX_QM` and `MQX_TLS_CIPHER`. A switch is `true` or `false`. An empty variable counts as not set. The command line goes first: an option on it also turns off the variables it excludes, so `--local` works while `MQX_HOST` is set. Names of objects are always on the command line.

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

- **CLI-030 [N]** These commands never remove or change anything on the queue manager.
- **CLI-031 [N]** A message is found by its message ID; the first one on the queue counts. `--correl-id` tells messages with the same ID apart.
- **CLI-032 [N]** `--limit` is a number of results. Without it the whole queue is read.
- **CLI-033 [N]** `--from` and `--before` take a date, or a date and time, in local time unless they have a time zone.
