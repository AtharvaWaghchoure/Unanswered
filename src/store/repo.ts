import { sql } from '@forge/sql';
import { ArticleDraft } from '../engine/draft';
import { GapType } from '../engine/types';
import { ensureSchema } from './schema';

export type TopicStatus = 'open' | 'drafting' | 'published' | 'dismissed';

export interface MatchInfo {
  id: string;
  title: string;
  url: string;
  spaceKey: string;
  score: number;
  linkedInReplies: number;
  created: string | null;
}

export interface DraftInfo {
  pageId: string;
  title: string;
  url: string;
  editUrl: string;
  createdAt: number;
  createdBy: string;
  /** "llm" when Forge LLMs wrote it, "extractive" when it was assembled from replies. */
  method: 'llm' | 'extractive';
  citedRequests: string[];
  /** The drafted content with each line's sources, for review in the app. */
  article: ArticleDraft;
  /** Why the extractive method was used, when it was. */
  fallbackReason: string | null;
}

export interface PublishedInfo {
  pageId: string;
  title: string;
  url: string;
  publishedAt: number;
  /** Requests on this topic in the 8 weeks before publication. */
  requestsBefore: number;
  /** Older records stored a weekly rate instead. */
  weeklyRateBefore?: number;
}

export interface TopicRow {
  projectKey: string;
  id: string;
  label: string;
  topTerms: string[];
  gapType: GapType;
  reason: string;
  status: TopicStatus;
  requestCount: number;
  customerCount: number;
  requestsAfterArticle: number;
  requestsAfterArticleLinked: number;
  medianResolveHours: number | null;
  totalResolveHours: number | null;
  firstSeen: number | null;
  lastSeen: number | null;
  kbMatch: MatchInfo | null;
  hiddenMatch: MatchInfo | null;
  centroid: Record<string, number>;
  questionCentroid: Record<string, number>;
  mergedIds: string[];
  draft: DraftInfo | null;
  published: PublishedInfo | null;
  priority: number;
  active: boolean;
  updatedAt: number | null;
}

export interface MemberRow {
  topicId: string;
  issueKey: string;
  summary: string;
  reporterId: string;
  created: number;
  resolved: number | null;
  similarity: number;
  linkedPageIds: string[];
}

export interface DeskRow {
  projectKey: string;
  projectId: string | null;
  serviceDeskId: string | null;
  kbSpaceId: string | null;
  kbSpaceKey: string | null;
  kbSpaceName: string | null;
  lastScanAt: number | null;
  summary: any;
  settings: DeskSettings;
}

export interface DeskSettings {
  lookbackDays: number;
  maxRequests: number;
  /** Leave requests created by the sample loader out of the analysis. */
  ignoreSample: boolean;
}

export const DEFAULT_SETTINGS: DeskSettings = { lookbackDays: 365, maxRequests: 1500, ignoreSample: false };

function parseJson<T>(v: unknown, fallback: T): T {
  if (v === null || v === undefined) return fallback;
  if (typeof v === 'string') {
    try {
      return JSON.parse(v) as T;
    } catch {
      return fallback;
    }
  }
  return v as T;
}

function num(v: unknown): number | null {
  if (v === null || v === undefined) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

const j = (v: unknown) => (v === undefined || v === null ? null : JSON.stringify(v));

async function exec<T = any>(query: string, ...params: unknown[]): Promise<T[]> {
  await ensureSchema();
  const res = await sql.prepare<T>(query).bindParams(...params).execute();
  return (Array.isArray(res.rows) ? res.rows : []) as T[];
}

/* ----------------------------------------------------------------- desk */

function toDesk(r: any): DeskRow {
  return {
    projectKey: r.project_key,
    projectId: r.project_id ?? null,
    serviceDeskId: r.service_desk_id ?? null,
    kbSpaceId: r.kb_space_id ?? null,
    kbSpaceKey: r.kb_space_key ?? null,
    kbSpaceName: r.kb_space_name ?? null,
    lastScanAt: num(r.last_scan_at),
    summary: parseJson(r.summary, null),
    settings: { ...DEFAULT_SETTINGS, ...parseJson(r.settings, {}) },
  };
}

export async function getDesk(projectKey: string): Promise<DeskRow | null> {
  const rows = await exec('SELECT * FROM desk WHERE project_key = ?', projectKey);
  return rows[0] ? toDesk(rows[0]) : null;
}

export async function listDesks(): Promise<DeskRow[]> {
  return (await exec('SELECT * FROM desk')).map(toDesk);
}

export async function saveDesk(d: Partial<DeskRow> & { projectKey: string }): Promise<DeskRow> {
  const current = (await getDesk(d.projectKey)) ?? {
    projectKey: d.projectKey,
    projectId: null,
    serviceDeskId: null,
    kbSpaceId: null,
    kbSpaceKey: null,
    kbSpaceName: null,
    lastScanAt: null,
    summary: null,
    settings: DEFAULT_SETTINGS,
  };
  const next: DeskRow = { ...current, ...d, settings: { ...current.settings, ...(d.settings ?? {}) } };
  await exec(
    `INSERT INTO desk (project_key, project_id, service_desk_id, kb_space_id, kb_space_key, kb_space_name, last_scan_at, summary, settings)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE project_id = VALUES(project_id), service_desk_id = VALUES(service_desk_id),
       kb_space_id = VALUES(kb_space_id), kb_space_key = VALUES(kb_space_key), kb_space_name = VALUES(kb_space_name),
       last_scan_at = VALUES(last_scan_at), summary = VALUES(summary), settings = VALUES(settings)`,
    next.projectKey,
    next.projectId,
    next.serviceDeskId,
    next.kbSpaceId,
    next.kbSpaceKey,
    next.kbSpaceName,
    next.lastScanAt,
    j(next.summary),
    j(next.settings),
  );
  return next;
}

/* ---------------------------------------------------------------- topics */

function toTopic(r: any): TopicRow {
  return {
    projectKey: r.project_key,
    id: r.id,
    label: r.label ?? '',
    topTerms: parseJson(r.top_terms, []),
    gapType: r.gap_type,
    reason: r.reason ?? '',
    status: r.status,
    requestCount: num(r.request_count) ?? 0,
    customerCount: num(r.customer_count) ?? 0,
    requestsAfterArticle: num(r.requests_after_article) ?? 0,
    requestsAfterArticleLinked: num(r.requests_after_article_linked) ?? 0,
    medianResolveHours: num(r.median_resolve_hours),
    totalResolveHours: num(r.total_resolve_hours),
    firstSeen: num(r.first_seen),
    lastSeen: num(r.last_seen),
    kbMatch: parseJson(r.kb_match, null),
    hiddenMatch: parseJson(r.hidden_match, null),
    centroid: parseJson(r.centroid, {}),
    questionCentroid: parseJson(r.question_centroid, {}),
    mergedIds: parseJson(r.merged_ids, []),
    draft: parseJson(r.draft, null),
    published: parseJson(r.published, null),
    priority: num(r.priority) ?? 0,
    active: Number(r.active) === 1,
    updatedAt: num(r.updated_at),
  };
}

const LIST_COLUMNS = `project_key, id, label, top_terms, gap_type, reason, status, request_count, customer_count,
  requests_after_article, requests_after_article_linked, median_resolve_hours, total_resolve_hours, first_seen, last_seen,
  kb_match, hidden_match, merged_ids, draft, published, priority, active, updated_at`;

/** Topics without their centroids (which only matching needs). */
export async function listTopics(projectKey: string, includeInactive = false): Promise<TopicRow[]> {
  const rows = await exec(
    `SELECT ${LIST_COLUMNS} FROM topic WHERE project_key = ? ${includeInactive ? '' : 'AND active = 1'} ORDER BY priority DESC, request_count DESC, id`,
    projectKey,
  );
  return rows.map(toTopic);
}

/** Active topics with their centroids, for matching new requests. */
export async function listTopicsForMatching(projectKey: string): Promise<TopicRow[]> {
  const rows = await exec(`SELECT * FROM topic WHERE project_key = ? AND active = 1 AND status <> 'dismissed'`, projectKey);
  return rows.map(toTopic);
}

export async function getTopic(projectKey: string, id: string): Promise<TopicRow | null> {
  const rows = await exec('SELECT * FROM topic WHERE project_key = ? AND id = ?', projectKey, id);
  return rows[0] ? toTopic(rows[0]) : null;
}

export interface TopicWrite {
  id: string;
  label: string;
  topTerms: string[];
  gapType: GapType;
  reason: string;
  requestCount: number;
  customerCount: number;
  requestsAfterArticle: number;
  requestsAfterArticleLinked: number;
  medianResolveHours: number | null;
  totalResolveHours: number;
  firstSeen: number | null;
  lastSeen: number | null;
  kbMatch: MatchInfo | null;
  hiddenMatch: MatchInfo | null;
  centroid: Record<string, number>;
  questionCentroid: Record<string, number>;
  priority: number;
}

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/**
 * Writes one scan's results. Analysis columns are replaced; reviewer state
 * (status, draft, publication, merges) is kept. Topics the scan no longer
 * finds are marked inactive rather than deleted, so their history stays.
 */
export async function writeScanResults(projectKey: string, topics: TopicWrite[], members: MemberRow[], now: number): Promise<void> {
  for (const batch of chunk(topics, 20)) {
    const placeholders = batch.map(() => '(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)').join(', ');
    const params: unknown[] = [];
    for (const t of batch) {
      params.push(
        projectKey,
        t.id,
        t.label.slice(0, 500),
        j(t.topTerms),
        t.gapType,
        t.reason,
        t.requestCount,
        t.customerCount,
        t.requestsAfterArticle,
        t.requestsAfterArticleLinked,
        t.medianResolveHours,
        t.totalResolveHours,
        t.firstSeen,
        t.lastSeen,
        j(t.kbMatch),
        j(t.hiddenMatch),
        j(t.centroid),
        j(t.questionCentroid),
        t.priority,
        now,
      );
    }
    await exec(
      `INSERT INTO topic (project_key, id, label, top_terms, gap_type, reason, request_count, customer_count,
         requests_after_article, requests_after_article_linked, median_resolve_hours, total_resolve_hours, first_seen, last_seen,
         kb_match, hidden_match, centroid, question_centroid, priority, active, updated_at)
       VALUES ${placeholders}
       ON DUPLICATE KEY UPDATE label = VALUES(label), top_terms = VALUES(top_terms), gap_type = VALUES(gap_type),
         reason = VALUES(reason), request_count = VALUES(request_count), customer_count = VALUES(customer_count),
         requests_after_article = VALUES(requests_after_article), requests_after_article_linked = VALUES(requests_after_article_linked),
         median_resolve_hours = VALUES(median_resolve_hours), total_resolve_hours = VALUES(total_resolve_hours),
         first_seen = VALUES(first_seen), last_seen = VALUES(last_seen), kb_match = VALUES(kb_match), hidden_match = VALUES(hidden_match),
         centroid = VALUES(centroid), question_centroid = VALUES(question_centroid), priority = VALUES(priority), active = 1,
         updated_at = VALUES(updated_at)`,
      ...params,
    );
  }
  const ids = topics.map((t) => t.id);
  if (ids.length > 0) {
    await exec(
      `UPDATE topic SET active = 0, updated_at = ? WHERE project_key = ? AND active = 1 AND id NOT IN (${ids.map(() => '?').join(', ')})`,
      now,
      projectKey,
      ...ids,
    );
  } else {
    await exec('UPDATE topic SET active = 0, updated_at = ? WHERE project_key = ? AND active = 1', now, projectKey);
  }

  await exec('DELETE FROM topic_request WHERE project_key = ?', projectKey);
  for (const batch of chunk(members, 100)) {
    const placeholders = batch.map(() => '(?, ?, ?, ?, ?, ?, ?, ?, ?)').join(', ');
    const params: unknown[] = [];
    for (const m of batch) {
      params.push(projectKey, m.topicId, m.issueKey, m.summary.slice(0, 500), m.reporterId, m.created, m.resolved, m.similarity, j(m.linkedPageIds));
    }
    await exec(
      `INSERT INTO topic_request (project_key, topic_id, issue_key, summary, reporter_id, created, resolved, similarity, linked_page_ids)
       VALUES ${placeholders}`,
      ...params,
    );
  }
}

function toMember(r: any): MemberRow {
  return {
    topicId: r.topic_id,
    issueKey: r.issue_key,
    summary: r.summary ?? '',
    reporterId: r.reporter_id ?? '',
    created: num(r.created) ?? 0,
    resolved: num(r.resolved),
    similarity: num(r.similarity) ?? 0,
    linkedPageIds: parseJson(r.linked_page_ids, []),
  };
}

export async function topicMembers(projectKey: string, topicId: string): Promise<MemberRow[]> {
  const rows = await exec(
    'SELECT * FROM topic_request WHERE project_key = ? AND topic_id = ? ORDER BY similarity DESC, issue_key',
    projectKey,
    topicId,
  );
  return rows.map(toMember);
}

/** Membership of every active topic, for carrying ids over to the next scan. */
export async function previousMemberships(projectKey: string): Promise<Array<{ id: string; requestKeys: string[]; mergedIds: string[] }>> {
  const topics = await exec('SELECT id, merged_ids FROM topic WHERE project_key = ? AND active = 1', projectKey);
  const members = await exec('SELECT topic_id, issue_key FROM topic_request WHERE project_key = ?', projectKey);
  const byTopic = new Map<string, string[]>();
  for (const m of members) {
    const list = byTopic.get(m.topic_id) ?? [];
    list.push(m.issue_key);
    byTopic.set(m.topic_id, list);
  }
  return topics.map((t: any) => ({ id: t.id, requestKeys: byTopic.get(t.id) ?? [], mergedIds: parseJson(t.merged_ids, []) }));
}

export async function topicForIssue(projectKey: string, issueKey: string): Promise<string | null> {
  const rows = await exec('SELECT topic_id FROM topic_request WHERE project_key = ? AND issue_key = ? LIMIT 1', projectKey, issueKey);
  return rows[0]?.topic_id ?? null;
}

export async function setTopicStatus(projectKey: string, id: string, status: TopicStatus, now: number): Promise<void> {
  await exec('UPDATE topic SET status = ?, updated_at = ? WHERE project_key = ? AND id = ?', status, now, projectKey, id);
}

export async function setDraft(projectKey: string, id: string, draft: DraftInfo | null, now: number): Promise<void> {
  await exec(
    'UPDATE topic SET draft = ?, status = ?, updated_at = ? WHERE project_key = ? AND id = ?',
    j(draft),
    draft ? 'drafting' : 'open',
    now,
    projectKey,
    id,
  );
}

export async function setPublished(projectKey: string, id: string, published: PublishedInfo, now: number): Promise<void> {
  await exec(
    `UPDATE topic SET published = ?, status = 'published', updated_at = ? WHERE project_key = ? AND id = ?`,
    j(published),
    now,
    projectKey,
    id,
  );
}

/** Folds `absorbedId` into `survivorId`; the next scan re-merges them. */
export async function mergeTopics(projectKey: string, survivorId: string, absorbedId: string, now: number): Promise<void> {
  const survivor = await getTopic(projectKey, survivorId);
  const absorbed = await getTopic(projectKey, absorbedId);
  if (!survivor || !absorbed) throw new Error('Both topics must exist to merge them.');
  const mergedIds = [...new Set([...survivor.mergedIds, absorbedId, ...absorbed.mergedIds])];
  const existing = new Set((await topicMembers(projectKey, survivorId)).map((m) => m.issueKey));
  const moving = (await topicMembers(projectKey, absorbedId)).filter((m) => !existing.has(m.issueKey));
  for (const m of moving) {
    await exec(
      `INSERT INTO topic_request (project_key, topic_id, issue_key, summary, reporter_id, created, resolved, similarity, linked_page_ids)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      projectKey,
      survivorId,
      m.issueKey,
      m.summary,
      m.reporterId,
      m.created,
      m.resolved,
      m.similarity,
      j(m.linkedPageIds),
    );
  }
  await exec('DELETE FROM topic_request WHERE project_key = ? AND topic_id = ?', projectKey, absorbedId);
  const reporters = new Set([...(await topicMembers(projectKey, survivorId)).map((m) => m.reporterId)]);
  await exec(
    `UPDATE topic SET merged_ids = ?, request_count = request_count + ?, customer_count = ?, updated_at = ? WHERE project_key = ? AND id = ?`,
    j(mergedIds),
    moving.length,
    reporters.size,
    now,
    projectKey,
    survivorId,
  );
  await exec('UPDATE topic SET active = 0, updated_at = ? WHERE project_key = ? AND id = ?', now, projectKey, absorbedId);
}

export async function excludeRequest(projectKey: string, topicId: string, issueKey: string, actor: string, now: number): Promise<void> {
  await exec(
    `INSERT INTO exclusion (project_key, topic_id, issue_key, created_by, created_at) VALUES (?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE created_by = VALUES(created_by), created_at = VALUES(created_at)`,
    projectKey,
    topicId,
    issueKey,
    actor,
    now,
  );
  await exec('DELETE FROM topic_request WHERE project_key = ? AND topic_id = ? AND issue_key = ?', projectKey, topicId, issueKey);
  await exec(
    'UPDATE topic SET request_count = GREATEST(request_count - 1, 0), updated_at = ? WHERE project_key = ? AND id = ?',
    now,
    projectKey,
    topicId,
  );
}

export async function listExclusions(projectKey: string): Promise<Map<string, Set<string>>> {
  const rows = await exec('SELECT topic_id, issue_key FROM exclusion WHERE project_key = ?', projectKey);
  const out = new Map<string, Set<string>>();
  for (const r of rows) {
    const set = out.get(r.topic_id) ?? new Set<string>();
    set.add(r.issue_key);
    out.set(r.topic_id, set);
  }
  return out;
}

/** Removes everything stored for a project (used after removing sample data). */
export async function clearProject(projectKey: string): Promise<void> {
  await exec('DELETE FROM topic_request WHERE project_key = ?', projectKey);
  await exec('DELETE FROM exclusion WHERE project_key = ?', projectKey);
  await exec('DELETE FROM topic WHERE project_key = ?', projectKey);
}

/* -------------------------------------------------------------- activity */

export interface ActivityRow {
  id: string;
  topicId: string | null;
  kind: string;
  actor: string | null;
  detail: any;
  at: number;
}

export async function addActivity(
  projectKey: string,
  kind: string,
  opts: { topicId?: string | null; actor?: string | null; detail?: unknown; at?: number } = {},
): Promise<void> {
  const at = opts.at ?? Date.now();
  const id = `${at.toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  await exec(
    'INSERT INTO activity (id, project_key, topic_id, kind, actor, detail, at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    id,
    projectKey,
    opts.topicId ?? null,
    kind,
    opts.actor ?? null,
    j(opts.detail ?? null),
    at,
  );
}

export async function listActivity(projectKey: string, limit = 30): Promise<ActivityRow[]> {
  const rows = await exec(
    `SELECT id, topic_id, kind, actor, detail, at FROM activity WHERE project_key = ? ORDER BY at DESC LIMIT ${Math.max(1, Math.min(200, Math.floor(limit)))}`,
    projectKey,
  );
  return rows.map((r: any) => ({ id: r.id, topicId: r.topic_id ?? null, kind: r.kind, actor: r.actor ?? null, detail: parseJson(r.detail, null), at: num(r.at) ?? 0 }));
}
