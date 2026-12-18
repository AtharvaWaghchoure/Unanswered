import { clusterRequests, ClusterOptions, DEFAULT_CLUSTER_OPTIONS } from './cluster';
import { assessTopic, bestScorePerArticle, DEFAULT_GAP_OPTIONS, GapOptions, priority, summarize, vectorizeArticles } from './gaps';
import { assignTopicIds, PreviousTopic, ReviewerRules } from './identity';
import { IdfModel } from './tfidf';
import { ArticleDoc, DeskSummary, GapAssessment, RequestDoc, Topic } from './types';

export interface AnalysisInput {
  projectKey: string;
  requests: RequestDoc[];
  kbArticles: ArticleDoc[];
  otherPages: ArticleDoc[];
  previous?: PreviousTopic[];
  rules?: ReviewerRules;
  clusterOptions?: Partial<ClusterOptions>;
  gapOptions?: Partial<GapOptions>;
}

export interface AnalysisResult {
  model: IdfModel;
  topics: Topic[];
  assessments: Map<string, GapAssessment>;
  summary: DeskSummary;
  /** Topic ids ordered by how much fixing them is worth; covered topics last. */
  ranking: string[];
}

/** The whole analysis, from requests and pages to ranked gaps. Pure and deterministic. */
export function analyzeDesk(input: AnalysisInput): AnalysisResult {
  const clusterOptions = { ...DEFAULT_CLUSTER_OPTIONS, ...input.clusterOptions };
  const { model, topics: drafts } = clusterRequests(input.requests, clusterOptions);
  const topics = assignTopicIds(input.projectKey, drafts, input.previous ?? [], input.rules);
  return assessTopics(topics, model, input);
}

/**
 * Assesses already-clustered topics. The scan calls this a second time once it
 * has fetched pages outside the knowledge base for the topics that need them.
 */
export function assessTopics(topics: Topic[], model: IdfModel, input: AnalysisInput): AnalysisResult {
  const clusterOptions = { ...DEFAULT_CLUSTER_OPTIONS, ...input.clusterOptions };
  const gapOptions = { ...DEFAULT_GAP_OPTIONS, ...input.gapOptions };
  const kbVectors = vectorizeArticles(model, input.kbArticles);
  const otherVectors = vectorizeArticles(model, input.otherPages);
  const byKey = new Map(input.requests.map((r) => [r.key, r]));
  const reportable = topics.filter((t) => t.requestKeys.length >= clusterOptions.minTopicSize);
  const articleBest = bestScorePerArticle(reportable, new Map([...kbVectors, ...otherVectors]));

  const assessments = new Map<string, GapAssessment>();
  for (const t of topics) {
    if (t.requestKeys.length < clusterOptions.minTopicSize) continue;
    assessments.set(t.id, assessTopic(t, byKey, input.kbArticles, kbVectors, input.otherPages, otherVectors, gapOptions, articleBest));
  }
  const kept = topics.filter((t) => assessments.has(t.id));
  const ranking = kept
    .map((t) => t.id)
    .sort((a, b) => priority(assessments.get(b)!) - priority(assessments.get(a)!) || a.localeCompare(b));

  return {
    model,
    topics: kept,
    assessments,
    summary: summarize(input.requests.length, [...assessments.values()]),
    ranking,
  };
}
