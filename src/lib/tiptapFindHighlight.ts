import type { Editor } from '@tiptap/react';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { normalizeContractPlainText } from './feeAgreementPolicy';
import type { JumpHighlightKind, JumpHighlightRange } from './tiptapJumpHighlightExtension';

export type EditorTextRange = { from: number; to: number };

function buildNormalizedIndex(doc: ProseMirrorNode): { haystack: string; positions: number[] } {
  let haystack = '';
  const positions: number[] = [];
  let lastWasSpace = true;

  doc.descendants((node, pos) => {
    if (node.type.name === 'hardBreak') {
      if (!lastWasSpace) {
        haystack += ' ';
        positions.push(pos);
        lastWasSpace = true;
      }
      return;
    }
    if (!node.isText || !node.text) {
      if (node.isBlock && !lastWasSpace) {
        haystack += ' ';
        positions.push(pos);
        lastWasSpace = true;
      }
      return;
    }
    for (let i = 0; i < node.text.length; i += 1) {
      const raw = node.text[i];
      let ch = raw;
      if (ch === '\u00a0') ch = ' ';
      if (ch === '“' || ch === '”') ch = '"';
      if (ch === '‘' || ch === '’') ch = "'";
      if (/\s/.test(ch)) {
        if (lastWasSpace) continue;
        haystack += ' ';
        positions.push(pos + i);
        lastWasSpace = true;
        continue;
      }
      haystack += ch.toLowerCase();
      positions.push(pos + i);
      lastWasSpace = false;
    }
  });

  return { haystack: haystack.trimEnd(), positions };
}

function rangeFromIndex(
  positions: number[],
  index: number,
  length: number,
): EditorTextRange | null {
  if (index < 0 || length < 1 || index >= positions.length) return null;
  const endIndex = index + length - 1;
  if (endIndex >= positions.length) return null;
  return { from: positions[index], to: positions[endIndex] + 1 };
}

export function findNormalizedTextRange(
  doc: ProseMirrorNode,
  excerpt: string,
  opts?: { minLength?: number },
): EditorTextRange | null {
  const needle = normalizeContractPlainText(excerpt);
  const minLength = opts?.minLength ?? 12;
  if (needle.length < minLength) return null;
  const { haystack, positions } = buildNormalizedIndex(doc);
  const exact = haystack.indexOf(needle);
  const exactRange = rangeFromIndex(positions, exact, needle.length);
  if (exactRange) return exactRange;

  const tryLengths = [Math.min(needle.length, 120), 80, 48, 28].filter((n) => n >= Math.max(minLength, 16));
  for (const len of tryLengths) {
    const prefix = needle.slice(0, len);
    const at = haystack.indexOf(prefix);
    const range = rangeFromIndex(positions, at, prefix.length);
    if (range) return range;
  }
  if (needle.length > 40) {
    const midStart = Math.floor((needle.length - 40) / 2);
    const mid = needle.slice(midStart, midStart + 40);
    const at = haystack.indexOf(mid);
    const range = rangeFromIndex(positions, at, mid.length);
    if (range) return range;
  }
  return null;
}

/** Find ranges for several excerpts (skips misses). */
export function findNormalizedTextRanges(
  doc: ProseMirrorNode,
  excerpts: Array<{ text: string; kind?: JumpHighlightKind }>,
): JumpHighlightRange[] {
  const ranges: JumpHighlightRange[] = [];
  for (const excerpt of excerpts) {
    const found = findNormalizedTextRange(doc, excerpt.text, { minLength: 8 });
    if (!found) continue;
    ranges.push({ ...found, kind: excerpt.kind || 'policy' });
  }
  return ranges;
}

export type JumpHighlightMoveOptions = {
  /** Select the whole highlighted passage. Default true for AI pin/review jumps. */
  select?: boolean;
  /** Scroll the highlighted passage into view. Default true. */
  scroll?: boolean;
  /** Place a collapsed caret at the start of the passage so typing can continue. */
  placeCaret?: boolean;
};

/** Non-destructive decoration highlight — does not change saved contract marks. */
export function setJumpHighlightsInEditor(
  editor: Editor,
  ranges: JumpHighlightRange[],
  opts?: JumpHighlightMoveOptions,
): JumpHighlightRange[] {
  const valid = ranges.filter((range) => range.from < range.to);
  editor.commands.setJumpHighlights(valid);
  if (valid.length > 0) {
    const select = opts?.select !== false;
    const scroll = opts?.scroll !== false;
    const placeCaret = Boolean(opts?.placeCaret) && !select;
    try {
      if (select) {
        editor.chain().setTextSelection({ from: valid[0].from, to: valid[0].to }).scrollIntoView().run();
      } else if (placeCaret) {
        editor.chain().setTextSelection(valid[0].from).scrollIntoView().run();
      } else if (scroll) {
        editor.chain().scrollIntoView().run();
      }
      if (scroll) {
        requestAnimationFrame(() => {
          try {
            const dom = editor.view.domAtPos(valid[0].from);
            const node = dom.node instanceof HTMLElement ? dom.node : dom.node.parentElement;
            node?.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
          } catch {
            editor.view.dom.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
          }
        });
      }
    } catch {
      /* ignore selection errors */
    }
  }
  return valid;
}

export function highlightExcerptInEditor(
  editor: Editor,
  excerpt: string,
  _previous: EditorTextRange | null = null,
  kind: JumpHighlightKind = 'policy',
  opts?: JumpHighlightMoveOptions,
): EditorTextRange | null {
  const found = findNormalizedTextRange(editor.state.doc, excerpt);
  if (!found) {
    editor.commands.clearJumpHighlights();
    return null;
  }
  setJumpHighlightsInEditor(editor, [{ ...found, kind }], opts);
  return found;
}

export function clearEditorHighlight(editor: Editor, _range?: EditorTextRange | null): void {
  editor.commands.clearJumpHighlights();
}

export function clearAllJumpHighlights(editor: Editor | null | undefined): void {
  if (!editor) return;
  editor.commands.clearJumpHighlights();
}
