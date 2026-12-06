import React, { useEffect, useState } from 'react';
import { CheckIcon, PencilSquareIcon, XMarkIcon } from '@heroicons/react/24/outline';
import { useTranslation } from 'react-i18next';

type Props = {
  label: string;
  value: string;
  muted?: boolean;
  canEdit?: boolean;
  inputType?: 'text' | 'number';
  editValue?: string;
  min?: number;
  onSave?: (next: string) => Promise<void>;
};

const PortalStaffEditableTile: React.FC<Props> = ({
  label,
  value,
  muted = false,
  canEdit = false,
  inputType = 'text',
  editValue,
  min = 1,
  onSave,
}) => {
  const { t } = useTranslation();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(editValue ?? value);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!editing) setDraft(editValue ?? value);
  }, [editValue, value, editing]);

  const startEdit = () => {
    setDraft(editValue ?? (muted ? '' : value));
    setEditing(true);
  };

  const cancel = () => {
    setDraft(editValue ?? value);
    setEditing(false);
  };

  const save = async () => {
    if (!onSave) return;
    setSaving(true);
    try {
      await onSave(draft);
      setEditing(false);
    } catch {
      // Toast is shown by the save handler.
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="relative rounded-3xl border border-[rgba(20,20,30,0.06)] bg-white px-5 py-4 shadow-[0_12px_32px_rgba(15,23,42,0.05)]">
      {canEdit && !editing ? (
        <button
          type="button"
          className="btn btn-ghost btn-xs absolute end-2 top-2 min-h-8 gap-1 px-2 font-medium text-[#6b7280]"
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
            type={inputType}
            min={inputType === 'number' ? min : undefined}
            value={draft}
            autoFocus
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void save();
              if (e.key === 'Escape') cancel();
            }}
          />
          <div className="flex justify-end gap-1">
            <button
              type="button"
              className="btn btn-primary btn-xs"
              disabled={saving}
              onClick={() => void save()}
            >
              <CheckIcon className="h-3.5 w-3.5" />
              {t('staffEdit.save')}
            </button>
            <button type="button" className="btn btn-ghost btn-xs" disabled={saving} onClick={cancel}>
              <XMarkIcon className="h-3.5 w-3.5" />
              {t('staffEdit.cancel')}
            </button>
          </div>
        </div>
      ) : (
        <p className={`mt-2 text-lg font-semibold md:text-xl ${muted ? 'text-[#9ca3af]' : 'text-[#16161d]'}`}>
          {value}
        </p>
      )}
    </div>
  );
};

export default PortalStaffEditableTile;
