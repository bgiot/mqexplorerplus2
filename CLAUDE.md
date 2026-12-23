# MQ Explorer Plus 2

Cross-platform IBM MQ explorer in Electron and TypeScript. It replaces MQ Explorer Plus 1 ("v1", `bgiot/mqexplorerplus`, .NET and
WPF), which is only read, never changed.

This repository is public: no passwords, host names, email addresses or other personal details in files, commits or pull requests.

## Where things are

- `docs/specs/`: the source of truth. Code, tests and commits refer to its requirement IDs. When behaviour changes, change the spec
  in the same pull request.
- `docs/specs/12-roadmap-and-open-questions.md`: milestones, decisions, open questions, and v1 behaviour left out on purpose.
- `docs/development.md`: set-up, commands, debugging, the local test queue manager, layout of the code.
- `docs/releasing.md`: packaging, signing and the steps of a release.
- `.claude/skills/electron-architecture`: read it before changing code in `apps/desktop` or `packages`.

## Working rules

- Commit, push, tag and publish only when the owner asks. Work on a branch and merge through a pull request; the owner merges.
- CI covers Windows and Linux only. Before every push, run `pnpm run check` on the Mac, with the tests against the local queue
  manager:
  ```bash
  docker compose -p mqx-local -f docker/integration/compose.yaml up -d --build --wait mq
  ```
  ```bash
  MQX_E2E_HOST=localhost MQX_E2E_ADMIN_PASSWORD=passw0rd-admin pnpm run check
  ```
  Without those variables the MQ tests are skipped. Set `MQX_E2E_TLS_DIR` too for the TLS tests (`docs/development.md`).
- After a change to `packages/mq-ibm` or the MQ worker, also run the integration tests:
  ```bash
  MQX_IT_HOST=localhost MQX_IT_ADMIN_PASSWORD=passw0rd-admin DYLD_LIBRARY_PATH=/opt/mqm/lib64 pnpm test:integration
  ```
- Tests must not depend on one computer: the queue manager in CI has another CCSID and host name, and Linux has other fonts.
- Tests run invisibly and do not take the focus. For a change to the user interface, show the owner a screenshot.
- Ask before adding an npm package or downloading anything else.
- Do not watch or poll CI; look at it when asked.
- A published release is never changed: a fix goes into the next version.

## Decisions about the user interface

- Icons always come with text. An open lock and Start are green, a closed lock and Stop are red, in menus too; the status "Stopped"
  stays grey.
- The `#` column can be sorted, as in v1.
- The tab of a queue manager has no header; its details are in the footer. Tooltips there have only a title, plus the full text when
  it is cut off.
- **Last update** is the first part of the footer, at the same place in every tab.
- Progress is a thin line under the column headers, and nothing may move when it appears. A title bar with progress was considered
  and not chosen.

## State (December 2026)

1.0.0-beta.3 is published. macOS is a preview, for Apple silicon only.

Left before 1.0.0:

- Try by hand on Windows: TLS connections, the import of v1 settings.
- Try by hand on Linux: the `.rpm` and `.AppImage` packages.
- Try remembered passwords on macOS and Linux.
- Get certificates for Windows and an Apple Developer ID (Q-05).
- Windows sign-in with SSPI, and TLS on Windows, of prototype P-02.

Ideas, not decided:

- Progress of long work on the icon of the app (Dock, taskbar), and a spinner in the tab that is working.
- The full text in the tooltip of cut-off cells that have an icon.
- No CI for changes to documents only, and a tag made automatically after a release is merged.
- A fixed macOS version if macOS comes back into CI.
- A link to the beta in the README of v1.
