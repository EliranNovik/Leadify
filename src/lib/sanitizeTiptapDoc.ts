type TiptapMark = { type: string; attrs?: Record<string, unknown> };

export type SanitizableTiptapNode = {
  type?: string;
  text?: string;
  marks?: TiptapMark[];
  content?: SanitizableTiptapNode[];
  attrs?: Record<string, unknown>;
};

const INLINE_TYPES = new Set(['text', 'hardBreak']);
const INLINE_PARENTS = new Set(['paragraph', 'heading']);
const LIST_TYPES = new Set(['bulletList', 'orderedList']);

function isInlineNode(node: SanitizableTiptapNode | null | undefined): boolean {
  return Boolean(node?.type && INLINE_TYPES.has(node.type));
}

function emptyParagraph(): SanitizableTiptapNode {
  return { type: 'paragraph' };
}

function splitTextNode(node: SanitizableTiptapNode): SanitizableTiptapNode[] {
  const raw = typeof node.text === 'string' ? node.text.replace(/\r\n/g, '\n').replace(/\r/g, '\n') : '';
  if (!raw) return [];
  if (!raw.includes('\n')) return [{ ...node, text: raw }];

  const parts = raw.split('\n');
  const out: SanitizableTiptapNode[] = [];
  parts.forEach((part, index) => {
    if (index > 0) out.push({ type: 'hardBreak' });
    if (part.length > 0) out.push({ ...node, text: part });
  });
  return out;
}

function sanitizeInlineContent(content: SanitizableTiptapNode[] | undefined): SanitizableTiptapNode[] {
  const out: SanitizableTiptapNode[] = [];
  for (const child of content || []) {
    if (!child || typeof child !== 'object') continue;
    if (child.type === 'text') {
      out.push(...splitTextNode(child));
      continue;
    }
    if (child.type === 'hardBreak') {
      out.push({ type: 'hardBreak', ...(child.marks ? { marks: child.marks } : {}) });
      continue;
    }
    const nested = sanitizeNode(child);
    if (!nested) continue;
    if (isInlineNode(nested)) {
      out.push(nested);
      continue;
    }
    if (Array.isArray(nested.content)) {
      out.push(...sanitizeInlineContent(nested.content));
    }
  }
  return out;
}

function wrapLooseInlines(content: SanitizableTiptapNode[]): SanitizableTiptapNode[] {
  const out: SanitizableTiptapNode[] = [];
  let inlineBuf: SanitizableTiptapNode[] = [];

  const flush = () => {
    if (!inlineBuf.length) return;
    out.push({ type: 'paragraph', content: sanitizeInlineContent(inlineBuf) });
    inlineBuf = [];
  };

  for (const child of content) {
    if (isInlineNode(child)) {
      inlineBuf.push(child);
      continue;
    }
    flush();
    out.push(child);
  }
  flush();
  return out;
}

function sanitizeListItem(node: SanitizableTiptapNode): SanitizableTiptapNode {
  const children = wrapLooseInlines(
    (node.content || [])
      .map((child) => sanitizeNode(child))
      .filter((child): child is SanitizableTiptapNode => Boolean(child)),
  );
  const content = children.length ? children : [emptyParagraph()];
  if (content[0]?.type !== 'paragraph') {
    content.unshift(emptyParagraph());
  }
  return { ...node, type: 'listItem', content };
}

function sanitizeList(node: SanitizableTiptapNode): SanitizableTiptapNode | null {
  const items: SanitizableTiptapNode[] = [];
  for (const child of node.content || []) {
    const sanitized = sanitizeNode(child);
    if (!sanitized) continue;
    if (sanitized.type === 'listItem') {
      items.push(sanitized);
      continue;
    }
    items.push(sanitizeListItem({ type: 'listItem', content: [sanitized] }));
  }
  if (!items.length) return null;
  return { ...node, content: items };
}

function sanitizeNode(node: SanitizableTiptapNode | null | undefined): SanitizableTiptapNode | null {
  if (!node || typeof node !== 'object') return null;
  if (node.type === 'text') {
    const parts = splitTextNode(node);
    return parts[0] || null;
  }
  if (node.type === 'hardBreak') {
    return { type: 'hardBreak', ...(node.marks ? { marks: node.marks } : {}) };
  }
  if (!node.type) return null;

  if (INLINE_PARENTS.has(node.type)) {
    const content = sanitizeInlineContent(node.content);
    return content.length ? { ...node, content } : { ...node, content: undefined };
  }

  if (node.type === 'listItem') return sanitizeListItem(node);
  if (LIST_TYPES.has(node.type)) return sanitizeList(node);

  if (node.type === 'doc' || node.type === 'blockquote') {
    const content = wrapLooseInlines(
      (node.content || [])
        .map((child) => sanitizeNode(child))
        .filter((child): child is SanitizableTiptapNode => Boolean(child)),
    );
    return { ...node, content };
  }

  if (Array.isArray(node.content)) {
    const content = node.content
      .map((child) => sanitizeNode(child))
      .filter((child): child is SanitizableTiptapNode => Boolean(child));
    return { ...node, content };
  }

  return { ...node };
}

/** Make TipTap JSON match the contract editor schema so clicks can place a caret. */
export function sanitizeTiptapDoc(content: unknown): { type: 'doc'; content: SanitizableTiptapNode[] } {
  if (!content || typeof content !== 'object') {
    return { type: 'doc', content: [emptyParagraph()] };
  }

  const node = content as SanitizableTiptapNode;
  if (node.type === 'doc') {
    const sanitized = sanitizeNode(node);
    const blocks = Array.isArray(sanitized?.content) ? sanitized.content : [];
    return { type: 'doc', content: blocks.length ? blocks : [emptyParagraph()] };
  }

  const sanitized = sanitizeNode(node);
  if (!sanitized) return { type: 'doc', content: [emptyParagraph()] };
  if (isInlineNode(sanitized)) {
    return { type: 'doc', content: [{ type: 'paragraph', content: sanitizeInlineContent([sanitized]) }] };
  }
  return { type: 'doc', content: [sanitized] };
}
