# Prototype P-02: bundled MQ client on Windows (identity, SSPI, TLS)

Status: **partly done** (2026-12-21): identity and local bindings confirmed; SSPI and TLS still open. Spec: 02 §ARC-041, CON-040, CON-052, Q-16, Q-18.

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
   Record the printed sha256 in `mq-client.json` (done: `98016c09…74f74e5`). Then `pnpm build` and `pnpm --filter @mqx/desktop exec electron .`.
   The badge must say "IBM MQ client: bundled 10.0.1.0".
2. **Logged-on user (CON-040):** connect to a Windows queue manager without a user ID. On the queue manager,
   `DISPLAY CHSTATUS(<channel>) ALL` must show the Windows user, and `DISPLAY CONN(*) WHERE(APPLTAG EQ 'MQ Explorer Plus 2') ALL`
   its SID-based identity, the same as with a full client install. Compare with `MQX_MQ_CLIENT=installed` on a machine
   that has the full client.
3. **SSPI (CON-052):** needs the security exit settings (M1). Until then, test with `amqrspin` from the bundled
   `bin64` / `exits64` folder using a small `ibmmq` script that sets `MQCD.SecurityExit = "amqrspin(SCY_NTLM)"`, and then
   `SCY_KERBEROS`.
4. **TLS:** a channel with `SSLCIPH(ANY_TLS12_OR_HIGHER)` and a key repository; on Windows and on Linux.
5. **Trimming:** check whether IBM supports `genmqpkg` output for redistribution; if not, ship the full package. **Done:** the script says that only the unmodified set is supported, so the full package ships.

## Record

Environment: Windows 11 ARM64 VM (build 26300), QM01 on IBM MQ 9.4.5.0 (x64, under emulation), CONNAUTH
`CHCKCLNT(REQDADM)`, channel `SYSTEM.ADMIN.SVRCONN` with rule `ADDRESS(*) USERSRC(CHANNEL) CHCKCLNT(ASQMGR)`.
Probe: `@mqx/mq-ibm` in x64 Node 24 (the same code as the MQ worker), with the client chosen by `PATH` as the app's
`workerEnvironment` sets it; the loaded `mqm.dll` was read from the process modules on every run.

| Check | Windows bundled 10.0.1.0 | Windows installed 9.4.5 | Linux bundled 10.0.1.0 |
| --- | --- | --- | --- |
| Client detected and loaded | ✅ `resources\mq-client\win32-x64\bin64\mqm.dll` | ✅ `C:\Program Files\IBM\MQ\bin64\mqm.dll` | ✅ |
| Logged-on user, non-admin (`mqxtest`), no user ID | ✅ connected, 57 queues | ✅ connected, 57 queues | n/a |
| Identity seen by QM01 | `mqxtest@desktop-ovsmlm2` | same | n/a |
| Logged-on user, admin (`bertrand`), no password | 2035, MCA user `bertrand` (REQDADM) | same | n/a |
| User ID and password (CONNAUTH) | not run on Windows | not run | ✅ (QM01 from Docker) |
| Local bindings | n/a (client only) | ✅ QM01 and default QM | n/a |
| SSPI NTLM / Kerberos | not run | not run | n/a |
| TLS | not run | not run | not run |

Findings:

1. **Windows on ARM64** has no IBM MQ client; the x64 app and client work under emulation (ARC-046, Q-19).
2. **Least privilege bug, fixed:** the PCF reply queue was opened with `MQOO_INQUIRE`, which made users need `+inq` on
   `SYSTEM.DEFAULT.MODEL.QUEUE` for no reason (AMQ8077W). Now input only (MQO-057). Minimal authorities that worked:
   ```
   setmqaut -m QM01 -t qmgr -p mqxtest +connect +inq +dsp
   setmqaut -m QM01 -t q -n SYSTEM.ADMIN.COMMAND.QUEUE -p mqxtest +put +dsp
   setmqaut -m QM01 -t q -n SYSTEM.DEFAULT.MODEL.QUEUE -p mqxtest +get +dsp
   setmqaut -m QM01 -t q -n ** -p mqxtest +dsp
   setmqaut -m QM01 -t channel -n ** -p mqxtest +dsp
   setmqaut -m QM01 -t listener -n ** -p mqxtest +dsp
   ```
3. Administrators connecting as clients need a password under IBM's default `CHCKCLNT(REQDADM)`, whatever the client.
   Proposal for spec 03: when a client connection without a password fails with 2035, hint that administrators need
   one under that default (CON-071 covers only z/OS).

Still to do: SSPI (needs a channel with `SCYEXIT('amqrspin(SCY_NTLM)')` and a non-admin user), TLS on Windows and
Linux, the `genmqpkg` support question, and a run of the real Electron UI on the VM desktop.
