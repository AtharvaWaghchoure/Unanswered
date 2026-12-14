import { describe, expect, it } from 'vitest';
import { analyzeDesk } from '../src/engine/analyze';
import { matchRequest, portalArticleUrl } from '../src/engine/match';
import { vectorToObject } from '../src/engine/tfidf';
import { sampleDesk } from './fixtures';

describe('matching a new request to known questions', () => {
  const desk = sampleDesk();
  const result = analyzeDesk({ projectKey: 'SUP', requests: desk.requests, kbArticles: desk.kb, otherPages: desk.other });
  const model = result.model.toJSON();
  const topics = result.topics.map((t) => ({ id: t.id, questionCentroid: vectorToObject(t.questionCentroid) }));
  const slugOfTopic = new Map(result.topics.map((t) => [t.id, desk.slugOf.get(t.requestKeys[0])]));

  it.each([
    ['Payslip is just a white page when I download it', '', 'payslip-pdf'],
    ['Need to update bank details, missed the cutoff', 'Employee changed bank account', 'bank-details'],
    ['Lost my phone and cannot sign in', 'two factor code no longer works', '2fa-reset'],
    ['Where is my W-2?', 'year end tax form missing', 'tax-forms'],
  ])('matches "%s" to %s', (summary, description, slug) => {
    const best = matchRequest(model, topics, summary, description)[0];
    expect(best, summary).toBeDefined();
    expect(slugOfTopic.get(best.topicId)).toBe(slug);
  });

  it('returns nothing for an unrelated question', () => {
    expect(matchRequest(model, topics, 'Office plants need watering', 'The ferns in the lobby look dry')).toEqual([]);
  });
});

describe('portalArticleUrl', () => {
  it('builds the customer portal link from a Confluence page link', () => {
    expect(portalArticleUrl('https://acme.atlassian.net/wiki/spaces/KB/pages/123/Title', '4', '123')).toBe(
      'https://acme.atlassian.net/servicedesk/customer/portal/4/article/123',
    );
  });

  it('falls back to the Confluence link when the desk is unknown', () => {
    const url = 'https://acme.atlassian.net/wiki/spaces/KB/pages/123/Title';
    expect(portalArticleUrl(url, null, '123')).toBe(url);
  });
});
