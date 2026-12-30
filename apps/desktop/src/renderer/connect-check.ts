/** What is missing or wrong in the connection form (CON-010, CON-011, UI-040). */
import type { OpenTarget } from '../shared/types.ts';
import type { Advanced } from './AdvancedFields.tsx';

export interface ConnectFields {
  mode: 'remote' | 'local';
  target: OpenTarget;
  queueManager: string;
  host: string;
  port: string;
  channel: string;
  filterMode: 'prefix' | 'static';
  names: readonly string[];
  advanced: Pick<Advanced, 'tls' | 'cipherSpec' | 'keyRepository' | 'ccdt' | 'ccdtUrl' | 'exit' | 'exitName'>;
}

type Field = 'queueManager' | 'host' | 'port' | 'channel' | 'names' | 'cipherSpec' | 'keyRepository' | 'ccdtUrl' | 'exitName';
export type ConnectErrors = Partial<Record<Field, string>>;

/** The longest that `ConnectRequestSchema` takes, for what the fields do not limit themselves. */
const LONGEST = { keyRepository: 256, exitName: 128, ccdtUrl: 2048, name: 48, names: 10_000 };

const isPort = (text: string) => Number.isInteger(Number(text)) && Number(text) >= 1 && Number(text) <= 65_535;

/** `missing` are fields still to fill in: they are marked only after the user chose Open. `wrong` ones at once. */
export function checkConnection(f: ConnectFields): { missing: ConnectErrors; wrong: ConnectErrors; valid: boolean } {
  const missing: ConnectErrors = {};
  const wrong: ConnectErrors = {};
  const need = (field: Field, value: string, text: string) => {
    if (value.trim() === '') missing[field] = text;
  };
  const limit = (field: 'keyRepository' | 'exitName' | 'ccdtUrl', value: string) => {
    if (value.trim().length > LONGEST[field]) wrong[field] = `At most ${LONGEST[field]} characters`;
  };
  if (f.mode === 'remote') {
    const a = f.advanced;
    need('queueManager', f.queueManager, 'Enter the name of the queue manager');
    if (a.ccdt) {
      need('ccdtUrl', a.ccdtUrl, 'Choose a CCDT file, or enter its URL');
      limit('ccdtUrl', a.ccdtUrl);
    } else {
      need('host', f.host, 'Enter the host name or IP address');
      need('port', f.port, 'Enter a port');
      if (missing.port === undefined && !isPort(f.port)) wrong.port = 'Enter a port from 1 to 65535';
      need('channel', f.channel, 'Enter the name of the channel');
      if (a.tls) need('cipherSpec', a.cipherSpec, 'Choose a cipher');
      if (a.exit) {
        need('exitName', a.exitName, 'Enter the security exit');
        limit('exitName', a.exitName);
      }
    }
    if (a.tls) {
      need('keyRepository', a.keyRepository, 'Choose the key repository');
      limit('keyRepository', a.keyRepository);
    }
  }
  if (f.target === 'queueManager' && f.filterMode === 'static') {
    const long = f.names.find((name) => name.length > LONGEST.name);
    if (f.names.length === 0) missing.names = 'Enter at least one queue name';
    else if (long !== undefined) wrong.names = `A queue name has at most ${LONGEST.name} characters: ${long}`;
    else if (f.names.length > LONGEST.names) wrong.names = `At most ${LONGEST.names} queue names`;
  }
  return { missing, wrong, valid: Object.keys(missing).length === 0 && Object.keys(wrong).length === 0 };
}
