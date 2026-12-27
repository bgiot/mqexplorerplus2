// Puts test messages, read as JSON from standard input: [{ text } | { base64, format, ccsid }], plus priority, id
// and count (to put it many times). They expire after two minutes, so tests leave nothing behind. Runs in plain Node, apart from the app under test.
import { Buffer } from 'node:buffer';
import { readFileSync } from 'node:fs';
import process from 'node:process';
import * as mq from 'ibmmq';

const { MQC } = mq;
const { queue, messages } = JSON.parse(readFileSync(0, 'utf8'));
const cno = new mq.MQCNO();
cno.Options = MQC.MQCNO_CLIENT_BINDING;
cno.ClientConn = Object.assign(new mq.MQCD(), { ConnectionName: `${process.env.MQX_E2E_HOST}(1414)`, ChannelName: 'DEV.ADMIN.SVRCONN' });
cno.SecurityParms = Object.assign(new mq.MQCSP(), { UserId: 'admin', Password: process.env.MQX_E2E_ADMIN_PASSWORD });

const check = (err) => {
  if (err) throw err;
};
mq.ConnxSync('QM1', cno, (connectError, connection) => {
  check(connectError);
  const od = Object.assign(new mq.MQOD(), { ObjectName: queue });
  mq.OpenSync(connection, od, MQC.MQOO_OUTPUT, (openError, object) => {
    check(openError);
    for (const m of messages.flatMap((message) => Array(message.count ?? 1).fill(message))) {
      const md = Object.assign(new mq.MQMD(), {
        Format: m.format ?? MQC.MQFMT_STRING,
        CodedCharSetId: m.ccsid ?? 1208,
        Priority: m.priority ?? 4,
        Expiry: 1200,
      });
      const pmo = Object.assign(new mq.MQPMO(), { Options: MQC.MQPMO_NO_SYNCPOINT | (m.id ? 0 : MQC.MQPMO_NEW_MSG_ID) });
      if (m.id) md.MsgId = Buffer.from(m.id, 'hex');
      mq.PutSync(object, md, pmo, m.base64 ? Buffer.from(m.base64, 'base64') : Buffer.from(m.text), check);
    }
    mq.CloseSync(object, 0, check);
  });
  mq.DiscSync(connection, check);
});
