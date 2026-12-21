import React, { useEffect, useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import { supabase } from '../../lib/supabase';
import { buildApiUrl } from '../../lib/api';

type Config = Record<string, any>;
type IntakeTab = 'overview' | 'instructions' | 'categories' | 'testing' | 'activity';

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

const WhatsAppIntakeManager: React.FC = () => {
  const [config, setConfig] = useState<Config | null>(null);
  const [categories, setCategories] = useState<any[]>([]);
  const [categoryConfig, setCategoryConfig] = useState<any[]>([]);
  const [failedJobs, setFailedJobs] = useState<any[]>([]);
  const [audit, setAudit] = useState<any[]>([]);
  const [playgroundInput, setPlaygroundInput] = useState('Hello, I need help with immigration.');
  const [playgroundOutput, setPlaygroundOutput] = useState('');
  const [saving, setSaving] = useState(false);
  const [testPhoneDraft, setTestPhoneDraft] = useState('');
  const [activeTab, setActiveTab] = useState<IntakeTab>('overview');
  const [instructionKey, setInstructionKey] = useState(INSTRUCTION_FIELDS[0].key);
  const [categorySearch, setCategorySearch] = useState('');
  const [parentFilter, setParentFilter] = useState('all');
  const [selectedCategoryId, setSelectedCategoryId] = useState<number | null>(null);
  const [categoryDrafts, setCategoryDrafts] = useState<Record<number, string>>({});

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
  }, []);

  useEffect(() => {
    if (!filteredCategories.length) return;
    if (filteredCategories.some((category) => Number(category.id) === Number(selectedCategoryId))) return;
    setSelectedCategoryId(Number(filteredCategories[0].id));
  }, [filteredCategories, selectedCategoryId]);

  const selectedCategory = filteredCategories.find((category) => Number(category.id) === Number(selectedCategoryId))
    || categories.find((category) => Number(category.id) === Number(selectedCategoryId))
    || null;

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

  const save = async () => {
    setSaving(true);
    try {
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
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const saveCategory = async (categoryId: number, description: string) => {
    try {
      await adminFetch('/api/whatsapp-intake/admin/category-config', {
        method: 'POST',
        body: JSON.stringify({ category_id: categoryId, description }),
      });
      toast.success('Category intake settings saved');
      setCategoryConfig((prev) => {
        const next = prev.filter((row) => Number(row.category_id) !== Number(categoryId));
        return [...next, { category_id: categoryId, description }];
      });
    } catch (error) {
      toast.error((error as Error).message);
    }
  };

  const runPlayground = async () => {
    try {
      const json = await adminFetch('/api/whatsapp-intake/admin/playground', {
        method: 'POST',
        body: JSON.stringify({
          messages: [{ id: 1, direction: 'in', message: playgroundInput }],
        }),
      });
      setPlaygroundOutput(JSON.stringify(json.output, null, 2));
      if (json.sentWhatsApp) toast.error('Playground must never send WhatsApp');
    } catch (error) {
      toast.error((error as Error).message);
    }
  };

  const instruction = INSTRUCTION_FIELDS.find((field) => field.key === instructionKey) || INSTRUCTION_FIELDS[0];
  const modelOptions = MODEL_OPTIONS.some((option) => option.value === config.model)
    ? MODEL_OPTIONS
    : [...MODEL_OPTIONS, { value: String(config.model || ''), label: String(config.model || 'Custom model') }];

  const tabs: Array<{ id: IntakeTab; label: string }> = [
    { id: 'overview', label: 'Overview' },
    { id: 'instructions', label: 'Instructions' },
    { id: 'categories', label: 'Categories' },
    { id: 'testing', label: 'Testing' },
    { id: 'activity', label: 'Activity' },
  ];

  return (
    <div className="p-4 md:p-6 space-y-4">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
        <div>
          <h2 className="text-2xl font-bold">WhatsApp Intake Specialist</h2>
          <p className="text-sm text-gray-500">RMQ AI worker for prospective-client WhatsApp intake.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className={`badge ${config.enabled ? 'badge-success' : 'badge-ghost'}`}>
            {config.enabled ? 'Production on' : 'Production off'}
          </span>
          <span className="badge badge-outline capitalize">{config.mode || 'disabled'}</span>
          <span className={`badge ${config.test_mode_enabled ? 'badge-warning' : 'badge-ghost'}`}>
            {config.test_mode_enabled ? 'Test mode on' : 'Test mode off'}
          </span>
          <button type="button" className="btn btn-primary btn-sm" disabled={saving} onClick={() => void save()}>
            {saving ? 'Saving…' : 'Save settings'}
          </button>
        </div>
      </div>

      <div className="tabs tabs-boxed bg-base-200 p-1 w-full overflow-x-auto">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            className={`tab flex-1 ${activeTab === tab.id ? 'tab-active' : ''}`}
            onClick={() => setActiveTab(tab.id)}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {activeTab === 'overview' && (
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
              <label className="form-control">
                <span className="label-text mb-1">Service</span>
                <select
                  className="select select-bordered"
                  value={selectedCategory ? String(selectedCategory.id) : ''}
                  onChange={(e) => setSelectedCategoryId(Number(e.target.value))}
                >
                  {filteredCategories.length === 0 && <option value="">No matching services</option>}
                  {filteredCategories.map((category) => (
                    <option key={category.id} value={category.id}>
                      {categoryParentName(category)} · {category.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            {selectedCategory ? (
              <div className="space-y-2">
                <div className="text-sm font-medium">
                  {categoryParentName(selectedCategory)} · {selectedCategory.name}
                </div>
                <textarea
                  className="textarea textarea-bordered w-full min-h-[16rem]"
                  value={categoryDrafts[Number(selectedCategory.id)] || ''}
                  placeholder="AI description, questions, required information"
                  onChange={(e) => setCategoryDrafts((prev) => ({ ...prev, [Number(selectedCategory.id)]: e.target.value }))}
                  onBlur={(e) => void saveCategory(Number(selectedCategory.id), e.target.value)}
                />
              </div>
            ) : (
              <p className="text-sm text-gray-500">Select a service to edit its intake notes.</p>
            )}
          </div>
        </section>
      )}

      {activeTab === 'testing' && (
        <section className="card bg-base-100 shadow-sm border border-base-200">
          <div className="card-body gap-4">
            <div>
              <h3 className="font-semibold">Testing playground</h3>
              <p className="text-sm text-gray-500">Simulate a client message. This never sends WhatsApp.</p>
            </div>
            <textarea
              className="textarea textarea-bordered w-full min-h-28"
              value={playgroundInput}
              onChange={(e) => setPlaygroundInput(e.target.value)}
            />
            <button type="button" className="btn btn-primary w-fit" onClick={() => void runPlayground()}>
              Simulate without sending WhatsApp
            </button>
            {playgroundOutput && <pre className="text-xs bg-base-200 p-3 rounded-lg overflow-auto max-h-80">{playgroundOutput}</pre>}
          </div>
        </section>
      )}

      {activeTab === 'activity' && (
        <div className="grid gap-4 lg:grid-cols-2">
          <section className="card bg-base-100 shadow-sm border border-base-200">
            <div className="card-body gap-3">
              <h3 className="font-semibold">Failed jobs</h3>
              <div className="max-h-80 overflow-auto space-y-2">
                {failedJobs.length === 0 ? (
                  <p className="text-sm text-gray-500">No failed jobs</p>
                ) : failedJobs.map((job) => (
                  <div key={job.id} className="rounded-lg bg-base-200 px-3 py-2 text-xs">
                    {job.last_error || job.status}
                  </div>
                ))}
              </div>
            </div>
          </section>
          <section className="card bg-base-100 shadow-sm border border-base-200">
            <div className="card-body gap-3">
              <h3 className="font-semibold">Activity</h3>
              <div className="max-h-80 overflow-auto space-y-2">
                {audit.length === 0 ? (
                  <p className="text-sm text-gray-500">No activity yet</p>
                ) : audit.map((row) => (
                  <div key={row.id} className="rounded-lg bg-base-200 px-3 py-2 text-xs">
                    {row.action} · {row.model_version} · {row.prompt_version}
                  </div>
                ))}
              </div>
            </div>
          </section>
        </div>
      )}
    </div>
  );
};

export default WhatsAppIntakeManager;
