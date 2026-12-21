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

- `ibmmq` loads the IBM MQ C client libraries at run time; the client is installed on the user's machine, not bundled by default (ARC-041, open question Q-01).
- If the `ibmmq` version in use depends on a native Node addon, it must be built for Electron's Node ABI: run `electron-builder install-app-deps` (or `@electron/rebuild`) after install, and list the addon in `asarUnpack` so the `.node` file is loadable.
- Detect the client at startup (ARC-021) before starting any worker, and pass the resolved path to workers through their environment. On failure show the "IBM MQ client not found" screen; do not let a worker crash on load.
- Show the detected client version and path in About and in the log (ARC-022).
- The z/OS compatibility exit `mqxp_legacy_id` (spec 03 §5.5) is a separate native artefact built per platform in CI, signed with the app, and shipped outside the asar (`extraResources`) so the C client can load it by path.

## electron-builder

- Targets: NSIS (and MSI if needed) on Windows, deb/rpm/AppImage on Linux, dmg on macOS (spec 02 §1). Build macOS for arm64 and x64 only if a usable MQ client exists for each (Q-16).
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
6. Package (unsigned) on each OS to catch packaging breaks early. Signing runs only on release builds with protected secrets.
