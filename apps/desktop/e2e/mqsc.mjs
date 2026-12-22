// Runs MQSC commands, read as a JSON list from standard input, on the test queue manager: to set up objects for a
// test and remove them. A command that starts with "-" may fail. Runs in plain Node, apart from the app under test.
import { Buffer } from 'node:buffer';
import { readFileSync } from 'node:fs';
import process from 'node:process';
import * as mq from 'ibmmq';

const { MQC } = mq;
const commands = JSON.parse(readFileSync(0, 'utf8'));
const cno = new mq.MQCNO();
cno.Options = MQC.MQCNO_CLIENT_BINDING;
cno.ClientConn = Object.assign(new mq.MQCD(), { ConnectionName: `${process.env.MQX_E2E_HOST}(1414)`, ChannelName: 'DEV.ADMIN.SVRCONN' });
cno.SecurityParms = Object.assign(new mq.MQCSP(), { UserId: 'admin', Password: process.env.MQX_E2E_ADMIN_PASSWORD });

const check = (err) => {
  if (err) throw err;
};
const ints = (...values) => {
  const b = Buffer.alloc(values.length * 4);
  values.forEach((v, i) => b.writeInt32LE(v, i * 4));
  return b;
};
/** PCF "escape" command: MQCFH, MQCFIN with the type, MQCFST with the text. */
function escape(text) {
  const padded = Buffer.from(text.padEnd(Math.ceil(text.length / 4) * 4));
  return Buffer.concat([
    ints(MQC.MQCFT_COMMAND, 36, 1, MQC.MQCMD_ESCAPE, 1, MQC.MQCFC_LAST, 0, 0, 2),
    ints(MQC.MQCFT_INTEGER, 16, MQC.MQIACF_ESCAPE_TYPE, MQC.MQET_MQSC),
    ints(MQC.MQCFT_STRING, 20 + padded.length, MQC.MQCACF_ESCAPE_TEXT, 0, text.length),
    padded,
  ]);
}

mq.ConnxSync('QM1', cno, (connectError, connection) => {
  check(connectError);
  const model = Object.assign(new mq.MQOD(), { ObjectName: 'SYSTEM.DEFAULT.MODEL.QUEUE' });
  mq.OpenSync(connection, model, MQC.MQOO_INPUT_AS_Q_DEF, (replyError, reply) => {
    check(replyError);
    const target = Object.assign(new mq.MQOD(), { ObjectName: 'SYSTEM.ADMIN.COMMAND.QUEUE' });
    mq.OpenSync(connection, target, MQC.MQOO_OUTPUT, (openError, queue) => {
      check(openError);
      for (const command of commands) {
        const optional = command.startsWith('-');
        const md = Object.assign(new mq.MQMD(), {
          Format: MQC.MQFMT_ADMIN,
          MsgType: MQC.MQMT_REQUEST,
          ReplyToQ: model.ObjectName.trim(),
          Encoding: MQC.MQENC_INTEGER_REVERSED | MQC.MQENC_DECIMAL_REVERSED | MQC.MQENC_FLOAT_IEEE_REVERSED,
          CodedCharSetId: 1208,
        });
        const pmo = Object.assign(new mq.MQPMO(), { Options: MQC.MQPMO_NEW_MSG_ID | MQC.MQPMO_NO_SYNCPOINT });
        mq.PutSync(queue, md, pmo, escape(optional ? command.slice(1) : command), check);
        for (let last = false; !last; ) {
          const buffer = Buffer.alloc(64 * 1024);
          const gmo = Object.assign(new mq.MQGMO(), {
            Options: MQC.MQGMO_WAIT | MQC.MQGMO_NO_SYNCPOINT | MQC.MQGMO_CONVERT,
            MatchOptions: MQC.MQMO_MATCH_CORREL_ID,
            WaitInterval: 10_000,
          });
          const rmd = Object.assign(new mq.MQMD(), { CorrelId: md.MsgId, Encoding: md.Encoding, CodedCharSetId: 1208 });
          mq.GetSync(reply, rmd, gmo, buffer, check);
          last = buffer.readInt32LE(20) === MQC.MQCFC_LAST;
          if (buffer.readInt32LE(24) === MQC.MQCC_FAILED && !optional && last) throw new Error(`${command}: reason ${buffer.readInt32LE(28)}`);
        }
      }
      mq.CloseSync(queue, 0, check);
      mq.CloseSync(reply, 0, check);
    });
  });
  mq.DiscSync(connection, check);
});
