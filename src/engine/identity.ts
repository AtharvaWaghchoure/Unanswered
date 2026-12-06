import { DraftTopic } from './cluster';
import { Topic } from './types';

/** Membership of a topic from the previous scan. */
export interface PreviousTopic {
  id: string;
  requestKeys: string[];
  /** Topic ids that a reviewer merged into this one. */
  mergedIds: string[];
}

export interface ReviewerRules {
  /** topicId -> request keys a reviewer removed from that topic. */
  excluded: Map<string, Set<string>>;
}

function jaccard(a: Set<string>, b: Set<string>): number {
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  const union = a.size + b.size - inter;
  return union === 0 ? 0 : inter / union;
}

/** Share of `a` that is also in `b`. */
function containment(a: Set<string>, b: Set<string>): number {
  if (a.size === 0) return 0;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  return inter / a.size;
}

/** FNV-1a, enough to derive short deterministic ids. */
export function shortHash(input: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

/**
 * Gives each new topic the id of the previous topic it mostly matches, so that
 * reviewer decisions (dismissals, drafts, publications) survive a rescan.
 *
 * When two new topics both match a previous topic that a reviewer had built by
 * merging, they are merged again. Otherwise the larger one keeps the id and
 * the smaller one gets a fresh id.
 */
export function assignTopicIds(
  projectKey: string,
  drafts: DraftTopic[],
  previous: PreviousTopic[],
  rules: ReviewerRules = { excluded: new Map() },
  minOverlap = 0.3,
): Topic[] {
  const prevSets = previous.map((p) => ({ prev: p, keys: new Set(p.requestKeys) }));
  const candidates = drafts.map((d) => {
    const keys = new Set(d.requestKeys);
    let best: PreviousTopic | null = null;
    let bestScore = minOverlap;
    for (const { prev, keys: pk } of prevSets) {
      // A merged topic is a union, so a part of it overlaps little by Jaccard;
      // measure how much of the new topic sits inside it instead.
      const s = prev.mergedIds.length > 0 ? Math.max(jaccard(keys, pk), containment(keys, pk) * 0.9) : jaccard(keys, pk);
      if (s >= bestScore) {
        best = prev;
        bestScore = s;
      }
    }
    return { draft: d, match: best, score: bestScore };
  });

  const byPrevId = new Map<string, typeof candidates>();
  for (const c of candidates) {
    if (!c.match) continue;
    const list = byPrevId.get(c.match.id) ?? [];
    list.push(c);
    byPrevId.set(c.match.id, list);
  }

  const used = new Set<string>();
  const result: Topic[] = [];
  const absorbed = new Set<DraftTopic>();

  for (const [prevId, list] of byPrevId) {
    list.sort((a, b) => b.draft.requestKeys.length - a.draft.requestKeys.length || b.score - a.score);
    const prev = list[0].match!;
    let main = list[0].draft;
    if (prev.mergedIds.length > 0 && list.length > 1) {
      main = mergeDrafts(list.map((c) => c.draft));
      for (const c of list) absorbed.add(c.draft);
    } else {
      absorbed.add(main);
    }
    result.push(finalize(prevId, main));
    used.add(prevId);
  }

  for (const c of candidates) {
    if (absorbed.has(c.draft)) continue;
    let id = `t${shortHash(`${projectKey}:${c.draft.representativeKey}`)}`;
    let suffix = 1;
    while (used.has(id)) id = `t${shortHash(`${projectKey}:${c.draft.representativeKey}:${suffix++}`)}`;
    used.add(id);
    result.push(finalize(id, c.draft));
  }

  // Apply "not this topic" decisions.
  for (const topic of result) {
    const excluded = rules.excluded.get(topic.id);
    if (!excluded || excluded.size === 0) continue;
    topic.requestKeys = topic.requestKeys.filter((k) => !excluded.has(k));
    for (const k of excluded) delete topic.memberSimilarity[k];
  }

  return result
    .filter((t) => t.requestKeys.length > 0)
    .sort((a, b) => b.requestKeys.length - a.requestKeys.length || a.id.localeCompare(b.id));
}

function finalize(id: string, d: DraftTopic): Topic {
  return {
    id,
    label: d.label,
    topTerms: d.topTerms,
    centroid: d.centroid,
    questionCentroid: d.questionCentroid,
    requestKeys: [...d.requestKeys],
    memberSimilarity: { ...d.memberSimilarity },
  };
}

/** Merges topics: the largest one's label and centroid lead. */
export function mergeDrafts(drafts: DraftTopic[]): DraftTopic {
  const sorted = [...drafts].sort((a, b) => b.requestKeys.length - a.requestKeys.length);
  const lead = sorted[0];
  const memberSimilarity: Record<string, number> = {};
  for (const d of sorted) Object.assign(memberSimilarity, d.memberSimilarity);
  const keys = Object.keys(memberSimilarity).sort((a, b) => memberSimilarity[b] - memberSimilarity[a]);
  return { ...lead, requestKeys: keys, memberSimilarity };
}
