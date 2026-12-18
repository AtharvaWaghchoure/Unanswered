import { fetchPagesById, fetchSpacePages, getPage, searchOutsideSpace } from '../atlassian/confluence';
import { fetchResolvedRequests, serviceDeskForProject } from '../atlassian/jira';
import { analyzeDesk, assessTopics, AnalysisInput, AnalysisResult } from '../engine/analyze';
import { priority } from '../engine/gaps';
import { vectorToObject } from '../engine/tfidf';
import { ArticleDoc, ArticleMatch, RequestDoc } from '../engine/types';
import { SAMPLE_LABEL } from '../sample/data';
import { getSampleRegistry, saveModel } from '../store/kv';
import {
  addActivity,
  getDesk,
  listExclusions,
  listTopics,
  MatchInfo,
  MemberRow,
  previousMemberships,
  saveDesk,
  setPublished,
  TopicWrite,
  writeScanResults,
} from '../store/repo';

export interface ScanOutcome {
  requests: number;
  topics: number;
  gaps: number;
  kbArticles: number;
  otherPagesChecked: number;
  durationMs: number;
}

const MAX_HIDDEN_SEARCHES = 25;
const MAX_OTHER_PAGES = 60;

function matchInfo(m: ArticleMatch | null): MatchInfo | null {
  if (!m) return null;
  return {
    id: m.article.id,
    title: m.article.title,
    url: m.article.url,
    spaceKey: m.article.spaceKey,
    score: m.score,
    linkedInReplies: m.linkedInReplies,
    created: m.article.created,
  };
}

/** Words to search other spaces with: the topic's strongest single words. */
export function searchWords(topTerms: string[], n = 3): string[] {
  const out: string[] = [];
  for (const term of topTerms) {
    for (const w of term.split(' ')) {
      if (w.length > 2 && !out.includes(w)) out.push(w);
      if (out.length >= n) return out;
    }
  }
  return out;
}

/** Pages outside the knowledge base that might hold the answer to an unanswered topic. */
async function gatherOtherPages(base: AnalysisResult, requests: RequestDoc[], kbArticles: ArticleDoc[], kbSpaceId: string, kbSpaceKey: string): Promise<ArticleDoc[]> {
  const kbIds = new Set(kbArticles.map((a) => a.id));
  const byKey = new Map(requests.map((r) => [r.key, r]));
  const unanswered = base.ranking.map((id) => base.topics.find((t) => t.id === id)!).filter((t) => base.assessments.get(t.id)!.gapType === 'missing');

  // 1. Pages agents linked while answering, which are not knowledge-base articles.
  const linked = new Set<string>();
  for (const t of unanswered) {
    for (const key of t.requestKeys) {
      for (const rep of byKey.get(key)?.replies ?? []) for (const id of rep.linkedPageIds) if (!kbIds.has(id)) linked.add(id);
    }
  }
  // 2. Pages in other spaces that use the topic's words.
  const found = new Set<string>();
  for (const t of unanswered.slice(0, MAX_HIDDEN_SEARCHES)) {
    const words = searchWords(t.topTerms);
    let hits = await searchOutsideSpace(words, kbSpaceKey, 3);
    if (hits.length === 0 && words.length > 2) hits = await searchOutsideSpace(words.slice(0, 2), kbSpaceKey, 3);
    for (const h of hits) if (!kbIds.has(h.id)) found.add(h.id);
  }
  const ids = [...new Set([...linked, ...found])].slice(0, MAX_OTHER_PAGES);
  return fetchPagesById(ids, kbSpaceId);
}

/** Requests on a topic in the 8 weeks before an article was published. */
export function requestsBefore(members: Array<{ created: number }>, publishedAt: number): number {
  const windowMs = 8 * 7 * 86_400_000;
  return members.filter((m) => m.created < publishedAt && m.created >= publishedAt - windowMs).length;
}

/** Marks drafts that someone has since published in Confluence. */
async function detectPublications(projectKey: string, membersByTopic: Map<string, MemberRow[]>, now: number): Promise<number> {
  let published = 0;
  for (const t of await listTopics(projectKey, true)) {
    if (!t.draft || t.published) continue;
    const page = await getPage(t.draft.pageId, 'app');
    if (!page || page.status !== 'current') continue;
    const publishedAt = page.createdAt ? Date.parse(page.createdAt) : now;
    await setPublished(
      projectKey,
      t.id,
      {
        pageId: page.id,
        title: page.title,
        url: page.url || t.draft.url,
        publishedAt,
        requestsBefore: requestsBefore(membersByTopic.get(t.id) ?? [], publishedAt),
      },
      now,
    );
    await addActivity(projectKey, 'published', { topicId: t.id, detail: { title: page.title, url: page.url }, at: now });
    published++;
  }
  return published;
}

export async function runScan(projectKey: string, onProgress: (msg: string) => Promise<void> = async () => {}): Promise<ScanOutcome> {
  const started = Date.now();
  const desk = await getDesk(projectKey);
  if (!desk?.kbSpaceId || !desk.kbSpaceKey) throw new Error('Choose the knowledge-base space for this desk before scanning.');
  const serviceDesk = await serviceDeskForProject(projectKey);
  if (!serviceDesk) throw new Error(`${projectKey} is not a Jira Service Management project the app can read.`);

  await onProgress('Reading resolved requests');
  let requests = await fetchResolvedRequests({
    projectKey,
    lookbackDays: desk.settings.lookbackDays,
    maxRequests: desk.settings.maxRequests,
    excludeLabel: desk.settings.ignoreSample ? SAMPLE_LABEL : undefined,
  });
  if (desk.settings.ignoreSample) {
    // Labels can fail to apply on some request types; the registry is the reliable list.
    const sampleKeys = new Set((await getSampleRegistry(projectKey))?.issueKeys ?? []);
    requests = requests.filter((r) => !sampleKeys.has(r.key));
  }

  await onProgress(`Reading the ${desk.kbSpaceName ?? desk.kbSpaceKey} knowledge base`);
  const kbArticles = await fetchSpacePages({ id: desk.kbSpaceId, key: desk.kbSpaceKey, name: desk.kbSpaceName ?? '' }, true);

  await onProgress(`Grouping ${requests.length} requests`);
  const input: AnalysisInput = {
    projectKey,
    requests,
    kbArticles,
    otherPages: [],
    previous: await previousMemberships(projectKey),
    rules: { excluded: await listExclusions(projectKey) },
  };
  const base = analyzeDesk(input);

  await onProgress('Looking for answers outside the knowledge base');
  const otherPages = await gatherOtherPages(base, requests, kbArticles, desk.kbSpaceId, desk.kbSpaceKey);
  const result = otherPages.length > 0 ? assessTopics(base.topics, base.model, { ...input, otherPages }) : base;

  await onProgress('Saving results');
  const now = Date.now();
  const byKey = new Map(requests.map((r) => [r.key, r]));
  const writes: TopicWrite[] = [];
  const members: MemberRow[] = [];
  for (const t of result.topics) {
    const a = result.assessments.get(t.id)!;
    writes.push({
      id: t.id,
      label: t.label,
      topTerms: t.topTerms,
      gapType: a.gapType,
      reason: a.reason,
      requestCount: a.requestCount,
      customerCount: a.customerCount,
      requestsAfterArticle: a.requestsAfterArticle,
      requestsAfterArticleLinked: a.requestsAfterArticleLinked,
      medianResolveHours: a.medianResolveHours,
      totalResolveHours: a.totalResolveHours,
      firstSeen: a.firstSeen ? Date.parse(a.firstSeen) : null,
      lastSeen: a.lastSeen ? Date.parse(a.lastSeen) : null,
      kbMatch: matchInfo(a.kbMatch),
      hiddenMatch: matchInfo(a.hiddenMatch),
      centroid: vectorToObject(t.centroid),
      questionCentroid: vectorToObject(t.questionCentroid),
      priority: Number(priority(a).toFixed(3)),
    });
    for (const key of t.requestKeys) {
      const r = byKey.get(key);
      if (!r) continue;
      members.push({
        topicId: t.id,
        issueKey: key,
        summary: r.summary,
        reporterId: r.reporterId,
        created: Date.parse(r.created),
        resolved: r.resolved ? Date.parse(r.resolved) : null,
        similarity: t.memberSimilarity[key] ?? 0,
        linkedPageIds: [...new Set(r.replies.flatMap((x) => x.linkedPageIds))],
      });
    }
  }
  await writeScanResults(projectKey, writes, members, now);
  await saveModel(projectKey, result.model.toJSON());

  const membersByTopic = new Map<string, MemberRow[]>();
  for (const m of members) membersByTopic.set(m.topicId, [...(membersByTopic.get(m.topicId) ?? []), m]);
  const newlyPublished = await detectPublications(projectKey, membersByTopic, now);

  const outcome: ScanOutcome = {
    requests: requests.length,
    topics: result.topics.length,
    gaps: result.topics.filter((t) => result.assessments.get(t.id)!.gapType !== 'covered').length,
    kbArticles: kbArticles.length,
    otherPagesChecked: otherPages.length,
    durationMs: Date.now() - started,
  };
  await saveDesk({
    projectKey,
    projectId: serviceDesk.projectId,
    serviceDeskId: serviceDesk.id,
    lastScanAt: now,
    summary: { ...result.summary, ...outcome },
  });
  await addActivity(projectKey, 'scan', { detail: { ...outcome, newlyPublished }, at: now });
  return outcome;
}
