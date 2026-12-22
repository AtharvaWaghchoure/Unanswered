import React, { useCallback, useEffect, useRef, useState } from 'react';
import ForgeReconciler, {
  Box,
  Button,
  DonutChart,
  DynamicTable,
  EmptyState,
  Heading,
  Inline,
  Label,
  Link,
  LoadingButton,
  Lozenge,
  ProgressBar,
  SectionMessage,
  Select,
  Spinner,
  Stack,
  Strong,
  Tab,
  TabList,
  TabPanel,
  Tabs,
  Text,
  Textfield,
  Toggle,
  useProductContext,
  xcss,
} from '@forge/react';
import { call, day, GAP_APPEARANCE, GAP_EXPLAINER, GAP_LABEL, hours, pct, plural, relative } from './api';

/* ------------------------------------------------------------------ types */

interface Match {
  id: string;
  title: string;
  url: string;
  spaceKey: string;
  score: number;
  linkedInReplies: number;
  created: string | null;
}

interface DraftLine {
  text: string;
  sources: string[];
}

interface Article {
  title: string;
  summary: DraftLine | null;
  sections: Array<{ heading: string; style: 'steps' | 'paragraphs'; lines: DraftLine[] }>;
  conflicts: DraftLine[];
  method: 'llm' | 'extractive';
  droppedUnsupported: number;
}

interface TopicView {
  id: string;
  label: string;
  topTerms: string[];
  gapType: 'missing' | 'hidden' | 'failing' | 'covered';
  reason: string;
  status: 'open' | 'drafting' | 'published' | 'dismissed';
  requestCount: number;
  customerCount: number;
  requestsAfterArticle: number;
  requestsAfterArticleLinked: number;
  medianResolveHours: number | null;
  totalResolveHours: number | null;
  firstSeen: number | null;
  lastSeen: number | null;
  kbMatch: Match | null;
  hiddenMatch: Match | null;
  draft: {
    title: string;
    url: string;
    editUrl: string;
    method: 'llm' | 'extractive';
    createdAt: number;
    article: Article;
    fallbackReason: string | null;
  } | null;
  published: { pageId: string; title: string; url: string; publishedAt: number; requestsBefore?: number; weeklyRateBefore?: number } | null;
}

interface JobState {
  kind: string;
  status: 'queued' | 'running' | 'done' | 'failed';
  queuedAt: number;
  finishedAt?: number;
  message?: string;
}

interface State {
  projectKey: string;
  configured: boolean;
  desk: {
    kbSpaceKey: string;
    kbSpaceName: string;
    lastScanAt: number | null;
    summary: any;
    settings: { lookbackDays: number; ignoreSample: boolean };
  } | null;
  job: JobState | null;
  topics: TopicView[];
  activity: Array<{ id: string; kind: string; topicId: string | null; detail: any; at: number }>;
  llm: { usage: { inputTokens: number; outputTokens: number; calls: number }; monthlyTokenCap: number };
  sample: {
    loaded: boolean;
    inProgress: { mode: 'load' | 'remove'; done: number; total: number; error: string | null } | null;
    requests: number;
    pages: number;
  };
  isAdmin: boolean;
}

/* ----------------------------------------------------------------- styles */

const card = xcss({
  padding: 'space.200',
  borderRadius: 'border.radius.200',
  backgroundColor: 'elevation.surface.sunken',
  minWidth: '160px',
});

const panel = xcss({
  padding: 'space.200',
  borderRadius: 'border.radius.200',
  borderColor: 'color.border',
  borderWidth: 'border.width',
  borderStyle: 'solid',
});

const quote = xcss({
  padding: 'space.150',
  borderRadius: 'border.radius',
  backgroundColor: 'color.background.neutral.subtle.hovered',
});

/* ---------------------------------------------------------------- helpers */

function siteUrlOf(context: any): string {
  return (context?.siteUrl as string | undefined) ?? '';
}

function IssueLink({ site, issueKey }: { site: string; issueKey: string }) {
  return site ? (
    <Link href={`${site}/browse/${issueKey}`} openNewTab>
      {issueKey}
    </Link>
  ) : (
    <Text>{issueKey}</Text>
  );
}

function GapLozenge({ type }: { type: string }) {
  return <Lozenge appearance={GAP_APPEARANCE[type] ?? 'default'}>{GAP_LABEL[type] ?? type}</Lozenge>;
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <Box xcss={card}>
      <Stack space="space.050">
        <Text size="small" color="color.text.subtle">
          {label}
        </Text>
        <Heading size="large">{value}</Heading>
        {hint ? (
          <Text size="small" color="color.text.subtlest">
            {hint}
          </Text>
        ) : null}
      </Stack>
    </Box>
  );
}

const ACTIVITY_TEXT: Record<string, (d: any) => string> = {
  scan: (d) => `Scanned ${d?.requests ?? '?'} requests: ${d?.topics ?? '?'} repeat questions, ${d?.gaps ?? '?'} need work`,
  'scan-failed': (d) => `Scan failed: ${d?.message ?? ''}`,
  setup: (d) => `Knowledge base set to ${d?.kbSpaceKey ?? ''}`,
  'ai-draft': (d) => `AI draft written (${(d?.input ?? 0) + (d?.output ?? 0)} tokens)`,
  'draft-created': (d) => `Draft created in Confluence: ${d?.title ?? ''}`,
  'draft-discarded': (d) => `Draft discarded: ${d?.title ?? ''}`,
  published: (d) => `Article published: ${d?.title ?? ''}`,
  dismissed: (d) => `Dismissed: ${d?.label ?? ''}`,
  reopened: (d) => `Reopened: ${d?.label ?? ''}`,
  merged: () => 'Two topics merged',
  excluded: (d) => `${d?.issueKey ?? 'A request'} removed from a topic`,
  'replied-with-article': (d) => `${d?.issueKey ?? 'A request'} answered with "${d?.title ?? 'an article'}"`,
  'sample-started': () => 'Sample desk loading started',
  'sample-loaded': (d) => `Sample desk loaded: ${d?.requests ?? 0} requests, ${d?.pages ?? 0} pages`,
  'sample-remove-started': () => 'Sample desk removal started',
  'sample-removed': () => 'Sample desk removed',
};

/* ------------------------------------------------------------------ setup */

function Setup({ projectKey, onDone, onCancel }: { projectKey: string; onDone: () => void; onCancel?: () => void }) {
  const [options, setOptions] = useState<{ spaces: Array<{ key: string; name: string }>; suggestedSpaceKey: string | null; settings: any; monthlyTokenCap: number; isServiceDesk: boolean } | null>(null);
  const [space, setSpace] = useState<string | null>(null);
  const [lookback, setLookback] = useState('365');
  const [cap, setCap] = useState('400000');
  const [ignoreSample, setIgnoreSample] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    call<any>('getSetup', { projectKey })
      .then((o) => {
        setOptions(o);
        setSpace(o.suggestedSpaceKey);
        if (o.settings) {
          setLookback(String(o.settings.lookbackDays));
          setIgnoreSample(!!o.settings.ignoreSample);
        }
        setCap(String(o.monthlyTokenCap));
      })
      .catch((e) => setError(e.message));
  }, [projectKey]);

  const save = async () => {
    if (!space) return;
    setSaving(true);
    setError(null);
    try {
      await call('saveSetup', { projectKey, kbSpaceKey: space, lookbackDays: Number(lookback), monthlyTokenCap: Number(cap), ignoreSample });
      await call('startScan', { projectKey });
      onDone();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  };

  if (error && !options) return <SectionMessage appearance="error" title="Setup is not available">{<Text>{error}</Text>}</SectionMessage>;
  if (!options) return <Spinner label="Loading spaces" />;
  if (!options.isServiceDesk) {
    return (
      <SectionMessage appearance="warning" title="Not a service project">
        <Text>Unanswered works on Jira Service Management projects. Open it from a service project.</Text>
      </SectionMessage>
    );
  }
  const spaceOptions = options.spaces.map((s) => ({ label: `${s.name} (${s.key})`, value: s.key }));
  return (
    <Box xcss={panel}>
      <Stack space="space.200">
        <Heading size="small">Set up Unanswered for {projectKey}</Heading>
        <Text>
          Unanswered reads this desk's resolved requests and its knowledge-base space, groups the questions customers keep asking, and shows which ones the knowledge base does not answer.
        </Text>
        <Stack space="space.050">
          <Label labelFor="kb-space">Knowledge-base space</Label>
          <Select
            inputId="kb-space"
            options={spaceOptions}
            value={spaceOptions.find((o) => o.value === space) ?? null}
            onChange={(o: any) => setSpace(o?.value ?? null)}
            placeholder="Choose the Confluence space linked to this desk"
          />
        </Stack>
        <Inline space="space.200">
          <Stack space="space.050">
            <Label labelFor="lookback">Days of history to analyse</Label>
            <Textfield id="lookback" type="number" value={lookback} onChange={(e: any) => setLookback(e.target.value)} />
          </Stack>
          <Stack space="space.050">
            <Label labelFor="cap">Monthly AI budget (tokens, 0 turns AI off)</Label>
            <Textfield id="cap" type="number" value={cap} onChange={(e: any) => setCap(e.target.value)} />
          </Stack>
        </Inline>
        <Inline space="space.100" alignBlock="center">
          <Toggle id="ignore-sample" isChecked={ignoreSample} onChange={() => setIgnoreSample(!ignoreSample)} />
          <Label labelFor="ignore-sample">Leave sample-desk requests out of the analysis</Label>
        </Inline>
        {error ? (
          <SectionMessage appearance="error">
            <Text>{error}</Text>
          </SectionMessage>
        ) : null}
        <Inline space="space.100">
          <LoadingButton appearance="primary" isLoading={saving} isDisabled={!space} onClick={save}>
            Save and scan
          </LoadingButton>
          {onCancel ? (
            <Button appearance="subtle" onClick={onCancel}>
              Cancel
            </Button>
          ) : null}
        </Inline>
      </Stack>
    </Box>
  );
}

/* ----------------------------------------------------------- sample desk */

function SamplePanel({ state, reload }: { state: State; reload: () => void }) {
  const [progress, setProgress] = useState<{ mode: 'load' | 'remove'; done: number; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const run = async (mode: 'load' | 'remove', resume = false) => {
    setError(null);
    setNotice(null);
    try {
      let total = state.sample.inProgress?.total ?? 0;
      if (!resume) {
        const start = await call<{ total: number }>(mode === 'load' ? 'sampleStart' : 'sampleRemoveStart', { projectKey: state.projectKey });
        total = start.total;
      }
      setProgress({ mode, done: resume ? state.sample.inProgress?.done ?? 0 : 0, total });
      for (;;) {
        const r = await call<{ done: boolean; progress: number; total: number; remainingCustomers?: Array<{ email: string }> }>(
          mode === 'load' ? 'sampleStep' : 'sampleRemoveStep',
          { projectKey: state.projectKey },
        );
        setProgress({ mode, done: r.progress, total: r.total });
        if (r.done) {
          if (r.remainingCustomers?.length) {
            setNotice(
              `Removed. ${r.remainingCustomers.length} sample customer accounts (${r.remainingCustomers.map((c) => c.email).join(', ')}) stay on the site; remove them under the service project's customers if you want.`,
            );
          }
          break;
        }
      }
    } catch (e: any) {
      setError(e.message);
    } finally {
      setProgress(null);
      reload();
    }
  };

  if (!state.isAdmin) return null;
  const busy = progress ?? (state.sample.inProgress ? { ...state.sample.inProgress } : null);
  return (
    <Box xcss={panel}>
      <Stack space="space.150">
        <Heading size="xsmall">Sample desk</Heading>
        {busy ? (
          <Stack space="space.100">
            <Text>
              {busy.mode === 'load' ? 'Creating sample requests, replies and pages' : 'Deleting sample requests and pages'}: {busy.done} of {busy.total}
            </Text>
            <ProgressBar value={busy.total ? busy.done / busy.total : 0} ariaLabel="Sample progress" />
            {!progress && state.sample.inProgress ? (
              <Button onClick={() => run(state.sample.inProgress!.mode, true)}>Continue</Button>
            ) : null}
          </Stack>
        ) : state.sample.loaded ? (
          <Inline space="space.200" alignBlock="center" shouldWrap>
            <Text>
              The Ledgerly sample desk is loaded here ({plural(state.sample.requests, 'request')}, {plural(state.sample.pages, 'page')}).
            </Text>
            <Button appearance="subtle" onClick={() => run('remove')}>
              Remove sample desk
            </Button>
          </Inline>
        ) : (
          <Inline space="space.200" alignBlock="center" shouldWrap>
            <Text>
              Trying Unanswered on an empty site? Load a sample payroll support desk: 39 real requests raised by four customers, answered and resolved, plus two knowledge-base articles and one internal page. Everything it creates is tracked and can be removed.
            </Text>
            <Button onClick={() => run('load')}>Load sample desk</Button>
          </Inline>
        )}
        {error ? (
          <SectionMessage appearance="error">
            <Text>{error}</Text>
          </SectionMessage>
        ) : null}
        {notice ? (
          <SectionMessage appearance="information">
            <Text>{notice}</Text>
          </SectionMessage>
        ) : null}
      </Stack>
    </Box>
  );
}

/* ----------------------------------------------------------- topic detail */

function ArticlePreview({ article, site }: { article: Article; site: string }) {
  return (
    <Stack space="space.150">
      <Heading size="small">{article.title}</Heading>
      {article.summary ? (
        <Inline space="space.100" shouldWrap>
          <Text>{article.summary.text}</Text>
          <Sources keys={article.summary.sources} site={site} />
        </Inline>
      ) : null}
      {article.sections.map((s, i) => (
        <Stack space="space.100" key={`s${i}`}>
          <Strong>{s.heading}</Strong>
          {s.lines.map((l, j) => (
            <Inline space="space.100" key={`l${i}-${j}`} shouldWrap alignBlock="center">
              <Text>
                {s.style === 'steps' ? `${j + 1}. ` : ''}
                {l.text}
              </Text>
              <Sources keys={l.sources} site={site} />
            </Inline>
          ))}
        </Stack>
      ))}
      {article.conflicts.length ? (
        <SectionMessage appearance="warning" title="Agents gave different answers">
          <Stack space="space.100">
            {article.conflicts.map((c, i) => (
              <Inline space="space.100" key={`c${i}`} shouldWrap>
                <Text>{c.text}</Text>
                <Sources keys={c.sources} site={site} />
              </Inline>
            ))}
          </Stack>
        </SectionMessage>
      ) : null}
      {article.droppedUnsupported > 0 ? (
        <Text size="small" color="color.text.subtlest">
          {plural(article.droppedUnsupported, 'line')} the model wrote without a source {article.droppedUnsupported === 1 ? 'was' : 'were'} removed.
        </Text>
      ) : null}
    </Stack>
  );
}

function Sources({ keys, site }: { keys: string[]; site: string }) {
  return (
    <Inline space="space.050">
      {keys.map((k) => (
        <IssueLink key={k} site={site} issueKey={k} />
      ))}
    </Inline>
  );
}

function TopicDetail({ state, topicId, site, onBack, reload }: { state: State; topicId: string; site: string; onBack: () => void; reload: () => void }) {
  const projectKey = state.projectKey;
  const [detail, setDetail] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ article: Article; fallbackReason: string | null; tokens: any } | null>(null);
  const [mergeTarget, setMergeTarget] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(() => {
    call<any>('getTopic', { projectKey, topicId })
      .then(setDetail)
      .catch((e) => setError(e.message));
  }, [projectKey, topicId]);
  useEffect(load, [load]);

  const act = async (label: string, fn: () => Promise<unknown>) => {
    setBusy(label);
    setError(null);
    setNotice(null);
    try {
      await fn();
      load();
      reload();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(null);
    }
  };

  if (error && !detail) {
    return (
      <Stack space="space.200">
        <Button appearance="subtle" onClick={onBack}>
          Back to all questions
        </Button>
        <SectionMessage appearance="error">
          <Text>{error}</Text>
        </SectionMessage>
      </Stack>
    );
  }
  if (!detail) return <Spinner label="Loading topic" />;
  const t: TopicView = detail.topic;
  // A published topic keeps its old verdict until the next scan compares it with the article.
  const awaitingScan = !!t.published && (t.gapType === 'missing' || t.gapType === 'hidden');
  const budgetLeft = Math.max(0, state.llm.monthlyTokenCap - state.llm.usage.inputTokens - state.llm.usage.outputTokens);
  const aiOff = state.llm.monthlyTokenCap <= 0 || budgetLeft <= 0;
  const mergeOptions = (detail.mergeCandidates as Array<{ id: string; label: string; requestCount: number }>).map((c) => ({
    label: `${c.label} (${c.requestCount})`,
    value: c.id,
  }));

  return (
    <Stack space="space.300">
      <Inline space="space.100">
        <Button appearance="subtle" onClick={onBack}>
          Back to all questions
        </Button>
      </Inline>

      <Stack space="space.100">
        <Inline space="space.100" alignBlock="center" shouldWrap>
          {awaitingScan ? null : <GapLozenge type={t.gapType} />}
          {t.status === 'dismissed' ? <Lozenge>Dismissed</Lozenge> : null}
          {t.published ? <Lozenge appearance="success">Published through Unanswered</Lozenge> : null}
        </Inline>
        <Heading size="medium">{t.label}</Heading>
        <Text color="color.text.subtle">
          {awaitingScan ? 'An article now answers this. Unanswered is checking whether requests on it stop.' : GAP_EXPLAINER[t.gapType]}
        </Text>
      </Stack>

      <Inline space="space.200" shouldWrap>
        <Stat label="Requests" value={String(t.requestCount)} hint={`${day(t.firstSeen)} to ${day(t.lastSeen)}`} />
        <Stat label="Customers" value={String(t.customerCount)} />
        <Stat label="Median time to resolve" value={hours(t.medianResolveHours)} hint={t.totalResolveHours ? `${hours(t.totalResolveHours)} open in total` : undefined} />
      </Inline>

      <SectionMessage
        appearance={t.gapType === 'covered' ? 'success' : t.gapType === 'failing' ? 'warning' : 'information'}
        title={awaitingScan ? 'Before the article' : 'Why Unanswered flagged this'}
      >
        <Stack space="space.100">
          <Text>{t.reason}</Text>
          {t.kbMatch ? (
            <Text>
              Knowledge-base article:{' '}
              <Link href={t.kbMatch.url} openNewTab>
                {t.kbMatch.title}
              </Link>
            </Text>
          ) : null}
          {t.hiddenMatch ? (
            <Text>
              Internal page ({t.hiddenMatch.spaceKey}):{' '}
              <Link href={t.hiddenMatch.url} openNewTab>
                {t.hiddenMatch.title}
              </Link>
            </Text>
          ) : null}
        </Stack>
      </SectionMessage>

      {/* Article work */}
      <Box xcss={panel}>
        <Stack space="space.200">
          <Heading size="small">{t.published ? 'Published article' : t.draft ? 'Draft article' : t.gapType === 'failing' ? 'Replace the article' : 'Write the article'}</Heading>
          {t.published ? (
            <Stack space="space.100">
              <Text>
                <Link href={t.published.url} openNewTab>
                  {t.published.title}
                </Link>{' '}
                was published on {day(t.published.publishedAt)}.
              </Text>
              <Text>
                Before it: {plural(t.published.requestsBefore ?? Math.round((t.published.weeklyRateBefore ?? 0) * 8), 'request')} on this question in the 8 weeks before
                publication. {awaitingScan ? 'A scan is checking it against the new article now.' : `Since then: ${plural(t.requestsAfterArticle, 'request')}.`}{' '}
                {awaitingScan ? '' : t.gapType === 'covered' ? 'It is working.' : t.gapType === 'failing' ? 'Requests are still arriving; the article may need work.' : ''}
              </Text>
            </Stack>
          ) : t.draft ? (
            <Stack space="space.150">
              <Text>
                A private draft is waiting in Confluence ({t.draft.method === 'llm' ? 'written with Forge LLMs' : 'assembled from agent answers'}, {relative(t.draft.createdAt)}). Edit it, delete the reviewer panel, and publish it from Confluence.
              </Text>
              <Inline space="space.100" shouldWrap>
                <Link href={t.draft.editUrl} openNewTab>
                  Open the draft in Confluence
                </Link>
              </Inline>
              <Inline space="space.100" shouldWrap>
                <LoadingButton
                  appearance="primary"
                  isLoading={busy === 'check'}
                  onClick={() =>
                    act('check', async () => {
                      const r = await call<{ published: boolean }>('checkPublished', { projectKey, topicId: t.id });
                      if (!r.published) setNotice('Not published yet. Publish the draft in Confluence, then check again.');
                    })
                  }
                >
                  I published it
                </LoadingButton>
                <LoadingButton appearance="subtle" isLoading={busy === 'discard'} onClick={() => act('discard', () => call('discardDraft', { projectKey, topicId: t.id }))}>
                  Discard draft
                </LoadingButton>
              </Inline>
              <Box xcss={quote}>
                <ArticlePreview article={t.draft.article} site={site} />
              </Box>
            </Stack>
          ) : preview ? (
            <Stack space="space.150">
              {preview.fallbackReason ? (
                <SectionMessage appearance="information">
                  <Text>{preview.fallbackReason} This draft is built from the agents' own answers instead.</Text>
                </SectionMessage>
              ) : (
                <Text size="small" color="color.text.subtlest">
                  Written with Forge LLMs ({(preview.tokens?.input ?? 0) + (preview.tokens?.output ?? 0)} tokens). Every line links to the requests whose answers support it.
                </Text>
              )}
              <Box xcss={quote}>
                <ArticlePreview article={preview.article} site={site} />
              </Box>
              <Inline space="space.100">
                <LoadingButton
                  appearance="primary"
                  isLoading={busy === 'create'}
                  onClick={() =>
                    act('create', async () => {
                      await call('createDraftPage', { projectKey, topicId: t.id });
                      setPreview(null);
                    })
                  }
                >
                  Create Confluence draft in {state.desk?.kbSpaceName ?? 'the knowledge base'}
                </LoadingButton>
                <Button appearance="subtle" onClick={() => setPreview(null)}>
                  Throw away
                </Button>
              </Inline>
            </Stack>
          ) : (
            <Stack space="space.150">
              <Text>
                Unanswered drafts the article from the answers that resolved these requests. You review it here, it goes to Confluence as a private draft in your name, and nothing reaches customers until you publish it.
              </Text>
              <Inline space="space.100" shouldWrap alignBlock="center">
                <LoadingButton
                  appearance="primary"
                  isLoading={busy === 'draft-ai'}
                  isDisabled={aiOff || busy !== null}
                  onClick={() => act('draft-ai', async () => setPreview(await call('prepareDraft', { projectKey, topicId: t.id, useAi: true })))}
                >
                  Draft with AI
                </LoadingButton>
                <LoadingButton
                  isLoading={busy === 'draft-plain'}
                  isDisabled={busy !== null}
                  onClick={() => act('draft-plain', async () => setPreview(await call('prepareDraft', { projectKey, topicId: t.id, useAi: false })))}
                >
                  Draft from answers, no AI
                </LoadingButton>
                <Text size="small" color="color.text.subtlest">
                  {aiOff ? 'AI drafting is off or this month\'s budget is spent.' : `${budgetLeft.toLocaleString('en-US')} AI tokens left this month`}
                </Text>
              </Inline>
            </Stack>
          )}
          {notice ? (
            <SectionMessage appearance="information">
              <Text>{notice}</Text>
            </SectionMessage>
          ) : null}
          {error ? (
            <SectionMessage appearance="error">
              <Text>{error}</Text>
            </SectionMessage>
          ) : null}
        </Stack>
      </Box>

      {/* Evidence */}
      <Stack space="space.150">
        <Heading size="small">How agents answered</Heading>
        {detail.answers.length === 0 ? (
          <Text>No public agent replies were found on the most representative requests.</Text>
        ) : (
          detail.answers.map((a: any) => (
            <Box xcss={quote} key={a.key}>
              <Stack space="space.050">
                <Inline space="space.100">
                  <IssueLink site={site} issueKey={a.key} />
                  <Text color="color.text.subtle">{a.summary}</Text>
                </Inline>
                <Text>{a.answer}</Text>
              </Stack>
            </Box>
          ))
        )}
      </Stack>

      <Stack space="space.150">
        <Heading size="small">{plural(detail.members.length, 'request')} asking this</Heading>
        <DynamicTable
          head={{
            cells: [
              { key: 'key', content: 'Request' },
              { key: 'summary', content: 'Summary' },
              { key: 'created', content: 'Raised' },
              { key: 'fit', content: 'Fit' },
              { key: 'action', content: '' },
            ],
          }}
          rows={detail.members.map((m: any) => ({
            key: m.issueKey,
            cells: [
              { key: 'key', content: <IssueLink site={site} issueKey={m.issueKey} /> },
              { key: 'summary', content: m.summary },
              { key: 'created', content: day(m.created) },
              { key: 'fit', content: pct(m.similarity) },
              {
                key: 'action',
                content: (
                  <Button
                    appearance="subtle"
                    spacing="compact"
                    isDisabled={busy !== null}
                    onClick={() => act(`exclude-${m.issueKey}`, () => call('excludeRequest', { projectKey, topicId: t.id, issueKey: m.issueKey }))}
                  >
                    Not this question
                  </Button>
                ),
              },
            ],
          }))}
          rowsPerPage={10}
        />
      </Stack>

      {/* Review */}
      <Box xcss={panel}>
        <Stack space="space.150">
          <Heading size="xsmall">Review this grouping</Heading>
          <Inline space="space.100" alignBlock="end" shouldWrap>
            {t.status === 'dismissed' ? (
              <LoadingButton isLoading={busy === 'reopen'} onClick={() => act('reopen', () => call('setTopicStatus', { projectKey, topicId: t.id, status: 'open' }))}>
                Reopen
              </LoadingButton>
            ) : (
              <LoadingButton isLoading={busy === 'dismiss'} onClick={() => act('dismiss', () => call('setTopicStatus', { projectKey, topicId: t.id, status: 'dismissed' }))}>
                Dismiss: not worth an article
              </LoadingButton>
            )}
            {mergeOptions.length ? (
              <Inline space="space.100" alignBlock="center">
                <Box xcss={xcss({ minWidth: '280px' })}>
                  <Select
                    options={mergeOptions}
                    value={mergeOptions.find((o) => o.value === mergeTarget) ?? null}
                    onChange={(o: any) => setMergeTarget(o?.value ?? null)}
                    placeholder="Same question as..."
                  />
                </Box>
                <LoadingButton
                  isDisabled={!mergeTarget}
                  isLoading={busy === 'merge'}
                  onClick={() => act('merge', () => call('mergeTopics', { projectKey, survivorId: t.id, absorbedId: mergeTarget }))}
                >
                  Merge into this one
                </LoadingButton>
              </Inline>
            ) : null}
          </Inline>
          <Text size="small" color="color.text.subtlest">
            Reviews are kept across scans: dismissed questions stay dismissed, merged ones stay merged, and removed requests stay out.
          </Text>
        </Stack>
      </Box>
    </Stack>
  );
}

/* --------------------------------------------------------------- overview */

function GapTable({ topics, onOpen }: { topics: TopicView[]; onOpen: (id: string) => void }) {
  if (topics.length === 0) {
    return <EmptyState header="Nothing here" description="No questions in this list." />;
  }
  return (
    <DynamicTable
      head={{
        cells: [
          { key: 'question', content: 'Question customers keep asking' },
          { key: 'type', content: 'Gap' },
          { key: 'requests', content: 'Requests' },
          { key: 'customers', content: 'Customers' },
          { key: 'last', content: 'Last asked' },
          { key: 'state', content: 'Article' },
          { key: 'open', content: '' },
        ],
      }}
      rows={topics.map((t) => ({
        key: t.id,
        cells: [
          {
            key: 'question',
            content: (
              <Stack space="space.025">
                <Text>{t.label}</Text>
                <Text size="small" color="color.text.subtlest">
                  {t.topTerms.slice(0, 4).join(' · ')}
                </Text>
              </Stack>
            ),
          },
          {
            key: 'type',
            content:
              t.published && (t.gapType === 'missing' || t.gapType === 'hidden') ? (
                <Lozenge appearance="inprogress">Checking</Lozenge>
              ) : (
                <GapLozenge type={t.gapType} />
              ),
          },
          { key: 'requests', content: String(t.requestCount) },
          { key: 'customers', content: String(t.customerCount) },
          { key: 'last', content: relative(t.lastSeen) },
          {
            key: 'state',
            content: t.published ? (
              <Lozenge appearance="success">Published</Lozenge>
            ) : t.draft ? (
              <Lozenge appearance="inprogress">Draft</Lozenge>
            ) : t.kbMatch ? (
              <Text size="small">Exists</Text>
            ) : (
              <Text size="small" color="color.text.subtlest">
                None
              </Text>
            ),
          },
          {
            key: 'open',
            content: (
              <Button spacing="compact" onClick={() => onOpen(t.id)}>
                Review
              </Button>
            ),
          },
        ],
      }))}
      rowsPerPage={15}
    />
  );
}

function Overview({ state, onOpen }: { state: State; onOpen: (id: string) => void }) {
  const s = state.desk?.summary;
  const toFix = state.topics.filter((t) => t.status !== 'dismissed' && t.gapType !== 'covered');
  const working = state.topics.filter((t) => t.status !== 'dismissed' && t.gapType === 'covered');
  const dismissed = state.topics.filter((t) => t.status === 'dismissed');
  // Fixed colours per category; without them the chart colours slices by size rank, so they swap after a rescan.
  const GAP_CHART_COLORS = [
    { key: GAP_LABEL.covered, value: '#357DE8' },
    { key: GAP_LABEL.hidden, value: '#82B536' },
    { key: GAP_LABEL.failing, value: '#BF63F3' },
    { key: GAP_LABEL.missing, value: '#E06C00' },
  ];
  const byType = ['missing', 'hidden', 'failing', 'covered']
    .map((type) => ({
      type: GAP_LABEL[type],
      requests: state.topics.filter((t) => t.gapType === type && t.status !== 'dismissed').reduce((n, t) => n + t.requestCount, 0),
    }))
    .filter((d) => d.requests > 0);
  const hoursOnGaps = toFix.reduce((n, t) => n + (t.totalResolveHours ?? 0), 0);

  if (!s) {
    return <EmptyState header="No scan yet" description="Run a scan to see which questions your knowledge base does not answer." />;
  }

  return (
    <Stack space="space.300">
      <Inline space="space.200" shouldWrap alignBlock="stretch">
        <Stat label="Knowledge coverage" value={pct(s.coverage)} hint="of repeat requests have a working article" />
        <Stat label="Repeat requests" value={`${s.repeatRequests} of ${s.resolvedRequests}`} hint="resolved requests asked a question someone asked before" />
        <Stat label="Questions to fix" value={String(toFix.length)} hint={`${toFix.reduce((n, t) => n + t.requestCount, 0)} requests behind them`} />
        <Stat label="Open time on these questions" value={toFix.length ? hours(hoursOnGaps) : "—"} hint="from raised to resolved, summed" />
      </Inline>
      {byType.length > 1 ? (
        <Box xcss={xcss({ maxWidth: '520px' })}>
          <DonutChart
            data={byType}
            colorAccessor="type"
            valueAccessor="requests"
            labelAccessor="type"
            colorPalette={GAP_CHART_COLORS}
            title="Repeat requests by knowledge status"
            height={260}
          />
        </Box>
      ) : null}
      <Tabs id="lists">
        <TabList>
          <Tab>To fix ({toFix.length})</Tab>
          <Tab>Working ({working.length})</Tab>
          <Tab>Dismissed ({dismissed.length})</Tab>
          <Tab>Activity</Tab>
        </TabList>
        <TabPanel>
          <Box xcss={xcss({ paddingTop: 'space.200', width: '100%' })}>
            <GapTable topics={toFix} onOpen={onOpen} />
          </Box>
        </TabPanel>
        <TabPanel>
          <Box xcss={xcss({ paddingTop: 'space.200', width: '100%' })}>
            <GapTable topics={working} onOpen={onOpen} />
          </Box>
        </TabPanel>
        <TabPanel>
          <Box xcss={xcss({ paddingTop: 'space.200', width: '100%' })}>
            <GapTable topics={dismissed} onOpen={onOpen} />
          </Box>
        </TabPanel>
        <TabPanel>
          <Box xcss={xcss({ paddingTop: 'space.200' })}>
            <Stack space="space.100">
              {state.activity.length === 0 ? <Text>No activity yet.</Text> : null}
              {state.activity.map((a) => (
                <Inline space="space.150" key={a.id}>
                  <Box xcss={xcss({ minWidth: '96px' })}>
                    <Text size="small" color="color.text.subtlest">
                      {relative(a.at)}
                    </Text>
                  </Box>
                  <Text>{(ACTIVITY_TEXT[a.kind] ?? (() => a.kind))(a.detail)}</Text>
                </Inline>
              ))}
            </Stack>
          </Box>
        </TabPanel>
      </Tabs>
    </Stack>
  );
}

/* -------------------------------------------------------------------- app */

function App() {
  const context = useProductContext();
  const projectKey: string | undefined = (context?.extension as any)?.project?.key;
  const site = siteUrlOf(context);
  const [state, setState] = useState<State | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [openTopic, setOpenTopic] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [scanning, setScanning] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const reload = useCallback(() => {
    if (!projectKey) return;
    call<State>('getState', { projectKey })
      .then((s) => {
        setState(s);
        setError(null);
      })
      .catch((e) => setError(e.message));
  }, [projectKey]);

  useEffect(reload, [reload]);

  // Poll while a scan is queued or running.
  useEffect(() => {
    if (timer.current) clearTimeout(timer.current);
    const active = state?.job && (state.job.status === 'queued' || state.job.status === 'running');
    if (active) timer.current = setTimeout(reload, 4000);
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [state, reload]);

  if (!projectKey) return <Spinner label="Loading" />;
  if (error && !state) {
    return (
      <SectionMessage appearance="error" title="Unanswered could not load">
        <Text>{error}</Text>
      </SectionMessage>
    );
  }
  if (!state) return <Spinner label="Loading" />;

  const jobActive = !!state.job && (state.job.status === 'queued' || state.job.status === 'running');
  const scan = async () => {
    setScanning(true);
    try {
      const r = await call<{ queued: boolean; reason?: string }>('startScan', { projectKey });
      if (!r.queued && r.reason) setError(r.reason);
      reload();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setScanning(false);
    }
  };

  if (!state.configured || editing) {
    if (!state.isAdmin) {
      return (
        <SectionMessage appearance="information" title="Unanswered is not set up for this desk yet">
          <Text>A project administrator needs to choose the knowledge-base space before Unanswered can scan.</Text>
        </SectionMessage>
      );
    }
    return (
      <Setup
        projectKey={projectKey}
        onDone={() => {
          setEditing(false);
          reload();
        }}
        onCancel={state.configured ? () => setEditing(false) : undefined}
      />
    );
  }

  return (
    <Stack space="space.300">
      <Inline spread="space-between" alignBlock="center" shouldWrap>
        <Stack space="space.050">
          <Heading size="large">Unanswered</Heading>
          <Text color="color.text.subtle">
            Questions this desk keeps answering by hand, checked against {state.desk?.kbSpaceName ?? 'the knowledge base'}. Last scan {relative(state.desk?.lastScanAt)}.
          </Text>
        </Stack>
        <Inline space="space.100">
          {state.isAdmin ? (
            <Button appearance="subtle" onClick={() => setEditing(true)}>
              Settings
            </Button>
          ) : null}
          <LoadingButton appearance="primary" isLoading={scanning || jobActive} onClick={scan}>
            {jobActive ? 'Scanning' : 'Scan now'}
          </LoadingButton>
        </Inline>
      </Inline>

      {state.job && jobActive ? (
        <SectionMessage appearance="information" title="Scan in progress">
          <Text>{state.job.message ?? 'Working'}...</Text>
        </SectionMessage>
      ) : null}
      {state.job?.status === 'failed' ? (
        <SectionMessage appearance="error" title="The last scan failed">
          <Text>{state.job.message ?? 'Unknown error'}</Text>
        </SectionMessage>
      ) : null}
      {error ? (
        <SectionMessage appearance="warning">
          <Text>{error}</Text>
        </SectionMessage>
      ) : null}

      {openTopic ? (
        <TopicDetail state={state} topicId={openTopic} site={site} onBack={() => setOpenTopic(null)} reload={reload} />
      ) : (
        <Stack space="space.300">
          <Overview state={state} onOpen={setOpenTopic} />
          <SamplePanel state={state} reload={reload} />
        </Stack>
      )}
    </Stack>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
