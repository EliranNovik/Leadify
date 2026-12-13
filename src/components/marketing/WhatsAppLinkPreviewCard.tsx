import React, { useEffect, useState } from 'react';
import { GlobeAltIcon } from '@heroicons/react/24/outline';
import { buildApiUrl } from '../../lib/api';
import {
  hostnameFromUrl,
  type LinkPreviewPayload,
} from '../../lib/leadInboundRequest';
import { containsHebrew } from '../../lib/transliteration';

type WhatsAppLinkPreviewCardProps = {
  url: string | null;
};

export default function WhatsAppLinkPreviewCard({ url }: WhatsAppLinkPreviewCardProps) {
  const [preview, setPreview] = useState<LinkPreviewPayload | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!url) {
      setPreview(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setPreview(null);
    const load = async () => {
      try {
        const response = await fetch(
          `${buildApiUrl('/api/link-preview')}?url=${encodeURIComponent(url)}`,
        );
        if (!response.ok) throw new Error('preview failed');
        const data = (await response.json()) as LinkPreviewPayload;
        if (!cancelled) setPreview(data);
      } catch {
        if (!cancelled) {
          setPreview({
            url,
            host: hostnameFromUrl(url),
            title: hostnameFromUrl(url),
            description: url,
            image: null,
            siteName: null,
          });
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [url]);

  if (!url) {
    return (
      <div className="rounded-2xl border border-dashed border-gray-200 bg-gray-50 px-5 py-8 text-center">
        <GlobeAltIcon className="mx-auto h-8 w-8 text-gray-300" />
        <p className="mt-2 text-sm font-medium text-gray-500">No source link on this lead</p>
        <p className="mt-1 text-xs text-gray-400">
          Landing-page URLs from the inbound request will appear here as a link preview.
        </p>
      </div>
    );
  }

  const host = preview?.host || hostnameFromUrl(url);
  const title = preview?.title || preview?.siteName || host;
  const description = preview?.description || url;
  const textRtl = containsHebrew(`${title}\n${description}`);

  return (
    <div className="overflow-hidden rounded-2xl border border-[#d1e7dd] bg-[#efeae2] p-3 shadow-sm">
      <div className="overflow-hidden rounded-xl bg-white shadow-[0_1px_2px_rgba(11,20,26,0.08)]">
        <div
          className={`flex overflow-hidden border-[#25d366] ${textRtl ? 'flex-row-reverse border-r-[3px]' : 'border-l-[3px]'}`}
        >
          <div className="min-w-0 flex-1 px-3 py-2.5" dir={textRtl ? 'rtl' : 'ltr'}>
            <p
              dir="ltr"
              className={`truncate text-[11px] font-medium uppercase tracking-wide text-[#667781] ${textRtl ? 'text-right' : ''}`}
            >
              {host}
            </p>
            {loading ? (
              <div className="mt-2 space-y-2">
                <div className="h-3.5 w-3/4 animate-pulse rounded bg-gray-100" />
                <div className="h-3 w-full animate-pulse rounded bg-gray-100" />
              </div>
            ) : (
              <>
                <p className="mt-0.5 line-clamp-2 text-[15px] font-semibold leading-snug text-[#111b21]">
                  {title}
                </p>
                <p className="mt-0.5 line-clamp-2 text-[13px] leading-snug text-[#667781]">
                  {description}
                </p>
              </>
            )}
          </div>
          {preview?.image ? (
            <img
              src={preview.image}
              alt=""
              className="h-[92px] w-[92px] shrink-0 object-cover"
            />
          ) : (
            <div className="flex h-[92px] w-[92px] shrink-0 items-center justify-center bg-[#dfe5e7] text-[#667781]">
              <GlobeAltIcon className="h-8 w-8" />
            </div>
          )}
        </div>
        <a
          href={url}
          target="_blank"
          rel="noopener noreferrer"
          className="block truncate border-t border-gray-100 px-3 py-2 text-[13px] text-[#027eb5] hover:underline"
        >
          {url}
        </a>
      </div>
    </div>
  );
}
