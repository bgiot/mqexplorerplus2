# 11 — Non-functional requirements

## 1. Performance

| ID | Requirement |
|---|---|
| NFR-001 | Cold start to usable Start page ≤ 3 s on a mid-range laptop |
| NFR-002 | Queue list of 5 000 queues: names listed ≤ 2 s after connect on a LAN; details fill in progressively, and reading them can be cancelled (UI-030) |
| NFR-003 | Browsing 500 messages of 10 KiB on a LAN ≤ 2 s; grid stays responsive (virtualised) with 50 000 rows |
| NFR-004 | Unload/load throughput ≥ 1 000 msg/s for 1 KiB messages on a LAN; memory stays flat (streamed, no full-queue buffering) |
| NFR-005 | The UI thread never waits on an MQ call (ARC-010) |
| NFR-006 | Memory: a message list keeps summaries only (ARC-033); bodies are cached LRU (default 50 MiB per document) |

## 2. Reliability

- **NFR-010** Cancellation of any long operation takes effect within 1 s (between two MQ calls).
- **NFR-011** Transactions used by forward, unload (remove) and load are committed or rolled back explicitly; closing a document mid-operation rolls back the open unit of work and says so.
- **NFR-012** No data loss on crash: a crashed worker during a syncpoint operation leaves MQ to back out the uncommitted unit of work; the UI explains this.

## 3. Security

- **NFR-020** Electron baseline of ARC-014; dependency audit (`pnpm audit`) in CI; Electron kept on a supported major version.
- **NFR-021** No credentials in logs, settings, crash reports or IPC traces. Message bodies are never logged.
- **NFR-022** No telemetry. Crash reporting, if added, is opt-in. The list of versions (ARC-042) is all that the app gets from the internet by itself, and a setting turns that off.

## 4. Logging

- **NFR-030 [P]** Daily log files (spec 09), default level Info, includes the OS user, timestamp, level, message and exception stack (v1 NLog layout `date::identity::LEVEL::message`).
- **NFR-031** Every MQ error is logged with reason code, operation, queue manager and object name.
- **NFR-032** Help menu item "Open log folder" **[N]**.

## 5. Testing

| Level | Scope | Tooling |
|---|---|---|
| Unit | `pcf`, `dump`, `parser`, `codepages`, filters, validators, recent-connection logic | Vitest, ≥ 90 % line coverage for these packages |
| Golden files | Dump read/write vs v1 and `dmpmqmsg` output (DMP-060); parser results vs v1 tests (port `ParserTests.cs`) | Vitest |
| Integration | `mq-ibm` against a real queue manager: IBM MQ Advanced for Developers container (`icr.io/ibm-messaging/mq`), with queues, channels, listeners, CONNAUTH and TLS configured by MQSC script | Vitest + Docker, Linux CI |
| End-to-end | Main user flows (connect, browse, search, put, delete, forward, unload/load, channel stop/start) | Playwright for Electron, against the container |
| Manual | Windows identity (CON-040) and SSPI exit (CON-052) against a Windows queue manager, with the bundled client and with an installed client; z/OS connections with RACF password check (option A) when a z/OS queue manager is available, checking `MCAUSER` in channel status | Checklist per release |

- **NFR-040** CI builds and tests on Windows and Linux for every pull request, except when only documents change; macOS, a preview, is checked on a Mac before each push, because GitHub often has no runner for it; integration and e2e tests on Linux, using the bundled client.
- **NFR-041** CI makes installers only for a pull request that prepares a release (branch `release/<version>`) or when started by hand, to save time; a release always makes its own. Merging such a pull request tags it and starts the release; the draft is published by hand. The installers of a platform are made only after its own checks and the tests against IBM MQ have passed; a release needs all tests on Windows and Linux. The macOS installer is made on a Mac and added to the draft by hand. Packaging CI checks that the Windows and Linux installers contain the pinned bundled client version and that the app starts and connects with it from the installed location (ARC-041, ARC-045). It does the same with the installed `mqx`, and on Windows checks that the command is in the `PATH` after installing and gone after uninstalling (ARC-047).
- **NFR-042** The website is made from the user guide, so the guides exist once. CI builds it for each pull request that changes it. It goes online when a release is published, so it describes the version people can download. It then also has the list of published versions, `versions.json`, for the app (ARC-042).

## 6. Internationalisation

- **NFR-050** UI text in English for 1.0, all strings in resource files so translations can be added.
- **NFR-051** Dates and numbers shown in the OS locale; files (CSV, dump) always use the invariant formats defined in specs 05 and 06.

## 7. Compatibility

- **NFR-060** IBM MQ queue managers 9.0+ on distributed platforms; z/OS queue managers for the operations v1 supports (MQO-051/052).
- **NFR-061** Bundled client: the pinned IBM MQ C redistributable client (ARC-041, ARC-045). Installed or custom client: 9.2+ (needed for `ibmmq`).
