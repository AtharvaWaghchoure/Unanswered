import { route } from '@forge/api';
import { kvs } from '@forge/kvs';
import { createPage, deletePage, listSpaces } from '../atlassian/confluence';
import { jira } from '../atlassian/http';
import { serviceDeskForProject } from '../atlassian/jira';
import { enqueueScan } from '../jobs/queue';
import { deleteSampleRegistry, getSampleRegistry, saveSampleRegistry, SampleRegistry } from '../store/kv';
import { addActivity, getDesk } from '../store/repo';
import { SAMPLE_LABEL, SAMPLE_PAGES, SAMPLE_TOPICS, SamplePage } from './data';

/**
 * Loads the Ledgerly sample desk into a real service project, a few writes at
 * a time, so each call stays inside a UI function's time limit and every write
 * is made as the administrator who asked for it.
 */

type Step = { kind: 'request'; topic: string; index: number } | { kind: 'page'; slug: string };

interface Plan {
  projectKey: string;
  serviceDeskId: string;
  requestTypeId: string;
  kbSpaceId: string;
  internalSpaceIds: string[];
  customers: string[];
  steps: Step[];
  cursor: number;
  pageUrls: Record<string, string>;
  mode: 'load' | 'remove';
  removeCursor: number;
  removeItems: Array<{ kind: 'issue' | 'page'; id: string }>;
  error: string | null;
}

const planKey = (projectKey: string) => `sample-plan:${projectKey}`;
const STEP_BUDGET_MS = 17_000;
const EXPERIMENTAL = { 'X-ExperimentalApi': 'opt-in' };

const SAMPLE_CUSTOMERS = [
  { displayName: 'Maya Chen', email: 'maya.chen@example.com' },
  { displayName: 'Daniel Okafor', email: 'daniel.okafor@example.com' },
  { displayName: 'Priya Natarajan', email: 'priya.natarajan@example.com' },
  { displayName: 'Tom Becker', email: 'tom.becker@example.com' },
];

async function loadPlan(projectKey: string): Promise<Plan | null> {
  return ((await kvs.get(planKey(projectKey))) as Plan | undefined) ?? null;
}

async function savePlan(plan: Plan): Promise<void> {
  await kvs.set(planKey(plan.projectKey), plan);
}

export async function sampleStatus(projectKey: string) {
  const [plan, registry] = await Promise.all([loadPlan(projectKey), getSampleRegistry(projectKey)]);
  return {
    loaded: !!registry && (!plan || plan.mode !== 'remove'),
    inProgress: plan ? { mode: plan.mode, done: plan.mode === 'load' ? plan.cursor : plan.removeCursor, total: plan.mode === 'load' ? plan.steps.length : plan.removeItems.length, error: plan.error } : null,
    requests: registry?.issueKeys.length ?? 0,
    pages: registry?.pageIds.length ?? 0,
    createdCustomers: registry?.createdCustomers ?? [],
  };
}

/** A request type whose only required fields are the summary and description. */
async function pickRequestType(serviceDeskId: string): Promise<string> {
  const { data } = await jira('user', route`/rest/servicedeskapi/servicedesk/${serviceDeskId}/requesttype?limit=50`);
  const types: Array<{ id: string; name: string }> = (data.values ?? []).map((v: any) => ({ id: String(v.id), name: v.name ?? '' }));
  types.sort((a, b) => Number(/question|help|general|support|other/i.test(b.name)) - Number(/question|help|general|support|other/i.test(a.name)));
  for (const t of types.slice(0, 12)) {
    const { data: fields } = await jira('user', route`/rest/servicedeskapi/servicedesk/${serviceDeskId}/requesttype/${t.id}/field`);
    const ids: Array<{ fieldId: string; required: boolean }> = fields.requestTypeFields ?? [];
    const required = ids.filter((f) => f.required).map((f) => f.fieldId);
    if (ids.some((f) => f.fieldId === 'summary') && required.every((f) => f === 'summary' || f === 'description')) return t.id;
  }
  throw new Error('No request type in this service project accepts just a summary and description. Add one, or load the sample into another project.');
}

async function findAccountByEmail(email: string): Promise<string | null> {
  const { data } = await jira('user', route`/rest/api/3/user/search?query=${email}&maxResults=5`, { allow: [400, 403] });
  const hit = Array.isArray(data) ? data.find((u: any) => (u.emailAddress ?? '').toLowerCase() === email) ?? data[0] : null;
  return hit?.accountId ?? null;
}

/**
 * Customers who raise the sample requests. Existing customers of the desk are
 * reused; otherwise portal-only customers with example.com addresses are created.
 */
async function prepareCustomers(serviceDeskId: string, selfId: string, registry: SampleRegistry): Promise<string[]> {
  const { status, data } = await jira('user', route`/rest/servicedeskapi/servicedesk/${serviceDeskId}/customer?limit=50`, {
    headers: EXPERIMENTAL,
    allow: [403, 404],
  });
  const existing: string[] = status === 200 ? (data.values ?? []).map((c: any) => c.accountId).filter((id: string) => id && id !== selfId) : [];
  if (existing.length >= 3) return existing.slice(0, 4);

  const ids = [...existing];
  for (const c of SAMPLE_CUSTOMERS) {
    if (ids.length >= 4) break;
    const created = await jira('user', route`/rest/servicedeskapi/customer`, {
      method: 'POST',
      body: { email: c.email, displayName: c.displayName },
      headers: EXPERIMENTAL,
      allow: [400, 409],
    });
    let accountId: string | null = created.status < 300 ? created.data?.accountId ?? null : null;
    if (accountId) registry.createdCustomers.push({ accountId, email: c.email });
    else accountId = await findAccountByEmail(c.email);
    if (accountId && !ids.includes(accountId)) ids.push(accountId);
  }
  if (ids.length === 0) {
    throw new Error('Could not find or create customers to raise the sample requests. A Jira administrator needs to load the sample.');
  }
  await jira('user', route`/rest/servicedeskapi/servicedesk/${serviceDeskId}/customer`, {
    method: 'POST',
    body: { accountIds: ids },
    headers: EXPERIMENTAL,
    allow: [400],
  });
  return ids;
}

export async function sampleStart(projectKey: string, accountId: string) {
  const existing = await getSampleRegistry(projectKey);
  if (existing) throw new Error('The sample desk is already loaded in this project. Remove it first to load it again.');
  const desk = await getDesk(projectKey);
  if (!desk?.kbSpaceId) throw new Error('Choose the knowledge-base space first; sample articles go there.');
  const serviceDesk = await serviceDeskForProject(projectKey, 'user');
  if (!serviceDesk) throw new Error(`${projectKey} is not a Jira Service Management project.`);

  const registry: SampleRegistry = {
    projectKey,
    issueKeys: [],
    pageIds: [],
    customerAccountIds: [],
    createdCustomers: [],
    loadedAt: Date.now(),
    loadedBy: accountId,
  };
  const requestTypeId = await pickRequestType(serviceDesk.id);
  registry.customerAccountIds = await prepareCustomers(serviceDesk.id, accountId, registry);
  await saveSampleRegistry(registry);

  const spaces = await listSpaces('user');
  const internalSpaceIds = spaces.filter((s) => s.id !== desk.kbSpaceId && !s.key.startsWith('~')).map((s) => s.id).slice(0, 3);

  const before: Step[] = [];
  const after: Step[] = [];
  for (const t of SAMPLE_TOPICS) {
    t.requests.forEach((_, index) => (t.phase === 'beforeArticles' ? before : after).push({ kind: 'request', topic: t.slug, index }));
  }
  // Interleave topics so the request keys do not come in tidy blocks.
  after.sort((a, b) => (a.kind === 'request' && b.kind === 'request' ? a.index - b.index || a.topic.localeCompare(b.topic) : 0));
  const steps: Step[] = [...before, ...SAMPLE_PAGES.map((p) => ({ kind: 'page' as const, slug: p.slug })), ...after];

  await savePlan({
    projectKey,
    serviceDeskId: serviceDesk.id,
    requestTypeId,
    kbSpaceId: desk.kbSpaceId,
    internalSpaceIds,
    customers: registry.customerAccountIds,
    steps,
    cursor: 0,
    pageUrls: {},
    mode: 'load',
    removeCursor: 0,
    removeItems: [],
    error: null,
  });
  await addActivity(projectKey, 'sample-started', { actor: accountId, detail: { steps: steps.length } });
  return { total: steps.length };
}

function fillPlaceholders(text: string, urls: Record<string, string>): string {
  return text.replace(/\{\{(article|internal):([a-z0-9-]+)\}\}/g, (_, _k, slug) => urls[slug] ?? '').trim();
}

async function resolveIssue(issueKey: string): Promise<void> {
  for (let hop = 0; hop < 2; hop++) {
    const { data } = await jira('user', route`/rest/api/3/issue/${issueKey}/transitions?expand=transitions.fields`);
    const transitions: any[] = data.transitions ?? [];
    const done = transitions.find((t) => t.to?.statusCategory?.key === 'done');
    const pick = done ?? transitions.find((t) => t.to?.statusCategory?.key === 'indeterminate');
    if (!pick) return;
    const fields: Record<string, unknown> = {};
    const resolution = pick.fields?.resolution;
    if (resolution) {
      const allowed: any[] = resolution.allowedValues ?? [];
      const value = allowed.find((v) => /done|fixed|resolved|answered/i.test(v.name)) ?? allowed[0];
      if (value) fields.resolution = { id: String(value.id) };
    }
    await jira('user', route`/rest/api/3/issue/${issueKey}/transitions`, {
      method: 'POST',
      body: { transition: { id: pick.id }, ...(Object.keys(fields).length ? { fields } : {}) },
    });
    if (done) return;
  }
}

async function createSampleRequest(plan: Plan, topicSlug: string, index: number, n: number, registry: SampleRegistry): Promise<void> {
  const topic = SAMPLE_TOPICS.find((t) => t.slug === topicSlug)!;
  const r = topic.requests[index];
  const { data } = await jira('user', route`/rest/servicedeskapi/request`, {
    method: 'POST',
    body: {
      serviceDeskId: plan.serviceDeskId,
      requestTypeId: plan.requestTypeId,
      raiseOnBehalfOf: plan.customers[n % plan.customers.length],
      requestFieldValues: { summary: r.summary, description: r.description },
    },
  });
  const issueKey: string = data.issueKey;
  registry.issueKeys.push(issueKey);
  await saveSampleRegistry(registry);
  // The label lets a real desk leave sample requests out of its analysis.
  await jira('user', route`/rest/api/3/issue/${issueKey}`, {
    method: 'PUT',
    body: { update: { labels: [{ add: SAMPLE_LABEL }] } },
    allow: [400],
  });
  await jira('user', route`/rest/servicedeskapi/request/${issueKey}/comment`, {
    method: 'POST',
    body: { body: fillPlaceholders(r.reply, plan.pageUrls), public: true },
  });
  await resolveIssue(issueKey);
}

async function createSamplePage(plan: Plan, page: SamplePage, registry: SampleRegistry): Promise<void> {
  const targets = page.kind === 'article' ? [plan.kbSpaceId] : plan.internalSpaceIds;
  for (const spaceId of targets) {
    for (const title of [page.title, `${page.title} (Ledgerly sample)`]) {
      try {
        const created = await createPage({ spaceId, title, storageBody: page.body, status: 'current', actor: 'user' });
        registry.pageIds.push(created.id);
        plan.pageUrls[page.slug] = created.url;
        await saveSampleRegistry(registry);
        return;
      } catch (err) {
        console.warn('Sample page not created', title, err instanceof Error ? err.message : err);
      }
    }
  }
  // Without a space to put the internal page in, the "hidden" example is skipped; the rest still works.
}

export async function sampleStep(projectKey: string, accountId: string) {
  const plan = await loadPlan(projectKey);
  if (!plan || plan.mode !== 'load') throw new Error('No sample load is in progress.');
  const registry = await getSampleRegistry(projectKey);
  if (!registry) throw new Error('The sample registry is missing; remove and load the sample again.');
  const started = Date.now();
  try {
    while (plan.cursor < plan.steps.length && Date.now() - started < STEP_BUDGET_MS) {
      const step = plan.steps[plan.cursor];
      if (step.kind === 'request') await createSampleRequest(plan, step.topic, step.index, plan.cursor, registry);
      else await createSamplePage(plan, SAMPLE_PAGES.find((p) => p.slug === step.slug)!, registry);
      plan.cursor++;
      await savePlan(plan);
    }
  } catch (err) {
    plan.error = err instanceof Error ? err.message : String(err);
    await savePlan(plan);
    throw err;
  }
  const done = plan.cursor >= plan.steps.length;
  if (done) {
    await kvs.delete(planKey(projectKey));
    await addActivity(projectKey, 'sample-loaded', { actor: accountId, detail: { requests: registry.issueKeys.length, pages: registry.pageIds.length } });
    await enqueueScan(projectKey, accountId, 30);
  }
  return { done, progress: plan.cursor, total: plan.steps.length };
}

export async function sampleRemoveStart(projectKey: string, accountId: string) {
  const registry = await getSampleRegistry(projectKey);
  if (!registry) throw new Error('There is no sample data in this project.');
  const items = [
    ...registry.issueKeys.map((id) => ({ kind: 'issue' as const, id })),
    ...registry.pageIds.map((id) => ({ kind: 'page' as const, id })),
  ];
  const plan: Plan = {
    projectKey,
    serviceDeskId: '',
    requestTypeId: '',
    kbSpaceId: '',
    internalSpaceIds: [],
    customers: [],
    steps: [],
    cursor: 0,
    pageUrls: {},
    mode: 'remove',
    removeCursor: 0,
    removeItems: items,
    error: null,
  };
  await savePlan(plan);
  await addActivity(projectKey, 'sample-remove-started', { actor: accountId, detail: { items: items.length } });
  return { total: items.length };
}

export async function sampleRemoveStep(projectKey: string, accountId: string) {
  const plan = await loadPlan(projectKey);
  if (!plan || plan.mode !== 'remove') throw new Error('No sample removal is in progress.');
  const started = Date.now();
  while (plan.removeCursor < plan.removeItems.length && Date.now() - started < STEP_BUDGET_MS) {
    const item = plan.removeItems[plan.removeCursor];
    if (item.kind === 'issue') {
      await jira('user', route`/rest/api/3/issue/${item.id}?deleteSubtasks=true`, { method: 'DELETE', allow: [404] });
    } else {
      await deletePage(item.id, 'user');
    }
    plan.removeCursor++;
    await savePlan(plan);
  }
  const done = plan.removeCursor >= plan.removeItems.length;
  let remainingCustomers: Array<{ accountId: string; email: string }> = [];
  if (done) {
    const registry = await getSampleRegistry(projectKey);
    remainingCustomers = registry?.createdCustomers ?? [];
    await deleteSampleRegistry(projectKey);
    await kvs.delete(planKey(projectKey));
    await addActivity(projectKey, 'sample-removed', { actor: accountId, detail: { items: plan.removeItems.length } });
    await enqueueScan(projectKey, accountId, 30);
  }
  return { done, progress: plan.removeCursor, total: plan.removeItems.length, remainingCustomers };
}
