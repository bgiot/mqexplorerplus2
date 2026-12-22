# Connecting to z/OS

MQ Explorer Plus 1 could connect to a z/OS queue manager with a RACF user ID and no password: it told the channel which user it
was, and the channel believed it. IBM's own MQ client, which this version uses, cannot do that. Choose one of the three
ways below with your z/OS MQ team.

> **Not tested on z/OS.** The MQSC follows IBM's documentation, but nobody has tried this version with a real z/OS queue
> manager. Try it on a test system first, and please [report](https://github.com/bgiot/mqexplorerplus2/issues) what you find.

In the examples, `MQX.SVRCONN` is the channel used for MQ Explorer Plus 2. These commands change who can log on to the
queue manager: the z/OS MQ team should adapt and run them.

## A. User ID and password (recommended)

RACF checks the password, and the channel runs as that user.

```text
DEFINE AUTHINFO(MQX.IDPW) AUTHTYPE(IDPWOS) CHCKCLNT(REQUIRED) ADOPTCTX(YES)
ALTER QMGR CONNAUTH(MQX.IDPW)
REFRESH SECURITY TYPE(CONNAUTH)
```

`CONNAUTH` counts for the whole queue manager. `CHCKCLNT(REQUIRED)` makes **every** client application send a password;
`CHCKCLNT(OPTIONAL)` checks only those that send one. To then require it on this channel only:

```text
SET CHLAUTH('MQX.SVRCONN') TYPE(ADDRESSMAP) ADDRESS('*') USERSRC(CHANNEL) CHCKCLNT(REQUIRED)
```

**In MQ Explorer Plus 2:** fill in *User ID* and *Password*. Passphrases work too. Use TLS on the channel, so that the
password is protected on the network.

## B. TLS client certificate

No password: each user has a certificate, and the queue manager maps it to a RACF user ID.

```text
ALTER CHANNEL(MQX.SVRCONN) CHLTYPE(SVRCONN) SSLCIPH(ANY_TLS12_OR_HIGHER) SSLCAUTH(REQUIRED)
SET CHLAUTH('MQX.SVRCONN') TYPE(SSLPEERMAP) SSLPEER('CN=Jane Doe,O=Example') USERSRC(MAP) MCAUSER('JDOE')
```

RACF certificate name filtering can replace one rule per user.

**In MQ Explorer Plus 2:** leave *User ID* empty. Under *TLS and advanced options*, turn on *Use TLS*, choose the cipher
and your key repository, and give the *Certificate label* of your certificate if there is more than one.

## C. Mapping the logon name

The client sends the name you are logged on with on your computer, and the queue manager maps it to a RACF user ID.

```text
SET CHLAUTH('MQX.SVRCONN') TYPE(USERMAP) CLNTUSER('jane') ADDRESS('10.1.2.*') USERSRC(MAP) MCAUSER('JDOE')
```

Nothing proves that name: anyone who can choose their logon name on a computer in that address range can use this rule.
Use it only in a network you control, and never for a user ID with administrator authority.

**In MQ Explorer Plus 2:** leave *User ID* and *Password* empty.

## When it does not work

- **2035** means refused. The messages of the channel initiator (`CSQX…`) and RACF (`ICH408I`) on z/OS tell why.
- MQ Explorer Plus 2 lists objects with commands on `SYSTEM.COMMAND.INPUT`. The user needs the authority to put there, to open
  a reply queue from `SYSTEM.DEFAULT.MODEL.QUEUE`, and to display the objects. If that cannot be given, connect with
  a fixed list of queues, and turn on *Avoid PCF commands for queues* in Settings.
- Text that looks scrambled: choose *EBCDIC* in the footer, and set the right *EBCDIC code page* in Settings.
