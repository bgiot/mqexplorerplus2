# 02 — Architecture

## 1. Technology choices

| Concern | Choice | Notes |
|---|---|---|
| Shell | Electron (current stable) | One code base for Windows, Linux, macOS |
| Language | TypeScript, `strict: true`, everywhere | No plain JS sources |
| Build | electron-vite (Vite) | Fast dev loop, separate main/preload/renderer builds |
| UI | React | Specified in spec 10 |
| Grids | Own small virtualised grid with fixed row height (`DataGrid`); TanStack Table + Virtual if column resizing or variable heights need it | Message lists of 10k+ rows must scroll smoothly |
| Text/XML/JSON viewers & editors | Monaco editor | Replaces v1 AvalonEdit-based XML editor (folding, formatting, search) |
| IBM MQ access | IBM `ibmmq` npm package (MQI for Node.js) on top of the **native IBM MQ C client** | See §4: this is what keeps Windows identity behaviour working |
| PCF | Own TypeScript PCF codec (port of v1 `Dotc.MQ.Websphere/PCF`) | `ibmmq` does not ship a PCF message builder |
| Packaging | electron-builder | NSIS/MSI (Windows), deb/rpm/AppImage (Linux), dmg (macOS) |
| Tests | Vitest (unit), Playwright for Electron (end-to-end), real queue manager in Docker for integration (spec 11) |
| Repo layout | pnpm workspaces monorepo | §2 |

## 2. Repository layout

```
mqexplorerplus2/
├─ apps/
│  ├─ cli/                     mqx, the command line (spec 13)
│  └─ desktop/                 Electron app
│     ├─ src/main/             main process: windows, menus, dialogs, settings, IPC router, worker supervision
│     ├─ src/preload/          contextBridge API (typed), no business logic
│     ├─ src/renderer/         React UI
│     └─ src/mq-worker/        utility-process entry: hosts one MQ connection (§3)
├─ packages/
│  ├─ mq-core/                 domain types and interfaces (no Electron, no ibmmq import)
│  ├─ mq-ibm/                  implementation of mq-core on ibmmq + PCF codec
│  ├─ engine/                  what the app and mqx share and needs Node: choosing the MQ client, dump files, CSV export
│  ├─ pcf/                     PCF encoder/decoder (MQCFH, MQCFIN, MQCFST, MQCFIL, MQCFSL, MQCFBS, …)
│  ├─ dump/                    qload/dmpmqmsg format reader & writer (pure, stream based) — spec 06
│  ├─ parser/                  message parser engine + .mpd reader/writer — spec 07
│  └─ codepages/               CCSID ↔ encoding mapping, EBCDIC tables — spec 05 §6
└─ docs/specs/                 these documents
```

Rule **ARC-001 [N]**: `mq-core`, `pcf`, `dump`, `parser` and `codepages` MUST NOT import Electron, React or `ibmmq`. They are pure TypeScript and fully unit-testable. This also keeps a future web/server front end possible.

## 3. Process model

```
┌──────────── Renderer (sandboxed, contextIsolation) ────────────┐
│ React UI. Talks only to window.mqx (preload API).               │
└───────────────▲───────────────────────────────┬────────────────┘
                │ typed IPC (invoke + MessagePort streams)        │
┌───────────────┴──────────── Main process ─────▼────────────────┐
│ Window/menu/dialogs, settings store, secrets (safeStorage),     │
│ connection registry, routes calls to the right MQ worker        │
└───────▲───────────────────────▲─────────────────────▲──────────┘
        │ utilityProcess        │                     │
┌───────┴───────┐     ┌─────────┴─────┐      ┌────────┴──────┐
│ MQ worker #1  │     │ MQ worker #2  │      │ MQ worker #3  │
│ QM1 document  │     │ QM2 document  │      │ dump job on   │
│ connection    │     │ connection    │      │ QM1 (own conn)│
└───────────────┘     └───────────────┘      └───────────────┘
```

- **ARC-010 [N]** Every MQ connection lives in its own Electron `utilityProcess` ("MQ worker"). MQI calls are blocking; isolating them keeps the main process and UI responsive and contains native crashes. `mqx` makes one connection per run, in a process of its own (CLI-004).
- **ARC-011 [P]** Long-running jobs (dump create/load, forward, bulk delete, bulk put from file) open a **separate connection** to the same queue manager, like v1 `IQueue.NewConnection()`, so the explorer tab stays usable meanwhile. For dumps, the second connection lives in the same worker process, and the page runs the job in steps of about 250 ms, so other requests get their turn in between. It keeps the password inside the worker, and a dump never shares a unit of work with another action.
- **ARC-012 [N]** A crashed worker MUST be reported to the user ("connection lost"), the document switches to a disconnected state with a Reconnect action (CON-063). The app itself MUST NOT crash.
- **ARC-013 [N]** The renderer never receives credentials back once entered. Passwords travel renderer → main → worker only at connect time.
- **ARC-014 [N]** Electron security baseline: `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`, strict CSP, no remote content loaded, `setWindowOpenHandler` denies new windows, all IPC inputs validated (zod or equivalent) in main and worker.

## 4. IBM MQ access layer

### 4.1 Why the native C client

v1 could use the IBM .NET client in *unmanaged* mode (native C client underneath). That path sends the logged-on Windows identity (and lets the queue manager use the Windows SID), and can load C security exits such as the SSPI exit `amqrspin`. The newer IBM .NET client for .NET 6+ only supports managed mode and drops domain-level authentication, which is why the .NET Core port failed to authenticate.

The `ibmmq` Node.js package calls the native C client (`libmqm` / `libmqic`), so v2 gets the same behaviour as v1 unmanaged mode on every platform.

- **ARC-020 [C]** v2 MUST use the IBM MQ C client through `ibmmq`. No pure-JS MQ protocol implementation, no MQ REST API dependency.
- **ARC-021 [N]** At startup the app resolves which IBM MQ C client to use for **remote** connections, in this order:
  1. the client chosen in settings, if the user set one (SET-002): "installed client" or a custom path;
  2. the client bundled with the app (Windows x64 and Linux x64, ARC-041);
  3. an installed client: environment `MQ_INSTALLATION_PATH`, then platform defaults (`C:\Program Files\IBM\MQ`, `/opt/mqm`, the macOS toolkit location).

  If none is found (in practice macOS without the toolkit, or a broken custom path), the app opens with a clear "IBM MQ client not found" screen with instructions and a path picker; all connect actions are disabled.
- **ARC-024 [N]** **Local** (bindings) connections always use the installed queue manager installation found by ARC-023, never the bundled client, which has no server libraries. Because each connection runs in its own MQ worker (ARC-010), main tells each worker which client to load when it starts it, so local and remote connections can use different clients in the same session.
- **ARC-025 [N]** Each worker gets the client location, and the configuration the bundled client cannot find by itself, through its environment and start arguments: the library path `ibmmq` loads, `MQCLNTCF` pointing to an app-managed `mqclient.ini` when one is needed, and the exit path used for bundled exits (`amqrspin` from the bundled client on Windows). `MQCCSID` is always 1208: `ibmmq` handles the texts of MQ structures as UTF-8, while the client by default uses the character set of the computer. On Windows the names of these variables are found whatever their capitals: `PATH` is usually called `Path` there. A client that is not installed, and any client on macOS, keeps its data in `IBM/MQ/data` of the home folder and cannot connect when it cannot make or write that folder (2009), for example under `runas`, in a service or in a container. Then it gets another folder that only the user can write, as `MQ_OVERRIDE_DATA_PATH` on Windows and as `HOME` elsewhere, where the client also needs `~/.mqm`: one in the settings folder for the desktop app, a temporary one for `mqx`. An `MQ_OVERRIDE_DATA_PATH` set by the user stays. A bundled client is not a registered MQ installation, so nothing may rely on installation registry entries or `/etc/opt/mqm`.
- **ARC-022 [N]** The About dialog and the log show the detected MQ client version and path (replaces v1 "API version" from `amqmdnet`). The footer of the Start page shows the version as well. A bundled client has it in `mqx-client-version.json`; an installed or custom one is asked with `dspmqver -b -f 2`.
- **ARC-023 [P]** "Local queue manager installed" detection (v1 `LocalMqInstalled`) is done by checking for the server bindings library (`libmqm` server / `mqm.dll` with a local installation). It enables the local open commands (spec 03).

### 4.2 `mq-core` interfaces

The TypeScript interfaces mirror v1 `Dotc.MQ` so behaviour maps one-to-one. Simplified signatures (all async, cancellable with `AbortSignal`, progress via callback):

```ts
interface QueueManagerConnection {
  name: string; uniqueId: string; connectionInfo: string; defaultCcsid: number; platform: number;
  listQueueNames(filter: ObjectNameFilter): Promise<string[]>;
  listChannelNames(filter: ObjectNameFilter): Promise<string[]>;
  listListenerNames(filter: ObjectNameFilter): Promise<string[]>;
  inquireQueue(name: string): Promise<QueueInfo>;
  inquireChannel(name: string): Promise<ChannelInfo>;
  inquireListener(name: string): Promise<ListenerInfo>;
  changeQueue(name: string, change: QueueChange): Promise<void>;      // get/put status, truncate
  emptyQueue(name: string): Promise<EmptyProgress>;                    // deletes for a short while; call until empty
  browse(queue: string, opts: BrowseOptions, signal: AbortSignal, onProgress: (n: number) => void): AsyncIterable<MessageSummary>;
  getMessageBody(queue: string, msgId: Uint8Array): Promise<MessageBody>;
  getMessages(queue: string, count: number, ...): AsyncIterable<MessageSummary>;  // destructive
  deleteMessages(queue: string, msgIds: Uint8Array[], ...): Promise<number>;
  forwardMessages(queue: string, msgIds: Uint8Array[], dest: QueueRef, ...): Promise<number>;
  putMessages(queue: string, msgs: NewMessage[], ...): Promise<number>;
  changeChannel(name, change);   // start, stop, reset, resolve
  changeListener(name, change);  // start, stop
  commit(): Promise<void>; rollback(): Promise<void>; disconnect(): Promise<void>;
}
```

Exact MQI options and PCF commands per call are in spec 08.

## 5. IPC contract

- **ARC-030 [N]** One shared TypeScript module defines every IPC channel: name, request schema, response schema. Main, preload and worker import it; no stringly-typed channels elsewhere.
- **ARC-031 [N]** Request/response calls use `ipcRenderer.invoke`. Browsing uses calls too: the page starts a browse and pulls chunks of at most 1 000 messages, each ending after about 250 ms, so the page sets the pace and cancelling is just not asking for more. Put, delete, forward and CSV export work the same way, in chunks of at most 200 messages; each forward call is one unit of work. Requests that change messages have no timeout, so their outcome is never guessed. Dumps use a `MessagePort` carrying `progress`, `item`, `done`, `error` events; the renderer can send `cancel`.
- **ARC-032 [N]** Errors cross IPC as a serialisable `MqError { message, reasonCode?, reasonName?, completionCode?, details: Record<string,string> }`. `details` carries context like v1 `Exception.Data` (Queue, Connection, PCFError). See spec 08 §6.
- **ARC-033 [C]** Message lists transfer **summaries** (MQMD fields + first N bytes for preview, default 1 KiB). The full body is fetched on demand when a message is selected or exported. v1 kept every full message in memory.

### 5.1 Renderer structure

- **ARC-034 [N]** Data flows one way. State that outlives a render or runs MQ requests lives in a plain TypeScript class without React (for example `ObjectList`), which components read with `useSyncExternalStore`. Components only render and forward user actions. Filter, sort and threshold rules are pure functions in `mq-core`. Both can be unit tested without a DOM.
- **ARC-035 [N]** Object lists load names first, then details in batches of at most 200 names per request, so the names show at once and Cancel, a newer request or closing the document takes effect after the current batch (NFR-002, NFR-010).

## 6. Packaging & distribution

- **ARC-040 [N]** Signed installers per platform; code signing for Windows and notarisation for macOS. The build signs as soon as the certificates are in the secrets of the repository, or for macOS in the keychain of the Mac that makes the package (`docs/releasing.md`); a package that is not signed is named in the release notes. A signed macOS package must be notarised too, or the build fails. Packages: NSIS for Windows x64; deb, rpm and AppImage for Linux x64; dmg for macOS arm64. On Linux the app is in `/opt/mq-explorer-plus-2`: Chromium's sandbox helper cannot start an app from a path with spaces.
- **ARC-041 [N]** The Windows x64 and Linux x64 installers MUST bundle the **IBM MQ C redistributable client**, so users need no separate MQ install for remote connections:
  - complete and unmodified: IBM's `genmqpkg` script can make a smaller set, but says itself that IBM supports only the unmodified one. Our signing leaves IBM's programs alone;
  - shipped outside the asar (`extraResources`) so the native libraries can be loaded;
  - its version pinned in the repository, and installed by our build rather than by the `ibmmq` install step (`MQIJS_NOREDIST` set in CI and development).
- **ARC-044 [N]** The macOS installer does **not** bundle a client: IBM's macOS toolkit is for development only and may not be redistributed. On macOS the user installs the toolkit and the app finds it through ARC-021.
- **ARC-046 [N]** Windows on ARM64: IBM ships no ARM64 Windows client, and an ARM64 process cannot load the x64 `mqm.dll`. The Windows build is x64 only; on Windows on ARM64 it runs under x64 emulation, with the bundled x64 client or an installed (x64) MQ. This works on Windows 11 ARM64.
- **ARC-047 [N]** Every package has `mqx` (spec 13), with the same version as the app. There is no separate download.
  - `resources/bin` has just the command, `resources/cli` the program. It uses the MQ client of the app in `resources/mq-client`.
  - It runs on its own Node.js, the file of nodejs.org pinned in `node-runtime.json` (on macOS signed again with the app), because the fuses of the app keep Electron from running as Node.js. Only the program `node` and its licence are in the package.
  - The Windows installer adds `resources/bin` to the `PATH`: of the user, or of the computer when installed for all users. Uninstalling removes it. The rest of the `PATH` stays as it was, whatever its length.
  - The `.deb` and `.rpm` have the link `/usr/bin/mqx`. The `.AppImage` cannot install a command, and on macOS the user makes a link (user guide).
- **ARC-045 [N]** Bundled client maintenance: each app release ships the latest fix pack of the pinned IBM MQ client line; a security fix in the client (TLS/GSKit included) triggers an app patch release. CI checks that the packaged client version matches the pinned one, and the installer's third-party notices include the IBM licence terms. ARC-022 shows whether the active client is bundled, installed or custom.

Bundling references: [IBM MQ Redistributable Components](https://www.ibm.com/support/knowledgecenter/en/SSFKSJ_9.2.0/com.ibm.mq.pro.doc/q134260_.html), [Limitations and other considerations for redistributable clients](https://www.ibm.com/support/knowledgecenter/SSFKSJ_9.1.0/com.ibm.mq.ins.doc/q122883_.htm), [`ibmmq` on npm](https://www.npmjs.com/package/ibmmq).

- **ARC-042 [N]** The app tells when there is a new version (UI-080). It installs nothing by itself; that MAY be added later with electron-updater, once the Windows packages are signed.
  - It reads `versions.json` of the website (NFR-042): `{ "versions": ["1.0.0", …] }`, all published versions in any order. Not the API of GitHub: that allows 60 requests per hour for each IP address, which the computers of a company share.
  - At start and while the app stays open, at most once a day, unless the setting is off (spec 09), and whenever the user asks. Main reads the file with Electron's `net`, so through the proxy of the system, after the window is there. Without an answer it says nothing and tries again an hour later; the log has the reason once, not every hour.
  - The request has no cookies and no version number, and says nothing about the user.
  - A version has the form `1.2.3`, or `1.2.3-rc.4` for a pre-release; anything else in the file is ignored. The addresses of the release page and of the installers are made in main from a version of this form, so the file cannot lead to another site.
  - `mqx` never looks for a new version: its output is for scripts.
- **ARC-043 [N]** Logs, settings and parser files live in the per-user app data folder (spec 09).
