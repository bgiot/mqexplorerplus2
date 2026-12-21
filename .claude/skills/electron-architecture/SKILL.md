---
name: electron-architecture
description: Architecture and security rules for the MQ Explorer Plus 2 Electron + TypeScript code. Use before writing, changing or reviewing any code in apps/desktop (main, preload, renderer, mq-worker) or packages/*, before adding an IPC channel, a window, a dependency or a native module, and before touching build, packaging or settings/secrets code. Also use when asked whether a change follows the project's Electron best practices.
---

# Electron architecture for MQ Explorer Plus 2

The specs in `docs/specs/` are the source of truth. This skill turns the parts of them that govern code structure into rules to apply while coding. When a rule here and a spec disagree, the spec wins: say so and propose a spec change instead of silently diverging. Cite requirement IDs (`ARC-014`, `NFR-021`) in code comments, commit messages and reviews where a rule drives a decision.

## Where code goes

| Layer | Path | May import | Must not |
|---|---|---|---|
| Pure domain | `packages/mq-core`, `pcf`, `dump`, `parser`, `codepages` | Each other, small pure libraries | Electron, React, `ibmmq`, Node `fs`/`net` in the core logic (ARC-001). Streams are passed in, not opened. |
| MQ implementation | `packages/mq-ibm` | `mq-core`, `pcf`, `codepages`, `ibmmq` | Electron, React |
| MQ worker | `apps/desktop/src/mq-worker` | `mq-ibm`, shared IPC contract | React, `BrowserWindow`, anything UI |
| Main | `apps/desktop/src/main` | Electron main APIs, shared IPC contract, `mq-core` types | `ibmmq` (MQ calls run only in workers, ARC-010), React |
| Preload | `apps/desktop/src/preload` | `electron` (`contextBridge`, `ipcRenderer`), shared IPC contract | Business logic, Node APIs exposed to the page |
| Renderer | `apps/desktop/src/renderer` | React, UI libraries, `mq-core` **types only**, `window.mqx` | `electron`, Node built-ins, `ibmmq`, direct `ipcRenderer` |

Enforce the table with ESLint `no-restricted-imports` (or `eslint-plugin-boundaries`) and separate `tsconfig` files per layer: the renderer's has `"types": []` plus DOM libs only, so a Node import fails to compile.

Put the logic where it can be unit-tested without Electron: parsing, PCF encoding, dump format, filtering, validation of user input, CCSID mapping. Main, preload and worker are thin adapters around it.

## Non-negotiable rules

1. **Security baseline (ARC-014, NFR-020).** Every `BrowserWindow` uses `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`, `webSecurity: true`. Strict CSP. No remote content. New windows denied, navigation blocked, permission requests denied. Details and code: [references/security.md](references/security.md).
2. **MQ calls only in workers (ARC-010, NFR-005).** One `utilityProcess` per connection, plus a separate one per long job (ARC-011). Never call `ibmmq` from main or the renderer, and never block main on a worker reply without a timeout.
3. **One typed IPC contract (ARC-030).** Every channel is declared once, with zod schemas for request and response, in the shared contract module. Main and worker validate every incoming message against it. No string channel names anywhere else. Details: [references/ipc-and-workers.md](references/ipc-and-workers.md).
4. **Narrow preload API.** The preload exposes `window.mqx` with one function per use case (`connect`, `browse`, `putMessages`...). Never expose `ipcRenderer`, `send`/`invoke` with a free channel argument, or any Node object.
5. **Secrets (ARC-013, NFR-021).** Passwords go renderer → main → worker once, at connect time, and never come back to the renderer. Stored secrets use `safeStorage`. Nothing secret, and no message body, appears in logs, settings, crash data or IPC traces.
6. **Streaming, not buffering (ARC-031, ARC-033, NFR-004, NFR-006).** Browse, dump and bulk operations stream through a `MessagePort` with `progress` / `item` / `done` / `error` events and accept `cancel`. Lists carry summaries; full bodies are fetched on demand.
7. **Cancellation and failure (ARC-012, NFR-010 to NFR-012).** Every long operation takes an `AbortSignal` and checks it between MQ calls. A worker crash becomes a "connection lost" state with Reconnect; the app never crashes. Units of work are committed or rolled back explicitly.
8. **Errors are data (ARC-032).** Errors cross process boundaries as the serialisable `MqError`, never as thrown `Error` objects with prototypes or stack-only meaning.

## TypeScript rules

- `strict: true` plus `noUncheckedIndexedAccess`, `noImplicitOverride`, `noFallthroughCasesInSwitch`, `useUnknownInCatchVariables` (on with strict). No `any`; use `unknown` and narrow.
- Types for IPC payloads are inferred from the zod schemas (`z.infer`), never written twice.
- Model MQ constants as `as const` objects or literal unions, not numeric magic values. Reason codes are looked up by name for messages (`MQRC_NOT_AUTHORIZED (2035)`).
- Binary data (`MsgId`, `CorrelId`, bodies) is `Uint8Array` across boundaries, never `Buffer` in shared types, so the renderer and pure packages stay Node-free.
- Discriminated unions with exhaustive `switch` and a `never` check for events, message formats and connection states.
- Async everywhere at boundaries. No sync IPC (`sendSync`), no sync `fs` in main after startup.

## Workflow when adding a feature

1. Find the requirement IDs in `docs/specs/` for the feature, and the exact MQI/PCF calls in spec 08.
2. Put domain logic and its unit tests (Vitest) in the right `packages/*` first.
3. Add or extend the `mq-core` interface, then implement it in `mq-ibm`.
4. Declare the IPC channel or stream in the contract module, with schemas.
5. Wire the worker handler, the main router and the preload function, in that order.
6. Build the React UI against `window.mqx` only.
7. Add an integration test against the Docker queue manager when MQ behaviour is involved, and a Playwright e2e test for user-visible flows (spec 11).
8. Run the review checklist below.

## Review checklist

Use this when reviewing a change, and before saying a change is done:

- [ ] Imports respect the layer table; no Electron/`ibmmq` in pure packages.
- [ ] New or changed `BrowserWindow` keeps the security `webPreferences`; no CSP loosening; no `shell.openExternal` on an unchecked URL.
- [ ] New IPC is in the contract, validated on receipt, with the sender checked in main.
- [ ] Nothing secret or message content is logged or sent back to the renderer.
- [ ] Long operations stream, can be cancelled, and handle worker death.
- [ ] Errors reach the UI as `MqError` with reason code and context.
- [ ] Unit tests for new pure logic; integration/e2e tests where MQ or UI behaviour changed.
- [ ] Requirement IDs referenced; spec updated if behaviour deliberately differs.

## More detail

- [references/security.md](references/security.md): window, CSP, navigation, permissions, protocol, fuses, secrets.
- [references/ipc-and-workers.md](references/ipc-and-workers.md): contract module, preload, MessagePort streams, utility process supervision, `ibmmq` in the worker.
- [references/build-and-packaging.md](references/build-and-packaging.md): monorepo, electron-vite, native code, electron-builder, signing, CI.
