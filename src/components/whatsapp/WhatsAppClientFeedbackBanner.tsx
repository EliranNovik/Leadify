import {
  parseWhatsAppClientFeedback,
  whatsAppClientFeedbackHeading,
  type WhatsAppClientFeedback,
} from '../../lib/whatsappClientFeedback';

function looksLikeEmojiLabel(label: string): boolean {
  const trimmed = label.trim();
  return trimmed.length > 0 && trimmed.length <= 8 && !/[A-Za-z0-9]/.test(trimmed);
}

function uniqueFeedback(items: WhatsAppClientFeedback[]): WhatsAppClientFeedback[] {
  const seen = new Set<string>();
  const out: WhatsAppClientFeedback[] = [];
  for (const item of items) {
    const key = `${item.kind}:${item.label}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

export function WhatsAppFeedbackBadgeCluster({
  items,
}: {
  items: WhatsAppClientFeedback[];
}) {
  const unique = uniqueFeedback(items);
  if (!unique.length) return null;
  const heading = unique.length === 1
    ? whatsAppClientFeedbackHeading(unique[0].kind)
    : 'WhatsApp feedback';

  return (
    <div className="mt-3 flex flex-wrap items-center gap-2">
      <div className="inline-flex items-center rounded-full bg-white py-1 pl-1 pr-3 shadow-[0_4px_14px_rgba(16,185,129,0.16)] ring-1 ring-emerald-100/90">
        <div className="flex items-center">
          {unique.map((item, index) => {
            const emoji = looksLikeEmojiLabel(item.label);
            return (
              <span
                key={`${item.kind}-${item.label}-${index}`}
                title={`${whatsAppClientFeedbackHeading(item.kind)}: ${item.label}`}
                className={`relative flex h-8 w-8 items-center justify-center rounded-full bg-gradient-to-br from-emerald-50 to-teal-50 text-lg leading-none ring-2 ring-white ${
                  index > 0 ? '-ml-1.5' : ''
                }`}
                style={{ zIndex: unique.length - index }}
              >
                {emoji ? item.label : item.kind === 'reaction' ? '💬' : '●'}
              </span>
            );
          })}
        </div>
        <div className="ml-2 min-w-0">
          <div className="text-[10px] font-semibold uppercase tracking-[0.14em] text-emerald-700">
            {heading}
          </div>
          {unique.some((item) => !looksLikeEmojiLabel(item.label)) ? (
            <div className="truncate text-sm font-medium text-slate-800">
              {unique.map((item) => item.label).join(' · ')}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

export function WhatsAppClientFeedbackBanner({
  feedback,
  compact = false,
}: {
  feedback: WhatsAppClientFeedback;
  compact?: boolean;
}) {
  void compact;
  return <WhatsAppFeedbackBadgeCluster items={[feedback]} />;
}

export function WhatsAppClientFeedbackFromRow({
  row,
  compact = false,
}: {
  row: {
    message_type?: string | null;
    content?: string | null;
    message?: string | null;
  };
  compact?: boolean;
}) {
  const feedback = parseWhatsAppClientFeedback(row);
  if (!feedback) return null;
  return <WhatsAppClientFeedbackBanner feedback={feedback} compact={compact} />;
}
