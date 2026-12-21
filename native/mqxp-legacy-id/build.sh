#!/bin/sh
# Builds the P-01 draft exit on Linux or macOS against an IBM MQ client install (headers in $MQ/inc).
# Usage: ./build.sh [/opt/mqm]   Output: ./out/mqxp_legacy_id(.so|.dylib)
set -eu
MQ="${1:-/opt/mqm}"
mkdir -p out
case "$(uname -s)" in
  Darwin) cc -shared -fPIC -O2 -fvisibility=hidden -I"$MQ/inc" -o out/mqxp_legacy_id.dylib mqxp_legacy_id.c ;;
  *)      cc -shared -fPIC -O2 -fvisibility=hidden -I"$MQ/inc" -o out/mqxp_legacy_id.so mqxp_legacy_id.c ;;
esac
echo "Built $(ls out/*)"
