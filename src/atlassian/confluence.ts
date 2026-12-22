import { route } from '@forge/api';
import { storageToText } from '../engine/text';
import { ArticleDoc } from '../engine/types';
import { Actor, confluence, jira } from './http';

let cachedWikiBase: string | null = null;

/**
 * The site's Confluence base URL. Page links must be absolute, both so people
 * can open them and so that links agents paste into replies are recognised.
 */
async function wikiBase(fromResponse?: string): Promise<string> {
  if (fromResponse && /^https:\/\//.test(fromResponse)) return fromResponse;
  if (!cachedWikiBase) {
    const { data } = await jira('app', route`/rest/api/3/serverInfo`);
    cachedWikiBase = `${String(data?.baseUrl ?? '').replace(/\/$/, '')}/wiki`;
  }
  return cachedWikiBase;
}

export interface Space {
  id: string;
  key: string;
  name: string;
}

/** Turns a v2 `_links.next` value into a route, or null when there is no next page. */
function nextCursor(next: string | undefined): string | null {
  if (!next) return null;
  const m = next.match(/[?&]cursor=([^&]+)/);
  return m ? decodeURIComponent(m[1]) : null;
}

export async function listSpaces(actor: Actor = 'app', max = 500): Promise<Space[]> {
  const out: Space[] = [];
  let cursor: string | null = null;
  do {
    const path: ReturnType<typeof route> = cursor
      ? route`/wiki/api/v2/spaces?limit=250&status=current&sort=name&cursor=${cursor}`
      : route`/wiki/api/v2/spaces?limit=250&status=current&sort=name`;
    const { data } = await confluence(actor, path);
    for (const s of data.results ?? []) out.push({ id: String(s.id), key: s.key, name: s.name });
    cursor = nextCursor(data._links?.next);
  } while (cursor && out.length < max);
  return out;
}

export async function getSpaceByKey(key: string): Promise<Space | null> {
  const { data } = await confluence('app', route`/wiki/api/v2/spaces?keys=${key}&limit=1`);
  const s = (data.results ?? [])[0];
  return s ? { id: String(s.id), key: s.key, name: s.name } : null;
}

function pageUrl(base: string, webui: string | undefined, spaceKey: string, id: string): string {
  if (webui) return `${base}${webui}`;
  return spaceKey ? `${base}/spaces/${spaceKey}/pages/${id}` : `${base}/pages/viewpage.action?pageId=${id}`;
}

/** Every current page in a space, with plain-text bodies. */
export async function fetchSpacePages(space: Space, inKnowledgeBase: boolean, max = 1500): Promise<ArticleDoc[]> {
  const out: ArticleDoc[] = [];
  let cursor: string | null = null;
  do {
    const path: ReturnType<typeof route> = cursor
      ? route`/wiki/api/v2/spaces/${space.id}/pages?status=current&body-format=storage&limit=100&cursor=${cursor}`
      : route`/wiki/api/v2/spaces/${space.id}/pages?status=current&body-format=storage&limit=100`;
    const { data } = await confluence('app', path);
    const base = await wikiBase(data._links?.base);
    for (const p of data.results ?? []) {
      out.push({
        id: String(p.id),
        title: p.title ?? '',
        text: storageToText(p.body?.storage?.value ?? ''),
        url: pageUrl(base, p._links?.webui, space.key, String(p.id)),
        spaceKey: space.key,
        created: p.createdAt ?? null,
        inKnowledgeBase,
      });
    }
    cursor = nextCursor(data._links?.next);
  } while (cursor && out.length < max);
  return out;
}

export interface PageInfo {
  id: string;
  title: string;
  status: string;
  spaceId: string;
  createdAt: string | null;
  url: string;
  text: string;
}

/** A page as the app sees it, or null when it does not exist or the app cannot read it. */
export async function getPage(id: string, actor: Actor = 'app', withBody = false): Promise<PageInfo | null> {
  const path = withBody ? route`/wiki/api/v2/pages/${id}?body-format=storage` : route`/wiki/api/v2/pages/${id}`;
  const { status, data } = await confluence(actor, path, { allow: [403, 404] });
  if (status !== 200) return null;
  return {
    id: String(data.id),
    title: data.title ?? '',
    status: data.status ?? 'current',
    spaceId: String(data.spaceId ?? ''),
    createdAt: data.createdAt ?? null,
    url: pageUrl(await wikiBase(data._links?.base), data._links?.webui, '', String(data.id)),
    text: withBody ? storageToText(data.body?.storage?.value ?? '') : '',
  };
}

const spaceKeyCache = new Map<string, string>();

async function spaceKeyFor(spaceId: string): Promise<string> {
  if (spaceKeyCache.has(spaceId)) return spaceKeyCache.get(spaceId)!;
  const { status, data } = await confluence('app', route`/wiki/api/v2/spaces/${spaceId}`, { allow: [403, 404] });
  const key = status === 200 ? data.key : spaceId;
  spaceKeyCache.set(spaceId, key);
  return key;
}

/** Loads pages by id (pages agents linked in replies), skipping any the app cannot read. */
export async function fetchPagesById(ids: string[], kbSpaceId: string | null): Promise<ArticleDoc[]> {
  const out: ArticleDoc[] = [];
  for (const id of ids) {
    const p = await getPage(id, 'app', true);
    if (!p || p.status !== 'current') continue;
    out.push({
      id: p.id,
      title: p.title,
      text: p.text,
      url: p.url,
      spaceKey: await spaceKeyFor(p.spaceId),
      created: p.createdAt,
      inKnowledgeBase: kbSpaceId !== null && p.spaceId === kbSpaceId,
    });
  }
  return out;
}

function cqlString(s: string): string {
  return s.replace(/["\\]/g, ' ').trim();
}

/**
 * Searches pages outside the knowledge base for words from a topic, so an
 * answer that exists only in an internal space can be reported as hidden.
 */
export async function searchOutsideSpace(words: string[], excludeSpaceKey: string, limit = 5): Promise<Array<{ id: string; title: string }>> {
  const query = words.map(cqlString).filter(Boolean).join(' ');
  if (!query) return [];
  const cql = `type = page AND space.type = global AND space != "${cqlString(excludeSpaceKey)}" AND text ~ "${query}"`;
  const { status, data } = await confluence('app', route`/wiki/rest/api/search?cql=${cql}&limit=${limit}`, { allow: [400] });
  if (status !== 200) return [];
  return (data.results ?? [])
    .filter((r: any) => r.content?.id)
    .map((r: any) => ({ id: String(r.content.id), title: r.content.title ?? r.title ?? '' }));
}

export interface CreatedPage {
  id: string;
  title: string;
  url: string;
  editUrl: string;
}

/**
 * Creates a page as the signed-in user. Drafts are private to that user until
 * they publish them in Confluence, so nothing reaches customers without a person.
 */
export async function createPage(opts: {
  spaceId: string;
  title: string;
  storageBody: string;
  status: 'draft' | 'current';
  actor?: Actor;
}): Promise<CreatedPage> {
  const { data } = await confluence(opts.actor ?? 'user', route`/wiki/api/v2/pages`, {
    method: 'POST',
    body: {
      spaceId: opts.spaceId,
      status: opts.status,
      title: opts.title,
      body: { representation: 'storage', value: opts.storageBody },
    },
  });
  const base = await wikiBase(data._links?.base);
  const id = String(data.id);
  return {
    id,
    title: data.title ?? opts.title,
    url: data._links?.webui ? `${base}${data._links.webui}` : `${base}/pages/viewpage.action?pageId=${id}`,
    editUrl: data._links?.editui ? `${base}${data._links.editui}` : `${base}/pages/resumedraft.action?draftId=${id}`,
  };
}

/**
 * Deletes a page. Confluence only deletes an unpublished draft when asked with `draft=true`;
 * without it a draft answers 404. With `draft: true` a page that was published in the meantime
 * is left alone (Confluence refuses with 400 or 404), so a discard never removes a live article.
 */
export async function deletePage(id: string, actor: Actor = 'user', opts: { draft?: boolean } = {}): Promise<void> {
  if (opts.draft) {
    await confluence(actor, route`/wiki/api/v2/pages/${id}?draft=true`, { method: 'DELETE', allow: [400, 404] });
    return;
  }
  await confluence(actor, route`/wiki/api/v2/pages/${id}`, { method: 'DELETE', allow: [404] });
}
