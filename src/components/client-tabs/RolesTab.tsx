import React, { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { ClientTabProps } from '../../types/client';
import { UserGroupIcon, PencilSquareIcon, UserIcon, XMarkIcon, CalendarIcon, UserCircleIcon, AcademicCapIcon, HandRaisedIcon, WrenchScrewdriverIcon, CogIcon, LifebuoyIcon, LockClosedIcon, LockOpenIcon, BriefcaseIcon, BanknotesIcon, MegaphoneIcon, ChevronDownIcon, UserPlusIcon, UserMinusIcon, DocumentTextIcon, FolderOpenIcon, ShieldCheckIcon, BuildingLibraryIcon } from '@heroicons/react/24/outline';
import { EXTRA_HANDLING_ROLES, HANDLING_STAGES, handlingStageById, handlingStageForActiveType, handlingStageForRole, isCitizenshipHandlerStageLead, readHandlingActiveType, rolesForHandlingStage } from '../../lib/handlingRoles';
import { supabase } from '../../lib/supabase';
import toast from 'react-hot-toast';
import { fetchStageActorInfo } from '../../lib/leadStageManager';
import { tryAdvanceClientSignedToHandlerSet } from '../../lib/advanceClientSignedToHandlerSet';
import { ClientTabPageHeader } from './ClientTabPageHeader';
import {
  clientsTabCacheLeadKey,
  readClientsTabCache,
  writeClientsTabCache,
} from '../../lib/clientsTabCache';
import {
  fetchLeadSubEffortContributors,
  type LeadSubEffortContributor,
} from '../../lib/leadSubEfforts';
import {
  addLeadHelperHandler,
  fetchLeadHelperHandlerIds,
  isHelperHandler,
  normalizeHelperHandlerIds,
  removeLeadHelperHandler,
} from '../../lib/leadHelperHandlers';
import {
  addLeadSubmissionManager,
  fetchLeadSubmissionManagerIds,
  isSubmissionManager,
  normalizeSubmissionManagerIds,
  removeLeadSubmissionManager,
} from '../../lib/leadSubmissionManagers';
import { prefetchEmployeePhotos, resolveEmployeePhotoUrl, toEmployeeAvatarSrc } from '../../lib/employeePhotoUrl';

const loadedRoleAvatarUrls = new Set<string>();

const RoleEmployeeAvatar: React.FC<{
  employee: any | null;
  displayName?: string | null;
  size?: 'sm' | 'md' | 'lg';
  onOpenProfile: (employeeId: string | number) => void;
}> = ({ employee, displayName, size = 'md', onOpenProfile }) => {
  const name = employee?.display_name || employee?.official_name || displayName || '';
  const initials = name
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part: string) => part.match(/[\p{L}\p{N}]/u)?.[0] || '')
    .join('')
    .toUpperCase();
  const photoUrl = toEmployeeAvatarSrc(resolveEmployeePhotoUrl(employee?.photo_url, employee?.photo), 96) || '';
  const [failedUrl, setFailedUrl] = useState('');
  const [imageLoaded, setImageLoaded] = useState(() => Boolean(photoUrl && loadedRoleAvatarUrls.has(photoUrl)));
  const usablePhotoUrl = photoUrl && failedUrl !== photoUrl ? photoUrl : '';
  const sizeClasses =
    size === 'sm' ? 'w-8 h-8 text-xs' : size === 'md' ? 'w-12 h-12 text-sm' : 'w-16 h-16 text-base';

  useEffect(() => {
    setImageLoaded(Boolean(photoUrl && loadedRoleAvatarUrls.has(photoUrl)));
    if (failedUrl && failedUrl !== photoUrl) setFailedUrl('');
  }, [failedUrl, photoUrl]);

  if (!initials && !usablePhotoUrl) return null;

  return (
    <div
      className={`${sizeClasses} relative flex flex-shrink-0 cursor-pointer items-center justify-center overflow-hidden rounded-full font-medium text-white transition-opacity hover:opacity-80 ${avatarColorClass(name || displayName || '')}`}
      onClick={() => {
        if (employee?.id) onOpenProfile(employee.id);
      }}
      title={name ? `View ${name}'s profile` : undefined}
    >
      {(!usablePhotoUrl || !imageLoaded) && initials}
      {usablePhotoUrl ? (
        <img
          src={usablePhotoUrl}
          alt=""
          className={`absolute inset-0 h-full w-full object-cover transition-opacity duration-150 ${imageLoaded ? 'opacity-100' : 'opacity-0'}`}
          onLoad={() => {
            loadedRoleAvatarUrls.add(usablePhotoUrl);
            setImageLoaded(true);
          }}
          onError={() => {
            // Remember only this exact failed URL. A refreshed URL can retry.
            setFailedUrl(usablePhotoUrl);
            setImageLoaded(false);
          }}
        />
      ) : null}
    </div>
  );
};

/** Cached light slice for Roles — avoids re-flashing permission gate on remount. */
type RolesTabCacheSlice = {
  isSuperuser?: boolean;
};
/**
 * The one role several employees can hold at once, so it is not one of the single-assignee `roles`.
 *
 * Everything in `roles` is a name in one column, saved by `handleSaveRoles`. This card keeps its own
 * list of employee ids and writes `lead_helper_handlers` instead, so it has to stay out of that
 * array — a role in it with no matching column would have the save write a name into nothing.
 * `ROLE_SECTIONS` still places it, which is what keeps it sitting beside Completion Coordinator.
 */
const HELPER_HANDLER_ROLE_ID = 'helper_handler';
const HELPER_HANDLER_TITLE = 'Helper Handler';
const SUBMISSION_MANAGER_ROLE_ID = 'submission_manager';
const SUBMISSION_MANAGER_TITLE = 'Submission Manager';
/** Pinned at the top of the Submission Manager picker, in this order. */
const SUGGESTED_SUBMISSION_MANAGER_IDS = [61, 92];

const AVATAR_COLOR_CLASSES = [
  'bg-gradient-to-br from-rose-400 to-rose-700',
  'bg-gradient-to-br from-orange-300 to-rose-500',
  'bg-gradient-to-br from-amber-300 to-orange-600',
  'bg-gradient-to-br from-lime-300 to-emerald-600',
  'bg-gradient-to-br from-emerald-300 to-teal-700',
  'bg-gradient-to-br from-teal-300 to-cyan-700',
  'bg-gradient-to-br from-cyan-300 to-sky-700',
  'bg-gradient-to-br from-sky-300 to-blue-700',
  'bg-gradient-to-br from-blue-400 to-indigo-700',
  'bg-gradient-to-br from-indigo-400 to-violet-700',
  'bg-gradient-to-br from-violet-400 to-fuchsia-700',
  'bg-gradient-to-br from-fuchsia-400 to-pink-600',
  'bg-gradient-to-br from-pink-300 to-rose-600',
];

function roleDropdownInitials(name: string): string {
  return name
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part.match(/[\p{L}\p{N}]/u)?.[0] || '')
    .join('')
    .toUpperCase();
}

/** Same person keeps the same color. Different names land on different colors. */
function avatarColorClass(name: string): string {
  let hash = 0;
  for (let i = 0; i < name.length; i += 1) {
    hash = (hash + name.charCodeAt(i) * (i + 3)) % AVATAR_COLOR_CLASSES.length;
  }
  return AVATAR_COLOR_CLASSES[hash];
}

function RoleDropdownPerson({ employee, label }: { employee: any | null; label: string }) {
  const original = resolveEmployeePhotoUrl(employee?.photo_url, employee?.photo);
  const photo = toEmployeeAvatarSrc(original, 64);
  const [failed, setFailed] = useState(false);
  if (label === '---' || label === '--') {
    return <span className="text-sm text-gray-500">{label}</span>;
  }
  const initials = roleDropdownInitials(employee?.display_name || label);
  return (
    <span className="flex min-w-0 items-center gap-2.5">
      <span
        className={`relative flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-full text-[11px] font-semibold text-white ${avatarColorClass(label)}`}
      >
        {initials || '—'}
        {photo && !failed ? (
          <img
            src={photo}
            alt=""
            className="absolute inset-0 h-full w-full object-cover"
            onError={() => setFailed(true)}
          />
        ) : null}
      </span>
      <span className="min-w-0 truncate text-sm">{label}</span>
    </span>
  );
}

/** Handling roles that stay one person per lead. Submission Manager is a list, like Helper Handler. */
const SINGLE_EXTRA_HANDLING_ROLES = EXTRA_HANDLING_ROLES.filter(
  (role) => role.id !== SUBMISSION_MANAGER_ROLE_ID,
);

/** Main sections + role card order in the Roles tab */
const ROLE_SECTIONS: { title: string; roleIds: string[] }[] = [
  { title: 'Sales', roleIds: ['scheduler', 'manager', 'helper', 'expert', 'closer'] },
  {
    title: 'Handlers',
    roleIds: [
      'handler',
      'submission_manager',
      'digital_case_coordinator',
      'document_procurement_coordinator',
      'certification_coordinator',
      'client_support',
      'authorities_coordinator',
      'retainer_handler',
      HELPER_HANDLER_ROLE_ID,
    ],
  },
  { title: 'Finance', roleIds: ['collection_manager'] },
  { title: 'Marketing', roleIds: ['marketing_officer'] },
];

/** Role cards turned off in the UI (read-only; not persisted from this tab) */
const DISABLED_ROLE_IDS = new Set<string>(['collection_manager', 'marketing_officer']);

/**
 * Austrian and German citizenship leads group the handling cards under the three stages.
 * Helper Handler stays after them. Every other category keeps the flat Handlers list.
 */
function handlerRoleGroups(
  roleIds: string[],
  lead: any,
): { key: string; label: string | null; stageId: number | null; roleIds: string[] }[] {
  if (!isCitizenshipHandlerStageLead(lead)) {
    return [{ key: 'all', label: null, stageId: null, roleIds }];
  }
  const staged = new Set<string>();
  const groups = HANDLING_STAGES.map((stage) => {
    const ids = rolesForHandlingStage(stage.id, lead)
      .map((role) => role.id)
      .filter((id) => roleIds.includes(id));
    ids.forEach((id) => staged.add(id));
    return { key: stage.code, label: stage.shortLabel, stageId: stage.id, roleIds: ids };
  }).filter((group) => group.roleIds.length > 0);
  const rest = roleIds.filter((id) => !staged.has(id));
  if (rest.length > 0) groups.push({ key: 'other', label: null, stageId: null, roleIds: rest });
  return groups;
}

/**
 * On new leads each of these roles is held in two places: the column the card writes, and an id
 * column that `resolveAssignee` reads *first* when building the card. Saving one without the other
 * stores the chosen name where nothing will ever display it, so both move together.
 */
const ROLE_COMPANION_ID_FIELD: Record<string, string> = {
  scheduler: 'meeting_scheduler_id',
  manager: 'meeting_manager_id',
  helper: 'meeting_lawyer_id',
  expert: 'expert_id',
  closer: 'closer_id',
  handler: 'case_handler_id',
};

interface Role {
  id: string;
  title: string;
  assignee: string;
  fieldName: string;
  legacyFieldName?: string; // For legacy leads
}

// Will be replaced by real users from DB
const defaultAssignees = ['---'];

const RolesTab: React.FC<ClientTabProps> = ({
  client,
  onClientUpdate,
  allEmployees: allEmployeesProp = [],
  readOnly = false,
}) => {
  const navigate = useNavigate();
  const [allUsers, setAllUsers] = useState<{ full_name: string; role: string }[]>([]);
  // Use employees from prop (loaded in parent) or fallback to local state
  const [allEmployees, setAllEmployees] = useState<any[]>(allEmployeesProp);
  const [allEmployeeOptions, setAllEmployeeOptions] = useState<string[]>([]);

  // Search terms and dropdown visibility for each role
  const [searchTerms, setSearchTerms] = useState<{ [key: string]: string }>({});
  const [showDropdowns, setShowDropdowns] = useState<{ [key: string]: boolean }>({});

  const [subEffortContributors, setSubEffortContributors] = useState<LeadSubEffortContributor[]>([]);
  const [subEffortContributorsLoading, setSubEffortContributorsLoading] = useState(false);

  // Check if this is a legacy lead
  const isLegacyLead = client.lead_type === 'legacy' || client.id.toString().startsWith('legacy_');
  // The row being edited. A master/suffix display number is not this id, so it can never
  // be used to update the connected master (or the other way around).
  const legacyRowId = (() => {
    const raw = String(client?.id ?? '').replace(/^legacy_/i, '').trim();
    if (!/^\d+$/.test(raw)) return null;
    const id = parseInt(raw, 10);
    return Number.isFinite(id) ? id : null;
  })();
  const isUnassignedValue = (value: string | null | undefined): boolean => {
    if (!value) return true;
    const normalized = value.trim().toLowerCase().replace(/[\s_]+/g, ' ');
    return normalized === '' || normalized === '---' || normalized === '--' || normalized === 'not assigned';
  };

  // Helper function to get employee by ID or name (matching CalendarPage logic)
  const getEmployeeById = (employeeIdOrName: string | number | null | undefined) => {
    const employeesToUse = (allEmployeesProp && allEmployeesProp.length > 0) ? allEmployeesProp : allEmployees;

    if (!employeeIdOrName || employeeIdOrName === '---' || employeeIdOrName === '--' || employeeIdOrName === '') {
      return null;
    }

    // First, try to match by ID
    const employeeById = employeesToUse.find((emp: any) => {
      const empId = typeof emp.id === 'bigint' ? Number(emp.id) : emp.id;
      const searchId = typeof employeeIdOrName === 'string' ? parseInt(employeeIdOrName, 10) : employeeIdOrName;

      if (isNaN(Number(searchId))) return false;

      if (empId.toString() === searchId.toString()) return true;
      if (Number(empId) === Number(searchId)) return true;

      return false;
    });

    if (employeeById) {
      return employeeById;
    }

    // If not found by ID, try to match by display name
    if (typeof employeeIdOrName === 'string') {
      const employeeByName = employeesToUse.find((emp: any) => {
        if (!emp.display_name) return false;
        return emp.display_name.trim().toLowerCase() === employeeIdOrName.trim().toLowerCase();
      });

      if (employeeByName) {
        return employeeByName;
      }
    }

    return null;
  };

  // Employee for the person shown on the card (name + avatar + profile click).
  // Prefer the assignee label over the id column: after a save (or a master→sublead
  // display refresh) the name can update while case_handler_id / companion ids lag,
  // which left the previous employee's photo on the card.
  const getEmployeeIdFromRole = (role: Role): string | number | null => {
    const employeesToUse = (allEmployeesProp && allEmployeesProp.length > 0) ? allEmployeesProp : allEmployees;

    if (role.assignee && role.assignee !== '---' && !isUnassignedValue(role.assignee)) {
      const byName = employeesToUse.find((emp: any) => {
        return emp.display_name && emp.display_name.trim().toLowerCase() === role.assignee.trim().toLowerCase();
      });
      if (byName?.id != null) return byName.id;
    }

    if (role.legacyFieldName) {
      const raw = (client as any)[role.legacyFieldName];
      if (raw != null && String(raw).trim() !== '' && String(raw).trim() !== '---') {
        return raw;
      }
    }

    return null;
  };

  const resolveRoleEmployee = (role: Role) => {
    return getEmployeeById(getEmployeeIdFromRole(role)) || getEmployeeById(role.assignee);
  };

  // Update local employees state when prop changes (employees are loaded in parent)
  useEffect(() => {
    if (allEmployeesProp && allEmployeesProp.length > 0) {
      setAllEmployees(allEmployeesProp);
    }
  }, [allEmployeesProp]);

  // Employees with saved sub-effort updates on this lead (Sub Efforts modal)
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      if (!client?.id) {
        setSubEffortContributors([]);
        return;
      }
      setSubEffortContributorsLoading(true);
      try {
        const rows = await fetchLeadSubEffortContributors(supabase, client);
        if (!cancelled) setSubEffortContributors(rows);
      } catch (err) {
        console.error('Failed to load sub-effort contributors:', err);
        if (!cancelled) {
          setSubEffortContributors([]);
          toast.error('Failed to load sub-effort contributors');
        }
      } finally {
        if (!cancelled) setSubEffortContributorsLoading(false);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [client?.id, client?.lead_type]);

  // Helper function to get employee display name from ID
  const getEmployeeDisplayName = useMemo(() => {
    return (employeeId: string | number | null | undefined, employees: any[]) => {
      if (!employeeId || employeeId === '---' || employeeId === null || employeeId === undefined) return '---';

      // If employees array is empty, return placeholder
      if (!employees || employees.length === 0) {
        return 'Loading...';
      }

      // Convert employeeId to number for comparison
      const idAsNumber = typeof employeeId === 'string' ? parseInt(employeeId, 10) : Number(employeeId);

      if (isNaN(idAsNumber)) {
        console.warn('Invalid employee ID:', employeeId);
        return '---';
      }

      // Find employee by ID - try multiple comparison methods for robustness
      const employee = employees.find((emp: any) => {
        if (!emp || !emp.id) return false;

        // Handle bigint type
        const empId = typeof emp.id === 'bigint' ? Number(emp.id) : emp.id;
        const empIdNum = typeof empId === 'string' ? parseInt(empId, 10) : Number(empId);

        if (isNaN(empIdNum)) return false;

        // Try string comparison
        if (String(empId) === String(employeeId)) return true;
        // Try number comparison
        if (empIdNum === idAsNumber) return true;

        return false;
      });

      if (employee && employee.display_name) {
        // Normalize "Not_assigned", "Not assigned", etc. to '---'
        const displayName = employee.display_name;
        if (displayName.toLowerCase() === 'not_assigned' || displayName.toLowerCase() === 'not assigned') {
          return '---';
        }
        return displayName;
      }

      // If not found, log for debugging
      if (employees.length > 0) {
        console.warn(`Employee not found for ID: ${employeeId} (as number: ${idAsNumber})`);
        console.log('Available employee IDs:', employees.map((e: any) => ({ id: e.id, display_name: e.display_name })));
      }

      return '---';
    };
  }, []);

  // Compute roles immediately when both client and employees are available (synchronously)
  const computedRoles = useMemo(() => {
    // Use prop employees if available, otherwise use local state
    const employeesToUse = (allEmployeesProp && allEmployeesProp.length > 0) ? allEmployeesProp : allEmployees;

    // If employees aren't loaded yet, return default roles
    if (!employeesToUse || employeesToUse.length === 0) {
      return [
        { id: 'scheduler', title: 'Scheduler', assignee: '---', fieldName: 'scheduler', legacyFieldName: 'meeting_scheduler_id' },
        { id: 'manager', title: 'Manager', assignee: '---', fieldName: 'manager', legacyFieldName: 'meeting_manager_id' },
        { id: 'helper', title: 'Helper', assignee: '---', fieldName: 'helper', legacyFieldName: 'meeting_lawyer_id' },
        { id: 'expert', title: 'Expert', assignee: '---', fieldName: 'expert', legacyFieldName: 'expert_id' },
        { id: 'closer', title: 'Closer', assignee: '---', fieldName: 'closer', legacyFieldName: 'closer_id' },
        { id: 'handler', title: 'Handler', assignee: '---', fieldName: 'handler', legacyFieldName: 'case_handler_id' },
        ...SINGLE_EXTRA_HANDLING_ROLES.map((role) => ({
          id: role.id,
          title: role.title,
          assignee: '---',
          fieldName: role.column,
          legacyFieldName: role.column,
        })),
        { id: 'retainer_handler', title: 'Completion Coordinator', assignee: '---', fieldName: 'retainer_handler', legacyFieldName: 'retainer_handler_id' },
        { id: 'client_support', title: 'Case Monitoring Coordinator', assignee: '---', fieldName: 'client_support_id', legacyFieldName: 'client_support_id' },
        { id: 'collection_manager', title: 'Collection manager', assignee: '---', fieldName: 'meeting_collection_id', legacyFieldName: 'meeting_collection_id' },
        { id: 'marketing_officer', title: 'Marketing Officer', assignee: '---', fieldName: 'marketing_officer_id', legacyFieldName: 'marketing_officer_id' },
      ];
    }

    const legacyDisplay = (field: string) => {
      const v = (client as any)[field];
      if (v != null && String(v).trim() !== '' && String(v).trim() !== '---' && String(v).toLowerCase() !== 'not assigned') return String(v).trim();
      return null;
    };

    const resolveAssignee = (textValue: unknown, idValue: unknown) => {
      if (idValue != null && String(idValue).trim() !== '') {
        const fromId = getEmployeeDisplayName(idValue, employeesToUse);
        if (fromId && fromId !== '---') return fromId;
      }
      if (textValue == null) return '---';
      const text = String(textValue).trim();
      if (!text || text === '---' || text === '--' || /^not[_\s]?assigned$/i.test(text)) return '---';
      if (/^\d+$/.test(text)) return getEmployeeDisplayName(text, employeesToUse);
      const employee = employeesToUse.find((emp: any) =>
        emp.display_name && emp.display_name.trim().toLowerCase() === text.toLowerCase()
      );
      return employee?.display_name || text;
    };

    return [
      {
        id: 'scheduler',
        title: 'Scheduler',
        assignee: (() => {
          if (isLegacyLead) {
            const fromJoin = legacyDisplay('scheduler');
            if (fromJoin) {
              if (/^\d+$/.test(fromJoin)) {
                return getEmployeeDisplayName(fromJoin, employeesToUse);
              }
              return fromJoin;
            }
            return getEmployeeDisplayName((client as any).meeting_scheduler_id, employeesToUse);
          }
          return resolveAssignee(client.scheduler, (client as any).meeting_scheduler_id);
        })(),
        fieldName: 'scheduler',
        legacyFieldName: 'meeting_scheduler_id'
      },
      {
        id: 'manager',
        title: 'Manager',
        assignee: isLegacyLead
          ? (legacyDisplay('manager') ?? getEmployeeDisplayName((client as any).meeting_manager_id, employeesToUse))
          : resolveAssignee((client as any).manager, (client as any).meeting_manager_id),
        fieldName: 'manager',
        legacyFieldName: 'meeting_manager_id'
      },
      {
        id: 'helper',
        title: 'Helper',
        assignee: isLegacyLead
          ? getEmployeeDisplayName((client as any).meeting_lawyer_id, employeesToUse)
          : resolveAssignee((client as any).helper, (client as any).meeting_lawyer_id),
        fieldName: 'helper',
        legacyFieldName: 'meeting_lawyer_id'
      },
      {
        id: 'expert',
        title: 'Expert',
        assignee: isLegacyLead
          ? (legacyDisplay('expert') ?? getEmployeeDisplayName((client as any).expert_id, employeesToUse))
          : resolveAssignee((client as any).expert, (client as any).expert_id),
        fieldName: 'expert',
        legacyFieldName: 'expert_id'
      },
      {
        id: 'closer',
        title: 'Closer',
        assignee: (() => {
          if (isLegacyLead) {
            return legacyDisplay('closer') ?? getEmployeeDisplayName((client as any).closer_id, employeesToUse);
          }
          return resolveAssignee(client.closer, (client as any).closer_id);
        })(),
        fieldName: 'closer',
        legacyFieldName: 'closer_id'
      },
      {
        id: 'handler',
        title: 'Handler',
        assignee: isLegacyLead
          ? (() => {
            // case_handler_id is the source of truth; the derived `handler` label can
            // briefly (or wrongly) show a newer name while the id — and avatar — lag.
            const handlerDisplayName = getEmployeeDisplayName((client as any).case_handler_id, employeesToUse);
            if (
              handlerDisplayName &&
              handlerDisplayName !== '---' &&
              handlerDisplayName.toLowerCase() !== 'not_assigned' &&
              handlerDisplayName.toLowerCase() !== 'not assigned' &&
              handlerDisplayName !== 'Loading...'
            ) {
              return handlerDisplayName;
            }
            const fromJoin = legacyDisplay('handler');
            if (fromJoin) return fromJoin;
            return '---';
          })()
          : resolveAssignee((client as any).handler, (client as any).case_handler_id),
        fieldName: 'handler',
        legacyFieldName: 'case_handler_id'
      },
      ...SINGLE_EXTRA_HANDLING_ROLES.map((role) => ({
        id: role.id,
        title: role.title,
        assignee: getEmployeeDisplayName((client as any)[role.column], employeesToUse) || '---',
        fieldName: role.column,
        legacyFieldName: role.column,
      })),
      {
        id: 'retainer_handler',
        title: 'Completion Coordinator',
        assignee: isLegacyLead
          ? getEmployeeDisplayName((client as any).retainer_handler_id, employeesToUse)
          : getEmployeeDisplayName((client as any).retainer_handler_id, employeesToUse) || '---',
        fieldName: 'retainer_handler',
        legacyFieldName: 'retainer_handler_id'
      },
      {
        id: 'client_support',
        title: 'Case Monitoring Coordinator',
        // One id column of the same name on both lead tables, so there is nothing to tell apart.
        assignee: getEmployeeDisplayName((client as any).client_support_id, employeesToUse) || '---',
        fieldName: 'client_support_id',
        legacyFieldName: 'client_support_id'
      },
      {
        id: 'collection_manager',
        title: 'Collection manager',
        assignee: getEmployeeDisplayName((client as any).meeting_collection_id, employeesToUse) || '---',
        fieldName: 'meeting_collection_id',
        legacyFieldName: 'meeting_collection_id'
      },
      {
        id: 'marketing_officer',
        title: 'Marketing Officer',
        assignee: getEmployeeDisplayName((client as any).marketing_officer_id, employeesToUse) || '---',
        fieldName: 'marketing_officer_id',
        legacyFieldName: 'marketing_officer_id'
      },
    ];
  }, [client, isLegacyLead, allEmployeesProp, allEmployees, getEmployeeDisplayName]);

  // Sync local allEmployees state with prop when it changes
  useEffect(() => {
    if (allEmployeesProp && allEmployeesProp.length > 0) {
      setAllEmployees(allEmployeesProp);
    }
  }, [allEmployeesProp]);

  // Use computed roles as the source of truth - initialize state with computed roles
  const [roles, setRoles] = useState<Role[]>(computedRoles);
  const [isEditing, setIsEditing] = useState(false);
  const [editingRoleId, setEditingRoleId] = useState<string | null>(null);
  const [originalRoles, setOriginalRoles] = useState<Role[]>(computedRoles);
  const [isRolesLocked, setIsRolesLocked] = useState<boolean>(false);
  const rolesLeadKey = clientsTabCacheLeadKey(client);
  const cachedRolesTabData = readClientsTabCache<RolesTabCacheSlice>(rolesLeadKey, 'roles');
  const [isSuperuser, setIsSuperuser] = useState<boolean>(() => cachedRolesTabData?.isSuperuser ?? false);

  // Helper Handler holds a list rather than one name, so it keeps its own state. See the role id.
  const [helperHandlerIds, setHelperHandlerIds] = useState<number[]>(
    () => normalizeHelperHandlerIds((client as any)?.helper_handler_ids ?? []),
  );
  const [isSavingHelperHandler, setIsSavingHelperHandler] = useState(false);
  /*
   * Adding and removing are separate modes rather than one edit mode, because the card is read far
   * more often than it is changed: at rest it should look like the single-assignee cards, with no
   * search box and no row of delete buttons inviting a mis-click.
   */
  const [helperHandlerMode, setHelperHandlerMode] = useState<'add' | 'remove' | null>(null);

  const [submissionManagerIds, setSubmissionManagerIds] = useState<number[]>(() => {
    const fromList = (client as any)?.submission_manager_ids;
    if (Array.isArray(fromList)) return normalizeSubmissionManagerIds(fromList);
    const single = Number((client as any)?.submission_manager_id);
    return Number.isFinite(single) && single > 0 ? [single] : [];
  });
  const [isSavingSubmissionManager, setIsSavingSubmissionManager] = useState(false);
  const [submissionManagerMode, setSubmissionManagerMode] = useState<'add' | 'remove' | null>(null);

  // Update roles state when computed roles change
  useEffect(() => {
    setRoles(computedRoles);
    setOriginalRoles(computedRoles);
  }, [computedRoles]);

  /*
   * The lead row's `helper_handler_ids` is a trigger-maintained copy, so it is only a head start:
   * it shows the right people straight away, then the table confirms them. Reading the table is what
   * makes the card correct even against a lead loaded from cache or fetched without the column.
   *
   * Only seeds when the column actually came back. Treating an absent column as "nobody" would blank
   * the card on every parent refetch whose select does not list it.
   */
  useEffect(() => {
    let cancelled = false;
    const fromLeadRow = (client as any)?.helper_handler_ids;
    if (Array.isArray(fromLeadRow)) {
      setHelperHandlerIds(normalizeHelperHandlerIds(fromLeadRow));
    }

    fetchLeadHelperHandlerIds(supabase, client?.id)
      .then((ids) => {
        if (!cancelled) setHelperHandlerIds(ids);
      })
      .catch((error) => {
        // The table is missing until the migration runs; the card just stays on the lead row's copy.
        console.error('Error loading helper handlers:', error);
      });

    return () => {
      cancelled = true;
    };
  }, [client?.id]);

  useEffect(() => {
    let cancelled = false;
    const fromList = (client as any)?.submission_manager_ids;
    if (Array.isArray(fromList)) {
      setSubmissionManagerIds(normalizeSubmissionManagerIds(fromList));
    } else {
      const single = Number((client as any)?.submission_manager_id);
      if (Number.isFinite(single) && single > 0) setSubmissionManagerIds([single]);
    }

    fetchLeadSubmissionManagerIds(supabase, client?.id)
      .then((ids) => {
        if (!cancelled) setSubmissionManagerIds(ids);
      })
      .catch((error) => {
        console.error('Error loading submission managers:', error);
      });

    return () => {
      cancelled = true;
    };
  }, [client?.id]);

  /*
   * Losing write access has to close an open mode rather than strand it. The roles lock is not that:
   * helper handlers are deliberately outside it, so a locked lead can still have one added or taken
   * off while the assigned roles stay fixed.
   */
  useEffect(() => {
    if (readOnly) {
      setHelperHandlerMode(null);
      setSubmissionManagerMode(null);
    }
  }, [readOnly]);

  // Update locked status from client data
  useEffect(() => {
    if (isLegacyLead) {
      // For legacy leads, sales_roles_locked is text ('true' or 'false')
      const lockedValue = (client as any).sales_roles_locked;
      setIsRolesLocked(lockedValue === 'true' || lockedValue === true);
    } else {
      // For new leads, sales_roles_locked is boolean
      setIsRolesLocked((client as any).sales_roles_locked === true);
    }
  }, [client, isLegacyLead]);

  // Update employee options when employees are available (from prop or local state)
  useEffect(() => {
    if (allEmployees && allEmployees.length > 0) {
      // Include all employees in all dropdowns, filter out "Not assigned"
      const allEmployeeNames = allEmployees
        .map((emp: any) => emp.display_name)
        .filter(Boolean)
        .filter((name: string) => name.toLowerCase() !== 'not assigned');
      setAllEmployeeOptions(['---', ...allEmployeeNames]);
    } else if (allEmployeesProp && allEmployeesProp.length > 0) {
      // Fallback: use prop if local state is empty
      const allEmployeeNames = allEmployeesProp
        .map((emp: any) => emp.display_name)
        .filter(Boolean)
        .filter((name: string) => name.toLowerCase() !== 'not assigned');
      setAllEmployeeOptions(['---', ...allEmployeeNames]);
    } else {
      // Only fetch if not provided via prop
      const fetchEmployees = async () => {
        const { data, error } = await supabase
          .from('tenants_employee')
          .select('id, display_name, photo_url, photo')
          .order('display_name', { ascending: true });

        if (!error && data) {
          setAllEmployees(data);
          // Include all employees in all dropdowns, filter out "Not assigned"
          const allEmployeeNames = data
            .map((emp: any) => emp.display_name)
            .filter(Boolean)
            .filter((name: string) => name.toLowerCase() !== 'not assigned');
          setAllEmployeeOptions(['---', ...allEmployeeNames]);
        }
      };
      fetchEmployees();
    }
    const people = (allEmployeesProp && allEmployeesProp.length > 0) ? allEmployeesProp : allEmployees;
    prefetchEmployeePhotos(
      (people || []).map((emp: any) => resolveEmployeePhotoUrl(emp?.photo_url, emp?.photo)),
      64,
    );
  }, [allEmployees, allEmployeesProp]);

  // Fetch current user's superuser status
  useEffect(() => {
    const fetchSuperuserStatus = async () => {
      try {
        const { data: { user }, error: authError } = await supabase.auth.getUser();

        if (authError || !user) {
          setIsSuperuser(false);
          return;
        }

        // Try to find user by auth_id first
        let { data: userData, error } = await supabase
          .from('users')
          .select('is_superuser')
          .eq('auth_id', user.id)
          .maybeSingle();

        // If not found by auth_id, try by email
        if (!userData && user.email) {
          const { data: userByEmail, error: emailError } = await supabase
            .from('users')
            .select('is_superuser')
            .eq('email', user.email)
            .maybeSingle();

          userData = userByEmail;
          error = emailError;
        }

        if (!error && userData) {
          // Check if user is superuser (handle boolean, string, or number)
          const superuserStatus = userData.is_superuser === true ||
            userData.is_superuser === 'true' ||
            userData.is_superuser === 1;
          setIsSuperuser(superuserStatus);
          writeClientsTabCache(rolesLeadKey, 'roles', { isSuperuser: superuserStatus });
        } else {
          setIsSuperuser(false);
          writeClientsTabCache(rolesLeadKey, 'roles', { isSuperuser: false });
        }
      } catch (error) {
        console.error('Error fetching superuser status:', error);
        setIsSuperuser(false);
      }
    };

    fetchSuperuserStatus();
  }, [rolesLeadKey]);

  const handleRoleChange = (roleId: string, newAssignee: string) => {
    setRoles(roles.map(role =>
      role.id === roleId ? { ...role, assignee: newAssignee } : role
    ));
    // Clear search term when an option is selected
    setSearchTerms(prev => ({ ...prev, [roleId]: '' }));
    setShowDropdowns(prev => ({ ...prev, [roleId]: false }));
  };

  const handleSearchChange = (roleId: string, value: string) => {
    setSearchTerms(prev => ({ ...prev, [roleId]: value }));
    setShowDropdowns(prev => ({ ...prev, [roleId]: true }));
  };

  const handleShowDropdown = (roleId: string) => {
    setShowDropdowns(prev => ({ ...prev, [roleId]: true }));
  };

  const handleHideDropdown = (roleId: string) => {
    setTimeout(() => {
      setShowDropdowns(prev => ({ ...prev, [roleId]: false }));
    }, 200);
  };

  // Get filtered options for a role based on search term
  const getFilteredOptions = (roleId: string) => {
    const searchTerm = searchTerms[roleId] || '';
    const currentAssignee = roles.find(r => r.id === roleId)?.assignee || '';

    // Filter options based on search term, and exclude "Not assigned"
    let filtered = allEmployeeOptions.filter(opt =>
      opt.toLowerCase() !== 'not assigned'
    );
    if (searchTerm) {
      filtered = filtered.filter(opt =>
        opt.toLowerCase().includes(searchTerm.toLowerCase()) || opt === '---'
      );
    }

    // Always include "---" at the top for unassigning
    const unassignOption = ['---'];
    const otherOptions = filtered.filter(opt => opt !== '---');

    // If there's a current assignee and it's not in the filtered list, add it (but not if it's "Not assigned")
    if (currentAssignee &&
      currentAssignee !== '---' &&
      currentAssignee.toLowerCase() !== 'not assigned' &&
      !otherOptions.includes(currentAssignee)) {
      return [...unassignOption, currentAssignee, ...otherOptions];
    }

    return [...unassignOption, ...otherOptions];
  };

  const handleSaveRoles = async (rolesToSave?: Role[]) => {
    const rolesToUse = rolesToSave ?? roles;
    try {
      // Use the best available employee list (prop takes priority, falls back to local state)
      const employeesToSearch = (allEmployeesProp && allEmployeesProp.length > 0) ? allEmployeesProp : allEmployees;

      // Helper function to convert display name back to employee ID
      const getEmployeeIdFromDisplayName = (displayName: string) => {
        if (displayName === '---' || !displayName || displayName.trim() === '') return null;

        // Try exact match first
        let employee = employeesToSearch.find((emp: any) =>
          emp.display_name && emp.display_name.trim() === displayName.trim()
        );

        // If not found, try case-insensitive match
        if (!employee) {
          employee = employeesToSearch.find((emp: any) =>
            emp.display_name && emp.display_name.trim().toLowerCase() === displayName.trim().toLowerCase()
          );
        }

        if (!employee) {
          console.warn(`Employee not found for display name: "${displayName}"`);
          console.log('Available employees:', employeesToSearch.map((e: any) => e.display_name).filter(Boolean));
          return null;
        }

        // Ensure ID is a number (bigint)
        const employeeId = typeof employee.id === 'string' ? parseInt(employee.id, 10) : Number(employee.id);
        if (isNaN(employeeId)) {
          console.error(`Invalid employee ID for "${displayName}":`, employee.id);
          return null;
        }

        return employeeId;
      };

      // Prepare update object with all role changes
      const updateData: any = {};
      let handlerAssigneeUnresolved: string | null = null;
      rolesToUse.forEach(role => {
        if (DISABLED_ROLE_IDS.has(role.id)) {
          return;
        }
        if (isLegacyLead && role.legacyFieldName) {
          // For legacy leads, convert display name back to employee ID (bigint)
          const employeeId = getEmployeeIdFromDisplayName(role.assignee);
          updateData[role.legacyFieldName] = employeeId;
          console.log(`Legacy role: ${role.legacyFieldName} = ${employeeId} (from "${role.assignee}")`);
        } else {
          // For new leads, check if this role needs ID conversion
          // Roles stored as employee IDs on new leads
          const rolesNeedingIdConversion = [
            'manager',
            'expert',
            'helper',
            'retainer_handler',
            'client_support',
            'collection_manager',
            'marketing_officer',
            ...EXTRA_HANDLING_ROLES.map((role) => role.id),
          ];
          if (rolesNeedingIdConversion.includes(role.id)) {
            // Convert display name to employee ID for these roles
            const employeeId = getEmployeeIdFromDisplayName(role.assignee);
            // Map UI role id → DB column for id-backed fields
            const fieldName =
              role.id === 'retainer_handler' ? 'retainer_handler_id' : role.fieldName;
            updateData[fieldName] = employeeId;
            console.log(`New lead role (ID): ${fieldName} = ${employeeId} (from "${role.assignee}")`);
          } else {
            // For other roles (scheduler, closer, handler), use display name as string
            // Save null when "---" or "Not assigned" is selected, otherwise save the display name
            const assigneeValue = role.assignee;
            const shouldSaveNull = isUnassignedValue(assigneeValue);

            updateData[role.fieldName] = shouldSaveNull ? null : assigneeValue;

            console.log(`New lead role (string): ${role.fieldName} = ${updateData[role.fieldName]}`);
          }

          // Carry the id column the card is read from, or the saved name stays invisible behind a
          // stale one. See ROLE_COMPANION_ID_FIELD.
          const companionField = ROLE_COMPANION_ID_FIELD[role.id];
          if (companionField) {
            const unassigned = isUnassignedValue(role.assignee);
            const companionId = unassigned ? null : getEmployeeIdFromDisplayName(role.assignee);
            updateData[companionField] = companionId;
            console.log(`New lead role companion: ${companionField} = ${companionId}`);

            // The handler drives case assignment, so a name that matches no employee is a mistake
            // worth stopping on rather than storing half of.
            if (role.id === 'handler' && !unassigned && companionId == null) {
              handlerAssigneeUnresolved = role.assignee;
            }
          }
        }
      });

      if (handlerAssigneeUnresolved) {
        toast.error(`Could not resolve employee for handler: "${handlerAssigneeUnresolved}".`);
        return;
      }

      console.log('Update data for save:', updateData);
      console.log('Is legacy lead:', isLegacyLead);
      console.log('Client ID:', client.id);

      let error;
      // Asking for the updated row back is what makes a refused write visible. Without `.select()`
      // supabase-js answers {data: null, error: null} whether the row changed or row-level security
      // quietly matched nothing, so the save used to report success while the roles stayed put.
      let updatedRows: { id: string | number }[] | null = null;
      if (isLegacyLead) {
        // One row only: this sublead or this master, never the lead it is connected to.
        if (legacyRowId == null) {
          toast.error('Could not tell which lead to update. Nothing was saved.');
          return;
        }
        console.log('Updating legacy lead with ID:', legacyRowId);

        const { data, error: legacyError } = await supabase
          .from('leads_lead')
          .update(updateData)
          .eq('id', legacyRowId)
          .select('id');

        console.log('Legacy update result:', { data, error: legacyError });
        updatedRows = data;
        error = legacyError;
      } else {
        // Update new lead in leads table
        console.log('Updating new lead with ID:', client.id);
        const { data, error: newError } = await supabase
          .from('leads')
          .update(updateData)
          .eq('id', client.id)
          .select('id');

        console.log('New lead update result:', { data, error: newError });
        updatedRows = data;
        error = newError;
      }

      if (error) {
        console.error('Update error:', error);
        throw error;
      }

      if (!updatedRows || updatedRows.length === 0) {
        console.error('Role update changed no rows.', {
          table: isLegacyLead ? 'leads_lead' : 'leads',
          clientId: client.id,
          updateData,
        });
        throw new Error(
          'the database accepted the request but changed no row, which usually means your account ' +
            'is not permitted to edit this lead. Nothing was saved.',
        );
      }

      setOriginalRoles([...rolesToUse]);
      setIsEditing(false);
      setEditingRoleId(null);
      // Clear search terms after saving
      setSearchTerms({});
      setShowDropdowns({});

      toast.success('Roles saved successfully');

      await tryAdvanceClientSignedToHandlerSet({
        leadId: client.id,
        isLegacy: isLegacyLead,
      });

      // Refresh client data in parent component
      if (onClientUpdate) {
        await onClientUpdate();
      }
    } catch (error: any) {
      console.error('Error saving roles:', error);
      const errorMessage = error?.message || error?.details || 'Failed to save roles';
      toast.error(`Failed to save roles: ${errorMessage}`);
      console.error('Full error details:', error);
    }
  };

  const handleCancelEdit = () => {
    setRoles([...originalRoles]);
    setIsEditing(false);
    setEditingRoleId(null);
    // Clear search terms when canceling
    setSearchTerms({});
    setShowDropdowns({});
  };

  const handleStartEditing = () => {
    if (isRolesLocked) {
      toast.error('Roles are locked. Please unlock roles first.');
      return;
    }
    setIsEditing(true);
    // Initialize search terms with current assignees
    const initialSearchTerms: { [key: string]: string } = {};
    roles.forEach(role => {
      initialSearchTerms[role.id] = '';
    });
    setSearchTerms(initialSearchTerms);
  };

  const handleStartRowEdit = (roleId: string) => {
    if (isRolesLocked) {
      toast.error('Roles are locked. Please unlock roles first.');
      return;
    }
    setEditingRoleId(roleId);
    setSearchTerms(prev => ({ ...prev, [roleId]: '' }));
    setShowDropdowns(prev => ({ ...prev, [roleId]: true }));
  };

  const handleCancelRowEdit = () => {
    const rid = editingRoleId;
    if (rid) {
      const original = originalRoles.find(r => r.id === rid);
      if (original) {
        setRoles(roles.map(r => r.id === rid ? { ...r, assignee: original.assignee } : r));
      }
      setSearchTerms(prev => ({ ...prev, [rid]: '' }));
      setShowDropdowns(prev => ({ ...prev, [rid]: false }));
    }
    setEditingRoleId(null);
  };

  const handleRoleSelectAndSave = async (roleId: string, option: string) => {
    const newRoles = roles.map(role =>
      role.id === roleId ? { ...role, assignee: option } : role
    );
    setRoles(newRoles);
    setSearchTerms(prev => ({ ...prev, [roleId]: '' }));
    setShowDropdowns(prev => ({ ...prev, [roleId]: false }));
    setEditingRoleId(null);
    await handleSaveRoles(newRoles);
  };

  /** The employees holding the Helper Handler role, in the order the lead row stores them. */
  const helperHandlerAssignees = useMemo(() => {
    return helperHandlerIds.map((employeeId) => {
      const employee = getEmployeeById(employeeId);
      return {
        employeeId,
        employee,
        // An employee row the dropdown never loaded still has to show as something.
        displayName: employee?.display_name || employee?.official_name || `Employee #${employeeId}`,
      };
    });
  }, [helperHandlerIds, allEmployees, allEmployeesProp]);

  /**
   * Who can still be added, narrowed by whatever is typed.
   *
   * Works in employee ids rather than the names the single-assignee dropdowns use, because the role
   * is saved by id and two employees are allowed to share a display name.
   */
  const helperHandlerOptions = useMemo(() => {
    const employeesToUse = (allEmployeesProp && allEmployeesProp.length > 0) ? allEmployeesProp : allEmployees;
    const search = (searchTerms[HELPER_HANDLER_ROLE_ID] || '').trim().toLowerCase();

    return (employeesToUse || [])
      .filter((emp: any) => {
        const name = String(emp?.display_name || '').trim();
        if (!name || /^not[_\s]?assigned$/i.test(name)) return false;
        if (isHelperHandler(helperHandlerIds, emp?.id)) return false;
        return !search || name.toLowerCase().includes(search);
      })
      .slice(0, 50);
  }, [allEmployees, allEmployeesProp, searchTerms, helperHandlerIds]);

  const submissionManagerAssignees = useMemo(() => {
    const employeesToUse = (allEmployeesProp && allEmployeesProp.length > 0) ? allEmployeesProp : allEmployees;
    return submissionManagerIds.map((employeeId) => {
      const employee = (employeesToUse || []).find((emp: any) => Number(emp?.id) === employeeId) ?? null;
      return {
        employeeId,
        employee,
        displayName: employee?.display_name || employee?.official_name || `Employee ${employeeId}`,
      };
    });
  }, [submissionManagerIds, allEmployees, allEmployeesProp]);

  const submissionManagerOptions = useMemo(() => {
    const employeesToUse = (allEmployeesProp && allEmployeesProp.length > 0) ? allEmployeesProp : allEmployees;
    const search = (searchTerms[SUBMISSION_MANAGER_ROLE_ID] || '').trim().toLowerCase();
    return (employeesToUse || [])
      .filter((emp: any) => {
        const name = String(emp?.display_name || '').trim();
        if (!name || /^not[_\s]?assigned$/i.test(name)) return false;
        if (isSubmissionManager(submissionManagerIds, emp?.id)) return false;
        return !search || name.toLowerCase().includes(search);
      })
      .sort((a: any, b: any) => {
        const rank = (emp: any) => {
          const index = SUGGESTED_SUBMISSION_MANAGER_IDS.indexOf(Number(emp?.id));
          return index === -1 ? SUGGESTED_SUBMISSION_MANAGER_IDS.length : index;
        };
        const bySuggestion = rank(a) - rank(b);
        if (bySuggestion !== 0) return bySuggestion;
        return String(a?.display_name || '').localeCompare(String(b?.display_name || ''));
      })
      .slice(0, 50);
  }, [allEmployees, allEmployeesProp, searchTerms, submissionManagerIds]);

  /** Open the add or remove mode from the card's menu, closing the menu and any open row editor. */
  const handleHelperHandlerMode = (mode: 'add' | 'remove' | null) => {
    (document.activeElement as HTMLElement)?.blur();
    // No lock check: the roles lock covers the assigned roles, not who is helping on the case.
    setHelperHandlerMode(mode);
    setSearchTerms(prev => ({ ...prev, [HELPER_HANDLER_ROLE_ID]: '' }));
    setShowDropdowns(prev => ({ ...prev, [HELPER_HANDLER_ROLE_ID]: mode === 'add' }));
    if (mode) setEditingRoleId(null);
  };

  /*
   * Add and remove save straight away, matching the single-assignee cards, which commit on select
   * rather than behind a Save button. Each writes one row, so the list is edited one person at a
   * time and there is no half-saved state to reconcile.
   */
  const handleAddHelperHandler = async (employeeId: unknown) => {
    const id = Number(employeeId);
    if (!Number.isFinite(id) || isHelperHandler(helperHandlerIds, id)) return;

    setIsSavingHelperHandler(true);
    try {
      const actor = await fetchStageActorInfo();
      await addLeadHelperHandler(supabase, {
        clientId: client?.id,
        employeeId: id,
        createdBy: actor?.fullName || null,
      });
      setHelperHandlerIds(normalizeHelperHandlerIds([...helperHandlerIds, id]));
      setSearchTerms(prev => ({ ...prev, [HELPER_HANDLER_ROLE_ID]: '' }));
      toast.success(`${getEmployeeById(id)?.display_name || 'Employee'} added as ${HELPER_HANDLER_TITLE}`);
    } catch (error: any) {
      console.error('Error adding helper handler:', error);
      toast.error(`Failed to add ${HELPER_HANDLER_TITLE}: ${error?.message || 'unknown error'}`);
    } finally {
      setIsSavingHelperHandler(false);
    }
  };

  const handleRemoveHelperHandler = async (employeeId: number) => {
    setIsSavingHelperHandler(true);
    try {
      await removeLeadHelperHandler(supabase, { clientId: client?.id, employeeId });
      const remaining = helperHandlerIds.filter((id) => id !== employeeId);
      setHelperHandlerIds(remaining);
      // Nothing left to remove, so drop back to the resting card rather than an empty remove mode.
      if (remaining.length === 0) setHelperHandlerMode(null);
      toast.success(`${HELPER_HANDLER_TITLE} removed`);
    } catch (error: any) {
      console.error('Error removing helper handler:', error);
      toast.error(`Failed to remove ${HELPER_HANDLER_TITLE}: ${error?.message || 'unknown error'}`);
    } finally {
      setIsSavingHelperHandler(false);
    }
  };

  const handleSubmissionManagerMode = (mode: 'add' | 'remove' | null) => {
    (document.activeElement as HTMLElement)?.blur();
    setSubmissionManagerMode(mode);
    setSearchTerms(prev => ({ ...prev, [SUBMISSION_MANAGER_ROLE_ID]: '' }));
    setShowDropdowns(prev => ({ ...prev, [SUBMISSION_MANAGER_ROLE_ID]: mode === 'add' }));
    if (mode) setEditingRoleId(null);
  };

  const handleAddSubmissionManager = async (employeeId: unknown) => {
    const id = Number(employeeId);
    if (!Number.isFinite(id) || isSubmissionManager(submissionManagerIds, id)) return;

    setIsSavingSubmissionManager(true);
    try {
      const actor = await fetchStageActorInfo();
      await addLeadSubmissionManager(supabase, {
        clientId: client?.id,
        employeeId: id,
        createdBy: actor?.fullName || null,
      });
      setSubmissionManagerIds(normalizeSubmissionManagerIds([...submissionManagerIds, id]));
      setSearchTerms(prev => ({ ...prev, [SUBMISSION_MANAGER_ROLE_ID]: '' }));
      toast.success(`${getEmployeeById(id)?.display_name || 'Employee'} added as ${SUBMISSION_MANAGER_TITLE}`);
      if (onClientUpdate) await onClientUpdate();
    } catch (error: any) {
      console.error('Error adding submission manager:', error);
      toast.error(`Failed to add ${SUBMISSION_MANAGER_TITLE}: ${error?.message || 'unknown error'}`);
    } finally {
      setIsSavingSubmissionManager(false);
    }
  };

  const handleRemoveSubmissionManager = async (employeeId: number) => {
    setIsSavingSubmissionManager(true);
    try {
      await removeLeadSubmissionManager(supabase, { clientId: client?.id, employeeId });
      const remaining = submissionManagerIds.filter((id) => id !== employeeId);
      setSubmissionManagerIds(remaining);
      if (remaining.length === 0) setSubmissionManagerMode(null);
      toast.success(`${SUBMISSION_MANAGER_TITLE} removed`);
      if (onClientUpdate) await onClientUpdate();
    } catch (error: any) {
      console.error('Error removing submission manager:', error);
      toast.error(`Failed to remove ${SUBMISSION_MANAGER_TITLE}: ${error?.message || 'unknown error'}`);
    } finally {
      setIsSavingSubmissionManager(false);
    }
  };

  const handleToggleLock = async () => {
    try {
      const newLockStatus = !isRolesLocked;
      const tableName = isLegacyLead ? 'leads_lead' : 'leads';
      const idField = isLegacyLead ? 'id' : 'id';
      const clientId = isLegacyLead ? legacyRowId : client.id;
      if (isLegacyLead && clientId == null) {
        toast.error('Could not tell which lead to update. Nothing was saved.');
        return;
      }

      const updateData: any = {};

      if (isLegacyLead) {
        // For legacy leads, sales_roles_locked is text
        updateData.sales_roles_locked = newLockStatus ? 'true' : 'false';
      } else {
        // For new leads, sales_roles_locked is boolean
        updateData.sales_roles_locked = newLockStatus;
      }

      const { error } = await supabase
        .from(tableName)
        .update(updateData)
        .eq(idField, clientId);

      if (error) {
        console.error('Error toggling lock:', error);
        throw error;
      }

      setIsRolesLocked(newLockStatus);
      toast.success(newLockStatus ? 'Roles locked' : 'Roles unlocked');

      // If locking, cancel any active editing
      if (newLockStatus && (isEditing || editingRoleId)) {
        handleCancelEdit();
        setEditingRoleId(null);
      }

      // Refresh client data in parent component
      if (onClientUpdate) {
        await onClientUpdate();
      }
    } catch (error: any) {
      console.error('Error toggling roles lock:', error);
      const errorMessage = error?.message || error?.details || 'Failed to toggle lock';
      toast.error(`Failed to toggle lock: ${errorMessage}`);
    }
  };

  const handleSetMeAsCloser = async () => {
    if (isRolesLocked) {
      toast.error('Roles are locked. Please unlock roles first.');
      return;
    }
    try {
      // Get current user's employee info
      const actor = await fetchStageActorInfo();
      const currentEmployeeId = actor.employeeId;

      if (!currentEmployeeId) {
        toast.error('Unable to verify your employee status. Please contact an administrator.');
        return;
      }

      // Find the employee's display name
      const currentEmployee = allEmployees.find((emp: any) => {
        const empId = typeof emp.id === 'string' ? parseInt(emp.id, 10) : Number(emp.id);
        return !isNaN(empId) && empId === currentEmployeeId;
      });

      if (!currentEmployee || !currentEmployee.display_name) {
        toast.error('Employee information not found. Please contact an administrator.');
        return;
      }

      const employeeDisplayName = currentEmployee.display_name;
      let error;

      if (isLegacyLead) {
        // Update legacy lead in leads_lead table with employee ID
        if (legacyRowId == null) {
          toast.error('Could not tell which lead to update. Nothing was saved.');
          return;
        }

        const { error: legacyError } = await supabase
          .from('leads_lead')
          .update({ closer_id: currentEmployeeId })
          .eq('id', legacyRowId);
        error = legacyError;
      } else {
        // Update new lead in leads table with display name (closer is stored as string for new leads)
        const { error: newError } = await supabase
          .from('leads')
          .update({ closer: employeeDisplayName })
          .eq('id', client.id);
        error = newError;
      }

      if (error) {
        console.error('Error setting closer:', error);
        throw error;
      }

      // Update local state
      const updatedRoles = roles.map(role =>
        role.id === 'closer' ? { ...role, assignee: employeeDisplayName } : role
      );
      setRoles(updatedRoles);
      setOriginalRoles(updatedRoles);

      toast.success('You have been set as the closer');

      // Refresh client data in parent component
      if (onClientUpdate) {
        await onClientUpdate();
      }
    } catch (error: any) {
      console.error('Error setting closer:', error);
      const errorMessage = error?.message || error?.details || 'Failed to set closer';
      toast.error(`Failed to set closer: ${errorMessage}`);
    }
  };

  // Function to get the appropriate icon for each role
  const getRoleIcon = (roleId: string) => {
    switch (roleId) {
      case 'scheduler':
        return CalendarIcon;
      case 'manager':
        return UserCircleIcon;
      case 'helper':
        return WrenchScrewdriverIcon;
      case 'expert':
        return AcademicCapIcon;
      case 'closer':
        return HandRaisedIcon;
      case 'handler':
        return CogIcon;
      case 'retainer_handler':
        return BriefcaseIcon;
      case 'submission_manager':
        return DocumentTextIcon;
      case 'digital_case_coordinator':
        return FolderOpenIcon;
      case 'document_procurement_coordinator':
        return DocumentTextIcon;
      case 'certification_coordinator':
        return ShieldCheckIcon;
      case 'authorities_coordinator':
        return BuildingLibraryIcon;
      case 'client_support':
        return LifebuoyIcon;
      case HELPER_HANDLER_ROLE_ID:
        return UserGroupIcon;
      case 'collection_manager':
        return BanknotesIcon;
      case 'marketing_officer':
        return MegaphoneIcon;
      default:
        return UserIcon;
    }
  };

  return (
    <div className="p-1 sm:p-2 md:p-3">
      <div className="mb-3">
        <ClientTabPageHeader
          className="mb-0"
          icon={UserGroupIcon}
          title="Roles"
          subtitle={
            readOnly
              ? 'Team roles and assignments'
              : isRolesLocked
                ? `Roles are locked — only ${HELPER_HANDLER_TITLE} can still be changed`
                : 'Manage team roles and assignments'
          }
          titleExtra={
            !readOnly && isSuperuser ? (
              <button
                type="button"
                className={`inline-flex items-center gap-2 px-3 py-1.5 text-sm font-medium rounded-md transition-colors ${
                  isRolesLocked
                    ? 'bg-red-100 text-red-700 hover:bg-red-200'
                    : 'btn btn-ghost btn-sm h-auto min-h-0'
                }`}
                onClick={handleToggleLock}
                title={isRolesLocked ? 'Unlock roles' : 'Lock roles'}
              >
                {isRolesLocked ? (
                  <>
                    <LockClosedIcon className="w-4 h-4" />
                    Locked
                  </>
                ) : (
                  <>
                    <LockOpenIcon className="w-4 h-4" />
                    Lock Roles
                  </>
                )}
              </button>
            ) : isRolesLocked ? (
              <LockClosedIcon className="w-5 h-5 text-gray-500" />
            ) : undefined
          }
        />
      </div>

      <div className="w-full min-w-0">
        <div className="w-full space-y-10">
          {ROLE_SECTIONS.map((section) => {
            const roleGroups = section.title === 'Handlers'
              ? handlerRoleGroups(section.roleIds, client)
              : [{ key: 'all', label: null as string | null, stageId: null as number | null, roleIds: section.roleIds }];
            const activeStageId = section.title === 'Handlers'
              ? handlingStageForActiveType(readHandlingActiveType(client?.active_handler_type), client)?.id ?? null
              : null;
            return (
            <div key={section.title}>
              <h3 className="text-lg font-semibold text-gray-900 mb-3">
                {section.title}
              </h3>
              <div className="space-y-6">
                {roleGroups.map((group) => (
                  <div key={group.key}>
                    {group.label ? (
                      <p className="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-gray-400">
                        {group.stageId != null ? (
                          <span
                            className={`flex h-7 w-7 items-center justify-center rounded-full text-sm font-semibold ${
                              group.stageId === activeStageId
                                ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-200'
                                : 'bg-gray-100 text-gray-500 dark:bg-white/10 dark:text-gray-300'
                            }`}
                          >
                            {group.stageId}
                          </span>
                        ) : null}
                        {group.label}
                        {group.stageId != null && group.stageId === activeStageId ? (
                          <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-200">
                            Active
                          </span>
                        ) : null}
                      </p>
                    ) : null}
                    <div
                      className={`grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4 ${
                        group.roleIds.length > 1 ? 'info-box-carousel info-box-carousel-free' : ''
                      } ${Object.values(showDropdowns).some(Boolean) ? 'max-md:pb-72' : ''}`}
                    >
                {group.roleIds.map((roleId) => {
                  if (roleId === SUBMISSION_MANAGER_ROLE_ID) {
                    const canEdit = !readOnly && !isRolesLocked;
                    const isAdding = submissionManagerMode === 'add';
                    const isRemoving = submissionManagerMode === 'remove';
                    const showAsSingle = submissionManagerAssignees.length === 1 && !submissionManagerMode;
                    const stageLabel = handlingStageForRole(SUBMISSION_MANAGER_ROLE_ID)?.shortLabel;
                    return (
                      <div
                        key={SUBMISSION_MANAGER_ROLE_ID}
                        className="info-carousel-card rounded-xl border-0 bg-white px-4 py-4 shadow-[0_4px_18px_rgba(20,24,40,0.04)] transition-shadow hover:shadow-[0_8px_24px_rgba(20,24,40,0.08)] dark:bg-base-100 dark:shadow-[0_4px_18px_rgba(0,0,0,0.25)]"
                      >
                        <div className="flex items-start justify-between gap-2 mb-2">
                          <span className="inline-flex flex-col items-start rounded-md bg-base-200 px-2.5 py-1">
                            <span className="inline-flex items-center gap-1.5 text-sm font-medium leading-none text-blue-600 dark:text-blue-400">
                              {SUBMISSION_MANAGER_TITLE}
                              {submissionManagerAssignees.length > 0 && (
                                <span className="text-sm font-semibold text-gray-500">
                                  {submissionManagerAssignees.length}
                                </span>
                              )}
                            </span>
                            {stageLabel && !group.label ? (
                              <span className="mt-1 text-[10px] font-semibold uppercase leading-none tracking-wide text-gray-400 dark:text-gray-500">
                                {stageLabel}
                              </span>
                            ) : null}
                          </span>
                          <div className="flex items-center gap-1 shrink-0">
                            {isSavingSubmissionManager && <span className="loading loading-spinner loading-xs" />}
                            {canEdit && submissionManagerMode && (
                              <button
                                type="button"
                                className="btn btn-ghost btn-sm btn-square h-9 w-9 min-h-0"
                                onClick={() => handleSubmissionManagerMode(null)}
                                title="Done"
                              >
                                <XMarkIcon className="w-5 h-5" />
                              </button>
                            )}
                            {canEdit && (
                              <div className="dropdown dropdown-end">
                                <button
                                  type="button"
                                  className="btn btn-ghost btn-sm btn-square h-9 w-9 min-h-0"
                                  title={`${SUBMISSION_MANAGER_TITLE} options`}
                                >
                                  <ChevronDownIcon className="w-5 h-5" />
                                </button>
                                <ul
                                  tabIndex={0}
                                  className="dropdown-content menu menu-md p-2 shadow bg-base-100 rounded-box w-52 text-base z-[1000]"
                                >
                                  <li>
                                    <button type="button" onClick={() => handleSubmissionManagerMode('add')}>
                                      <UserPlusIcon className="w-6 h-6 text-gray-500 shrink-0" />
                                      Add
                                    </button>
                                  </li>
                                  <li className={submissionManagerAssignees.length === 0 ? 'disabled' : undefined}>
                                    <button
                                      type="button"
                                      onClick={() => handleSubmissionManagerMode('remove')}
                                      disabled={submissionManagerAssignees.length === 0}
                                    >
                                      <UserMinusIcon className="w-6 h-6 text-gray-500 shrink-0" />
                                      Remove
                                    </button>
                                  </li>
                                </ul>
                              </div>
                            )}
                          </div>
                        </div>

                        {submissionManagerAssignees.length === 0 ? (
                          <div className="flex items-center gap-3">
                            <div className="w-12 h-12 rounded-full flex items-center justify-center bg-gray-200 flex-shrink-0">
                              {React.createElement(getRoleIcon(SUBMISSION_MANAGER_ROLE_ID), { className: 'w-6 h-6 text-gray-500' })}
                            </div>
                            <span className="text-base text-gray-500 italic">--</span>
                          </div>
                        ) : showAsSingle ? (
                          <div className="flex items-center gap-3">
                            <RoleEmployeeAvatar
                              employee={submissionManagerAssignees[0].employee}
                              displayName={submissionManagerAssignees[0].displayName}
                              size="md"
                              onOpenProfile={(employeeId) => navigate(`/my-profile/${employeeId}`)}
                            />
                            <span className="flex-1 min-w-0 truncate text-base font-medium text-gray-900">
                              {submissionManagerAssignees[0].displayName}
                            </span>
                          </div>
                        ) : (
                          <div className="space-y-2">
                            {submissionManagerAssignees.map((assignee) => (
                              <div key={assignee.employeeId} className="flex items-center gap-2">
                                <RoleEmployeeAvatar
                                  employee={assignee.employee}
                                  displayName={assignee.displayName}
                                  size="sm"
                                  onOpenProfile={(employeeId) => navigate(`/my-profile/${employeeId}`)}
                                />
                                <span className="flex-1 min-w-0 truncate text-sm font-medium text-gray-900">
                                  {assignee.displayName}
                                </span>
                                {canEdit && isRemoving && (
                                  <button
                                    type="button"
                                    className="btn btn-ghost btn-sm btn-square h-9 w-9 min-h-0 shrink-0 text-error"
                                    onClick={() => handleRemoveSubmissionManager(assignee.employeeId)}
                                    disabled={isSavingSubmissionManager}
                                    title={`Remove ${assignee.displayName}`}
                                  >
                                    <XMarkIcon className="w-6 h-6" />
                                  </button>
                                )}
                              </div>
                            ))}
                          </div>
                        )}

                        {canEdit && isAdding && (
                          <div className="relative mt-3">
                            <input
                              type="text"
                              className="input input-bordered w-full max-w-[280px] min-h-12 text-base"
                              placeholder="Type to add someone..."
                              value={searchTerms[SUBMISSION_MANAGER_ROLE_ID] || ''}
                              onChange={(e) => handleSearchChange(SUBMISSION_MANAGER_ROLE_ID, e.target.value)}
                              onFocus={() => handleShowDropdown(SUBMISSION_MANAGER_ROLE_ID)}
                              onBlur={() => handleHideDropdown(SUBMISSION_MANAGER_ROLE_ID)}
                              autoFocus
                            />
                            {showDropdowns[SUBMISSION_MANAGER_ROLE_ID] && submissionManagerOptions.length > 0 && (
                              <div
                                className="absolute z-50 w-full max-w-[280px] mt-1 bg-white border border-gray-300 rounded-md shadow-lg max-h-60 overflow-y-auto"
                                style={{ top: '100%', left: 0 }}
                              >
                                {submissionManagerOptions.map((emp: any) => (
                                  <div
                                    key={String(emp.id)}
                                    className={`cursor-pointer px-3 py-2 hover:bg-gray-100 ${
                                      SUGGESTED_SUBMISSION_MANAGER_IDS.includes(Number(emp.id)) ? 'bg-amber-50' : ''
                                    }`}
                                    onClick={() => handleAddSubmissionManager(emp.id)}
                                  >
                                    <RoleDropdownPerson employee={emp} label={emp.display_name} />
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  }

                  if (roleId === HELPER_HANDLER_ROLE_ID) {
                    // Outside the roles lock on purpose: a locked lead still needs helpers moved on and off.
                    const canEditHelperHandlers = !readOnly;
                    const isAddingHelperHandler = helperHandlerMode === 'add';
                    const isRemovingHelperHandler = helperHandlerMode === 'remove';
                    /*
                     * One assignee at rest reads as a single-assignee role, so it is drawn as one —
                     * same avatar size and type as the other cards. The compact list only earns its
                     * keep once there is a list, or once the delete buttons need somewhere to sit.
                     */
                    const showAsSingleRole = helperHandlerAssignees.length === 1 && !helperHandlerMode;

                    return (
                      <div
                        key={HELPER_HANDLER_ROLE_ID}
                        className="info-carousel-card rounded-xl border-0 bg-white px-4 py-4 shadow-[0_4px_18px_rgba(20,24,40,0.04)] transition-shadow hover:shadow-[0_8px_24px_rgba(20,24,40,0.08)] dark:bg-base-100 dark:shadow-[0_4px_18px_rgba(0,0,0,0.25)]"
                      >
                        <div className="flex items-start justify-between gap-2 mb-2">
                          <span className="inline-flex items-center gap-1.5 rounded-md bg-base-200 px-2.5 py-1 text-sm font-medium text-blue-600 dark:text-blue-400">
                            {HELPER_HANDLER_TITLE}
                            {helperHandlerAssignees.length > 0 && (
                              <span className="text-sm font-semibold text-gray-500">
                                {helperHandlerAssignees.length}
                              </span>
                            )}
                          </span>
                          <div className="flex items-center gap-1 shrink-0">
                            {isSavingHelperHandler && <span className="loading loading-spinner loading-xs" />}
                            {canEditHelperHandlers && helperHandlerMode && (
                              <button
                                type="button"
                                className="btn btn-ghost btn-sm btn-square h-9 w-9 min-h-0"
                                onClick={() => handleHelperHandlerMode(null)}
                                title="Done"
                              >
                                <XMarkIcon className="w-5 h-5" />
                              </button>
                            )}
                            {canEditHelperHandlers && (
                              <div className="dropdown dropdown-end">
                                <button
                                  type="button"
                                  className="btn btn-ghost btn-sm btn-square h-9 w-9 min-h-0"
                                  title={`${HELPER_HANDLER_TITLE} options`}
                                >
                                  <ChevronDownIcon className="w-5 h-5" />
                                </button>
                                <ul
                                  tabIndex={0}
                                  className="dropdown-content menu menu-md p-2 shadow bg-base-100 rounded-box w-52 text-base z-[1000]"
                                >
                                  <li>
                                    <button type="button" onClick={() => handleHelperHandlerMode('add')}>
                                      <UserPlusIcon className="w-6 h-6 text-gray-500 shrink-0" />
                                      Add
                                    </button>
                                  </li>
                                  <li className={helperHandlerAssignees.length === 0 ? 'disabled' : undefined}>
                                    <button
                                      type="button"
                                      onClick={() => handleHelperHandlerMode('remove')}
                                      disabled={helperHandlerAssignees.length === 0}
                                    >
                                      <UserMinusIcon className="w-6 h-6 text-gray-500 shrink-0" />
                                      Remove
                                    </button>
                                  </li>
                                </ul>
                              </div>
                            )}
                          </div>
                        </div>

                        {helperHandlerAssignees.length === 0 ? (
                          <div className="flex items-center gap-3">
                            <div className="w-12 h-12 rounded-full flex items-center justify-center bg-gray-200 flex-shrink-0">
                              {React.createElement(getRoleIcon(HELPER_HANDLER_ROLE_ID), { className: 'w-6 h-6 text-gray-500' })}
                            </div>
                            <span className="text-base text-gray-500 italic">Unassigned</span>
                          </div>
                        ) : showAsSingleRole ? (
                          <div className="flex items-center gap-3">
                            <RoleEmployeeAvatar
                              employee={helperHandlerAssignees[0].employee}
                              displayName={helperHandlerAssignees[0].displayName}
                              size="md"
                              onOpenProfile={(employeeId) => navigate(`/my-profile/${employeeId}`)}
                            />
                            <span className="flex-1 min-w-0 truncate text-base font-medium text-gray-900">
                              {helperHandlerAssignees[0].displayName}
                            </span>
                          </div>
                        ) : (
                          <div className="space-y-2">
                            {helperHandlerAssignees.map((assignee) => (
                              <div key={assignee.employeeId} className="flex items-center gap-2">
                                <RoleEmployeeAvatar
                                  employee={assignee.employee}
                                  displayName={assignee.displayName}
                                  size="sm"
                                  onOpenProfile={(employeeId) => navigate(`/my-profile/${employeeId}`)}
                                />
                                <span className="flex-1 min-w-0 truncate text-sm font-medium text-gray-900">
                                  {assignee.displayName}
                                </span>
                                {canEditHelperHandlers && isRemovingHelperHandler && (
                                  <button
                                    type="button"
                                    className="btn btn-ghost btn-sm btn-square h-9 w-9 min-h-0 shrink-0 text-error"
                                    onClick={() => handleRemoveHelperHandler(assignee.employeeId)}
                                    disabled={isSavingHelperHandler}
                                    title={`Remove ${assignee.displayName}`}
                                  >
                                    <XMarkIcon className="w-6 h-6" />
                                  </button>
                                )}
                              </div>
                            ))}
                          </div>
                        )}

                        {canEditHelperHandlers && isAddingHelperHandler && (
                          <div className="relative mt-3">
                            <input
                              type="text"
                              className="input input-bordered w-full max-w-[280px] min-h-12 text-base"
                              placeholder="Type to add someone..."
                              value={searchTerms[HELPER_HANDLER_ROLE_ID] || ''}
                              onChange={(e) => handleSearchChange(HELPER_HANDLER_ROLE_ID, e.target.value)}
                              onFocus={() => handleShowDropdown(HELPER_HANDLER_ROLE_ID)}
                              onBlur={() => handleHideDropdown(HELPER_HANDLER_ROLE_ID)}
                              autoFocus
                            />
                            {showDropdowns[HELPER_HANDLER_ROLE_ID] && helperHandlerOptions.length > 0 && (
                              <div
                                className="absolute z-50 w-full max-w-[280px] mt-1 bg-white border border-gray-300 rounded-md shadow-lg max-h-60 overflow-y-auto"
                                style={{ top: '100%', left: 0 }}
                              >
                                {helperHandlerOptions.map((emp: any) => (
                                  <div
                                    key={String(emp.id)}
                                    className="cursor-pointer px-3 py-2 hover:bg-gray-100"
                                    onClick={() => handleAddHelperHandler(emp.id)}
                                  >
                                    <RoleDropdownPerson employee={emp} label={emp.display_name} />
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  }

                  const role = roles.find((r) => r.id === roleId);
                  if (!role) return null;
                  const hasAssignee = role.assignee && role.assignee !== '---';
                  const isEditingRow = editingRoleId === role.id;
                  const roleUiDisabled = DISABLED_ROLE_IDS.has(role.id);
                  const handlingStageLabel =
                    role.id === 'handler' && isCitizenshipHandlerStageLead(client)
                      ? handlingStageById(1)?.shortLabel
                      : handlingStageForRole(role.id)?.shortLabel;

                  return (
                    <div
                      key={role.id}
                      className={`info-carousel-card rounded-xl border-0 bg-white px-4 py-4 shadow-[0_4px_18px_rgba(20,24,40,0.04)] transition-shadow dark:bg-base-100 dark:shadow-[0_4px_18px_rgba(0,0,0,0.25)] ${
                        roleUiDisabled
                          ? 'opacity-45 pointer-events-none select-none'
                          : 'hover:shadow-[0_8px_24px_rgba(20,24,40,0.08)]'
                      }`}
                      aria-disabled={roleUiDisabled}
                      title={roleUiDisabled ? 'This role is temporarily unavailable' : undefined}
                    >
                      <div className="flex items-start justify-between gap-2 mb-2">
                        <span className="inline-flex flex-col items-start rounded-md bg-base-200 px-2.5 py-1">
                          <span className="text-sm font-medium leading-none text-blue-600 dark:text-blue-400">{role.title}</span>
                          {handlingStageLabel && !group.label ? (
                            <span className="mt-1 text-[10px] font-semibold uppercase leading-none tracking-wide text-gray-400 dark:text-gray-500">
                              {handlingStageLabel}
                            </span>
                          ) : null}
                        </span>
                        <div className="flex items-center gap-1 shrink-0">
                          {roleUiDisabled && (
                            <span className="text-[10px] font-semibold uppercase tracking-wide text-gray-500 bg-base-200 px-2 py-0.5 rounded">
                              Unavailable
                            </span>
                          )}
                          {!readOnly && !isRolesLocked && !roleUiDisabled && (
                            isEditingRow ? (
                              <button
                                type="button"
                                className="btn btn-ghost btn-sm btn-square h-9 w-9 min-h-0"
                                onClick={handleCancelRowEdit}
                                title="Cancel"
                              >
                                <XMarkIcon className="w-5 h-5" />
                              </button>
                            ) : (
                              <button
                                type="button"
                                className="btn btn-ghost btn-sm btn-square h-9 w-9 min-h-0"
                                onClick={() => handleStartRowEdit(role.id)}
                                title="Edit"
                              >
                                <PencilSquareIcon className="w-5 h-5" />
                              </button>
                            )
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-3">
                        {hasAssignee ? (
                          <RoleEmployeeAvatar
                            key={`role-avatar-${role.id}-${String(getEmployeeIdFromRole(role) ?? role.assignee)}`}
                            employee={resolveRoleEmployee(role)}
                            displayName={role.assignee}
                            size="md"
                            onOpenProfile={(employeeId) => navigate(`/my-profile/${employeeId}`)}
                          />
                        ) : (
                          <div className="w-12 h-12 rounded-full flex items-center justify-center bg-gray-200 flex-shrink-0">
                            {React.createElement(getRoleIcon(role.id), { className: 'w-6 h-6 text-gray-500' })}
                          </div>
                        )}

                        <div className="flex-1 relative min-w-0">
                          {!readOnly && isEditingRow && !isRolesLocked && !roleUiDisabled ? (
                            <div className="relative">
                              <input
                                type="text"
                                className="input input-bordered w-full max-w-[280px] min-h-12 text-base"
                                placeholder={role.assignee === '---' ? '---' : 'Type to search...'}
                                value={searchTerms[role.id] !== undefined
                                  ? searchTerms[role.id]
                                  : (role.assignee === '---' ? '' : role.assignee)}
                                onChange={(e) => handleSearchChange(role.id, e.target.value)}
                                onFocus={() => handleShowDropdown(role.id)}
                                onBlur={() => handleHideDropdown(role.id)}
                                autoFocus
                              />
                              {showDropdowns[role.id] && getFilteredOptions(role.id).length > 0 && (
                                <div className="absolute z-50 w-full max-w-[280px] mt-1 bg-white border border-gray-300 rounded-md shadow-lg max-h-60 overflow-y-auto" style={{ top: '100%', left: 0 }}>
                                  {getFilteredOptions(role.id).map((option: string, index: number) => (
                                    <div
                                      key={index}
                                      className="cursor-pointer px-3 py-2 hover:bg-gray-100"
                                      onClick={() => handleRoleSelectAndSave(role.id, option)}
                                    >
                                      <RoleDropdownPerson employee={getEmployeeById(option)} label={option} />
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>
                          ) : (
                            <span className={`text-base ${hasAssignee ? 'text-gray-900 font-medium' : 'text-gray-500 italic'}`}>
                              {hasAssignee ? role.assignee : 'Unassigned'}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
                    </div>
                  </div>
                ))}
              </div>
            </div>
            );
          })}

          <div>
            <h3 className="text-lg font-semibold text-gray-900 mb-3">
              Sub efforts by employee
            </h3>
            <div className="rounded-xl border-0 bg-white px-4 py-4 shadow-[0_4px_18px_rgba(20,24,40,0.04)] dark:bg-base-100 dark:shadow-[0_4px_18px_rgba(0,0,0,0.25)]">
              {subEffortContributorsLoading ? (
                <div className="flex items-center justify-center py-8 text-sm text-gray-500">
                  <span className="loading loading-spinner loading-sm mr-2" />
                  Loading sub efforts…
                </div>
              ) : subEffortContributors.length === 0 ? (
                <p className="py-6 text-sm text-gray-500 italic text-center">
                  No employees have updated sub efforts on this lead yet.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="table w-full">
                    <thead>
                      <tr>
                        <th className="bg-transparent">Employee</th>
                        <th className="bg-transparent">Sub efforts</th>
                        <th className="bg-transparent whitespace-nowrap">Effort %</th>
                      </tr>
                    </thead>
                    <tbody>
                      {subEffortContributors.map((row) => {
                        const totalEffortPct = row.efforts.reduce(
                          (sum, effort) => sum + (effort.balancedPercentage ?? 0),
                          0,
                        );
                        const totalEffortLabel = Number.isInteger(totalEffortPct)
                          ? `${totalEffortPct}%`
                          : `${Math.round(totalEffortPct * 10) / 10}%`;
                        return (
                          <tr key={row.employeeName}>
                            <td className="align-middle">
                              <div className="flex items-center gap-3 min-w-0">
                                <RoleEmployeeAvatar
                                  employee={getEmployeeById(row.employeeId) || getEmployeeById(row.employeeName)}
                                  displayName={row.employeeName}
                                  size="md"
                                  onOpenProfile={(employeeId) => navigate(`/my-profile/${employeeId}`)}
                                />
                                <span className="font-medium text-gray-900 truncate">
                                  {row.employeeName}
                                </span>
                              </div>
                            </td>
                            <td className="align-middle">
                              <div className="flex flex-wrap gap-2">
                                {row.efforts.map((effort) => (
                                  <div key={effort.title} className="inline-flex flex-col items-start gap-0.5">
                                    <span className="inline-flex items-center gap-2 rounded-md bg-base-200 px-3 py-1.5 text-sm font-medium text-gray-700">
                                      <span>{effort.title}</span>
                                      {effort.balancedPercentage != null && (
                                        <span className="tabular-nums text-gray-500">
                                          {Number.isInteger(effort.balancedPercentage)
                                            ? `${effort.balancedPercentage}%`
                                            : `${effort.balancedPercentage.toFixed(1)}%`}
                                        </span>
                                      )}
                                    </span>
                                    <span className="px-0.5 text-xs text-gray-500">
                                      {effort.lastUpdatedAt
                                        ? `Updated at ${new Date(effort.lastUpdatedAt).toLocaleDateString()}`
                                        : '—'}
                                    </span>
                                  </div>
                                ))}
                              </div>
                            </td>
                            <td className="align-middle whitespace-nowrap">
                              <span className="text-base font-semibold tabular-nums text-gray-900">
                                {totalEffortLabel}
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

    </div>
  );
};

export default RolesTab; 