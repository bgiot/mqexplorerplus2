# Development

## Prerequisites

- Node.js 24 and corepack. Run `corepack enable pnpm` once, or write `corepack pnpm` wherever this page says `pnpm`. pnpm version comes from `package.json`.
- Docker, for integration and end-to-end tests against IBM MQ.
- For running the app against MQ on your own machine:
  - **Windows x64, Linux x64:** `pnpm fetch:mq-client` downloads IBM's redistributable MQ client pinned in `mq-client.json`
    (hash checked) into `apps/desktop/resources/mq-client/<platform>`. It is gitignored. By running it you accept the
    IBM licence shipped in the package (`lap/licenses`).
  - **macOS:** IBM has no redistributable client. Install the IBM MQ toolkit for Mac in `/opt/mqm`.
  - Override the choice with `MQX_MQ_CLIENT=installed` or `MQX_MQ_CLIENT=<folder>` (or in the settings).

```bash
MQIJS_NOREDIST=1 corepack pnpm install
```

`MQIJS_NOREDIST=1` stops the `ibmmq` package from downloading its own copy of the client: we pin and fetch it ourselves (ARC-024).

## Everyday commands

| Command | What it does |
| --- | --- |
| `pnpm dev` | Starts the Electron app with hot reload |
| `pnpm debug` | The same, with source maps and open debugger ports: see [Debugging](#debugging) |
| `pnpm build` | Builds main, preload, worker and renderer into `apps/desktop/out`, and `mqx` into `apps/cli/out` |
| `node apps/cli/out/mqx.js --help` | Runs the command line after a build (spec 13) |
| `pnpm lint` / `pnpm typecheck` | ESLint (layer import rules, ARC-001) and TypeScript on every package |
| `pnpm test` | Unit tests (Vitest) |
| `node scripts/fetch-node.mjs` | Fetches the Node.js that packages use for `mqx`; `package.mjs` does it when needed |
| `pnpm --filter @mqx/desktop test:e2e` | Playwright tests of the built app; MQ tests are skipped unless `MQX_E2E_HOST` is set. The app runs invisibly and does not take the focus; set `MQX_E2E_SHOW=1` to watch it. On Linux in CI it is shown: an invisible window is very slow there |
| `pnpm run check` | All of the above: lint, types, unit tests, build and Playwright tests |

CI checks Windows and Linux only. Run `pnpm run check` on a Mac before you push, best with `MQX_E2E_HOST` and
`MQX_E2E_ADMIN_PASSWORD` set, so that the MQ tests run too.

## Debugging

In VS Code, open the repository folder and press F5 with **Debug app** selected. It runs `pnpm debug` and attaches to the
three parts of the app. Stopping the debugger ends the app.

| Part | Port | Code |
| --- | --- | --- |
| Main process | 9229 | `apps/desktop/src/main` |
| User interface | 9222 | `apps/desktop/src/renderer` |
| MQ worker | 9230 | `apps/desktop/src/mq-worker` and `packages` |

- The MQ worker starts with a connection, so its breakpoints stay grey until you open a queue manager. Only the first of
  several open connections can be debugged.
- Changes to the user interface show at once. After a change to the main process, the worker or a package, stop and press F5 again.
- While a breakpoint holds the MQ worker, requests time out as they would with a slow queue manager.
- **Unit tests in this file** debugs the test file that is open.
- `pnpm debug` also works without VS Code: attach any debugger to the ports, or open `chrome://inspect`.
- The ports accept connections from this computer only. A packaged app never opens the port of the worker.

## Tests against IBM MQ (Docker)

`docker/integration/compose.yaml` runs IBM MQ Advanced for Developers (queue manager `QM1`, `LICENSE=accept`: running it
means accepting that licence) and a test container with the Linux redistributable client.

```bash
docker compose -f docker/integration/compose.yaml up --build --abort-on-container-exit --exit-code-from tests mq tests
```

End-to-end tests of the real Electron app, driven by Playwright under Xvfb, connecting through an MQ worker:

```bash
docker compose -f docker/integration/compose.yaml --profile e2e up --build --abort-on-container-exit --exit-code-from e2e mq e2e
```

Screenshots land in `apps/desktop/test-results`. On Apple silicon both containers run under amd64 emulation and the
first start of MQ takes a few minutes.

To use the container from the app on your machine, start only `mq` and connect to `localhost:1414`, channel
`DEV.ADMIN.SVRCONN`, user `admin`, password `passw0rd-admin` (or `MQX_IT_ADMIN_PASSWORD`).

The image of the queue manager (`Dockerfile.mq`) also has two TLS channels, `MQX.TLS` (user and password) and `MQX.MTLS`
(client certificate, label `client`), and test keys in `/mqx-tls` (password `mqx-test`). To run the TLS tests outside the
containers, copy that folder out with `docker cp` and point `MQX_IT_TLS_DIR` (integration) or `MQX_E2E_TLS_DIR`
(end-to-end) at it; without it they are skipped.

## Packaging

See [releasing.md](releasing.md).

## Layout

| Path | Contents |
| --- | --- |
| `packages/codepages` | CCSID to code page mapping and decoding (pure) |
| `packages/pcf` | PCF encoder/decoder and response tracking (pure) |
| `packages/mq-core` | Connection types, filters, errors (pure) |
| `packages/engine` | What the app and `mqx` share and needs Node: choosing the MQ client, dump files, CSV export |
| `packages/mq-ibm` | MQI and PCF over the `ibmmq` package; runs only in the MQ worker and in `mqx` |
| `apps/cli` | `mqx`, the command line: checks a command, then runs it in a second process with the right MQ client |
| `apps/desktop/src/main` | Electron main: windows, security, IPC, client detection, worker supervision |
| `apps/desktop/src/mq-worker` | Utility process, one per connection (ARC-010) |
| `website` | The website, with the pages of `docs/user-guide` |
| `apps/desktop/src/preload` | The `window.mqx` bridge |
| `apps/desktop/src/renderer` | React UI |
| `native/mqxp-legacy-id` | Test of a security exit that sends the user ID as v1 did. IBM's C client does not allow it (spec 03, section 5.5); not part of the app |

To see how the app tells about a new version (ARC-042), let it read another list: set `MQX_VERSIONS_URL` to the address of a file with
`{"versions": ["9.9.9"]}`. By itself it looks only once a day; *Check for Updates…* in the menu always does.

Architecture rules are in `.claude/skills/electron-architecture` and `docs/specs/02-architecture.md`.
