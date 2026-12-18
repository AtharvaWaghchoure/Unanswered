import { AsyncEvent, Queue } from '@forge/events';
import { getJob, isJobActive, setJob, updateJob } from '../store/kv';
import { addActivity, getDesk, listDesks } from '../store/repo';
import { runScan } from './scan';

export const JOB_QUEUE = 'unanswered-jobs';

const queue = new Queue({ key: JOB_QUEUE });

/**
 * Queues a scan unless one is already queued or running for the project.
 * `delaySeconds` gives Jira search time to index requests that were just resolved.
 */
export async function enqueueScan(projectKey: string, requestedBy: string, delaySeconds = 0): Promise<{ queued: boolean; reason?: string }> {
  const current = await getJob(projectKey);
  if (isJobActive(current)) return { queued: false, reason: 'A scan is already running for this desk.' };
  await setJob(projectKey, {
    kind: 'scan',
    status: 'queued',
    queuedAt: Date.now(),
    requestedBy,
    message: delaySeconds > 0 ? 'Waiting for Jira to index the new requests' : 'Waiting to start',
  });
  await queue.push([{ body: { kind: 'scan', projectKey, requestedBy }, ...(delaySeconds > 0 ? { delayInSeconds: delaySeconds } : {}) }]);
  return { queued: true };
}

/** Queue consumer: runs one scan with progress written to the job state. */
export async function consume(event: AsyncEvent): Promise<void> {
  const body = (event.body ?? {}) as { kind?: string; projectKey?: string };
  if (body.kind !== 'scan' || typeof body.projectKey !== 'string') return;
  const projectKey = body.projectKey;
  await updateJob(projectKey, { status: 'running', startedAt: Date.now(), message: 'Starting' });
  try {
    const outcome = await runScan(projectKey, (message) => updateJob(projectKey, { message }));
    await updateJob(projectKey, {
      status: 'done',
      finishedAt: Date.now(),
      message: `Grouped ${outcome.requests} requests into ${outcome.topics} repeat questions; ${outcome.gaps} need knowledge-base work.`,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error('Scan failed', projectKey, message);
    await updateJob(projectKey, { status: 'failed', finishedAt: Date.now(), message });
    await addActivity(projectKey, 'scan-failed', { detail: { message } });
  }
}

/** Daily rescan of every configured desk, so coverage and verification stay current. */
export async function scheduledRescan(): Promise<void> {
  for (const desk of await listDesks()) {
    if (!desk.kbSpaceId) continue;
    const fresh = await getDesk(desk.projectKey);
    if (!fresh) continue;
    await enqueueScan(desk.projectKey, 'schedule');
  }
}
