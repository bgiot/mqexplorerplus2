@echo off
rem Builds the P-01 draft exit on Windows (x64 Native Tools prompt) against an IBM MQ client install.
rem Usage: build.cmd ["C:\Program Files\IBM\MQ"]   Output: out\mqxp_legacy_id.dll
setlocal
set MQ=%~1
if "%MQ%"=="" set MQ=C:\Program Files\IBM\MQ
if not exist out mkdir out
cl /nologo /LD /O2 /I"%MQ%\tools\c\include" mqxp_legacy_id.c /Fe:out\mqxp_legacy_id.dll /link /EXPORT:MQXPLegacyId
