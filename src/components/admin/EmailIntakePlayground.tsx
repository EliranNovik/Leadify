import React, { useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { Mail, RotateCcw, SendHorizontal } from 'lucide-react';
import { FaWhatsapp } from 'react-icons/fa';
import { supabase } from '../../lib/supabase';
import { buildApiUrl } from '../../lib/api';
import {
  playgroundHasHebrew,
  playgroundReplyTexts,
  splitWhatsAppFormattedText,
  type PlaygroundMessage,
  type PlaygroundSession,
} from '../../lib/whatsappIntakePlayground';
import { emailPlaygroundReplySubject, emailPlaygroundSubject } from '../../lib/emailIntakePlayground';

const OFFICE_EMAIL = 'office@lawoffice.org.il';
const CLIENT_EMAIL = 'client@example.com';
const STARTER_EMAILS = [
  { subject: 'German passport', body: 'Hello, I need help with a German passport based on family heritage.' },
  { subject: 'אזרחות', body: 'שלום, אני צריך עזרה בנושא אזרחות.' },
  { subject: 'Work visa', body: 'I would like to speak with a lawyer about a work visa.' },
];

function formatClock(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function FormattedEmailText({ text }: { text: string }) {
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
  const response = await fetch(buildApiUrl('/api/email-intake/admin/playground'), {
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

const EmailIntakePlayground: React.FC = () => {
  const [messages, setMessages] = useState<PlaygroundMessage[]>([]);
  const [session, setSession] = useState<PlaygroundSession | null>(null);
  const [subject, setSubject] = useState('Immigration inquiry');
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const threadRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const threadSubject = messages[0]?.subject || subject;

  useEffect(() => {
    const thread = threadRef.current;
    if (!thread) return;
    thread.scrollTop = thread.scrollHeight;
  }, [messages, sending]);

  const resetMail = () => {
    if (sending) return;
    setMessages([]);
    setSession(null);
    setSubject('Immigration inquiry');
    setDraft('');
    inputRef.current?.focus();
  };

  const sendClientEmail = async (raw?: { subject?: string; body?: string }) => {
    const text = String(raw?.body ?? draft).trim();
    const nextSubject = emailPlaygroundSubject(raw?.subject || threadSubject);
    if (!text || sending) return;

    const inbound: PlaygroundMessage = {
      id: messages.length + 1,
      direction: 'in',
      message: text,
      sender_name: 'Client',
      sent_at: new Date().toISOString(),
      subject: messages.length ? emailPlaygroundReplySubject(nextSubject) : nextSubject,
    };
    const nextMessages = [...messages, inbound];
    setMessages(nextMessages);
    setDraft('');
    setSending(true);

    try {
      const json = await playgroundFetch({
        messages: nextMessages,
        session,
        subject: nextSubject,
      });
      if (json.sentEmail) toast.error('Playground must never send email');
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
            subject: emailPlaygroundReplySubject(nextSubject),
            system: true,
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
          subject: json.subject || emailPlaygroundReplySubject(nextSubject),
          system: Boolean(json.skipped),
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
          subject: emailPlaygroundReplySubject(nextSubject),
          system: true,
        },
      ]);
    } finally {
      setSending(false);
      inputRef.current?.focus();
    }
  };

  return (
    <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
      <div className="flex items-center justify-between gap-3 border-b border-slate-200 bg-slate-50 px-4 py-3">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-blue-600 text-white">
            <Mail className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <h3 className="truncate font-semibold text-slate-900">Email Intake Specialist</h3>
            <p className="truncate text-xs text-slate-500">
              {sending ? 'Preparing reply…' : 'Playground mailbox · never sends email'}
            </p>
          </div>
        </div>
        <button
          type="button"
          className="btn btn-ghost btn-sm gap-1.5 text-slate-700"
          onClick={resetMail}
          disabled={sending || (!messages.length && !draft)}
        >
          <RotateCcw className="h-4 w-4" />
          New email
        </button>
      </div>

      <div ref={threadRef} className="flex h-[32rem] flex-col gap-3 overflow-y-auto bg-slate-100 px-3 py-4 md:px-5">
        {messages.length === 0 && !sending ? (
          <div className="m-auto flex max-w-lg flex-col items-center gap-4 px-4 text-center">
            <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-white shadow-sm">
              <Mail className="h-7 w-7 text-blue-600" />
            </div>
            <div>
              <p className="font-semibold text-slate-800">Write as the client</p>
              <p className="mt-1 text-sm text-slate-600">
                Send an email and continue the thread. Replies stay in this mailbox and never go to the office inbox.
              </p>
            </div>
            <div className="flex flex-wrap justify-center gap-2">
              {STARTER_EMAILS.map((item) => (
                <button
                  key={item.subject}
                  type="button"
                  className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 shadow-sm hover:bg-slate-50"
                  onClick={() => {
                    setSubject(item.subject);
                    void sendClientEmail(item);
                  }}
                >
                  {item.subject}
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((row) => {
            const incoming = row.direction === 'in';
            const hebrew = playgroundHasHebrew(row.message);
            return (
              <article
                key={row.id}
                className={`rounded-xl border px-4 py-3 shadow-sm ${
                  incoming ? 'border-slate-200 bg-white' : 'border-blue-100 bg-blue-50'
                }`}
              >
                <div className="mb-2 flex flex-wrap items-start justify-between gap-2 text-xs text-slate-500">
                  <div>
                    <p>
                      <span className="font-semibold text-slate-700">From:</span>{' '}
                      {incoming ? CLIENT_EMAIL : OFFICE_EMAIL}
                    </p>
                    <p>
                      <span className="font-semibold text-slate-700">To:</span>{' '}
                      {incoming ? OFFICE_EMAIL : CLIENT_EMAIL}
                    </p>
                  </div>
                  <p>{formatClock(row.sent_at)}</p>
                </div>
                <h4 className="mb-2 text-base font-semibold text-slate-900">
                  {row.subject || (incoming ? threadSubject : emailPlaygroundReplySubject(threadSubject))}
                </h4>
                <div
                  className={`whitespace-pre-wrap break-words text-sm leading-relaxed text-slate-800 ${hebrew ? 'text-right' : 'text-left'}`}
                  dir={hebrew ? 'rtl' : 'ltr'}
                >
                  <FormattedEmailText text={row.message} />
                </div>
                {!incoming && !row.system && (
                  <>
                    <div className="mt-3 border-t border-blue-100 pt-3 text-sm text-slate-700">
                      <p>If you prefer, you can continue this conversation on WhatsApp.</p>
                      <p className="mt-1 font-semibold">+972 55-278-0162</p>
                      <span className="mt-2 inline-flex items-center gap-1.5 rounded-md bg-[#25D366] px-3 py-1.5 text-xs font-semibold text-white">
                        <FaWhatsapp className="h-3.5 w-3.5" aria-hidden />
                        Continue on WhatsApp
                      </span>
                    </div>
                    <div className="mt-3 rounded-xl border border-gray-200 bg-gray-100 px-3 py-2.5 text-xs leading-snug text-gray-500">
                      <p className="font-semibold text-gray-600">Ai Agent</p>
                      <p>Intake Assistant · Administration</p>
                      <p>{OFFICE_EMAIL}</p>
                      <p>lawoffice.org.il/en</p>
                    </div>
                  </>
                )}
              </article>
            );
          })
        )}

        {sending && (
          <div className="rounded-xl border border-blue-100 bg-blue-50 px-4 py-3 text-sm text-slate-500">
            Preparing the office reply…
          </div>
        )}
      </div>

      <form
        className="space-y-2 border-t border-slate-200 bg-white px-4 py-3"
        onSubmit={(event) => {
          event.preventDefault();
          void sendClientEmail();
        }}
      >
        <div className="grid gap-2 text-sm md:grid-cols-2">
          <label className="flex items-center gap-2 text-slate-600">
            <span className="w-14 shrink-0 font-semibold">From</span>
            <input className="input input-sm input-bordered w-full bg-slate-50" value={CLIENT_EMAIL} readOnly />
          </label>
          <label className="flex items-center gap-2 text-slate-600">
            <span className="w-14 shrink-0 font-semibold">To</span>
            <input className="input input-sm input-bordered w-full bg-slate-50" value={OFFICE_EMAIL} readOnly />
          </label>
        </div>
        <label className="flex items-center gap-2 text-sm text-slate-600">
          <span className="w-14 shrink-0 font-semibold">Subject</span>
          <input
            className="input input-sm input-bordered w-full"
            value={messages.length ? emailPlaygroundReplySubject(threadSubject) : subject}
            disabled={sending || messages.length > 0}
            onChange={(event) => setSubject(event.target.value)}
          />
        </label>
        <textarea
          ref={inputRef}
          rows={4}
          className="textarea textarea-bordered min-h-24 w-full resize-y text-sm"
          placeholder="Write the client email"
          value={draft}
          disabled={sending}
          onChange={(event) => setDraft(event.target.value)}
        />
        <div className="flex justify-end">
          <button
            type="submit"
            className="btn btn-sm gap-2 bg-blue-600 text-white hover:bg-blue-700 disabled:bg-blue-300"
            disabled={sending || !draft.trim()}
          >
            <SendHorizontal className="h-4 w-4" />
            Send email
          </button>
        </div>
      </form>
    </section>
  );
};

export default EmailIntakePlayground;
