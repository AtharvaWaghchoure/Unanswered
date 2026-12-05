/**
 * Plain data types shared by the analysis engine. Nothing in src/engine talks to
 * Atlassian APIs: the scan job turns Jira and Confluence responses into these
 * shapes, so the engine can be tested with ordinary fixtures.
 */

/** A public reply on a request, written by someone other than the reporter. */
export interface Reply {
  authorId: string;
  created: string; // ISO timestamp
  text: string;
  /** Confluence page ids this reply links to (knowledge-base or internal pages). */
  linkedPageIds: string[];
}

/** A resolved service-desk request, reduced to what the engine needs. */
export interface RequestDoc {
  key: string;
  summary: string;
  description: string;
  reporterId: string;
  created: string; // ISO timestamp
  resolved: string | null; // ISO timestamp
  replies: Reply[];
}

/** A Confluence page that might answer a topic. */
export interface ArticleDoc {
  id: string;
  title: string;
  /** Plain text: the full body for pages we read, or an excerpt from search. */
  text: string;
  url: string;
  spaceKey: string;
  created: string | null; // ISO timestamp, null when unknown
  /** True when the page lives in the desk's knowledge-base space. */
  inKnowledgeBase: boolean;
}

/** Sparse term-weight vector, L2-normalised unless stated otherwise. */
export type Vector = Map<string, number>;

export interface Topic {
  /** Stable id, carried over between scans when the membership mostly matches. */
  id: string;
  label: string;
  topTerms: string[];
  /** Centroid of questions and answers together; used to match articles. */
  centroid: Vector;
  /** Centroid of the questions alone; used to match a new, unanswered request. */
  questionCentroid: Vector;
  /** Member request keys, most representative first. */
  requestKeys: string[];
  /** Similarity of each member to the topic centroid. */
  memberSimilarity: Record<string, number>;
}

export type GapType = 'missing' | 'hidden' | 'failing' | 'covered';

export interface ArticleMatch {
  article: ArticleDoc;
  score: number;
  /** How many member requests had a reply linking this page. */
  linkedInReplies: number;
}

export interface GapAssessment {
  topicId: string;
  gapType: GapType;
  /** One-sentence reason a reviewer can check against the evidence. */
  reason: string;
  kbMatch: ArticleMatch | null;
  hiddenMatch: ArticleMatch | null;
  requestCount: number;
  customerCount: number;
  /** Requests that arrived after the best knowledge-base article existed. */
  requestsAfterArticle: number;
  /** Of those, how many had a reply that linked the article. */
  requestsAfterArticleLinked: number;
  medianResolveHours: number | null;
  totalResolveHours: number;
  firstSeen: string;
  lastSeen: string;
}

export interface DeskSummary {
  resolvedRequests: number;
  /** Requests that belong to a topic (asked at least `minTopicSize` times). */
  repeatRequests: number;
  /** Repeat requests whose topic has a working knowledge-base article. */
  coveredRequests: number;
  /** coveredRequests / repeatRequests, or null when there are no repeat requests. */
  coverage: number | null;
  gapsByType: Record<GapType, number>;
}
