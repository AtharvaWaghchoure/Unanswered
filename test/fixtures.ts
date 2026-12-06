import { extractPageIds } from '../src/engine/text';
import { ArticleDoc, RequestDoc } from '../src/engine/types';
import { SAMPLE_PAGES, SAMPLE_TOPICS } from '../src/sample/data';

export const PAGE_IDS: Record<string, string> = { '2fa': '9001', 'new-employee': '9002', 'tax-forms-internal': '9101' };

const BASE = 'https://example.atlassian.net/wiki';

export function pageUrl(slug: string): string {
  const page = SAMPLE_PAGES.find((p) => p.slug === slug)!;
  const space = page.kind === 'article' ? 'KB' : 'OPS';
  return `${BASE}/spaces/${space}/pages/${PAGE_IDS[slug]}/${encodeURIComponent(page.title)}`;
}

export function fillPlaceholders(text: string): string {
  return text.replace(/\{\{(article|internal):([a-z0-9-]+)\}\}/g, (_, _kind, slug) => pageUrl(slug));
}

/**
 * The sample desk as the scan would see it: requests created in "phase"
 * order around the moment the articles were published (2026-12-01).
 */
export function sampleDesk(): { requests: RequestDoc[]; kb: ArticleDoc[]; other: ArticleDoc[]; slugOf: Map<string, string> } {
  const requests: RequestDoc[] = [];
  const slugOf = new Map<string, string>();
  let n = 1;
  let before = Date.parse('2026-11-20T09:00:00Z');
  let after = Date.parse('2026-12-02T09:00:00Z');
  for (const topic of SAMPLE_TOPICS) {
    topic.requests.forEach((r, i) => {
      const t = topic.phase === 'beforeArticles' ? (before += 3_600_000) : (after += 3_600_000);
      const key = `SUP-${n++}`;
      slugOf.set(key, topic.slug);
      const reply = fillPlaceholders(r.reply);
      requests.push({
        key,
        summary: r.summary,
        description: r.description,
        reporterId: `customer-${(i % 4) + 1}`,
        created: new Date(t).toISOString(),
        resolved: new Date(t + 5 * 3_600_000).toISOString(),
        replies: [{ authorId: 'agent-1', created: new Date(t + 3_600_000).toISOString(), text: reply, linkedPageIds: extractPageIds(reply) }],
      });
    });
  }
  const toDoc = (slug: string): ArticleDoc => {
    const p = SAMPLE_PAGES.find((x) => x.slug === slug)!;
    return {
      id: PAGE_IDS[slug],
      title: p.title,
      text: p.body.replace(/<[^>]+>/g, ' '),
      url: pageUrl(slug),
      spaceKey: p.kind === 'article' ? 'KB' : 'OPS',
      created: '2026-12-01T00:00:00Z',
      inKnowledgeBase: p.kind === 'article',
    };
  };
  return {
    requests,
    kb: SAMPLE_PAGES.filter((p) => p.kind === 'article').map((p) => toDoc(p.slug)),
    other: SAMPLE_PAGES.filter((p) => p.kind === 'internal').map((p) => toDoc(p.slug)),
    slugOf,
  };
}
