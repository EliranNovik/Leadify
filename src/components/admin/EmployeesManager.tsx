import React, { useCallback, useMemo, useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { CheckIcon, XMarkIcon } from '@heroicons/react/24/outline';
import GenericCRUDManager from './GenericCRUDManager';
import { supabase } from '../../lib/supabase';
import { buildApiUrl } from '../../lib/api';
import { formatWhatsAppLineDisplay } from '../../lib/whatsappBusinessLine';
import { signInAsEmployeeAndOpenMyWhatsApp } from '../../lib/adminSignInAsEmployee';
import { toast } from 'react-hot-toast';
import { getSalaryEmployeeInitials, salaryAvatarGradientStyle } from '../../lib/employeeSalaries';
import type { AdminCrudEmbedProps } from './FirmsManager';
import LeadTimeReportingScheduleEditor, {
  defaultLeadTimeReportingSchedule,
} from './LeadTimeReportingScheduleEditor';
import {
  normalizeLeadTimeReportingExcludedDates,
  normalizeLeadTimeReportingWeekdays,
} from '../../lib/employeeLeadReporting';
import { getEmployeeRoleDisplayName } from '../../lib/employeeRoles';
import EmployeeWhatsAppNumbersField from './EmployeeWhatsAppNumbersField';

function formatWabaNumber(row: { display_phone_number?: string | null; phone_number_id?: string | null }): string {
  return formatWhatsAppLineDisplay(row.display_phone_number, row.phone_number_id)
    || String(row.display_phone_number || '').trim()
    || String(row.phone_number_id || '').trim();
}

const WabaConnectedMark: React.FC<{ numbers: string[] }> = ({ numbers }) => {
  const [tip, setTip] = useState<{ x: number; y: number } | null>(null);
  const hasNumbers = numbers.length > 0;

  return (
    <>
      <span
        className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-emerald-50 text-emerald-600"
        title={hasNumbers ? undefined : 'WABA number connected'}
        onMouseEnter={(event) => {
          if (!hasNumbers) return;
          const rect = event.currentTarget.getBoundingClientRect();
          setTip({ x: rect.left + rect.width / 2, y: rect.top });
        }}
        onMouseLeave={() => setTip(null)}
      >
        <CheckIcon className="h-5 w-5" strokeWidth={2.75} />
      </span>
      {tip && hasNumbers && typeof document !== 'undefined'
        ? createPortal(
            <div
              className="pointer-events-none fixed z-[90] min-w-[10rem] -translate-x-1/2 -translate-y-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-left shadow-lg"
              style={{ left: tip.x, top: tip.y - 8 }}
            >
              <div className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                {numbers.length > 1 ? 'Connected numbers' : 'Connected number'}
              </div>
              {numbers.map((number) => (
                <div key={number} className="text-sm font-medium text-slate-800">{number}</div>
              ))}
            </div>,
            document.body,
          )
        : null}
    </>
  );
};

const EmployeeTableDisplayName: React.FC<{ value: unknown; record: Record<string, unknown> }> = ({
  value,
  record,
}) => {
  const [imgErr, setImgErr] = useState(false);
  const displayName =
    (typeof value === 'string' && value.trim()) ||
    (typeof record.display_name === 'string' && record.display_name.trim()) ||
    '—';
  const photoUrl =
    (typeof record.photo_url === 'string' && record.photo_url.trim()) ||
    (typeof record.photo === 'string' && record.photo.trim()) ||
    '';
  const showPhoto = Boolean(photoUrl) && !imgErr;
  const employeeId = Number(record.id) || 0;

  return (
    <div className="flex min-w-0 items-center gap-2.5">
      {showPhoto ? (
        <img
          src={photoUrl}
          alt=""
          className="h-9 w-9 shrink-0 rounded-full object-cover ring-2 ring-base-200"
          onError={() => setImgErr(true)}
        />
      ) : (
        <span
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white ring-2 ring-base-200"
          style={salaryAvatarGradientStyle(employeeId, displayName)}
          aria-hidden
        >
          {getSalaryEmployeeInitials(displayName)}
        </span>
      )}
      <span className="truncate font-medium">{displayName}</span>
    </div>
  );
};

const EmployeesManager: React.FC<{ embed?: AdminCrudEmbedProps }> = ({ embed }) => {
  const [departments, setDepartments] = useState<Array<{ value: string; label: string }>>([]);
  const [users, setUsers] = useState<Array<{ value: string; label: string }>>([]);
  const [mainCategories, setMainCategories] = useState<Array<{ value: string; label: string }>>([]);
  const [wabaNumbersByEmployee, setWabaNumbersByEmployee] = useState<Map<number, string[]>>(new Map());
  const [wabaConnectionsLoaded, setWabaConnectionsLoaded] = useState(false);
  const [wabaFilter, setWabaFilter] = useState<'all' | 'connected' | 'not_connected'>('all');
  const [openingEmployeeWhatsAppId, setOpeningEmployeeWhatsAppId] = useState<number | null>(null);

  // Fetch departments and users from the database
  useEffect(() => {
    const fetchDepartments = async () => {
      try {
        const { data, error } = await supabase
          .from('tenant_departement')
          .select('id, name')
          .order('name');

        if (error) {
          console.error('Error fetching departments:', error);
        } else {
          const departmentOptions = data?.map(dept => ({
            value: dept.id.toString(),
            label: dept.name
          })) || [];
          setDepartments(departmentOptions);
        }
      } catch (error) {
        console.error('Error fetching departments:', error);
      }
    };

    const fetchUsers = async () => {
      try {
        const { data, error } = await supabase
          .from('users')
          .select('id, email, first_name, last_name, full_name, is_active, employee_id')
          .order('email');

        if (error) {
          console.error('Error fetching users:', error);
        } else {
          const userOptions = (data || []).map((user) => {
            const nameParts = [user.first_name, user.last_name]
              .map((p) => String(p || '').trim())
              .filter(Boolean);
            const displayName =
              String(user.full_name || '').trim() ||
              nameParts.join(' ') ||
              '';
            const linked =
              user.employee_id != null && String(user.employee_id).trim() !== ''
                ? ` [linked emp #${user.employee_id}]`
                : '';
            const inactive = user.is_active === false ? ' [INACTIVE]' : '';
            return {
              value: String(user.id),
              label: `${user.email || 'No email'}${displayName ? ` (${displayName})` : ''}${linked}${inactive}`,
            };
          });
          // Prefer unlinked users first so recruitment users are easy to pick.
          userOptions.sort((a, b) => {
            const aLinked = a.label.includes('[linked emp');
            const bLinked = b.label.includes('[linked emp');
            if (aLinked !== bLinked) return aLinked ? 1 : -1;
            return a.label.localeCompare(b.label);
          });
          setUsers(userOptions);
        }
      } catch (error) {
        console.error('Error fetching users:', error);
      }
    };

    const fetchMainCategories = async () => {
      try {
        const { data, error } = await supabase
          .from('misc_maincategory')
          .select('id, name')
          .order('name');

        if (error) {
          console.error('Error fetching main categories:', error);
        } else {
          const categoryOptions = data?.map(cat => ({
            value: cat.id.toString(),
            label: cat.name
          })) || [];
          setMainCategories(categoryOptions);
        }
      } catch (error) {
        console.error('Error fetching main categories:', error);
      }
    };

    const fetchWabaConnections = async () => {
      try {
        const { data: sessionData } = await supabase.auth.getSession();
        const token = sessionData.session?.access_token;
        if (!token) {
          setWabaNumbersByEmployee(new Map());
          setWabaConnectionsLoaded(true);
          return;
        }
        const response = await fetch(buildApiUrl('/api/whatsapp/coexistence/connected-employees'), {
          headers: { Authorization: `Bearer ${token}` },
        });
        const body = await response.json().catch(() => ({}));
        const next = new Map<number, string[]>();
        const grouped = body?.numbers_by_employee && typeof body.numbers_by_employee === 'object'
          ? body.numbers_by_employee
          : {};
        for (const [key, rows] of Object.entries(grouped)) {
          const employeeId = Number(key);
          if (!Number.isFinite(employeeId) || employeeId <= 0 || !Array.isArray(rows)) continue;
          const numbers = rows
            .map((row) => formatWabaNumber(row || {}))
            .filter(Boolean);
          if (numbers.length) next.set(employeeId, numbers);
        }
        if (next.size === 0) {
          for (const value of Array.isArray(body?.employee_ids) ? body.employee_ids : []) {
            const employeeId = Number(value);
            if (Number.isFinite(employeeId) && employeeId > 0) next.set(employeeId, []);
          }
        }
        setWabaNumbersByEmployee(next);
        setWabaConnectionsLoaded(true);
      } catch (error) {
        console.error('Error fetching WABA connections:', error);
        setWabaNumbersByEmployee(new Map());
        setWabaConnectionsLoaded(true);
      }
    };

    fetchDepartments();
    fetchUsers();
    fetchMainCategories();
    void fetchWabaConnections();
  }, []);

  const connectedWabaIds = useMemo(
    () => Array.from(wabaNumbersByEmployee.keys()).sort((a, b) => a - b),
    [wabaNumbersByEmployee],
  );

  const applyWabaFilter = useCallback((query: any) => {
    if (!wabaConnectionsLoaded || wabaFilter === 'all') return query;
    if (wabaFilter === 'connected') {
      return query.in('id', connectedWabaIds.length ? connectedWabaIds : [-1]);
    }
    if (!connectedWabaIds.length) return query;
    return query.not('id', 'in', `(${connectedWabaIds.join(',')})`);
  }, [connectedWabaIds, wabaConnectionsLoaded, wabaFilter]);

  const wabaFilterControl = (
    <select
      className="select select-bordered w-44 shrink-0"
      value={wabaFilter}
      onChange={(event) => setWabaFilter(event.target.value as 'all' | 'connected' | 'not_connected')}
      aria-label="Filter by WABA connection"
    >
      <option value="all">All WABA</option>
      <option value="connected">WABA connected</option>
      <option value="not_connected">WABA not connected</option>
    </select>
  );

  const fields = [
    {
      name: 'display_name',
      label: 'Display Name',
      type: 'text' as const,
      required: true,
      placeholder: 'e.g., John Doe',
      formatValue: (value: unknown, record: { [key: string]: unknown }) => (
        <EmployeeTableDisplayName value={value} record={record} />
      ),
    },
    {
      name: 'waba_connected',
      label: 'WABA',
      type: 'boolean' as const,
      required: false,
      hideInAdd: true,
      hideInEdit: true,
      searchable: false,
      formatValue: (_value: unknown, record: { [key: string]: unknown }) => {
        const numbers = wabaNumbersByEmployee.get(Number(record.id));
        return numbers ? (
          <WabaConnectedMark numbers={numbers} />
        ) : (
          <button
            type="button"
            className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-rose-50 text-rose-600 hover:bg-rose-100"
            title="Sign in as this employee and open My WhatsApp"
            disabled={openingEmployeeWhatsAppId === Number(record.id)}
            onClick={(event) => {
              event.stopPropagation();
              const employeeId = Number(record.id);
              if (!Number.isFinite(employeeId) || employeeId <= 0) return;
              setOpeningEmployeeWhatsAppId(employeeId);
              void signInAsEmployeeAndOpenMyWhatsApp(employeeId)
                .catch((error) => {
                  const message = error instanceof Error ? error.message : 'Could not open My WhatsApp for this employee.';
                  toast.error(message);
                  setOpeningEmployeeWhatsAppId(null);
                });
            }}
          >
            {openingEmployeeWhatsAppId === Number(record.id) ? (
              <span className="loading loading-spinner loading-xs text-rose-600" />
            ) : (
              <XMarkIcon className="h-5 w-5" strokeWidth={2.75} />
            )}
          </button>
        );
      },
    },
    {
      name: 'connected_user_id',
      label: 'Connected User',
      type: 'select' as const,
      required: false,
      options: users,
      placeholder: 'Select an existing user to link (optional)',
      hideInTable: true,
      hideInAdd: false,
      hideInEdit: false,
      searchableSelect: true,
    },
    {
      name: 'hire_work_email',
      label: 'Work email (Outlook)',
      type: 'email' as const,
      required: false,
      placeholder: 'e.g., name@lawoffice.org.il',
      hideInTable: true,
      hideInAdd: false,
      hideInEdit: true,
      searchable: false,
    },
    {
      name: 'official_name',
      label: 'Official Name',
      type: 'text' as const,
      required: false,
      placeholder: 'e.g., John Michael Doe'
    },
    {
      name: 'display_name_he',
      label: 'Hebrew Display Name',
      type: 'text' as const,
      required: false,
      placeholder: 'e.g., אלירן נוביק',
      hideInTable: false,
      hideInAdd: false,
      hideInEdit: false,
    },
    {
      name: 'department_id',
      label: 'Department',
      type: 'select' as const,
      required: false,
      options: departments,
      placeholder: 'Select a department',
      foreignKey: {
        table: 'tenant_departement',
        displayField: 'name',
        valueField: 'id'
      }
    },
    {
      name: 'preferred_category',
      label: 'Preferred Categories',
      type: 'select' as const,
      required: false,
      options: mainCategories,
      isMulti: true,
      hideInTable: false,
      hideInAdd: false,
      hideInEdit: false
    },
    {
      name: 'mobile',
      label: 'Mobile',
      type: 'text' as const,
      required: false,
      placeholder: 'e.g., +972-50-123-4567',
      searchable: true,
    },
    {
      name: 'whatsapp_connected_numbers',
      label: 'WhatsApp number',
      type: 'custom' as const,
      required: false,
      hideInTable: true,
      hideInAdd: true,
      hideInEdit: false,
      hideLabel: true,
      readOnly: true,
      customComponent: EmployeeWhatsAppNumbersField,
      prepareValueForSave: () => undefined,
    },
    {
      name: 'employee_mobile',
      label: 'Employee Mobile (WhatsApp)',
      type: 'text' as const,
      required: false,
      placeholder: 'e.g., +972-50-123-4567 — nine-hour alert & internal WhatsApp',
      hideInTable: false,
      hideInAdd: false,
      hideInEdit: false,
      searchable: true,
    },
    {
      name: 'phone',
      label: 'Phone',
      type: 'text' as const,
      required: false,
      placeholder: 'e.g., +972-50-123-4567',
      searchable: true,
    },
    {
      name: 'phone_ext',
      label: 'Phone Ext',
      type: 'text' as const,
      required: false,
      placeholder: 'e.g., 123',
      searchable: false,
    },
    {
      name: 'mobile_ext',
      label: 'Mobile Ext',
      type: 'text' as const,
      required: false,
      placeholder: 'e.g., 456',
      hideInEdit: true, // Hide in edit drawer only
      searchable: false,
    },
    {
      name: 'last_call_from',
      label: 'Last Call',
      type: 'text' as const,
      required: false,
      placeholder: 'e.g., +972-50-123-4567',
      hideInEdit: true, // Hide in edit drawer only
      searchable: false,
    },
    {
      name: 'photo',
      label: 'Photo',
      type: 'text' as const,
      required: false,
      placeholder: 'Base64 encoded photo data',
      hideInTable: true,
      hideInEdit: true, // Hide in edit drawer only
      searchable: false,
    },
    {
      name: 'is_lawyer',
      label: 'Is Lawyer',
      type: 'boolean' as const,
      required: false,
      hideInEdit: true // Hide in edit drawer only
    },
    {
      name: 'is_manager',
      label: 'Is Manager',
      type: 'boolean' as const,
      required: false,
      hideInEdit: true // Hide in edit drawer only
    },
    {
      name: 'is_reports',
      label: 'Can See Reports',
      type: 'boolean' as const,
      required: false,
      hideInEdit: true // Hide in edit drawer only
    },
    {
      name: 'is_router',
      label: 'Is Router',
      type: 'boolean' as const,
      required: false,
      hideInEdit: true // Hide in edit drawer only
    },
    {
      name: 'is_collection',
      label: 'Is Collection Manager',
      type: 'boolean' as const,
      required: false,
      hideInEdit: true // Hide in edit drawer only
    },
    {
      name: 'is_meeting_scheduler',
      label: 'Is Meeting Scheduler',
      type: 'boolean' as const,
      required: false,
      hideInEdit: true // Hide in edit drawer only
    },
    {
      name: 'is_decline_po',
      label: 'Can Decline Price Offers',
      type: 'boolean' as const,
      required: false,
      hideInEdit: true // Hide in edit drawer only
    },
    {
      name: 'works_from_home',
      label: 'Works From Home',
      type: 'boolean' as const,
      required: false,
      hideInEdit: true // Toggle in table only
    },
    {
      name: 'require_clock_in',
      label: 'Must clock in to use CRM',
      type: 'boolean' as const,
      required: false,
      hideInEdit: true, // Toggle in table only
      defaultValue: false,
    },
    {
      name: 'lead_time_reporting_enabled',
      label: 'Lead time reporting',
      type: 'boolean' as const,
      required: false,
      hideInEdit: true, // Toggle in table; schedule edited in drawer
      defaultValue: false,
    },
    {
      name: 'lead_time_reporting_schedule',
      label: 'Lead time fill days',
      type: 'custom' as const,
      required: false,
      hideInTable: true,
      hideInAdd: false,
      hideInEdit: false,
      defaultValue: defaultLeadTimeReportingSchedule(),
      customComponent: LeadTimeReportingScheduleEditor,
      prepareValueForForm: (_value: any, record?: Record<string, any> | null) => ({
        weekdays: normalizeLeadTimeReportingWeekdays(
          record?.lead_time_reporting_weekdays,
        ),
        excluded_dates: normalizeLeadTimeReportingExcludedDates(
          record?.lead_time_reporting_excluded_dates,
        ),
      }),
      prepareValueForSave: (value: any, record?: Partial<Record<string, any>> | null) => {
        if (record) {
          record.lead_time_reporting_weekdays = normalizeLeadTimeReportingWeekdays(
            value?.weekdays,
          );
          record.lead_time_reporting_excluded_dates =
            normalizeLeadTimeReportingExcludedDates(value?.excluded_dates);
        }
        return undefined;
      },
    },
    {
      name: 'lead_time_reporting_weekdays',
      label: 'Lead time weekdays',
      type: 'jsonb' as const,
      required: false,
      hideInTable: true,
      hideInAdd: true,
      hideInEdit: true,
      defaultValue: [0, 1, 2, 3, 4],
      prepareValueForSave: (value: any, record?: Partial<Record<string, any>> | null) =>
        normalizeLeadTimeReportingWeekdays(
          record?.lead_time_reporting_weekdays ?? value,
        ),
    },
    {
      name: 'lead_time_reporting_excluded_dates',
      label: 'Lead time excluded dates',
      type: 'jsonb' as const,
      required: false,
      hideInTable: true,
      hideInAdd: true,
      hideInEdit: true,
      defaultValue: [],
      prepareValueForSave: (value: any, record?: Partial<Record<string, any>> | null) =>
        normalizeLeadTimeReportingExcludedDates(
          record?.lead_time_reporting_excluded_dates ?? value,
        ),
    },
    {
      name: 'bonuses_role_id',
      label: 'Bonuses Role',
      type: 'select' as const,
      required: false,
      searchableSelect: true,
      foreignKey: {
        table: 'employee_roles',
        valueField: 'id',
        displayField: 'name',
      },
    },
    {
      name: 'bonuses_role',
      label: 'Role code',
      type: 'text' as const,
      required: false,
      readOnly: true,
      hideInAdd: true,
      hideInEdit: true,
      hideInTable: true,
      formatValue: (value: unknown) => getEmployeeRoleDisplayName(String(value ?? ''), '-'),
    },
    {
      name: 'date_of_birth',
      label: 'Date of Birth',
      type: 'date' as const,
      required: false,
      hideInTable: true,
    },
    {
      name: 'worker_id',
      label: 'Worker ID',
      type: 'text' as const,
      required: false,
      placeholder: 'e.g., 134',
      hideInTable: false,
      hideInAdd: false,
      hideInEdit: false
    },
    {
      name: 'onecom_code',
      label: 'OneCom Code',
      type: 'number' as const,
      required: false,
      placeholder: 'e.g., 12345',
      hideInTable: false,
      hideInAdd: false,
      hideInEdit: false
    },
  ];

  return (
    <GenericCRUDManager
      tableName="tenants_employee"
      fields={fields}
      title="Employee"
      description="Manage company employees and their roles"
      pageSize={50}
      sortColumn="id"
      searchBarExtra={wabaFilterControl}
      queryModifier={applyWabaFilter}
      queryModifierKey={`${wabaFilter}:${wabaConnectionsLoaded ? connectedWabaIds.join(',') : 'loading'}`}
      listHidden={Boolean(embed)}
      hideTitle={Boolean(embed)}
      hideAddButton={Boolean(embed)}
      externalAddOpen={embed?.addDrawerOpen}
      onExternalAddOpenChange={embed?.onAddDrawerOpenChange}
      onRecordCreated={embed?.onRecordCreated}
      onRecordSaved={embed?.onRecordSaved}
      createDefaults={embed?.createDefaults}
    />
  );
};

export default EmployeesManager;