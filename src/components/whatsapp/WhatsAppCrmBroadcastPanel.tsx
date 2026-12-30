import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckIcon,
  ClockIcon,
  LockClosedIcon,
  MagnifyingGlassIcon,
  PaperAirplaneIcon,
  SparklesIcon,
  XMarkIcon,
} from '@heroicons/react/24/outline';
import toast from 'react-hot-toast';
import { fetchWhatsAppTemplates, type WhatsAppTemplate } from '../../lib/whatsappTemplates';
import { generateTemplateParameters } from '../../lib/whatsappTemplateParams';
import { readWhatsAppSendJson, whatsAppDispatchSucceeded } from '../../lib/pexWhatsAppChat';
import { buildApiUrl } from '../../lib/api';
import {
  broadcastRecipientFromThread,
  eligibleBroadcastRecipients,
  filterBroadcastRecipients,
  sendWhatsAppCrmBroadcast,
  uniqueBroadcastRecipients,
  validateWhatsAppCrmBroadcast,
  type WhatsAppCrmBroadcastMode,
  type WhatsAppCrmBroadcastResult,
  type WhatsAppCrmBroadcastThread,
} from '../../lib/whatsappCrmBroadcast';
import { playWhatsAppMessageSentSound } from '../../lib/whatsappSendSound';
import { whatsAppComposerDir } from '../../lib/whatsappOutgoingMessageStyle';
import WhatsAppAvatar from './WhatsAppAvatar';
import WhatsAppTemplatePicker from './WhatsAppTemplatePicker';

type WhatsAppCrmBroadcastPanelProps = {
  threads: WhatsAppCrmBroadcastThread[];
  businessPhoneNumberId: string;
  senderName: string;
  onClose: () => void;
  onSent?: () => void;
};

export default function WhatsAppCrmBroadcastPanel({
  threads,
  businessPhoneNumberId,
  senderName,
  onClose,
  onSent,
}: WhatsAppCrmBroadcastPanelProps) {
  const [mode, setMode] = useState<WhatsAppCrmBroadcastMode>('template');
  const [query, setQuery] = useState('');
  const [selectedKeys, setSelectedKeys] = useState<string[]>([]);
  const [draft, setDraft] = useState('');
  const [templates, setTemplates] = useState<WhatsAppTemplate[]>([]);
  const [isLoadingTemplates, setIsLoadingTemplates] = useState(false);
  const [selectedTemplate, setSelectedTemplate] = useState<WhatsAppTemplate | null>(null);
  const [showTemplatePicker, setShowTemplatePicker] = useState(false);
  const [templateSearchTerm, setTemplateSearchTerm] = useState('');
  const [selectedLanguage, setSelectedLanguage] = useState('');
  const [sending, setSending] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [result, setResult] = useState<WhatsAppCrmBroadcastResult | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    let cancelled = false;
    setIsLoadingTemplates(true);
    void fetchWhatsAppTemplates()
      .then((list) => {
        if (!cancelled) setTemplates(list);
      })
      .finally(() => {
        if (!cancelled) setIsLoadingTemplates(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const recipients = useMemo(
    () => threads.map((thread) => broadcastRecipientFromThread(thread, nowMs)).filter((item) => item.phone),
    [nowMs, threads],
  );
  const eligible = useMemo(
    () => eligibleBroadcastRecipients(recipients, mode),
    [mode, recipients],
  );
  const visible = useMemo(
    () => filterBroadcastRecipients(recipients, query),
    [query, recipients],
  );
  const selected = useMemo(
    () => uniqueBroadcastRecipients(recipients.filter((item) => selectedKeys.includes(item.key))),
    [recipients, selectedKeys],
  );
  const openCount = recipients.filter((item) => item.windowOpen).length;
  const allEligibleSelected = eligible.length > 0 && eligible.every((item) => selectedKeys.includes(item.key));

  useEffect(() => {
    setSelectedKeys((keys) => {
      const allowed = new Set(eligible.map((item) => item.key));
      const next = keys.filter((key) => allowed.has(key));
      return next.length === keys.length ? keys : next;
    });
  }, [eligible]);

  const toggle = (key: string, enabled: boolean) => {
    if (!enabled) return;
    setSelectedKeys((keys) => (keys.includes(key) ? keys.filter((item) => item !== key) : [...keys, key]));
    setResult(null);
  };

  const toggleAllEligible = () => {
    setResult(null);
    if (allEligibleSelected) {
      setSelectedKeys([]);
      return;
    }
    setSelectedKeys(eligible.map((item) => item.key));
  };

  const send = async () => {
    const check = validateWhatsAppCrmBroadcast({
      mode,
      selected,
      message: draft,
      template: selectedTemplate,
    });
    if (!check.ok) {
      toast.error(check.error);
      return;
    }
    setSending(true);
    setResult(null);
    setProgress({ done: 0, total: selected.length });
    try {
      const outcome = await sendWhatsAppCrmBroadcast({
        mode,
        selected,
        message: draft,
        template: selectedTemplate,
        businessPhoneNumberId,
        senderName,
        generateParams: generateTemplateParameters,
        onProgress: (done, total) => setProgress({ done, total }),
        send: async (payload) => {
          const response = await fetch(buildApiUrl('/api/whatsapp/send-message'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
          });
          const result = await readWhatsAppSendJson(response);
          return { ok: whatsAppDispatchSucceeded(response.ok, result), result };
        },
      });
      setResult(outcome);
      if (outcome.sent.length) {
        playWhatsAppMessageSentSound();
        onSent?.();
      }
      if (outcome.sent.length && outcome.failed.length === 0) {
        toast.success(`Sent to ${outcome.sent.length} contact${outcome.sent.length === 1 ? '' : 's'}`);
      } else if (outcome.sent.length) {
        toast.success(`Sent to ${outcome.sent.length}, ${outcome.failed.length} failed`);
      } else {
        toast.error(outcome.failed[0]?.error || 'Nothing was sent');
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to send');
    } finally {
      setSending(false);
    }
  };

  const canSend = !sending && validateWhatsAppCrmBroadcast({
    mode,
    selected,
    message: draft,
    template: selectedTemplate,
  }).ok;

  return (
    <div className="wa-chat-sheet relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm">
      <div className="flex items-center gap-3 border-b border-gray-100 px-4 py-3">
        <div className="flex h-9 w-9 items-center justify-center rounded-2xl bg-sky-600 text-white">
          <SparklesIcon className="h-5 w-5" />
        </div>
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-semibold text-gray-900">Automations</h2>
          <p className="truncate text-xs text-gray-500">
            {mode === 'template'
              ? 'Send an approved template to several contacts'
              : `Free-text only to the ${openCount} contact${openCount === 1 ? '' : 's'} inside the 24-hour window`}
          </p>
        </div>
        <button
          type="button"
          className="btn btn-ghost btn-sm btn-circle"
          onClick={onClose}
          aria-label="Close automations"
        >
          <XMarkIcon className="h-5 w-5" />
        </button>
      </div>

      <div className="flex gap-1 px-4 pt-3">
        <button
          type="button"
          className={`flex-1 rounded-full px-3 py-2 text-sm font-medium ${
            mode === 'template' ? 'bg-sky-600 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
          }`}
          onClick={() => {
            setMode('template');
            setResult(null);
          }}
        >
          Template
        </button>
        <button
          type="button"
          className={`flex-1 rounded-full px-3 py-2 text-sm font-medium ${
            mode === 'message' ? 'bg-sky-600 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
          }`}
          onClick={() => {
            setMode('message');
            setResult(null);
          }}
        >
          Message
        </button>
      </div>

      <div className="px-4 pt-3">
        <div className="relative">
          <MagnifyingGlassIcon className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search contacts"
            className="w-full rounded-full border border-transparent bg-gray-100 py-2 pl-9 pr-4 text-sm outline-none placeholder:text-gray-500 focus:border-gray-300 focus:bg-white"
          />
        </div>
        <div className="mt-2 flex items-center justify-between text-xs text-gray-500">
          <span>
            {selected.length} selected · {eligible.length} can receive this
          </span>
          <button
            type="button"
            className="font-medium text-sky-700 hover:underline disabled:text-gray-400"
            onClick={toggleAllEligible}
            disabled={eligible.length === 0 || sending}
          >
            {allEligibleSelected ? 'Clear' : 'Select all who can receive'}
          </button>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
        {visible.length === 0 ? (
          <p className="px-3 py-8 text-center text-sm text-gray-500">
            {query.trim() ? 'No contacts match' : 'No contacts on this number yet'}
          </p>
        ) : null}
        {visible.map((item) => {
          const enabled = mode === 'template' || item.windowOpen;
          const checked = selectedKeys.includes(item.key);
          return (
            <button
              key={item.key}
              type="button"
              disabled={!enabled || sending}
              onClick={() => toggle(item.key, enabled)}
              className={`flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left ${
                checked ? 'bg-sky-50' : 'hover:bg-gray-50'
              } ${enabled ? '' : 'cursor-not-allowed opacity-55'}`}
            >
              <span
                className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md border ${
                  checked ? 'border-sky-600 bg-sky-600 text-white' : 'border-gray-300 bg-white'
                }`}
              >
                {checked ? <CheckIcon className="h-3.5 w-3.5" /> : null}
              </span>
              <WhatsAppAvatar name={item.title} colorSeed={item.phone || item.key} size="sm" />
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-medium text-gray-900">{item.title}</div>
                <div className="truncate text-xs text-gray-500">{item.detail || item.phone}</div>
              </div>
              <span
                className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ${
                  item.windowOpen ? 'bg-amber-100 text-amber-800' : 'bg-red-100 text-red-700'
                }`}
              >
                {item.windowOpen ? <ClockIcon className="h-3.5 w-3.5" /> : <LockClosedIcon className="h-3.5 w-3.5" />}
                {item.windowOpen ? item.windowLabel : 'Locked'}
              </span>
            </button>
          );
        })}
      </div>

      <div className="border-t border-gray-100 px-4 py-3">
        {mode === 'template' ? (
          <div className="space-y-2">
            {selectedTemplate ? (
              <div className="flex items-start gap-2 rounded-xl bg-gray-50 px-3 py-2">
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-medium text-gray-900">{selectedTemplate.title}</div>
                  <div className="line-clamp-2 text-xs text-gray-500">
                    {selectedTemplate.content || selectedTemplate.name360}
                  </div>
                  {Number(selectedTemplate.params) > 0 ? (
                    <div className="mt-1 text-[11px] text-sky-700">Fields like name are filled per contact.</div>
                  ) : null}
                </div>
                <button
                  type="button"
                  className="btn btn-ghost btn-xs"
                  disabled={sending}
                  onClick={() => {
                    setSelectedTemplate(null);
                    setShowTemplatePicker(true);
                  }}
                >
                  Change
                </button>
              </div>
            ) : (
              <button
                type="button"
                className="w-full rounded-xl border border-dashed border-gray-300 px-3 py-3 text-sm text-gray-600 hover:bg-gray-50"
                disabled={sending}
                onClick={() => setShowTemplatePicker(true)}
              >
                Choose a template
              </button>
            )}
            {showTemplatePicker ? (
              <WhatsAppTemplatePicker
                templates={templates}
                selectedTemplate={selectedTemplate}
                searchTerm={templateSearchTerm}
                onSearchChange={setTemplateSearchTerm}
                selectedLanguage={selectedLanguage}
                onLanguageChange={setSelectedLanguage}
                isLoading={isLoadingTemplates}
                onClose={() => setShowTemplatePicker(false)}
                onSelect={(template) => {
                  if (template.active !== 't') {
                    toast.error('Template pending approval');
                    return;
                  }
                  setSelectedTemplate(template);
                  setShowTemplatePicker(false);
                  setTemplateSearchTerm('');
                  setSelectedLanguage('');
                }}
                className="max-h-72"
              />
            ) : null}
          </div>
        ) : (
          <textarea
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            placeholder={
              openCount === 0
                ? 'No contacts are inside the 24-hour window'
                : 'Write a message for every selected open-window contact'
            }
            disabled={sending || openCount === 0}
            dir={whatsAppComposerDir(draft)}
            rows={4}
            className="w-full resize-none rounded-xl border border-gray-200 bg-gray-50 px-3 py-2 text-sm text-gray-900 outline-none focus:border-sky-400 focus:bg-white"
          />
        )}

        {progress && sending ? (
          <p className="mt-2 text-xs text-gray-500">
            Sending {Math.min(progress.done + 1, progress.total)} of {progress.total}…
          </p>
        ) : null}
        {result ? (
          <p className="mt-2 text-xs text-gray-600">
            Sent {result.sent.length}
            {result.failed.length ? ` · ${result.failed.length} failed` : ''}
            {result.failed[0] ? ` · ${result.failed[0].title}: ${result.failed[0].error}` : ''}
          </p>
        ) : null}

        <button
          type="button"
          className="btn mt-3 w-full border-0 bg-sky-600 text-white hover:bg-sky-700 disabled:bg-gray-200 disabled:text-gray-400"
          disabled={!canSend}
          onClick={() => void send()}
        >
          {sending ? (
            <span className="loading loading-spinner loading-sm" />
          ) : (
            <PaperAirplaneIcon className="h-4 w-4" />
          )}
          {mode === 'template'
            ? `Send template to ${selected.length || 0}`
            : `Send message to ${selected.length || 0}`}
        </button>
      </div>
    </div>
  );
}
