import { NeedsAuthenticationError } from '@forge/api';
import { userCanAdminister, userCanBrowse } from '../atlassian/jira';

export class ForbiddenError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ForbiddenError';
  }
}

const PROJECT_KEY = /^[A-Z][A-Z0-9_]{0,63}$/;

export function assertProjectKey(projectKey: unknown): string {
  if (typeof projectKey !== 'string' || !PROJECT_KEY.test(projectKey)) throw new ForbiddenError('A valid project key is required.');
  return projectKey;
}

/** Anyone who can browse the service project can see and triage its gaps. */
export async function requireBrowse(projectKey: unknown): Promise<string> {
  const key = assertProjectKey(projectKey);
  if (!(await userCanBrowse(key))) throw new ForbiddenError(`You do not have access to ${key}.`);
  return key;
}

/** Setup, sample data and AI budget need a project or Jira administrator. */
export async function requireAdmin(projectKey: unknown): Promise<string> {
  const key = assertProjectKey(projectKey);
  if (!(await userCanAdminister(key))) throw new ForbiddenError(`Only administrators of ${key} can change this.`);
  return key;
}

export interface InvocationContext {
  accountId?: string;
  extension?: { project?: { key?: string }; issue?: { key?: string } };
}

/**
 * Prefers the project and issue Forge puts in the invocation context, which the
 * browser cannot alter, over values sent in the payload.
 */
function withTrustedContext<P>(payload: P, context: InvocationContext): P {
  const p = { ...(payload ?? {}) } as Record<string, unknown>;
  const projectKey = context?.extension?.project?.key;
  const issueKey = context?.extension?.issue?.key;
  if (projectKey) p.projectKey = projectKey;
  if (issueKey) p.issueKey = issueKey;
  return p as P;
}

/** Wraps a resolver so failures reach the UI as a message instead of a crash. */
export function safe<P, R>(fn: (payload: P, accountId: string) => Promise<R>) {
  return async ({ payload, context }: { payload: P; context: InvocationContext }) => {
    try {
      return { ok: true as const, data: await fn(withTrustedContext(payload, context), context?.accountId ?? 'unknown') };
    } catch (err) {
      // Forge turns this error into the "Allow access" consent prompt; it must propagate.
      if (err instanceof NeedsAuthenticationError) throw err;
      const message = err instanceof Error ? err.message : String(err);
      if (!(err instanceof ForbiddenError)) console.error('Resolver failed', message);
      return { ok: false as const, error: message };
    }
  };
}
