import { describe, expect, it } from 'vitest';
import { MQ, PcfError, type PcfMessage, type PcfParameter } from '@mqx/pcf';
import { channelDefinition, channelStatus, listenerDefinition, listenerStatus, queueAttributes, queueManagerCcsid, queueStatus, type SendPcf } from './details.ts';

const int = (id: number, value: number): PcfParameter => ({ kind: 'int', id, value });
const str = (id: number, value: string): PcfParameter => ({ kind: 'string', id, value, ccsid: 1208 });
const reply = (...parameters: PcfParameter[]) => ({ parameters }) as unknown as PcfMessage;
const answers = (...replies: PcfMessage[]): SendPcf => () => replies;
const fails = (reason: number): SendPcf => (command) => {
  throw new PcfError(MQ.MQCC_FAILED, reason, command);
};

describe('queue manager details', () => {
  it('reads the CCSID, which can be missing in the reply (MQO-001)', () => {
    expect(queueManagerCcsid(answers(reply(str(MQ.MQCA_Q_MGR_NAME, 'QM1'), int(MQ.MQIA_CODED_CHAR_SET_ID, 500))))).toBe(500);
    expect(queueManagerCcsid(answers(reply(str(MQ.MQCA_Q_MGR_NAME, 'QM1'))))).toBeUndefined();
  });
});

describe('queue details', () => {
  it('shows a local queue with usage XMITQ as a transmission queue', () => {
    const row = queueAttributes(
      answers(reply(int(MQ.MQIA_Q_TYPE, MQ.MQQT_LOCAL), int(MQ.MQIA_USAGE, MQ.MQUS_TRANSMISSION), int(MQ.MQIA_INHIBIT_GET, MQ.MQQA_GET_INHIBITED))),
      'XMIT',
    );
    expect(row).toEqual({ name: 'XMIT', type: 'transmission', getInhibited: true });
  });

  it('trims names and leaves out blank and missing attributes', () => {
    const send = answers(reply(int(MQ.MQIA_Q_TYPE, MQ.MQQT_REMOTE), str(MQ.MQCA_REMOTE_Q_NAME, 'TARGET    '), str(MQ.MQCA_XMIT_Q_NAME, '        ')));
    expect(queueAttributes(send, 'R')).toEqual({ name: 'R', type: 'remote', remoteQueue: 'TARGET' });
  });

  it('reads the queue status', () => {
    expect(queueStatus(answers(reply(int(MQ.MQIA_CURRENT_Q_DEPTH, 7), int(MQ.MQIACF_UNCOMMITTED_MSGS, 1))), 'Q')).toEqual({ depth: 7, uncommitted: 1 });
  });
});

describe('channel details', () => {
  it('prefers the server connection over a client connection of the same name', () => {
    const send = answers(reply(int(MQ.MQIACH_CHANNEL_TYPE, MQ.MQCHT_CLNTCONN)), reply(int(MQ.MQIACH_CHANNEL_TYPE, MQ.MQCHT_SVRCONN)));
    expect(channelDefinition(send, 'C').type).toBe('server-connection');
  });

  it('is running if any instance runs, and in doubt if any instance is (MQO-031)', () => {
    const send = answers(
      reply(int(MQ.MQIACH_CHANNEL_STATUS, MQ.MQCHS_STOPPING), int(MQ.MQIACH_INDOUBT_STATUS, MQ.MQCHIDS_INDOUBT)),
      reply(int(MQ.MQIACH_CHANNEL_STATUS, MQ.MQCHS_RUNNING)),
    );
    expect(channelStatus(send, 'C')).toEqual({ status: 'running', inDoubt: true });
  });

  it('adds up the messages of all instances and takes the last time (MQO-030)', () => {
    const instance = (messages: number, date: string, time: string) =>
      reply(int(MQ.MQIACH_CHANNEL_STATUS, MQ.MQCHS_RUNNING), int(MQ.MQIACH_MSGS, messages), str(MQ.MQCACH_LAST_MSG_DATE, date), str(MQ.MQCACH_LAST_MSG_TIME, time));
    const send = answers(instance(3, '2026-12-23  ', '23.59.59'), instance(4, '2026-12-24  ', '08.01.02'), instance(0, '            ', '        '));
    expect(channelStatus(send, 'C')).toEqual({ status: 'running', inDoubt: false, messages: 7, lastMessage: '2026-12-24 08:01:02' });
    expect(channelStatus(answers(instance(0, '            ', '        ')), 'C')).toEqual({ status: 'running', inDoubt: false, messages: 0 });
  });

  it('is inactive without a current status, but does not hide other failures', () => {
    expect(channelStatus(fails(MQ.MQRCCF_CHL_STATUS_NOT_FOUND), 'C')).toEqual({ status: 'inactive', inDoubt: false });
    expect(() => channelStatus(fails(2035), 'C')).toThrow(PcfError);
  });
});

describe('listener details', () => {
  it('shows IP and port for TCP only, and no port 0', () => {
    const tcp = reply(int(MQ.MQIACH_XMIT_PROTOCOL_TYPE, MQ.MQXPT_TCP), str(MQ.MQCACH_IP_ADDRESS, '10.0.0.1 '), int(MQ.MQIACH_PORT, 0));
    expect(listenerDefinition(answers(tcp), 'L')).toEqual({ name: 'L', protocol: 'tcp', ip: '10.0.0.1' });
    const lu62 = reply(int(MQ.MQIACH_XMIT_PROTOCOL_TYPE, MQ.MQXPT_LU62), int(MQ.MQIACH_PORT, 1414));
    expect(listenerDefinition(answers(lu62), 'L')).toEqual({ name: 'L', protocol: 'lu62' });
  });

  it('is stopped when there is no status', () => {
    expect(listenerStatus(fails(MQ.MQRC_UNKNOWN_OBJECT_NAME), 'L')).toEqual({ status: 'stopped' });
  });
});
