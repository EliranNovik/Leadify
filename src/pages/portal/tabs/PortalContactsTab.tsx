import React, { useCallback, useEffect, useState } from 'react';
import {
  PencilSquareIcon,
  CheckIcon,
  XMarkIcon,
  ArrowTopRightOnSquareIcon,
  DocumentTextIcon,
  DocumentDuplicateIcon,
  ChevronDownIcon,
} from '@heroicons/react/24/outline';
import toast from 'react-hot-toast';
import { useTranslation } from 'react-i18next';
import {
  portalCreateContact,
  portalUpdateContact,
  type PortalContactPoaRow,
  type PortalContactContractRow,
} from '../../../lib/portalApi';
import { buildPoaUrl } from '../../../lib/poaApi';
import { getFrontendBaseUrl } from '../../../lib/api';

function buildContractUrl(row: PortalContactContractRow): string {
  const path = row.is_legacy ? 'public-legacy-contract' : 'public-contract';
  return `${getFrontendBaseUrl()}/${path}/${encodeURIComponent(row.id)}/${encodeURIComponent(
    row.public_token,
  )}`;
}
import {
  EntityAvatar,
  getPortalTabHeaderCoverImage,
  PortalCard,
  PortalLoading,
  PortalTabFrame,
} from '../components/portalTheme';
import PortalContactAvatar from '../components/PortalContactAvatar';
import PortalTeamContactButtons from '../components/PortalTeamContactButtons';
import { usePortalTabData } from '../context/PortalTabDataContext';

type ContactRow = {
  id: number;
  name: string;
  mobile: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  id_passport: string | null;
  country_id: number | null;
  is_main: boolean;
  portal_profile_image_path: string | null;
};

type Props = {
  sessionContactId?: number;
  onSessionRefresh?: () => void;
  navAction?: string | null;
  onNavActionHandled?: () => void;
  includeAssignedTeam?: boolean;
};

function displayContactValue(value: string | null | undefined): string {
  if (!value?.trim()) return '—';
  return value.replace(/\r?\n+/g, ' ').replace(/\s+/g, ' ').trim();
}

const FIELD_LABEL_KEYS: Record<'email' | 'phone' | 'mobile' | 'address' | 'id_passport', string> = {
  email: 'contacts.fields.email',
  phone: 'contacts.fields.phone',
  mobile: 'contacts.fields.mobile',
  address: 'contacts.fields.address',
  id_passport: 'contacts.fields.idPassport',
};

const CONTACT_FIELDS = ['email', 'phone', 'mobile', 'address', 'id_passport'] as const;

const PortalContactsTab: React.FC<Props> = ({
  sessionContactId,
  onSessionRefresh,
  navAction = null,
  onNavActionHandled,
  includeAssignedTeam = false,
}) => {
  const { t, i18n } = useTranslation();
  const { data, initialLoading, refresh } = usePortalTabData();
  const summary = data?.summary;
  const preferHebrew = i18n.language.toLowerCase().startsWith('he');
  const pickTeamName = (en?: string | null, he?: string | null) => {
    const english = en?.trim() || '';
    const hebrew = he?.trim() || '';
    if (preferHebrew && hebrew && hebrew !== english) return hebrew;
    return english || hebrew;
  };
  const assignedTeam = includeAssignedTeam
    ? [
        {
          role: t('dashboard.team.roles.caseHandler'),
          name: pickTeamName(summary?.handler_name, summary?.handler_name_he),
          photo: summary?.handler_photo_url,
          contact: summary?.handler_contact,
        },
        {
          role: t('dashboard.team.roles.legalAssistant'),
          name: pickTeamName(summary?.retainer_handler_name, summary?.retainer_handler_name_he),
          photo: summary?.retainer_handler_photo_url,
          contact: summary?.retainer_handler_contact,
        },
        {
          role: t('dashboard.team.roles.departmentManager'),
          name: pickTeamName(summary?.department_manager_name, summary?.department_manager_name_he),
          photo: summary?.department_manager_photo_url,
          contact: summary?.department_manager_contact,
        },
      ].filter((person) => person.name && person.name !== '—' && person.name !== 'Not assigned')
    : [];
  const contacts = (data?.contacts?.contacts ?? []) as ContactRow[];
  const poasByContact = data?.poasByContact ?? {};
  const contractsByContact = data?.contractsByContact ?? {};
  const profileUrls = data?.contactProfileSignedUrls ?? {};
  const loading = initialLoading && !data;
  const [editingId, setEditingId] = useState<number | null>(null);
  const [draft, setDraft] = useState<Partial<ContactRow>>({});
  const [saving, setSaving] = useState(false);
  const [expandedPoas, setExpandedPoas] = useState<Record<number, boolean>>({});
  const [creating, setCreating] = useState(false);
  const [newContact, setNewContact] = useState({ name: '', email: '', phone: '', mobile: '' });

  useEffect(() => {
    if (navAction !== 'create') return;
    setCreating(true);
    window.requestAnimationFrame(() => {
      document.getElementById('portal-new-contact')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
    onNavActionHandled?.();
  }, [navAction, onNavActionHandled]);

  const reloadContacts = useCallback(async () => {
    try {
      await refresh('contacts');
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('contacts.loadFailed'));
    }
  }, [refresh, t]);

  const startEdit = (c: ContactRow) => {
    setEditingId(c.id);
    setDraft({ ...c });
  };

  const cancelEdit = () => {
    setEditingId(null);
    setDraft({});
  };

  const saveEdit = async () => {
    if (editingId == null) return;
    setSaving(true);
    try {
      const result = await portalUpdateContact(editingId, {
        name: draft.name,
        mobile: draft.mobile,
        phone: draft.phone,
        email: draft.email,
        address: draft.address,
        id_passport: draft.id_passport,
        country_id: draft.country_id,
      });
      if (!result.ok) throw new Error(result.error || t('contacts.toastUpdateFailed'));
      toast.success(t('contacts.toastUpdated'));
      setEditingId(null);
      await reloadContacts();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('contacts.toastUpdateFailed'));
    } finally {
      setSaving(false);
    }
  };

  const saveNewContact = async () => {
    const name = newContact.name.trim();
    if (!name) {
      toast.error(t('contacts.create.nameRequired'));
      return;
    }
    setSaving(true);
    try {
      const result = await portalCreateContact({
        name,
        email: newContact.email.trim() || null,
        phone: newContact.phone.trim() || null,
        mobile: newContact.mobile.trim() || null,
      });
      if (!result.ok) throw new Error(result.error || t('contacts.create.failed'));
      toast.success(t('contacts.create.saved'));
      setCreating(false);
      setNewContact({ name: '', email: '', phone: '', mobile: '' });
      await reloadContacts();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('contacts.create.failed'));
    } finally {
      setSaving(false);
    }
  };

  const handleProfileUpdated = async (contactId: number, _storagePath: string) => {
    if (sessionContactId === contactId) {
      onSessionRefresh?.();
    }
    await reloadContacts();
  };

  if (loading) return <PortalLoading />;

  return (
    <PortalTabFrame
      title={t('contacts.title')}
      subtitle={t('contacts.subtitle')}
      headerCoverImage={getPortalTabHeaderCoverImage('contacts')}
    >
      {includeAssignedTeam ? (
        <div className="mb-6 space-y-3">
          <h3 className="text-lg font-semibold text-[#16161d]">{t('contacts.assignedTeam')}</h3>
          {assignedTeam.length === 0 ? (
            <p className="text-sm text-[#747684]">{t('contacts.assignedTeamEmpty')}</p>
          ) : (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
              {assignedTeam.map((person) => (
                <PortalCard key={`${person.role}-${person.name}`} className="flex items-center gap-3">
                  <EntityAvatar
                    name={person.name}
                    imageUrl={person.photo}
                    stableKey={`team::${person.name}`}
                    className="h-12 w-12 text-sm"
                  />
                  <div className="min-w-0 flex-1 space-y-2">
                    <p className="text-xs font-medium uppercase tracking-wide text-[#747684]">{person.role}</p>
                    <p className="truncate font-semibold text-[#16161d]">{person.name}</p>
                    {person.contact ? <PortalTeamContactButtons contact={person.contact} /> : null}
                  </div>
                </PortalCard>
              ))}
            </div>
          )}
        </div>
      ) : null}
      {creating ? (
        <div id="portal-new-contact">
        <PortalCard>
          <p className="text-sm font-semibold text-[#16161d]">{t('contacts.create.title')}</p>
          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
            {([
              ['name', 'contacts.create.name'],
              ['email', 'contacts.fields.email'],
              ['phone', 'contacts.fields.phone'],
              ['mobile', 'contacts.fields.mobile'],
            ] as const).map(([field, labelKey]) => (
              <label key={field} className="block text-sm">
                <span className="mb-1 block font-medium text-gray-700">{t(labelKey)}</span>
                <input
                  className="input input-bordered input-sm w-full border-gray-200 bg-white"
                  value={newContact[field]}
                  onChange={(e) => setNewContact((current) => ({ ...current, [field]: e.target.value }))}
                />
              </label>
            ))}
          </div>
          <div className="mt-4 flex gap-2">
            <button type="button" className="btn btn-primary btn-sm" disabled={saving} onClick={() => void saveNewContact()}>
              {t('contacts.create.save')}
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => {
                setCreating(false);
                setNewContact({ name: '', email: '', phone: '', mobile: '' });
              }}
            >
              {t('contacts.create.cancel')}
            </button>
          </div>
        </PortalCard>
        </div>
      ) : null}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
        {contacts.map((c) => {
          const isEditing = editingId === c.id;
          const imageUrl = c.portal_profile_image_path
            ? profileUrls[c.portal_profile_image_path]
            : undefined;
          return (
            <PortalCard key={c.id} padding="p-0" className="overflow-hidden bg-white shadow-[0_2px_14px_rgba(15,23,42,0.05)] border border-gray-100/90">
              <div className="flex items-start justify-between gap-3 px-4 pb-4 pt-4 md:px-5 md:pb-5 md:pt-5">
                <div className="flex items-center gap-3 min-w-0">
                  <PortalContactAvatar
                    contactId={c.id}
                    name={c.name}
                    imageUrl={imageUrl}
                    sizeClass="h-16 w-16 text-lg"
                    onUpdated={(path) => handleProfileUpdated(c.id, path)}
                  />
                  <div className="min-w-0">
                    {isEditing ? (
                      <input
                        className="input input-bordered input-sm w-full max-w-xs"
                        value={draft.name ?? ''}
                        onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))}
                      />
                    ) : (
                      <p className="font-bold text-base-content/90">{c.name}</p>
                    )}
                  </div>
                </div>
                {!isEditing ? (
                  <button
                    type="button"
                    className="btn btn-ghost btn-circle h-11 w-11 min-h-11 shrink-0"
                    onClick={() => startEdit(c)}
                    aria-label={t('contacts.editContactAria')}
                  >
                    <PencilSquareIcon className="h-5 w-5" />
                  </button>
                ) : (
                  <div className="flex gap-1">
                    <button type="button" className="btn btn-primary btn-sm" disabled={saving} onClick={saveEdit}>
                      <CheckIcon className="w-4 h-4" />
                    </button>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={cancelEdit}>
                      <XMarkIcon className="w-4 h-4" />
                    </button>
                  </div>
                )}
              </div>

              <div className="border-t border-gray-200/50 bg-white px-4 py-4 md:px-5 md:py-5">
                <div className="grid grid-cols-2 gap-x-4 gap-y-5 text-sm">
                  {CONTACT_FIELDS.map((field) => (
                    <div key={field} className="min-w-0">
                      <p className="mb-1 text-sm font-semibold text-gray-900">{t(FIELD_LABEL_KEYS[field])}</p>
                      {isEditing ? (
                        <input
                          className="input input-bordered input-sm w-full border-gray-200 bg-white"
                          value={(draft[field] as string) ?? ''}
                          onChange={(e) => setDraft((d) => ({ ...d, [field]: e.target.value }))}
                        />
                      ) : (
                        <p className="truncate text-sm text-gray-500">{displayContactValue(c[field])}</p>
                      )}
                    </div>
                  ))}
                </div>

                {(contractsByContact[c.id]?.length ?? 0) > 0 && (
                  <div className="mt-5 border-t border-gray-200/60 pt-4">
                    <p className="mb-2 flex items-center gap-1.5 text-sm font-semibold text-gray-900">
                      <DocumentDuplicateIcon className="h-4 w-4 text-gray-400" />
                      {t('contacts.contractsSection')}
                    </p>
                    <div className="flex flex-col divide-y divide-gray-100">
                      {contractsByContact[c.id].map((contract) => (
                        <div key={contract.id} className="flex items-center gap-2 py-2 first:pt-0">
                          <span className="min-w-0 flex-1 truncate text-sm text-gray-700">
                            {contract.title || t('contacts.contractTitleFallback')}
                          </span>
                          <span
                            className={`badge badge-sm border-none ${
                              contract.status === 'signed'
                                ? 'bg-blue-50 text-blue-700'
                                : 'bg-gray-100 text-gray-500'
                            }`}
                          >
                            {contract.status === 'signed' ? t('common.status.signed') : t('common.status.pending')}
                          </span>
                          <a
                            className="btn btn-ghost btn-xs gap-1 text-primary"
                            href={buildContractUrl(contract)}
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            <ArrowTopRightOnSquareIcon className="h-3.5 w-3.5" />
                            {contract.status === 'signed' ? t('common.view') : t('contacts.open')}
                          </a>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {(poasByContact[c.id]?.length ?? 0) > 0 && (
                  <div className="mt-5 border-t border-gray-200/60 pt-4">
                    <p className="mb-2 flex items-center gap-1.5 text-sm font-semibold text-gray-900">
                      <DocumentTextIcon className="h-4 w-4 text-gray-400" />
                      {t('contacts.poaSection')}
                    </p>
                    <div className="flex flex-col divide-y divide-gray-100">
                      {(expandedPoas[c.id]
                        ? poasByContact[c.id]
                        : poasByContact[c.id].slice(0, 2)
                      ).map((poa) => (
                        <div key={poa.id} className="flex items-center gap-2 py-2 first:pt-0">
                          <span className="min-w-0 flex-1 truncate text-sm text-gray-700">
                            {poa.type_name || t('contacts.poaTitleFallback')}
                          </span>
                          <span
                            className={`badge badge-sm border-none ${
                              poa.status === 'signed'
                                ? 'bg-blue-50 text-blue-700'
                                : 'bg-gray-100 text-gray-500'
                            }`}
                          >
                            {poa.status === 'signed' ? t('common.status.signed') : t('common.status.pending')}
                          </span>
                          <a
                            className="btn btn-ghost btn-xs gap-1 text-primary"
                            href={buildPoaUrl(poa.secure_token)}
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            <ArrowTopRightOnSquareIcon className="h-3.5 w-3.5" />
                            {poa.status === 'signed' ? t('common.view') : t('contacts.open')}
                          </a>
                        </div>
                      ))}
                      {poasByContact[c.id].length > 2 && (
                        <button
                          type="button"
                          className="btn btn-ghost btn-xs gap-1 self-end text-gray-500 hover:text-gray-700"
                          onClick={() =>
                            setExpandedPoas((prev) => ({ ...prev, [c.id]: !prev[c.id] }))
                          }
                        >
                          <ChevronDownIcon
                            className={`h-3.5 w-3.5 transition-transform ${
                              expandedPoas[c.id] ? 'rotate-180' : ''
                            }`}
                          />
                          {expandedPoas[c.id]
                            ? t('common.showLess')
                            : t('common.showMore', { count: poasByContact[c.id].length - 2 })}
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </PortalCard>
          );
        })}
      </div>
    </PortalTabFrame>
  );
};

export default PortalContactsTab;
