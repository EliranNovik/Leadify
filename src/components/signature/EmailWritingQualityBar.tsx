import React from 'react';
import { SparklesIcon } from '@heroicons/react/24/solid';
import type { FeeAgreementProof } from '../../lib/feeAgreementPolicy';
import { EMAIL_WRITING_QUALITY_POLICIES } from '../../lib/emailWritingQuality';

type EmailWritingQualityBarProps = {
  proof: FeeAgreementProof | null;
  checking: boolean;
  disabled?: boolean;
  onFix: (policyId?: string) => void;
};

function scoreColor(score: number | null | undefined): string {
  if (score == null) return 'text-slate-500';
  if (score >= 85) return 'text-emerald-700';
  if (score >= 40) return 'text-amber-700';
  return 'text-red-600';
}

/**
 * Compact grammar / professionalism scores — sits left of the compose AI button.
 */
export const EmailWritingQualityBar: React.FC<EmailWritingQualityBarProps> = ({
  proof,
  checking,
  disabled,
  onFix,
}) => {
  const items = EMAIL_WRITING_QUALITY_POLICIES.map((policy) => {
    const row = proof?.items.find((item) => item.id === policy.id);
    return {
      id: policy.id,
      title: policy.title,
      score: row?.score ?? null,
      present: row?.present === true,
      partial: row?.partial === true,
    };
  });
  const needsFix = items.some((item) => item.score != null && item.score < 85);

  return (
    <div className="flex max-w-[min(100%,22rem)] flex-wrap items-center justify-end gap-1.5">
      {checking && !proof ? (
        <span className="text-[11px] font-medium text-slate-500">Checking…</span>
      ) : (
        items.map((item) => (
          <button
            key={item.id}
            type="button"
            disabled={disabled || item.score == null}
            onClick={() => onFix(item.id)}
            title={
              item.score == null
                ? `${item.title} will score after the draft is checked`
                : item.score >= 85
                  ? `${item.title} looks good (${item.score}/100)`
                  : `Improve ${item.title.toLowerCase()} (${item.score}/100)`
            }
            className={`inline-flex items-center gap-1 rounded-full border px-2 py-1 text-[11px] font-semibold transition disabled:cursor-default disabled:opacity-50 ${
              item.score != null && item.score < 85
                ? 'border-amber-200 bg-amber-50 text-amber-900 hover:bg-amber-100'
                : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
            }`}
          >
            <span>{item.title}</span>
            <span className={scoreColor(item.score)}>
              {item.score != null ? item.score : '—'}
            </span>
          </button>
        ))
      )}
      {needsFix ? (
        <button
          type="button"
          disabled={disabled || checking}
          onClick={() => onFix()}
          className="inline-flex items-center gap-1 rounded-full border border-violet-200 bg-violet-50 px-2 py-1 text-[11px] font-semibold text-violet-800 hover:bg-violet-100 disabled:opacity-50"
          title="Fix grammar and professionalism"
        >
          <SparklesIcon className="h-3.5 w-3.5" />
          Fix
        </button>
      ) : null}
    </div>
  );
};

export default EmailWritingQualityBar;
