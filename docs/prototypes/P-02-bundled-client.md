# Prototype P-02: bundled MQ client on Windows (identity, SSPI, TLS)

Status: **to run** (needs a Windows queue manager). Spec: 02 §ARC-041, CON-040, CON-052, Q-16, Q-18.

Linux part already shown: the integration and e2e suites connect to IBM MQ 9.x with the bundled Linux redistributable
client 10.0.1.0 (MQCSP user/password, PCF, error reasons). TLS on Linux is still to do (step 4).

Also shown (2026-12-21): the bundled Linux client 10.0.1.0, from the integration container, connected to a Windows
queue manager (QM01, `MQIA_PLATFORM` 11, CCSID 819) over `SYSTEM.ADMIN.SVRCONN` with CONNAUTH user/password and
listed 57 queues, 11 channels and 5 listeners. That covers PCF replies in a non-UTF-8 CCSID (819). Windows identity,
SSPI and TLS still need the app running on Windows (steps 1 to 4).

## Steps

1. On a Windows x64 machine **without** IBM MQ installed:
   ```bash
   MQIJS_NOREDIST=1 corepack pnpm install
   ```
   ```bash
   node scripts/fetch-mq-client.mjs win32-x64 --trust-new-hash
   ```
   Record the printed sha256 in `mq-client.json` (Q-18). Then `pnpm build` and `pnpm --filter @mqx/desktop exec electron .`.
   The badge must say "IBM MQ client: bundled 10.0.1.0".
2. **Logged-on user (CON-040):** connect to a Windows queue manager without a user ID. On the queue manager,
   `DISPLAY CHSTATUS(<channel>) ALL` must show the Windows user, and `DISPLAY CONN(*) WHERE(APPLTAG EQ 'MQ Explorer Plus') ALL`
   its SID-based identity, the same as with a full client install. Compare with `MQX_MQ_CLIENT=installed` on a machine
   that has the full client.
3. **SSPI (CON-052):** needs the security exit settings (M1). Until then, test with `amqrspin` from the bundled
   `bin64` / `exits64` folder using a small `ibmmq` script that sets `MQCD.SecurityExit = "amqrspin(SCY_NTLM)"`, and then
   `SCY_KERBEROS`.
4. **TLS:** a channel with `SSLCIPH(ANY_TLS12_OR_HIGHER)` and a key repository; on Windows and on Linux.
5. **Trimming:** check whether IBM supports `genmqpkg` output for redistribution; if not, ship the full package.

## Record

| Check | Windows bundled | Windows installed | Linux bundled |
| --- | --- | --- | --- |
| Client detected | | | ✅ |
| Logged-on user / SID | | | n/a |
| SSPI NTLM | | | n/a |
| SSPI Kerberos | | | n/a |
| TLS | | | |

Write the result into ARC-041. If identity or SSPI fails with the bundled client, document it and point those users to
`installed` (ARC-021).
