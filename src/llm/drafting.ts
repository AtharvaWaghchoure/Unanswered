import { chat, list } from '@forge/llm';
import { ArticleDraft, ARTICLE_TOOL, DraftEvidence, extractiveDraft, SYSTEM_PROMPT, userPrompt, validateDraft } from '../engine/draft';
import { getLlmSettings, getLlmUsage, recordLlmUsage } from '../store/kv';

let cachedModel: string | null = null;

/** The cheapest active model: Haiku, else Sonnet. */
async function pickModel(): Promise<string> {
  if (cachedModel) return cachedModel;
  const { models } = await list();
  const active = models.filter((m) => m.status === 'active');
  const pick = active.find((m) => m.class === 'haiku') ?? active.find((m) => m.class === 'sonnet') ?? active[0];
  if (!pick) throw new Error('No Forge LLM model is available to this app.');
  cachedModel = pick.model;
  return cachedModel;
}

export interface DraftOutcome {
  draft: ArticleDraft;
  /** Why the extractive draft was used instead of the model, if it was. */
  fallbackReason: string | null;
  tokens: { input: number; output: number } | null;
  model: string | null;
}

/**
 * Drafts an article with Forge LLMs when the monthly budget allows, and falls
 * back to an extractive draft (the agents' own answers) when it does not or
 * when the model call fails. Either way every line has a source.
 */
export async function draftArticle(evidence: DraftEvidence, useLlm: boolean): Promise<DraftOutcome> {
  if (evidence.answers.length === 0) {
    throw new Error('None of these requests has a public agent reply to draft from.');
  }
  if (!useLlm) return { draft: extractiveDraft(evidence), fallbackReason: 'AI drafting was not requested.', tokens: null, model: null };

  const settings = await getLlmSettings();
  const usage = await getLlmUsage();
  if (settings.monthlyTokenCap <= 0) {
    return { draft: extractiveDraft(evidence), fallbackReason: 'AI drafting is turned off for this site.', tokens: null, model: null };
  }
  if (usage.inputTokens + usage.outputTokens >= settings.monthlyTokenCap) {
    return {
      draft: extractiveDraft(evidence),
      fallbackReason: `This month's AI budget of ${settings.monthlyTokenCap.toLocaleString('en-US')} tokens is used up.`,
      tokens: null,
      model: null,
    };
  }

  let model: string | null = null;
  try {
    model = await pickModel();
    const response = await chat({
      model,
      max_completion_tokens: 1200,
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'user', content: userPrompt(evidence) },
      ],
      tools: [ARTICLE_TOOL],
      tool_choice: { type: 'function', function: { name: 'submit_article' } },
    });
    const input = response.usage?.input_tokens ?? 0;
    const output = response.usage?.output_tokens ?? 0;
    await recordLlmUsage(input, output);
    const call = response.choices?.[0]?.message?.tool_calls?.[0];
    if (!call) throw new Error('The model did not return an article.');
    const args = typeof call.function.arguments === 'string' ? JSON.parse(call.function.arguments) : call.function.arguments;
    const draft = validateDraft(args, evidence);
    if (draft.sections.length === 0) throw new Error('The model returned no supported content.');
    return { draft, fallbackReason: null, tokens: { input, output }, model };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error('Forge LLM drafting failed', message);
    return { draft: extractiveDraft(evidence), fallbackReason: `AI drafting failed (${message.slice(0, 160)}).`, tokens: null, model };
  }
}
