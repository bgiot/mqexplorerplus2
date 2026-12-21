# Build, native code and packaging (ARC-020 to ARC-023, ARC-040 to ARC-043, NFR-040)

## Monorepo

- pnpm workspaces; packages referenced as `workspace:*`.
- Each package has its own `tsconfig.json` extending a strict base, with TypeScript project references so `tsc -b` checks layer boundaries.
- Pure packages (`mq-core`, `pcf`, `dump`, `parser`, `codepages`) build to ESM, with no Node built-ins in their public API (ARC-001).
- One ESLint config at the root, with the import restrictions from the layer table in `SKILL.md`.
- Vitest at the root with a workspace config; each package keeps its tests next to its code.

## electron-vite

- Three or four build targets: `main`, `preload`, `renderer`, and `mq-worker` as an extra main-side entry (it runs in a `utilityProcess`, so it is a Node bundle).
- The preload is bundled as CommonJS. Sandboxed preloads can only `require` a small set of modules (`electron` renderer APIs, `events`, `timers`, `url`), so everything else must be bundled in or left out.
- Externalise `ibmmq` and its native dependencies in the worker build; never bundle them into the renderer or preload.
- `import.meta.env` / `process.env` values that reach the renderer are build-time constants only, never secrets.

## The IBM MQ client and `ibmmq`

- `ibmmq` loads the IBM MQ C client libraries at run time.
- **Windows x64 and Linux x64 bundle the client (ARC-041):** the IBM MQ C redistributable client, version pinned in the repo, trimmed with `genmqpkg` (client connections, GSKit, IBM's client exits including `amqrspin`; no SDK, samples or 32-bit files), shipped in `extraResources`. Our build fetches and trims it; set `MQIJS_NOREDIST` so the `ibmmq` install step does not download its own copy.
- **macOS does not bundle (ARC-044):** the MQ toolkit is not redistributable; the user installs it.
- **Which client each worker loads (ARC-021, ARC-024, ARC-025):** remote connections use the settings choice, else the bundled client, else an installed one; local (bindings) connections always use the installed queue manager. Main resolves this and passes the library path, `MQCLNTCF` and exit paths to each worker; never rely on MQ installation registry entries or `/etc/opt/mqm` for the bundled client.
- **Keep it patched (ARC-045):** bump the pinned client with each IBM fix pack, release a patch for client security fixes, and keep the IBM licence text in the third-party notices.
- If the `ibmmq` version in use depends on a native Node addon, it must be built for Electron's Node ABI: run `electron-builder install-app-deps` (or `@electron/rebuild`) after install, and list the addon in `asarUnpack` so the `.node` file is loadable.
- Resolve the client at startup (ARC-021) before starting any worker. On failure show the "IBM MQ client not found" screen; do not let a worker crash on load.
- Show the detected client version and path in About and in the log (ARC-022).
- The z/OS compatibility exit `mqxp_legacy_id` (spec 03 §5.5) is a separate native artefact built per platform in CI, signed with the app, and shipped outside the asar (`extraResources`) so the C client can load it by path.

## electron-builder

- Targets: NSIS (and MSI if needed) on Windows, deb/rpm/AppImage on Linux, dmg on macOS (spec 02 §1). Build macOS for arm64 and x64 only if a usable MQ toolkit exists for each (Q-16); Linux arm64 only if a redistributable client exists for it (Q-18).
- Code signing on Windows and notarisation on macOS (ARC-040, Q-05). Hardened runtime on macOS; add only the entitlements the MQ client actually needs, found by testing.
- Fuses set at package time (see [security.md](security.md)).
- `files` lists only build output; no sources, tests, specs or `.env` files in the package.
- Auto-update (electron-updater, GitHub Releases) is post-2.0 (ARC-042). If added, updates must be signed and served over HTTPS only.

## CI (NFR-040)

On every pull request:

1. `pnpm install --frozen-lockfile`
2. Lint, `tsc -b`, Vitest on Windows, Linux and macOS.
3. Integration tests on Linux against the IBM MQ Developer container (spec 11).
4. Playwright e2e on Linux (under `xvfb-run`).
5. `pnpm audit` (NFR-020).
6. Package (unsigned) on each OS to catch packaging breaks early, and check the bundled client version and a connect from the packaged app (NFR-041). Signing runs only on release builds with protected secrets.
