# Prototype P-01: z/OS legacy identity exit

Status: **to run** (needs a z/OS queue manager, so it can't run in CI). Spec: 03 §5.5, CON-075 to CON-080, Q-03.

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

| Target | Mode | Password | SEC_PARMS seen | MCAUSER | Result |
| --- | --- | --- | --- | --- | --- |
| z/OS | MCA | no | | | |
| z/OS | REMOTE | no | | | |
| z/OS | BOTH | no | | | |
| z/OS | BOTH | yes | | | |
| Distributed | BOTH | no | | | |

Then write the answer into CON-075 (which field), close Q-03's remaining unknown, and decide whether the exit ships as is
(CON-076).
