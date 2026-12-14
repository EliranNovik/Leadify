import React, { useCallback, useEffect, useState } from 'react';
import { SparklesIcon } from '@heroicons/react/24/outline';
import toast from 'react-hot-toast';
import ContractAiReviewPanel, { type ContractAiReviewMessage } from '../ContractAiReviewPanel';
import { WHATSAPP_AI_QUICK_ACTIONS } from '../../lib/aiProfessionalWriting';
import { runWhatsAppComposeAiChat } from '../../lib/whatsappComposeAiChat';

export function formatWhatsAppAiTranscript(
  messages: Array<{ direction?: string | null; message?: string | null; content?: string | null }>,
  limit = 12,
): string {
  return messages
    .slice(-limit)
    .map((row) => {
      const text = String(row.message || row.content || '').replace(/\s+/g, ' ').trim();
      if (!text) return '';
      const who = row.direction === 'out' ? 'Staff' : 'Client';
      return `${who}: ${text.slice(0, 400)}`;
    })
    .filter(Boolean)
    .join('\n');
}

export function whatsAppPageAiLead(client: {
  id?: string | number | null;
  lead_id?: string | number | null;
  isContact?: boolean;
  lead_type?: string | null;
  name?: string | null;
  lead_number?: string | null;
} | null | undefined) {
  if (!client) return { leadId: null as string | null, isLegacy: false, name: null as string | null, leadNumber: null as string | null };
  const raw = client.isContact && client.lead_id != null ? String(client.lead_id) : String(client.id ?? '');
  const isLegacy = client.lead_type === 'legacy' || raw.toLowerCase().startsWith('legacy_');
  return {
    leadId: raw.replace(/^legacy_/i, '') || null,
    isLegacy,
    name: client.name || null,
    leadNumber: client.lead_number || null,
  };
}

export function WhatsAppAiOpenButton({
  onClick,
  disabled = false,
  compact = false,
}: {
  onClick: () => void;
  disabled?: boolean;
  /** Circle control that sits inside the message field. */
  compact?: boolean;
}) {
  return (
    <span className={`relative inline-flex shrink-0 ${compact ? 'self-end' : ''}`}>
      <span className="pointer-events-none absolute -right-1 -top-1 z-10 rounded-full bg-violet-600 px-1.5 py-0.5 text-[9px] font-bold uppercase leading-none tracking-wide text-white">
        New
      </span>
      <button
        type="button"
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          onClick();
        }}
        disabled={disabled}
        title="AI WhatsApp assistant"
        aria-label="AI WhatsApp assistant"
        className={
          compact
            ? 'inline-flex h-10 w-10 min-h-10 min-w-10 shrink-0 items-center justify-center rounded-full border-0 bg-transparent p-0 text-violet-600 shadow-none hover:bg-black/5 disabled:opacity-40'
            : 'btn btn-ghost btn-sm h-10 min-h-10 shrink-0 gap-1 px-2 text-violet-700 hover:bg-violet-50 disabled:opacity-40'
        }
      >
        <SparklesIcon className="h-5 w-5" />
        {compact ? null : <span className="hidden text-sm font-semibold sm:inline">AI</span>}
      </button>
    </span>
  );
}

type WhatsAppAiAssistantProps = {
  isOpen: boolean;
  onClose: () => void;
  draft: string;
  onDraftChange: (text: string) => void;
  /** True when the 24-hour window blocks free-text send. */
  windowClosed: boolean;
  clientName?: string | null;
  leadNumber?: string | null;
  leadId?: string | null;
  isLegacy?: boolean;
  category?: string | null;
  language?: string | null;
  messages?: Array<{ direction?: string | null; message?: string | null; content?: string | null }>;
};

const WhatsAppAiAssistant: React.FC<WhatsAppAiAssistantProps> = ({
  isOpen,
  onClose,
  draft,
  onDraftChange,
  windowClosed,
  clientName,
  leadNumber,
  leadId,
  isLegacy,
  category,
  language,
  messages = [],
}) => {
  const [chatMessages, setChatMessages] = useState<ContractAiReviewMessage[]>([]);
  const [remarks, setRemarks] = useState('');
  const [applying, setApplying] = useState(false);
  const [thinkingText, setThinkingText] = useState<string | null>(null);

  useEffect(() => {
    setChatMessages([]);
    setRemarks('');
  }, [leadId, leadNumber]);

  const run = useCallback(
    async (text: string) => {
      const trimmed = text.trim();
      if (!trimmed || applying) return;
      setRemarks('');
      setChatMessages((prev) => [...prev, { role: 'user', content: trimmed }]);
      setApplying(true);
      setThinkingText(null);
      try {
        const result = await runWhatsAppComposeAiChat({
          windowClosed,
          body: draft,
          remarks: trimmed,
          clientName,
          leadNumber,
          language,
          category,
          leadId,
          isLegacy,
          recentTranscript: formatWhatsAppAiTranscript(messages),
          chatHistory: chatMessages,
          onThinking: setThinkingText,
        });
        if (result.intent === 'action' && result.body && !windowClosed) {
          onDraftChange(result.body);
          setChatMessages((prev) => [
            ...prev,
            { role: 'assistant', content: result.summary || 'Draft updated in the message box.', kind: 'change' },
          ]);
        } else {
          setChatMessages((prev) => [
            ...prev,
            { role: 'assistant', content: result.summary, kind: 'answer' },
          ]);
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : 'WhatsApp assistant failed';
        toast.error(message);
        setChatMessages((prev) => [...prev, { role: 'assistant', content: message, kind: 'answer' }]);
      } finally {
        setApplying(false);
        setThinkingText(null);
      }
    },
    [
      applying,
      windowClosed,
      draft,
      clientName,
      leadNumber,
      language,
      category,
      leadId,
      isLegacy,
      messages,
      chatMessages,
      onDraftChange,
    ],
  );

  return (
    <ContractAiReviewPanel
      isOpen={isOpen}
      onClose={onClose}
      initialSummary={null}
      messages={chatMessages}
      remarks={remarks}
      onRemarksChange={setRemarks}
      onApplyRemarks={() => void run(remarks)}
      isApplying={applying}
      thinkingText={thinkingText}
      zIndex={10060}
      title={
        <span className="flex items-center gap-2">
          <SparklesIcon className="h-5 w-5 shrink-0 text-violet-600" />
          <span>AI WhatsApp assistant</span>
        </span>
      }
      placeholder={
        windowClosed
          ? 'Window closed — I can answer, but I can’t send a message…'
          : 'Ask for a reply, a follow-up, or a case question…'
      }
      conversationOnly
      flushPanel
      linkInsertTarget="email"
      leadId={leadId}
      leadNumber={leadNumber}
      isLegacy={isLegacy}
      quickActions={WHATSAPP_AI_QUICK_ACTIONS}
      onQuickAction={(prompt) => void run(prompt)}
      headerExtra={
        windowClosed ? (
          <div className="mx-4 mb-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
            24-hour window is closed. I can answer questions, and I can’t send a free-text WhatsApp message. Use a template.
          </div>
        ) : null
      }
    />
  );
};

export default WhatsAppAiAssistant;
