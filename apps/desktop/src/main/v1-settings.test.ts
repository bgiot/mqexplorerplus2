import { describe, expect, it } from 'vitest';
import { describeRecent } from '../shared/recent.ts';
import { DEFAULT_SETTINGS } from '../shared/settings.ts';
import { readV1Settings } from './v1-settings.ts';

const read = (text: string) => readV1Settings(text, DEFAULT_SETTINGS, new Date(0));

describe('readV1Settings (SET-020, SET-021)', () => {
  it('takes over settings and recent connections of every kind', () => {
    const v1 = read(`<mqexplorerplus>
  <general autoRefreshInterval="30" ebcdicCodePage="CP297" />
  <messages browseLimit="1000" putPriority="4" />
  <queues depthWarningThreshold="75%" />
  <connection port="1500" channel="APP.SVRCONN" maxRecentList="15">
    <recentList>
      <localManager manager="QM1" filter="APP." />
      <localManager manager="QM1" queues="Q1,Q2" />
      <localQueue manager="QM1" queue="Q1" />
      <remoteManager manager="QM2" host="h&amp;1" port="1414" channel="C" userid="u" filter="" />
      <remoteQueue manager="QM2" host="h" port="1414" channel="C" userid="" queue="Q1" />
    </recentList>
  </connection>
</mqexplorerplus>`);
    expect(v1.settings).toEqual({
      autoRefreshInterval: 30,
      ebcdicCodePage: 'CP297',
      browseLimit: 1000,
      putPriority: 4,
      depthWarningThreshold: '75%',
      defaultPort: 1500,
      defaultChannel: 'APP.SVRCONN',
      maxRecentConnections: 15,
    });
    expect(v1.recentConnections.map((r) => Object.values(describeRecent(r)).join(' | '))).toEqual([
      'QM1 (APP.*) | Local',
      'QM1 (2 queues) | Local',
      'Q1@QM1 | Local',
      'QM2 | u@h&1:1414/C',
      'Q1@QM2 | h:1414/C',
    ]);
    expect(v1.skipped).toEqual([]);
    expect(v1.withUserId).toBe(1);
  });

  it('leaves out what v2 does not accept, and says so', () => {
    const v1 = read(`<mqexplorerplus><general autoRefreshInterval="0"/><messages putPriority="x"/><connection><recentList>
      <clear/><remoteManager manager="QM9" host="" port="1414" channel="C"/><other/><localManager manager="QM1"/></recentList></connection></mqexplorerplus>`);
    expect(v1.settings).toEqual({});
    expect(v1.recentConnections).toHaveLength(1);
    expect(v1.skipped).toEqual(['Auto refresh interval: 0', 'Put priority: x', 'Recent connection: QM9', 'Recent connection: other']);
  });

  it('refuses another file', () => {
    expect(() => read('<parser/>')).toThrow('not a settings file');
    expect(() => read('nothing')).toThrow();
  });
});
