import { route } from '@forge/api';
import { adfToText } from '../engine/adf';
import { extractPageIds } from '../engine/text';
import { Reply, RequestDoc } from '../engine/types';
import { Actor, jira } from './http';

export interface ServiceDesk {
  id: string;
  projectId: string;
  projectKey: string;
  projectName: string;
}

export async function listServiceDesks(actor: Actor = 'app'): Promise<ServiceDesk[]> {
  const out: ServiceDesk[] = [];
  let start = 0;
  for (;;) {
    const { data } = await jira(actor, route`/rest/servicedeskapi/servicedesk?start=${start}&limit=50`);
    for (const v of data.values ?? []) {
      out.push({ id: String(v.id), projectId: String(v.projectId), projectKey: v.projectKey, projectName: v.projectName });
    }
    if (data.isLastPage !== false || (data.values ?? []).length === 0) break;
    start += data.values.length;
  }
  return out;
}

export async function serviceDeskForProject(projectKey: string, actor: Actor = 'app'): Promise<ServiceDesk | null> {
  const desks = await listServiceDesks(actor);
  return desks.find((d) => d.projectKey === projectKey) ?? null;
}

interface RawComment {
  author?: { accountId?: string };
  body?: unknown;
  created?: string;
  jsdPublic?: boolean;
}

/** Public replies written by someone other than the reporter. */
export function agentReplies(comments: RawComment[], reporterId: string): Reply[] {
  return comments
    .filter((c) => c.jsdPublic !== false && c.author?.accountId && c.author.accountId !== reporterId)
    .map((c) => {
      const text = adfToText(c.body);
      return {
        authorId: c.author!.accountId!,
        created: c.created ?? '',
        text,
        linkedPageIds: extractPageIds(text),
      };
    });
}

async function allComments(issueKey: string, first: RawComment[], total: number): Promise<RawComment[]> {
  const comments = [...first];
  while (comments.length < total) {
    const { data } = await jira('app', route`/rest/api/3/issue/${issueKey}/comment?startAt=${comments.length}&maxResults=100`);
    const page: RawComment[] = data.comments ?? [];
    if (page.length === 0) break;
    comments.push(...page);
  }
  return comments;
}

export interface FetchRequestsOptions {
  projectKey: string;
  lookbackDays: number;
  maxRequests: number;
  /** Requests carrying this label are left out (used to keep sample data apart when asked). */
  excludeLabel?: string;
  onlyLabel?: string;
}

export function resolvedRequestsJql(opts: FetchRequestsOptions): string {
  const parts = [`project = "${opts.projectKey.replace(/"/g, '')}"`, 'statusCategory = Done', `created >= -${opts.lookbackDays}d`];
  if (opts.onlyLabel) parts.push(`labels = "${opts.onlyLabel}"`);
  if (opts.excludeLabel) parts.push(`(labels IS EMPTY OR labels != "${opts.excludeLabel}")`);
  return `${parts.join(' AND ')} ORDER BY created DESC`;
}

/** Resolved requests with their public agent replies, newest first. */
export async function fetchResolvedRequests(opts: FetchRequestsOptions): Promise<RequestDoc[]> {
  const jql = resolvedRequestsJql(opts);
  const out: RequestDoc[] = [];
  let nextPageToken: string | undefined;
  while (out.length < opts.maxRequests) {
    const { data } = await jira('app', route`/rest/api/3/search/jql`, {
      method: 'POST',
      body: {
        jql,
        maxResults: Math.min(100, opts.maxRequests - out.length),
        fields: ['summary', 'description', 'reporter', 'created', 'resolutiondate', 'comment'],
        ...(nextPageToken ? { nextPageToken } : {}),
      },
    });
    for (const issue of data.issues ?? []) {
      const f = issue.fields ?? {};
      const reporterId = f.reporter?.accountId ?? 'unknown';
      const commentField = f.comment ?? { comments: [], total: 0 };
      const comments =
        (commentField.total ?? 0) > (commentField.comments ?? []).length
          ? await allComments(issue.key, commentField.comments ?? [], commentField.total)
          : commentField.comments ?? [];
      out.push({
        key: issue.key,
        summary: f.summary ?? '',
        description: adfToText(f.description),
        reporterId,
        created: f.created,
        resolved: f.resolutiondate ?? null,
        replies: agentReplies(comments, reporterId),
      });
    }
    nextPageToken = data.nextPageToken;
    if (!nextPageToken || data.isLast || (data.issues ?? []).length === 0) break;
  }
  return out;
}

/** Fetches a handful of requests in full, for evidence views and drafting. */
export async function fetchRequestsByKey(keys: string[]): Promise<RequestDoc[]> {
  if (keys.length === 0) return [];
  const jql = `key in (${keys.map((k) => `"${k.replace(/"/g, '')}"`).join(',')})`;
  const { data } = await jira('app', route`/rest/api/3/search/jql`, {
    method: 'POST',
    body: { jql, maxResults: keys.length, fields: ['summary', 'description', 'reporter', 'created', 'resolutiondate', 'comment'] },
  });
  const docs: RequestDoc[] = (data.issues ?? []).map((issue: any) => {
    const f = issue.fields ?? {};
    const reporterId = f.reporter?.accountId ?? 'unknown';
    return {
      key: issue.key,
      summary: f.summary ?? '',
      description: adfToText(f.description),
      reporterId,
      created: f.created,
      resolved: f.resolutiondate ?? null,
      replies: agentReplies(f.comment?.comments ?? [], reporterId),
    };
  });
  const order = new Map(keys.map((k, i) => [k, i]));
  return docs.sort((a, b) => (order.get(a.key) ?? 0) - (order.get(b.key) ?? 0));
}

export async function getIssue(issueKey: string): Promise<{ key: string; summary: string; description: string; projectKey: string } | null> {
  const { status, data } = await jira('app', route`/rest/api/3/issue/${issueKey}?fields=summary,description,project`, { allow: [404] });
  if (status === 404) return null;
  return {
    key: data.key,
    summary: data.fields?.summary ?? '',
    description: adfToText(data.fields?.description),
    projectKey: data.fields?.project?.key ?? '',
  };
}

/** Posts a public reply on a request as the signed-in agent. */
export async function addPublicReply(issueKey: string, body: string): Promise<void> {
  await jira('user', route`/rest/servicedeskapi/request/${issueKey}/comment`, {
    method: 'POST',
    body: { body, public: true },
  });
}

/** True when the signed-in user can browse the project. */
export async function userCanBrowse(projectKey: string): Promise<boolean> {
  const { status, data } = await jira('user', route`/rest/api/3/mypermissions?projectKey=${projectKey}&permissions=BROWSE_PROJECTS`, {
    allow: [400, 404],
  });
  if (status !== 200) return false;
  return data?.permissions?.BROWSE_PROJECTS?.havePermission === true;
}

/** True when the signed-in user is a Jira administrator or a project administrator. */
export async function userCanAdminister(projectKey: string): Promise<boolean> {
  const { status, data } = await jira(
    'user',
    route`/rest/api/3/mypermissions?projectKey=${projectKey}&permissions=ADMINISTER_PROJECTS,ADMINISTER`,
    { allow: [400, 404] },
  );
  if (status !== 200) return false;
  const p = data?.permissions ?? {};
  return p.ADMINISTER_PROJECTS?.havePermission === true || p.ADMINISTER?.havePermission === true;
}

export function siteUrlFromSelf(self: string | undefined): string | null {
  if (!self) return null;
  const m = self.match(/^(https:\/\/[^/]+)/);
  return m ? m[1] : null;
}

export function issueUrl(siteUrl: string, issueKey: string): string {
  return `${siteUrl}/browse/${issueKey}`;
}
