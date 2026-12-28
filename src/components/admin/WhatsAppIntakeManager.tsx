import React, { useEffect, useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import { Activity, BookOpen, FlaskConical, LayoutDashboard, Save, Tags } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { buildApiUrl } from '../../lib/api';
import { fetchWhatsAppTemplates, filterTemplates, type WhatsAppTemplate } from '../../lib/whatsappTemplates';
import WhatsAppIntakePlayground from './WhatsAppIntakePlayground';
import EmailIntakePlayground from './EmailIntakePlayground';
import WhatsAppIntakeActivity from './WhatsAppIntakeActivity';

type Config = Record<string, any>;
type IntakeTab = 'overview' | 'instructions' | 'categories' | 'testing' | 'activity';
type IntakeChannel = 'whatsapp' | 'email';

const INSTRUCTION_FIELDS: Array<{ key: string; label: string; hint: string }> = [
  { key: 'system_prompt', label: 'System instructions', hint: 'Core role, legal limits, and reply format.' },
  { key: 'office_knowledge', label: 'Office knowledge', hint: 'Facts the assistant may use about the firm.' },
  { key: 'conversation_rules', label: 'Conversation settings', hint: 'Question limits, tone, and handover rules.' },
  { key: 'restricted_topics', label: 'Rules and restrictions', hint: 'Topics the assistant must not handle.' },
  { key: 'escalation_rules', label: 'Human escalation', hint: 'When the inquiry should go to staff.' },
  { key: 'category_instructions', label: 'Category instructions', hint: 'How the assistant should classify services.' },
];

const MODEL_OPTIONS = [
  { value: 'gpt-6.2-sol', label: 'Sol · gpt-6.2-sol' },
  { value: 'gpt-6-luna', label: 'Luna · gpt-6-luna' },
  { value: 'gpt-6.3-astra', label: 'Astra · gpt-6.3-astra' },
];

async function adminFetch(path: string, init?: RequestInit) {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  const response = await fetch(buildApiUrl(path), {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
  });
  const json = await response.json().catch(() => ({}));
  if (!response.ok || json.success === false) throw new Error(json.error || 'Request failed');
  return json;
}

function categoryParentName(category: any): string {
  return String(category?.misc_maincategory?.name || 'Other').trim() || 'Other';
}

function categoryTemplateIds(row: any): number[] {
  const ids = Array.isArray(row?.partner_referral_template_ids) ? row.partner_referral_template_ids : [];
  const next: number[] = ids.map((id: unknown) => Number(id)).filter((id) => Number.isFinite(id) && id > 0);
  const legacy = Number(row?.partner_referral_template_id);
  if (!next.length && Number.isFinite(legacy) && legacy > 0) next.push(legacy);
  return Array.from(new Set(next));
}

function categoryEmailTemplateIds(row: any): number[] {
  const ids = Array.isArray(row?.partner_referral_email_template_ids) ? row.partner_referral_email_template_ids : [];
  const next: number[] = ids.map((id: unknown) => Number(id)).filter((id) => Number.isFinite(id) && id > 0);
  const legacy = Number(row?.partner_referral_email_template_id);
  if (!next.length && Number.isFinite(legacy) && legacy > 0) next.push(legacy);
  return Array.from(new Set(next));
}

type EmailReferralTemplate = {
  id: number;
  name: string;
  language: string;
};

const EMAIL_TEMPLATE_LANGUAGE_SUFFIXES = new Set([
  'he', 'en', 'de', 'ru', 'pt', 'por',
  'hebrew', 'english', 'german', 'russian', 'portuguese',
]);

function emailTemplateFamilyKey(name: string): string {
  const value = String(name || '')
    .trim()
    .toLowerCase()
    .replace(/refferal/g, 'referral')
    .replace(/[_+/.,-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const parts = value.split(' ').filter((part) => part && part !== 'and');
  while (parts.length > 1 && EMAIL_TEMPLATE_LANGUAGE_SUFFIXES.has(parts[parts.length - 1])) {
    parts.pop();
  }
  return parts.join(' ');
}

function sameLanguageEmailTemplateIds(templates: EmailReferralTemplate[], templateId: number): number[] {
  const chosen = templates.find((row) => Number(row.id) === Number(templateId));
  if (!chosen) return [templateId];
  const family = emailTemplateFamilyKey(chosen.name);
  if (!family) return [Number(chosen.id)];
  const ids = templates
    .filter((row) => emailTemplateFamilyKey(row.name) === family)
    .map((row) => Number(row.id));
  return [...new Set(ids.length ? ids : [Number(chosen.id)])];
}

const WhatsAppIntakeManager: React.FC = () => {
  const [channel, setChannel] = useState<IntakeChannel>('whatsapp');
  const [config, setConfig] = useState<Config | null>(null);
  const [emailConfig, setEmailConfig] = useState<Config | null>(null);
  const [emailFailedJobs, setEmailFailedJobs] = useState<any[]>([]);
  const [emailAudit, setEmailAudit] = useState<any[]>([]);
  const [testEmailDraft, setTestEmailDraft] = useState('');
  const [categories, setCategories] = useState<any[]>([]);
  const [categoryConfig, setCategoryConfig] = useState<any[]>([]);
  const [failedJobs, setFailedJobs] = useState<any[]>([]);
  const [audit, setAudit] = useState<any[]>([]);
  const [saving, setSaving] = useState(false);
  const [testPhoneDraft, setTestPhoneDraft] = useState('');
  const [activeTab, setActiveTab] = useState<IntakeTab>('overview');
  const [instructionKey, setInstructionKey] = useState(INSTRUCTION_FIELDS[0].key);
  const [categorySearch, setCategorySearch] = useState('');
  const [parentFilter, setParentFilter] = useState('all');
  const [selectedCategoryId, setSelectedCategoryId] = useState<number | null>(null);
  const [categoryDrafts, setCategoryDrafts] = useState<Record<number, string>>({});
  const [templates, setTemplates] = useState<WhatsAppTemplate[]>([]);
  const [emailTemplates, setEmailTemplates] = useState<EmailReferralTemplate[]>([]);
  const [templateSearch, setTemplateSearch] = useState('');
  const [templateMenuOpen, setTemplateMenuOpen] = useState(false);
  const [emailTemplateSearch, setEmailTemplateSearch] = useState('');
  const [emailTemplateMenuOpen, setEmailTemplateMenuOpen] = useState(false);
  const [serviceSearch, setServiceSearch] = useState('');
  const [serviceMenuOpen, setServiceMenuOpen] = useState(false);

  const load = async () => {
    const json = await adminFetch('/api/whatsapp-intake/admin/config');
    setConfig(json.config);
    setCategories(json.categories || []);
    setCategoryConfig(json.categoryConfig || []);
    setFailedJobs(json.failedJobs || []);
    setAudit(json.audit || []);
    const drafts: Record<number, string> = {};
    for (const row of json.categoryConfig || []) {
      drafts[Number(row.category_id)] = String(row.description || '');
    }
    setCategoryDrafts(drafts);
    if (!selectedCategoryId && (json.categories || []).length) {
      setSelectedCategoryId(Number(json.categories[0].id));
    }
    try {
      const emailJson = await adminFetch('/api/email-intake/admin/config');
      setEmailConfig(emailJson.config);
      setEmailFailedJobs(emailJson.failedJobs || []);
      setEmailAudit(emailJson.audit || []);
    } catch {
      setEmailConfig(null);
    }
  };

  const testPhones: string[] = Array.isArray(config?.test_phones)
    ? config.test_phones
    : String(config?.test_phone || '')
        .split(/[\s,;]+/)
        .map((phone) => phone.trim())
        .filter(Boolean);

  const parentOptions = useMemo(() => {
    return [...new Set(categories.map(categoryParentName))].sort((a, b) => a.localeCompare(b));
  }, [categories]);

  const filteredCategories = useMemo(() => {
    const query = categorySearch.trim().toLowerCase();
    return categories.filter((category) => {
      const parent = categoryParentName(category);
      if (parentFilter !== 'all' && parent !== parentFilter) return false;
      if (!query) return true;
      return `${parent} ${category.name}`.toLowerCase().includes(query);
    });
  }, [categories, categorySearch, parentFilter]);

  useEffect(() => {
    load().catch((error) => toast.error(error.message));
    fetchWhatsAppTemplates()
      .then((rows) => setTemplates(rows.filter((row) => String(row.active) !== 'f')))
      .catch(() => setTemplates([]));
    Promise.all([
      supabase.from('misc_language').select('id, name'),
      supabase.from('misc_emailtemplate').select('id, name, language_id, active').order('name', { ascending: true }),
    ])
      .then(([languagesResult, templatesResult]) => {
        if (templatesResult.error) throw templatesResult.error;
        const languageById = new Map(
          (languagesResult.data || []).map((row: { id: number | string; name?: string | null }) => [
            String(row.id),
            String(row.name || '').trim(),
          ]),
        );
        setEmailTemplates(
          (templatesResult.data || [])
            .filter((row: { active?: unknown }) => row.active !== false && row.active !== 'f' && row.active !== 'false')
            .map((row: { id: number | string; name?: string | null; language_id?: number | string | null }) => ({
              id: Number(row.id),
              name: String(row.name || `Template ${row.id}`).trim(),
              language: languageById.get(String(row.language_id || '')) || '',
            }))
            .filter((row: EmailReferralTemplate) => Number.isFinite(row.id) && row.id > 0),
        );
      })
      .catch(() => setEmailTemplates([]));
  }, []);

  useEffect(() => {
    if (!filteredCategories.length) return;
    if (filteredCategories.some((category) => Number(category.id) === Number(selectedCategoryId))) return;
    setSelectedCategoryId(Number(filteredCategories[0].id));
  }, [filteredCategories, selectedCategoryId]);

  const selectedCategory = filteredCategories.find((category) => Number(category.id) === Number(selectedCategoryId))
    || categories.find((category) => Number(category.id) === Number(selectedCategoryId))
    || null;
  const selectedCategoryConfig = categoryConfig.find((row) => Number(row.category_id) === Number(selectedCategoryId)) || null;
  const selectedTemplateIds = categoryTemplateIds(selectedCategoryConfig);
  const selectedTemplates = selectedTemplateIds
    .map((id) => templates.find((row) => Number(row.id) === id))
    .filter(Boolean) as WhatsAppTemplate[];
  const selectedEmailTemplateIds = categoryEmailTemplateIds(selectedCategoryConfig);
  const selectedEmailTemplates = selectedEmailTemplateIds
    .map((id) => emailTemplates.find((row) => Number(row.id) === id))
    .filter(Boolean) as EmailReferralTemplate[];
  const emailTemplateQuery = emailTemplateSearch.trim().toLowerCase();
  const availableEmailTemplates = emailTemplates.filter((template) => {
    if (selectedEmailTemplateIds.includes(Number(template.id))) return false;
    if (!emailTemplateQuery) return true;
    return `${template.name} ${template.language}`.toLowerCase().includes(emailTemplateQuery);
  });
  const filteredTemplates = filterTemplates(templates, templateSearch)
    .filter((template) => !selectedTemplateIds.includes(Number(template.id)));
  const serviceQuery = serviceSearch.trim().toLowerCase();
  const serviceOptions = filteredCategories.filter((category) => {
    if (!serviceQuery) return true;
    return `${categoryParentName(category)} ${category.name}`.toLowerCase().includes(serviceQuery);
  });
  const selectedServiceLabel = selectedCategory
    ? `${categoryParentName(selectedCategory)} · ${selectedCategory.name}`
    : '';

  if (!config) return <div className="p-6">Loading WhatsApp Intake settings…</div>;

  const setTestPhones = (phones: string[]) => {
    setConfig({ ...config, test_phones: phones, test_phone: phones.join('\n') });
  };

  const addTestPhone = () => {
    const next = testPhoneDraft.trim();
    if (!next) return;
    if (testPhones.some((phone) => phone.replace(/\D/g, '') === next.replace(/\D/g, ''))) {
      setTestPhoneDraft('');
      return;
    }
    setTestPhones([...testPhones, next]);
    setTestPhoneDraft('');
  };

  const testEmails: string[] = Array.isArray(emailConfig?.test_emails)
    ? emailConfig.test_emails
    : String(emailConfig?.test_email || '')
        .split(/[\s,;]+/)
        .map((email) => email.trim().toLowerCase())
        .filter(Boolean);

  const save = async () => {
    setSaving(true);
    try {
      if (channel === 'email' && emailConfig && activeTab !== 'instructions') {
        const json = await adminFetch('/api/email-intake/admin/config', {
          method: 'POST',
          body: JSON.stringify({
            ...emailConfig,
            test_emails: testEmailDraft.trim() ? [...testEmails, testEmailDraft.trim()] : testEmails,
            test_email: (testEmailDraft.trim() ? [...testEmails, testEmailDraft.trim()] : testEmails).join('\n'),
          }),
        });
        setEmailConfig(json.config);
        toast.success('Email Intake settings saved');
      } else {
        const json = await adminFetch('/api/whatsapp-intake/admin/config', {
          method: 'POST',
          body: JSON.stringify({
            ...config,
            test_phones: testPhoneDraft.trim() ? [...testPhones, testPhoneDraft.trim()] : testPhones,
            test_phone: (testPhoneDraft.trim() ? [...testPhones, testPhoneDraft.trim()] : testPhones).join('\n'),
          }),
        });
        setConfig(json.config);
        toast.success('WhatsApp Intake settings saved');
      }
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const saveCategory = async (
    categoryId: number,
    patch: {
      description?: string;
      partner_referral?: boolean;
      partner_referral_template_id?: number | null;
      partner_referral_template_ids?: number[];
      partner_referral_email_template_id?: number | null;
      partner_referral_email_template_ids?: number[];
    },
  ) => {
    try {
      const current = categoryConfig.find((row) => Number(row.category_id) === Number(categoryId));
      const templateIds = patch.partner_referral_template_ids !== undefined
        ? patch.partner_referral_template_ids
        : categoryTemplateIds(current);
      const emailTemplateIds = patch.partner_referral_email_template_ids !== undefined
        ? patch.partner_referral_email_template_ids
        : categoryEmailTemplateIds(current);
      const json = await adminFetch('/api/whatsapp-intake/admin/category-config', {
        method: 'POST',
        body: JSON.stringify({
          category_id: categoryId,
          description: patch.description !== undefined ? patch.description : (current?.description || categoryDrafts[categoryId] || ''),
          partner_referral: patch.partner_referral !== undefined ? patch.partner_referral : Boolean(current?.partner_referral),
          ...(channel === 'email'
            ? {
              partner_referral_email_template_ids: emailTemplateIds,
              partner_referral_email_template_id: emailTemplateIds[0] || null,
            }
            : {
              partner_referral_template_ids: templateIds,
              partner_referral_template_id: templateIds[0] || null,
            }),
        }),
      });
      toast.success('Category intake settings saved');
      setCategoryConfig((prev) => {
        const next = prev.filter((row) => Number(row.category_id) !== Number(categoryId));
        return [...next, json.categoryConfig];
      });
    } catch (error) {
      toast.error((error as Error).message);
    }
  };

  const instruction = INSTRUCTION_FIELDS.find((field) => field.key === instructionKey) || INSTRUCTION_FIELDS[0];
  const modelOptions = MODEL_OPTIONS.some((option) => option.value === config.model)
    ? MODEL_OPTIONS
    : [...MODEL_OPTIONS, { value: String(config.model || ''), label: String(config.model || 'Custom model') }];

  const tabs: Array<{ id: IntakeTab; label: string; icon: typeof LayoutDashboard }> = [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard },
    { id: 'instructions', label: 'Instructions', icon: BookOpen },
    { id: 'categories', label: 'Categories', icon: Tags },
    { id: 'testing', label: 'Testing', icon: FlaskConical },
    { id: 'activity', label: 'Activity', icon: Activity },
  ];

  return (
    <div className="p-4 md:p-6 space-y-4">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
        <div>
          <h2 className="text-2xl font-bold">Intake Specialist</h2>
          <p className="text-sm text-gray-500">RMQ AI worker for prospective-client WhatsApp and office-email intake.</p>
          <div className="mt-3 flex w-fit gap-1 rounded-full border border-base-200 bg-base-200/80 p-1">
            {(['whatsapp', 'email'] as IntakeChannel[]).map((item) => (
              <button
                key={item}
                type="button"
                className={`rounded-full px-4 py-1.5 text-sm font-semibold ${
                  channel === item ? 'bg-primary text-primary-content shadow-sm' : 'text-base-content/60'
                }`}
                onClick={() => setChannel(item)}
              >
                {item === 'whatsapp' ? 'WhatsApp' : 'Email'}
              </button>
            ))}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 rounded-2xl border border-base-200 bg-base-200/80 p-1.5 shadow-inner">
          <span className={`inline-flex items-center gap-2 rounded-xl px-3 py-2 text-sm font-semibold ${
            (channel === 'email' ? emailConfig?.enabled : config.enabled) ? 'bg-emerald-500 text-white shadow-sm' : 'bg-base-100 text-base-content/60'
          }`}>
            <span className={`h-2 w-2 rounded-full ${(channel === 'email' ? emailConfig?.enabled : config.enabled) ? 'bg-white' : 'bg-base-content/30'}`} />
            {(channel === 'email' ? emailConfig?.enabled : config.enabled) ? 'Production on' : 'Production off'}
          </span>
          <span className="inline-flex items-center gap-2 rounded-xl bg-base-100 px-3 py-2 text-sm font-semibold capitalize text-base-content shadow-sm">
            <span className="h-2 w-2 rounded-full bg-primary" />
            {(channel === 'email' ? emailConfig?.mode : config.mode) || 'disabled'}
          </span>
          <span className={`inline-flex items-center gap-2 rounded-xl px-3 py-2 text-sm font-semibold ${
            (channel === 'email' ? emailConfig?.test_mode_enabled : config.test_mode_enabled) ? 'bg-amber-400 text-amber-950 shadow-sm' : 'bg-base-100 text-base-content/60'
          }`}>
            <span className={`h-2 w-2 rounded-full ${(channel === 'email' ? emailConfig?.test_mode_enabled : config.test_mode_enabled) ? 'bg-amber-950/70' : 'bg-base-content/30'}`} />
            {(channel === 'email' ? emailConfig?.test_mode_enabled : config.test_mode_enabled) ? 'Test mode on' : 'Test mode off'}
          </span>
          <button
            type="button"
            className="inline-flex items-center gap-2 rounded-xl bg-primary px-3.5 py-2 text-sm font-semibold text-primary-content shadow-md shadow-primary/25 transition hover:brightness-110 disabled:opacity-60"
            disabled={saving}
            onClick={() => void save()}
          >
            <Save className="h-4 w-4" />
            {saving ? 'Saving…' : 'Save settings'}
          </button>
        </div>
      </div>

      <div
        role="tablist"
        aria-label="WhatsApp Intake sections"
        className="flex w-full gap-1.5 overflow-x-auto rounded-2xl border border-base-200 bg-base-200/80 p-1.5 shadow-inner"
      >
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              className={`inline-flex min-w-[8.25rem] flex-1 items-center justify-center gap-2.5 rounded-xl px-3 py-3 text-sm font-semibold transition-all duration-200 ${
                active
                  ? 'bg-primary text-primary-content shadow-md shadow-primary/25'
                  : 'text-base-content/60 hover:bg-base-100 hover:text-base-content hover:shadow-sm'
              }`}
              onClick={() => setActiveTab(tab.id)}
            >
              <Icon className={`h-6 w-6 shrink-0 ${active ? 'text-primary-content' : 'text-base-content/45'}`} />
              {tab.label}
            </button>
          );
        })}
      </div>

      {activeTab === 'overview' && channel === 'email' && (
        <div className="grid gap-4 lg:grid-cols-2">
          <section className="card bg-base-100 shadow-sm border border-base-200">
            <div className="card-body gap-4">
              <h3 className="font-semibold">Email settings</h3>
              {!emailConfig ? (
                <p className="text-sm text-amber-700">Run the email intake SQL, then refresh this page.</p>
              ) : (
                <>
                  <p className={`text-sm ${emailConfig.office_mailbox_connected ? 'text-emerald-700' : 'text-amber-700'}`}>
                    {emailConfig.office_mailbox_connected
                      ? 'Office mailbox is connected. Replies can be sent from the office email.'
                      : 'Office mailbox is not connected yet. Connect office@ as a CRM mailbox before enabling replies.'}
                  </p>
                  <label className="flex items-center justify-between gap-3 rounded-xl bg-base-200 px-3 py-2">
                    <span>Enable production automation</span>
                    <input
                      type="checkbox"
                      className="toggle toggle-primary"
                      checked={Boolean(emailConfig.enabled)}
                      onChange={(e) => setEmailConfig({ ...emailConfig, enabled: e.target.checked })}
                    />
                  </label>
                  <label className="form-control">
                    <span className="label-text mb-1">Production mode</span>
                    <select className="select select-bordered" value={emailConfig.mode} onChange={(e) => setEmailConfig({ ...emailConfig, mode: e.target.value })}>
                      <option value="disabled">Disabled</option>
                      <option value="copilot">Copilot</option>
                      <option value="autopilot">Autopilot</option>
                    </select>
                  </label>
                  <p className="text-xs text-gray-500">
                    Instructions and categories stay shared with WhatsApp. The email assistant replies only when the message is a real office inquiry.
                  </p>
                </>
              )}
            </div>
          </section>
          <section className="card bg-base-100 shadow-sm border border-base-200">
            <div className="card-body gap-4">
              <h3 className="font-semibold">Test Mode</h3>
              {emailConfig && (
                <>
                  <label className="flex items-center justify-between gap-3 rounded-xl bg-base-200 px-3 py-2">
                    <span>Enable test emails</span>
                    <input
                      type="checkbox"
                      className="toggle toggle-warning"
                      checked={Boolean(emailConfig.test_mode_enabled)}
                      onChange={(e) => setEmailConfig({ ...emailConfig, test_mode_enabled: e.target.checked })}
                    />
                  </label>
                  <label className="form-control">
                    <span className="label-text mb-1">Test automation</span>
                    <select className="select select-bordered" value={emailConfig.test_mode} onChange={(e) => setEmailConfig({ ...emailConfig, test_mode: e.target.value })}>
                      <option value="disabled">Test automation disabled</option>
                      <option value="copilot">Test Copilot</option>
                      <option value="autopilot">Test Autopilot</option>
                    </select>
                  </label>
                  <div className="space-y-2">
                    <span className="label-text">Test emails</span>
                    {testEmails.length === 0 ? (
                      <p className="text-sm text-gray-500">No test emails added yet.</p>
                    ) : (
                      <div className="flex flex-wrap gap-2">
                        {testEmails.map((email) => (
                          <span key={email} className="badge badge-lg gap-2 py-3">
                            {email}
                            <button
                              type="button"
                              className="text-xs"
                              onClick={() => setEmailConfig({
                                ...emailConfig,
                                test_emails: testEmails.filter((item) => item !== email),
                                test_email: testEmails.filter((item) => item !== email).join('\n'),
                              })}
                            >
                              Remove
                            </button>
                          </span>
                        ))}
                      </div>
                    )}
                    <div className="flex items-center gap-2">
                      <input
                        className="input input-bordered w-full"
                        placeholder="Add test email"
                        value={testEmailDraft}
                        onChange={(e) => setTestEmailDraft(e.target.value)}
                      />
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => {
                          const next = testEmailDraft.trim().toLowerCase();
                          if (!next || testEmails.includes(next)) {
                            setTestEmailDraft('');
                            return;
                          }
                          setEmailConfig({
                            ...emailConfig,
                            test_emails: [...testEmails, next],
                            test_email: [...testEmails, next].join('\n'),
                          });
                          setTestEmailDraft('');
                        }}
                      >
                        Add
                      </button>
                    </div>
                  </div>
                </>
              )}
            </div>
          </section>
        </div>
      )}

      {activeTab === 'overview' && channel === 'whatsapp' && (
        <div className="grid gap-4 lg:grid-cols-2">
          <section className="card bg-base-100 shadow-sm border border-base-200">
            <div className="card-body gap-4">
              <h3 className="font-semibold">General settings</h3>
              <label className="flex items-center justify-between gap-3 rounded-xl bg-base-200 px-3 py-2">
                <span>Enable production automation</span>
                <input
                  type="checkbox"
                  className="toggle toggle-primary"
                  checked={Boolean(config.enabled)}
                  onChange={(e) => setConfig({ ...config, enabled: e.target.checked })}
                />
              </label>
              <label className="form-control">
                <span className="label-text mb-1">Production mode</span>
                <select className="select select-bordered" value={config.mode} onChange={(e) => setConfig({ ...config, mode: e.target.value })}>
                  <option value="disabled">Disabled</option>
                  <option value="copilot">Copilot</option>
                  <option value="autopilot">Autopilot</option>
                </select>
              </label>
              <label className="form-control">
                <span className="label-text mb-1">Model</span>
                <select className="select select-bordered" value={config.model || ''} onChange={(e) => setConfig({ ...config, model: e.target.value })}>
                  {modelOptions.map((option) => (
                    <option key={option.value} value={option.value}>{option.label}</option>
                  ))}
                </select>
              </label>
            </div>
          </section>

          <section className="card bg-base-100 shadow-sm border border-base-200">
            <div className="card-body gap-4">
              <h3 className="font-semibold">Test Mode</h3>
              <label className="flex items-center justify-between gap-3 rounded-xl bg-base-200 px-3 py-2">
                <span>Show test phones on WhatsApp Leads</span>
                <input
                  type="checkbox"
                  className="toggle toggle-warning"
                  checked={Boolean(config.test_mode_enabled)}
                  onChange={(e) => setConfig({ ...config, test_mode_enabled: e.target.checked })}
                />
              </label>
              <label className="form-control">
                <span className="label-text mb-1">Test automation</span>
                <select className="select select-bordered" value={config.test_mode} onChange={(e) => setConfig({ ...config, test_mode: e.target.value })}>
                  <option value="disabled">Test automation disabled</option>
                  <option value="copilot">Test Copilot</option>
                  <option value="autopilot">Test Autopilot</option>
                </select>
              </label>
              <div className="space-y-2">
                <span className="label-text">Test phones</span>
                {testPhones.length === 0 ? (
                  <p className="text-sm text-gray-500">No test phones added yet.</p>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {testPhones.map((phone) => (
                      <span key={phone} className="badge badge-lg gap-2 py-3">
                        {phone}
                        <button type="button" className="text-xs" onClick={() => setTestPhones(testPhones.filter((item) => item !== phone))}>
                          Remove
                        </button>
                      </span>
                    ))}
                  </div>
                )}
                <div className="flex items-center gap-2">
                  <input
                    className="input input-bordered w-full"
                    placeholder="Add test phone"
                    value={testPhoneDraft}
                    onChange={(e) => setTestPhoneDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        addTestPhone();
                      }
                    }}
                  />
                  <button type="button" className="btn btn-sm" onClick={addTestPhone}>
                    Add
                  </button>
                </div>
              </div>
            </div>
          </section>
        </div>
      )}

      {activeTab === 'instructions' && (
        <section className="card bg-base-100 shadow-sm border border-base-200">
          <div className="card-body gap-4">
            <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
              <div>
                <h3 className="font-semibold">Instructions</h3>
                <p className="text-sm text-gray-500">{instruction.hint}</p>
              </div>
              <label className="form-control w-full md:w-80">
                <span className="label-text mb-1">Section</span>
                <select
                  className="select select-bordered"
                  value={instructionKey}
                  onChange={(e) => setInstructionKey(e.target.value)}
                >
                  {INSTRUCTION_FIELDS.map((field) => (
                    <option key={field.key} value={field.key}>{field.label}</option>
                  ))}
                </select>
              </label>
            </div>
            <textarea
              className="textarea textarea-bordered w-full min-h-[22rem] font-mono text-sm"
              value={config[instruction.key] || ''}
              onChange={(e) => setConfig({ ...config, [instruction.key]: e.target.value })}
            />
          </div>
        </section>
      )}

      {activeTab === 'categories' && (
        <section className="card bg-base-100 shadow-sm border border-base-200">
          <div className="card-body gap-4">
            <div>
              <h3 className="font-semibold">Services and categories</h3>
              <p className="text-sm text-gray-500">Choose a service, then edit the intake notes for that category.</p>
            </div>
            <div className="grid gap-3 md:grid-cols-3">
              <label className="form-control">
                <span className="label-text mb-1">Search</span>
                <input
                  className="input input-bordered"
                  placeholder="Search category"
                  value={categorySearch}
                  onChange={(e) => setCategorySearch(e.target.value)}
                />
              </label>
              <label className="form-control">
                <span className="label-text mb-1">Main category</span>
                <select className="select select-bordered" value={parentFilter} onChange={(e) => setParentFilter(e.target.value)}>
                  <option value="all">All main categories</option>
                  {parentOptions.map((parent) => (
                    <option key={parent} value={parent}>{parent}</option>
                  ))}
                </select>
              </label>
              <label className="form-control relative">
                <span className="label-text mb-1">Service</span>
                <input
                  className="input input-bordered"
                  placeholder="Search service"
                  value={serviceMenuOpen ? serviceSearch : selectedServiceLabel}
                  onFocus={() => {
                    setServiceMenuOpen(true);
                    setServiceSearch('');
                  }}
                  onChange={(e) => {
                    setServiceSearch(e.target.value);
                    setServiceMenuOpen(true);
                  }}
                  onBlur={() => {
                    window.setTimeout(() => setServiceMenuOpen(false), 120);
                  }}
                />
                {serviceMenuOpen && (
                  <div className="absolute z-20 top-full mt-1 max-h-56 w-full overflow-auto rounded-xl border border-base-300 bg-base-100 shadow-lg">
                    {serviceOptions.length === 0 ? (
                      <p className="px-3 py-2 text-sm text-gray-500">No matching services</p>
                    ) : serviceOptions.map((category) => (
                      <button
                        key={category.id}
                        type="button"
                        className={`block w-full px-3 py-2 text-left text-sm hover:bg-base-200 ${
                          Number(category.id) === Number(selectedCategoryId) ? 'bg-base-200 font-medium' : ''
                        }`}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => {
                          setSelectedCategoryId(Number(category.id));
                          setServiceSearch('');
                          setServiceMenuOpen(false);
                        }}
                      >
                        {categoryParentName(category)} · {category.name}
                      </button>
                    ))}
                  </div>
                )}
              </label>
            </div>
            {selectedCategory ? (
              <div className="space-y-4">
                <div className="text-sm font-medium">
                  {categoryParentName(selectedCategory)} · {selectedCategory.name}
                </div>
                <textarea
                  className="textarea textarea-bordered w-full min-h-[16rem]"
                  value={categoryDrafts[Number(selectedCategory.id)] || ''}
                  placeholder="AI description, questions, required information"
                  onChange={(e) => setCategoryDrafts((prev) => ({ ...prev, [Number(selectedCategory.id)]: e.target.value }))}
                  onBlur={(e) => void saveCategory(Number(selectedCategory.id), { description: e.target.value })}
                />
                <label className="flex items-center justify-between gap-3 rounded-xl bg-base-200 px-3 py-2">
                  <span>
                    <span className="block font-medium">Refer to partners</span>
                    <span className="block text-xs text-gray-500">Office does not handle this category directly. A connected template refers the client and still opens a lead. No template means the office does not work this category and no lead is opened.</span>
                  </span>
                  <input
                    type="checkbox"
                    className="toggle toggle-primary"
                    checked={Boolean(selectedCategoryConfig?.partner_referral)}
                    onChange={(e) => {
                      const enabled = e.target.checked;
                      if (enabled && channel === 'email') setEmailTemplateMenuOpen(true);
                      if (enabled && channel !== 'email') setTemplateMenuOpen(true);
                      void saveCategory(Number(selectedCategory.id), channel === 'email'
                        ? {
                          partner_referral: enabled,
                          partner_referral_email_template_ids: enabled ? selectedEmailTemplateIds : [],
                        }
                        : {
                          partner_referral: enabled,
                          partner_referral_template_ids: enabled ? selectedTemplateIds : [],
                        });
                    }}
                  />
                </label>
                {Boolean(selectedCategoryConfig?.partner_referral) && channel === 'email' && (
                  <div className="relative space-y-2">
                    <span className="label-text">Partner referral email templates</span>
                    {selectedEmailTemplates.length > 0 && (
                      <div className="flex flex-wrap gap-2">
                        {selectedEmailTemplates.map((template) => (
                          <span key={template.id} className="badge badge-lg gap-2 py-3">
                            {template.name}{template.language ? ` · ${template.language}` : ''}
                            <button
                              type="button"
                              className="text-xs"
                              onClick={() => {
                                const nextIds = selectedEmailTemplateIds.filter((id) => id !== Number(template.id));
                                void saveCategory(Number(selectedCategory.id), {
                                  partner_referral: true,
                                  partner_referral_email_template_ids: nextIds,
                                });
                              }}
                            >
                              Remove
                            </button>
                          </span>
                        ))}
                      </div>
                    )}
                    <input
                      className="input input-bordered w-full"
                      placeholder="Search email template"
                      value={emailTemplateSearch}
                      onFocus={() => {
                        setEmailTemplateMenuOpen(true);
                      }}
                      onChange={(e) => {
                        setEmailTemplateSearch(e.target.value);
                        setEmailTemplateMenuOpen(true);
                      }}
                      onBlur={() => {
                        window.setTimeout(() => setEmailTemplateMenuOpen(false), 120);
                      }}
                    />
                    {emailTemplateMenuOpen && (
                      <div className="absolute z-20 mt-1 max-h-56 w-full overflow-auto rounded-xl border border-base-300 bg-base-100 shadow-lg">
                        {availableEmailTemplates.length === 0 ? (
                          <p className="px-3 py-2 text-sm text-gray-500">No matching templates</p>
                        ) : availableEmailTemplates.map((template) => (
                          <button
                            key={template.id}
                            type="button"
                            className="block w-full px-3 py-2 text-left text-sm hover:bg-base-200"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => {
                              const sameNameIds = sameLanguageEmailTemplateIds(emailTemplates, Number(template.id));
                              const nextIds = [...new Set([...selectedEmailTemplateIds, ...sameNameIds])];
                              setEmailTemplateMenuOpen(false);
                              setEmailTemplateSearch('');
                              void saveCategory(Number(selectedCategory.id), {
                                partner_referral: true,
                                partner_referral_email_template_ids: nextIds,
                              });
                            }}
                          >
                            <span className="font-medium">{template.name}</span>
                            {template.language ? <span className="ml-2 text-xs text-gray-500">{template.language}</span> : null}
                          </button>
                        ))}
                      </div>
                    )}
                    <p className="text-xs text-gray-500">
                      Choosing a template also adds its other language versions, including names that differ only by spelling or a language suffix. The agent sends the client language, or English if that language is missing, and still opens a lead. If no template is connected, the agent tells the client the office no longer handles this matter and does not open a lead.
                    </p>
                  </div>
                )}
                {Boolean(selectedCategoryConfig?.partner_referral) && channel !== 'email' && (
                  <div className="relative space-y-2">
                    <span className="label-text">Partner referral WhatsApp templates</span>
                    {selectedTemplates.length > 0 && (
                      <div className="flex flex-wrap gap-2">
                        {selectedTemplates.map((template) => (
                          <span key={template.id} className="badge badge-lg gap-2 py-3">
                            {template.title} · {template.language || 'en'}
                            <button
                              type="button"
                              className="text-xs"
                              onClick={() => {
                                const nextIds = selectedTemplateIds.filter((id) => id !== Number(template.id));
                                void saveCategory(Number(selectedCategory.id), {
                                  partner_referral: true,
                                  partner_referral_template_ids: nextIds,
                                });
                              }}
                            >
                              Remove
                            </button>
                          </span>
                        ))}
                      </div>
                    )}
                    <input
                      className="input input-bordered w-full"
                      placeholder="Search WhatsApp template"
                      value={templateSearch}
                      onFocus={() => {
                        setTemplateMenuOpen(true);
                      }}
                      onChange={(e) => {
                        setTemplateSearch(e.target.value);
                        setTemplateMenuOpen(true);
                      }}
                      onBlur={() => {
                        window.setTimeout(() => setTemplateMenuOpen(false), 120);
                      }}
                    />
                    {templateMenuOpen && (
                      <div className="absolute z-20 mt-1 max-h-56 w-full overflow-auto rounded-xl border border-base-300 bg-base-100 shadow-lg">
                        {filteredTemplates.length === 0 ? (
                          <p className="px-3 py-2 text-sm text-gray-500">No matching templates</p>
                        ) : filteredTemplates.map((template) => (
                          <button
                            key={template.id}
                            type="button"
                            className="block w-full px-3 py-2 text-left text-sm hover:bg-base-200"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => {
                              const sameNameIds = templates
                                .filter((row) => row.title === template.title)
                                .map((row) => Number(row.id));
                              const nextIds = [...new Set([...selectedTemplateIds, ...sameNameIds])];
                              setTemplateMenuOpen(false);
                              setTemplateSearch('');
                              void saveCategory(Number(selectedCategory.id), {
                                partner_referral: true,
                                partner_referral_template_ids: nextIds,
                              });
                            }}
                          >
                            <span className="font-medium">{template.title}</span>
                            <span className="ml-2 text-xs text-gray-500">{template.language || 'en'}</span>
                          </button>
                        ))}
                      </div>
                    )}
                    <p className="text-xs text-gray-500">
                      Add each language version. The agent sends the client language, or English if that language is missing, and only after it confirms the category is right. A connected template still opens a lead. If no template is connected, the agent tells the client the office no longer handles this matter, asks about any other legal inquiry, and does not open a lead.
                    </p>
                  </div>
                )}
              </div>
            ) : (
              <p className="text-sm text-gray-500">Select a service to edit its intake notes.</p>
            )}
          </div>
        </section>
      )}

      {activeTab === 'testing' && channel === 'email' && <EmailIntakePlayground />}
      {activeTab === 'testing' && channel === 'whatsapp' && <WhatsAppIntakePlayground />}

      {activeTab === 'activity' && channel === 'whatsapp' && (
        <WhatsAppIntakeActivity failedJobs={failedJobs} audit={audit} />
      )}

      {activeTab === 'activity' && channel === 'email' && (
        <div className="space-y-3">
          {emailFailedJobs.length === 0 ? (
            <p className="text-sm text-gray-500">No failed email intake jobs.</p>
          ) : (
            emailFailedJobs.map((job) => (
              <div key={job.id} className="rounded-xl border border-base-200 bg-base-100 p-3">
                <p className="text-sm font-semibold">{job.payload?.senderEmail || 'Unknown sender'}</p>
                <p className="text-xs text-gray-500">{job.last_error || 'Failed'}</p>
              </div>
            ))
          )}
          {emailAudit.slice(0, 20).map((row) => (
            <div key={row.id} className="rounded-xl border border-base-200 bg-base-100 p-3">
              <p className="text-sm font-semibold">{row.action}</p>
              <p className="text-xs text-gray-500">{row.detail?.reason || row.detail?.classification || ''}</p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

export default WhatsAppIntakeManager;
