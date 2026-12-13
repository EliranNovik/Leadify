import React, { useMemo, useState } from 'react';
import {
  ClipboardDocumentIcon,
  CheckIcon,
  MegaphoneIcon,
} from '@heroicons/react/24/outline';
import { ClientTabPageHeader } from '../client-tabs/ClientTabPageHeader';
import WhatsAppLinkPreviewCard from '../marketing/WhatsAppLinkPreviewCard';
import {
  formatInboundRequestJson,
  inboundRequestSections,
  leadInboundRequestBody,
  leadSourcePageUrl,
} from '../../lib/leadInboundRequest';

type ExternalUserMarketingTabProps = {
  lead: Record<string, unknown>;
};

export default function ExternalUserMarketingTab({ lead }: ExternalUserMarketingTabProps) {
  const [copied, setCopied] = useState(false);
  const sourceUrl = useMemo(() => leadSourcePageUrl(lead), [lead]);
  const inbound = useMemo(() => leadInboundRequestBody(lead), [lead]);
  const jsonText = useMemo(() => formatInboundRequestJson(inbound), [inbound]);
  const requestSections = useMemo(() => inboundRequestSections(inbound), [inbound]);
  const sourceLabel = typeof lead.source === 'string' && lead.source.trim() ? lead.source.trim() : null;

  const copyJson = async () => {
    if (!jsonText) return;
    try {
      await navigator.clipboard.writeText(jsonText);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className="space-y-6 p-1 sm:p-2">
      <ClientTabPageHeader
        className="mb-0"
        icon={MegaphoneIcon}
        title="Marketing"
        subtitle="Link preview and the original request the backend received for this lead"
      />

      {sourceLabel ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[11px] font-semibold uppercase tracking-wide text-gray-400">
            Source
          </span>
          <span className="inline-flex items-center rounded-full bg-blue-50 px-2.5 py-0.5 text-xs font-semibold text-blue-800">
            {sourceLabel}
          </span>
        </div>
      ) : null}

      <WhatsAppLinkPreviewCard url={sourceUrl} />

      {requestSections.length > 0 ? (
        <section className="overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm">
          <div className="border-b border-gray-100 px-5 py-3">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-gray-400">
              From the request
            </p>
            <h3 className="text-base font-semibold text-gray-900">What we received</h3>
          </div>
          <div className="divide-y divide-gray-100">
            {requestSections.map((section) => (
              <div key={section.id} className="px-5 py-4">
                <h4 className="text-[11px] font-semibold uppercase tracking-wide text-gray-400">
                  {section.title}
                </h4>
                <dl className="mt-3 grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2">
                  {section.fields.map((field) => {
                    const wide = field.value.length > 80 || field.value.includes('\n');
                    const hideLabel = field.label.trim().toLowerCase() === section.title.trim().toLowerCase();
                    return (
                      <div key={`${section.id}-${field.label}-${field.value}`} className={wide ? 'sm:col-span-2' : undefined}>
                        {hideLabel ? null : (
                          <dt className="text-[11px] font-semibold uppercase tracking-wide text-gray-400">
                            {field.label}
                          </dt>
                        )}
                        <dd className={`${hideLabel ? '' : 'mt-0.5 '}break-words text-sm font-medium leading-snug text-gray-900 whitespace-pre-wrap`}>
                          {field.href ? (
                            <a
                              href={field.href}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-[#027eb5] hover:underline"
                            >
                              {field.value}
                            </a>
                          ) : (
                            field.value
                          )}
                        </dd>
                      </div>
                    );
                  })}
                </dl>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      <section className="overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm">
        <div className="flex items-center justify-between gap-3 border-b border-gray-100 px-5 py-3">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wide text-gray-400">
              Inbound request
            </p>
            <h3 className="text-base font-semibold text-gray-900">Full request body</h3>
          </div>
          {jsonText ? (
            <button
              type="button"
              onClick={() => void copyJson()}
              className="inline-flex items-center gap-1.5 rounded-full border border-gray-200 bg-gray-50 px-3 py-1.5 text-xs font-semibold text-gray-700 hover:bg-gray-100"
            >
              {copied ? (
                <CheckIcon className="h-4 w-4 text-emerald-600" />
              ) : (
                <ClipboardDocumentIcon className="h-4 w-4" />
              )}
              {copied ? 'Copied' : 'Copy JSON'}
            </button>
          ) : null}
        </div>
        {jsonText ? (
          <pre className="max-h-[min(28rem,50vh)] overflow-auto bg-[#0f172a] px-5 py-4 font-mono text-[12px] leading-relaxed text-emerald-100">
            {jsonText}
          </pre>
        ) : (
          <p className="px-5 py-8 text-sm text-gray-500">
            No inbound request was saved on this lead. Newer form and Facebook leads store the
            full body the backend received.
          </p>
        )}
      </section>
    </div>
  );
}
