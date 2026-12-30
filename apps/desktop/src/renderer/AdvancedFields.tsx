import { useId, useState } from 'react';
import type { ConnectionFile, ConnectionParams, MqError } from '../shared/types.ts';
import { ErrorText } from './common.tsx';
import type { ConnectErrors } from './connect-check.ts';
import { Entry } from './form.tsx';

type Remote = Extract<ConnectionParams, { kind: 'remote' }>;

/** TLS, CCDT, security exit and reconnection as typed (spec 03 §5.3). */
export interface Advanced {
  tls: boolean;
  cipherSpec: string;
  keyRepository: string;
  keyRepositoryPassword: string;
  certificateLabel: string;
  peerName: string;
  fips: boolean;
  ccdt: boolean;
  ccdtUrl: string;
  exit: boolean;
  exitName: string;
  exitData: string;
  reconnect: boolean;
}

export function toAdvanced(from: Partial<Pick<Remote, 'tls' | 'reconnect' | 'ccdtUrl'>> & { securityExit?: { name: string; data?: string | undefined } | undefined }): Advanced {
  const { tls, ccdtUrl, securityExit } = from;
  return {
    tls: tls !== undefined,
    cipherSpec: tls?.cipherSpec || CIPHERS[0],
    keyRepository: tls?.keyRepository ?? '',
    keyRepositoryPassword: '',
    certificateLabel: tls?.certificateLabel ?? '',
    peerName: tls?.peerName ?? '',
    fips: tls?.fips ?? false,
    ccdt: ccdtUrl !== undefined,
    ccdtUrl: ccdtUrl ?? '',
    exit: securityExit !== undefined,
    exitName: securityExit?.name ?? '',
    exitData: securityExit?.data ?? '',
    reconnect: from.reconnect ?? false,
  };
}

/** The part of the connection these fields decide, with the address for when no CCDT is used. */
export function advancedParams(a: Advanced, address: { host: string; port: number; channel: string }) {
  const tls = a.tls
    ? {
        tls: {
          cipherSpec: a.ccdt ? '' : a.cipherSpec.trim(),
          keyRepository: a.keyRepository.trim(),
          ...(a.keyRepositoryPassword ? { keyRepositoryPassword: a.keyRepositoryPassword } : {}),
          ...(a.certificateLabel ? { certificateLabel: a.certificateLabel } : {}),
          ...(a.peerName && !a.ccdt ? { peerName: a.peerName } : {}),
          ...(a.fips ? { fips: true } : {}),
        },
      }
    : {};
  const common = { ...tls, ...(a.reconnect ? { reconnect: true } : {}) };
  if (a.ccdt) return { ...common, ccdtUrl: a.ccdtUrl.trim() };
  return { ...common, ...address, ...(a.exit ? { securityExit: { name: a.exitName.trim(), ...(a.exitData ? { data: a.exitData } : {}) } } : {}) };
}

const CIPHERS = [
  'ANY_TLS12_OR_HIGHER',
  'ANY_TLS13_OR_HIGHER',
  'ANY_TLS12',
  'ANY_TLS13',
  'TLS_AES_256_GCM_SHA384',
  'TLS_AES_128_GCM_SHA256',
  'TLS_CHACHA20_POLY1305_SHA256',
  'ECDHE_RSA_AES_256_GCM_SHA384',
  'ECDHE_RSA_AES_128_GCM_SHA256',
  'ECDHE_ECDSA_AES_256_GCM_SHA384',
  'ECDHE_ECDSA_AES_128_GCM_SHA256',
] as const;

export function AdvancedFields({ value, errors, savedPassword, onChange }: { value: Advanced; errors: ConnectErrors; savedPassword: boolean; onChange: (patch: Partial<Advanced>) => void }) {
  const [error, setError] = useState<MqError | undefined>();
  const inUse = [value.tls && 'TLS', value.ccdt && 'CCDT', value.exit && !value.ccdt && 'security exit', value.reconnect && 'reconnect'].filter(Boolean);
  // Open at the start when something is set, then as the user leaves it.
  const [startOpen] = useState(inUse.length > 0);

  async function browse(kind: ConnectionFile, chosen: (path: string) => void) {
    const result = await window.mqx.chooseConnectionFile(kind);
    setError(result.ok ? undefined : result.error);
    if (result.ok && result.value !== null) chosen(result.value);
  }

  return (
    <details className="advanced" open={startOpen}>
      <summary>
        TLS and advanced options {inUse.length > 0 && <span className="muted">{`(${inUse.join(', ')})`}</span>}
      </summary>

      <label className="check">
        <input type="checkbox" checked={value.tls} onChange={(e) => onChange({ tls: e.target.checked })} /> Use TLS
      </label>
      {value.tls && (
        <div className="group">
          {!value.ccdt && (
            <Entry label="Cipher" error={errors.cipherSpec}>
              {(aria) => (
                <>
                  <input {...aria} list="mqx-ciphers" value={value.cipherSpec} maxLength={32} spellCheck={false} onChange={(e) => onChange({ cipherSpec: e.target.value })} />
                  <datalist id="mqx-ciphers">
                    {CIPHERS.map((c) => (
                      <option key={c} value={c} />
                    ))}
                  </datalist>
                </>
              )}
            </Entry>
          )}
          <PathField
            label="Key repository"
            error={errors.keyRepository}
            placeholder=".kdb or .p12 file"
            value={value.keyRepository}
            onChange={(keyRepository) => onChange({ keyRepository })}
            onBrowse={() => void browse('keyRepository', (keyRepository) => onChange({ keyRepository }))}
          />
          <label>
            Key repository password
            <input
              type="password"
              autoComplete="off"
              placeholder={savedPassword ? 'Saved' : 'Not needed with a stash file'}
              value={value.keyRepositoryPassword}
              onChange={(e) => onChange({ keyRepositoryPassword: e.target.value })}
            />
          </label>
          <label>
            Certificate label (optional)
            <input value={value.certificateLabel} maxLength={64} onChange={(e) => onChange({ certificateLabel: e.target.value })} />
          </label>
          {!value.ccdt && (
            <label>
              Peer name (optional)
              <input value={value.peerName} maxLength={1024} placeholder="CN=QM1,O=…" onChange={(e) => onChange({ peerName: e.target.value })} />
            </label>
          )}
          <label className="check">
            <input type="checkbox" checked={value.fips} onChange={(e) => onChange({ fips: e.target.checked })} /> FIPS-certified cryptography only
          </label>
        </div>
      )}

      <label className="check">
        <input type="checkbox" checked={value.ccdt} onChange={(e) => onChange({ ccdt: e.target.checked })} /> Connect with a CCDT
      </label>
      {value.ccdt && (
        <div className="group">
          <PathField
            label="CCDT file or URL"
            error={errors.ccdtUrl}
            placeholder="File, or https://…"
            value={value.ccdtUrl}
            onChange={(ccdtUrl) => onChange({ ccdtUrl })}
            onBrowse={() => void browse('ccdt', (ccdtUrl) => onChange({ ccdtUrl }))}
          />
        </div>
      )}

      {!value.ccdt && (
        <label className="check">
          <input type="checkbox" checked={value.exit} onChange={(e) => onChange({ exit: e.target.checked })} /> Use a security exit
        </label>
      )}
      {!value.ccdt && value.exit && (
        <div className="group">
          <PathField
            label="Exit"
            error={errors.exitName}
            placeholder="amqrspin(SCY_NTLM)"
            value={value.exitName}
            onChange={(exitName) => onChange({ exitName })}
            onBrowse={() => void browse('securityExit', (path) => onChange({ exitName: `${path}(EntryPoint)` }))}
          />
          <label>
            Exit data (optional)
            <input value={value.exitData} maxLength={32} onChange={(e) => onChange({ exitData: e.target.value })} />
          </label>
        </div>
      )}

      <label className="check">
        <input type="checkbox" checked={value.reconnect} onChange={(e) => onChange({ reconnect: e.target.checked })} /> Reconnect automatically when the connection breaks
      </label>
      <ErrorText error={error} />
    </details>
  );
}

function PathField(props: { label: string; error: string | undefined; placeholder: string; value: string; onChange: (value: string) => void; onBrowse: () => void }) {
  const errorId = useId();
  return (
    <div className="entry">
      <div className="row path-field">
        <label className="grow">
          {props.label}
          <input
            aria-invalid={props.error !== undefined}
            aria-describedby={errorId}
            value={props.value}
            placeholder={props.placeholder}
            spellCheck={false}
            onChange={(e) => props.onChange(e.target.value)}
          />
        </label>
        <button type="button" className="plain" aria-label={`Browse for ${props.label}`} onClick={props.onBrowse}>
          Browse…
        </button>
      </div>
      <span id={errorId} className="error field-error">
        {props.error}
      </span>
    </div>
  );
}
