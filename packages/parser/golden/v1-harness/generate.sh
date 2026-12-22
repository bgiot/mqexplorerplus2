#!/bin/sh
# Rebuilds ../v1-results.json with the parser of MQ Explorer Plus v1 itself. Needs a .NET SDK (8 or later), a checkout
# of v1 and an empty folder to build in:
#   ./generate.sh /path/to/mqexplorerplus /path/to/empty-folder
set -eu
here=$(cd "$(dirname "$0")" && pwd)
parser=$1/src/Dotc.MQExplorerPlus.Core/Models/Parser
work=$2
cp "$here/Program.cs" "$here/harness.csproj" "$work"
mkdir -p "$work/v1"
cp "$parser"/*.cs "$parser"/Configuration/*.cs "$work/v1"
dotnet run --project "$work" -- "$here/../cases.json" "$here/../v1-results.json"
