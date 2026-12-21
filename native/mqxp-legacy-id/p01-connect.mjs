// P-01 harness: connects once with the draft exit and keeps the connection open so the z/OS team can run
// DISPLAY CHSTATUS(<channel>) ALL and read MCAUSER. Usage (see docs/prototypes/P-01-zos-legacy-identity.md):
//   node p01-connect.mjs <qm> <host> <port> <channel> <userId> <exitPath> [MCA|REMOTE|BOTH] [--password]
import { createInterface } from 'node:readline/promises';
import { createRequire } from 'node:module';

// ibmmq is a dependency of packages/mq-ibm (pnpm keeps it out of the root), so resolve it from there.
const mq = createRequire(new URL('../../packages/mq-ibm/package.json', import.meta.url))('ibmmq');

const [qm, host, port, channel, userId, exitPath, mode = 'BOTH', pwFlag] = process.argv.slice(2);
if (!exitPath) {
  console.error('Usage: node p01-connect.mjs <qm> <host> <port> <channel> <userId> <exitPath> [MCA|REMOTE|BOTH] [--password]');
  process.exit(2);
}
const rl = createInterface({ input: process.stdin, output: process.stdout });
const password = pwFlag === '--password' ? await rl.question('Password (CON-078 case): ') : '';

const cd = new mq.MQCD();
cd.ConnectionName = `${host}(${port})`;
cd.ChannelName = channel;
cd.SecurityExit = `${exitPath}(MQXPLegacyId)`;
cd.SecurityUserData = `${mode} TRACE`;
const csp = new mq.MQCSP();
csp.UserId = userId;
if (password) csp.Password = password;
const cno = new mq.MQCNO();
cno.Options = mq.MQC.MQCNO_CLIENT_BINDING;
cno.ClientConn = cd;
cno.SecurityParms = csp;

mq.Connx(qm, cno, async (err, hConn) => {
  if (err) {
    console.error(`Connect failed: ${err.message}`);
    process.exit(1);
  }
  console.log(`Connected to ${qm} as '${userId}' with mode ${mode}. Check DISPLAY CHSTATUS(${channel}) ALL now.`);
  await rl.question('Press Enter to disconnect…');
  mq.Disc(hConn, () => process.exit(0));
});
