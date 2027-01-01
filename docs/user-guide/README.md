# MQ Explorer Plus 2 user guide

MQ Explorer Plus 2 shows and manages the queues, messages, channels and listeners of IBM MQ queue managers.

- [Install](#install)
- [Connect](#connect)
- [Queues, channels and listeners](#queues-channels-and-listeners)
- [Messages](#messages)
- [Queue dumps](#queue-dumps)
- [Message parser](#message-parser)
- [Settings, logs and files](#settings-logs-and-files)
- [Coming from MQ Explorer Plus 1](#coming-from-mq-explorer-plus-1)
- [The CLI: mqx](command-line.md)
- [Connecting to z/OS](zos.md)

## Install

Get the file for your computer from the [releases page](https://github.com/bgiot/mqexplorerplus2/releases).

| System | File | IBM MQ client |
|---|---|---|
| Windows 10 or 11, x64 (also runs on ARM64) | `…-win-x64.exe` | In the package |
| Linux x64 | `.deb`, `.rpm` or `.AppImage` | In the package |
| macOS, Apple silicon (**preview**) | `…-mac-arm64.dmg` | You install it, see below |

A local queue manager is reached through the IBM MQ server installed on the same computer. The client in the package is
for remote connections only.

The package also has a CLI, [`mqx`](command-line.md), to do the same work in scripts.

### If your system warns about the file

Windows warns about files that are not signed, and macOS did up to 1.0.0-rc.3. The release notes say which files are signed.
Go on only if you downloaded the file from the releases page above; `SHA256SUMS.txt` there lets you check it.

- **Windows:** in "Windows protected your PC", choose *More info*, then *Run anyway*.
- **macOS, up to 1.0.0-rc.3:** open the app once, then go to *System Settings > Privacy & Security* and choose *Open Anyway*.

### macOS

macOS is a preview: IBM has no MQ client for Mac that we may ship, and supports its own MQ toolkit for Mac for
development only. Install IBM's *MQ toolkit for macOS* in `/opt/mqm`, then start the app. If it is in another folder,
choose that folder in *Settings > MQ client*.

At the first start, macOS asks whether the app may find devices on your local network. Allow it: without it, the app cannot reach a queue
manager on your network, or in a virtual machine on your Mac, and connecting ends with error 2538. To allow it later:

1. Open *System Settings > Privacy & Security > Local Network*.
2. Turn on *MQ Explorer Plus 2*.
3. Connect again. The app does not have to be restarted.

### Linux

"Remember password" needs a keyring, such as GNOME Keyring or KWallet. Without one the option is off, and everything
else works. While the keyring is locked, your system asks you to unlock it. You can use the app meanwhile, and type a password.

The footer shows which MQ client the app uses and its version.

## Connect

Use the form on the *Start* tab or the File menu.

- **Remote:** queue manager name, host, port, server-connection channel and, if the queue manager checks them, user ID and
  password. Without a user ID, the MQ client sends the name of the user you are logged on as.
- **Local:** the name of a queue manager on this computer. You need the authority to use it. If there is one, the form
  starts with it.
- **Object filter:** show only names that start with a prefix, or a fixed list of queues. A list also helps users who may
  not list the objects of the queue manager.
- **Remember password** keeps it encrypted, with a key from your system: Windows data protection, the macOS Keychain or
  the Linux keyring.
- **Recent connections:** choose one to fill in the form, then **Open** or Enter to connect.

**TLS and advanced options** has:

- **Use TLS:** the cipher of the channel (or `ANY_TLS12_OR_HIGHER`), and a key repository that trusts the queue manager's
  certificate: `.kdb` with its stash file or password, or PKCS#12 with its password. PEM files do not work.
- **Connect with a CCDT:** a client channel definition table instead of host, port and channel.
- **Use a security exit:** for example `amqrspin(SCY_NTLM)` or `amqrspin(SCY_KERBEROS)` for Windows logon.

When a connection breaks, the app connects again by itself at your next action. If the part of the app that talks to IBM MQ
stopped, its tabs say that the connection was lost. Choose **Reconnect** there: the tabs stay open, with their filters, and
the lists are read again. The app asks for a password that is not saved, or that the queue manager no longer accepts. With
**Remember password** it then saves the new one. An action that was running is not repeated.

| Reason | Usual cause |
|---|---|
| 2035 not authorised | Wrong or missing password, or a channel authentication rule. For z/OS, see [Connecting to z/OS](zos.md) |
| 2059 not available | Wrong host or port, or the listener is not running |
| 2538 host not available | Wrong host or port, or a firewall. On macOS also a missing permission: see [macOS](#macos) |
| 2058 name error | The queue manager has another name |
| 2393, 2397 TLS errors | Another cipher than the channel, a wrong peer name, or a certificate that is missing or not trusted |
| 2393 for every user, AMQ9660E in the queue manager's log | The queue manager cannot read its own key repository: on Windows, let the `mqm` group read the `.sth` file |

If you may use queues but not the command queue of the queue manager (`SYSTEM.ADMIN.COMMAND.QUEUE`), connect with a fixed
list of queues and turn on *Avoid PCF commands for queues* in Settings.

## Queues, channels and listeners

An open queue manager has one tab for each. In every tab you can filter, sort by clicking a column, and select rows with
the checkboxes. Actions work on the selected rows; a right-click works on that row only.

In these lists, and in the list of messages, you can use the keyboard after a click on a row:

| Key | What it does |
|---|---|
| ↑, ↓, Page Up, Page Down, Home, End | Go to another row |
| Shift with one of these | Select the rows on the way |
| Space | Select or deselect the current row |
| Ctrl+A (⌘A on macOS) | Select all rows shown |
| Enter | Open the current queue |

- **Reload** (Ctrl+F5, on macOS ⌥⌘R) reads the names again; **Refresh** (F5, on macOS also ⌘R) reads the details of the
  rows shown. Both are also in the **View** menu.
  **Auto refresh** refreshes regularly, with a countdown in the footer.
- **Reset filters** sets the filters back to what they were when the list opened.
- **Queues:** browse, put a message, allow or inhibit get and put, and clear. Clear can *delete* message by message, or
  *truncate*, which is faster but refused by MQ while a program has the queue open.
- **Channels:** start, stop, reset and resolve. **Listeners:** start and stop.
  *Messages* counts since the channel started; for a server-connection channel these are MQI calls. *Last message* is in the
  time zone of the queue manager. Both are empty for an inactive channel.
- For queues named `SYSTEM.…`, actions that destroy messages ask you to type the name.

Long actions show their progress and can be cancelled. **Copy details** next to an error copies all that is known about it, for a
problem report: it can have names of queue managers and users, but no passwords. **Open folder** shows a file that was just written. Drag a tab to move it; *Start* always stays first. Right-click a
tab to move it, or to close it or the others.

## Messages

Browsing never removes messages.

- Fill in the criteria at the top of the search panel: a text (a regular expression), a priority and the put dates.
  **Reset filters** empties them. Messages that are not text always pass the text criterion.
- **Search in** also finds bytes, typed in hexadecimal such as `D4 E2`: in the data, or in the message, correlation or group ID.
- **Search from top** (F5, on macOS also ⌘R) reads the first messages, as many as the number next to it says. **Continue** reads that many more.
- **Search loaded** looks only through the messages already listed; **Show all loaded** lists them all again.
- **Columns…** chooses the columns of all message lists, for example persistence, expiry, user ID or reply-to queue.
- The limit counts every message read, matching or not.
- Below the list, the message shows as Raw, Hex, XML, Json or Parser. *Properties* shows its message properties and all fields of its message descriptor (MQMD). In the footer, choose Windows or EBCDIC for hex data and IDs.
- Delete messages, forward them to another queue of the same queue manager, or export them to CSV. In the CSV file, a text that
  a spreadsheet would run as a formula, such as one that starts with `=`, has an apostrophe before it.
- After a restart of the queue manager, refresh the list: the app no longer finds the messages that were listed before.
- **Queue** menu: put, clear, allow or inhibit, unload and load.
- **Put…:** one message, a text file with one message per line, or a whole file as one message.

Forwarding *moves* or *copies* messages, in groups of 100. After an error, nothing of the current group is moved or copied.
A copy keeps the message ID and correlation ID, and leaves the original where it is.

### Options for putting messages

*Whole file* puts any file as one message. With *As text*, the text is written in the CCSID you give. Without it, the bytes
stay as they are, for example for a file that is EBCDIC already.

*More options* has:

- **Persistent** and **Expires after:** by default the queue decides, and messages never expire.
- **Message type**, **Reply-to queue** and **Reply-to queue manager:** a request needs a reply-to queue.
- **Format:** `MQSTR` for text, none for other data.
- **Message properties**, as JMS programs use them. A name has letters, digits and `_`.

They count for every message you put until you close the window.

## Queue dumps

A dump (`.qdump`) holds messages with their descriptors, as MQ Explorer Plus 1 and IBM's `qload` write them.

- **Unload** copies the selected messages to a file, or the whole queue when none is selected. *Only selected messages*
  changes that. *Correlation ID* and *Group ID* take only the messages with that ID. It leaves them in the queue unless you turn off *Leave messages in the queue*.
- **Load** checks the file, then puts its messages in a queue. *Set all* keeps the original user and time, and needs that
  authority on the queue.
- Accents in a program name or user ID may change when a dump made over a local connection is loaded over a remote one, or the
  other way round. Message contents do not.

Between Windows or Linux and z/OS:

- *Use conversion* in Unload turns the text into the CCSID you give, such as 500 for EBCDIC or 1208 for UTF-8.
- *Convert IDs* turns message, correlation and group IDs from EBCDIC to ASCII in Unload, and back in Load. Use it only for
  IDs that are readable text: other IDs are damaged for good.

## Message parser

A parser definition is an XML file that names the fixed-length fields of a message. Load one in the Parser tab of a
message, or write one with *Tools > Parser Editor…*, which shows mistakes and tries the definition on sample text.

```xml
<parser>
   <parts>
      <part id="address">
         <field label="Street" length="30" />
      </part>
   </parts>
   <message>
      <const label="Record type" value="ORD" />
      <field label="Count" length="2" id="N" />
      <loop label="Lines" from="1" to="{N}">
         <field label="Item" length="10" />
      </loop>
      <field label="Kind" length="1" id="K" />
      <switch label="Details" on="{K}">
         <case label="Person" when="P"><partRef label="Home" partId="address" /></case>
         <else label="Other"><field label="Raw" length="20" /></else>
      </switch>
   </message>
</parser>
```

`{N}` is the value read earlier by the field with that `id`. `group` puts fields together. Definitions of MQ Explorer Plus 1 work
unchanged.

## Settings, logs and files

Settings are in the Edit menu (on macOS, in the application menu).

| | Settings and logs |
|---|---|
| Windows | `%APPDATA%\MQ Explorer Plus 2` |
| macOS | `~/Library/Application Support/MQ Explorer Plus 2` |
| Linux | `~/.config/MQ Explorer Plus 2` |

The window opens with the size and place it had, also on a second screen. If that screen is not connected, it opens on the
main one, and returns when the screen is back, unless you moved or resized it meanwhile.

*Help > Open Log Folder* opens the logs, one file a day, kept for 30 days. They have names of queue managers, users and
queues, but no passwords and no message contents. The app talks only to your queue managers, and to its own website to look for
new versions.

### New versions

When there is a new version, a line at the bottom of the window says so, whatever tab is open:

- *What's new* opens its release notes in your browser.
- *Download* gets the installer with your browser. On Linux it opens the release page, where you choose the kind you need.
  The app does not install anything by itself: quit the app and run the installer, as for the first version.
- *Skip this version* hides the line until there is a later version.
- *×* closes it for now. It comes back when you start the app again.

The app looks for a new version when it starts, and once a day while it stays open. It then reads a list on its website,
and sends nothing about you or your queue managers. *Help > Check for Updates…* (on macOS, in the application menu) looks at once.

Two settings are about this. *Look for new versions* turns that daily check off. *Also tell me about pre-releases*
includes versions to try out before the final one, such as 1.1.0-rc.1; it is on while you use such a version yourself, until you
change it. `mqx` never looks for a new version.

## Coming from MQ Explorer Plus 1

- The first start offers to import the settings and recent connections of MQ Explorer Plus 1.
  *File > Import Settings of MQ Explorer Plus 1…*
  does it later.
- **Logging in with a user ID but no password no longer works.** MQ Explorer Plus 1 told the queue manager a user ID without
  proving it, mostly for z/OS. See [Connecting to z/OS](zos.md) for what replaces it.
- Dumps and parser definitions of MQ Explorer Plus 1 work as they are.
- Both versions can be installed side by side.
