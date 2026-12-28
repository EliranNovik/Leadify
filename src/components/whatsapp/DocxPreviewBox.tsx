import React, { useEffect, useState } from 'react';
import { DocumentTextIcon } from '@heroicons/react/24/outline';
import { docxPreviewText } from '../../lib/docxPreviewText';

type DocxPreviewBoxProps = {
  name: string;
  url: string;
  onOpen: () => void;
};

const DocxPreviewBox: React.FC<DocxPreviewBoxProps> = ({ name, url, onOpen }) => {
  const [preview, setPreview] = useState('');
  const [state, setState] = useState<'loading' | 'ready' | 'empty' | 'failed'>('loading');

  useEffect(() => {
    let cancelled = false;
    setState('loading');
    setPreview('');
    void fetch(url)
      .then((response) => {
        if (!response.ok) throw new Error('Could not load the document');
        return response.arrayBuffer();
      })
      .then((buffer) => docxPreviewText(buffer))
      .then((text) => {
        if (cancelled) return;
        setPreview(text);
        setState(text ? 'ready' : 'empty');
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
        <DocumentTextIcon className="h-4 w-4 shrink-0 text-blue-600" />
        <span className="truncate text-xs font-medium text-gray-700">{name || 'Document'}</span>
      </span>
      <span className="block max-h-40 overflow-hidden px-3 py-3">
        {state === 'loading' ? (
          <span className="text-xs text-gray-500">Loading preview…</span>
        ) : state === 'ready' ? (
          <span className="block whitespace-pre-wrap text-[13px] leading-snug text-gray-800">{preview}</span>
        ) : (
          <span className="text-xs text-gray-500">
            {state === 'failed' ? 'Preview unavailable' : 'No text in this document'}
          </span>
        )}
      </span>
    </button>
  );
};

export default DocxPreviewBox;
