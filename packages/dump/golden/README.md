# Golden dump files (DMP-060)

- `messages.json`: the messages given to the v1 writer. Bytes are hex.
- `v1/`: written by the code of MQ Explorer Plus v1. The letters in `options-<letters>.qdump` are the options that are on: `i` message index, `d` descriptor, `c` ASCII column, `a` ASCII file, `e` IDs from EBCDIC (CCSID 500) to ASCII. To make them again: `v1-harness/generate.sh`. Line ends are LF here; v1 on Windows writes CR LF.
- `dmpmqmsg/`: written by `dmpmqmsg` 10.0.1 (`-d` followed by nothing, `A`, `ap`, `t`, `ci`, `N`, `w10`) from one queue with six messages.
