/**
 * Text normalisation for support requests: strip pleasantries, signatures and
 * links, then tokenise into stemmed terms plus adjacent-term bigrams.
 */

const STOPWORDS = new Set(
  (
    'a about above after again against all am an and any are aren as at be because been before being below ' +
    'between both but by can cannot could couldn did didn do does doesn doing don down during each few for from ' +
    'further had hadn has hasn have haven having he her here hers herself him himself his how i if in into is isn ' +
    'it its itself just ll me more most mustn my myself no nor not now of off on once only or other our ours ' +
    'ourselves out over own re same shan she should shouldn so some such than that the their theirs them ' +
    'themselves then there these they this those through to too under until up ve very was wasn we were weren ' +
    'what when where which while who whom why will with won would wouldn you your yours yourself yourselves ' +
    'also get got getting still even yet already via per etc ok okay yes really maybe might must shall since ' +
    'one two us let lets im ive id youre thats theres whats dont cant wont isnt doesnt didnt'
  ).split(' '),
);

/**
 * Words that appear in almost every support request and say nothing about the
 * topic. Kept separate so the list is easy to review.
 */
const SUPPORT_NOISE = new Set(
  (
    'hi hello hey dear team support thanks thank thx cheers regards best kind kindly please pls plz help ' +
    'assist assistance question query issue problem request ticket urgent asap today tomorrow yesterday ' +
    'morning afternoon evening sorry apologies trying tried try want wanted need needed needs know wondering ' +
    'possible able advise advice someone anyone something anything everything appreciate appreciated ' +
    'look looking see seems seem like just currently time times thing things way sure'
  ).split(' '),
);

/**
 * Spellings that support requests use interchangeably. Kept short and generic:
 * anything domain-specific belongs in the data, not here.
 */
const SYNONYMS: Array<[RegExp, string]> = [
  [/\b(two|2)[\s-]?(factor|step)( authentication| auth| verification)?\b/g, ' 2fa '],
  [/\bmulti[\s-]?factor( authentication| auth)?\b/g, ' mfa '],
  [/\b(log|sign)[\s-]?(in|on)\b/g, ' login '],
  [/\b(log|sign)[\s-]?out\b/g, ' logout '],
  [/\be-?mail\b/g, ' email '],
  [/\bpass[\s-]?word\b/g, ' password '],
  [/\bwi[\s-]?fi\b/g, ' wifi '],
  [/\bset[\s-]?up\b/g, ' setup '],
];

const SIGNATURE_MARKERS = [
  /^\s*(thanks|thank you|thx|cheers|regards|best regards|kind regards|best|sincerely)[,!.]?\s*$/i,
  /^\s*--\s*$/,
  /^\s*sent from my /i,
];

const URL_PATTERN = /https?:\/\/[^\s<>"')\]]+/gi;

/** Removes greetings and everything after a sign-off line. */
export function stripPleasantries(text: string): string {
  const lines = text.split(/\r?\n/);
  const kept: string[] = [];
  for (const line of lines) {
    if (SIGNATURE_MARKERS.some((re) => re.test(line))) break;
    kept.push(line);
  }
  return kept
    .join('\n')
    .replace(/^\s*(hi|hello|hey|dear)\b[^\n,]*,?/i, '')
    .trim();
}

/** Extracts Confluence page ids from knowledge-base and wiki links. */
export function extractPageIds(text: string): string[] {
  const ids = new Set<string>();
  const patterns = [/\/kb\/view\/(\d+)/, /\/article\/(\d+)/, /\/pages\/(\d+)/, /[?&]pageId=(\d+)/];
  for (const url of text.match(URL_PATTERN) ?? []) {
    for (const re of patterns) {
      const m = url.match(re);
      if (m) ids.add(m[1]);
    }
  }
  return [...ids];
}

/**
 * A deliberately small suffix stripper. It only needs to make "resetting",
 * "resets" and "reset" meet; precision beyond that does not change clusters.
 */
export function stem(word: string): string {
  if (word.length <= 3) return word;
  const rules: Array<[RegExp, string]> = [
    [/ies$/, 'y'],
    [/ied$/, 'y'],
    [/(ss)es$/, '$1'],
    [/([^s])s$/, '$1'],
    [/eed$/, 'ee'],
    [/([a-z]{3,})ing$/, '$1'],
    [/([a-z]{3,})ed$/, '$1'],
    [/([a-z]{3,})ly$/, '$1'],
    [/([a-z]{3,})ment$/, '$1'],
    [/([a-z]{3,})ation$/, '$1ate'],
  ];
  let w = word;
  let strippedVerbSuffix = false;
  for (const [re, rep] of rules) {
    if (re.test(w)) {
      strippedVerbSuffix = /ing|ed/.test(re.source) && !/ied|eed/.test(re.source);
      w = w.replace(re, rep);
      break;
    }
  }
  // "resetting" -> "resett" -> "reset", but "adding" -> "add" stays "add".
  if (strippedVerbSuffix && w.length > 4 && /([b-df-hj-np-tv-z])\1$/.test(w) && !/(ll|ss|zz)$/.test(w)) {
    w = w.slice(0, -1);
  }
  // A final silent "e" goes, so "change", "changes" and "changed" all become "chang".
  if (w.length > 4 && /[^e]e$/.test(w)) w = w.slice(0, -1);
  return w;
}

export function isStopword(word: string): boolean {
  return STOPWORDS.has(word) || SUPPORT_NOISE.has(word);
}

/** Lower-cases, removes links, and returns stemmed content words. */
export function words(text: string, surface?: SurfaceForms): string[] {
  let lowered = text.toLowerCase().replace(URL_PATTERN, ' ');
  for (const [re, rep] of SYNONYMS) lowered = lowered.replace(re, rep);
  const cleaned = lowered
    .replace(/[’']/g, '')
    .replace(/[^a-z0-9\s-]/g, ' ')
    .replace(/-/g, ' ');
  const out: string[] = [];
  for (const raw of cleaned.split(/\s+/)) {
    if (!raw || raw.length < 2) continue;
    if (/^\d+$/.test(raw)) continue; // bare numbers are ids, amounts and dates
    if (isStopword(raw)) continue;
    const s = stem(raw);
    if (s.length < 2 || isStopword(s)) continue;
    surface?.record(s, raw);
    out.push(s);
  }
  return out;
}

/**
 * Remembers which spelling each stem came from, so that terms can be shown as
 * words people wrote ("new phone") instead of stems ("new phon").
 */
export class SurfaceForms {
  private readonly counts = new Map<string, Map<string, number>>();

  record(stemmed: string, raw: string): void {
    let m = this.counts.get(stemmed);
    if (!m) this.counts.set(stemmed, (m = new Map()));
    m.set(raw, (m.get(raw) ?? 0) + 1);
  }

  word(stemmed: string): string {
    const m = this.counts.get(stemmed);
    if (!m) return stemmed;
    return [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].length - b[0].length || a[0].localeCompare(b[0]))[0][0];
  }

  /** Renders a unigram or bigram term. */
  display(term: string): string {
    return term
      .split(' ')
      .map((w) => this.word(w))
      .join(' ');
  }
}

/** Unigrams plus bigrams of adjacent content words within the same clause. */
export function terms(text: string, surface?: SurfaceForms): string[] {
  const out: string[] = [];
  for (const clause of text.replace(URL_PATTERN, ' ').split(/[.!?;:,()\n]+/)) {
    const w = words(clause, surface);
    out.push(...w);
    for (let i = 0; i + 1 < w.length; i++) {
      if (w[i] !== w[i + 1]) out.push(`${w[i]} ${w[i + 1]}`);
    }
  }
  return out;
}

/** Text used to place a request: the summary counts twice, the body is capped. */
export function requestText(summary: string, description: string): string {
  const body = stripPleasantries(description).slice(0, 800);
  return `${summary}\n${summary}\n${body}`;
}

/** The resolving answer: pleasantries removed, capped. */
export function answerText(reply: string): string {
  return stripPleasantries(reply).slice(0, 1200);
}

/** Text used to place an article: the title counts three times. */
export function articleText(title: string, body: string): string {
  return `${title}\n${title}\n${title}\n${body.slice(0, 6000)}`;
}

/** Converts Confluence storage-format XHTML to plain text. */
export function storageToText(xhtml: string): string {
  return xhtml
    .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<\/(p|div|li|h[1-6]|tr|br)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n')
    .trim();
}
