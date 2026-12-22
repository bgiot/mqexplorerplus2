# Prototype P-01: z/OS legacy identity exit

Status: **run against a distributed queue manager; the exit cannot do what v1's did.** Not run against z/OS, but the
cause is in the client, before anything reaches the queue manager. Spec: 03 §5.5, CON-075 to CON-080, Q-03.

## Question

v1 connected to z/OS with the .NET managed client and a security exit (`MCASecurityExit`) that copied the typed user
ID into `MQCD.MCAUserIdentifier`. v2 uses the C client through `ibmmq`. We need to know:

1. Is `MQXR_SEC_PARMS` driven on the client side by the C client, with the MQCSP user ID in `pSecurityParms`?
2. Which MQCD field must the exit set so the channel runs as the typed RACF ID: `MCAUserIdentifier`,
   `RemoteUserIdentifier`, or both?
3. Does the resulting `MCAUSER` in `DISPLAY CHSTATUS` equal the typed ID, as with v1?

## Material

- `native/mqxp-legacy-id/mqxp_legacy_id.c`: draft exit. `SecurityUserData` picks the field: `MCA`, `REMOTE` or `BOTH`;
  `TRACE` prints each call to stderr (never a password).
- `build.sh` (Linux, macOS) or `build.cmd` (Windows, x64 Native Tools prompt), against an MQ client install.
- `p01-connect.mjs`: connects once with the exit and waits so the channel status can be read.

## Steps

1. Build the exit: `./build.sh /opt/mqm` (or `build.cmd`).
2. From the repo root, for each mode `MCA`, `REMOTE`, `BOTH`:

   ```bash
   node native/mqxp-legacy-id/p01-connect.mjs QMZ1 zos.example 1414 MY.SVRCONN RACFID native/mqxp-legacy-id/out/mqxp_legacy_id.so MCA
   ```

   While it waits, ask the z/OS team for `DISPLAY CHSTATUS(MY.SVRCONN) ALL` and note `MCAUSER` and `RAPPLTAG`.
3. Repeat once with `--password` (CON-078: exit plus MQCSP password).
4. Repeat against a distributed queue manager whose channel trusts the client user ID (no `MCAUSER`, `ADOPTCTX(NO)`,
   CHLAUTH allowing it), to compare.

## Record

macOS client 10.0.1 to QM1 10.0.1 (developer container), on a channel that trusts the client's user ID. December 2026.

| Target | Fields set by the exit | Password | SEC_PARMS seen | User ID received by the queue manager | Result |
| --- | --- | --- | --- | --- | --- |
| Distributed | none (no exit), no user ID typed | no | - | the OS user | Works (CON-040) |
| Distributed | `MCAUserIdentifier`, `RemoteUserIdentifier`, `UserIdentifier`, each at INIT, INIT_SEC and SEC_PARMS | no | yes, with the typed user | **blank**; the channel would run as the listener's user | Typed user never arrives |
| Distributed | any | empty, sent in MQCSP | yes | - | 2035; `MQCSP_AUTH_NONE` set by the exit does not help |
| Distributed | any | yes | yes | from MQCSP | Works, and works the same without the exit |
| z/OS | - | - | - | - | Not run: no z/OS queue manager available |

## Answers

1. Yes: `MQXR_SEC_PARMS` is driven on the client side, and has the user ID of the MQCSP.
2. None of them. IBM documents that the client does not send the user ID when a client security exit is in use:
   [Channel security exit programs](https://www.ibm.com/docs/en/SSFKSJ_9.4.0/develop/q028050_.html),
   [user IDs for client connections](https://www.ibm.com/docs/SSFKSJ_9.4.0/secure/q010530_.html).
   The .NET managed client, which v1 used, does send what the exit put in the channel definition.
3. No.

A send exit that rewrites the user ID in the network data could imitate v1, but depends on an undocumented format and
could break with any MQ update. Not recommended. The supported ways are options A, B and C in spec 03 §5.5. Option B's
mechanism (a certificate mapped to a user with `SSLPEERMAP`) and option A's (user ID and password in MQCSP) work in the
integration tests against the distributed queue manager.
