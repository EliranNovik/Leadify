import React, { useCallback, useEffect, useRef } from 'react';
import { Mark, mergeAttributes } from '@tiptap/core';
import { SparklesIcon } from '@heroicons/react/24/solid';
import { ArrowPathIcon } from '@heroicons/react/24/outline';

const HEBREW_RE = /[\u0590-\u05FF]/;

export function isUsableAiDraft(suggestion: string): boolean {
  const text = suggestion.trim();
  if (!text) return false;
  if (/^sorry[,.]/i.test(text)) return false;
  return true;
}

/** Shared length of two strings, snapped back to a newline when possible. */
function sharedPrefixLength(previous: string, next: string): number {
  const a = String(previous || '');
  const b = String(next || '');
  const n = Math.min(a.length, b.length);
  let i = 0;
  while (i < n && a[i] === b[i]) i += 1;
  if (i === 0 || i === b.length) return i;
  const snap = a.lastIndexOf('\n', i - 1);
  if (snap >= Math.floor(i * 0.55)) return snap + 1;
  return i;
}

type TypewriteAtomicRange = { start: number; end: number };

/**
 * Ranges that must appear in one tick — anchors, markdown links, bare URLs —
 * so the typewriter never streams raw HTML tags or half a hyperlink.
 */
function findTypewriteAtomicRanges(source: string): TypewriteAtomicRange[] {
  const ranges: TypewriteAtomicRange[] = [];
  const push = (start: number, end: number) => {
    if (end > start) ranges.push({ start, end });
  };

  const patterns: RegExp[] = [
    /<a\s+[^>]*>[\s\S]*?<\/a>/gi,
    /<div\b[^>]*data-contract-preview[\s\S]*?<\/div>/gi,
    /<table\b[^>]*>[\s\S]*?<\/table>/gi,
    /\[[^\]]+\]\((?:https?:\/\/|mailto:)[^)\s]+\)/gi,
    /\*\*[^*]+\*\*/g,
    /\[\[B\]\][\s\S]*?\[\[\/B\]\]/gi,
    /\bhttps?:\/\/[^\s<>"'）)]+/gi,
  ];

  for (const re of patterns) {
    re.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = re.exec(source)) !== null) {
      push(match.index, match.index + match[0].length);
    }
  }

  ranges.sort((a, b) => a.start - b.start || b.end - a.end);
  const merged: TypewriteAtomicRange[] = [];
  for (const range of ranges) {
    const prev = merged[merged.length - 1];
    if (prev && range.start < prev.end) {
      prev.end = Math.max(prev.end, range.end);
    } else {
      merged.push({ ...range });
    }
  }
  return merged;
}

/** If the caret lands inside a link/HTML unit, jump to the end of that unit. */
function snapTypewriteIndex(source: string, index: number, atomics: TypewriteAtomicRange[]): number {
  let next = Math.max(0, Math.min(index, source.length));
  for (const range of atomics) {
    if (next > range.start && next < range.end) {
      next = range.end;
    }
  }
  return next;
}

/** TipTap mark so rainbow spans survive setContent during AI typewrite. */
export const ComposeAiRainbow = Mark.create({
  name: 'composeAiRainbow',
  inclusive: false,
  parseHTML() {
    return [{ tag: 'span.compose-ai-rainbow-text' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ['span', mergeAttributes(HTMLAttributes, { class: 'compose-ai-rainbow-text' }), 0];
  },
});

export type ComposeAiTypewriteBodyMeta = {
  /** Plain-text index where the AI-changed / typed suffix begins. */
  typingFrom: number;
};

export type ComposeAiTypewriteOptions = {
  /** Existing draft — typewriter continues from the shared prefix instead of restarting. */
  from?: string;
  onActiveChange?: (active: boolean) => void;
  onDone?: () => void;
};

type ComposeAiSetBody = (value: string, meta?: ComposeAiTypewriteBodyMeta) => void;

export function useComposeAiTypewriter(
  setBody: ComposeAiSetBody,
  setRtl?: (rtl: boolean) => void,
) {
  const cancelRef = useRef<(() => void) | null>(null);

  const cancel = useCallback(() => {
    cancelRef.current?.();
    cancelRef.current = null;
  }, []);

  useEffect(() => cancel, [cancel]);

  const typewrite = useCallback(
    (text: string, options?: ComposeAiTypewriteOptions) => {
      cancel();
      const source = String(text || '').replace(/\r\n/g, '\n');
      if (!source.trim()) {
        options?.onActiveChange?.(false);
        options?.onDone?.();
        return;
      }

      const atomics = findTypewriteAtomicRanges(source);
      const startAt = snapTypewriteIndex(
        source,
        Math.min(
          sharedPrefixLength(options?.from || '', source),
          Math.max(0, source.length - 1),
        ),
        atomics,
      );
      let index = startAt;
      let cancelled = false;
      let timer = 0;

      options?.onActiveChange?.(true);
      if (startAt > 0) {
        const seed = source.slice(0, startAt);
        // Seed without rainbow — only the incoming suffix should animate.
        setBody(seed);
        setRtl?.(HEBREW_RE.test(seed));
      }

      const tick = () => {
        if (cancelled) return;
        const remaining = source.length - index;
        // Fast chunks — keep a brief live feel without slowing the reply much
        const chunk =
          remaining > 400 ? 48 : remaining > 180 ? 28 : remaining > 80 ? 16 : remaining > 30 ? 10 : 6;
        // Never split anchors / markdown links / bare URLs across ticks.
        index = snapTypewriteIndex(source, Math.min(source.length, index + chunk), atomics);
        const next = source.slice(0, index);
        setBody(next, { typingFrom: startAt });
        setRtl?.(HEBREW_RE.test(next));
        if (index < source.length) {
          timer = window.setTimeout(tick, 4 + Math.random() * 4);
        } else {
          cancelRef.current = null;
          // Finalize without rainbow wrappers so they don't persist in the draft.
          setBody(source);
          options?.onActiveChange?.(false);
          options?.onDone?.();
        }
      };

      cancelRef.current = () => {
        cancelled = true;
        window.clearTimeout(timer);
        setBody(source.slice(0, index));
        options?.onActiveChange?.(false);
      };
      tick();
    },
    [cancel, setBody, setRtl],
  );

  return { typewrite, cancel };
}

/** Rainbow typewriter styles — applied only to the AI-changed suffix. */
export const COMPOSE_AI_RAINBOW_STYLE = `
  @keyframes compose-ai-rainbow-shift {
    0% { background-position: 0% 50%; }
    100% { background-position: 200% 50%; }
  }
  @keyframes compose-ai-rainbow-caret {
    0%, 40% { opacity: 1; }
    60%, 100% { opacity: 0.15; }
  }
  .compose-ai-typewriting {
    position: relative;
  }
  .compose-ai-rainbow-text {
    background-image: linear-gradient(
      90deg,
      #7c3aed 0%,
      #06b6d4 25%,
      #ec4899 50%,
      #f59e0b 75%,
      #7c3aed 100%
    );
    background-size: 200% 100%;
    -webkit-background-clip: text;
    background-clip: text;
    color: transparent !important;
    -webkit-text-fill-color: transparent;
    animation: compose-ai-rainbow-shift 1.35s linear infinite;
  }
  .compose-ai-rainbow-text a,
  .compose-ai-rainbow-text strong,
  .compose-ai-rainbow-text u,
  .compose-ai-rainbow-text span {
    color: inherit !important;
    -webkit-text-fill-color: transparent;
  }
  /* Textarea fallback (no partial spans): whole draft is the typed content */
  .compose-ai-typewriting textarea.compose-ai-typewriting-plain,
  .compose-ai-typewriting .compose-ai-typewriting-plain:not(.ProseMirror) {
    background-image: linear-gradient(
      90deg,
      #7c3aed 0%,
      #06b6d4 25%,
      #ec4899 50%,
      #f59e0b 75%,
      #7c3aed 100%
    );
    background-size: 200% 100%;
    -webkit-background-clip: text;
    background-clip: text;
    color: transparent !important;
    -webkit-text-fill-color: transparent;
    caret-color: #7c3aed;
    animation: compose-ai-rainbow-shift 1.35s linear infinite;
  }
`;

type ComposeAiEmptyPromptProps = {
  visible: boolean;
  loading: boolean;
  disabled?: boolean;
  onClick: () => void;
};

export const ComposeAiEmptyPrompt: React.FC<ComposeAiEmptyPromptProps> = ({
  visible,
  loading,
  disabled,
  onClick,
}) => {
  if (!visible && !loading) return null;

  return (
    <div className="pointer-events-none absolute left-4 top-3 z-[1] flex max-w-[min(100%-2rem,40rem)] items-center gap-2.5">
      <style>{`
        @keyframes compose-ai-orbit {
          to { transform: rotate(360deg); }
        }
        @keyframes compose-ai-dot {
          0%, 80%, 100% { opacity: 0.25; transform: translateY(0); }
          40% { opacity: 1; transform: translateY(-2px); }
        }
        @keyframes compose-ai-caret {
          0%, 40% { opacity: 1; }
          60%, 100% { opacity: 0; }
        }
        .compose-ai-orbit {
          animation: compose-ai-orbit 1.15s linear infinite;
        }
        .compose-ai-dot {
          animation: compose-ai-dot 1s ease-in-out infinite;
        }
        .compose-ai-caret {
          animation: compose-ai-caret 0.9s steps(1, end) infinite;
        }
      `}</style>
      {loading ? (
        <div className="pointer-events-none inline-flex items-center gap-2.5 rounded-full border border-[#4218CC]/15 bg-white/90 px-3 py-1.5 shadow-[0_8px_24px_rgba(66,24,204,0.1)] backdrop-blur-sm">
          <span className="relative flex h-6 w-6 items-center justify-center">
            <span className="compose-ai-orbit absolute inset-0 rounded-full border-2 border-[#4218CC]/15 border-t-[#4218CC]" />
            <SparklesIcon className="h-3.5 w-3.5 text-[#4218CC]" />
          </span>
          <span className="text-sm font-semibold tracking-tight text-slate-700">
            AI is writing
            <span className="ml-0.5 inline-flex w-6 justify-start">
              <span className="compose-ai-dot">.</span>
              <span className="compose-ai-dot" style={{ animationDelay: '0.15s' }}>.</span>
              <span className="compose-ai-dot" style={{ animationDelay: '0.3s' }}>.</span>
            </span>
            <span className="compose-ai-caret ml-0.5 inline-block h-4 w-[2px] translate-y-[2px] bg-[#4218CC] align-middle" />
          </span>
        </div>
      ) : (
        <>
          <span className="invisible select-none text-sm leading-5">Type your message...&nbsp;</span>
          <button
            type="button"
            onClick={onClick}
            disabled={disabled}
            className="pointer-events-auto inline-flex shrink-0 items-center gap-1.5 rounded-full border border-[#4218CC] bg-white px-3 py-1.5 text-xs font-semibold text-[#4218CC] hover:bg-[#4218CC]/5 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#4218CC]/40 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60"
          >
            <SparklesIcon className="h-3.5 w-3.5" />
            Create email with AI
          </button>
        </>
      )}
    </div>
  );
};

export default ComposeAiEmptyPrompt;

type ComposeAiRedoButtonProps = {
  disabled?: boolean;
  onClick: () => void;
};

export const ComposeAiRedoButton: React.FC<ComposeAiRedoButtonProps> = ({
  disabled,
  onClick,
}) => {
  return (
    <div className="px-4 pb-2">
      <button
        type="button"
        onClick={onClick}
        disabled={disabled}
        className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-600 hover:border-[#4218CC]/30 hover:bg-[#4218CC]/5 hover:text-[#4218CC] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#4218CC]/30 disabled:cursor-not-allowed disabled:opacity-50"
      >
        <ArrowPathIcon className="h-3.5 w-3.5" />
        Redo
      </button>
    </div>
  );
};
