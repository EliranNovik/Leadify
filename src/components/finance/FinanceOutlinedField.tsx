import React from 'react';

/** Label sits on the top border of the field — shared by expense + firm drawers. */
export const FINANCE_OUTLINED_CONTROL =
  'w-full border-0 bg-transparent px-1 py-1.5 text-sm text-slate-900 outline-none placeholder:text-slate-400 disabled:cursor-not-allowed disabled:opacity-60';

export const FINANCE_OUTLINED_SELECT =
  `${FINANCE_OUTLINED_CONTROL} h-auto min-h-0 cursor-pointer appearance-auto pr-6`;

export const FINANCE_OUTLINED_TEXTAREA =
  `${FINANCE_OUTLINED_CONTROL} min-h-[72px] resize-y`;

type Props = {
  label: string;
  children: React.ReactNode;
  className?: string;
};

const FinanceOutlinedField: React.FC<Props> = ({ label, children, className = '' }) => (
  <fieldset
    className={`rounded-xl border border-slate-200 bg-white px-3 pb-2 transition-colors focus-within:border-blue-500 ${className}`}
  >
    <legend className="ml-0.5 px-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-400">
      {label}
    </legend>
    {children}
  </fieldset>
);

export default FinanceOutlinedField;
