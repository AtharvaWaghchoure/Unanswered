import { describe, expect, it } from 'vitest';
import { analyzeDesk } from '../src/engine/analyze';
import { adfToText } from '../src/engine/adf';
import { clusterRequests } from '../src/engine/cluster';
import { assignTopicIds } from '../src/engine/identity';
import { extractPageIds, stem, stripPleasantries, terms } from '../src/engine/text';
import { cosine, IdfModel } from '../src/engine/tfidf';
import { SAMPLE_TOPICS } from '../src/sample/data';
import { sampleDesk } from './fixtures';

describe('text', () => {
  it('stems common inflections to the same root', () => {
    expect(stem('resetting')).toBe(stem('reset'));
    expect(stem('resets')).toBe(stem('reset'));
    expect(stem('payslips')).toBe(stem('payslip'));
    expect(stem('downloading')).toBe(stem('download'));
  });

  it('drops greetings and signatures', () => {
    const text = 'Hi team,\nMy payslip is blank.\nThanks,\nAlex\nAcme Corp';
    expect(stripPleasantries(text)).toBe('My payslip is blank.');
  });

  it('removes support noise words and keeps bigrams', () => {
    const t = terms('Please help: payslip PDF download is blank');
    expect(t).not.toContain('help');
    expect(t).toContain('payslip pdf');
  });

  it('extracts Confluence page ids from wiki and portal links', () => {
    const text =
      'See https://x.atlassian.net/wiki/spaces/KB/pages/12345/Reset and ' +
      'https://x.atlassian.net/servicedesk/customer/kb/view/67890 or ' +
      'https://x.atlassian.net/wiki/pages/viewpage.action?pageId=555 and ' +
      'https://x.atlassian.net/servicedesk/customer/portal/2/article/777';
    expect(extractPageIds(text).sort()).toEqual(['12345', '555', '67890', '777']);
  });
});

describe('adf', () => {
  it('flattens paragraphs and keeps link targets', () => {
    const doc = {
      type: 'doc',
      version: 1,
      content: [
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: 'Read ' },
            { type: 'text', text: 'this article', marks: [{ type: 'link', attrs: { href: 'https://x.atlassian.net/wiki/spaces/KB/pages/42/A' } }] },
          ],
        },
        { type: 'paragraph', content: [{ type: 'inlineCard', attrs: { url: 'https://x.atlassian.net/wiki/spaces/KB/pages/43/B' } }] },
      ],
    };
    const text = adfToText(doc);
    expect(text).toContain('Read this article');
    expect(extractPageIds(text).sort()).toEqual(['42', '43']);
  });
});

describe('tfidf', () => {
  it('scores identical documents at 1 and disjoint ones at 0', () => {
    const docs = [terms('payslip pdf blank'), terms('bank details cutoff'), terms('payslip pdf blank')];
    const m = IdfModel.fit(docs);
    expect(cosine(m.vectorize(docs[0]), m.vectorize(docs[2]))).toBeCloseTo(1, 6);
    expect(cosine(m.vectorize(docs[0]), m.vectorize(docs[1]))).toBe(0);
  });

  it('round-trips through JSON for terms seen at least twice', () => {
    const m = IdfModel.fit([['a', 'b'], ['a'], ['c']]);
    const back = IdfModel.fromJSON(m.toJSON());
    expect(back.weight('a')).toBeCloseTo(m.weight('a'), 3);
    expect(back.has('c')).toBe(false);
  });
});

describe('clustering the sample desk', () => {
  const desk = sampleDesk();
  const { topics } = clusterRequests(desk.requests);

  it('finds one topic per repeated sample question', () => {
    const expectedSlugs = SAMPLE_TOPICS.filter((t) => t.expected !== 'noise').map((t) => t.slug).sort();
    const found = topics.map((t) => {
      const slugs = new Set(t.requestKeys.map((k) => desk.slugOf.get(k)));
      expect(slugs.size, `topic "${t.label}" mixes ${[...slugs].join(', ')}`).toBe(1);
      return [...slugs][0];
    });
    expect([...new Set(found)].sort()).toEqual(expectedSlugs);
  });

  it('keeps most members of each sample question together', () => {
    for (const st of SAMPLE_TOPICS.filter((t) => t.expected !== 'noise')) {
      const best = Math.max(...topics.map((t) => t.requestKeys.filter((k) => desk.slugOf.get(k) === st.slug).length));
      expect(best / st.requests.length, st.slug).toBeGreaterThanOrEqual(0.8);
    }
  });

  it('leaves one-off requests out of topics', () => {
    const noise = new Set([...desk.slugOf].filter(([, s]) => s === 'noise').map(([k]) => k));
    for (const t of topics) for (const k of t.requestKeys) expect(noise.has(k)).toBe(false);
  });

  it('is deterministic', () => {
    const again = clusterRequests([...desk.requests].reverse()).topics;
    expect(again.map((t) => t.requestKeys)).toEqual(topics.map((t) => t.requestKeys));
  });
});

describe('gap assessment on the sample desk', () => {
  const desk = sampleDesk();
  const result = analyzeDesk({ projectKey: 'SUP', requests: desk.requests, kbArticles: desk.kb, otherPages: desk.other });
  const bySlug = new Map<string, string>();
  for (const t of result.topics) bySlug.set(desk.slugOf.get(t.requestKeys[0])!, t.id);

  it.each(SAMPLE_TOPICS.filter((t) => t.expected !== 'noise').map((t) => [t.slug, t.expected]))(
    '%s is %s',
    (slug, expected) => {
      const a = result.assessments.get(bySlug.get(slug)!)!;
      expect(a, slug).toBeDefined();
      expect(a.gapType, a.reason).toBe(expected);
    },
  );

  it('reports agents linking the failing article only once', () => {
    const a = result.assessments.get(bySlug.get('2fa-reset')!)!;
    expect(a.requestsAfterArticle).toBe(6);
    expect(a.requestsAfterArticleLinked).toBe(1);
  });

  it('points hidden answers at the internal page', () => {
    const a = result.assessments.get(bySlug.get('tax-forms')!)!;
    expect(a.hiddenMatch?.article.id).toBe('9101');
  });

  it('computes coverage as covered repeat requests over all repeat requests', () => {
    const covered = result.assessments.get(bySlug.get('add-employee')!)!.requestCount;
    expect(result.summary.coverage).toBeCloseTo(covered / result.summary.repeatRequests, 6);
    expect(result.summary.resolvedRequests).toBe(desk.requests.length);
  });

  it('does not let an article that answers another question cover a nearby one', () => {
    // At a looser cutoff, "Add a new employee to payroll" scores about 0.2 against
    // the bank-details question because both mention cutoffs and bank accounts.
    const loose = analyzeDesk({
      projectKey: 'SUP',
      requests: desk.requests,
      kbArticles: desk.kb,
      otherPages: desk.other,
      gapOptions: { kbMatchThreshold: 0.12 },
    });
    const bankTopic = loose.topics.find((t) => desk.slugOf.get(t.requestKeys[0]) === 'bank-details')!;
    expect(loose.assessments.get(bankTopic.id)!.gapType).toBe('missing');
  });

  it('ranks covered topics last', () => {
    const last = result.ranking[result.ranking.length - 1];
    expect(result.assessments.get(last)!.gapType).toBe('covered');
  });
});

describe('topic identity across scans', () => {
  const desk = sampleDesk();
  const first = analyzeDesk({ projectKey: 'SUP', requests: desk.requests, kbArticles: desk.kb, otherPages: desk.other });

  it('keeps ids stable when nothing changes', () => {
    const previous = first.topics.map((t) => ({ id: t.id, requestKeys: t.requestKeys, mergedIds: [] }));
    const second = analyzeDesk({ projectKey: 'SUP', requests: desk.requests, kbArticles: desk.kb, otherPages: desk.other, previous });
    expect(second.topics.map((t) => t.id).sort()).toEqual(first.topics.map((t) => t.id).sort());
  });

  it('keeps ids when new requests join a topic', () => {
    const previous = first.topics.map((t) => ({ id: t.id, requestKeys: t.requestKeys, mergedIds: [] }));
    const extra = {
      ...desk.requests[0],
      key: 'SUP-999',
      summary: 'Payslip PDF is blank when I download it',
      created: '2026-12-10T10:00:00Z',
      resolved: '2026-12-10T12:00:00Z',
    };
    const second = analyzeDesk({ projectKey: 'SUP', requests: [...desk.requests, extra], kbArticles: desk.kb, otherPages: desk.other, previous });
    const holder = second.topics.find((t) => t.requestKeys.includes('SUP-999'));
    expect(holder).toBeDefined();
    expect(first.topics.map((t) => t.id)).toContain(holder!.id);
  });

  it('re-merges topics a reviewer merged', () => {
    const [a, b] = first.topics;
    const previous = [
      { id: a.id, requestKeys: [...a.requestKeys, ...b.requestKeys], mergedIds: [b.id] },
      ...first.topics.slice(2).map((t) => ({ id: t.id, requestKeys: t.requestKeys, mergedIds: [] })),
    ];
    const second = analyzeDesk({ projectKey: 'SUP', requests: desk.requests, kbArticles: desk.kb, otherPages: desk.other, previous });
    const merged = second.topics.find((t) => t.id === a.id)!;
    expect(merged.requestKeys.length).toBe(a.requestKeys.length + b.requestKeys.length);
    expect(second.topics.find((t) => t.id === b.id)).toBeUndefined();
  });

  it('drops requests a reviewer excluded from a topic', () => {
    const t = first.topics[0];
    const drafts = clusterRequests(desk.requests).topics;
    const previous = first.topics.map((x) => ({ id: x.id, requestKeys: x.requestKeys, mergedIds: [] }));
    const excluded = new Map([[t.id, new Set([t.requestKeys[0]])]]);
    const ids = assignTopicIds('SUP', drafts, previous, { excluded });
    expect(ids.find((x) => x.id === t.id)!.requestKeys).not.toContain(t.requestKeys[0]);
  });
});
