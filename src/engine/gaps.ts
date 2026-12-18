import { cosine, IdfModel } from './tfidf';
import { articleText, terms } from './text';
import {
  ArticleDoc,
  ArticleMatch,
  DeskSummary,
  GapAssessment,
  GapType,
  RequestDoc,
  Topic,
  Vector,
} from './types';

export interface GapOptions {
  /** Minimum centroid-to-article similarity for a knowledge-base article to count as covering a topic. */
  kbMatchThreshold: number;
  /** Same, for a page outside the knowledge base. */
  hiddenMatchThreshold: number;
  /** Replies linking a page in at least this share of member requests make it a match regardless of wording. */
  linkShareThreshold: number;
  /** A covering article is failing when at least this many requests arrived after it existed. */
  failingAfterArticle: number;
  /**
   * An article mostly answers one question. When it matches another topic far
   * more strongly, it covers this one only if its score here is at least this
   * share of that best score (or agents linked it while answering).
   */
  exclusivityRatio: number;
}

export const DEFAULT_GAP_OPTIONS: GapOptions = {
  kbMatchThreshold: 0.2,
  hiddenMatchThreshold: 0.22,
  linkShareThreshold: 0.25,
  failingAfterArticle: 3,
  exclusivityRatio: 0.6,
};

/** Each article's highest similarity to any topic. */
export function bestScorePerArticle(topics: Topic[], vectors: Map<string, Vector>): Map<string, number> {
  const out = new Map<string, number>();
  for (const [id, v] of vectors) {
    let best = 0;
    for (const t of topics) best = Math.max(best, cosine(t.centroid, v));
    out.set(id, best);
  }
  return out;
}

export function vectorizeArticles(model: IdfModel, articles: ArticleDoc[]): Map<string, Vector> {
  const out = new Map<string, Vector>();
  for (const a of articles) out.set(a.id, model.vectorize(terms(articleText(a.title, a.text))));
  return out;
}

/**
 * Best article for a topic among `articles`, scoring wording similarity and
 * how often agents linked the page when answering the topic's requests.
 */
export function bestArticle(
  topic: Topic,
  members: RequestDoc[],
  articles: ArticleDoc[],
  articleVectors: Map<string, Vector>,
  threshold: number,
  linkShareThreshold: number,
  /** Each article's best score across all topics; omit to skip the exclusivity check. */
  articleBest?: Map<string, number>,
  exclusivityRatio = 0.6,
): ArticleMatch | null {
  const linkCounts = new Map<string, number>();
  for (const r of members) {
    const linked = new Set(r.replies.flatMap((rep) => rep.linkedPageIds));
    for (const id of linked) linkCounts.set(id, (linkCounts.get(id) ?? 0) + 1);
  }
  let best: ArticleMatch | null = null;
  let bestRank = -1;
  for (const a of articles) {
    const v = articleVectors.get(a.id);
    const score = v ? cosine(topic.centroid, v) : 0;
    const linked = linkCounts.get(a.id) ?? 0;
    const linkShare = members.length ? linked / members.length : 0;
    const linkedEnough = linked >= 2 && linkShare >= linkShareThreshold;
    const elsewhere = articleBest?.get(a.id) ?? 0;
    const mainlyAnswersAnother = elsewhere > score && score < elsewhere * exclusivityRatio;
    const qualifies = linkedEnough || (score >= threshold && !mainlyAnswersAnother);
    if (!qualifies) continue;
    // Explicit links outrank wording: an agent choosing a page is stronger evidence.
    const rank = score + linkShare;
    if (rank > bestRank) {
      best = { article: a, score: Number(score.toFixed(4)), linkedInReplies: linked };
      bestRank = rank;
    }
  }
  return best;
}

function hoursBetween(a: string, b: string): number {
  return (Date.parse(b) - Date.parse(a)) / 3_600_000;
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const s = [...values].sort((x, y) => x - y);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

export function assessTopic(
  topic: Topic,
  requestsByKey: Map<string, RequestDoc>,
  kbArticles: ArticleDoc[],
  kbVectors: Map<string, Vector>,
  otherPages: ArticleDoc[],
  otherVectors: Map<string, Vector>,
  opts: GapOptions = DEFAULT_GAP_OPTIONS,
  articleBest?: Map<string, number>,
): GapAssessment {
  const members = topic.requestKeys.map((k) => requestsByKey.get(k)).filter((r): r is RequestDoc => !!r);
  const kbMatch = bestArticle(topic, members, kbArticles, kbVectors, opts.kbMatchThreshold, opts.linkShareThreshold, articleBest, opts.exclusivityRatio);
  const hiddenMatch = kbMatch
    ? null
    : bestArticle(topic, members, otherPages, otherVectors, opts.hiddenMatchThreshold, opts.linkShareThreshold, articleBest, opts.exclusivityRatio);

  const created = members.map((r) => r.created).sort();
  const resolveHours = members
    .filter((r) => r.resolved)
    .map((r) => hoursBetween(r.created, r.resolved as string))
    .filter((h) => h >= 0);

  let requestsAfterArticle = 0;
  let requestsAfterArticleLinked = 0;
  if (kbMatch?.article.created) {
    const since = Date.parse(kbMatch.article.created);
    for (const r of members) {
      if (Date.parse(r.created) <= since) continue;
      requestsAfterArticle++;
      if (r.replies.some((rep) => rep.linkedPageIds.includes(kbMatch.article.id))) requestsAfterArticleLinked++;
    }
  }

  let gapType: GapType;
  let reason: string;
  const n = members.length;
  if (kbMatch) {
    const title = `"${kbMatch.article.title}"`;
    if (!kbMatch.article.created) {
      gapType = 'covered';
      reason = `Knowledge-base article ${title} matches this question; its publish date is unknown, so recurrence was not checked.`;
    } else if (requestsAfterArticle >= opts.failingAfterArticle) {
      gapType = 'failing';
      reason =
        `${requestsAfterArticle} of ${n} requests arrived after ${title} was published, ` +
        `and agents linked it in ${requestsAfterArticleLinked} of them.`;
    } else {
      gapType = 'covered';
      reason =
        requestsAfterArticle === 0
          ? `${title} covers this question and no request on it has arrived since it was published.`
          : `${title} covers this question; ${requestsAfterArticle} request${requestsAfterArticle === 1 ? '' : 's'} arrived after it was published.`;
    }
  } else if (hiddenMatch) {
    gapType = 'hidden';
    reason =
      hiddenMatch.linkedInReplies > 0
        ? `Agents answered with "${hiddenMatch.article.title}" (space ${hiddenMatch.article.spaceKey}) ${hiddenMatch.linkedInReplies} time${hiddenMatch.linkedInReplies === 1 ? '' : 's'}, but it is not in the knowledge base customers can search.`
        : `The answer appears to exist in "${hiddenMatch.article.title}" (space ${hiddenMatch.article.spaceKey}), which customers cannot search.`;
  } else {
    gapType = 'missing';
    reason = `${n} requests asked this and no knowledge-base or internal page matches it.`;
  }

  return {
    topicId: topic.id,
    gapType,
    reason,
    kbMatch,
    hiddenMatch,
    requestCount: n,
    customerCount: new Set(members.map((r) => r.reporterId)).size,
    requestsAfterArticle,
    requestsAfterArticleLinked,
    medianResolveHours: median(resolveHours),
    totalResolveHours: resolveHours.reduce((a, b) => a + b, 0),
    firstSeen: created[0] ?? '',
    lastSeen: created[created.length - 1] ?? '',
  };
}

export function summarize(resolvedRequests: number, assessments: GapAssessment[]): DeskSummary {
  const gapsByType: Record<GapType, number> = { missing: 0, hidden: 0, failing: 0, covered: 0 };
  let repeat = 0;
  let covered = 0;
  for (const a of assessments) {
    gapsByType[a.gapType]++;
    repeat += a.requestCount;
    if (a.gapType === 'covered') covered += a.requestCount;
  }
  return {
    resolvedRequests,
    repeatRequests: repeat,
    coveredRequests: covered,
    coverage: repeat === 0 ? null : covered / repeat,
    gapsByType,
  };
}

/** Order in which gaps are worth fixing: more requests first, then more customers, then recency. */
export function priority(a: GapAssessment): number {
  if (a.gapType === 'covered') return -1;
  const typeWeight = a.gapType === 'failing' ? 1.2 : a.gapType === 'hidden' ? 1.1 : 1;
  return (a.requestCount + 0.5 * a.customerCount) * typeWeight;
}
