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
- **Windows x64 and Linux x64 bundle the client (ARC-041):** the IBM MQ C redistributable client, version pinned in the repo, complete and unmodified (IBM does not support a subset), shipped in `extraResources`. Our build fetches it and never signs its files; set `MQIJS_NOREDIST` so the `ibmmq` install step does not download its own copy.
- **macOS does not bundle (ARC-044):** the MQ toolkit is not redistributable; the user installs it.
- **Which client each worker loads (ARC-021, ARC-024, ARC-025):** remote connections use the settings choice, else the bundled client, else an installed one; local (bindings) connections always use the installed queue manager. Main resolves this and passes the library path, `MQCLNTCF` and exit paths to each worker; never rely on MQ installation registry entries or `/etc/opt/mqm` for the bundled client.
- **Keep it patched (ARC-045):** bump the pinned client with each IBM fix pack, release a patch for client security fixes, and keep the IBM licence text in the third-party notices.
- If the `ibmmq` version in use depends on a native Node addon, it must be built for Electron's Node ABI: run `electron-builder install-app-deps` (or `@electron/rebuild`) after install, and list the addon in `asarUnpack` so the `.node` file is loadable.
- Resolve the client at startup (ARC-021) before starting any worker. On failure show the "IBM MQ client not found" screen; do not let a worker crash on load.
- Show the detected client version and path in About and in the log (ARC-022).

## electron-builder

- `apps/desktop/scripts/package.mjs` is the configuration; how to use it is in `docs/releasing.md`. It stages a clean app folder, so a new runtime dependency that Vite does not bundle must be added there.
- Try changes to packaging with `scripts/smoke.mjs` on the *installed* app, not only on the unpacked one. No spaces in the Linux install path.
- Targets: NSIS on Windows x64; deb, rpm and AppImage on Linux x64; dmg on macOS arm64 (preview).
- Code signing on Windows and notarisation on macOS (ARC-040). Hardened runtime on macOS; add only the entitlements the MQ client actually needs, found by testing.
- Fuses set at package time (see [security.md](security.md)).
- `files` lists only build output; no sources, tests, specs or `.env` files in the package.
- The app only tells that there is a new version (ARC-042, UI-080). Installing it by itself (electron-updater) may come later; such updates must be signed and served over HTTPS only.

## CI (NFR-040)

On every pull request:

1. `pnpm install --frozen-lockfile`
2. Lint, `tsc -b`, Vitest on Windows, Linux and macOS.
3. Integration tests on Linux against the IBM MQ Developer container (spec 11).
4. Playwright e2e on Linux (under `xvfb-run`).
5. `pnpm audit` (NFR-020).
6. Only for a branch `release/<version>` or when started by hand: package (unsigned) on each OS, and check the bundled client version and a connect from the packaged app (NFR-041). Signing runs only on release builds with protected secrets.
