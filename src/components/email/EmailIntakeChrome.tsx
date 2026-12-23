import React, { useEffect, useState } from 'react';
import {
  fetchEmailIntakeSession,
  postEmailIntakeAction,
  type EmailIntakeSession,
  type EmailIntakeSuggestion,
} from '../../lib/emailIntakeApi';
import { WhatsAppIntakeBadges } from '../whatsapp/WhatsAppIntakeChrome';

type Props = {
  email?: string | null;
  testConversation?: boolean;
  productionAutomationDisabled?: boolean;
  className?: string;
};

type IntakeCategory = {
  id: number;
  name: string;
  misc_maincategory?: { name?: string | null } | Array<{ name?: string | null }> | null;
};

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

const EmailIntakeChrome: React.FC<Props> = ({
  email,
  testConversation,
  productionAutomationDisabled,
  className,
}) => {
  const [session, setSession] = useState<EmailIntakeSession | null>(null);
  const [suggestion, setSuggestion] = useState<EmailIntakeSuggestion | null>(null);
  const [automationMode, setAutomationMode] = useState<string>('disabled');
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [categories, setCategories] = useState<IntakeCategory[]>([]);
  const [overrideId, setOverrideId] = useState('');
  const [expanded, setExpanded] = useState(false);

  const reload = async (isActive: () => boolean = () => true) => {
    if (!email) return;
    try {
      const json = await fetchEmailIntakeSession(email);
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
  }, [email]);

  if (!email) return null;

  const act = async (path: string, extra: Record<string, unknown> = {}) => {
    setBusy(true);
    try {
      await postEmailIntakeAction(path, { email, ...extra });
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
    <div className={className || 'bg-white/80 px-3 py-1.5 text-sm'}>
      <div className="flex items-center gap-2 min-w-0">
        <WhatsAppIntakeBadges
          session={session}
          testConversation={testConversation}
          automationMode={automationMode}
          categoryName={categoryName}
        />
        {session?.skip_reason && (
          <span className="rounded-full bg-gray-100 px-2 py-0.5 text-[11px] font-medium text-gray-600">
            No reply · {session.skip_reason.replace(/_/g, ' ')}
          </span>
        )}
        <button
          type="button"
          className="btn btn-ghost btn-xs shrink-0 ml-auto"
          onClick={() => setExpanded((open) => !open)}
        >
          {expanded ? 'Less' : 'More'}
        </button>
      </div>
      {expanded && (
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
                rows={4}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
              />
              <button
                type="button"
                disabled={busy}
                className="btn btn-sm btn-success rounded-full"
                onClick={() => void act('/api/email-intake/approve-suggestion', { reply: draft })}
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
                  onClick={() => void act('/api/email-intake/override-category', { categoryId: Number(overrideId) })}
                >
                  Apply override
                </button>
                {session.category_override_id && (
                  <button type="button" disabled={busy} className="btn btn-xs rounded-full" onClick={() => void act('/api/email-intake/release-override')}>
                    Release override
                  </button>
                )}
              </>
            )}
            <button type="button" disabled={busy} className="btn btn-xs rounded-full" onClick={() => void act('/api/email-intake/takeover')}>
              Human takeover
            </button>
            <button type="button" disabled={busy} className="btn btn-xs rounded-full" onClick={() => void act('/api/email-intake/pause')}>
              Pause
            </button>
            <button type="button" disabled={busy} className="btn btn-xs rounded-full" onClick={() => void act('/api/email-intake/resume')}>
              Resume
            </button>
          </div>
        </div>
      )}
      {error && <p className="text-xs text-red-600 mt-1">{error}</p>}
    </div>
  );
};

export default EmailIntakeChrome;
