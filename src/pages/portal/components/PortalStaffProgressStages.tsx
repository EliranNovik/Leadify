import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { CheckIcon } from '@heroicons/react/24/solid';
import { useTranslation } from 'react-i18next';

export type PortalProgressStageItem = {
  slug: string;
  color: string;
  labelEn: string;
  labelHe: string;
};

function stageLabel(stage: PortalProgressStageItem, locale: string): string {
  return locale.toLowerCase().startsWith('he') ? stage.labelHe : stage.labelEn;
}

type Props = {
  stages: PortalProgressStageItem[];
  currentIndex: number;
  locale: string;
  youAreHere: string;
  canEdit: boolean;
  saving?: boolean;
  onConfirmStage: (slug: string) => Promise<void>;
};

const PortalStaffProgressStages: React.FC<Props> = ({
  stages,
  currentIndex,
  locale,
  youAreHere,
  canEdit,
  saving = false,
  onConfirmStage,
}) => {
  const { t } = useTranslation();
  const [pending, setPending] = useState<PortalProgressStageItem | null>(null);
  const [confirming, setConfirming] = useState(false);

  const close = () => {
    if (confirming) return;
    setPending(null);
  };

  const confirm = async () => {
    if (!pending) return;
    setConfirming(true);
    try {
      await onConfirmStage(pending.slug);
      setPending(null);
    } finally {
      setConfirming(false);
    }
  };

  return (
    <>
      {canEdit ? (
        <p className="relative z-[1] mt-3 text-xs font-medium text-[#747684]">
          {t('staffEdit.progressHint')}
        </p>
      ) : null}

      <ol className="relative z-[1] mt-8 max-w-[52rem] space-y-0">
        {stages.map((stage, index) => {
          const done = index < currentIndex;
          const current = index === currentIndex;
          const clickable = canEdit && !current && !saving;
          const Row = clickable ? 'button' : 'div';
          return (
            <li key={stage.slug} className="relative flex gap-4 pb-6 last:pb-0">
              {index < stages.length - 1 ? (
                <span
                  className="absolute start-[15px] top-8 h-[calc(100%-12px)] w-px"
                  style={{ backgroundColor: done || current ? stage.color : '#e5e7eb' }}
                  aria-hidden
                />
              ) : null}
              <Row
                type={clickable ? 'button' : undefined}
                onClick={clickable ? () => setPending(stage) : undefined}
                className={`relative z-[1] flex min-w-0 flex-1 items-start gap-4 rounded-2xl text-start ${
                  clickable
                    ? '-ms-2 border-0 bg-transparent px-2 py-1 shadow-none hover:bg-black/[0.04] focus-visible:bg-black/[0.04] focus-visible:outline-none'
                    : 'cursor-default'
                }`}
              >
                <span
                  className={`relative z-[1] mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full border-2 ${
                    current ? 'text-white' : done ? 'text-white' : 'bg-white text-transparent'
                  }`}
                  style={{
                    backgroundColor: done || current ? stage.color : '#fff',
                    borderColor: done || current ? stage.color : '#d1d5db',
                  }}
                >
                  {done ? <CheckIcon className="h-4 w-4" /> : <span className="h-2 w-2 rounded-full bg-current" />}
                </span>
                <div className={`min-w-0 pt-0.5 ${current ? '' : 'opacity-80'}`}>
                  <p
                    className={`text-sm leading-snug md:text-base ${
                      current ? 'font-semibold text-[#16161d]' : done ? 'font-medium text-[#16161d]' : 'text-[#6b7280]'
                    }`}
                  >
                    {stageLabel(stage, locale)}
                  </p>
                  {current ? (
                    <p className="mt-1 text-xs font-medium uppercase tracking-wide" style={{ color: stage.color }}>
                      {youAreHere}
                    </p>
                  ) : clickable ? (
                    <p className="mt-1 text-xs font-medium text-[#9ca3af]">{t('staffEdit.progressClick')}</p>
                  ) : null}
                </div>
              </Row>
            </li>
          );
        })}
      </ol>

      {pending && typeof document !== 'undefined'
        ? createPortal(
            <div className="fixed inset-0 z-[80] flex items-center justify-center p-4" role="dialog" aria-modal="true">
              <button type="button" className="absolute inset-0 bg-black/40" aria-label={t('staffEdit.cancel')} onClick={close} />
              <div className="relative w-full max-w-md rounded-3xl bg-white p-6 shadow-[0_24px_80px_rgba(15,23,42,0.18)]">
                <h3 className="text-lg font-semibold text-[#16161d]">{t('staffEdit.progressConfirmTitle')}</h3>
                <p className="mt-2 text-sm leading-relaxed text-[#5c5c66]">
                  {t('staffEdit.progressConfirmBody', { stage: stageLabel(pending, locale) })}
                </p>
                <div className="mt-5 flex justify-end gap-2">
                  <button type="button" className="btn btn-ghost btn-sm" disabled={confirming} onClick={close}>
                    {t('staffEdit.cancel')}
                  </button>
                  <button type="button" className="btn btn-primary btn-sm" disabled={confirming} onClick={() => void confirm()}>
                    {t('staffEdit.progressConfirm')}
                  </button>
                </div>
              </div>
            </div>,
            document.body,
          )
        : null}
    </>
  );
};

export default PortalStaffProgressStages;
