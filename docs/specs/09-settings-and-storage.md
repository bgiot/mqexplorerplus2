# 09 — Settings & storage

## 1. User settings

Settings dialog (Edit → Settings…) **[P]**:

| Setting | Default | Validation | Used by |
|---|---|---|---|
| Browse limit | 500 | required, ≥ 0 (v1). v2: ≥ 1 **[C]** | MSG-020 |
| Auto refresh interval (s) | 15 | required, ≥ 0 (v1). v2: ≥ 1 **[C]** | EXP-010 |
| Put priority | 5 | required, 0–9, the same as in the put dialog | MSG-063 |
| Default port | 1414 | required, ≥ 0 (v1). v2: 1–65535 **[C]** | CON-010 |
| Default channel | `SYSTEM.ADMIN.SVRCONN` | required. v2 adds max 20 chars **[C]** | CON-010 |
| Queue depth warning threshold | `80%` | required; `^\d+$` or `^\d{1,2}%$` or `^100%$` ("Can be expressed in absolute value or percentage") | EXP-030 |
| Max recent connections | 10 | required, 1–20 ("Number of items shown in the recent connections list") | CON-031 |
| Connection timeout (s) **[N]** | 60 | required, 5–600 | CON-053 |
| Avoid PCF commands for queues | off | applies to new connections | MQO-021 |
| EBCDIC code page | `CP500` | required; a supported EBCDIC code page | MSG-051, DMP-050 |
| Look for new versions **[N]** | on | | ARC-042 |
| Also tell me about pre-releases **[N]** | on while the installed version is a pre-release, otherwise off | kept only once the user changes it | UI-080 |

- **SET-000 [C]** v1 shows the settings as a property grid with descriptions. v2 uses a regular form with the same descriptions as help text.

- **SET-001 [P]** "Save" writes the settings and applies them immediately to open documents (threshold, refresh interval). Save failure shows "Failed to save settings."
- **SET-002 [N]** Advanced settings: MQ client for remote connections, one of bundled (default where available), installed, or a custom path (ARC-021), `avoidPCFWhenPossible` (MQO-021), message body size warning (MSG-035), log level, theme (light/dark/system), and the columns of the message lists, chosen from a list itself (MSG-011).

- **SET-003 [N]** A setting appears in the dialog together with the feature that uses it. `avoidPCFWhenPossible` is shown as "Avoid PCF commands for queues". The log level is not a setting.
- **SET-004 [N]** A custom MQ client folder is accepted only when picked in the native folder dialog, because the app loads native libraries from it (ARC-014).

## 2. Storage locations

| Data | v1 | v2 |
|---|---|---|
| Settings, recent connections, last parser definition per queue (PRS-022) | `%LOCALAPPDATA%\MQ Explorer Plus\MQExplorerPlus.settings` (XML) | `<userData>/settings.json` |
| Secrets | not stored | OS keychain via `safeStorage`, `<userData>/secrets.bin` (encrypted blobs only) |
| Logs | `%LOCALAPPDATA%\Dot Consulting\MQ Explorer Plus\Logs\<date>.log` (NLog, Info+) | `<userData>/logs/<date>.log` |
| When the app last looked for a new version, the newer ones it found, and the one to skip (UI-080) | not stored | `<userData>/settings.json` |
| Window state | not stored | `<userData>/window-state.json` |

`<userData>` = Electron `app.getPath('userData')` (Windows `%APPDATA%\MQ Explorer Plus 2`, macOS `~/Library/Application Support/MQ Explorer Plus 2`, Linux `~/.config/MQ Explorer Plus 2`).

- **SET-010 [N]** `settings.json` has a `schemaVersion`; the app migrates older versions on load and keeps a backup of the previous file.
- **SET-011 [N]** Writes are atomic (write temp file, then rename).
- **SET-012 [N]** A corrupt settings file is renamed to `settings.corrupt-<timestamp>.json` and defaults are used; the user is told. The saved passwords stay until the next start, so that they are still there when the user puts the old file back.

## 3. Import from v1 [N]

- **SET-020 [N]** If the v1 file exists, offer to import it (settings and recent connections) until the user imports or declines. File → Import Settings of MQ Explorer Plus 1… imports a chosen file at any time, for example one copied from another computer. Values that v2 does not accept are left out and listed. Connections of v2 stay on top of the imported ones. v1's file is only read.
- **SET-021 [N]** v1 XML layout to map:

```xml
<mqexplorerplus>
  <general autoRefreshInterval="15" ebcdicCodePage="CP500" />
  <messages browseLimit="500" putPriority="5" />
  <queues depthWarningThreshold="80%" />
  <connection port="1414" channel="SYSTEM.ADMIN.SVRCONN" maxRecentList="10">
    <recentList>
      <localManager  manager="QM1" filter="APP." />
      <localManager  manager="QM1" queues="Q1,Q2" />
      <localQueue    manager="QM1" queue="Q1" />
      <remoteManager manager="QM2" host="h" port="1414" channel="C" userid="u" filter="" />
      <remoteQueue   manager="QM2" host="h" port="1414" channel="C" userid="u" queue="Q1" />
    </recentList>
  </connection>
</mqexplorerplus>
```

(`queues` is a comma-separated static queue list; `filter` the name prefix.)

## 4. Recent connection record (v2)

```ts
type RecentConnection = {
  id: string;                     // uuid
  kind: 'localManager' | 'remoteManager' | 'localQueue' | 'remoteQueue';
  queueManager: string;
  filter?: { prefix?: string; queues?: string[] };
  host?: string; port?: number; channel?: string; userId?: string;   // no host, port, channel with a CCDT
  queue?: string;
  tls?: TlsOptions; ccdtUrl?: string; securityExit?: ExitOptions;   // [N], never a password
  lastUsed: string;               // ISO date
};
```
