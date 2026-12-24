import React, { useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { Mail, Paperclip, RotateCcw, SendHorizontal, X } from 'lucide-react';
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
  const [pendingFiles, setPendingFiles] = useState<File[]>([]);
  const threadRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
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
    setPendingFiles([]);
    inputRef.current?.focus();
  };

  const readFileAsAttachment = (file: File) =>
    new Promise<{ name: string; contentType: string; contentBase64: string }>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const result = String(reader.result || '');
        resolve({
          name: file.name,
          contentType: file.type || 'application/octet-stream',
          contentBase64: result.replace(/^data:[^;]+;base64,/, ''),
        });
      };
      reader.onerror = () => reject(reader.error || new Error('Could not read attachment'));
      reader.readAsDataURL(file);
    });

  const sendClientEmail = async (raw?: { subject?: string; body?: string }) => {
    const text = String(raw?.body ?? draft).trim();
    const nextSubject = emailPlaygroundSubject(raw?.subject || threadSubject);
    if ((!text && !pendingFiles.length) || sending) return;
    if (pendingFiles.some((file) => file.size > 3 * 1024 * 1024)) {
      toast.error('Each playground attachment must be 3 MB or smaller');
      return;
    }

    let attachments: PlaygroundMessage['attachments'] = [];
    try {
      attachments = await Promise.all(pendingFiles.slice(0, 4).map(readFileAsAttachment));
    } catch (error) {
      toast.error((error as Error).message || 'Could not read attachment');
      return;
    }

    const inbound: PlaygroundMessage = {
      id: messages.length + 1,
      direction: 'in',
      message: text || 'Please find the attached documents.',
      sender_name: 'Client',
      sent_at: new Date().toISOString(),
      subject: messages.length ? emailPlaygroundReplySubject(nextSubject) : nextSubject,
      attachments,
    };
    const nextMessages = [...messages, inbound];
    setMessages(nextMessages);
    setDraft('');
    setPendingFiles([]);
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
                {incoming && row.attachments?.length ? (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {row.attachments.map((file) => (
                      <span
                        key={`${row.id}-${file.name}`}
                        className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-xs text-slate-600"
                      >
                        <Paperclip className="h-3 w-3" />
                        {file.name}
                      </span>
                    ))}
                  </div>
                ) : null}
                {!incoming && !row.system && (
                  <>
                    <div className="mt-3 border-t border-blue-100 pt-3 text-sm text-slate-700">
                      <p>If you prefer, you can continue this conversation on WhatsApp.</p>
                      <span className="mt-2 inline-flex items-center gap-1.5 rounded-md bg-[#25D366] px-3 py-1.5 text-xs font-semibold text-white">
                        <FaWhatsapp className="h-3.5 w-3.5" aria-hidden />
                        Continue on WhatsApp
                      </span>
                      <p className="mt-2 text-xs text-slate-500">
                        If WhatsApp opens without this message, send the continue code shown in the email.
                      </p>
                    </div>
                    <div className="mt-3 w-full rounded-xl border border-gray-200 bg-gray-100 px-4 py-3 text-sm leading-snug text-gray-600">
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
        {pendingFiles.length ? (
          <div className="flex flex-wrap gap-1.5">
            {pendingFiles.map((file) => (
              <span
                key={`${file.name}-${file.size}`}
                className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-xs text-slate-600"
              >
                <Paperclip className="h-3 w-3" />
                {file.name}
                <button
                  type="button"
                  className="text-slate-400 hover:text-slate-700"
                  onClick={() => setPendingFiles((current) => current.filter((item) => item !== file))}
                  aria-label={`Remove ${file.name}`}
                >
                  <X className="h-3 w-3" />
                </button>
              </span>
            ))}
          </div>
        ) : null}
        <div className="flex items-center justify-between gap-2">
          <div>
            <input
              ref={fileRef}
              type="file"
              className="hidden"
              multiple
              accept=".pdf,.png,.jpg,.jpeg,.webp,.gif,.txt,.csv,.docx,application/pdf,image/*"
              onChange={(event) => {
                const files = Array.from(event.target.files || []);
                setPendingFiles((current) => [...current, ...files].slice(0, 4));
                event.target.value = '';
              }}
            />
            <button
              type="button"
              className="btn btn-ghost btn-sm gap-1.5 text-slate-700"
              disabled={sending}
              onClick={() => fileRef.current?.click()}
            >
              <Paperclip className="h-4 w-4" />
              Attach
            </button>
          </div>
          <button
            type="submit"
            className="btn btn-sm gap-2 bg-blue-600 text-white hover:bg-blue-700 disabled:bg-blue-300"
            disabled={sending || (!draft.trim() && !pendingFiles.length)}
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
