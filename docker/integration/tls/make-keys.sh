#!/bin/bash
# Makes the keys for the TLS tests, in a folder shared by the queue manager and the tests. Runs in the MQ image.
# Nothing here is secret: the keys are made anew for each test queue manager.
set -eu
cd "${1:-/mqx-tls}"
[ -e done ] && exit 0
PW=mqx-test
ak=/opt/mqm/bin/runmqakm
$ak -keydb -create -db ca.kdb -pw $PW -type cms
$ak -cert -create -db ca.kdb -pw $PW -label ca -dn "CN=MQX test CA,O=MQX" -size 2048 -ca true -sig_alg SHA256WithRSA -expire 3650
$ak -cert -extract -db ca.kdb -pw $PW -label ca -target ca.pem -format ascii
# signed <key store> <label> <DN>
signed() {
  $ak -keydb -create -db "$1.kdb" -pw $PW -type cms -stash
  $ak -cert -add -db "$1.kdb" -pw $PW -label ca -file ca.pem -format ascii
  $ak -certreq -create -db "$1.kdb" -pw $PW -label "$2" -dn "$3" -size 2048 -sig_alg SHA256WithRSA -file "$1.csr"
  $ak -cert -sign -db ca.kdb -pw $PW -label ca -file "$1.csr" -target "$1.crt" -format ascii -expire 3600 -sig_alg SHA256WithRSA
  $ak -cert -receive -db "$1.kdb" -pw $PW -file "$1.crt" -format ascii
}
signed qmgr qmgr "CN=QM1,O=MQX"
signed client client "CN=mqx-client,O=MQX"
# The same client keys as PKCS#12, which needs its password; and a store that does not know the CA.
$ak -keydb -convert -db client.kdb -pw $PW -old_format cms -new_format pkcs12 -target client.p12 -new_pw $PW
$ak -keydb -create -db stranger.kdb -pw $PW -type cms -stash
chmod -R a+rX .
touch done
