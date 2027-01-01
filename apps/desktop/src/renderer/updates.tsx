/** Tells about a new version (UI-080): the line over every tab, and the answer to Check for Updates. */
import { useEffect, useState } from 'react';
import type { MqError } from '../shared/types.ts';
import { isPrerelease } from '../shared/versions.ts';
import { Dialog } from './form.tsx';
import { Icon } from './Icon.tsx';

const isAvailable = (version: string): string => `Version ${version}${isPrerelease(version) ? ' (pre-release)' : ''} is available`;

export function NewVersionLine({ version, installed, onClose }: { version: string; installed: string; onClose: () => void }) {
  return (
    <div className="banner info new-version" role="status">
      <Icon name="unload" />
      <span className="text">
        <strong>{isAvailable(version)}.</strong> You have {installed}.
      </span>
      <span className="banner-buttons">
        <button className="plain" onClick={() => void window.mqx.openRelease(version, 'notes')}>
          What's new
        </button>
        <button
          className="plain"
          onClick={() => {
            void window.mqx.openRelease(version, 'installer');
            onClose();
          }}
        >
          Download
        </button>
        <button className="plain" onClick={() => void window.mqx.skipVersion(version)}>
          Skip this version
        </button>
      </span>
      <button className="close" aria-label="Close" title="Close: this message comes back when the app starts again" onClick={onClose}>
        ×
      </button>
    </div>
  );
}

type Answer = { version: string | null } | { error: MqError };

/** Looks as soon as it is mounted. `prereleases`: whether they count. */
export function UpdateDialog({ installed, prereleases, onClose }: { installed: string; prereleases: boolean; onClose: () => void }) {
  const [attempt, setAttempt] = useState(1);
  const [answer, setAnswer] = useState<Answer | undefined>();
  useEffect(() => {
    let current = true;
    void window.mqx.checkForUpdates().then((result) => {
      if (current) setAnswer(result.ok ? { version: result.value } : { error: result.error });
    });
    return () => void (current = false);
  }, [attempt]);

  const close = (
    <button type="button" onClick={onClose}>
      Close
    </button>
  );
  if (!answer) {
    return (
      <Dialog title="Check for updates" onClose={onClose} onSubmit={onClose}>
        <p role="status">Looking for a new version…</p>
        <div className="dialog-buttons">{close}</div>
      </Dialog>
    );
  }
  if ('error' in answer) {
    const again = () => {
      setAnswer(undefined);
      setAttempt(attempt + 1);
    };
    return (
      <Dialog key="error" title="Could not check for updates" onClose={onClose} onSubmit={again}>
        <p role="alert">{answer.error.message}</p>
        <div className="dialog-buttons">
          {close}
          <button type="submit">Try again</button>
        </div>
      </Dialog>
    );
  }
  const { version } = answer;
  if (version === null) {
    const onlyFinal = isPrerelease(installed) && !prereleases;
    return (
      <Dialog key="none" title={onlyFinal ? 'No new final version' : 'You have the latest version'} onClose={onClose} onSubmit={onClose}>
        <p role="status">{onlyFinal ? `You have ${installed}. Pre-releases are left out, as chosen in Settings.` : installed}</p>
        <div className="dialog-buttons">{close}</div>
      </Dialog>
    );
  }
  return (
    <Dialog
      key="new"
      title={isAvailable(version)}
      onClose={onClose}
      onSubmit={() => {
        void window.mqx.openRelease(version, 'installer');
        onClose();
      }}
    >
      <p role="status">You have {installed}.</p>
      <div className="dialog-buttons">
        {close}
        <button type="button" onClick={() => void window.mqx.openRelease(version, 'notes')}>
          What's new
        </button>
        <button type="submit">Download</button>
      </div>
    </Dialog>
  );
}
