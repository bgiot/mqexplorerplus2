# ADR-0001: Platform and technology for MQ Explorer Plus 2

- **Status:** Accepted
- **Date:** 2026-12-21
- **Related specs:** [02 Architecture](../specs/02-architecture.md) §1 and §4, [03 Connections & security](../specs/03-connections-and-security.md) §5.5, [12 Roadmap](../specs/12-roadmap-and-open-questions.md) Q-03

This record keeps the discussion that led to the rewrite: the options compared, the authentication finding that changed the first recommendation, the final decision, and the z/OS identity migration path.

## 1. Context

MQ Explorer Plus v1 (`bgiot/mqexplorerplus`, commit `6f8117b`) is a .NET Framework 4.8 / WPF application. It runs only on Windows. The goal is to make it available on Windows, Linux and macOS.

What the v1 code base offered for a port:

- `Dotc.Common`, `Dotc.MQ` and `Dotc.MQ.Websphere` already target `netstandard2.0`, so the MQ layer is largely portable.
- v1 has its own PCF layer (`Dotc.MQ.Websphere/PCF/*`) and does not depend on IBM's admin classes. PCF only needs plain message put and get, which every MQ client has.
- The only Windows-only dependency in the MQ layer is `amqmdnet`, IBM's .NET Framework client.
- The UI is the bulk of the work: about 42 XAML views, plus `Dotc.Wpf` and `Dotc.Mvvm`. `Dotc.MQExplorerPlus.Core` (118 files) also references WPF.

## 2. Options compared

This is the comparison made at the start, when reusing the C# code with IBM's new `IBMMQDotnetClient` package looked possible.

| Option | Reuse | Effort | First verdict |
|---|---|---|---|
| **Avalonia UI** (Windows, macOS, Linux) | All the C#, the MQ layer, PCF and the view models. The XAML is close to WPF. | Medium: rewrite the views and replace the WPF-specific pieces | ✅ Best fit |
| Uno Platform | Same idea, in the WinUI style | Medium | Viable, but fits a WPF codebase less naturally than Avalonia |
| .NET MAUI | C# | Medium | ❌ No Linux desktop. MQ admins often run Linux. |
| Electron, all in TypeScript | Almost nothing | High: rewrite everything. The Node MQ library (`ibmmq`) needs the native MQ C client, and the PCF layer must be ported to TypeScript. | ❌ Throws away the existing C# code |
| Electron or Photino as a web shell with a .NET backend | The MQ and PCF code | Medium-high: rewrite the UI in HTML/JS and build a local API between the two | Works, but ships two stacks and a heavier app |
| Web app (ASP.NET Core backend + Blazor or React) | The MQ layer, PCF and most of the logic | High | 👍 Good second step, not the first |
| Pure web client calling IBM's MQ REST API | Nothing | Medium | ❌ Every queue manager would need mqweb running, and the messaging REST API is too limited for a power tool |

Why a desktop app first and a web app later:

- A desktop tool connects straight to queue managers with each user's own credentials and network access. The security model stays the same as v1.
- A web app raises real design questions: authentication and roles, where channel credentials and TLS keystores are stored, auditing of destructive actions such as clear or delete, and multiple users. It is worth it only for a shared team console.
- A browser (or WASM) cannot open raw TCP connections to MQ, so a web app always needs a server-side backend.
- Keeping the domain logic in libraries with no UI dependency keeps the web option open. In v2 this is rule ARC-001.

## 3. The finding that changed the recommendation

A port of v1 to .NET Core with IBM's new `IBMMQDotnetClient` had already been tried, and authentication with Windows credentials did not work at all. That is a limit of IBM's client, not a bug in the port. IBM's 9.4 documentation states:

- **Only managed transport is supported.** The old .NET Framework classes supported managed, unmanaged and bindings modes. The new classes support managed only.
- **Windows security identifiers are not sent.** Domain-level authentication is not supported by the .NET Standard and .NET 6+ libraries. Only the plain logged-in user ID is sent.

v1 has a `remoteConnectionTransport="client"` option (`Configuration/WSConfiguration.cs`). It selects **unmanaged mode**, which runs through the native IBM MQ C client. On Windows that client sends the user's domain identity and SID, and it can load C exits such as the SSPI/Kerberos exit `amqrspin`. The new .NET client has no unmanaged mode, so none of this is possible with it.

The typical symptom is reason code **2035** (`MQRC_NOT_AUTHORIZED`), most of all when the queue manager runs on Windows and expects a domain user such as `user@DOMAIN` but receives only a short user name.

Other differences noted with the new .NET client:

1. `app.config` is not read; IBM uses environment variables instead.
2. Managed exits loaded from `Assembly.GetExecutingAssembly().Location` break in single-file publishing, because that path is empty.
3. Without MQCSP authentication, compatibility mode can cut the user ID and password to 12 characters.

Ways to replace integrated Windows login with that client were all weaker or heavier: password checked by LDAP (`AUTHINFO IDPWLDAP`), TLS client certificates with `CHLAUTH SSLPEERMAP`, `CHLAUTH USERMAP`/`ADDRESSMAP` on trusted networks only, or keeping a Windows-only .NET Framework build for SSPI users.

Sources:

- [Using IBM MQ classes for .NET (9.4)](https://www.ibm.com/support/knowledgecenter/SSFKSJ_9.4.0/develop/q132490_.html)
- [The SSPI channel exit program on Windows](https://www.ibm.com/support/knowledgecenter/SSFKSJ_9.1.0/com.ibm.mq.sec.doc/q011210_.html)
- [User identities in IBM MQ](https://ibm.com/support/knowledgecenter/en/SSFKSJ_latest/secure/q010300_.html)
- [IBM APAR IT28807](https://www.ibm.com/support/pages/apar/IT28807)

## 4. Decision

**Fork completely into a new repository, `mqexplorerplus2`, written in Electron and TypeScript.** MQ access goes through IBM's `ibmmq` Node.js package on top of the **native IBM MQ C client**.

Why this beats the first recommendation once the authentication finding is known:

- The Avalonia path depended on `IBMMQDotnetClient`, which cannot send Windows identities. Its main advantage, reusing the C# code, came with a broken authentication model.
- `ibmmq` calls the C client (`libmqm` / `libmqic`), so v2 behaves like v1's unmanaged mode on every platform: the Windows identity is sent, and C exits such as `amqrspin` can be loaded.
- The C client is supported by IBM on Windows, Linux and macOS.
- The cost of the choice is a full rewrite, including a port of the PCF codec to TypeScript. The specs in [docs/specs](../specs/README.md) were written first, from a full read of the v1 code, to keep that rewrite at parity.

The same table, re-evaluated with the finding:

| Option | Windows identity / SSPI | Code reuse | Verdict |
|---|---|---|---|
| Avalonia + `IBMMQDotnetClient` | ❌ Not supported (managed mode only) | High | Rejected: breaks authentication |
| Avalonia + a native C client wrapper written by us | ✅ | Medium | Rejected: we would maintain our own P/Invoke layer over the MQ C API |
| Keep a .NET Framework build for Windows | ✅ Windows only | High | Rejected: splits the code base and does not solve Linux or macOS |
| **Electron + TypeScript + `ibmmq` (C client)** | ✅ Same as v1 unmanaged mode | Low (rewrite, specs first) | ✅ **Chosen** |
| Web app | Depends on the backend client | Medium | Later, reusing the pure TypeScript packages (ARC-001) |

Main consequences, detailed in [02 Architecture](../specs/02-architecture.md):

- Electron + TypeScript (strict) + electron-vite + React, in a pnpm monorepo.
- One `utilityProcess` MQ worker per connection, so a slow or crashed MQ call never blocks the UI.
- Typed IPC, with MessagePort streaming for message lists.
- The IBM MQ C client is a runtime dependency. It is bundled on Windows and Linux; on macOS the user installs it (§6).

## 5. z/OS identity migration

v1 installs a client-side security exit, `MCASecurityExit`, when a user ID is entered. At `MQXR_SEC_PARMS` it copies that user ID into `MCAUserIdentifier`. It is used to connect to z/OS queue managers: the channel then runs as that RACF user, even though no password is sent. This works only because the z/OS channel trusts the user ID it receives. In practice the user claims an identity without proving it.

The C client cannot load this .NET exit. Options discussed:

1. **User ID and password checked by RACF (recommended).** v2 sends them in MQCSP, with no 12-character limit, so passphrases work. The z/OS team sets an `AUTHINFO` with `AUTHTYPE(IDPWOS)` as `CONNAUTH`, `CHCKCLNT(REQUIRED)` and `ADOPTCTX(YES)`. Protect the password with TLS on the channel.
2. **TLS client certificates mapped to RACF users.** `CHLAUTH TYPE(SSLPEERMAP)` maps the certificate name to a RACF ID. Strongest, but certificates must be issued and distributed.
3. **CHLAUTH user mapping.** `CHLAUTH TYPE(USERMAP) CLNTUSER('winuser') USERSRC(MAP) MCAUSER('RACFID')`, optionally restricted by `ADDRESS`. No client change, since the C client already sends the Windows user. Still trust-based, so only for controlled networks.
4. **Compatibility mode.** A small native C exit, `mqxp_legacy_id`, does exactly what the .NET exit did. It keeps v1's weak security and adds native code to build and sign on three platforms.

Plan adopted (specs §5.5 of [03](../specs/03-connections-and-security.md), CON-070 to CON-080):

1. Ship option 4 as an opt-in, deprecated per-connection setting, "z/OS legacy identity", so existing users are not blocked on day one.
2. Ask z/OS teams for option 1, or option 2 where certificates exist, and document the MQSC setup in the user guide.
3. Remove compatibility mode in a later release (Q-17).

**Update, December 2026:** P-01 showed that option 4 cannot work: IBM's C client sends no user ID when a client security exit is set. It is dropped, and options 1 to 3 remain; see [P-01](../prototypes/P-01-zos-legacy-identity.md).

The original plan was: prototype P-01, in milestone M0, must confirm which MQCD field the C client actually sends as the user ID (`MCAUserIdentifier` or `RemoteUserIdentifier`) before the exit is built.

## 6. Addendum (2026-12-21): bundling the IBM MQ client

Choosing the native C client raised a follow-up question: must every user install IBM MQ before using the app? Findings:

- **Windows and Linux x64:** IBM publishes redistributable packages of the MQ C client, and its MQ licences allow shipping these components inside an application. Entitlement is required on the queue manager side, not for the client. The `ibmmq` npm package already downloads the redistributable client during install on these platforms (switched off with `MQIJS_NOREDIST`). IBM's `genmqpkg` script trims the package; IBM's docs say support covers the full unmodified package, and whether `genmqpkg` output counts is read differently, so it is checked in prototype P-02.
- **macOS:** the only client is IBM's MQ toolkit, which is for development only, not supported in production, and may not be redistributed.

Decision (Q-01): bundle the trimmed redistributable client in the Windows and Linux installers, with its version pinned and updated with each release; keep a setting to use an installed client instead; on macOS the user installs the toolkit. Local (bindings) connections always use the installed queue manager. Points to confirm before relying on it: the Windows identity and the SSPI exit `amqrspin` must work with the bundled client as with a full install (P-02), and whether a redistributable client exists for Linux arm64 (Q-18).

Specs: ARC-021, ARC-024, ARC-025, ARC-041, ARC-044, ARC-045 in [02 Architecture](../specs/02-architecture.md).

Sources:

- [IBM MQ Redistributable Components](https://www.ibm.com/support/knowledgecenter/en/SSFKSJ_9.2.0/com.ibm.mq.pro.doc/q134260_.html)
- [Redistributable clients](https://www.ibm.com/support/knowledgecenter/en/SSFKSJ_8.0.0/com.ibm.mq.ins.doc/q122882_.html)
- [Limitations and other considerations for redistributable clients](https://www.ibm.com/support/knowledgecenter/SSFKSJ_9.1.0/com.ibm.mq.ins.doc/q122883_.htm)
- [IBM Ideas MESNS-I-914 (genmqpkg support)](https://integration-development.ideas.ibm.com/ideas/MESNS-I-914)
- [`ibmmq` on npm](https://www.npmjs.com/package/ibmmq)
- [IBM MQ on macOS (IBM Developer)](https://developer.ibm.com/tutorials/mq-macos-dev/)
