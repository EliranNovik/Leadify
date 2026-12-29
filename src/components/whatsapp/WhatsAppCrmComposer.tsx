import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ClockIcon,
  LockClosedIcon,
  MicrophoneIcon,
  PaperAirplaneIcon,
  PaperClipIcon,
  PlusIcon,
  XMarkIcon,
} from '@heroicons/react/24/outline';
import toast from 'react-hot-toast';
import { buildApiUrl } from '../../lib/api';
import { fetchWhatsAppTemplates, type WhatsAppTemplate } from '../../lib/whatsappTemplates';
import { generateTemplateParameters } from '../../lib/whatsappTemplateParams';
import WhatsAppAiAssistant, { WhatsAppAiOpenButton } from './WhatsAppAiAssistant';
import WhatsAppTemplatePicker from './WhatsAppTemplatePicker';
import {
  WhatsAppTemplateMenuItem,
  WhatsAppWindowLockBanner,
  whatsAppComposerLocked,
  whatsAppComposerTextDisabled,
  whatsAppDispatchSucceeded,
  whatsAppLockedPlaceholder,
  whatsAppSendBlockedByWindow,
  whatsAppSendResultToast,
} from '../../lib/pexWhatsAppChat';
import {
  growWhatsAppComposerTextarea,
  WHATSAPP_COMPOSER_FIELD_CLASS,
  WHATSAPP_COMPOSER_SEND_BTN_CLASS,
  WHATSAPP_COMPOSER_TEXTAREA_CLASS,
  WHATSAPP_COMPOSER_TOOLS_BTN_CLASS,
  whatsAppComposerDir,
  whatsAppComposerMaxHeightPx,
  whatsAppOutgoingMediaKind,
} from '../../lib/whatsappOutgoingMessageStyle';
import VoiceMessageRecorder from './VoiceMessageRecorder';
import { businessLineWindowLocked, latestIncomingOnBusinessLine, whatsAppCustomerWindowState } from '../../lib/whatsappBusinessLine';
import { playWhatsAppMessageSentSound } from '../../lib/whatsappSendSound';

export type WhatsAppCrmComposerMessage = {
  direction?: string | null;
  message?: string | null;
  content?: string | null;
  sent_at?: string | null;
  business_phone_number_id?: string | null;
};

type WhatsAppCrmComposerProps = {
  phoneNumber: string;
  businessPhoneNumberId: string;
  leadId?: string | number | null;
  contactId?: number | null;
  senderName: string;
  clientName?: string | null;
  leadNumber?: string | null;
  messages: WhatsAppCrmComposerMessage[];
  disabled?: boolean;
  onSent?: () => void;
};

export default function WhatsAppCrmComposer({
  phoneNumber,
  businessPhoneNumberId,
  leadId,
  contactId,
  senderName,
  clientName,
  leadNumber,
  messages,
  disabled = false,
  onSent,
}: WhatsAppCrmComposerProps) {
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [templates, setTemplates] = useState<WhatsAppTemplate[]>([]);
  const [isLoadingTemplates, setIsLoadingTemplates] = useState(false);
  const [selectedTemplate, setSelectedTemplate] = useState<WhatsAppTemplate | null>(null);
  const [showTools, setShowTools] = useState(false);
  const [showTemplateSelector, setShowTemplateSelector] = useState(false);
  const [templateSearchTerm, setTemplateSearchTerm] = useState('');
  const [selectedLanguage, setSelectedLanguage] = useState('');
  const [aiOpen, setAiOpen] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [showVoiceRecorder, setShowVoiceRecorder] = useState(false);
  const [uploadingMedia, setUploadingMedia] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const toolsRef = useRef<HTMLDivElement>(null);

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

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    setDraft('');
    setSelectedTemplate(null);
    setShowTools(false);
    setShowTemplateSelector(false);
    setAiOpen(false);
    setSelectedFile(null);
    setShowVoiceRecorder(false);
  }, [phoneNumber, businessPhoneNumberId]);

  useEffect(() => {
    const onDoc = (event: MouseEvent) => {
      if (!toolsRef.current?.contains(event.target as Node)) {
        setShowTools(false);
      }
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, []);

  const lastInbound = useMemo(
    () => latestIncomingOnBusinessLine(messages, businessPhoneNumberId),
    [messages, businessPhoneNumberId],
  );
  const windowState = useMemo(
    () => whatsAppCustomerWindowState(lastInbound?.sent_at, nowMs),
    [lastInbound?.sent_at, nowMs],
  );
  const isLocked = businessLineWindowLocked(messages, businessPhoneNumberId, nowMs);
  const inputLocked = whatsAppComposerLocked(isLocked, false);
  const isLegacy = String(leadId || '').toLowerCase().startsWith('legacy_');

  const busy = sending || uploadingMedia;

  const sendMedia = useCallback(async () => {
    if (disabled || busy || !selectedFile) return;
    if (!phoneNumber) {
      toast.error('No phone number on this chat.');
      return;
    }
    if (inputLocked) {
      toast.error('The 24-hour window is closed. Send a template first.');
      return;
    }
    const isWebM = selectedFile.type?.includes('webm') || selectedFile.name.endsWith('.webm');
    if (isWebM && !window.confirm('This recording is WebM, which WhatsApp often rejects. Send anyway?')) {
      return;
    }
    setUploadingMedia(true);
    try {
      const formData = new FormData();
      formData.append('file', selectedFile);
      formData.append('leadId', leadId == null ? '' : String(leadId));
      formData.append('phoneNumber', phoneNumber);
      formData.append('businessPhoneNumberId', businessPhoneNumberId);
      const uploadResponse = await fetch(buildApiUrl('/api/whatsapp/upload-media'), {
        method: 'POST',
        body: formData,
      });
      const uploadResult = await uploadResponse.json().catch(() => ({}));
      if (!uploadResponse.ok) {
        throw new Error(uploadResult.error || 'Failed to upload media');
      }
      const kind = whatsAppOutgoingMediaKind(selectedFile);
      const response = await fetch(buildApiUrl('/api/whatsapp/send-media'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          leadId: leadId ?? null,
          mediaUrl: uploadResult.mediaId,
          mediaType: kind.mediaType,
          caption: draft.trim() || undefined,
          phoneNumber,
          sender_name: senderName || 'You',
          contactId: contactId || null,
          voiceNote: kind.voiceNote,
          businessPhoneNumberId,
        }),
      });
      const result = await response.json().catch(() => ({}));
      if (!whatsAppDispatchSucceeded(response.ok, result)) {
        if (result.code === 'RE_ENGAGEMENT_REQUIRED') {
          throw new Error('More than 24 hours since the customer last replied. Send a template to reopen the chat.');
        }
        throw new Error(result.error || 'Failed to send media');
      }
      playWhatsAppMessageSentSound();
      toast.success(whatsAppSendResultToast(result));
      setDraft('');
      setSelectedFile(null);
      setShowVoiceRecorder(false);
      onSent?.();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to send media');
    } finally {
      setUploadingMedia(false);
    }
  }, [
    busy,
    businessPhoneNumberId,
    contactId,
    disabled,
    draft,
    inputLocked,
    leadId,
    onSent,
    phoneNumber,
    selectedFile,
    senderName,
  ]);

  const send = useCallback(async () => {
    if (disabled || busy) return;
    if (selectedFile) {
      await sendMedia();
      return;
    }
    if (!phoneNumber) {
      toast.error('No phone number on this chat.');
      return;
    }
    if (!draft.trim() && !selectedTemplate) return;
    if (whatsAppSendBlockedByWindow(inputLocked, selectedTemplate)) return;

    setSending(true);
    try {
      const payload: Record<string, unknown> = {
        leadId: leadId ?? null,
        phoneNumber,
        sender_name: senderName || 'You',
        contactId: contactId || null,
        businessPhoneNumberId,
      };

      if (selectedTemplate) {
        payload.isTemplate = true;
        payload.templateId = Number(selectedTemplate.id);
        payload.templateName = selectedTemplate.name360;
        payload.templateLanguage = selectedTemplate.language || 'en_US';
        const paramCount = Number(selectedTemplate.params) || 0;
        if (paramCount > 0) {
          const params = await generateTemplateParameters(
            paramCount,
            { id: isLegacy ? null : leadId, name: clientName, lead_number: leadNumber },
            contactId || null,
          );
          if (!params.length) {
            toast.error('Could not fill this template. Try another template or send a text message.');
            setSending(false);
            return;
          }
          payload.templateParameters = params;
          let filled = selectedTemplate.content || '';
          params.forEach((param, index) => {
            const value = String(param.text || '').trim() || `{{${index + 1}}}`;
            filled = filled.replace(new RegExp(`\\{\\{${index + 1}\\}\\}`, 'g'), value);
          });
          payload.message = filled || `TEMPLATE_MARKER:${selectedTemplate.title}`;
        } else {
          payload.message = selectedTemplate.content || `TEMPLATE_MARKER:${selectedTemplate.title}`;
        }
      } else {
        payload.message = draft.trim();
      }

      const response = await fetch(buildApiUrl('/api/whatsapp/send-message'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const result = await response.json().catch(() => ({}));
      if (!whatsAppDispatchSucceeded(response.ok, result)) {
        if (result.code === 'RE_ENGAGEMENT_REQUIRED') {
          throw new Error('More than 24 hours since the customer last replied. Send a template to reopen the chat.');
        }
        throw new Error(result.error || 'Failed to send message');
      }

      playWhatsAppMessageSentSound();
      toast.success(whatsAppSendResultToast(result));
      setDraft('');
      setSelectedTemplate(null);
      setShowTemplateSelector(false);
      growWhatsAppComposerTextarea(textareaRef.current, { minPx: 40, maxPx: whatsAppComposerMaxHeightPx(null) });
      onSent?.();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to send message');
    } finally {
      setSending(false);
    }
  }, [
    busy,
    businessPhoneNumberId,
    clientName,
    contactId,
    disabled,
    draft,
    inputLocked,
    isLegacy,
    leadId,
    leadNumber,
    onSent,
    phoneNumber,
    selectedFile,
    selectedTemplate,
    sendMedia,
    senderName,
  ]);

  return (
    <>
      <div className="wa-composer-dock flex-none border-t border-gray-100 bg-white px-3 py-2">
        {inputLocked && !showTemplateSelector && (
          <WhatsAppWindowLockBanner isPex={false} windowLocked={inputLocked} className="mb-2" />
        )}
        {showVoiceRecorder ? (
          <VoiceMessageRecorder
            className="w-full"
            onRecorded={(blob) => {
              const mimeType = blob.type || 'audio/ogg;codecs=opus';
              const extension = mimeType.includes('ogg') ? 'ogg' : 'webm';
              setSelectedFile(new File([blob], `voice_${Date.now()}.${extension}`, { type: mimeType }));
              setShowVoiceRecorder(false);
            }}
            onCancel={() => setShowVoiceRecorder(false)}
          />
        ) : (
        <div className="space-y-2">
        <div className="flex items-center gap-2">
          <div className={`${WHATSAPP_COMPOSER_FIELD_CLASS} min-w-0 flex-1 !w-auto`} style={{ overflow: 'visible' }}>
            <div className="relative flex items-center gap-1 self-end" ref={toolsRef} style={{ overflow: 'visible' }}>
              <div className="relative flex-shrink-0">
              <button
                type="button"
                onClick={() => {
                  setShowTools((open) => !open);
                  setShowTemplateSelector(false);
                }}
                disabled={disabled || busy}
                className={`${WHATSAPP_COMPOSER_TOOLS_BTN_CLASS} w-10 h-10 min-h-10 min-w-10`}
                title={inputLocked ? 'Messaging window expired — use templates' : 'Message tools'}
              >
                <PlusIcon className="h-6 w-6" strokeWidth={2} />
              </button>
              {inputLocked ? (
                <div
                  className="pointer-events-none absolute -right-1 -top-1 z-10 flex h-5 w-5 items-center justify-center rounded-full bg-red-500"
                  title="Messaging window expired"
                >
                  <LockClosedIcon className="h-3 w-3 text-white" />
                </div>
              ) : null}
              </div>
              {showTools && (
                <div className="absolute left-0 z-[9999] min-w-[180px] rounded-lg border border-gray-200 bg-white shadow-lg" style={{ bottom: 'calc(100% + 8px)' }}>
                  <WhatsAppTemplateMenuItem
                    isPex={false}
                    onOpen={() => {
                      setShowTemplateSelector(true);
                      setShowTools(false);
                    }}
                  />
                  <label className={`flex w-full cursor-pointer items-center gap-3 px-4 py-3 text-left text-sm text-gray-700 hover:bg-gray-50 ${inputLocked ? 'pointer-events-none opacity-50' : ''}`}>
                    <PaperClipIcon className="h-5 w-5" style={{ color: '#3E28CD' }} />
                    Attachment
                    <input
                      type="file"
                      className="hidden"
                      accept="image/*,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,audio/*,video/*"
                      disabled={busy || inputLocked}
                      onChange={(event) => {
                        const file = event.target.files?.[0];
                        if (file) setSelectedFile(file);
                        event.target.value = '';
                        setShowTools(false);
                      }}
                    />
                  </label>
                  <button
                    type="button"
                    disabled={busy || inputLocked}
                    className="flex w-full items-center gap-3 px-4 py-3 text-left text-sm text-gray-700 hover:bg-gray-50 disabled:opacity-50"
                    onClick={() => {
                      setShowVoiceRecorder(true);
                      setShowTools(false);
                    }}
                  >
                    <MicrophoneIcon className="h-5 w-5 text-red-600" />
                    Voice message
                  </button>
                </div>
              )}
              {showTemplateSelector && (
                <div className="absolute left-0 bottom-[calc(100%+8px)] z-[10000] w-[min(26rem,calc(100vw-2rem))]">
                  {inputLocked ? (
                    <div className="mb-2">
                      <WhatsAppWindowLockBanner isPex={false} windowLocked={inputLocked} />
                    </div>
                  ) : null}
                  <WhatsAppTemplatePicker
                    templates={templates}
                    selectedTemplate={selectedTemplate}
                    searchTerm={templateSearchTerm}
                    onSearchChange={setTemplateSearchTerm}
                    selectedLanguage={selectedLanguage}
                    onLanguageChange={setSelectedLanguage}
                    isLoading={isLoadingTemplates}
                    onClose={() => setShowTemplateSelector(false)}
                    onSelect={(template) => {
                      if (template.active !== 't') {
                        toast.error('Template pending approval');
                        return;
                      }
                      setSelectedTemplate(template);
                      setShowTemplateSelector(false);
                      setTemplateSearchTerm('');
                      setSelectedLanguage('');
                      setDraft(template.params === '0' ? (template.content || '') : '');
                    }}
                    className="max-h-[min(26rem,calc(100vh-8rem))]"
                  />
                </div>
              )}
            </div>
            <div className="relative min-w-0 flex-1">
            <textarea
              ref={textareaRef}
              value={draft}
              onChange={(event) => {
                if (selectedTemplate && selectedTemplate.params !== '1') return;
                setDraft(event.target.value);
                growWhatsAppComposerTextarea(event.target, {
                  minPx: 40,
                  maxPx: whatsAppComposerMaxHeightPx(selectedTemplate),
                });
              }}
              placeholder={
                selectedTemplate
                  ? selectedTemplate.params === '1'
                    ? `Parameter for: ${selectedTemplate.title}`
                    : `Template: ${selectedTemplate.title}`
                  : inputLocked
                    ? whatsAppLockedPlaceholder(false, messages.length === 0)
                    : selectedFile
                      ? 'Add a caption...'
                      : 'Type a message...'
              }
              className={WHATSAPP_COMPOSER_TEXTAREA_CLASS}
              dir={whatsAppComposerDir(draft)}
              rows={1}
              readOnly={Boolean(selectedTemplate) && selectedTemplate.params !== '1'}
              disabled={disabled || busy || whatsAppComposerTextDisabled(inputLocked, selectedTemplate)}
              style={{
                backgroundColor: inputLocked && !selectedTemplate ? '#F3F4F6' : 'transparent',
                maxHeight: `${whatsAppComposerMaxHeightPx(selectedTemplate)}px`,
                minHeight: '40px',
                cursor:
                  (selectedTemplate && selectedTemplate.params !== '1')
                  || (inputLocked && !selectedTemplate)
                    ? 'not-allowed'
                    : 'text',
              }}
            />
            {inputLocked && !selectedTemplate ? (
              <span className="pointer-events-none absolute inset-y-0 right-2 flex items-center text-red-600">
                <LockClosedIcon className="h-4 w-4" />
              </span>
            ) : null}
            </div>
            <WhatsAppAiOpenButton compact onClick={() => setAiOpen(true)} />
          </div>
          <button
            type="button"
            onClick={() => void send()}
            disabled={
              disabled
              || busy
              || (!draft.trim() && !selectedTemplate && !selectedFile)
              || whatsAppSendBlockedByWindow(inputLocked, selectedTemplate)
            }
            className={`${WHATSAPP_COMPOSER_SEND_BTN_CLASS} h-10 w-10 min-h-10 min-w-10 shrink-0`}
            style={{ background: '#000000', borderColor: 'transparent' }}
            title={selectedFile ? 'Send media' : selectedTemplate ? 'Send template' : 'Send message'}
          >
            {busy ? <span className="loading loading-spinner loading-sm" /> : <PaperAirplaneIcon className="h-5 w-5" />}
          </button>
        </div>
        {selectedFile && (
          <div className="flex items-center gap-2 rounded-lg border border-gray-200 bg-gray-50 px-3 py-1.5">
            <span className="min-w-0 flex-1 truncate text-xs text-gray-700">{selectedFile.name}</span>
            <button
              type="button"
              className="text-red-500 hover:text-red-700"
              onClick={() => setSelectedFile(null)}
              aria-label="Remove attachment"
            >
              <XMarkIcon className="h-4 w-4" />
            </button>
          </div>
        )}
        </div>
        )}
      </div>
      {inputLocked || windowState.label ? (
        <span className="sr-only">{isLocked ? 'Messaging window locked' : `Window ${windowState.label}`}</span>
      ) : null}
      <WhatsAppAiAssistant
        isOpen={aiOpen}
        onClose={() => setAiOpen(false)}
        draft={draft}
        onDraftChange={(text) => {
          setSelectedTemplate(null);
          setDraft(text);
        }}
        windowClosed={inputLocked}
        clientName={clientName}
        leadNumber={leadNumber}
        leadId={leadId != null ? String(leadId).replace(/^legacy_/i, '') : null}
        isLegacy={isLegacy}
        messages={messages}
      />
    </>
  );
}

export function WhatsAppCrmWindowChip({
  locked,
  label,
}: {
  locked: boolean;
  label: string;
}) {
  if (!label && !locked) return null;
  return (
    <div
      className={`flex items-center gap-1 rounded px-2 py-1 text-sm font-medium ${
        locked ? 'bg-red-100 text-red-700' : 'bg-yellow-100 text-yellow-700'
      }`}
    >
      {locked ? <LockClosedIcon className="h-4 w-4" /> : <ClockIcon className="h-4 w-4" />}
      <span>{locked ? 'Locked' : label}</span>
    </div>
  );
}
