import { describe, expect, it } from 'vitest';
import {
  applyFilter,
  connectionInfo,
  documentTitle,
  filterId,
  formatMqError,
  isReconnectReason,
  matchesFilter,
  pcfNamePattern,
  platformFamily,
  queueManagerUniqueId,
  type RemoteConnectionParams,
} from './index.ts';

const remote: RemoteConnectionParams = {
  kind: 'remote', queueManager: 'QM1', host: 'mq.example.com', port: 1414, channel: 'DEV.APP.SVRCONN',
};

describe('connection identity (CON-014, CON-016)', () => {
  it('builds unique ids', () => {
    expect(queueManagerUniqueId({ kind: 'local', queueManager: '' }, 'QM1')).toBe('QM1/localhost');
    expect(queueManagerUniqueId(remote, 'QM1')).toBe('QM1/mq.example.com/1414/DEV.APP.SVRCONN/');
    expect(queueManagerUniqueId({ ...remote, userId: 'app' }, 'QM1')).toBe('QM1/mq.example.com/1414/DEV.APP.SVRCONN/app');
  });

  it('builds the status bar text', () => {
    expect(connectionInfo({ kind: 'local', queueManager: '' }, 'QM1')).toBe('QM1 (local)');
    expect(connectionInfo(remote, 'QM1')).toBe('QM1 (<nobody>@mq.example.com:1414/DEV.APP.SVRCONN)');
    expect(connectionInfo({ ...remote, userId: 'app', password: 'secret' }, 'QM1')).toBe('QM1 (app@mq.example.com:1414/DEV.APP.SVRCONN)');
  });

  it('maps MQPL_ZOS to the z/OS family', () => {
    expect(platformFamily(1)).toBe('zos');
    expect(platformFamily(3)).toBe('distributed');
  });
});

describe('object filters (CON-012, CON-013, CON-015)', () => {
  it('matches by case-sensitive prefix and hides AMQ.* queues', () => {
    const f = { kind: 'prefix', prefix: 'APP.' } as const;
    expect(matchesFilter(f, 'APP.IN')).toBe(true);
    expect(matchesFilter(f, 'app.in')).toBe(false);
    expect(matchesFilter({ kind: 'prefix', prefix: '' }, 'AMQ.5F2A')).toBe(false);
    expect(pcfNamePattern(f)).toBe('APP.*');
    expect(pcfNamePattern({ kind: 'prefix', prefix: '' })).toBe('*');
  });

  it('keeps only listed names for a static list', () => {
    const f = { kind: 'static', names: ['B', 'A'] } as const;
    expect(applyFilter(f, ['C', 'A', 'B', 'A'])).toEqual(['A', 'B']);
  });

  it('builds filter ids and titles', () => {
    expect(filterId({ kind: 'prefix', prefix: '' })).toBe('*');
    expect(filterId({ kind: 'prefix', prefix: 'APP.' })).toBe('APP.');
    expect(filterId({ kind: 'static', names: ['B', 'A'] })).toBe(filterId({ kind: 'static', names: ['A', 'B'] }));
    expect(filterId({ kind: 'static', names: ['A'] })).toMatch(/^#[0-9a-f]{8}$/u);
    expect(documentTitle('QM1', { kind: 'prefix', prefix: '' })).toBe('QM1');
    expect(documentTitle('QM1', { kind: 'prefix', prefix: 'APP.' })).toBe('QM1 (APP.*)');
    expect(documentTitle('QM1', { kind: 'static', names: ['A'] })).toBe('QM1(#)');
  });
});

describe('errors', () => {
  it('retries only on HCONN_ERROR and CONNECTION_BROKEN (CON-060)', () => {
    expect(isReconnectReason(2018)).toBe(true);
    expect(isReconnectReason(2009)).toBe(true);
    expect(isReconnectReason(2035)).toBe(false);
  });

  it('formats reason name and code (MQO-070)', () => {
    expect(formatMqError({ message: 'Connection failed', reasonCode: 2035, reasonName: 'MQRC_NOT_AUTHORIZED', details: {} }))
      .toBe('Connection failed: MQRC_NOT_AUTHORIZED (2035)');
    expect(formatMqError({ message: 'Failed', reasonCode: 9999, details: {} })).toBe('Failed: reason 9999');
  });
});
