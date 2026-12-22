import Resolver from '@forge/resolver';
import { kvs } from '@forge/kvs';
import { createPage, deletePage, getPage, getSpaceByKey, listSpaces } from '../atlassian/confluence';
import { fetchRequestsByKey, serviceDeskForProject, userCanAdminister } from '../atlassian/jira';
import { ArticleDraft, buildEvidence, citedKeys, renderStorage } from '../engine/draft';
import { enqueueScan } from '../jobs/queue';
import { requestsBefore } from '../jobs/scan';
import { draftArticle } from '../llm/drafting';
import { sampleRemoveStep, sampleStart, sampleStatus, sampleStep, sampleRemoveStart } from '../sample/loader';
import { getJob, getLlmSettings, getLlmUsage, saveLlmSettings } from '../store/kv';
import {
  addActivity,
  excludeRequest,
  getDesk,
  getTopic,
  listActivity,
  listTopics,
  mergeTopics,
  saveDesk,
  setDraft,
  setPublished,
  setTopicStatus,
  topicMembers,
  TopicRow,
} from '../store/repo';
import { requireAdmin, requireBrowse, safe } from './auth';

const resolver = new Resolver();

/** Topic fields the list view needs; centroids stay on the server. */
function topicView(t: TopicRow) {
  return {
    id: t.id,
    label: t.label,
    topTerms: t.topTerms,
    gapType: t.gapType,
    reason: t.reason,
    status: t.status,
    requestCount: t.requestCount,
    customerCount: t.customerCount,
    requestsAfterArticle: t.requestsAfterArticle,
    requestsAfterArticleLinked: t.requestsAfterArticleLinked,
    medianResolveHours: t.medianResolveHours,
    totalResolveHours: t.totalResolveHours,
    firstSeen: t.firstSeen,
    lastSeen: t.lastSeen,
    kbMatch: t.kbMatch,
    hiddenMatch: t.hiddenMatch,
    draft: t.draft
      ? {
          title: t.draft.title,
          url: t.draft.url,
          editUrl: t.draft.editUrl,
          method: t.draft.method,
          createdAt: t.draft.createdAt,
          createdBy: t.draft.createdBy,
          article: t.draft.article,
          fallbackReason: t.draft.fallbackReason,
        }
      : null,
    published: t.published,
    active: t.active,
  };
}

resolver.define(
  'getState',
  safe(async ({ projectKey }: { projectKey: string }) => {
    const key = await requireBrowse(projectKey);
    const [desk, job, topics, activity, usage, llm, sample, isAdmin] = await Promise.all([
      getDesk(key),
      getJob(key),
      listTopics(key),
      listActivity(key, 15),
      getLlmUsage(),
      getLlmSettings(),
      sampleStatus(key),
      userCanAdminister(key),
    ]);
    return {
      projectKey: key,
      configured: !!desk?.kbSpaceId,
      desk: desk && {
        kbSpaceKey: desk.kbSpaceKey,
        kbSpaceName: desk.kbSpaceName,
        lastScanAt: desk.lastScanAt,
        summary: desk.summary,
        settings: desk.settings,
      },
      job,
      topics: topics.map(topicView),
      activity,
      llm: { usage, monthlyTokenCap: llm.monthlyTokenCap },
      sample,
      isAdmin,
    };
  }),
);

/** Spaces the signed-in user can see, with a best guess at the knowledge base. */
resolver.define(
  'getSetup',
  safe(async ({ projectKey }: { projectKey: string }) => {
    const key = await requireAdmin(projectKey);
    const [spaces, desk, llm, serviceDesk] = await Promise.all([listSpaces('user'), getDesk(key), getLlmSettings(), serviceDeskForProject(key)]);
    // Prefer a space named like this desk, then one that looks like a help centre.
    const deskWords = (serviceDesk?.projectName ?? '')
      .toLowerCase()
      .split(/\W+/)
      .filter((w) => w.length > 3 && !['support', 'service', 'desk', 'help'].includes(w));
    const guess =
      spaces.find((s) => s.key === key || deskWords.some((w) => s.name.toLowerCase().includes(w))) ??
      spaces.find((s) => /knowledge|help ?cent(er|re)|\bkb\b/i.test(s.name) || s.key === 'KB');
    return {
      isServiceDesk: !!serviceDesk,
      spaces: spaces.map((s) => ({ key: s.key, name: s.name })),
      suggestedSpaceKey: desk?.kbSpaceKey ?? guess?.key ?? null,
      settings: desk?.settings ?? null,
      monthlyTokenCap: llm.monthlyTokenCap,
    };
  }),
);

resolver.define(
  'saveSetup',
  safe(
    async (
      p: { projectKey: string; kbSpaceKey: string; lookbackDays?: number; ignoreSample?: boolean; monthlyTokenCap?: number },
      accountId,
    ) => {
      const key = await requireAdmin(p.projectKey);
      const space = await getSpaceByKey(String(p.kbSpaceKey ?? ''));
      if (!space) throw new Error('That knowledge-base space was not found, or the app cannot read it.');
      const serviceDesk = await serviceDeskForProject(key);
      if (!serviceDesk) throw new Error(`${key} is not a Jira Service Management project.`);
      const lookbackDays = Math.max(30, Math.min(730, Math.floor(Number(p.lookbackDays ?? 365))));
      await saveDesk({
        projectKey: key,
        projectId: serviceDesk.projectId,
        serviceDeskId: serviceDesk.id,
        kbSpaceId: space.id,
        kbSpaceKey: space.key,
        kbSpaceName: space.name,
        settings: { lookbackDays, maxRequests: 1500, ignoreSample: !!p.ignoreSample },
      });
      if (p.monthlyTokenCap !== undefined) {
        const cap = Math.max(0, Math.min(10_000_000, Math.floor(Number(p.monthlyTokenCap))));
        await saveLlmSettings({ monthlyTokenCap: cap });
      }
      await addActivity(key, 'setup', { actor: accountId, detail: { kbSpaceKey: space.key, lookbackDays } });
      return { kbSpaceKey: space.key, kbSpaceName: space.name };
    },
  ),
);

resolver.define(
  'startScan',
  safe(async ({ projectKey }: { projectKey: string }, accountId) => {
    const key = await requireBrowse(projectKey);
    const desk = await getDesk(key);
    if (!desk?.kbSpaceId) throw new Error('Choose the knowledge-base space first.');
    return enqueueScan(key, accountId);
  }),
);

resolver.define(
  'getTopic',
  safe(async ({ projectKey, topicId }: { projectKey: string; topicId: string }) => {
    const key = await requireBrowse(projectKey);
    const topic = await getTopic(key, String(topicId));
    if (!topic) throw new Error('This topic no longer exists. Rescan to refresh the list.');
    const members = await topicMembers(key, topic.id);
    const sampleKeys = members.slice(0, 5).map((m) => m.issueKey);
    const docs = await fetchRequestsByKey(sampleKeys);
    const answers = docs
      .filter((d) => d.replies.length > 0)
      .map((d) => ({ key: d.key, summary: d.summary, answer: d.replies[d.replies.length - 1].text.slice(0, 700) }));
    const others = (await listTopics(key))
      .filter((t) => t.id !== topic.id && t.status !== 'dismissed')
      .map((t) => ({ id: t.id, label: t.label, requestCount: t.requestCount }));
    return {
      topic: topicView(topic),
      members: members.map((m) => ({ issueKey: m.issueKey, summary: m.summary, created: m.created, similarity: m.similarity })),
      answers,
      mergeCandidates: others,
    };
  }),
);

const pendingKey = (projectKey: string, topicId: string, accountId: string) => `pending-draft:${projectKey}:${topicId}:${accountId}`;

interface PendingDraft {
  article: ArticleDraft;
  requestCount: number;
  fallbackReason: string | null;
  createdAt: number;
}

/** Step 1 of drafting: write the article (model or extractive) and keep it for review. */
resolver.define(
  'prepareDraft',
  safe(async ({ projectKey, topicId, useAi }: { projectKey: string; topicId: string; useAi: boolean }, accountId) => {
    const key = await requireBrowse(projectKey);
    const topic = await getTopic(key, String(topicId));
    if (!topic) throw new Error('This topic no longer exists.');
    const members = await topicMembers(key, topic.id);
    const docs = await fetchRequestsByKey(members.slice(0, 8).map((m) => m.issueKey));
    const outcome = await draftArticle(buildEvidence(topic.label, docs), useAi !== false);
    const pending: PendingDraft = {
      article: outcome.draft,
      requestCount: topic.requestCount,
      fallbackReason: outcome.fallbackReason,
      createdAt: Date.now(),
    };
    await kvs.set(pendingKey(key, topic.id, accountId), pending);
    if (outcome.tokens) {
      await addActivity(key, 'ai-draft', { topicId: topic.id, actor: accountId, detail: { ...outcome.tokens, model: outcome.model } });
    }
    return { article: outcome.draft, fallbackReason: outcome.fallbackReason, tokens: outcome.tokens };
  }),
);

/** Step 2 of drafting: create the reviewed article as a private Confluence draft owned by the user. */
resolver.define(
  'createDraftPage',
  safe(async ({ projectKey, topicId }: { projectKey: string; topicId: string }, accountId) => {
    const key = await requireBrowse(projectKey);
    const topic = await getTopic(key, String(topicId));
    if (!topic) throw new Error('This topic no longer exists.');
    const desk = await getDesk(key);
    if (!desk?.kbSpaceId) throw new Error('Choose the knowledge-base space first.');
    const pending = (await kvs.get(pendingKey(key, topic.id, accountId))) as PendingDraft | undefined;
    if (!pending) throw new Error('Prepare the draft again; the preview expired.');
    const cited = citedKeys(pending.article);
    const page = await createPage({
      spaceId: desk.kbSpaceId,
      title: pending.article.title,
      storageBody: renderStorage(pending.article, { appUrl: null, requestCount: pending.requestCount, sourceKeys: cited }),
      status: 'draft',
      actor: 'user',
    });
    const now = Date.now();
    await setDraft(
      key,
      topic.id,
      {
        pageId: page.id,
        title: page.title,
        url: page.url,
        editUrl: page.editUrl,
        createdAt: now,
        createdBy: accountId,
        method: pending.article.method,
        citedRequests: cited,
        article: pending.article,
        fallbackReason: pending.fallbackReason,
      },
      now,
    );
    await kvs.delete(pendingKey(key, topic.id, accountId));
    await addActivity(key, 'draft-created', { topicId: topic.id, actor: accountId, detail: { title: page.title, method: pending.article.method } });
    return page;
  }),
);

resolver.define(
  'discardDraft',
  safe(async ({ projectKey, topicId }: { projectKey: string; topicId: string }, accountId) => {
    const key = await requireBrowse(projectKey);
    const topic = await getTopic(key, String(topicId));
    if (!topic?.draft) return { discarded: false };
    if (!topic.published) await deletePage(topic.draft.pageId, 'user', { draft: true });
    await setDraft(key, topic.id, null, Date.now());
    await addActivity(key, 'draft-discarded', { topicId: topic.id, actor: accountId, detail: { title: topic.draft.title } });
    return { discarded: true };
  }),
);

/** Checks whether the user has published the draft yet; the scan also does this. */
resolver.define(
  'checkPublished',
  safe(async ({ projectKey, topicId }: { projectKey: string; topicId: string }, accountId) => {
    const key = await requireBrowse(projectKey);
    const topic = await getTopic(key, String(topicId));
    if (!topic?.draft) throw new Error('There is no draft for this topic.');
    if (topic.published) return { published: true, page: topic.published };
    const page = await getPage(topic.draft.pageId, 'app');
    if (!page || page.status !== 'current') return { published: false };
    const now = Date.now();
    const publishedAt = page.createdAt ? Date.parse(page.createdAt) : now;
    const members = await topicMembers(key, topic.id);
    const published = {
      pageId: page.id,
      title: page.title,
      url: page.url || topic.draft.url,
      publishedAt,
      requestsBefore: requestsBefore(members, publishedAt),
    };
    await setPublished(key, topic.id, published, now);
    await addActivity(key, 'published', { topicId: topic.id, actor: accountId, detail: { title: page.title, url: published.url } });
    // Rescan so the question is checked against its new article straight away.
    await enqueueScan(key, accountId);
    return { published: true, page: published };
  }),
);

resolver.define(
  'setTopicStatus',
  safe(async ({ projectKey, topicId, status }: { projectKey: string; topicId: string; status: 'open' | 'dismissed' }, accountId) => {
    const key = await requireBrowse(projectKey);
    if (status !== 'open' && status !== 'dismissed') throw new Error('Unknown status.');
    const topic = await getTopic(key, String(topicId));
    if (!topic) throw new Error('This topic no longer exists.');
    const next = status === 'open' ? (topic.published ? 'published' : topic.draft ? 'drafting' : 'open') : 'dismissed';
    await setTopicStatus(key, topic.id, next, Date.now());
    await addActivity(key, status === 'dismissed' ? 'dismissed' : 'reopened', { topicId: topic.id, actor: accountId, detail: { label: topic.label } });
    return { status: next };
  }),
);

resolver.define(
  'mergeTopics',
  safe(async ({ projectKey, survivorId, absorbedId }: { projectKey: string; survivorId: string; absorbedId: string }, accountId) => {
    const key = await requireBrowse(projectKey);
    if (survivorId === absorbedId) throw new Error('Choose a different topic to merge.');
    await mergeTopics(key, String(survivorId), String(absorbedId), Date.now());
    await addActivity(key, 'merged', { topicId: survivorId, actor: accountId, detail: { absorbedId } });
    return { merged: true };
  }),
);

resolver.define(
  'excludeRequest',
  safe(async ({ projectKey, topicId, issueKey }: { projectKey: string; topicId: string; issueKey: string }, accountId) => {
    const key = await requireBrowse(projectKey);
    if (!/^[A-Z][A-Z0-9_]*-\d+$/.test(String(issueKey))) throw new Error('Invalid request key.');
    await excludeRequest(key, String(topicId), String(issueKey), accountId, Date.now());
    await addActivity(key, 'excluded', { topicId, actor: accountId, detail: { issueKey } });
    return { excluded: true };
  }),
);

/* Sample desk, driven step by step from the UI so every write is made as the signed-in admin. */

resolver.define(
  'sampleStart',
  safe(async ({ projectKey }: { projectKey: string }, accountId) => sampleStart(await requireAdmin(projectKey), accountId)),
);
resolver.define(
  'sampleStep',
  safe(async ({ projectKey }: { projectKey: string }, accountId) => sampleStep(await requireAdmin(projectKey), accountId)),
);
resolver.define(
  'sampleRemoveStart',
  safe(async ({ projectKey }: { projectKey: string }, accountId) => sampleRemoveStart(await requireAdmin(projectKey), accountId)),
);
resolver.define(
  'sampleRemoveStep',
  safe(async ({ projectKey }: { projectKey: string }, accountId) => sampleRemoveStep(await requireAdmin(projectKey), accountId)),
);

export const handler = resolver.getDefinitions();
