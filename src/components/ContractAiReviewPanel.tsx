import React, { useRef, useEffect, useLayoutEffect, useCallback, useState } from 'react';
import { PaperAirplaneIcon, SparklesIcon, XMarkIcon } from '@heroicons/react/24/solid';
import {
  DocumentCheckIcon,
  DocumentTextIcon,
  EnvelopeIcon,
  HashtagIcon,
  LinkIcon,
  PhotoIcon,
  PlusIcon,
  UserIcon,
} from '@heroicons/react/24/outline';
import toast from 'react-hot-toast';
import MobileBottomSheet from './MobileBottomSheet';
import { formatAiThinkingDisplay } from '../lib/aiReviewStreaming';
import { formatAiChatMessage } from '../lib/aiChatMessageFormat';
import { fetchLeadContractPublicLink } from '../lib/leadContractLink';
import { fetchLeadPoaPublicLink } from '../lib/poaApi';
import { buildPortalUrl } from '../lib/portalApi';

export type ContractAiReviewMessage = {
  role: 'user' | 'assistant';
  content: string;
  kind?: 'answer' | 'change';
};

type ContractAiReviewPanelProps = {
  isOpen: boolean;
  onClose: () => void;
  initialSummary: string | null;
  messages: ContractAiReviewMessage[];
  remarks: string;
  onRemarksChange: (value: string) => void;
  onApplyRemarks: () => void;
  isApplying: boolean;
  thinkingText?: string | null;
  title?: React.ReactNode;
  subtitle?: string;
  placeholder?: string;
  /** Plain chat — no “What changed” / Suggestion labels or change-diff layout. */
  conversationOnly?: boolean;
  /** Sheet stacking order (compose overlays sit above 10000). */
  zIndex?: number;
  /** Extra sheet classes (e.g. narrower docked chat). */
  sheetClassName?: string;
  headerClassName?: string;
  contentClassName?: string;
  footerClassName?: string;
  /** Square edges + grey chrome (email modal AI). */
  flushPanel?: boolean;
  /** Desktop: sit flush against the left edge of this element. */
  dockToSelector?: string;
  closeIcon?: React.ReactNode;
  headerExtra?: React.ReactNode;
  inputDir?: 'ltr' | 'rtl';
  /** When set, enables client portal / contract / POA link actions. */
  leadId?: string | null;
  /** Lead number / ref used for the client portal URL. */
  leadNumber?: string | null;
  /** Summary action shown in the chat header. */
  onSummary?: () => void;
  summaryBusy?: boolean;
  isLegacy?: boolean;
  /** Optional media selected via the composer + menu (images). */
  onMediaFilesChange?: (files: File[]) => void;
  /** Where + menu links should be inserted (email draft, contract, meeting summary, etc.). */
  linkInsertTarget?: 'email' | 'contract' | 'summary' | 'document';
  /** Suggestion buttons shown in the empty chat instead of the default hint. */
  quickActions?: Array<{ id?: string; label: string; hint?: string; prompt: string }>;
  onQuickAction?: (prompt: string) => void;
  /** Contract text the lawyer highlighted for section-only edits. */
  selectionScopeText?: string | null;
  onClearSelectionScope?: () => void;
};

type LinkInsertKind = 'portal' | 'contract' | 'poa';

const LINK_KIND_LABEL: Record<LinkInsertKind, string> = {
  portal: 'client portal link',
  contract: 'contract link',
  poa: 'POA link',
};

const LINK_TARGET_LABEL: Record<NonNullable<ContractAiReviewPanelProps['linkInsertTarget']>, string> = {
  email: 'the email',
  contract: 'the contract',
  summary: 'the summary',
  document: 'the document',
};

/** Shorten long https URLs for chat-bubble display only (full URL still sent to AI). */
function shortenUrlsForDisplay(text: string, maxLen = 48): string {
  return text.replace(/https?:\/\/[^\s<>"']+/gi, (url) => {
    const cleaned = url.replace(/[),.;:!?\]]+$/, '');
    const trailing = url.slice(cleaned.length);
    if (cleaned.length <= maxLen) return url;
    try {
      const parsed = new URL(cleaned);
      const host = parsed.host.replace(/^www\./, '');
      const path = `${parsed.pathname}${parsed.search}`;
      if (path === '/' || path === '') return `${parsed.protocol}//${host}${trailing}`;
      const budget = Math.max(10, maxLen - host.length - 4);
      const shortPath = path.length > budget ? `${path.slice(0, budget)}…` : path;
      return `${parsed.protocol}//${host}${shortPath}${trailing}`;
    } catch {
      return `${cleaned.slice(0, maxLen - 1)}…${trailing}`;
    }
  });
}

function buildLinkAskPrompt(kind: LinkInsertKind, url: string, target: NonNullable<ContractAiReviewPanelProps['linkInsertTarget']>): string {
  const linkLabel = LINK_KIND_LABEL[kind];
  const where = LINK_TARGET_LABEL[target];
  return `Add the ${linkLabel} to ${where} on its own line:\n${url}`;
}

const ContractAiReviewPanel: React.FC<ContractAiReviewPanelProps> = ({
  isOpen,
  onClose,
  initialSummary,
  messages,
  remarks,
  onRemarksChange,
  onApplyRemarks,
  isApplying,
  thinkingText = null,
  title = (
    <span className="flex items-center gap-2">
      <SparklesIcon className="h-5 w-5 shrink-0 text-violet-600" />
      <span>AI Contract Review</span>
    </span>
  ),
  subtitle = 'Ask questions or request contract changes',
  placeholder = 'Type text...',
  conversationOnly = false,
  zIndex,
  sheetClassName = '',
  headerClassName = '',
  contentClassName = '',
  footerClassName = '',
  flushPanel = false,
  dockToSelector,
  closeIcon,
  headerExtra,
  inputDir,
  leadId = null,
  leadNumber = null,
  isLegacy = false,
  onSummary,
  summaryBusy = false,
  quickActions,
  onQuickAction,
  selectionScopeText = null,
  onClearSelectionScope,
  onMediaFilesChange,
  linkInsertTarget = 'document',
}) => {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const plusMenuRef = useRef<HTMLDivElement>(null);
  const mediaInputRef = useRef<HTMLInputElement>(null);
  const [dockRightPx, setDockRightPx] = useState<number | null>(null);
  const [insertingLinkKind, setInsertingLinkKind] = useState<'contract' | 'poa' | 'portal' | null>(null);
  const [plusMenuOpen, setPlusMenuOpen] = useState(false);
  const [mediaItems, setMediaItems] = useState<Array<{ id: string; file: File; previewUrl: string }>>([]);

  const appendToRemarks = useCallback(
    (chunk: string) => {
      const trimmed = remarks.trimEnd();
      onRemarksChange(trimmed ? `${trimmed}\n${chunk}` : chunk);
      requestAnimationFrame(() => textareaRef.current?.focus());
    },
    [remarks, onRemarksChange],
  );

  const submitLinkAsk = useCallback(
    (kind: LinkInsertKind, url: string) => {
      const prompt = buildLinkAskPrompt(kind, url, linkInsertTarget);
      if (onQuickAction) {
        onQuickAction(prompt);
        return;
      }
      appendToRemarks(prompt);
    },
    [appendToRemarks, linkInsertTarget, onQuickAction],
  );

  const insertClientLink = async (kind: 'contract' | 'poa') => {
    const id = String(leadId || '').trim();
    if (!id || insertingLinkKind) return;
    setInsertingLinkKind(kind);
    setPlusMenuOpen(false);
    try {
      const url =
        kind === 'contract'
          ? (await fetchLeadContractPublicLink(id, isLegacy))?.url || null
          : await fetchLeadPoaPublicLink(id, isLegacy);
      if (!url) {
        toast.error(
          kind === 'contract'
            ? 'No agreement or contract link is available for this client.'
            : 'No POA link is available for this client.',
        );
        return;
      }
      submitLinkAsk(kind, url);
      toast.success(
        kind === 'contract'
          ? `Asked AI to add the contract link to ${LINK_TARGET_LABEL[linkInsertTarget]}`
          : `Asked AI to add the POA link to ${LINK_TARGET_LABEL[linkInsertTarget]}`,
      );
    } catch (err) {
      console.error(err);
      toast.error('Failed to add the link.');
    } finally {
      setInsertingLinkKind(null);
    }
  };

  const insertPortalLink = () => {
    const ref = String(leadNumber || leadId || '').trim();
    if (!ref) {
      toast.error('No client is linked to this contract.');
      return;
    }
    setPlusMenuOpen(false);
    setInsertingLinkKind('portal');
    try {
      const url = buildPortalUrl(ref.replace(/^legacy_/i, ''));
      submitLinkAsk('portal', url);
      toast.success(`Asked AI to add the portal link to ${LINK_TARGET_LABEL[linkInsertTarget]}`);
    } catch (err) {
      console.error(err);
      toast.error('Failed to add the portal link.');
    } finally {
      setInsertingLinkKind(null);
    }
  };

  const addMediaFiles = (files: FileList | File[] | null) => {
    const incoming = Array.from(files || []).filter(
      (file) => file.type.startsWith('image/') || file.type.startsWith('application/pdf'),
    );
    if (!incoming.length) {
      toast.error('Choose an image or PDF.');
      return;
    }
    setPlusMenuOpen(false);
    setMediaItems((prev) => {
      const next = [
        ...prev,
        ...incoming.map((file) => ({
          id: `${file.name}-${file.size}-${file.lastModified}-${Math.random().toString(36).slice(2, 7)}`,
          file,
          previewUrl: file.type.startsWith('image/') ? URL.createObjectURL(file) : '',
        })),
      ].slice(0, 6);
      onMediaFilesChange?.(next.map((row) => row.file));
      return next;
    });
  };

  const removeMediaItem = (id: string) => {
    setMediaItems((prev) => {
      const target = prev.find((row) => row.id === id);
      if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl);
      const next = prev.filter((row) => row.id !== id);
      onMediaFilesChange?.(next.map((row) => row.file));
      return next;
    });
  };

  const clearMediaItems = useCallback(() => {
    setMediaItems((prev) => {
      prev.forEach((row) => {
        if (row.previewUrl) URL.revokeObjectURL(row.previewUrl);
      });
      onMediaFilesChange?.([]);
      return [];
    });
  }, [onMediaFilesChange]);

  const handleSend = () => {
    if (isApplying || !remarks.trim()) return;
    if (mediaItems.length) clearMediaItems();
    onApplyRemarks();
  };

  useEffect(() => {
    if (!plusMenuOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (plusMenuRef.current?.contains(target)) return;
      setPlusMenuOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setPlusMenuOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [plusMenuOpen]);

  useEffect(() => {
    return () => {
      mediaItems.forEach((row) => {
        if (row.previewUrl) URL.revokeObjectURL(row.previewUrl);
      });
    };
    // Only revoke on unmount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const resizeTextarea = useCallback(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 220)}px`;
  }, []);

  useEffect(() => {
    if (isOpen && textareaRef.current) {
      const timer = setTimeout(() => textareaRef.current?.focus(), 250);
      return () => clearTimeout(timer);
    }
  }, [isOpen]);

  useLayoutEffect(() => {
    if (isOpen) resizeTextarea();
  }, [isOpen, remarks, resizeTextarea]);

  useEffect(() => {
    if (isOpen) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [isOpen, initialSummary, messages, isApplying, thinkingText]);

  useEffect(() => {
    if (!isOpen || !dockToSelector) {
      setDockRightPx(null);
      return;
    }

    let observer: ResizeObserver | null = null;
    const measure = () => {
      const target = document.querySelector(dockToSelector) as HTMLElement | null;
      if (!target || !window.matchMedia('(min-width: 768px)').matches) {
        setDockRightPx(null);
        return;
      }
      if (!observer) {
        observer = new ResizeObserver(measure);
        observer.observe(target);
      }
      setDockRightPx(Math.max(0, Math.round(window.innerWidth - target.getBoundingClientRect().left)));
    };

    measure();
    const raf = requestAnimationFrame(measure);
    const retry = window.setInterval(measure, 120);
    const stopRetry = window.setTimeout(() => window.clearInterval(retry), 2000);
    window.addEventListener('resize', measure);
    return () => {
      cancelAnimationFrame(raf);
      window.clearInterval(retry);
      window.clearTimeout(stopRetry);
      observer?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [isOpen, dockToSelector]);

  const panelDir = inputDir ?? 'ltr';
  const [stickyInputDir, setStickyInputDir] = useState<'ltr' | 'rtl'>(panelDir);

  const quickActionIcon = (id?: string) => {
    switch (id) {
      case 'follow_up':
        return EnvelopeIcon;
      case 'meeting_summary':
        return DocumentTextIcon;
      case 'summarize_lead':
        return UserIcon;
      default:
        return SparklesIcon;
    }
  };

  const dirForText = (text: string): 'ltr' | 'rtl' => {
    const hebrew = (String(text || '').match(/[\u0590-\u05FF]/g) || []).length;
    if (!hebrew) {
      if (/[A-Za-z]/.test(text || '')) return 'ltr';
      return panelDir;
    }
    const latin = (String(text || '').match(/[A-Za-z]/g) || []).length;
    return hebrew >= latin ? 'rtl' : 'ltr';
  };

  /** Direction for the composer: last non-empty line only, so Enter/line breaks don't flip RTL. */
  const dirForInputLine = (text: string): 'ltr' | 'rtl' | null => {
    const lines = String(text || '').split(/\n/);
    let sample = '';
    for (let i = lines.length - 1; i >= 0; i -= 1) {
      if (lines[i].trim()) {
        sample = lines[i];
        break;
      }
    }
    if (!sample) return null;
    const hebrew = (sample.match(/[\u0590-\u05FF]/g) || []).length;
    const latin = (sample.match(/[A-Za-z]/g) || []).length;
    if (!hebrew && !latin) return null;
    if (!hebrew) return 'ltr';
    return hebrew >= latin ? 'rtl' : 'ltr';
  };

  useEffect(() => {
    const next = dirForInputLine(remarks);
    if (next) setStickyInputDir(next);
    else if (!String(remarks || '').trim()) setStickyInputDir(panelDir);
  }, [remarks, panelDir]);

  const remarksDir = stickyInputDir;
  const alignFor = (dir: 'ltr' | 'rtl') => (dir === 'rtl' ? 'text-right' : 'text-left');

  const CHANGE_SECTION_RE =
    /^(Removed:|Added:|Changed:|Inserted after:|Added at beginning:)\n?([\s\S]*)$/;

  const visibleChatText = (text: string) =>
    shortenUrlsForDisplay(
      text
        .replace(/\[\[\/?(?:B|I|U|S)\]\]/gi, '')
        .replace(/\[\[(?:FS|FF):[^\]]+\]\]/gi, '')
        .replace(/\[\[\/(?:FS|FF)\]\]/gi, ''),
    );

  const renderChangeContent = (content: string) => {
    const sections = visibleChatText(content).split(/\n\n+/);
    return sections.map((section, index) => {
      const match = section.match(CHANGE_SECTION_RE);
      if (match) {
        const label = match[1].replace(':', '');
        const body = match[2].trim();
        const isRemoved = label === 'Removed';
        const isChanged = label === 'Changed';
        return (
          <div key={`${label}-${index}`} className={index > 0 ? 'mt-2' : ''}>
            <p
              className={`mb-1 text-xs font-semibold uppercase tracking-wide ${
                isRemoved ? 'text-red-600' : isChanged ? 'text-amber-700' : 'text-emerald-700'
              }`}
            >
              {label}
            </p>
            <div
              dir={dirForText(body)}
              className={`rounded-xl bg-gray-50 px-3 py-2 text-sm leading-snug text-gray-800 ${alignFor(dirForText(body))}`}
            >
              {formatAiChatMessage(body)}
            </div>
          </div>
        );
      }
      return (
        <div
          key={`summary-${index}`}
          dir={dirForText(section)}
          className={`text-sm leading-snug text-gray-700 ${alignFor(dirForText(section))} ${index > 0 ? 'mt-2' : ''}`}
        >
          {formatAiChatMessage(section)}
        </div>
      );
    });
  };

  const renderBubble = (msg: ContractAiReviewMessage, idx: number) => {
    const bubbleDir = dirForText(msg.content);
    return (
    <div
      key={`${msg.role}-${idx}-${msg.content.slice(0, 24)}`}
      className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
    >
      <div
        className={`min-w-0 max-w-[85%] break-words rounded-2xl px-5 py-4 ${
          msg.role === 'user' ? 'contract-ai-bubble-user' : 'contract-ai-bubble-assistant'
        }`}
        style={{ fontSize: '1rem', lineHeight: 1.7, overflowWrap: 'anywhere' }}
        dir={bubbleDir}
      >
        {!conversationOnly && msg.role === 'assistant' && msg.kind === 'answer' ? (
          <p className="mb-2 text-sm font-semibold text-violet-700">Suggestion</p>
        ) : null}
        {!conversationOnly && msg.role === 'assistant' && msg.kind === 'change' ? (
          <div className="min-w-0 break-words">{renderChangeContent(msg.content)}</div>
        ) : msg.role === 'assistant' ? (
          <div className={`min-w-0 break-words text-sm text-gray-800 ${alignFor(bubbleDir)}`}>
            {formatAiChatMessage(visibleChatText(msg.content))}
          </div>
        ) : (
          <p className={`min-w-0 break-words whitespace-pre-wrap text-sm text-white ${alignFor(bubbleDir)}`}>
            {visibleChatText(msg.content)}
          </p>
        )}
      </div>
    </div>
    );
  };

  return (
    <>
      <style>{`
        .contract-ai-bubble-assistant {
          background: #fff;
          color: #1f2937;
          border-bottom-left-radius: 2rem !important;
          border-top-right-radius: 2rem !important;
          border: none;
          box-shadow: none;
          outline: none;
        }
        .contract-ai-bubble-user {
          background: linear-gradient(90deg, #6366f1 0%, #38bdf8 100%);
          color: #fff;
          border-bottom-right-radius: 2rem !important;
          border-top-left-radius: 2rem !important;
        }
        .contract-ai-input-area {
          background: #f3f4f6;
          box-shadow: none;
        }
        .contract-ai-input-shell {
          border-radius: 1rem;
          background: #fff;
          border: none;
          overflow: visible;
        }
        .contract-ai-input-shell:focus-within {
          outline: none;
          box-shadow: none;
        }
        .contract-ai-input-area textarea {
          overflow-y: auto;
          scrollbar-width: none;
          -ms-overflow-style: none;
          outline: none;
          box-shadow: none;
        }
        .contract-ai-input-area textarea:focus {
          outline: none;
          box-shadow: none;
        }
        .contract-ai-input-area textarea::-webkit-scrollbar {
          display: none;
        }
        .contract-ai-welcome-card {
          display: flex;
          align-items: center;
          gap: 0.75rem;
          width: 100%;
          border-radius: 0.85rem;
          border: none;
          background: #fff;
          padding: 0.85rem 0.9rem;
          text-align: left;
          transition: box-shadow 0.15s ease, background 0.15s ease;
        }
        .contract-ai-welcome-card:hover {
          box-shadow: 0 8px 20px rgba(124, 58, 237, 0.08);
        }
        .contract-ai-welcome-card:disabled {
          opacity: 0.55;
          cursor: not-allowed;
        }
        .contract-ai-welcome-card-icon {
          display: flex;
          height: 2.85rem;
          width: 2.85rem;
          flex-shrink: 0;
          align-items: center;
          justify-content: center;
          border-radius: 0.8rem;
          background: #ede9fe;
          color: #7c3aed;
        }
        .contract-ai-welcome-card-title {
          color: #111827;
        }
        .contract-ai-welcome-card-hint {
          color: #6b7280;
        }
        .contract-ai-sheet-scroll,
        .contract-ai-sheet-scroll * {
          scrollbar-width: none !important;
          -ms-overflow-style: none !important;
        }
        .contract-ai-sheet-scroll::-webkit-scrollbar,
        .contract-ai-sheet-scroll *::-webkit-scrollbar {
          width: 0 !important;
          height: 0 !important;
          display: none !important;
          background: transparent !important;
        }
      `}</style>

      <MobileBottomSheet
        open={isOpen}
        onClose={onClose}
        title={title}
        subtitle={subtitle}
        headerRight={
          <>
            {onSummary ? (
              <button
                type="button"
                className="btn h-9 min-h-9 gap-1.5 rounded-full border-0 bg-[#1c1917] px-3 text-sm font-semibold text-[#f7f4ee] hover:bg-black disabled:opacity-70"
                onClick={onSummary}
                disabled={summaryBusy}
                title="Improve contract with AI using meeting summaries"
                aria-label="Summary"
              >
                <SparklesIcon className="h-4 w-4 shrink-0" />
                Summary
              </button>
            ) : null}
            <button
              type="button"
              className="btn btn-ghost btn-circle btn-sm text-base-content/60 hover:bg-base-200 hover:text-base-content"
              onClick={onClose}
              aria-label="Close AI sidebar"
              title="Close"
            >
              {closeIcon ?? <XMarkIcon className="h-5 w-5" />}
            </button>
          </>
        }
        zIndex={zIndex ?? 70}
        desktopLayout="drawer-right"
        mobileFullHeight
        sheetClassName={`print-hide !bg-[#f3f4f6] !shadow-none md:max-w-md ${
          flushPanel
            ? '!rounded-none max-md:!rounded-none md:!rounded-none md:!border-0'
            : 'md:!rounded-tl-3xl md:!rounded-bl-3xl'
        } ${sheetClassName}`}
        sheetStyle={{
          boxShadow: 'none',
          ...(dockRightPx != null ? { marginRight: dockRightPx } : {}),
        }}
        overlayClassName="md:bg-transparent md:pointer-events-none"
        scrollLock="mobile"
        contentClassName={`contract-ai-sheet-scroll scrollbar-hide !overflow-x-hidden !p-0 !bg-[#f3f4f6] ${contentClassName}`}
        headerClassName={`!h-16 !min-h-16 !max-h-16 !items-center !overflow-hidden !px-4 !py-0 !border-0 !shadow-none md:!px-5 ${
          flushPanel ? '!bg-[#f3f4f6]' : '!bg-white'
        } ${headerClassName}`}
        subtitle={undefined}
        footerClassName={`!border-0 !border-t-0 !shadow-none !bg-[#f3f4f6] ${footerClassName}`}
        footer={
          <div className="contract-ai-input-area p-4 pt-3" data-sheet-no-drag>
            {selectionScopeText ? (
              <div className="mb-2 flex flex-wrap items-center gap-2 px-0.5">
                <div
                  className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-violet-200 bg-violet-50 py-1 pl-2.5 pr-1 text-xs font-medium text-violet-800 shadow-sm"
                  title={selectionScopeText}
                >
                  <HashtagIcon className="h-3.5 w-3.5 shrink-0 text-violet-600" aria-hidden />
                  <span className="min-w-0 truncate">
                    Section highlighted — edits stay in this passage
                  </span>
                  <button
                    type="button"
                    className="btn btn-ghost h-6 min-h-6 w-6 rounded-full border-0 p-0 text-violet-700 hover:bg-violet-100"
                    onClick={() => onClearSelectionScope?.()}
                    title="Clear highlighted section"
                    aria-label="Clear highlighted section"
                  >
                    <XMarkIcon className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ) : null}
            {mediaItems.length > 0 ? (
              <div className="mb-2 flex flex-wrap gap-2 px-0.5">
                {mediaItems.map((item) => (
                  <div
                    key={item.id}
                    className="group relative flex h-14 w-14 items-center justify-center overflow-hidden rounded-xl bg-white shadow-sm"
                    title={item.file.name}
                  >
                    {item.previewUrl ? (
                      <img src={item.previewUrl} alt="" className="h-full w-full object-cover" />
                    ) : (
                      <DocumentTextIcon className="h-6 w-6 text-gray-500" />
                    )}
                    <button
                      type="button"
                      className="absolute right-0.5 top-0.5 flex h-5 w-5 items-center justify-center rounded-full bg-black/70 text-white opacity-0 transition group-hover:opacity-100"
                      onClick={() => removeMediaItem(item.id)}
                      aria-label={`Remove ${item.file.name}`}
                      title="Remove"
                    >
                      <XMarkIcon className="h-3 w-3" />
                    </button>
                  </div>
                ))}
              </div>
            ) : null}
            <div className="flex items-end gap-2">
              <div className="contract-ai-input-shell relative flex min-w-0 flex-1 items-end overflow-visible">
                <div ref={plusMenuRef} className="relative shrink-0 self-center pl-2">
                  <button
                    type="button"
                    className="btn btn-ghost h-9 min-h-9 w-9 rounded-full border-0 p-0 text-gray-600 hover:bg-gray-100 hover:text-gray-900"
                    onClick={() => setPlusMenuOpen((open) => !open)}
                    disabled={isApplying}
                    aria-label="Add attachment or link"
                    aria-expanded={plusMenuOpen}
                    aria-haspopup="menu"
                    title="Add"
                  >
                    <PlusIcon className="h-5 w-5" strokeWidth={2.25} />
                  </button>
                  {plusMenuOpen ? (
                    <div
                      role="menu"
                      className="absolute bottom-[calc(100%+0.5rem)] left-0 z-30 w-64 overflow-hidden rounded-2xl border-0 bg-white py-1.5 shadow-xl ring-1 ring-black/5"
                    >
                      <button
                        type="button"
                        role="menuitem"
                        className="flex w-full items-start gap-3 px-3.5 py-2.5 text-left transition hover:bg-gray-50 disabled:opacity-50"
                        onClick={insertPortalLink}
                        disabled={isApplying || insertingLinkKind !== null || !(leadNumber || leadId)}
                      >
                        {insertingLinkKind === 'portal' ? (
                          <span className="mt-0.5 loading loading-spinner loading-xs shrink-0" />
                        ) : (
                          <LinkIcon className="mt-0.5 h-5 w-5 shrink-0 text-violet-600" />
                        )}
                        <span className="min-w-0">
                          <span className="block text-sm font-medium text-gray-900">Client portal link</span>
                          <span className="block text-xs text-gray-500">
                            Ask AI to add it to {LINK_TARGET_LABEL[linkInsertTarget]}
                          </span>
                        </span>
                      </button>
                      {leadId ? (
                        <>
                          <button
                            type="button"
                            role="menuitem"
                            className="flex w-full items-start gap-3 px-3.5 py-2.5 text-left transition hover:bg-gray-50 disabled:opacity-50"
                            onClick={() => void insertClientLink('contract')}
                            disabled={isApplying || insertingLinkKind !== null}
                          >
                            {insertingLinkKind === 'contract' ? (
                              <span className="mt-0.5 loading loading-spinner loading-xs shrink-0" />
                            ) : (
                              <DocumentCheckIcon className="mt-0.5 h-5 w-5 shrink-0 text-gray-500" />
                            )}
                            <span className="min-w-0">
                              <span className="block text-sm font-medium text-gray-900">Contract link</span>
                              <span className="block text-xs text-gray-500">
                                Ask AI to add it to {LINK_TARGET_LABEL[linkInsertTarget]}
                              </span>
                            </span>
                          </button>
                          <button
                            type="button"
                            role="menuitem"
                            className="flex w-full items-start gap-3 px-3.5 py-2.5 text-left transition hover:bg-gray-50 disabled:opacity-50"
                            onClick={() => void insertClientLink('poa')}
                            disabled={isApplying || insertingLinkKind !== null}
                          >
                            {insertingLinkKind === 'poa' ? (
                              <span className="mt-0.5 loading loading-spinner loading-xs shrink-0" />
                            ) : (
                              <DocumentTextIcon className="mt-0.5 h-5 w-5 shrink-0 text-gray-500" />
                            )}
                            <span className="min-w-0">
                              <span className="block text-sm font-medium text-gray-900">POA link</span>
                              <span className="block text-xs text-gray-500">
                                Ask AI to add it to {LINK_TARGET_LABEL[linkInsertTarget]}
                              </span>
                            </span>
                          </button>
                        </>
                      ) : null}
                      <div className="my-1 border-t border-gray-100" />
                      <button
                        type="button"
                        role="menuitem"
                        className="flex w-full items-start gap-3 px-3.5 py-2.5 text-left transition hover:bg-gray-50 disabled:opacity-50"
                        onClick={() => mediaInputRef.current?.click()}
                        disabled={isApplying}
                      >
                        <PhotoIcon className="mt-0.5 h-5 w-5 shrink-0 text-violet-600" />
                        <span className="min-w-0">
                          <span className="block text-sm font-medium text-gray-900">Media</span>
                          <span className="block text-xs text-gray-500">Attach image or PDF to this chat</span>
                        </span>
                      </button>
                    </div>
                  ) : null}
                  <input
                    ref={mediaInputRef}
                    type="file"
                    accept="image/*,application/pdf"
                    multiple
                    className="hidden"
                    onChange={(event) => {
                      addMediaFiles(event.target.files);
                      event.target.value = '';
                    }}
                  />
                </div>
                <textarea
                  ref={textareaRef}
                  rows={1}
                  className={`min-h-[3rem] min-w-0 flex-1 resize-none border-0 bg-transparent py-3 text-base leading-relaxed text-gray-900 placeholder:text-gray-500 focus:outline-none focus:ring-0 ${
                    remarksDir === 'rtl' ? 'pl-5 pr-1 text-right' : 'pl-1 pr-5 text-left'
                  }`}
                  placeholder={placeholder}
                  dir={remarksDir}
                  lang={remarksDir === 'rtl' ? 'he' : undefined}
                  style={{ unicodeBidi: 'plaintext' }}
                  value={remarks}
                  onChange={(e) => onRemarksChange(e.target.value)}
                  disabled={isApplying}
                  onKeyDown={(e) => {
                    if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
                    e.preventDefault();
                    handleSend();
                  }}
                />
              </div>
              <button
                type="button"
                className="btn btn-circle h-12 w-12 shrink-0 border-0 bg-gradient-to-r from-violet-600 to-indigo-600 text-white shadow-md hover:from-violet-700 hover:to-indigo-700 disabled:opacity-60"
                onClick={handleSend}
                disabled={isApplying || !remarks.trim()}
                aria-label="Send"
                title="Send"
              >
                {isApplying ? (
                  <span className="loading loading-spinner loading-sm" />
                ) : (
                  <PaperAirplaneIcon className="h-5 w-5" />
                )}
              </button>
            </div>
          </div>
        }
      >
        <div className="min-h-full min-w-0 space-y-4 overflow-x-hidden bg-[#f3f4f6] p-4 md:p-5">
          {subtitle ? (
            <p className="text-sm text-gray-500">{subtitle}</p>
          ) : null}
          {headerExtra ? (
            <div className="rounded-2xl bg-white px-4 py-3 shadow-sm">{headerExtra}</div>
          ) : null}
          {initialSummary ? (
            <div className="flex justify-start">
              <div
                className="contract-ai-bubble-assistant min-w-0 max-w-[85%] break-words rounded-2xl px-5 py-4"
                style={{ fontSize: '1rem', lineHeight: 1.7, overflowWrap: 'anywhere' }}
                dir={dirForText(initialSummary || '')}
              >
                {conversationOnly ? (
                  <div className={`min-w-0 break-words text-sm text-gray-800 ${alignFor(dirForText(initialSummary || ''))}`}>
                    {formatAiChatMessage(initialSummary || '')}
                  </div>
                ) : (
                  renderChangeContent(initialSummary)
                )}
              </div>
            </div>
          ) : null}

          {!initialSummary && messages.length === 0 && !isApplying ? (
            quickActions && quickActions.length > 0 ? (
              <div className="grid w-full grid-cols-1 gap-2.5">
                {quickActions.map((action) => {
                  const Icon = quickActionIcon(action.id);
                  return (
                    <button
                      key={action.id || action.label}
                      type="button"
                      className="contract-ai-welcome-card"
                      disabled={isApplying}
                      onClick={() => onQuickAction?.(action.prompt)}
                    >
                      <span className="contract-ai-welcome-card-icon">
                        <Icon className="h-6 w-6" />
                      </span>
                      <span className="min-w-0 text-left leading-snug">
                        <span className="contract-ai-welcome-card-title block text-sm font-semibold">
                          {action.label}
                        </span>
                        {action.hint ? (
                          <span className="contract-ai-welcome-card-hint mt-0.5 block text-xs">
                            {action.hint}
                          </span>
                        ) : null}
                      </span>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="flex justify-start">
                <div
                  className={`contract-ai-bubble-assistant max-w-[85%] rounded-2xl px-5 py-4 text-sm text-gray-600 ${alignFor(panelDir)}`}
                  dir={panelDir}
                >
                  {conversationOnly
                    ? panelDir === 'rtl'
                      ? 'שאלו כל דבר על הפגישה, או תארו מה לכתוב בסיכום.'
                      : 'Ask anything about this document, or describe what you want written.'
                    : 'Add a question or change request below.'}
                </div>
              </div>
            )
          ) : null}

          {messages.map(renderBubble)}

          {isApplying ? (
            <div className="flex justify-start">
              <div
                className="contract-ai-bubble-assistant max-w-[85%] rounded-2xl px-5 py-4"
                dir={dirForText(thinkingText || '')}
              >
                {conversationOnly ? null : (
                  <p className="mb-2 text-sm font-semibold text-violet-700">Working…</p>
                )}
                <p className={`whitespace-pre-wrap text-sm leading-relaxed text-gray-600 ${alignFor(dirForText(thinkingText || ''))}`}>
                  {formatAiThinkingDisplay(thinkingText || '') || 'Starting…'}
                </p>
              </div>
            </div>
          ) : null}

          <div ref={messagesEndRef} />
        </div>
      </MobileBottomSheet>
    </>
  );
};

export default ContractAiReviewPanel;
