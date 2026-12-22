# 12 — Roadmap & open questions

## 1. Milestones

| # | Milestone | Content | Exit criteria |
|---|---|---|---|
| M0 | Foundations | Monorepo, Electron shell, CI on 3 OSes, MQ client selection and bundling in dev builds (ARC-021, ARC-024, ARC-025, ARC-041), MQ worker process, connect local/remote with `ibmmq`, PCF codec with unit tests | Connect to the dev container and to a Windows QM with the logged-on user (CON-040). Prototype P-01 (z/OS legacy identity exit) done and its result written into CON-075. Prototype P-02 (bundled client: Windows identity, SSPI, TLS) done and its result written into ARC-041 |
| M1 | Explorer (read) | Queues/Channels/Listeners lists, filters, refresh, auto-refresh, recent connections, settings | Specs 03, 04 (read parts), 09 §1–2 |
| M2 | Messages | Browse, continue, search, cache search, Raw/Hex/XML/JSON viewers, put, delete, forward, CSV export | Spec 05 [P] items |
| M3 | Admin actions | Get/put inhibit, clear (delete/truncate), channel start/stop/reset/resolve, listener start/stop | Spec 04 actions |
| M4 | Dump | Unload/load, validation, ID conversion, golden-file suite | Spec 06, DMP-060 green |
| M5 | Parser | Engine, message list tab, editor with schema | Spec 07, v1 parser tests ported, results compared with the parser code of v1 |
| M6 | Security & migration | TLS, CCDT, security exit, keychain secrets, v1 settings import | CON-050–055, CON-079, SET-020. Not tested on z/OS: no z/OS queue manager is available (decided December 2026) |
| M7 | Release 2.0 | Installers with the bundled MQ client on Windows and Linux and its licence notices (ARC-041, ARC-045), signing/notarisation, user docs incl. "Connecting to z/OS" (CON-070), release notes that say z/OS is not tested and that v1's login without a password is gone | All [P] requirements pass |
| Later | Improvements | Message properties tab, column chooser, list CSV export, hex search, copy-forward, byte parser, auto-update, translations | [N] items not in M0–M7 |

## 2. Open questions

| ID | Question | Notes / proposal |
|---|---|---|
| Q-01 | ~~May the IBM MQ redistributable client be bundled in our installers?~~ **Decided:** yes on Windows x64 and Linux x64. IBM's MQ licences allow redistributing the client components; entitlement is on the queue manager side | See ARC-041 to ARC-045. Remaining checks in prototype P-02 (identity, SSPI, TLS, support status of `genmqpkg` output) |
| Q-02 | Minimum IBM MQ C client version for `ibmmq` and for the features used (MQCSP, JSON CCDT, PEM key stores)? | Proposal: 9.2 minimum, 9.3+ recommended |
| Q-03 | ~~Do we ship a C security exit that reproduces v1 `MCASecurityExit`?~~ **Decided:** yes, as an opt-in, deprecated "z/OS legacy identity" mode, while RACF CONNAUTH, certificates or CHLAUTH mapping are the documented targets | **Changed, December 2026: no.** P-01 showed that such an exit cannot work with IBM's C client. Options A, B and C of spec 03 §5.5 replace it |
| Q-17 | Target release for removing compatibility mode | No longer applies: compatibility mode is dropped (Q-03) |
| Q-04 | Licence of v2 | v1 repo has an MIT `LICENSE` and an `EULA.rtf` referenced in file headers. Proposal: MIT, one licence file, update headers |
| Q-05 | Code signing certificates (Windows, Apple Developer ID) | Needed for M7 |
| Q-06 | Opt-in crash reporting? | Proposal: none in 2.0 |
| Q-07 | React component library | Candidates: Fluent UI, Mantine, Radix + own styles. Needs: data grid, tree, tabs, dialogs, dark mode |
| Q-08 | Keep the unused "Multi-Thread" browse toggle? | Proposal: drop (MSG-029) |
| Q-09 | CSV export with nothing selected: all shown messages or disabled? | v1: selected only. **Built as proposed in M2**: selected, or all shown when none selected, with the count in the dialog |
| Q-10 | Double-byte EBCDIC (930, 939, 1390, …) support | Proposal: later, on demand |
| Q-11 | Allow priority 0 in the put dialog? | MQ allows 0–9; v1 settings allow 0, dialog 1–9. **Built as proposed in M2**: 0–9 |
| Q-12 | `dmpmqmsg` property records in dump files | **Answered (M4):** `dmpmqmsg` 10.0.1 writes properties as an MQRFH2 header in the body, not as records; v2 does the same (DMP-037) |
| Q-13 | Byte-level parser for binary/EBCDIC records | Proposal: after 2.0 |
| Q-14 | Languages besides English | Proposal: French after 2.0 |
| Q-15 | Product name and IBM trademark use | "MQ Explorer Plus 2"; avoid implying IBM endorsement; v1 was "MQ Explorer Plus for Websphere" |
| Q-16 | macOS: is the IBM MQ client for macOS (toolkit) usable and redistributable for end users, on arm64? | **Partly answered:** not redistributable, and IBM supports it for development only, so macOS is "bring your own toolkit" (ARC-044). Remaining: is macOS offered in 2.0 as a supported platform, or as a preview with that caveat? |
| Q-18 | Linux arm64: does IBM publish a redistributable C client for it, and do we ship a Linux arm64 build? | If there is none, Linux arm64 needs an installed client or is left out of 2.0 |
| Q-19 | Windows on ARM64: is there an MQ client, and how does the app run there? | **Answered by P-02:** IBM has no ARM64 Windows client; the x64 app and client run under emulation (ARC-046). Revisit if IBM publishes an ARM64 client |

## 3. v1 behaviours deliberately not kept

| v1 behaviour | Reason | Spec |
|---|---|---|
| .NET security exit asserting `MCAUserIdentifier` | C client cannot load .NET exits; replaced by an opt-in, deprecated C exit and documented RACF/CHLAUTH options | CON-042, 03 §5.5 |
| Unload stops silently on `MQRC_NOT_CONVERTED` | Silent data loss in the dump | DMP-035 |
| `AID` attribute read as 3 bytes | Bug | 06 §1.3 |
| Dump without descriptors had no message separator, and v1 could not read it back | Bug | DMP-004 |
| Escaped `~"` and `~~` in `S` lines read wrongly | Bug | 06 §1.4 |
| Attribute values not checked before a load | A load could fail halfway on a file called valid | DMP-040 |
| Dump files with CR LF line ends | Rejected by `dmpmqmsg` on Linux | DMP-007 |
| Whole message bodies kept in memory | Memory with big queues | ARC-033 |
| PCF reply queue opened per command | Many temporary queues | MQO-054 |
| Ribbon / custom window chrome | Native look per platform | UI-002 |
| "Multi-Thread" toggle without effect | Unused | MSG-029 |
