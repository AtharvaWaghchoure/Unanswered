import Resolver from '@forge/resolver';
import { addPublicReply, fetchRequestsByKey, getIssue } from '../atlassian/jira';
import { matchRequest, portalArticleUrl } from '../engine/match';
import { loadModel } from '../store/kv';
import { addActivity, getDesk, getTopic, listTopicsForMatching, topicForIssue, topicMembers, TopicRow } from '../store/repo';
import { requireBrowse, safe } from './auth';

const resolver = new Resolver();

/** The article an agent can send for a topic, if there is one customers can open. */
function articleFor(t: TopicRow, serviceDeskId: string | null): { title: string; url: string; portalUrl: string; source: string } | null {
  if (t.published) {
    return { title: t.published.title, url: t.published.url, portalUrl: portalArticleUrl(t.published.url, serviceDeskId, t.published.pageId), source: 'published' };
  }
  if (t.kbMatch) {
    return { title: t.kbMatch.title, url: t.kbMatch.url, portalUrl: portalArticleUrl(t.kbMatch.url, serviceDeskId, t.kbMatch.id), source: 'knowledge-base' };
  }
  return null;
}

resolver.define(
  'panelState',
  safe(async ({ issueKey }: { issueKey: string }) => {
    const issue = await getIssue(String(issueKey));
    if (!issue) throw new Error('Request not found.');
    const projectKey = await requireBrowse(issue.projectKey);
    const desk = await getDesk(projectKey);
    if (!desk?.lastScanAt) return { state: 'not-scanned' as const, projectKey };

    let topicId = await topicForIssue(projectKey, issue.key);
    let score: number | null = null;
    let alreadyCounted = !!topicId;
    if (!topicId) {
      const model = await loadModel(projectKey);
      if (model) {
        const topics = await listTopicsForMatching(projectKey);
        const best = matchRequest(model, topics, issue.summary, issue.description)[0];
        if (best) {
          topicId = best.topicId;
          score = best.score;
        }
      }
    }
    if (!topicId) return { state: 'no-match' as const, projectKey };
    const topic = await getTopic(projectKey, topicId);
    if (!topic || !topic.active || topic.status === 'dismissed') return { state: 'no-match' as const, projectKey };

    // How teammates answered the closest earlier request.
    const members = (await topicMembers(projectKey, topic.id)).filter((m) => m.issueKey !== issue.key);
    const [previous] = await fetchRequestsByKey(members.slice(0, 1).map((m) => m.issueKey));
    const lastAnswer = previous?.replies.length ? { issueKey: previous.key, text: previous.replies[previous.replies.length - 1].text.slice(0, 600) } : null;

    return {
      state: 'match' as const,
      projectKey,
      alreadyCounted,
      score,
      topic: {
        id: topic.id,
        label: topic.label,
        gapType: topic.gapType,
        status: topic.status,
        requestCount: topic.requestCount,
        customerCount: topic.customerCount,
        reason: topic.reason,
        hiddenMatch: topic.hiddenMatch,
        draft: topic.draft ? { title: topic.draft.title, editUrl: topic.draft.editUrl } : null,
      },
      article: articleFor(topic, desk.serviceDeskId),
      lastAnswer,
    };
  }),
);

resolver.define(
  'replyWithArticle',
  safe(async ({ issueKey, topicId }: { issueKey: string; topicId: string }, accountId) => {
    const issue = await getIssue(String(issueKey));
    if (!issue) throw new Error('Request not found.');
    const projectKey = await requireBrowse(issue.projectKey);
    const desk = await getDesk(projectKey);
    const topic = await getTopic(projectKey, String(topicId));
    if (!topic) throw new Error('This topic no longer exists.');
    const article = articleFor(topic, desk?.serviceDeskId ?? null);
    if (!article) throw new Error('There is no published article for this question yet.');
    await addPublicReply(issue.key, `This article walks through it: ${article.title}\n${article.portalUrl}`);
    await addActivity(projectKey, 'replied-with-article', { topicId: topic.id, actor: accountId, detail: { issueKey: issue.key, title: article.title } });
    return { replied: true };
  }),
);

export const handler = resolver.getDefinitions();
