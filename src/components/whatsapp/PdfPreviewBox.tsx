import React, { useEffect, useState } from 'react';
import { DocumentTextIcon } from '@heroicons/react/24/outline';
import { renderPdfFirstPageThumbnail } from '../../lib/pdfFirstPageThumbnail';

type PdfPreviewBoxProps = {
  name: string;
  url: string;
  onOpen: () => void;
};

const PdfPreviewBox: React.FC<PdfPreviewBoxProps> = ({ name, url, onOpen }) => {
  const [thumb, setThumb] = useState<string | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');

  useEffect(() => {
    let cancelled = false;
    setState('loading');
    setThumb(null);
    void renderPdfFirstPageThumbnail({ url, targetWidth: 280 })
      .then((dataUrl) => {
        if (cancelled) return;
        if (!dataUrl) {
          setState('failed');
          return;
        }
        setThumb(dataUrl);
        setState('ready');
      })
      .catch(() => {
        if (!cancelled) setState('failed');
      });
    return () => {
      cancelled = true;
    };
  }, [url]);

  return (
    <button
      type="button"
      onClick={onOpen}
      className="block w-full overflow-hidden rounded-xl border border-gray-200 bg-white text-left shadow-sm"
    >
      <span className="flex items-center gap-2 border-b border-gray-200 px-3 py-2">
        <DocumentTextIcon className="h-4 w-4 shrink-0 text-rose-600" />
        <span className="truncate text-xs font-medium text-gray-700">{name || 'Document.pdf'}</span>
      </span>
      <span className="flex min-h-[140px] items-center justify-center bg-gray-50 px-2 py-2">
        {state === 'loading' ? (
          <span className="text-xs text-gray-500">Loading preview…</span>
        ) : state === 'ready' && thumb ? (
          <img src={thumb} alt={name || 'PDF preview'} className="max-h-56 w-full rounded object-contain" />
        ) : (
          <span className="text-xs text-gray-500">Preview unavailable</span>
        )}
      </span>
    </button>
  );
};

export default PdfPreviewBox;
