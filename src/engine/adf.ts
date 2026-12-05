/**
 * Atlassian Document Format (ADF) helpers. Jira REST v3 returns descriptions
 * and comments as ADF; the engine works on plain text plus the links inside.
 */

export interface AdfNode {
  type: string;
  text?: string;
  attrs?: Record<string, unknown>;
  marks?: Array<{ type: string; attrs?: Record<string, unknown> }>;
  content?: AdfNode[];
}

const BLOCK_TYPES = new Set([
  'paragraph',
  'heading',
  'listItem',
  'blockquote',
  'codeBlock',
  'tableRow',
  'panel',
  'rule',
]);

/**
 * Flattens ADF to text. Link targets are appended in angle brackets so that
 * page ids inside them can still be extracted from the text.
 */
export function adfToText(doc: unknown): string {
  if (doc == null) return '';
  if (typeof doc === 'string') return doc;
  const parts: string[] = [];
  const walk = (node: AdfNode) => {
    if (!node || typeof node !== 'object') return;
    switch (node.type) {
      case 'text': {
        parts.push(node.text ?? '');
        const link = node.marks?.find((m) => m.type === 'link');
        const href = link?.attrs?.href;
        if (typeof href === 'string' && href !== node.text) parts.push(` <${href}>`);
        break;
      }
      case 'inlineCard':
      case 'blockCard':
      case 'embedCard': {
        const url = node.attrs?.url;
        if (typeof url === 'string') parts.push(` ${url} `);
        break;
      }
      case 'mention': {
        const text = node.attrs?.text;
        if (typeof text === 'string') parts.push(text);
        break;
      }
      case 'hardBreak':
        parts.push('\n');
        break;
      default:
        break;
    }
    for (const child of node.content ?? []) walk(child);
    if (BLOCK_TYPES.has(node.type)) parts.push('\n');
  };
  walk(doc as AdfNode);
  return parts
    .join('')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Builds a minimal ADF document from plain paragraphs and optional links. */
export function adfDoc(paragraphs: Array<string | { text: string; href: string }[]>): AdfNode {
  return {
    type: 'doc',
    attrs: { version: 1 },
    content: paragraphs.map((p) => ({
      type: 'paragraph',
      content:
        typeof p === 'string'
          ? [{ type: 'text', text: p }]
          : p.map((part) =>
              part.href
                ? { type: 'text', text: part.text, marks: [{ type: 'link', attrs: { href: part.href } }] }
                : { type: 'text', text: part.text },
            ),
    })),
  } as AdfNode;
}
