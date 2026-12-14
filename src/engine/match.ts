import { requestText, terms } from './text';
import { cosine, IdfModel, vectorFromObject } from './tfidf';

export interface MatchableTopic {
  id: string;
  questionCentroid: Record<string, number>;
}

export interface TopicMatch {
  topicId: string;
  score: number;
}

/**
 * Minimum similarity for a new request to be shown as "asked before". A short
 * new request shares only a few words with a topic, so the bar is low, and a
 * match also needs two shared words unless it is strong on its own.
 */
export const NEW_REQUEST_THRESHOLD = 0.15;
const STRONG_MATCH = 0.3;

/**
 * Ranks topics for a request that has not been answered yet, comparing its
 * wording with each topic's question centroid.
 */
export function matchRequest(
  model: { docCount: number; idf: Record<string, number> },
  topics: MatchableTopic[],
  summary: string,
  description: string,
  threshold = NEW_REQUEST_THRESHOLD,
): TopicMatch[] {
  const idf = IdfModel.fromJSON(model);
  const v = idf.vectorize(terms(requestText(summary, description)));
  if (v.size === 0) return [];
  const words = [...v.keys()].filter((t) => !t.includes(' '));
  return topics
    .map((t) => {
      const c = vectorFromObject(t.questionCentroid);
      return { topicId: t.id, score: Number(cosine(v, c).toFixed(4)), shared: words.filter((w) => c.has(w)).length };
    })
    .filter((m) => m.score >= threshold && (m.shared >= 2 || m.score >= STRONG_MATCH))
    .map(({ topicId, score }) => ({ topicId, score }))
    .sort((a, b) => b.score - a.score || a.topicId.localeCompare(b.topicId));
}

/** Customer-facing portal link for a knowledge-base article, built from its Confluence URL. */
export function portalArticleUrl(confluenceUrl: string, serviceDeskId: string | null, pageId: string): string {
  const site = confluenceUrl.split('/wiki')[0];
  if (!site.startsWith('https://') || !serviceDeskId) return confluenceUrl;
  return `${site}/servicedesk/customer/portal/${serviceDeskId}/article/${pageId}`;
}
