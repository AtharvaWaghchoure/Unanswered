import { NeedsAuthenticationError } from '@forge/api';
import { fetchRequestsByKey, getIssue, userCanBrowse } from '../atlassian/jira';
import { matchRequest, portalArticleUrl } from '../engine/match';
import { loadModel } from '../store/kv';
import { getDesk, getTopic, listDesks, listTopics, listTopicsForMatching, topicForIssue, topicMembers, TopicRow } from '../store/repo';

/**
 * Rovo actions. All of them are GET actions over results the scan already
 * computed, so they answer quickly and stay well under Rovo's limits, and they
 * work from Automation rules too. Writes stay in the app, behind buttons.
 *
 * Inputs come from a language model, so they are never trusted for
 * authorisation: every project is checked against the invoking user.
 */

interface ActionContext {
  accountId?: string;
  jira?: { issueKey?: string; projectKey?: string };
}

type Payload = Record<string, unknown> & { context?: ActionContext };

const fmtDate = (ms: number | null) => (ms ? new Date(ms).toISOString().slice(0, 10) : null);

async function resolveProject(payload: Payload): Promise<{ projectKey: string } | { message: string }> {
  let projectKey = typeof payload.projectKey === 'string' ? payload.projectKey.trim().toUpperCase() : '';
  if (!projectKey) projectKey = payload.context?.jira?.projectKey ?? '';
  if (!projectKey) {
    const desks = (await listDesks()).filter((d) => d.lastScanAt);
    const visible: string[] = [];
    for (const d of desks) if (await userCanBrowse(d.projectKey)) visible.push(d.projectKey);
    if (visible.length === 1) return { projectKey: visible[0] };
    return {
      message: visible.length
        ? `Which service desk? Unanswered has analysed: ${visible.join(', ')}. Pass one as projectKey.`
        : 'Unanswered has not analysed any service desk you can access yet. Open Unanswered from a service project queue to set it up.',
    };
  }
  if (!/^[A-Z][A-Z0-9_]*$/.test(projectKey) || !(await userCanBrowse(projectKey))) {
    return { message: `You do not have access to a project with key ${projectKey}, or it does not exist.` };
  }
  return { projectKey };
}

function gapView(t: TopicRow) {
  return {
    topicId: t.id,
    question: t.label,
    gapType: t.gapType,
    reason: t.reason,
    requests: t.requestCount,
    customers: t.customerCount,
    lastAsked: fmtDate(t.lastSeen),
    status: t.status,
    knowledgeBaseArticle: t.kbMatch ? { title: t.kbMatch.title, url: t.kbMatch.url } : null,
    internalAnswer: t.hiddenMatch ? { title: t.hiddenMatch.title, url: t.hiddenMatch.url, space: t.hiddenMatch.spaceKey } : null,
    draft: t.draft ? { title: t.draft.title, url: t.draft.editUrl } : null,
    published: t.published ? { title: t.published.title, url: t.published.url, on: fmtDate(t.published.publishedAt) } : null,
  };
}

async function guard<T>(fn: () => Promise<T>): Promise<T | { error: string }> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof NeedsAuthenticationError) throw err;
    const message = err instanceof Error ? err.message : String(err);
    console.error('Rovo action failed', message);
    return { error: `Unanswered could not complete this: ${message.slice(0, 200)}` };
  }
}

export async function listKnowledgeGaps(payload: Payload) {
  return guard(async () => {
    const p = await resolveProject(payload);
    if ('message' in p) return p;
    const desk = await getDesk(p.projectKey);
    if (!desk?.lastScanAt) return { message: `${p.projectKey} has not been scanned yet. Open Unanswered in its queues and run a scan.` };
    const type = typeof payload.gapType === 'string' ? payload.gapType.toLowerCase() : 'all';
    const limit = Math.max(1, Math.min(25, Number(payload.limit) || 10));
    const topics = (await listTopics(p.projectKey)).filter(
      (t) => t.status !== 'dismissed' && t.gapType !== 'covered' && (type === 'all' || t.gapType === type),
    );
    return {
      projectKey: p.projectKey,
      lastScan: fmtDate(desk.lastScanAt),
      coverage: desk.summary?.coverage ?? null,
      gapTypes: {
        missing: 'Asked repeatedly; no page answers it.',
        hidden: 'The answer exists on an internal page customers cannot search.',
        failing: 'A knowledge-base article exists, but requests keep arriving after it was published.',
      },
      gaps: topics.slice(0, limit).map(gapView),
      totalGaps: topics.length,
    };
  });
}

export async function getGapEvidence(payload: Payload) {
  return guard(async () => {
    const p = await resolveProject(payload);
    if ('message' in p) return p;
    const topicId = String(payload.topicId ?? '');
    const topic = await getTopic(p.projectKey, topicId);
    if (!topic) return { message: `No topic ${topicId} in ${p.projectKey}. Use list-knowledge-gaps to find topic ids.` };
    const members = await topicMembers(p.projectKey, topic.id);
    const docs = await fetchRequestsByKey(members.slice(0, 4).map((m) => m.issueKey));
    return {
      ...gapView(topic),
      exampleRequests: members.slice(0, 8).map((m) => ({ key: m.issueKey, summary: m.summary, created: fmtDate(m.created) })),
      howAgentsAnswered: docs
        .filter((d) => d.replies.length)
        .map((d) => ({ key: d.key, answer: d.replies[d.replies.length - 1].text.slice(0, 400) })),
      medianHoursToResolve: topic.medianResolveHours === null ? null : Number(topic.medianResolveHours.toFixed(1)),
    };
  });
}

export async function getKnowledgeCoverage(payload: Payload) {
  return guard(async () => {
    const p = await resolveProject(payload);
    if ('message' in p) return p;
    const desk = await getDesk(p.projectKey);
    if (!desk?.lastScanAt) return { message: `${p.projectKey} has not been scanned yet.` };
    const topics = await listTopics(p.projectKey);
    const published = topics.filter((t) => t.published);
    return {
      projectKey: p.projectKey,
      lastScan: fmtDate(desk.lastScanAt),
      resolvedRequestsAnalysed: desk.summary?.resolvedRequests ?? null,
      repeatRequests: desk.summary?.repeatRequests ?? null,
      coverage: desk.summary?.coverage ?? null,
      coverageMeaning: 'Share of repeat requests whose question has a knowledge-base article that is working (few or no requests since it was published).',
      gapsByType: desk.summary?.gapsByType ?? null,
      articlesPublishedThroughUnanswered: published.map((t) => ({
        question: t.label,
        article: t.published!.title,
        publishedOn: fmtDate(t.published!.publishedAt),
        requestsInEightWeeksBefore: t.published!.requestsBefore ?? Math.round((t.published!.weeklyRateBefore ?? 0) * 8),
        requestsSincePublished: t.requestsAfterArticle,
        verdict: t.gapType === 'covered' ? 'working' : t.gapType === 'failing' ? 'requests still arriving' : 'too early to tell',
      })),
    };
  });
}

export async function findAnswerForRequest(payload: Payload) {
  return guard(async () => {
    const issueKey = String(payload.issueKey ?? payload.context?.jira?.issueKey ?? '').trim().toUpperCase();
    if (!/^[A-Z][A-Z0-9_]*-\d+$/.test(issueKey)) return { message: 'Give the request key, for example SUP-123.' };
    const issue = await getIssue(issueKey);
    if (!issue || !(await userCanBrowse(issue.projectKey))) return { message: `Request ${issueKey} was not found or you cannot see it.` };
    const desk = await getDesk(issue.projectKey);
    if (!desk?.lastScanAt) return { message: `${issue.projectKey} has not been scanned by Unanswered yet.` };
    let topicId = await topicForIssue(issue.projectKey, issue.key);
    let score: number | null = null;
    if (!topicId) {
      const model = await loadModel(issue.projectKey);
      const best = model ? matchRequest(model, await listTopicsForMatching(issue.projectKey), issue.summary, issue.description)[0] : undefined;
      topicId = best?.topicId ?? null;
      score = best?.score ?? null;
    }
    const topic = topicId ? await getTopic(issue.projectKey, topicId) : null;
    if (!topic || topic.status === 'dismissed') return { issueKey, match: null, message: 'This looks like a new question; no earlier requests match it.' };
    const members = (await topicMembers(issue.projectKey, topic.id)).filter((m) => m.issueKey !== issue.key);
    const [previous] = await fetchRequestsByKey(members.slice(0, 1).map((m) => m.issueKey));
    const article = topic.published
      ? { title: topic.published.title, url: portalArticleUrl(topic.published.url, desk.serviceDeskId, topic.published.pageId) }
      : topic.kbMatch
        ? { title: topic.kbMatch.title, url: portalArticleUrl(topic.kbMatch.url, desk.serviceDeskId, topic.kbMatch.id) }
        : null;
    return {
      issueKey,
      match: { ...gapView(topic), similarity: score },
      articleToSend: article,
      howATeammateAnsweredBefore: previous?.replies.length
        ? { key: previous.key, answer: previous.replies[previous.replies.length - 1].text.slice(0, 500) }
        : null,
    };
  });
}
