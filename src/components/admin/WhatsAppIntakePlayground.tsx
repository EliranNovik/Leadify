import React, { useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { Bot, RotateCcw, SendHorizontal, UserRound } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { buildApiUrl } from '../../lib/api';
import {
  playgroundHasHebrew,
  playgroundReplyTexts,
  splitWhatsAppFormattedText,
  type PlaygroundMessage,
  type PlaygroundSession,
} from '../../lib/whatsappIntakePlayground';

const STARTER_PROMPTS = [
  'Hello, I need help with immigration.',
  'שלום, אני צריך עזרה בנושא אזרחות.',
  'I would like to speak with a lawyer about a work visa.',
];

function formatClock(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function FormattedBubbleText({ text }: { text: string }) {
  return (
    <>
      {splitWhatsAppFormattedText(text).map((part, index) => (
        part.bold ? <strong key={index}>{part.text}</strong> : <span key={index}>{part.text}</span>
      ))}
    </>
  );
}

async function playgroundFetch(body: Record<string, unknown>) {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  const response = await fetch(buildApiUrl('/api/whatsapp-intake/admin/playground'), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
  const json = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(json.error || 'Request failed');
  return json;
}

const WhatsAppIntakePlayground: React.FC = () => {
  const [messages, setMessages] = useState<PlaygroundMessage[]>([]);
  const [session, setSession] = useState<PlaygroundSession | null>(null);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const threadRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    const thread = threadRef.current;
    if (!thread) return;
    thread.scrollTop = thread.scrollHeight;
  }, [messages, sending]);

  const resetChat = () => {
    if (sending) return;
    setMessages([]);
    setSession(null);
    setDraft('');
    inputRef.current?.focus();
  };

  const sendClientMessage = async (rawText?: string) => {
    const text = String(rawText ?? draft).trim();
    if (!text || sending) return;

    const inbound: PlaygroundMessage = {
      id: messages.length + 1,
      direction: 'in',
      message: text,
      sender_name: 'Client',
      sent_at: new Date().toISOString(),
    };
    const nextMessages = [...messages, inbound];
    setMessages(nextMessages);
    setDraft('');
    setSending(true);

    try {
      const json = await playgroundFetch({
        messages: nextMessages,
        session,
      });
      if (json.sentWhatsApp) toast.error('Playground must never send WhatsApp');
      const replies = playgroundReplyTexts(json);
      if (!json.success || !replies.length) {
        if (json.error) toast.error(json.error);
        setMessages((current) => [
          ...current,
          {
            id: current.length + 1,
            direction: 'out',
            message: 'The assistant could not prepare a reply. Please try again.',
            sender_name: 'Intake assistant',
            sent_at: new Date().toISOString(),
          },
        ]);
        return;
      }
      setSession(json.session || session);
      setMessages((current) => [
        ...current,
        ...replies.map((reply, index) => ({
          id: current.length + 1 + index,
          direction: 'out' as const,
          message: reply,
          sender_name: 'Intake assistant',
          sent_at: new Date().toISOString(),
        })),
      ]);
    } catch (error) {
      toast.error((error as Error).message);
      setMessages((current) => [
        ...current,
        {
          id: current.length + 1,
          direction: 'out',
          message: 'The assistant is unavailable right now. Please try again.',
          sender_name: 'Intake assistant',
          sent_at: new Date().toISOString(),
        },
      ]);
    } finally {
      setSending(false);
      inputRef.current?.focus();
    }
  };

  return (
    <section className="overflow-hidden rounded-2xl border border-base-200 bg-base-100 shadow-sm">
      <div className="flex items-center justify-between gap-3 border-b border-black/5 bg-[#075E54] px-4 py-3 text-white">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-full bg-white/15">
            <Bot className="h-6 w-6" />
          </div>
          <div className="min-w-0">
            <h3 className="truncate font-semibold">Intake Specialist</h3>
            <p className="truncate text-xs text-white/75">
              {sending ? 'typing…' : 'Playground chat · never sends WhatsApp'}
            </p>
          </div>
        </div>
        <button
          type="button"
          className="btn btn-ghost btn-sm gap-1.5 text-white hover:bg-white/10"
          onClick={resetChat}
          disabled={sending || (!messages.length && !draft)}
        >
          <RotateCcw className="h-4 w-4" />
          New chat
        </button>
      </div>

      <div
        ref={threadRef}
        className="flex h-[32rem] flex-col gap-3 overflow-y-auto bg-[#efeae2] px-3 py-4 md:px-5"
      >
        {messages.length === 0 && !sending ? (
          <div className="m-auto flex max-w-md flex-col items-center gap-4 px-4 text-center">
            <div className="flex h-14 w-14 items-center justify-center rounded-full bg-white shadow-sm">
              <UserRound className="h-7 w-7 text-[#075E54]" />
            </div>
            <div>
              <p className="font-semibold text-gray-800">Write as the client</p>
              <p className="mt-1 text-sm text-gray-600">
                Send a message and continue the conversation. Replies stay in this chat and never go to WhatsApp.
              </p>
            </div>
            <div className="flex flex-wrap justify-center gap-2">
              {STARTER_PROMPTS.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  className="rounded-full bg-white px-3 py-1.5 text-xs font-medium text-gray-700 shadow-sm hover:bg-white/80"
                  onClick={() => void sendClientMessage(prompt)}
                >
                  {prompt}
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((row) => {
            const outgoing = row.direction === 'in';
            const hebrew = playgroundHasHebrew(row.message);
            return (
              <div key={row.id} className={`flex ${outgoing ? 'justify-end' : 'justify-start'}`}>
                <div className={`flex max-w-[85%] items-end gap-2 ${outgoing ? 'flex-row-reverse' : ''}`}>
                  {!outgoing && (
                    <div className="mb-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#075E54] text-white">
                      <Bot className="h-4 w-4" />
                    </div>
                  )}
                  <div
                    className={`rounded-2xl px-3 py-2 shadow-sm ${
                      outgoing
                        ? 'rounded-br-md bg-[#dcf8c6] text-gray-900'
                        : 'rounded-bl-md bg-white text-gray-900'
                    }`}
                    dir={hebrew ? 'rtl' : 'ltr'}
                  >
                    <p className={`whitespace-pre-wrap break-words text-sm leading-relaxed ${hebrew ? 'text-right' : 'text-left'}`}>
                      <FormattedBubbleText text={row.message} />
                    </p>
                    <p className={`mt-1 text-[10px] text-gray-500 ${outgoing ? 'text-right' : 'text-left'}`}>
                      {formatClock(row.sent_at)}
                    </p>
                  </div>
                </div>
              </div>
            );
          })
        )}

        {sending && (
          <div className="flex justify-start">
            <div className="flex items-end gap-2">
              <div className="mb-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#075E54] text-white">
                <Bot className="h-4 w-4" />
              </div>
              <div className="rounded-2xl rounded-bl-md bg-white px-4 py-3 shadow-sm">
                <div className="flex items-center gap-1">
                  <span className="h-2 w-2 animate-bounce rounded-full bg-gray-400 [animation-delay:-0.2s]" />
                  <span className="h-2 w-2 animate-bounce rounded-full bg-gray-400 [animation-delay:-0.1s]" />
                  <span className="h-2 w-2 animate-bounce rounded-full bg-gray-400" />
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      <form
        className="flex items-end gap-2 border-t border-black/5 bg-[#f0f2f5] px-3 py-3"
        onSubmit={(event) => {
          event.preventDefault();
          void sendClientMessage();
        }}
      >
        <textarea
          ref={inputRef}
          rows={1}
          className="textarea max-h-32 min-h-11 flex-1 resize-none rounded-2xl border-0 bg-white px-4 py-2.5 text-sm shadow-sm focus:outline-none"
          placeholder="Type a client message"
          value={draft}
          disabled={sending}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey) {
              event.preventDefault();
              void sendClientMessage();
            }
          }}
        />
        <button
          type="submit"
          className="btn btn-circle border-0 bg-[#075E54] text-white hover:bg-[#064e46] disabled:bg-[#075E54]/40"
          disabled={sending || !draft.trim()}
          aria-label="Send client message"
        >
          <SendHorizontal className="h-5 w-5" />
        </button>
      </form>
    </section>
  );
};

export default WhatsAppIntakePlayground;
