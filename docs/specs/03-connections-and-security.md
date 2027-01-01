# 03 — Connections & security

## 1. Connection types

| Type | v1 menu (shortcut) | Opens |
|---|---|---|
| Local queue manager | Open Local Queue Manager… (Ctrl+O) | Queue manager document (spec 04) |
| Remote queue manager | Open Remote Queue Manager… (Ctrl+Shift+O) | Queue manager document |
| Local queue | Open Local Queue… (Ctrl+Q) | Message list document for one queue (spec 05) |
| Remote queue | Open Remote Queue… (Ctrl+Shift+Q) | Message list document for one queue |

- **CON-001 [P]** "Local" means server bindings (`MQCNO_STANDARD_BINDING` against a queue manager on this machine). Local commands are enabled only when a local MQ server installation is detected (ARC-023).
- **CON-002 [P]** "Remote" means MQ client connection over TCP with host, port and server-connection channel.
- **CON-003 [N]** When this computer has a queue manager, the form starts with a local connection to it; otherwise with a remote one. It proposes the default queue manager, else a running one, else the first, as listed by `dspmq` of the installation (ARC-023). An installation without queue managers, or one that does not answer within 3 seconds, does not count. The File menu and a recent connection choose the type themselves. The proposed name is taken out when the user changes to *Remote*.

## 2. Open queue manager dialog

Fields:

| Field | Rules |
|---|---|
| Queue manager name | Required. Local mode: pre-filled with the queue manager of CON-003, empty when there is none **[P]** |
| Host | Remote only. Required |
| Port | Remote only. Required, 1–65535. Default from settings (1414) **[P]** |
| Channel | Remote only. Required. Default from settings (`SYSTEM.ADMIN.SVRCONN`) **[P]** |
| User ID | Remote only. Optional **[P]** |
| Password | Remote only. Optional, masked **[P]** |
| Object filter | Either **by name prefix** (text, may be empty) or **static queue list** (list of names, entered one by one or as comma-separated values) **[P]** |
| Authentication & TLS | New section, see §5 **[N]** |

- **CON-010 [P]** "Open" connects (busy indicator, UI blocked for that dialog only). **Cancel**, next to "Connecting…", stops it at once by ending the MQ worker; the form stays as it was, without an error, and so does the list of recent connections **[N]**. On failure: error dialog "Connection failed" with the MQ reason (code and name), dialog stays open. When another tab is in front by then, the Start page comes to the front. It keeps what was typed while other tabs are shown **[N]**.
- **CON-011 [P]** A static list needs at least one name. What is missing or wrong is shown as UI-040 says **[C]**.
- **CON-012 [P]** Name prefix filter: an object is listed when its name starts with the prefix (case-sensitive). Temporary dynamic queues (names starting with `AMQ.`) are always excluded. The same prefix applies to queues, channels and listeners.
- **CON-013 [P]** Static queue list: only those queues are listed, no PCF name inquiry is done for them, and the Channels and Listeners tabs are hidden (v1 `SupportChannels=false`).
- **CON-014 [P]** Document identity is `qmUniqueId + "!" + filterId`. Opening the same connection + filter again activates the existing document instead of opening a second one. If that one is disconnected, it gets the new connection (CON-063).
  - `qmUniqueId` = `NAME/localhost` (local) or `NAME/host/port/channel/userId` (remote).
  - `filterId` = the prefix, `*` for none, or `#<hash of sorted names>` for a static list.
- **CON-015 [P]** Document title: `QMNAME`, `QMNAME (PREFIX*)` when a prefix is set, `QMNAME(#)` for a static list.
- **CON-016 [P]** Connection info shown in the status bar: `QMNAME (local)` or `QMNAME (userId@host:port/channel)` with `<nobody>` when no user ID.

## 3. Open queue dialog

- **CON-020 [P]** Fields: queue manager name (for remote: the remote connection fields of §2), queue name, "include system queues" checkbox.
- **CON-021 [C]** A wrong local queue manager name is reported when opening, with the MQ reason. v1 tried to connect while the name was typed.
- **CON-022 [P]** As the user types a queue name, a suggestion list shows matching queue names (prefix inquiry on the connected queue manager). `SYSTEM.*` queues are hidden unless "include system queues" is checked. Selecting a suggestion fills the name. v2 opens a queue with the connect form, set to "One queue": with a name it opens at once; without one it connects and then shows this list. The names are read once and matched anywhere in the name, ignoring case; any name can be typed **[C]**.
- **CON-023 [P]** OK opens the message list document titled `QUEUE@QMNAME`; if that queue is already open, it is activated.
- **CON-024 [P]** The same dialog (without the queue manager part) is reused to pick a destination queue for "Forward" (spec 05).

## 4. Recent connections

- **CON-030 [P]** Every successful open (queue manager or queue, local or remote) is recorded as a recent connection: kind, queue manager name, filter (prefix or static list), host, port, channel, user ID, queue name (queue kinds). Queues opened from the explorer with Browse are not recorded.
- **CON-031 [P]** The list is most-recent-first, de-duplicated (same kind and same fields → moved to top), capped at the "max recent connections" setting (default 10), persisted (spec 09).
- **CON-032 [C]** Selecting a recent connection, in the list or the menu, fills in the form of the Start page and connects nothing. The focus goes to the password when the entry has a user ID and no saved password (CON-034), else to Open, so Enter connects. v1 connected at once.
- **CON-033 [P]** "Clear history" empties the list (enabled only when the list is not empty).
- **CON-034 [C]** Passwords are never written to the settings file. Optional "Remember password" keeps them encrypted by the OS (§5.4), off by default, per connection. Opening the connection with the box cleared, clearing the history, or the connection dropping off the recent list removes the saved password.

## 5. Authentication & security

### 5.1 Default behaviour (no user ID entered)

- **CON-040 [P]** The native MQ client flows the operating-system user of the app process, exactly like v1 unmanaged mode. On Windows the queue manager also receives the user's SID. This is the behaviour that the .NET Core port lost and v2 MUST keep (see ARC-020).

### 5.2 User ID and password

- **CON-041 [C]** When a user ID is entered, v2 sends it with the password in an `MQCSP` structure (`MQCSP_AUTH_USER_ID_AND_PWD`, `AuthenticationType`), never in compatibility mode, so passwords longer than 12 characters work.
- **CON-042 [C]** v1 also installed a .NET security exit (`MCASecurityExit`) that copied the user ID into `MCAUserIdentifier` when a user ID was given, even with an empty password. This is how v1 connects to **z/OS queue managers**: the user types a RACF user ID, and the channel runs as that user without a password check (the channel trusts the user ID it receives). A C client cannot load .NET exits, so v2 replaces it with the plan in §5.5.

### 5.5 z/OS identity migration

The v1 exit asserts an identity without proving it. v2 cannot do that (see the end of this section), and documents proper replacements that need no exit. None of them has been tried on a real z/OS queue manager yet; the release notes must say so.

**Target options (no exit, documented in the user guide with the MQSC to give to the z/OS MQ team):**

| Option | Client side (v2) | Queue manager side (z/OS) | Notes |
|---|---|---|---|
| A. RACF password check (recommended) | User ID + password sent in MQCSP (CON-041) | `AUTHINFO AUTHTYPE(IDPWOS)` set as `CONNAUTH`, `CHCKCLNT(REQUIRED)` (or `REQDADM` for admin channels), `ADOPTCTX(YES)`, then `REFRESH SECURITY TYPE(CONNAUTH)` | RACF passwords and passphrases work (no 12-character limit). Protect the password in transit with TLS on the channel, or MQCSP password protection where the MQ levels support it |
| B. TLS client certificate | Personal certificate in the key repository (CON-050) | `CHLAUTH TYPE(SSLPEERMAP)` mapping the certificate DN to a RACF ID through `MCAUSER`, or RACF certificate name filtering | No password. Needs certificates issued per user |
| C. CHLAUTH user mapping | Nothing: the native client sends the OS user (CON-040) | `CHLAUTH TYPE(USERMAP) CLNTUSER('<os user>') USERSRC(MAP) MCAUSER('<RACF ID>')`, optionally limited with `ADDRESS(...)` | Still trust-based; only for controlled networks; one rule per user or a naming convention |

- **CON-070 [N]** The user guide MUST include a "Connecting to z/OS" page with options A–C, the MQSC above and how to fill the v2 connection dialog for each.
- **CON-071 [N]** A connection without a user ID failing with `MQRC_NOT_AUTHORIZED` (2035) shows a hint to enter one, naming RACF for z/OS. It links to the page of CON-070. The platform is not known at that point, so the hint is the same for every queue manager.
- **CON-072 [N]** macOS lets an app reach other computers on the local network only when the user allows it. MQ then reports `MQRC_HOST_NOT_AVAILABLE` (2538), as for a wrong host. So on macOS this error has a hint that says where to allow the app, except for a connection to the computer itself, which macOS never blocks. The package has the text that macOS shows when it asks (`NSLocalNetworkUsageDescription`). macOS has no call to ask for the permission or to read it, so at the start the app connects a UDP socket to a made-up address on each local network, which sends nothing but makes macOS ask then instead of at the first connection. macOS asks once. It knows a program by the ID in its executable, which is the same for all apps with the same Electron; it then takes one app for another and may not ask at all. So the package gets an ID of its own.

**Why there is no exit that asserts the user ID as v1 did:** as soon as a channel has a client security exit, IBM's C client
sends no user ID, whatever the exit sets. The numbers CON-075 to CON-078 and CON-080 are not used.

- **CON-079 [N]** After importing v1 settings (SET-020) with remote connections that have a user ID, the app tells the user once that these now need the password.

### 5.3 TLS and advanced options [N]

- **CON-050 [N]** Optional TLS: cipher spec (`SSLCIPH`, list of names, including `ANY_TLS12_OR_HIGHER` / `ANY_TLS13_OR_HIGHER`; other names can be typed), key repository (path; `.kdb` with stash file or password, or PKCS#12 with password), key repository password (saved if remembered), certificate label, peer name (`SSLPEER`), FIPS flag. The MQ client tested (10.0.1) does not accept a PEM file as key repository.
- **CON-051 [N]** Optional CCDT: connect using a CCDT file or URL (JSON or binary) instead of host/port/channel. The cipher, peer name and exits then come from the CCDT; the key repository still comes from the dialog. Because a CCDT can name exit libraries, one that was typed instead of picked in the file dialog must be confirmed once in a native dialog (ARC-014).
- **CON-052 [N]** Optional security exit: exit library name and entry point, plus exit data, set in the MQCD (`SecurityExit`, `SecurityUserData`). Covers the Windows SSPI exit (`amqrspin(SCY_NTLM)` / `SCY_KERBEROS`) for Kerberos/NTLM. A name without a folder is looked up by the MQ client; a library with a path must be picked in the native file dialog (ARC-014).
- **CON-053 [N]** Connection timeout setting (default 60 seconds; the app stops waiting and ends the MQ worker). The MQ client never reconnects by itself (`MQCNO_RECONNECT_DISABLED`), whatever the CCDT says: the app does it (CON-060). A client that does so hides that a unit of work or the place of a cursor was lost, and makes every call wait while the queue manager is away. There was an option for it until 1.0.0-rc.5, but the MQ client 10.0.1.0 hangs at the second reconnection when there is no `mqclient.ini`.
- **CON-054 [N]** A failed connection shows a hint next to the MQ reason when the reason has a usual cause: 2035, 2381, 2393/2397, and 2058 or 2059 with a CCDT or security exit.

### 5.4 Saved secrets [N]

- **CON-055 [N]** Secrets (password, key repository password) are encrypted with Electron `safeStorage` and stored only in the main process. The page learns only that a connection has a saved password. On Linux without a running keyring, "remember" is disabled with an explanation. Electron still encrypts there, with a fixed key that protects nothing, and says that encryption is available: only the start of an encrypted text, `v10`, tells it. So the app encrypts a test text when it starts, and offers "remember" only after that shows a key of the keyring.
  - Saving runs in the background, in the order it was asked for. Opening a connection does not wait for it: the first time, macOS can ask the user whether the app may use the keychain. Reading a saved password waits for such a question, for example to unlock the keyring on Linux, but the window and Cancel (CON-010) work meanwhile. A connection that is removed meanwhile takes its password with it.
  - When Electron says that there is a better key, a password that was read is encrypted again with it.

## 6. Connection lifecycle

- **CON-060 [P]** Every operation retries once after reconnecting when it fails with `MQRC_HCONN_ERROR` (2018) or `MQRC_CONNECTION_BROKEN` (2009). The second failure is reported to the user.
- **CON-061 [P]** Closing a document disconnects its connection (`MQDISC`) and any extra job connection it opened, after asking for confirmation if a job is running.
- **CON-062 [C]** Exiting the app, or closing its window, asks "You are exiting the application. Are you sure?" and disconnects everything. The app ends only when that is done, so a running dump first undoes what is not certain (DMP-038). v2 asks only when something would be lost: an open connection or unsaved changes in the parser editor; it names them.
- **CON-063 [N]** A document is disconnected when its MQ worker stopped by itself (ARC-012); a connection that breaks while the worker runs is for CON-060. All tabs of that connection then show a banner with **Reconnect**, and their actions are disabled.
  - Reconnecting starts a new worker for the same document, with the same address, user and options. The banner says "Connecting to …", with **Cancel**. When it fails, the banner shows the reason, with **Copy details** and **Try again**. Only the user starts it, and no action that was cut off is repeated.
  - Afterwards the lists are read again with the filters, search and columns they had. No message is selected any more, because it may be gone.
  - The passwords are not kept after connecting (ARC-013): the saved ones are used (CON-034). A dialog asks for those that are not saved, and for the password again when the queue manager refuses it (2035). When passwords are saved for this connection, what was typed takes their place once it works, and the dialog says so.
  - When the address leads to a queue manager with another name by now, for example through a CCDT, nothing is reconnected and the banner says so: the lists are of the first one.
