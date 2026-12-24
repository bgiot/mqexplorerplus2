# 12 — Differences from v1

Behaviour of v1 that v2 leaves out or changes on purpose.

| v1 behaviour | Reason | Spec |
|---|---|---|
| .NET security exit asserting `MCAUserIdentifier` | C client cannot load .NET exits; replaced by documented RACF, certificate and CHLAUTH options | CON-042, 03 §5.5 |
| Unload stops silently on `MQRC_NOT_CONVERTED` | Silent data loss in the dump | DMP-035 |
| `AID` attribute read as 3 bytes | Bug | 06 §1.3 |
| Dump without descriptors had no message separator, and v1 could not read it back | Bug | DMP-004 |
| Escaped `~"` and `~~` in `S` lines read wrongly | Bug | 06 §1.4 |
| Attribute values not checked before a load | A load could fail halfway on a file called valid | DMP-040 |
| Dump files with CR LF line ends | Rejected by `dmpmqmsg` on Linux | DMP-007 |
| Whole message bodies kept in memory | Memory with big queues | ARC-033 |
| PCF reply queue opened per command | Many temporary queues | MQO-054 |
| Ribbon / custom window chrome | Native look per platform | UI-002 |
| "Multi-Thread" toggle without effect | Unused | MSG-029 |
