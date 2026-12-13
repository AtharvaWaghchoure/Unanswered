import { invoke } from '@forge/bridge';

export type Result<T> = { ok: true; data: T } | { ok: false; error: string };

/** Calls a resolver and unwraps the { ok, data | error } envelope. */
export async function call<T>(name: string, payload: Record<string, unknown>): Promise<T> {
  const res = (await invoke(name, payload)) as Result<T>;
  if (!res || typeof res !== 'object') throw new Error('No response from the app.');
  if (!res.ok) throw new Error(res.error);
  return res.data;
}

export const GAP_LABEL: Record<string, string> = {
  missing: 'Missing',
  hidden: 'Hidden',
  failing: 'Not working',
  covered: 'Covered',
};

export const GAP_APPEARANCE: Record<string, 'removed' | 'moved' | 'inprogress' | 'success' | 'default'> = {
  missing: 'removed',
  hidden: 'moved',
  failing: 'inprogress',
  covered: 'success',
};

export const GAP_EXPLAINER: Record<string, string> = {
  missing: 'Customers keep asking this and no page answers it.',
  hidden: 'The answer exists, but on an internal page customers cannot search.',
  failing: 'There is an article, but requests keep arriving after it was published.',
  covered: 'An article answers this and the question has stopped arriving.',
};

export function relative(ms: number | null | undefined): string {
  if (!ms) return '—';
  const diff = Date.now() - ms;
  const min = Math.round(diff / 60_000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  const h = Math.round(min / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  if (d < 45) return `${d} d ago`;
  return new Date(ms).toISOString().slice(0, 10);
}

export function day(ms: number | null | undefined): string {
  return ms ? new Date(ms).toISOString().slice(0, 10) : '—';
}

export function hours(h: number | null | undefined): string {
  if (h === null || h === undefined) return '—';
  if (h < 0.25) return 'under 15 min';
  if (h < 1) return `${Math.round(h * 60)} min`;
  if (h < 48) return `${h.toFixed(1)} h`;
  return `${(h / 24).toFixed(1)} days`;
}

export function pct(x: number | null | undefined): string {
  return x === null || x === undefined ? '—' : `${Math.round(x * 100)}%`;
}

export function plural(n: number, word: string, many = `${word}s`): string {
  return `${n} ${n === 1 ? word : many}`;
}
