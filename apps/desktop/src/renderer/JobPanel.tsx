import { errorDetails, formatMqError } from '@mqx/mq-core';
import { useContext, useEffect, useState, useSyncExternalStore } from 'react';
import { CopyButton, OpenFolderButton } from './common.tsx';
import { ObjectJob, type JobState } from './object-job.ts';
import { jobStarted, TabId } from './running-jobs.ts';
import { ProgressPopup, type ProgressInfo } from './progress.tsx';

/** The job of a tab; it ends with the tab. */
export function useObjectJob(lost: boolean): { job: ObjectJob; state: JobState } {
  const [job] = useState(() => new ObjectJob());
  const state = useSyncExternalStore(job.subscribe, job.getState);
  useEffect(() => job.stop, [job]);
  const tab = useContext(TabId);
  const running = state.running !== undefined;
  useEffect(() => (running ? jobStarted(tab) : undefined), [tab, running]);
  useEffect(() => {
    if (lost) job.stop();
  }, [job, lost]);
  return { job, state };
}

/** For one object, "0 / 1" says nothing. */
export function jobProgress({ running }: JobState): ProgressInfo | undefined {
  return running && (running.total === 1 ? { ...running, total: undefined, done: 0 } : running);
}

/** Pop-up of the running action, and what the last one left to tell (UI-030, UI-032). */
export function JobPanel({ job, state }: { job: ObjectJob; state: JobState }) {
  const { errors, notice, result, fileId } = state;
  const details = () => [...(notice === undefined ? [] : [notice]), ...errors.map(({ name, error }) => `${name}\n${errorDetails(error)}`)].join('\n\n');
  const progress = jobProgress(state);
  return (
    <>
      {progress && <ProgressPopup info={progress} onCancel={job.stop} />}
      {result !== undefined && (
        <div className="job-result" role="status">
          <span className="text">{result}</span>
          {fileId !== undefined && <OpenFolderButton fileId={fileId} />}
          <button type="button" className="plain" onClick={job.clearErrors}>
            Close
          </button>
        </div>
      )}
      {(errors.length > 0 || notice !== undefined) && (
        <div className="job-errors" role="alert">
          <ul>
            {notice !== undefined && <li>{notice}</li>}
            {errors.map(({ name, error }) => (
              <li key={name} title={error.details['PCFError']}>
                <strong>{name}</strong> {formatMqError(error)}
              </li>
            ))}
          </ul>
          {fileId !== undefined && <OpenFolderButton fileId={fileId} />}
          {errors.length > 0 && <CopyButton label="Copy details" text={details} />}
          <button type="button" className="plain" onClick={job.clearErrors}>
            Close
          </button>
        </div>
      )}
    </>
  );
}
