# The CLI: mqx

`mqx` is the CLI (command line) of MQ Explorer Plus 2. It does the same work as the desktop app: look at
queues, channels and listeners, search, put, move and delete messages, and make and load dumps. It comes with the app and has the same version.

- [Start](#start)
- [Connect](#connect)
- [Commands](#commands)
- [Choose messages](#choose-messages)
- [Commands that change something](#commands-that-change-something)
- [Use it in scripts](#use-it-in-scripts)
- [Examples](#examples)
- [When something goes wrong](#when-something-goes-wrong)

## Start

| System | What to do |
|---|---|
| Windows | Nothing: the installer adds `mqx` to the `PATH`. Open a new terminal after installing |
| Linux, `.deb` or `.rpm` | Nothing: the command is `/usr/bin/mqx` |
| Linux, `.AppImage` | It cannot install a command. Use the `.deb` or `.rpm` for `mqx` |
| macOS | Run the command below once |

```bash
sudo ln -s "/Applications/MQ Explorer Plus 2.app/Contents/Resources/bin/mqx" /usr/local/bin/mqx
```

On macOS, `mqx` needs IBM's MQ toolkit, like [the app](README.md#macos). If `/usr/local/bin` does not exist yet, make it
first with `sudo mkdir -p /usr/local/bin`.

`mqx --help` lists the commands. `mqx <command> --help` explains one, for example `mqx messages list --help`.

## Connect

Every command gets its connection. `mqx` stores nothing, and does not use the connections or passwords of the app.

```bash
mqx queues list --qm QM1 --host mq.example.com --channel APP.SVRCONN --user app1 --password-file secret.txt
```

| Option | Meaning |
|---|---|
| `--qm` | Queue manager, always required |
| `--host`, `--port`, `--channel` | Where to connect; the port is 1414 unless you give another |
| `--local` | A queue manager on this computer, instead of host and channel |
| `--ccdt` | A client channel definition table, instead of host and channel |
| `--user` | User ID. Without it, MQ gets the name of the user who is logged on |
| `--tls-cipher`, `--tls-key-repository`, … | TLS; see the help of any command |
| `--connect-timeout` | Seconds before it gives up (60) |

### Password

With `--user`, the password comes from one of these:

- `--password-file <file>`: the text in the file. `-` reads it from the standard input. Allow only your own user to read
  the file.
- The environment variable `MQX_PASSWORD`, for example from the secrets of a build server.
- `--password <text>`: simple, but other users of the computer may see it in the list of programs, and your terminal may
  keep it in its history.
- Nothing: `mqx` asks for it. It does this only in a terminal, so a script never waits for an answer.

### Environment variables

Each option can also be an environment variable: `MQX_` and the name in capitals, with `_` for `-`. This keeps commands
short:

```bash
export MQX_QM=QM1 MQX_HOST=mq.example.com MQX_CHANNEL=APP.SVRCONN MQX_USER=app1 MQX_PASSWORD_FILE=secret.txt
mqx queues list
mqx messages list ORDERS
```

In PowerShell, write `$env:MQX_QM = 'QM1'`. For an option without a value, use `true` or `false`, such as
`MQX_JSON=true`. An option on the command line goes before the variable.

Some options are not read from the environment, because a forgotten variable could then delete messages: `--yes`, `--all`,
`--remove` and the `--system` of `queues empty`.

## Commands

| Command | What it does |
|---|---|
| `qm show` | Shows the queue manager; also a good test of the connection |
| `queues list`, `queues show <queue>…` | Queues with their depth and status |
| `queues set <queue>…` | Allows or inhibits get and put, with `--get` and `--put` |
| `queues empty <queue>…` | Deletes all messages; `--truncate` does it at once, if no program has the queue open |
| `channels list`, `channels show <channel>…` | Channels with their status |
| `channels start`, `stop`, `reset`, `resolve <channel>…` | As in the app |
| `listeners list`, `show`, `start`, `stop` | The same for listeners |
| `messages list <queue>` | Lists or searches messages |
| `messages show <queue> <message ID>` | The text of a message; `--output` writes its bytes to a file |
| `messages properties <queue> <message ID>` | Its descriptor (MQMD) and properties |
| `messages parse <queue> <message ID>` | Its fields, with a [parser definition](README.md#message-parser) |
| `messages export <queue> <file>` | A CSV file; a text that a spreadsheet would run as a formula gets an apostrophe before it |
| `messages put <queue>` | Puts messages |
| `messages copy`, `messages move <queue> <destination>` | To another queue of the same queue manager |
| `messages delete <queue>` | Deletes messages |
| `dumps create <queue> <file>` | Writes messages to a [dump](README.md#queue-dumps); `--remove` takes them off the queue |
| `dumps check <file>` | Checks a dump file, without a connection |
| `dumps load <queue> <file>` | Puts the messages of a dump on a queue |

The lists have the filters of the app. For example, `mqx queues list --over 80%` shows the queues that are more than 80 %
full.

### Put messages

```bash
mqx messages put ORDERS --message "Hello"
mqx messages put ORDERS --file order.xml
mqx messages put ORDERS --lines orders.txt --skip-blank
echo "Hello" | mqx messages put ORDERS --file -
```

`--file` makes one message of a whole file, `--lines` one of each line. A file that is surely text is put as text, in UTF-8
unless you give another `--ccsid`; other files keep their bytes. `--as text` or `--as bytes` decides it yourself. Options
such as `--priority`, `--persistence`, `--expiry` and `--property name=value` are those of the app.

## Choose messages

`messages copy`, `move` and `delete` need to know which messages:

- message IDs: `mqx messages delete ORDERS 414d5120514d31…`
- a search, with one or more of these options:

| Option | Only messages |
|---|---|
| `--text <expression>` | whose text matches a regular expression; capitals make no difference |
| `--hex <bytes>` | with these bytes; `--hex-in` looks in an ID instead of the data |
| `--priority <0-9>` | with this priority |
| `--from <time>`, `--before <time>` | put in this period, such as `2026-12-25` or `"2026-12-25 14:30"`, in your local time |
| `--limit <number>` | the first ones found |

- `--all`: every message of the queue.

`messages list` and `messages export` have the same search options, and `dumps create` takes IDs or a search too.

**Messages without text**, such as binary ones, are shown by `messages list --text …`, as in the app. They are never
copied, moved, deleted or dumped by such a search: `mqx` tells how many it left out.

**Messages with the same IDs:** a search changes only the messages it found, also when others have the same IDs. If you give a
message ID, the first message with that ID is taken.

## Commands that change something

Try a command with `--dry-run` first. It tells what would be done and changes nothing:

```bash
mqx messages delete ORDERS --before 2026-01-01 --dry-run
```

Commands that remove messages or stop something ask before they go on. In a script nobody can answer, so add `--yes`.
Without it the script gets an error, and nothing has changed.

- Messages are moved in groups of 100. Each group is moved completely or not at all.
- With several queues or channels, all are checked before the first one is changed.
- Ctrl+C stops after the current group, and `mqx` tells how many messages were done.
- `queues empty` needs `--system` for the `SYSTEM.*` queues, because IBM MQ uses these itself.

## Use it in scripts

**Results as JSON.** Tables are for people, and their layout may change. Use `--json` in scripts: lists are arrays, and
times are in UTC. An error is `{"error": …}` on the standard error output.

**Exit codes** tell how it ended:

| Code | Meaning |
|---|---|
| 0 | Done. An empty list is also fine |
| 1 | Failed |
| 2 | The command is wrong; nothing was done |
| 3 | Not authorised |
| 4 | The queue, channel, listener or message does not exist |
| 5 | No connection |
| 130 | Stopped with Ctrl+C |

**In a Windows batch file** (`.cmd` or `.bat`), write `call mqx …`: without `call`, the batch file ends after the first
`mqx`. A percent sign is written twice there: `--over 80%%`. PowerShell needs neither.

**Scheduled jobs on Windows:** the installer normally installs for you only. A job that runs as another user needs an
installation for all users. The installer asks which one you want.

## Examples

These need the connection in [environment variables](#environment-variables). The first and third use
[`jq`](https://jqlang.org) to read the JSON.

### Warn about queues that fill up (Linux)

```bash
#!/bin/bash
# Exit code 1 when a queue is more than 80 % full.
full=$(mqx queues list --over 80% --json) || exit
if [ "$full" != "[]" ]; then
  echo "$full" | jq -r '.[] | "\(.name): \(.depth) of \(.maxDepth) messages"'
  exit 1
fi
```

### Warn about queues that fill up (Windows PowerShell)

```powershell
$text = mqx queues list --over 80% --json
if ($LASTEXITCODE) { exit $LASTEXITCODE }
$full = $text | Out-String | ConvertFrom-Json
foreach ($q in $full) { "$($q.name): $($q.depth) of $($q.maxDepth) messages" }
if ($full) { exit 1 }
```

### Save each message of a queue in a file (Linux)

```bash
#!/bin/bash
set -e
mkdir -p messages
mqx messages list ORDERS --json | jq -r '.[].msgId' | while read -r id; do
  mqx messages show ORDERS "$id" --output "messages/$id.bin" --force < /dev/null
done
```

### Back up a queue every night, then empty it (Linux)

`--remove` takes each message off the queue only after it is in the file. So nothing is lost, also when the job is
stopped halfway.

```bash
#!/bin/bash
set -e
file="/backup/orders-$(date +%F).qdump"
mqx dumps create ORDERS "$file" --remove --yes
mqx dumps check "$file"
```

To put them back: `mqx dumps load ORDERS /backup/orders-2026-12-25.qdump`.

### Move old messages away (Windows batch file)

```bat
@echo off
call mqx messages move ORDERS ORDERS.OLD --before 2026-01-01 --yes
if errorlevel 1 exit /b %errorlevel%
call mqx queues show ORDERS ORDERS.OLD
```

### Restart a channel (Linux)

```bash
mqx channels stop TO.PARTNER --yes
until [ "$(mqx channels show TO.PARTNER --json | jq -r '.[0].status')" = stopped ]; do sleep 1; done
mqx channels start TO.PARTNER
```

## When something goes wrong

| Message | What to do |
|---|---|
| `mqx` is not found | Open a new terminal, or see [Start](#start) |
| `IBM MQ client not found` | On macOS, install IBM's MQ toolkit. Or give the folder of a client with `--mq-client` |
| `MQRC_NOT_AUTHORIZED (2035)` | The user ID or password is wrong, or this user may not do it. The error log of the queue manager says why |
| `MQRC_HOST_NOT_AVAILABLE (2538)` | Wrong host or port, or a firewall. On macOS, a terminal program other than Apple's Terminal can also need the permission for the local network: *System Settings > Privacy & Security > Local Network* |
| `No password for …` | The script has no password: see [Password](#password) |
| `This command asks before it goes on` | Add `--yes`, after trying it with `--dry-run` |
| `The result is not complete` | The connection was lost while reading. Run the command again |
| Nothing for a queue you know | `SYSTEM.*` queues are in the list only with `--system` |
