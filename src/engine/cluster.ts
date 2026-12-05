import { centroid, cosine, IdfModel, normalize, truncate } from './tfidf';
import { answerText, requestText, SurfaceForms, terms } from './text';
import { RequestDoc, Topic, Vector } from './types';

export interface ClusterOptions {
  /** Minimum similarity between a seed request and a request it pulls in. */
  joinThreshold: number;
  /** Minimum similarity to a topic centroid during refinement. */
  assignThreshold: number;
  /** Topics smaller than this are not reported. */
  minTopicSize: number;
  refinePasses: number;
  /** Number of centroid terms stored per topic. */
  centroidTerms: number;
  /**
   * Weight of the agents' answer in a request's vector. Requests answered the
   * same way are the same knowledge gap even when customers word them differently.
   */
  answerWeight: number;
}

export const DEFAULT_CLUSTER_OPTIONS: ClusterOptions = {
  joinThreshold: 0.27,
  assignThreshold: 0.22,
  minTopicSize: 3,
  refinePasses: 3,
  centroidTerms: 40,
  answerWeight: 0.4,
};

export interface DraftTopic extends Omit<Topic, 'id'> {
  /** Key of the member closest to the centroid. */
  representativeKey: string;
}

export interface ClusterResult {
  model: IdfModel;
  vectors: Map<string, Vector>;
  topics: DraftTopic[];
}

/**
 * Groups requests that ask the same question.
 *
 * Density-seeded greedy grouping followed by centroid refinement: the request
 * with the most close neighbours seeds the first group, its unassigned
 * neighbours join it, and so on; then every request is reassigned to its
 * nearest centroid (or to none) for a few passes. It is deterministic for a
 * given input order, which keeps topic ids stable between scans.
 */
export function clusterRequests(
  requests: RequestDoc[],
  opts: ClusterOptions = DEFAULT_CLUSTER_OPTIONS,
): ClusterResult {
  const sorted = [...requests].sort((a, b) => a.key.localeCompare(b.key, 'en', { numeric: true }));
  const surface = new SurfaceForms();
  const questionTerms = sorted.map((r) => terms(requestText(r.summary, r.description), surface));
  const answerTerms = sorted.map((r) => terms(r.replies.map((x) => answerText(x.text)).join('\n')));
  const model = IdfModel.fit([...questionTerms, ...answerTerms.filter((t) => t.length > 0)]);
  const questionVecs = questionTerms.map((t) => model.vectorize(t));
  const vecs = questionVecs.map((q, i) => blend(q, model.vectorize(answerTerms[i]), opts.answerWeight));
  const n = sorted.length;

  // Neighbour lists above the join threshold.
  const neighbours: Array<Array<[number, number]>> = Array.from({ length: n }, () => []);
  for (let i = 0; i < n; i++) {
    if (vecs[i].size === 0) continue;
    for (let j = i + 1; j < n; j++) {
      const s = cosine(vecs[i], vecs[j]);
      if (s >= opts.joinThreshold) {
        neighbours[i].push([j, s]);
        neighbours[j].push([i, s]);
      }
    }
  }
  const density = neighbours.map((nb) => nb.reduce((acc, [, s]) => acc + s, 0));
  const order = [...Array(n).keys()].sort((a, b) => density[b] - density[a] || a - b);

  const assignment = new Int32Array(n).fill(-1);
  let groups: number[][] = [];
  for (const seed of order) {
    if (assignment[seed] !== -1 || neighbours[seed].length === 0) continue;
    const members = [seed];
    for (const [j] of neighbours[seed].sort((x, y) => y[1] - x[1] || x[0] - y[0])) {
      if (assignment[j] === -1) members.push(j);
    }
    if (members.length < 2) continue;
    for (const m of members) assignment[m] = groups.length;
    groups.push(members);
  }

  groups = refine(groups, vecs, assignment, opts);
  // Groups too small to report would otherwise hold on to members that belong
  // to a real topic; dissolve them and let their members find a home.
  const kept = groups.filter((g) => g.length >= opts.minTopicSize);
  if (kept.length !== groups.length) {
    assignment.fill(-1);
    kept.forEach((g, gi) => g.forEach((i) => (assignment[i] = gi)));
    groups = refine(kept, vecs, assignment, opts);
  }

  const topics: DraftTopic[] = [];
  for (const g of groups) {
    if (g.length < opts.minTopicSize) continue;
    const cent = centroid(g.map((i) => vecs[i]));
    const sims = g.map((i) => [i, cosine(vecs[i], cent)] as [number, number]);
    sims.sort((a, b) => b[1] - a[1] || a[0] - b[0]);
    const memberSimilarity: Record<string, number> = {};
    for (const [i, s] of sims) memberSimilarity[sorted[i].key] = Number(s.toFixed(4));
    const rep = sorted[sims[0][0]];
    const questionCent = centroid(g.map((i) => questionVecs[i]));
    topics.push({
      label: labelFor(rep.summary),
      topTerms: topTerms(questionCent, 6).map((t) => surface.display(t)),
      centroid: truncate(cent, opts.centroidTerms),
      questionCentroid: truncate(questionCent, opts.centroidTerms),
      requestKeys: sims.map(([i]) => sorted[i].key),
      memberSimilarity,
      representativeKey: rep.key,
    });
  }
  topics.sort((a, b) => b.requestKeys.length - a.requestKeys.length || a.representativeKey.localeCompare(b.representativeKey));

  const vectors = new Map<string, Vector>();
  sorted.forEach((r, i) => vectors.set(r.key, vecs[i]));
  return { model, vectors, topics };
}

/** Reassigns every request to its nearest centroid, or to none, until stable. */
function refine(groups: number[][], vecs: Vector[], assignment: Int32Array, opts: ClusterOptions): number[][] {
  for (let pass = 0; pass < opts.refinePasses; pass++) {
    const cents = groups.map((g) => centroid(g.map((i) => vecs[i])));
    const next: number[][] = groups.map(() => []);
    let changed = false;
    for (let i = 0; i < vecs.length; i++) {
      let best = -1;
      let bestSim = opts.assignThreshold;
      for (let g = 0; g < cents.length; g++) {
        const s = cosine(vecs[i], cents[g]);
        if (s > bestSim + 1e-12) {
          best = g;
          bestSim = s;
        }
      }
      if (best !== assignment[i]) changed = true;
      assignment[i] = best;
      if (best >= 0) next[best].push(i);
    }
    groups = next.filter((g) => g.length > 0);
    assignment.fill(-1);
    groups.forEach((g, gi) => g.forEach((i) => (assignment[i] = gi)));
    if (!changed) break;
  }
  return groups;
}

/** Weighted sum of a question vector and an answer vector, renormalised. */
export function blend(question: Vector, answer: Vector, answerWeight: number): Vector {
  if (answer.size === 0) return question;
  if (question.size === 0) return answer;
  const out: Vector = new Map();
  for (const [t, w] of question) out.set(t, w * (1 - answerWeight));
  for (const [t, w] of answer) out.set(t, (out.get(t) ?? 0) + w * answerWeight);
  return normalize(out);
}

/** Heaviest terms, bigrams first when they are nearly as heavy as the words inside them. */
export function topTerms(v: Vector, n: number): string[] {
  const entries = [...v.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const picked: string[] = [];
  for (const [term] of entries) {
    if (picked.length >= n) break;
    if (term.includes(' ')) {
      picked.push(term);
    } else if (!picked.some((p) => p.split(' ').includes(term))) {
      picked.push(term);
    }
  }
  return picked;
}

export function labelFor(summary: string): string {
  const clean = summary.replace(/\s+/g, ' ').trim();
  return clean.length > 90 ? `${clean.slice(0, 87).trimEnd()}...` : clean;
}
