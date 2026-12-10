import api, { Route } from '@forge/api';

export type Actor = 'app' | 'user';

export class AtlassianError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly body: string,
  ) {
    super(message);
    this.name = 'AtlassianError';
  }
}

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
  body?: unknown;
  /** Status codes that are not errors for this call (for example 404 on a lookup). */
  allow?: number[];
  headers?: Record<string, string>;
}

async function send(
  product: 'jira' | 'confluence',
  actor: Actor,
  path: Route,
  opts: RequestOptions = {},
): Promise<{ status: number; data: any }> {
  const client = actor === 'app' ? api.asApp() : api.asUser();
  const init = {
    method: opts.method ?? 'GET',
    headers: {
      Accept: 'application/json',
      ...(opts.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(opts.headers ?? {}),
    },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  };
  let attempt = 0;
  // Retry rate limits and transient server errors with a short backoff.
  for (;;) {
    const res = product === 'jira' ? await client.requestJira(path, init) : await client.requestConfluence(path, init);
    const retryable = res.status === 429 || res.status === 502 || res.status === 503 || res.status === 504;
    if (retryable && attempt < 3) {
      const retryAfter = Number(res.headers.get('Retry-After'));
      const wait = Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(retryAfter, 10) * 1000 : 500 * 2 ** attempt;
      await new Promise((r) => setTimeout(r, wait));
      attempt++;
      continue;
    }
    const text = await res.text();
    if (!res.ok && !(opts.allow ?? []).includes(res.status)) {
      throw new AtlassianError(
        `${init.method} ${product} ${String(path)} failed with ${res.status}: ${text.slice(0, 300)}`,
        res.status,
        text,
      );
    }
    let data: any = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = text;
      }
    }
    return { status: res.status, data };
  }
}

export const jira = (actor: Actor, path: Route, opts?: RequestOptions) => send('jira', actor, path, opts);
export const confluence = (actor: Actor, path: Route, opts?: RequestOptions) => send('confluence', actor, path, opts);
