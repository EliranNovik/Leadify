import React, { useEffect, useState } from 'react';
import {
  fetchWhatsAppIntakeSession,
  postWhatsAppIntakeAction,
  type WhatsAppIntakeSession,
  type WhatsAppIntakeSuggestion,
} from '../../lib/whatsappIntakeApi';

type Props = {
  phone?: string | null;
  testConversation?: boolean;
  productionAutomationDisabled?: boolean;
  compact?: boolean;
  className?: string;
  showToggle?: boolean;
};

type IntakeCategory = {
  id: number;
  name: string;
  misc_maincategory?: { name?: string | null } | Array<{ name?: string | null }> | null;
};

function badgeClass(kind: string) {
  if (kind === 'test') return 'bg-amber-100 text-amber-800';
  if (kind === 'auto') return 'bg-emerald-100 text-emerald-800';
  if (kind === 'urgent') return 'bg-red-100 text-red-800';
  if (kind === 'ready') return 'bg-blue-100 text-blue-800';
  return 'bg-gray-100 text-gray-700';
}

function hasHebrewText(value: string | null | undefined): boolean {
  return /[\u0590-\u05FF]/.test(String(value || ''));
}

function categoryBadgeLabel(category?: IntakeCategory | null) {
  const sub = String(category?.name || '').trim();
  const parent = Array.isArray(category?.misc_maincategory)
    ? category?.misc_maincategory[0]
    : category?.misc_maincategory;
  const main = String(parent?.name || '').trim();
  if (main && sub && main.toLowerCase() !== sub.toLowerCase()) return `${main} · ${sub}`;
  return sub || main || null;
}

export function WhatsAppIntakeBadges({
  session,
  testConversation,
  automationMode,
  categoryName,
}: {
  session: WhatsAppIntakeSession | null;
  testConversation?: boolean;
  automationMode?: string;
  categoryName?: string | null;
}) {
  if (!session && !testConversation) return null;
  const classification =
    session?.classification_status === 'matched'
      ? (categoryName?.trim() || 'Category matched')
      : session?.classification_status === 'uncategorized'
        ? 'Uncategorized inquiry'
        : session?.classification_status === 'unrelated'
          ? 'Unrelated inquiry'
          : 'Identifying inquiry';
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {testConversation && (
        <span className={`text-[11px] font-medium px-2 py-0.5 rounded-full ${badgeClass('test')}`}>
          Test Conversation
        </span>
      )}
      {automationMode && automationMode !== 'disabled' && (
        <span className={`text-[11px] font-medium px-2 py-0.5 rounded-full ${badgeClass('auto')}`}>
          AI {automationMode === 'autopilot' ? 'Autopilot' : 'Copilot'}
        </span>
      )}
      {session && (
        <span className={`max-w-[18rem] truncate text-[11px] font-medium px-2 py-0.5 rounded-full ${badgeClass('cat')}`} title={classification}>
          {classification}
        </span>
      )}
      {session?.urgency && session.urgency !== 'normal' && (
        <span className={`text-[11px] font-medium px-2 py-0.5 rounded-full ${badgeClass('urgent')}`}>
          Urgent review
        </span>
      )}
      {session?.lifecycle === 'ready_for_review' && (
        <span className={`text-[11px] font-medium px-2 py-0.5 rounded-full ${badgeClass('ready')}`}>
          Ready for review
        </span>
      )}
    </div>
  );
}

const WhatsAppIntakeChrome: React.FC<Props> = ({
  phone,
  testConversation,
  productionAutomationDisabled,
  className,
  showToggle = true,
}) => {
  const [session, setSession] = useState<WhatsAppIntakeSession | null>(null);
  const [suggestion, setSuggestion] = useState<WhatsAppIntakeSuggestion | null>(null);
  const [automationMode, setAutomationMode] = useState<string>('disabled');
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [categories, setCategories] = useState<IntakeCategory[]>([]);
  const [overrideId, setOverrideId] = useState('');
  const [expanded, setExpanded] = useState(false);

  const reload = async (isActive: () => boolean = () => true) => {
    if (!phone) return;
    try {
      const json = await fetchWhatsAppIntakeSession(phone);
      if (!isActive()) return;
      setSession(json.session || null);
      setSuggestion(json.suggestion || null);
      setAutomationMode(json.automationMode || 'disabled');
      setDraft(json.suggestion?.reply_text || '');
      setCategories(json.categories || []);
      setOverrideId(json.session?.category_override_id ? String(json.session.category_override_id) : '');
      setError(null);
    } catch (err) {
      if (!isActive()) return;
      setError((err as Error).message);
    }
  };

  useEffect(() => {
    let cancelled = false;
    const isActive = () => !cancelled;
    setExpanded(false);
    void reload(isActive);
    const timer = window.setInterval(() => void reload(isActive), 8000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [phone]);

  if (!phone) return null;

  const act = async (path: string, extra: Record<string, unknown> = {}) => {
    setBusy(true);
    try {
      await postWhatsAppIntakeAction(path, { phone, ...extra });
      await reload();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const matchedCategoryId = session?.category_override_id || session?.category_id;
  const categoryName = categoryBadgeLabel(
    categories.find((category) => Number(category.id) === Number(matchedCategoryId)),
  );

  return (
    <div className={className || 'bg-white px-3 py-1.5 text-sm'}>
      <div className="flex items-center gap-2 min-w-0">
        <WhatsAppIntakeBadges
          session={session}
          testConversation={testConversation}
          automationMode={automationMode}
          categoryName={categoryName}
        />
        {showToggle && (
          <button
            type="button"
            className="btn btn-ghost btn-xs shrink-0 ml-auto"
            onClick={() => setExpanded((open) => !open)}
          >
            {expanded ? 'Less' : 'More'}
          </button>
        )}
      </div>
      {showToggle && expanded && (
        <div className="mt-2 space-y-2">
          {testConversation && productionAutomationDisabled && (
            <p className="text-xs text-gray-500">Production automation remains disabled.</p>
          )}
          {(session?.inquiry_summary || (Array.isArray(session?.missing_information) && session.missing_information.length > 0)) && (
            <div
              className={`rounded-xl bg-gray-100 px-3 py-2 space-y-1.5 ${
                hasHebrewText(session?.inquiry_summary) ||
                hasHebrewText((session?.missing_information || []).join(' '))
                  ? 'text-right'
                  : ''
              }`}
              dir={
                hasHebrewText(session?.inquiry_summary) ||
                hasHebrewText((session?.missing_information || []).join(' '))
                  ? 'rtl'
                  : 'ltr'
              }
            >
              {session?.inquiry_summary && (
                <p className="text-xs text-gray-600 whitespace-pre-wrap">{session.inquiry_summary}</p>
              )}
              {Array.isArray(session?.missing_information) && session.missing_information.length > 0 && (
                <p className="text-xs text-gray-500">
                  Missing: {session.missing_information.join(', ')}
                </p>
              )}
            </div>
          )}
          {suggestion && (
            <div className="space-y-2">
              <textarea
                className="w-full rounded-lg border border-gray-200 p-2 text-sm"
                rows={3}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
              />
              <button
                type="button"
                disabled={busy}
                className="btn btn-sm btn-success rounded-full"
                onClick={() => void act('/api/whatsapp-intake/approve-suggestion', { reply: draft })}
              >
                Approve suggestion
              </button>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2">
            {session && categories.length > 0 && (
              <>
                <select
                  className="select select-bordered select-xs rounded-full"
                  value={overrideId}
                  onChange={(e) => setOverrideId(e.target.value)}
                >
                  <option value="">Override category</option>
                  {categories.map((category) => (
                    <option key={category.id} value={category.id}>{category.name}</option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={busy || !overrideId}
                  className="btn btn-xs rounded-full"
                  onClick={() => void act('/api/whatsapp-intake/override-category', { categoryId: Number(overrideId) })}
                >
                  Apply override
                </button>
                {session.category_override_id && (
                  <button type="button" disabled={busy} className="btn btn-xs rounded-full" onClick={() => void act('/api/whatsapp-intake/release-override')}>
                    Release override
                  </button>
                )}
              </>
            )}
            <button type="button" disabled={busy} className="btn btn-xs rounded-full" onClick={() => void act('/api/whatsapp-intake/takeover')}>
              Human takeover
            </button>
            <button type="button" disabled={busy} className="btn btn-xs rounded-full" onClick={() => void act('/api/whatsapp-intake/pause')}>
              Pause
            </button>
            <button type="button" disabled={busy} className="btn btn-xs rounded-full" onClick={() => void act('/api/whatsapp-intake/resume')}>
              Resume
            </button>
          </div>
        </div>
      )}
      {error && <p className="text-xs text-red-600 mt-1">{error}</p>}
    </div>
  );
};

export default WhatsAppIntakeChrome;
