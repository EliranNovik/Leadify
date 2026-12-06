import React, { useEffect, useMemo, useState } from 'react';
import { ArrowDownTrayIcon, EyeIcon } from '@heroicons/react/24/outline';
import { useTranslation } from 'react-i18next';
import {
  DocumentPreviewModal,
  type DocumentPreviewItem,
} from '../../../components/DocumentModal';
import DocumentSidebarThumb from '../../../components/DocumentSidebarThumb';
import {
  portalGetDocumentSignedUrls,
  portalGetExpert,
  type PortalExpert,
  type PortalExpertDocument,
} from '../../../lib/portalApi';
import {
  EntityAvatar,
  getPortalTabHeaderCoverImage,
  PortalLoading,
  PortalTabFrame,
} from '../components/portalTheme';

type CitizenshipKind = 'german' | 'austrian';

type Props = {
  kind: CitizenshipKind;
};

type OpinionNote = {
  id: string;
  content: string;
  timestamp?: string;
  editedBy?: string;
};

const GERMAN_SECTIONS = [
  { value: '116', labelKey: 'expertTab.sections.s116' },
  { value: '15', labelKey: 'expertTab.sections.s15' },
  { value: '5', labelKey: 'expertTab.sections.s5' },
] as const;

const AUSTRIAN_SECTIONS = [{ value: '58c', labelKey: 'expertTab.sections.s58c' }] as const;

const ELIGIBILITY_LABELS: Record<string, string> = {
  feasible_no_check: 'expertTab.eligibility.feasibleNoCheck',
  feasible_check: 'expertTab.eligibility.feasibleCheck',
  not_feasible: 'expertTab.eligibility.notFeasible',
};

function normalizeSectionValue(value: string | null | undefined): string {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/^§\s*/, '')
    .replace(/^section\s*/, '');
}

function normalizeNotes(raw: PortalExpert['expert_notes'], fallbackOpinion?: string | null): OpinionNote[] {
  const fromFallback = (): OpinionNote[] => {
    const text = String(fallbackOpinion || '').trim();
    return text ? [{ id: 'opinion', content: text }] : [];
  };

  if (raw == null || raw === '') return fromFallback();
  let parsed: unknown = raw;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return fromFallback();
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return [{ id: 'text', content: trimmed }];
    }
  }
  const rows = Array.isArray(parsed) ? parsed : parsed && typeof parsed === 'object' ? [parsed] : [];
  const notes = rows
    .map((row, index): OpinionNote | null => {
      if (typeof row === 'string') {
        const content = row.trim();
        return content ? { id: String(index), content } : null;
      }
      if (!row || typeof row !== 'object') return null;
      const rec = row as Record<string, unknown>;
      const content = String(rec.content ?? rec.text ?? rec.note ?? '').trim();
      if (!content) return null;
      return {
        id: String(rec.id ?? index),
        content,
        timestamp: String(rec.timestamp || rec.edited_at || rec.created_at || '') || undefined,
        editedBy: String(rec.edited_by || rec.author || '') || undefined,
      };
    })
    .filter((note): note is OpinionNote => Boolean(note));
  return notes.length ? notes : fromFallback();
}

function isHebrew(text: string): boolean {
  return /[\u0590-\u05FF]/.test(text);
}

function inferMimeType(doc: PortalExpertDocument): string {
  const mime = doc.mime_type?.trim();
  if (mime) return mime;
  const ext = String(doc.file_name ?? '').split('.').pop()?.toLowerCase() ?? '';
  if (ext === 'pdf') return 'application/pdf';
  if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg';
  if (ext === 'png') return 'image/png';
  if (ext === 'gif') return 'image/gif';
  if (ext === 'webp') return 'image/webp';
  if (ext === 'doc') return 'application/msword';
  if (ext === 'docx') return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  return 'application/octet-stream';
}

function formatFileSize(bytes: number | null | undefined): string | null {
  if (bytes == null || !Number.isFinite(Number(bytes))) return null;
  const size = Number(bytes);
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${Math.round(size / 1024)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

const PortalExpertTab: React.FC<Props> = ({ kind }) => {
  const { t, i18n } = useTranslation();
  const preferHebrew = i18n.language.toLowerCase().startsWith('he');
  const [payload, setPayload] = useState<PortalExpert | null>(null);
  const [loading, setLoading] = useState(true);
  const [signedUrls, setSignedUrls] = useState<Record<string, string>>({});
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewItems, setPreviewItems] = useState<DocumentPreviewItem[]>([]);
  const [previewInitialIndex, setPreviewInitialIndex] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    portalGetExpert()
      .then(async (row) => {
        if (cancelled) return;
        setPayload(row);
        const paths = (row?.documents ?? [])
          .map((doc) => doc.storage_path)
          .filter((path): path is string => Boolean(path?.trim()));
        if (!paths.length) {
          setSignedUrls({});
          return;
        }
        try {
          const urls = await portalGetDocumentSignedUrls(paths);
          if (!cancelled) setSignedUrls(urls);
        } catch {
          if (!cancelled) setSignedUrls({});
        }
      })
      .catch(() => {
        if (!cancelled) setPayload(null);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const expertName = preferHebrew
    ? payload?.expert_name_he?.trim() || payload?.expert_name?.trim() || ''
    : payload?.expert_name?.trim() || payload?.expert_name_he?.trim() || '';
  const notes = useMemo(
    () => normalizeNotes(payload?.expert_notes, payload?.expert_opinion),
    [payload?.expert_notes, payload?.expert_opinion],
  );
  const documents = payload?.documents ?? [];
  const sections = kind === 'austrian' ? AUSTRIAN_SECTIONS : GERMAN_SECTIONS;
  const selectedSection = normalizeSectionValue(payload?.section_eligibility);
  const eligibilityKey = payload?.eligibility_status?.trim() || '';
  const eligibilityLabel = eligibilityKey
    ? t(ELIGIBILITY_LABELS[eligibilityKey] || eligibilityKey)
    : t('expertTab.eligibility.pending');

  const resolveUrl = (doc: PortalExpertDocument): string | null => {
    if (doc.storage_path && signedUrls[doc.storage_path]) return signedUrls[doc.storage_path];
    return null;
  };

  const openPreview = (doc: PortalExpertDocument) => {
    const items: DocumentPreviewItem[] = [];
    let index = 0;
    for (const row of documents) {
      const url = resolveUrl(row);
      if (!url) continue;
      if (row.id === doc.id) index = items.length;
      items.push({
        id: row.id,
        name: row.file_name,
        downloadUrl: url,
        fileType: inferMimeType(row),
        lastModified: row.created_at ?? undefined,
      });
    }
    if (!items.some((item) => item.id === doc.id)) return;
    setPreviewItems(items);
    setPreviewInitialIndex(index);
    setPreviewOpen(true);
  };

  if (loading) return <PortalLoading />;

  return (
    <PortalTabFrame
      title={t('expertTab.title')}
      subtitle={t('expertTab.subtitle')}
      headerCoverImage={getPortalTabHeaderCoverImage('expert')}
    >
      <section className="rounded-3xl border border-[rgba(20,20,30,0.06)] bg-white px-5 py-5 shadow-[0_12px_32px_rgba(15,23,42,0.05)] md:px-7 md:py-6">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[#747684]">
            {t('expertTab.eligibilityTitle')}
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <p className="text-lg font-semibold text-[#16161d]">{eligibilityLabel}</p>
            {sections
              .filter((section) => selectedSection === section.value || selectedSection.replace(/^§\s*/, '') === section.value)
              .map((section) => (
                <span
                  key={section.value}
                  className="inline-flex items-center rounded-full bg-[#16161d] px-3 py-1 text-sm font-semibold text-white"
                >
                  {t(section.labelKey)}
                </span>
              ))}
          </div>
          {!selectedSection ? (
            <p className="mt-3 text-sm text-[#9ca3af]">{t('expertTab.sectionPending')}</p>
          ) : null}
        </div>

        <div className="mt-6 border-t border-[rgba(20,20,30,0.08)] pt-6">
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[#747684]">
            {t('expertTab.opinionTitle')}
          </p>
          <div className="mt-4 flex items-center gap-3">
            <EntityAvatar
              name={expertName || t('expertTab.unassigned')}
              imageUrl={payload?.expert_photo_url}
              stableKey={`portal-expert::${expertName || 'none'}`}
              className="h-14 w-14 text-base"
            />
            <div className="min-w-0">
              <p className="text-xs font-medium uppercase tracking-wide text-[#747684]">
                {t('expertTab.assignedExpert')}
              </p>
              <p className="truncate text-lg font-semibold text-[#16161d]">
                {expertName || t('expertTab.unassigned')}
              </p>
            </div>
          </div>
          {notes.length ? (
            <div className="mt-2 space-y-3">
              {notes.map((note) => (
                <article
                  key={note.id}
                  className="bg-white py-1"
                  dir={isHebrew(note.content) ? 'rtl' : 'ltr'}
                >
                  <p className="whitespace-pre-wrap text-sm leading-relaxed text-[#16161d] md:text-[15px]">
                    {note.content}
                  </p>
                </article>
              ))}
            </div>
          ) : (
            <p className="mt-2 text-sm text-[#9ca3af]">{t('expertTab.opinionEmpty')}</p>
          )}
        </div>

        <div className="mt-6 border-t border-[rgba(20,20,30,0.08)] pt-6">
          <div className="flex items-end justify-between gap-3">
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[#747684]">
              {t('expertTab.documentsTitle')}
            </p>
            <p className="text-sm font-medium text-[#747684]">
              {t('expertTab.documentsCount', { count: documents.length })}
            </p>
          </div>
          {documents.length ? (
            <ul className="mt-4 divide-y divide-[rgba(20,20,30,0.06)]">
              {documents.map((doc) => {
                const url = resolveUrl(doc);
                const size = formatFileSize(doc.file_size);
                return (
                  <li key={doc.id} className="flex items-center gap-3 py-3">
                    <button
                      type="button"
                      className="h-20 w-14 shrink-0 overflow-hidden rounded-lg bg-[#eef0f4]"
                      onClick={url ? () => openPreview(doc) : undefined}
                      aria-label={t('documents.view.aria', { fileName: doc.file_name })}
                    >
                      <DocumentSidebarThumb
                        name={doc.file_name}
                        url={url ?? ''}
                        fileType={inferMimeType(doc)}
                        storagePath={doc.storage_path}
                      />
                    </button>
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium text-[#16161d]">{doc.file_name}</p>
                      {size ? <p className="text-xs text-[#9a9aa3]">{size}</p> : null}
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      {url ? (
                        <>
                          <button
                            type="button"
                            className="inline-flex h-9 w-9 items-center justify-center rounded-full text-[#16161d] hover:bg-[#f3f4f7]"
                            aria-label={t('documents.view.aria', { fileName: doc.file_name })}
                            onClick={() => openPreview(doc)}
                          >
                            <EyeIcon className="h-5 w-5" />
                          </button>
                          <a
                            href={url}
                            download={doc.file_name}
                            className="inline-flex h-9 w-9 items-center justify-center rounded-full text-[#16161d] hover:bg-[#f3f4f7]"
                            aria-label={t('documents.download.aria', { fileName: doc.file_name })}
                          >
                            <ArrowDownTrayIcon className="h-5 w-5" />
                          </a>
                        </>
                      ) : null}
                    </div>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="mt-4 text-sm text-[#9ca3af]">{t('expertTab.documentsEmpty')}</p>
          )}
        </div>
      </section>

      <DocumentPreviewModal
        isOpen={previewOpen}
        onClose={() => {
          setPreviewOpen(false);
          setPreviewItems([]);
        }}
        documents={previewItems}
        initialIndex={previewInitialIndex}
      />
    </PortalTabFrame>
  );
};

export default PortalExpertTab;
