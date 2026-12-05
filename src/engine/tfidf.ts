import { Vector } from './types';

/**
 * TF-IDF over term lists. Forge LLMs offer no embeddings, so similarity is
 * lexical: sublinear term frequency times smoothed inverse document frequency,
 * normalised so that cosine similarity is a dot product.
 */
export class IdfModel {
  readonly docCount: number;
  private readonly idf: Map<string, number>;
  /** IDF given to terms the model has never seen. */
  readonly unseenIdf: number;

  constructor(docCount: number, idf: Map<string, number>) {
    this.docCount = docCount;
    this.idf = idf;
    this.unseenIdf = Math.log((1 + docCount) / 1) + 1;
  }

  static fit(docs: string[][]): IdfModel {
    const df = new Map<string, number>();
    for (const doc of docs) {
      for (const term of new Set(doc)) df.set(term, (df.get(term) ?? 0) + 1);
    }
    const n = docs.length;
    const idf = new Map<string, number>();
    for (const [term, count] of df) idf.set(term, Math.log((1 + n) / (1 + count)) + 1);
    return new IdfModel(n, idf);
  }

  weight(term: string): number {
    return this.idf.get(term) ?? this.unseenIdf;
  }

  has(term: string): boolean {
    return this.idf.has(term);
  }

  /** Serialises only terms seen in at least two documents, to keep storage small. */
  toJSON(minDf = 2): { docCount: number; idf: Record<string, number> } {
    const maxIdf = Math.log((1 + this.docCount) / (1 + minDf)) + 1;
    const out: Record<string, number> = {};
    for (const [term, value] of this.idf) {
      if (value <= maxIdf + 1e-9) out[term] = Number(value.toFixed(4));
    }
    return { docCount: this.docCount, idf: out };
  }

  static fromJSON(json: { docCount: number; idf: Record<string, number> }): IdfModel {
    return new IdfModel(json.docCount, new Map(Object.entries(json.idf)));
  }

  vectorize(termList: string[]): Vector {
    const tf = new Map<string, number>();
    for (const t of termList) tf.set(t, (tf.get(t) ?? 0) + 1);
    const v: Vector = new Map();
    for (const [t, count] of tf) {
      // Bigrams carry more topical signal than single words.
      const boost = t.includes(' ') ? 1.5 : 1;
      v.set(t, (1 + Math.log(count)) * this.weight(t) * boost);
    }
    return normalize(v);
  }
}

export function normalize(v: Vector): Vector {
  let sum = 0;
  for (const w of v.values()) sum += w * w;
  const norm = Math.sqrt(sum);
  if (norm === 0) return new Map(v);
  const out: Vector = new Map();
  for (const [t, w] of v) out.set(t, w / norm);
  return out;
}

export function cosine(a: Vector, b: Vector): number {
  const [small, large] = a.size <= b.size ? [a, b] : [b, a];
  let dot = 0;
  for (const [t, w] of small) {
    const o = large.get(t);
    if (o !== undefined) dot += w * o;
  }
  return dot;
}

/** Normalised mean of vectors. */
export function centroid(vectors: Vector[]): Vector {
  const sum: Vector = new Map();
  for (const v of vectors) {
    for (const [t, w] of v) sum.set(t, (sum.get(t) ?? 0) + w);
  }
  return normalize(sum);
}

/** Keeps the heaviest `n` terms, then renormalises. Used to store centroids compactly. */
export function truncate(v: Vector, n: number): Vector {
  const top = [...v.entries()].sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0])).slice(0, n);
  return normalize(new Map(top));
}

export function vectorToObject(v: Vector): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [t, w] of v) out[t] = Number(w.toFixed(5));
  return out;
}

export function vectorFromObject(o: Record<string, number> | null | undefined): Vector {
  return new Map(Object.entries(o ?? {}));
}
