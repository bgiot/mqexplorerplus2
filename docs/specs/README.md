# MQ Explorer Plus 2 — Specifications

MQ Explorer Plus 2 is a cross-platform rewrite of **MQ Explorer Plus** (the .NET 4.8 / WPF tool, `bgiot/mqexplorerplus`) as an **Electron + TypeScript** desktop application for administering and inspecting IBM MQ queue managers.

These specs are the source of truth for the rewrite. They were derived from a full read of the v1 code base (≈33k lines C#, 42 XAML views) so that **v2 reaches feature parity first**, then improves.

## Documents

| # | Document | Content |
|---|----------|---------|
| 01 | [Product overview](01-product-overview.md) | Goals, non-goals, users, platforms, parity strategy |
| 02 | [Architecture](02-architecture.md) | Electron processes, MQ access layer, IPC, packaging |
| 03 | [Connections & security](03-connections-and-security.md) | Local/remote connections, authentication, TLS, recent connections |
| 04 | [Queue manager explorer](04-queue-manager-explorer.md) | Queues, channels, listeners tabs: lists, filters, actions, auto-refresh |
| 05 | [Messages](05-messages.md) | Browse, search, message viewers, delete, forward, CSV export, put |
| 06 | [Dump format (qload)](06-dump-format.md) | Unload/load of queues, exact file format, compatibility rules |
| 07 | [Message parser](07-message-parser.md) | Fixed-width message parser definitions (`.mpd`) and editor |
| 08 | [MQ operations & PCF](08-mq-operations-and-pcf.md) | Exact MQI/PCF calls per feature, error handling |
| 09 | [Settings & storage](09-settings-and-storage.md) | User settings, defaults, file locations, v1 import |
| 10 | [UI / UX](10-ui-ux.md) | Shell layout, documents/tabs, dialogs, shortcuts, confirmations |
| 11 | [Non-functional requirements](11-non-functional.md) | Performance, logging, testing, accessibility, i18n |
| 12 | [Roadmap & open questions](12-roadmap-and-open-questions.md) | Milestones, decisions still to make |

Why the rewrite uses Electron and TypeScript, the options compared and the authentication finding behind it: [ADR-0001](../decisions/0001-platform-and-technology.md).

## Conventions

- Requirements carry an ID: `AREA-NNN` (for example `CON-041`). Tests and issues should reference these IDs.
- **MUST / SHOULD / MAY** follow RFC 2119.
- Each requirement is tagged:
  - **[P]** parity: exists in v1, must behave the same unless stated otherwise.
  - **[C]** changed: exists in v1, behaviour deliberately changed in v2.
  - **[N]** new: not in v1.
- "v1" means the WPF application at commit `6f8117b` (master, 2026-12).
