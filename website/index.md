---
title: MQ Explorer Plus 2
---

# See what is in your IBM MQ queues

MQ Explorer Plus 2 shows and manages the messages, queues, channels and listeners of IBM MQ queue managers. It has a
desktop app, and a CLI, `mqx`, to automate the same work.

<p class="buttons">
  <a href="https://github.com/bgiot/mqexplorerplus2/releases">Download</a>
  <a href="user-guide/">Read the user guide</a>
</p>

![The messages of a queue, with the text of the selected message below the list](assets/messages.png)

It is free to use, also at work, and runs on Windows, Linux and, as a preview, macOS with Apple silicon. The Windows and Linux
packages include the IBM MQ client, so there is nothing else to install for remote queue managers.

It replaces [MQ Explorer Plus](https://github.com/bgiot/mqexplorerplus), which ran on Windows only, and
[can import its settings and connections](user-guide/#coming-from-mq-explorer-plus-1).

## The desktop app

- **[Connect](user-guide/#connect)** to a queue manager on your computer or elsewhere, with a password, TLS, a CCDT or a
  security exit.
- **[Queues, channels and listeners](user-guide/#queues-channels-and-listeners)**: filter and sort them, see how full queues
  are, allow or inhibit get and put, start and stop.
- **[Messages](user-guide/#messages)**: search by text, bytes, priority or date. See them as text, hex, XML or JSON, with
  their descriptor and properties. Put, move, copy, delete and export them.
- **[Dumps](user-guide/#queue-dumps)**: save a queue in a file and load it again, in the format of IBM's `qload`.
- **[Parser](user-guide/#message-parser)**: give names to the fields of fixed-length messages.

![The queues of a queue manager, with their depth and status](assets/queues.png)

## The CLI

[`mqx`](user-guide/command-line.html) is the CLI. It comes with the app, and does the same work in scripts and scheduled jobs:

```bash
# Which queues are more than 80 % full?
mqx queues list --over 80% --json

# Save the messages of a queue in a file, and take them off the queue
mqx dumps create ORDERS orders.qdump --remove --yes

# See what would be moved, without moving anything
mqx messages move ORDERS ORDERS.OLD --before 2026-01-01 --dry-run
```

The connection comes from options or environment variables. Results can be JSON, and the exit code tells what went wrong.
The guide has [examples for Linux and Windows](user-guide/command-line.html#examples).

## Guides

| Guide | For |
|---|---|
| [User guide](user-guide/) | Installing and using the desktop app |
| [The CLI](user-guide/command-line.html) | `mqx`: connecting, all commands, use in scripts and examples |
| [Connecting to z/OS](user-guide/zos.html) | Logging on to a queue manager on z/OS |
| [Release notes](https://github.com/bgiot/mqexplorerplus2/releases) | What changed in each version |
