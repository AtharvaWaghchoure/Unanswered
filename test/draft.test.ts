import { describe, expect, it } from 'vitest';
import { buildEvidence, citedKeys, extractiveDraft, renderStorage, validateDraft } from '../src/engine/draft';
import { sampleDesk } from './fixtures';

const desk = sampleDesk();
const payslip = desk.requests.filter((r) => desk.slugOf.get(r.key) === 'payslip-pdf');
const bank = desk.requests.filter((r) => desk.slugOf.get(r.key) === 'bank-details');

describe('evidence', () => {
  it('uses the resolving answer of each request and hides links', () => {
    const e = buildEvidence('Tax forms', desk.requests.filter((r) => desk.slugOf.get(r.key) === 'tax-forms'));
    expect(e.answers.length).toBe(5);
    for (const a of e.answers) expect(a.text).not.toMatch(/https?:/);
  });
});

describe('validateDraft', () => {
  const evidence = buildEvidence('Payslip PDF download is blank', payslip);
  const keys = evidence.answers.map((a) => a.key);

  it('keeps cited lines and drops lines with unknown or missing sources', () => {
    const draft = validateDraft(
      {
        title: 'Fix a blank payslip PDF',
        summary: { text: 'A blank payslip means the browser blocked the viewer.', sources: [keys[0]] },
        sections: [
          {
            heading: 'Steps',
            style: 'steps',
            lines: [
              { text: 'Allow pop-ups for app.ledgerly.com.', sources: [keys[0], keys[1]] },
              { text: 'Call us on 0800 123 456.', sources: [] },
              { text: 'Clear your cache.', sources: ['SUP-9999'] },
            ],
          },
        ],
        conflicts: [],
      },
      evidence,
    );
    expect(draft.sections[0].lines.map((l) => l.text)).toEqual(['Allow pop-ups for app.ledgerly.com.']);
    expect(draft.droppedUnsupported).toBe(2);
    expect(citedKeys(draft).sort()).toEqual([keys[0], keys[1]].sort());
  });

  it('accepts sources written with brackets', () => {
    const draft = validateDraft(
      { title: 't', summary: null, sections: [{ heading: 'h', style: 'paragraphs', lines: [{ text: 'x', sources: [`[${keys[2]}]`] }] }], conflicts: [] },
      evidence,
    );
    expect(draft.sections[0].lines[0].sources).toEqual([keys[2]]);
  });

  it('survives malformed model output', () => {
    const draft = validateDraft({ sections: 'nope' }, evidence);
    expect(draft.sections).toEqual([]);
    expect(draft.title).toBe('Payslip PDF download is blank');
  });
});

describe('extractiveDraft', () => {
  it('groups near-identical answers and keeps every source', () => {
    const evidence = buildEvidence('Payslip PDF download is blank', payslip);
    const draft = extractiveDraft(evidence);
    const sources = draft.sections.flatMap((s) => s.lines.flatMap((l) => l.sources));
    expect(draft.method).toBe('extractive');
    expect(draft.sections[0].lines.length).toBeLessThan(evidence.answers.length);
    expect(new Set(sources).size).toBeGreaterThanOrEqual(5);
  });

  it('never invents text', () => {
    const evidence = buildEvidence('Bank details', bank);
    const answers = new Set(evidence.answers.map((a) => a.text));
    for (const l of extractiveDraft(evidence).sections[0].lines) expect(answers.has(l.text)).toBe(true);
  });
});

describe('renderStorage', () => {
  it('escapes model text and names the sources in the reviewer panel', () => {
    const evidence = buildEvidence('x', payslip);
    const draft = validateDraft(
      {
        title: 'T',
        summary: { text: 'Use <script>alert(1)</script> & co', sources: [evidence.answers[0].key] },
        sections: [{ heading: 'Steps', style: 'steps', lines: [{ text: 'Do it', sources: [evidence.answers[0].key] }] }],
        conflicts: [{ text: 'Some agents said X', sources: [evidence.answers[1].key] }],
      },
      evidence,
    );
    const html = renderStorage(draft, { appUrl: 'https://x/app', requestCount: 7, sourceKeys: citedKeys(draft) });
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('<ol><li>Do it</li></ol>');
    expect(html).toContain('Agents disagreed');
    expect(html).toContain(evidence.answers[0].key);
  });
});
