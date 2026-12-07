import { kvs } from '@forge/kvs';

/** Small per-project state kept in the Key-Value Store rather than SQL. */

export type JobKind = 'scan' | 'sample-load' | 'sample-remove';

export interface JobState {
  kind: JobKind;
  status: 'queued' | 'running' | 'done' | 'failed';
  queuedAt: number;
  startedAt?: number;
  finishedAt?: number;
  /** Human-readable progress or failure message. */
  message?: string;
  requestedBy?: string;
}

const jobKey = (projectKey: string) => `job:${projectKey}`;

export async function getJob(projectKey: string): Promise<JobState | null> {
  return ((await kvs.get(jobKey(projectKey))) as JobState | undefined) ?? null;
}

export async function setJob(projectKey: string, state: JobState): Promise<void> {
  await kvs.set(jobKey(projectKey), state);
}

export async function updateJob(projectKey: string, patch: Partial<JobState>): Promise<void> {
  const current = await getJob(projectKey);
  if (!current) return;
  await setJob(projectKey, { ...current, ...patch });
}

/** A job counts as stuck when it has not finished long after a consumer's maximum run time. */
export function isJobActive(job: JobState | null, now = Date.now()): boolean {
  if (!job) return false;
  if (job.status !== 'queued' && job.status !== 'running') return false;
  return now - (job.startedAt ?? job.queuedAt) < 16 * 60 * 1000;
}

/* ------------------------------------------------------------ idf model */

export interface StoredModel {
  docCount: number;
  idf: Record<string, number>;
}

const modelKey = (projectKey: string) => `model:${projectKey}`;
/** KVS values are capped at 240 KiB; stay well below it. */
const MODEL_MAX_TERMS = 6000;

export function compactModel(model: StoredModel): StoredModel {
  const entries = Object.entries(model.idf);
  if (entries.length <= MODEL_MAX_TERMS) return model;
  // Keep the most common terms (lowest idf); rare terms barely move a match.
  entries.sort((a, b) => a[1] - b[1]);
  return { docCount: model.docCount, idf: Object.fromEntries(entries.slice(0, MODEL_MAX_TERMS)) };
}

export async function saveModel(projectKey: string, model: StoredModel): Promise<void> {
  await kvs.set(modelKey(projectKey), compactModel(model));
}

export async function loadModel(projectKey: string): Promise<StoredModel | null> {
  return ((await kvs.get(modelKey(projectKey))) as StoredModel | undefined) ?? null;
}

/* ------------------------------------------------------- sample registry */

export interface SampleRegistry {
  projectKey: string;
  issueKeys: string[];
  pageIds: string[];
  customerAccountIds: string[];
  createdCustomers: Array<{ accountId: string; email: string }>;
  loadedAt: number;
  loadedBy: string;
}

const sampleKey = (projectKey: string) => `sample:${projectKey}`;

export async function getSampleRegistry(projectKey: string): Promise<SampleRegistry | null> {
  return ((await kvs.get(sampleKey(projectKey))) as SampleRegistry | undefined) ?? null;
}

export async function saveSampleRegistry(reg: SampleRegistry): Promise<void> {
  await kvs.set(sampleKey(reg.projectKey), reg);
}

export async function deleteSampleRegistry(projectKey: string): Promise<void> {
  await kvs.delete(sampleKey(projectKey));
}

/* ------------------------------------------------------------ LLM budget */

export interface LlmUsage {
  month: string;
  inputTokens: number;
  outputTokens: number;
  calls: number;
}

export interface LlmSettings {
  /** Monthly output+input token cap for this installation. 0 disables AI drafting. */
  monthlyTokenCap: number;
}

export const DEFAULT_LLM_SETTINGS: LlmSettings = { monthlyTokenCap: 400_000 };

const monthOf = (now: number) => new Date(now).toISOString().slice(0, 7);

export async function getLlmUsage(now = Date.now()): Promise<LlmUsage> {
  const month = monthOf(now);
  const stored = (await kvs.get(`llm-usage:${month}`)) as LlmUsage | undefined;
  return stored ?? { month, inputTokens: 0, outputTokens: 0, calls: 0 };
}

export async function recordLlmUsage(input: number, output: number, now = Date.now()): Promise<LlmUsage> {
  const usage = await getLlmUsage(now);
  const next = { ...usage, inputTokens: usage.inputTokens + input, outputTokens: usage.outputTokens + output, calls: usage.calls + 1 };
  await kvs.set(`llm-usage:${usage.month}`, next);
  return next;
}

export async function getLlmSettings(): Promise<LlmSettings> {
  return { ...DEFAULT_LLM_SETTINGS, ...(((await kvs.get('llm-settings')) as Partial<LlmSettings> | undefined) ?? {}) };
}

export async function saveLlmSettings(s: LlmSettings): Promise<void> {
  await kvs.set('llm-settings', s);
}
