import { summaryBlocks, type TextRun } from '../../lib/leadIntelligence/summaryBrief';

function RichLine({ runs, className }: { runs: TextRun[]; className: string }) {
  return (
    <p className={className}>
      {runs.map((run, index) =>
        run.strong ? (
          <strong key={index} className="font-bold">
            {run.text}
          </strong>
        ) : (
          <span key={index}>{run.text}</span>
        ),
      )}
    </p>
  );
}

const CALLOUT = {
  attention: {
    label: 'Needs attention',
    box: 'border border-amber-200/90 bg-amber-50 text-amber-950 dark:border-amber-700/50 dark:bg-amber-950/40 dark:text-amber-50',
    labelClass: 'text-amber-700 dark:text-amber-300',
  },
  conflict: {
    label: 'Mismatch',
    box: 'border border-rose-200/90 bg-rose-50 text-rose-950 dark:border-rose-700/50 dark:bg-rose-950/40 dark:text-rose-50',
    labelClass: 'text-rose-700 dark:text-rose-300',
  },
} as const;

type Props = {
  summary: string;
  surface?: 'panel' | 'page';
};

export default function SummaryBrief({ summary, surface = 'panel' }: Props) {
  const blocks = summaryBlocks(summary);
  if (!blocks.length) return null;

  const factCard =
    surface === 'page'
      ? 'rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3.5 dark:border-base-300 dark:bg-base-200'
      : 'rounded-2xl bg-white px-3.5 py-3 dark:bg-[#1c1e22]';
  const factText =
    surface === 'page'
      ? 'text-sm leading-6 text-slate-700 dark:text-base-content'
      : 'text-sm leading-6 text-gray-700 dark:text-[#e6e7eb]';
  const strongTone = surface === 'page' ? '[&_strong]:text-slate-900 dark:[&_strong]:text-base-content' : '[&_strong]:text-gray-900 dark:[&_strong]:text-white';

  return (
    <div className="space-y-2">
      {blocks.map((block, index) => {
        if (block.kind === 'callout') {
          const style = CALLOUT[block.tone];
          return (
            <div key={`${block.tone}-${block.text}`} className={`rounded-2xl px-3.5 py-3 ${style.box}`}>
              <p className={`text-[10px] font-bold uppercase tracking-wide ${style.labelClass}`}>{style.label}</p>
              <RichLine runs={block.runs} className="mt-1 text-sm font-medium leading-6 [&_strong]:font-bold" />
            </div>
          );
        }
        return (
          <div key={`facts-${index}`} className={`${factCard} ${strongTone}`}>
            <ul className="space-y-2.5">
              {block.lines.map((line) => (
                <li key={line.text} className="flex gap-2.5">
                  <span
                    className={`mt-2 h-1.5 w-1.5 shrink-0 rounded-full ${
                      line.tone === 'done' ? 'bg-emerald-500' : 'bg-gray-300 dark:bg-gray-500'
                    }`}
                    aria-hidden
                  />
                  <RichLine runs={line.runs} className={factText} />
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </div>
  );
}
