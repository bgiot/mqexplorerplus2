#!/bin/sh
# Rebuilds ../v1 with the dump writer of MQ Explorer Plus v1 itself. Needs a .NET SDK (8 or later), a checkout of v1
# and an empty folder to build in:
#   ./generate.sh /path/to/mqexplorerplus /path/to/empty-folder
set -eu
here=$(cd "$(dirname "$0")" && pwd)
v1=$1/src
work=$2
cp "$here/Program.cs" "$here/harness.csproj" "$work"
cp "$v1/Dotc.MQ/ExtensionMethods.cs" "$v1/Dotc.MQ/IDump.cs" "$work"
{
  echo 'using System; using System.Globalization; using System.IO; using System.Linq; using System.Text; using IBM.WMQ; using static Dotc.MQ.ExtensionMethods; namespace Dotc.MQ.Websphere {'
  sed -n '/internal sealed class DumpWriter/,$p' "$v1/Dotc.MQ.Websphere/WsDump2.cs"
} > "$work/DumpWriter.cs"
dotnet run --project "$work" -- "$here/../messages.json" "$here/../v1"
