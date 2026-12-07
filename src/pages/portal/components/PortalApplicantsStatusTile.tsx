import React, { useEffect, useState } from 'react';
import {
  CheckIcon,
  ChevronRightIcon,
  PencilSquareIcon,
  XMarkIcon,
} from '@heroicons/react/24/outline';
import { useTranslation } from 'react-i18next';

type Props = {
  label: string;
  applicantCount: number;
  canEdit?: boolean;
  onSaveApplicants?: (next: string) => Promise<void>;
  onOpen?: () => void;
};

const PortalApplicantsStatusTile: React.FC<Props> = ({
  label,
  applicantCount,
  canEdit = false,
  onSaveApplicants,
  onOpen,
}) => {
  const { t } = useTranslation();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(String(applicantCount));
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!editing) setDraft(String(applicantCount));
  }, [applicantCount, editing]);

  const startEdit = (event: React.MouseEvent) => {
    event.stopPropagation();
    setDraft(String(applicantCount));
    setEditing(true);
  };

  const cancelEdit = () => {
    setDraft(String(applicantCount));
    setEditing(false);
  };

  const saveEdit = async () => {
    if (!onSaveApplicants) return;
    setSaving(true);
    try {
      await onSaveApplicants(draft);
      setEditing(false);
    } catch {
      // Toast is shown by the save handler.
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="relative">
      <div className="rounded-3xl border border-[rgba(20,20,30,0.06)] bg-white px-5 py-4 shadow-[0_12px_32px_rgba(15,23,42,0.05)]">
        {canEdit && !editing ? (
          <button
            type="button"
            className="btn btn-ghost btn-xs absolute end-2 top-2 z-[1] min-h-8 gap-1 px-2 font-medium text-[#6b7280]"
            onClick={startEdit}
            aria-label={t('staffEdit.editAria', { field: label })}
          >
            <PencilSquareIcon className="h-4 w-4" />
            {t('staffEdit.edit')}
          </button>
        ) : null}
        <p className={`text-xs font-medium uppercase tracking-[0.14em] text-[#747684] ${canEdit ? 'pe-16' : ''}`}>
          {label}
        </p>
        {canEdit && editing ? (
          <div className="mt-2 space-y-2">
            <input
              className="input input-bordered input-sm w-full text-base font-semibold"
              type="number"
              min={1}
              value={draft}
              autoFocus
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') void saveEdit();
                if (event.key === 'Escape') cancelEdit();
              }}
            />
            <div className="flex justify-end gap-1">
              <button
                type="button"
                className="btn btn-primary btn-xs"
                disabled={saving}
                onClick={() => void saveEdit()}
              >
                <CheckIcon className="h-3.5 w-3.5" />
                {t('staffEdit.save')}
              </button>
              <button type="button" className="btn btn-ghost btn-xs" disabled={saving} onClick={cancelEdit}>
                <XMarkIcon className="h-3.5 w-3.5" />
                {t('staffEdit.cancel')}
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            className="mt-2 flex w-full items-center justify-between gap-2 text-start"
            onClick={() => onOpen?.()}
            aria-label={t('applicantsPanel.openAria')}
          >
            <span className="text-lg font-semibold text-[#16161d] md:text-xl">{applicantCount}</span>
            <ChevronRightIcon className="h-5 w-5 shrink-0 text-[#9ca3af] rtl:rotate-180" />
          </button>
        )}
      </div>
    </div>
  );
};

export default PortalApplicantsStatusTile;
