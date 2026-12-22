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

## 2. Open queue manager dialog

Fields:

| Field | Rules |
|---|---|
| Queue manager name | Required. Local mode: pre-filled with the default local queue manager name, found by connecting without a name and reading its name (empty if that fails) **[P]** |
| Host | Remote only. Required |
| Port | Remote only. Required, 1–65535. Default from settings (1414) **[P]** |
| Channel | Remote only. Required. Default from settings (`SYSTEM.ADMIN.SVRCONN`) **[P]** |
| User ID | Remote only. Optional **[P]** |
| Password | Remote only. Optional, masked **[P]** |
| Object filter | Either **by name prefix** (text, may be empty) or **static queue list** (list of names, entered one by one or as comma-separated values) **[P]** |
| Authentication & TLS | New section, see §5 **[N]** |

- **CON-010 [P]** "Open" connects (busy indicator, UI blocked for that dialog only). On failure: error dialog "Connection failed" with the MQ reason (code and name), dialog stays open.
- **CON-011 [P]** OK is enabled only when the form is valid and, for a static list, the list has at least one name.
- **CON-012 [P]** Name prefix filter: an object is listed when its name starts with the prefix (case-sensitive). Temporary dynamic queues (names starting with `AMQ.`) are always excluded. The same prefix applies to queues, channels and listeners.
- **CON-013 [P]** Static queue list: only those queues are listed, no PCF name inquiry is done for them, and the Channels and Listeners tabs are hidden (v1 `SupportChannels=false`).
- **CON-014 [P]** Document identity is `qmUniqueId + "!" + filterId`. Opening the same connection + filter again activates the existing document instead of opening a second one.
  - `qmUniqueId` = `NAME/localhost` (local) or `NAME/host/port/channel/userId` (remote).
  - `filterId` = the prefix, `*` for none, or `#<hash of sorted names>` for a static list.
- **CON-015 [P]** Document title: `QMNAME`, `QMNAME (PREFIX*)` when a prefix is set, `QMNAME(#)` for a static list.
- **CON-016 [P]** Connection info shown in the status bar: `QMNAME (local)` or `QMNAME (userId@host:port/channel)` with `<nobody>` when no user ID.

## 3. Open queue dialog

- **CON-020 [P]** Fields: queue manager name (for remote: the remote connection fields of §2), queue name, "include system queues" checkbox.
- **CON-021 [P]** Local mode validates the queue manager name live by trying to connect; message "Invalid queue manager name" when it fails.
- **CON-022 [P]** As the user types a queue name, a suggestion list shows matching queue names (prefix inquiry on the connected queue manager). `SYSTEM.*` queues are hidden unless "include system queues" is checked. Selecting a suggestion fills the name. v2 opens a queue with the connect form, set to "One queue": with a name it opens at once; without one it connects and then shows this list. The names are read once and matched anywhere in the name, ignoring case; any name can be typed **[C]**.
- **CON-023 [P]** OK opens the message list document titled `QUEUE@QMNAME`; if that queue is already open, it is activated.
- **CON-024 [P]** The same dialog (without the queue manager part) is reused to pick a destination queue for "Forward" (spec 05).

## 4. Recent connections

- **CON-030 [P]** Every successful open (queue manager or queue, local or remote) is recorded as a recent connection: kind, queue manager name, filter (prefix or static list), host, port, channel, user ID, queue name (queue kinds). Queues opened from the explorer with Browse are not recorded.
- **CON-031 [P]** The list is most-recent-first, de-duplicated (same kind and same fields → moved to top), capped at the "max recent connections" setting (default 10), persisted (spec 09).
- **CON-032 [P]** Selecting a recent connection first tries to open it silently. It falls back to the pre-filled dialog when:
  - the silent open fails, or
  - the entry has a user ID (a password is needed, and v1 never stores passwords).
- **CON-033 [P]** "Clear history" empties the list (enabled only when the list is not empty).
- **CON-034 [C]** Passwords are never written to the settings file. Optional "remember password" is allowed only through the OS keychain (Electron `safeStorage`), off by default, per connection, and removable (§5.4).

## 5. Authentication & security

### 5.1 Default behaviour (no user ID entered)

- **CON-040 [P]** The native MQ client flows the operating-system user of the app process, exactly like v1 unmanaged mode. On Windows the queue manager also receives the user's SID. This is the behaviour that the .NET Core port lost and v2 MUST keep (see ARC-020).

### 5.2 User ID and password

- **CON-041 [C]** When a user ID is entered, v2 sends it with the password in an `MQCSP` structure (`MQCSP_AUTH_USER_ID_AND_PWD`, `AuthenticationType`), never in compatibility mode, so passwords longer than 12 characters work.
- **CON-042 [C]** v1 also installed a .NET security exit (`MCASecurityExit`) that copied the user ID into `MCAUserIdentifier` when a user ID was given, even with an empty password. This is how v1 connects to **z/OS queue managers**: the user types a RACF user ID, and the channel runs as that user without a password check (the channel trusts the user ID it receives). A C client cannot load .NET exits, so v2 replaces it with the plan in §5.5.

### 5.5 z/OS identity migration

The v1 exit asserts an identity without proving it. v2 keeps that behaviour only as a temporary, opt-in compatibility mode, and documents proper replacements that need no exit.

**Target options (no exit, documented in the user guide with the MQSC to give to the z/OS MQ team):**

| Option | Client side (v2) | Queue manager side (z/OS) | Notes |
|---|---|---|---|
| A. RACF password check (recommended) | User ID + password sent in MQCSP (CON-041) | `AUTHINFO AUTHTYPE(IDPWOS)` set as `CONNAUTH`, `CHCKCLNT(REQUIRED)` (or `REQDADM` for admin channels), `ADOPTCTX(YES)`, then `REFRESH SECURITY TYPE(CONNAUTH)` | RACF passwords and passphrases work (no 12-character limit). Protect the password in transit with TLS on the channel, or MQCSP password protection where the MQ levels support it |
| B. TLS client certificate | Personal certificate in the key repository (CON-050) | `CHLAUTH TYPE(SSLPEERMAP)` mapping the certificate DN to a RACF ID through `MCAUSER`, or RACF certificate name filtering | No password. Needs certificates issued per user |
| C. CHLAUTH user mapping | Nothing: the native client sends the OS user (CON-040) | `CHLAUTH TYPE(USERMAP) CLNTUSER('<os user>') USERSRC(MAP) MCAUSER('<RACF ID>')`, optionally limited with `ADDRESS(...)` | Still trust-based; only for controlled networks; one rule per user or a naming convention |

- **CON-070 [N]** The user guide MUST include a "Connecting to z/OS" page with options A–C, the MQSC above and how to fill the v2 connection dialog for each.
- **CON-071 [N]** A connection failing with `MQRC_NOT_AUTHORIZED` (2035) on a z/OS queue manager (`MQIA_PLATFORM = MQPL_ZOS` when known, or a recent connection that used compatibility mode) shows a hint linking to that page.

**Compatibility mode ("z/OS legacy identity"):**

- **CON-075 [C]** v2 ships a small native C client security exit, `mqxp_legacy_id`, that reproduces v1 `MCASecurityExit`: at `MQXR_SEC_PARMS` it reads the user ID from `MQCXP.SecurityParms`, and when it is 1–12 characters long it sets it, space-padded to 12, as the identity the client sends (MQCD `MCAUserIdentifier` and/or `RemoteUserIdentifier`, decided by prototype P-01). Other exit reasons return `MQXCC_OK`; non-security exit calls return `MQXCC_SUPPRESS_FUNCTION`, as in v1.
- **CON-076 [N]** The exit is built for every supported platform (Windows `.dll`, Linux `.so`, macOS `.dylib`), signed with the app and installed in the app resources. v2 points the MQCD `SecurityExit` to it; the user does not configure a path.
- **CON-077 [N]** Compatibility mode is a per-connection checkbox "z/OS legacy identity (deprecated)", off by default, available for remote connections with a user ID. Turning it on shows a warning: the identity is asserted without a password check, and the z/OS team may block it with CHLAUTH. The choice is saved with the recent connection.
- **CON-078 [N]** When compatibility mode is on and the password field is empty, no MQCSP password is sent (same as v1). When a password is entered, MQCSP is sent as well, so the same connection keeps working once the queue manager enables option A.
- **CON-079 [N]** v1 settings import (SET-020) turns compatibility mode on for imported remote recent connections that have a user ID, so upgrading users are not blocked, and tells the user once.
- **CON-080 [N]** Deprecation: compatibility mode is announced as deprecated in 2.0 release notes and removed in a later major version (target 3.0); the app logs a warning on every connection that uses it.

**Prototype P-01 (part of M0):** connect with the `ibmmq` C client to a z/OS queue manager (and to a distributed queue manager with a channel left trusting the user ID) using a draft `mqxp_legacy_id` exit, and confirm which MQCD field the C client actually sends as the user ID, that `MQXR_SEC_PARMS` is driven on the client side, and that the resulting channel user (`DISPLAY CHSTATUS ... MCAUSER`) equals the typed RACF ID, as with v1.

### 5.3 TLS and advanced options [N]

- **CON-050 [N]** Optional TLS: cipher spec (`SSLCIPH`, list of names, including `ANY_TLS12_OR_HIGHER` / `ANY_TLS13_OR_HIGHER`), key repository (path; `.kdb` with stash, or PEM/PKCS#12 where the client version supports it), key repository password (keychain-stored if remembered), certificate label, peer name (`SSLPEER`), FIPS flag.
- **CON-051 [N]** Optional CCDT: connect using a CCDT file or URL (`MQCCDTURL`, JSON or binary CCDT) instead of host/port/channel.
- **CON-052 [N]** Optional security exit: exit library name and entry point, plus exit data, set in the MQCD (`SecurityExit`, `SecurityUserData`). Covers the Windows SSPI exit (`amqrspin(SCY_NTLM)` / `SCY_KERBEROS`) for Kerberos/NTLM. Cannot be combined with z/OS compatibility mode (CON-077), which uses the same MQCD field.
- **CON-053 [N]** Connection timeout setting and an option to use `MQCNO_RECONNECT_Q_MGR` client auto-reconnect (off by default, because v1 implements its own retry, CON-060).

### 5.4 Saved secrets [N]

- **CON-055 [N]** Secrets (password, key repository password) are encrypted with Electron `safeStorage` and stored only in the main process. If `safeStorage` is not available (Linux without a keyring), "remember" is disabled with an explanation.

## 6. Connection lifecycle

- **CON-060 [P]** Every operation retries once after reconnecting when it fails with `MQRC_HCONN_ERROR` (2018) or `MQRC_CONNECTION_BROKEN` (2009). The second failure is reported to the user.
- **CON-061 [P]** Closing a document disconnects its connection (`MQDISC`) and any extra job connection it opened, after asking for confirmation if a job is running.
- **CON-062 [P]** Exiting the app asks "You are exiting the application. Are you sure?" and disconnects everything.
- **CON-063 [N]** A disconnected document shows a banner with "Reconnect" instead of failing every action silently.
