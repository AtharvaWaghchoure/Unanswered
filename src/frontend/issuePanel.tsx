import React, { useCallback, useEffect, useState } from 'react';
import ForgeReconciler, {
  Box,
  Inline,
  Link,
  LoadingButton,
  Lozenge,
  SectionMessage,
  Spinner,
  Stack,
  Strong,
  Text,
  useProductContext,
  xcss,
} from '@forge/react';
import { call, GAP_APPEARANCE, GAP_LABEL, plural } from './api';

interface PanelState {
  state: 'not-scanned' | 'no-match' | 'match';
  projectKey: string;
  alreadyCounted?: boolean;
  score?: number | null;
  topic?: {
    id: string;
    label: string;
    gapType: string;
    status: string;
    requestCount: number;
    customerCount: number;
    reason: string;
    hiddenMatch: { title: string; url: string; spaceKey: string } | null;
    draft: { title: string; editUrl: string } | null;
  };
  article?: { title: string; url: string; portalUrl: string; source: string } | null;
  lastAnswer?: { issueKey: string; text: string } | null;
}

const quote = xcss({
  padding: 'space.150',
  borderRadius: 'border.radius',
  backgroundColor: 'color.background.neutral.subtle.hovered',
});

function Panel() {
  const context = useProductContext();
  const issueKey: string | undefined = (context?.extension as any)?.issue?.key;
  const site = (context?.siteUrl as string | undefined) ?? '';
  const [data, setData] = useState<PanelState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [replying, setReplying] = useState(false);
  const [replied, setReplied] = useState(false);

  const load = useCallback(() => {
    if (!issueKey) return;
    call<PanelState>('panelState', { issueKey })
      .then(setData)
      .catch((e) => setError(e.message));
  }, [issueKey]);
  useEffect(load, [load]);

  if (error) {
    return (
      <SectionMessage appearance="warning">
        <Text>{error}</Text>
      </SectionMessage>
    );
  }
  if (!data) return <Spinner label="Checking earlier requests" />;
  if (data.state === 'not-scanned') {
    return <Text>Unanswered has not scanned this desk yet. Open Unanswered from the queues to set it up.</Text>;
  }
  if (data.state === 'no-match' || !data.topic) {
    return <Text>No earlier request asked this. If it keeps coming up, Unanswered will flag it after the next scan.</Text>;
  }

  const t = data.topic;
  const others = data.alreadyCounted ? t.requestCount - 1 : t.requestCount;
  const reply = async () => {
    setReplying(true);
    try {
      await call('replyWithArticle', { issueKey, topicId: t.id });
      setReplied(true);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setReplying(false);
    }
  };

  return (
    <Stack space="space.150">
      <Inline space="space.100" alignBlock="center" shouldWrap>
        <Lozenge appearance={GAP_APPEARANCE[t.gapType] ?? 'default'}>{GAP_LABEL[t.gapType] ?? t.gapType}</Lozenge>
        <Text size="small" color="color.text.subtle">
          {plural(others, 'other request')} from {plural(t.customerCount, 'customer')} asked this
        </Text>
      </Inline>
      <Strong>{t.label}</Strong>

      {data.article ? (
        <Stack space="space.100">
          <Text>
            Answer with{' '}
            <Link href={data.article.url} openNewTab>
              {data.article.title}
            </Link>
            .
          </Text>
          {replied ? (
            <SectionMessage appearance="success">
              <Text>Replied to the customer with the article link.</Text>
            </SectionMessage>
          ) : (
            <LoadingButton appearance="primary" isLoading={replying} onClick={reply}>
              Reply with this article
            </LoadingButton>
          )}
        </Stack>
      ) : t.hiddenMatch ? (
        <Text>
          The answer is on an internal page customers cannot see:{' '}
          <Link href={t.hiddenMatch.url} openNewTab>
            {t.hiddenMatch.title}
          </Link>
          .
        </Text>
      ) : t.draft ? (
        <Text>
          An article is being drafted:{' '}
          <Link href={t.draft.editUrl} openNewTab>
            {t.draft.title}
          </Link>
          .
        </Text>
      ) : (
        <Text>There is no article for this yet. It is on the Unanswered list for the knowledge-base owner.</Text>
      )}

      {data.lastAnswer ? (
        <Box xcss={quote}>
          <Stack space="space.050">
            <Text size="small" color="color.text.subtle">
              How a teammate answered{' '}
              {site ? (
                <Link href={`${site}/browse/${data.lastAnswer.issueKey}`} openNewTab>
                  {data.lastAnswer.issueKey}
                </Link>
              ) : (
                data.lastAnswer.issueKey
              )}
            </Text>
            <Text>{data.lastAnswer.text}</Text>
          </Stack>
        </Box>
      ) : null}
    </Stack>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <Panel />
  </React.StrictMode>,
);
