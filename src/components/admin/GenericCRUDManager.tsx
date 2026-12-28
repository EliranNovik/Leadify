import React, { useState, useEffect, useRef } from 'react';
import { supabase } from '../../lib/supabase';
import { toast } from 'react-hot-toast';
import { 
  PlusIcon, 
  PencilIcon, 
  TrashIcon, 
  XMarkIcon,
  ChevronLeftIcon,
  ChevronRightIcon
} from '@heroicons/react/24/outline';
import {
  fetchUserIdLinkedToEmployee,
  insertWithNextNumericId,
  syncEmployeeConnectedUser,
} from '../../lib/employeeUserLink';
import { buildApiUrl } from '../../lib/api';
import { applyHireWorkEmail } from '../../lib/recruitmentHireEmail';
import { getEmployeeRoleDisplayName } from '../../lib/employeeRoles';

/** Quote PostgREST `.or()` / filter values so spaces and commas don't break parsing. */
function quotePostgrestFilterValue(value: string): string {
  return `"${String(value).replace(/"/g, '')}"`;
}

/** Escape LIKE wildcards for ilike patterns. */
function escapeIlikePattern(value: string): string {
  return String(value).replace(/\\/g, '\\\\').replace(/[%_]/g, '\\$&');
}

/** Columns that must never be searched with ilike (huge / binary / non-text). */
const NON_SEARCHABLE_COLUMN_NAMES = new Set([
  'photo',
  'photo_url',
  'password',
  'auth_id',
  'user_id',
  'updated_by',
  'created_by',
  'groups',
  'user_permissions',
  'lead_time_reporting_schedule',
  'lead_time_reporting_excluded_dates',
  'lead_time_reporting_weekdays',
  'param_mapping',
  'params',
  'content',
  'body_html',
  'body_text',
  'html',
  'template_html',
]);

interface Field {
  name: string;
  label: string;
  type: 'text' | 'number' | 'email' | 'password' | 'textarea' | 'select' | 'boolean' | 'date' | 'datetime' | 'jsonb' | 'custom';
  required?: boolean;
  options?: { value: string; label: string }[];
  placeholder?: string;
  hideInTable?: boolean;
  hideInAdd?: boolean;
  hideInEdit?: boolean;
  hideLabel?: boolean;
  readOnly?: boolean;
  defaultValue?: any;
  /** When false, exclude from table search. Defaults true for text/email/textarea. */
  searchable?: boolean;
  maxLength?: number; // Maximum length for text fields
  formatValue?: (value: any, record: Record) => React.ReactNode;
  prepareValueForForm?: (value: any, record?: Record | null) => any;
  prepareValueForSave?: (value: any, record?: Partial<Record> | null) => any;
  foreignKey?: {
    table: string;
    displayField: string;
    valueField: string;
    joinTable?: string;
    joinField?: string;
    joinDisplayField?: string;
  };
  searchableSelect?: boolean;
  isMulti?: boolean;
  customComponent?: React.ComponentType<{ value: any; onChange: (value: any) => void; record?: Record | null; readOnly?: boolean }>;
  customProps?: { [key: string]: any }; // Additional props to pass to custom component
}

interface GenericCRUDManagerProps {
  tableName: string;
  fields: Field[];
  title: string;
  description?: string;
  pageSize?: number;
  sortColumn?: string;
  /** When true, list order is ascending (e.g. sort_order low → high). Default false preserves existing behaviour. */
  sortAscending?: boolean;
  hideAddButton?: boolean;
  hideTitle?: boolean;
  refreshKey?: number;
  skipIdAssignment?: boolean; // Skip manual ID assignment for UUID tables
  hideDeleteButton?: boolean; // Hide delete button for non-super users
  /** Most admin tables FK audit columns to auth.users(id). The `users` table uses public.users(id). */
  auditUserIdSource?: 'auth' | 'crm';
  /** PostgreSQL boolean columns use true/false; legacy char columns use 't'/'f'. */
  booleanStorage?: 'native' | 'char';
  /** Optional filter controls rendered beside the search bar */
  filterBar?: React.ReactNode;
  /** Optional content rendered beside the search input (e.g. period totals) */
  searchBarExtra?: React.ReactNode;
  /** Optional control rendered beside the page title (e.g. help button) */
  headerExtra?: React.ReactNode;
  /** Apply extra filters to the list query (e.g. month/year) */
  queryModifier?: (query: any) => any;
  /** Change this value to refetch when queryModifier inputs change */
  queryModifierKey?: unknown;
  /** Called after each successful list fetch (e.g. refresh parent totals). */
  onRecordsLoaded?: () => void;
  /** Hide table/search UI; only show add/edit drawer (controlled by externalAddOpen). */
  listHidden?: boolean;
  /** When true, opens the add drawer (use with listHidden). */
  externalAddOpen?: boolean;
  /** Called when the drawer closes (save, cancel, or overlay). */
  onExternalAddOpenChange?: (open: boolean) => void;
  /** Pre-fill fields when opening the add drawer. */
  createDefaults?: Partial<Record>;
  /** After a successful create while listHidden. */
  onRecordCreated?: (record: Record) => void;
  /** After a successful create or update while listHidden or elevatedDrawer. */
  onRecordSaved?: (record: Record) => void;
  /** Stack edit drawer above host overlays (e.g. connect-contact modal). */
  elevatedDrawer?: boolean;
}

interface Record {
  id: string;
  [key: string]: any;
}

const coerceToAppBoolean = (value: unknown): boolean => {
  if (value === null || value === undefined) return false;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value !== 0;
  const s = String(value).trim().toLowerCase();
  if (s === 'false' || s === 'f' || s === '0' || s === 'no') return false;
  if (s === 'true' || s === 't' || s === '1' || s === 'yes') return true;
  return false;
};

function resolveEditingRecordId(id: unknown): string | null {
  if (id == null || id === '') return null;
  return String(id);
}

function formatSaveConflictError(tableName: string, error: { code?: string; message?: string }): string | null {
  if (error?.code !== '23505') return null;
  const message = String(error.message || '');
  if (tableName === 'firm_contacts' && message.includes('user_email')) {
    return 'A contact with this login email already exists. Search for that contact and edit it instead of creating a duplicate.';
  }
  if (message.includes('user_email')) {
    return 'This login email is already in use.';
  }
  return message || 'A record with these values already exists.';
}

const GenericCRUDManager: React.FC<GenericCRUDManagerProps> = ({
  tableName,
  fields,
  title,
  description,
  pageSize = 50,
  sortColumn = 'created_at',
  sortAscending = false,
  hideAddButton = false,
  hideTitle = false,
  refreshKey = 0,
  skipIdAssignment = false,
  hideDeleteButton = false,
  auditUserIdSource = 'auth',
  booleanStorage = 'char',
  filterBar,
  searchBarExtra,
  headerExtra,
  queryModifier,
  queryModifierKey,
  onRecordsLoaded,
  listHidden = false,
  externalAddOpen = false,
  onExternalAddOpenChange,
  createDefaults,
  onRecordCreated,
  onRecordSaved,
  elevatedDrawer = false,
}) => {
  const [records, setRecords] = useState<Record[]>([]);
  const [loading, setLoading] = useState(true);
  const [editingRecord, setEditingRecord] = useState<Record | null>(null);
  const editingRecordIdRef = useRef<string | null>(null);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);
  const [recordToDelete, setRecordToDelete] = useState<Record | null>(null);
  const [currentPage, setCurrentPage] = useState(1);
  const [totalRecords, setTotalRecords] = useState(0);
  const [searchTerm, setSearchTerm] = useState('');
  const [debouncedSearchTerm, setDebouncedSearchTerm] = useState('');
  const [isActiveFilter, setIsActiveFilter] = useState<string>('all'); // Filter for is_active field
  const [userActiveFilter, setUserActiveFilter] = useState<string>('all'); // Filter for user is_active status (for tenants_employee)
  const [showAllRecords, setShowAllRecords] = useState(true); // Show all records by default
  const [foreignKeyData, setForeignKeyData] = useState<{[key: string]: {[key: string]: string}}>({});
  const [allForeignKeyOptions, setAllForeignKeyOptions] = useState<{[key: string]: {value: string; label: string}[]}>({});
  const [preferredCategoryData, setPreferredCategoryData] = useState<{[employeeId: string]: string[]}>({}); // For employees preferred category
  const [searchTerms, setSearchTerms] = useState<{[key: string]: string}>({});
  const [searchDropdownOpen, setSearchDropdownOpen] = useState<{[key: string]: boolean}>({});
  const [isRefreshing, setIsRefreshing] = useState(false);
  const fetchGenerationRef = useRef(0);
  const hasLoadedOnceRef = useRef(false);

  // Debounce table search so we don't spam PostgREST / FK refetch on every keystroke.
  useEffect(() => {
    const handle = window.setTimeout(() => {
      const next = searchTerm.trim();
      setDebouncedSearchTerm((prev) => {
        if (prev !== next) setCurrentPage(1);
        return next;
      });
    }, 320);
    return () => window.clearTimeout(handle);
  }, [searchTerm]);

  // Fetch records
  const fetchRecords = async () => {
    const fetchGeneration = ++fetchGenerationRef.current;
    const showFullLoader = !hasLoadedOnceRef.current;
    if (showFullLoader) setLoading(true);
    else setIsRefreshing(true);
    try {
      // For tenants_employee table, we need to join with users table to filter by user active status
      // But only if the user_id column exists and userActiveFilter is not 'all'
      const needsUserJoin = tableName === 'tenants_employee' && userActiveFilter !== 'all';
      const hasUserIdField = fields.some(f => f.name === 'user_id');
      
      let query = supabase
        .from(tableName)
        .select(needsUserJoin && hasUserIdField ? '*, users!user_id(is_active)' : '*', { count: 'exact' });

      // Add search functionality if search term exists
      if (debouncedSearchTerm) {
        const term = debouncedSearchTerm;
        const escaped = escapeIlikePattern(term);
        const quotedContains = quotePostgrestFilterValue(`%${escaped}%`);
        const tokens = term
          .split(/\s+/)
          .map((t) => t.trim())
          .filter(Boolean)
          .map(escapeIlikePattern);
        const searchConditions: string[] = [];

        const buildTokenAnd = (column: string) => {
          if (tokens.length <= 1) {
            return `${column}.ilike.${quotedContains}`;
          }
          return `and(${tokens
            .map((t) => `${column}.ilike.${quotePostgrestFilterValue(`%${t}%`)}`)
            .join(',')})`;
        };

        if (tableName === 'tenants_employee') {
          // Reliable employee search: names (multi-token), contacts, worker id, linked user.
          searchConditions.push(buildTokenAnd('display_name'));
          searchConditions.push(buildTokenAnd('official_name'));
          for (const col of ['worker_id', 'mobile', 'employee_mobile', 'phone']) {
            searchConditions.push(`${col}.ilike.${quotedContains}`);
          }

          const userOr = [
            buildTokenAnd('full_name'),
            buildTokenAnd('first_name'),
            buildTokenAnd('last_name'),
            `email.ilike.${quotedContains}`,
          ].join(',');
          const { data: matchingUsers, error: userSearchError } = await supabase
            .from('users')
            .select('employee_id')
            .or(userOr)
            .not('employee_id', 'is', null)
            .limit(100);
          if (userSearchError) {
            console.error('Employee linked-user search failed:', userSearchError);
          } else {
            const ids = Array.from(
              new Set(
                (matchingUsers || [])
                  .map((u: { employee_id?: number | string | null }) => u.employee_id)
                  .filter((id) => id != null && String(id).trim() !== ''),
              ),
            );
            if (ids.length > 0) {
              searchConditions.push(`id.in.(${ids.join(',')})`);
            }
          }
        } else {
          const textFields = fields.filter((f) => {
            if (f.searchable === false) return false;
            if (f.type !== 'text' && f.type !== 'email' && f.type !== 'textarea') return false;
            if (NON_SEARCHABLE_COLUMN_NAMES.has(f.name)) return false;
            // Prefer columns visible in the table (skip giant hideInTable blobs like photo).
            if (f.hideInTable && f.searchable !== true) return false;
            return true;
          });

          for (const field of textFields) {
            searchConditions.push(
              tokens.length > 1 ? buildTokenAnd(field.name) : `${field.name}.ilike.${quotedContains}`,
            );
          }

          // Resolve employee name → ids for FK / employee_id columns (common across admin managers).
          const employeeFkFields = fields.filter((f) => {
            if (f.searchable === false) return false;
            if (f.name === 'employee_id') return true;
            return f.foreignKey?.table === 'tenants_employee';
          });

          if (employeeFkFields.length > 0) {
            const { data: matchingEmployees, error: empSearchError } = await supabase
              .from('tenants_employee')
              .select('id')
              .or([buildTokenAnd('display_name'), buildTokenAnd('official_name')].join(','))
              .limit(100);

            if (empSearchError) {
              console.error('Employee name search failed:', empSearchError);
            } else if (matchingEmployees && matchingEmployees.length > 0) {
              const ids = matchingEmployees
                .map((e: { id: number | string }) => e.id)
                .filter((id) => id != null && id !== '')
                .join(',');
              if (ids) {
                for (const field of employeeFkFields) {
                  searchConditions.push(`${field.name}.in.(${ids})`);
                }
              }
            }
          }

          // Also resolve firm name for firm_id FKs when searching.
          const firmFkFields = fields.filter((f) => f.foreignKey?.table === 'firms' && f.searchable !== false);
          if (firmFkFields.length > 0) {
            const { data: matchingFirms } = await supabase
              .from('firms')
              .select('id')
              .ilike('name', `%${escaped}%`)
              .limit(80);
            if (matchingFirms && matchingFirms.length > 0) {
              const ids = matchingFirms.map((f: { id: number | string }) => f.id).join(',');
              if (ids) {
                for (const field of firmFkFields) {
                  searchConditions.push(`${field.name}.in.(${ids})`);
                }
              }
            }
          }
        }

        if (searchConditions.length > 0) {
          query = query.or(searchConditions.join(','));
        } else {
          // No searchable columns and no FK name hits — force empty result instead of full scan.
          query = query.eq('id', -1);
        }
      }

      // Add is_active filter if the field exists and filter is not 'all'
      const hasIsActiveField = fields.some(f => f.name === 'is_active');
      if (hasIsActiveField && isActiveFilter !== 'all') {
        const isActiveValue = isActiveFilter === 'yes' ? true : false;
        query = query.eq('is_active', isActiveValue);
      }

      // Add user active filter for tenants_employee table (based on connected user's is_active status)
      if (tableName === 'tenants_employee' && userActiveFilter !== 'all' && hasUserIdField) {
        const userActiveValue = userActiveFilter === 'yes' ? true : false;
        query = query.eq('users.is_active', userActiveValue);
      }

      if (queryModifier) {
        query = queryModifier(query);
      }

      // Add pagination only if not showing all records
      if (!showAllRecords) {
        const from = (currentPage - 1) * pageSize;
        const to = from + pageSize - 1;
        query = query.range(from, to);
      }
      
      // Order by the specified sort column (default to created_at, fallback to id)
      const columnToSort = sortColumn || 'id';
      query = query.order(columnToSort, { ascending: sortAscending });

      const { data, error, count } = await query;
      if (fetchGeneration !== fetchGenerationRef.current) return;

      if (error) {
        console.error(`Error fetching ${tableName}:`, error);
        toast.error(`Failed to load ${title}`);
      } else {
        // Normalize boolean fields for the UI (char 't'/'f' or native true/false)
        const transformedData = (data || []).map((record: any) => {
          const transformedRecord: any = { ...record };
          fields.forEach(field => {
            if (field.type === 'boolean' && record[field.name] !== null && record[field.name] !== undefined) {
              transformedRecord[field.name] = booleanStorage === 'native'
                ? coerceToAppBoolean(record[field.name])
                : record[field.name] === 't' || record[field.name] === true;
            }
          });
          return transformedRecord;
        });
        
        setRecords(transformedData);
        setTotalRecords(count || 0);
        hasLoadedOnceRef.current = true;
        
        // Fetch foreign key data
        await fetchForeignKeyData(transformedData);
        if (fetchGeneration !== fetchGenerationRef.current) return;
        
        // Fetch preferred category data for employees table
        if (tableName === 'tenants_employee' && fields.some(f => f.name === 'preferred_category')) {
          await fetchPreferredCategoryData(transformedData);
          if (fetchGeneration !== fetchGenerationRef.current) return;
        }

        if (tableName === 'firms' && fields.some((f) => f.name === 'firm_type_ids')) {
          await enrichFirmTypesForRecords(transformedData);
          if (fetchGeneration !== fetchGenerationRef.current) return;
          setRecords([...transformedData]);
        }

        onRecordsLoaded?.();
      }
    } catch (error) {
      if (fetchGeneration !== fetchGenerationRef.current) return;
      console.error(`Error fetching ${tableName}:`, error);
      toast.error(`Failed to load ${title}`);
    } finally {
      if (fetchGeneration === fetchGenerationRef.current) {
        setLoading(false);
        setIsRefreshing(false);
      }
    }
  };

  // Fetch foreign key data for display
  const fetchForeignKeyData = async (records: Record[]) => {
    const foreignKeyFields = fields.filter(f => f.foreignKey);
    const fkData: {[key: string]: {[key: string]: any}} = {};

    console.log(`🔍 Fetching foreign key data for ${foreignKeyFields.length} fields`);

    for (const field of foreignKeyFields) {
      if (!field.foreignKey) continue;
      
      const { table, valueField, displayField, joinTable, joinField, joinDisplayField } = field.foreignKey;
      const uniqueIds = [...new Set(records.map(r => r[field.name]).filter(id => id))];
      
      console.log(`🔍 Field ${field.name}: ${uniqueIds.length} unique IDs for table ${table}`);
      
      if (uniqueIds.length > 0) {
        try {
          // Process in batches to avoid URL length limits and improve performance
          const batchSize = 50; // Process 50 IDs at a time
          const batches = [];
          for (let i = 0; i < uniqueIds.length; i += batchSize) {
            batches.push(uniqueIds.slice(i, i + batchSize));
          }
          
          fkData[field.name] = {};
          console.log(`🔍 Processing ${batches.length} batches for ${field.name}`);
          
          for (const batch of batches) {
            try {
              // Special handling for users table to avoid RLS issues
              let data, error;
              
              if (table === 'users') {
                // Check if the batch contains valid UUIDs for users table
                const isValidUUID = (str: string) => {
                  const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
                  return uuidRegex.test(str);
                };
                
                // Filter out non-UUID values for users table
                const validUUIDs = batch.filter(id => isValidUUID(id.toString()));
                
                if (validUUIDs.length === 0) {
                  console.log(`⚠️ Skipping users table lookup - no valid UUIDs in batch:`, batch);
                  continue; // Skip this batch
                }
                
                if (validUUIDs.length !== batch.length) {
                  console.log(`⚠️ Filtering batch for users table - ${batch.length - validUUIDs.length} non-UUID values removed:`, batch);
                }
                
                // Add additional fields that might be needed for display
                const result = await supabase
                  .from(table)
                  .select(`${valueField}, ${displayField}, first_name, last_name, is_active`)
                  .in(valueField, validUUIDs);
                data = result.data;
                error = result.error;
              } else if (table === 'misc_category' && joinTable && joinField && joinDisplayField) {
                // Special handling for categories to join with main category
                // Use reverse foreign key: misc_maincategory!parent_id means join misc_maincategory where parent_id matches misc_maincategory.id
                console.log('📋 Fetching category batch with join:', `${joinTable}!${joinField}`);
                const result = await supabase
                  .from(table)
                  .select(`${valueField}, ${displayField}, ${joinField}, ${joinTable}!${joinField}(${joinDisplayField})`)
                  .in(valueField, batch);
                data = result.data;
                error = result.error;
                console.log('📋 Category batch result:', result);
              } else {
                const result = await supabase
                  .from(table)
                  .select(`${valueField}, ${displayField}`)
                  .in(valueField, batch);
                data = result.data;
                error = result.error;
              }
              
              if (error) {
                console.error(`❌ Error fetching foreign key data for ${field.name} batch:`, error);
                console.error(`❌ Batch IDs:`, batch);
                continue; // Skip this batch but continue with others
              }
              
              if (data) {
                console.log(`✅ Fetched ${data.length} records for ${field.name} batch`);
                data.forEach((item: any) => {
                  const key = String(item[valueField]);
                  let value = item[displayField] as string;
                  
                  // For users table, create a better display value
                  if (table === 'users' && item.first_name && item.last_name) {
                    value = `${item.first_name} ${item.last_name} (${item.email})`;
                  } else if (table === 'users' && item.email) {
                    value = item.email;
                  }
                  // Note: For misc_category with joinTable, we don't append main category here
                  // because it will be added via joinLabel in the display logic
                  
                  if (joinTable && item[joinTable]) {
                    const joinValue = item[joinTable];
                    fkData[field.name][key] = {
                      label: value,
                      joinLabel: joinValue[joinDisplayField as string] || ''
                    };
                    return;
                  }
                  
                  (fkData[field.name] as { [key: string]: any })[key] = value;
                });
              }
            } catch (batchError) {
              console.error(`❌ Error fetching foreign key data for ${field.name} batch:`, batchError);
              console.error(`❌ Batch IDs:`, batch);
              // Continue with next batch
            }
          }
        } catch (error) {
          console.error(`❌ Error fetching foreign key data for ${field.name}:`, error);
        }
      }
    }
    
    console.log(`🔍 Final foreign key data:`, fkData);
    setForeignKeyData(fkData);
  };

  // Fetch all options for foreign key fields (used for dropdowns)
  const fetchAllForeignKeyOptions = async () => {
    const foreignKeyFields = fields.filter(f => f.foreignKey);
    const options: {[key: string]: {value: string; label: string}[]} = {};

    for (const field of foreignKeyFields) {
      if (!field.foreignKey) continue;
      
      const { table, valueField, displayField, joinTable, joinField, joinDisplayField } = field.foreignKey;
      
      try {
        let result;
        
        // Special handling for categories to join with main category
        if (table === 'misc_category' && joinTable && joinField && joinDisplayField) {
          // Use reverse foreign key: misc_maincategory!parent_id means join misc_maincategory where parent_id matches misc_maincategory.id
          const selectQuery = `${valueField}, ${displayField}, ${joinField}, ${joinTable}!${joinField}(${joinDisplayField})`;
          console.log('📋 Fetching categories with select:', selectQuery);
          result = await supabase
            .from(table)
            .select(selectQuery);
          console.log('📋 Category fetch result:', result);
        } else {
          console.log(`🔍 Fetching options for ${field.name} from table ${table}, fields: ${valueField}, ${displayField}`);
          
          // Try to get current user for debugging
          const { data: { user } } = await supabase.auth.getUser();
          console.log(`👤 Current user for ${field.name} query:`, user?.email || 'Not authenticated');
          
          // Build the query - try without order first to see if that's the issue
          let query = supabase
            .from(table)
            .select(`${valueField}, ${displayField}`);
          
          // Order by display field if it exists, otherwise by value field
          if (displayField) {
            query = query.order(displayField, { ascending: true, nullsFirst: false });
          } else {
            query = query.order(valueField, { ascending: true });
          }
          
          result = await query;
          
          console.log(`📊 Query result for ${field.name}:`, { 
            data: result.data, 
            dataLength: result.data?.length,
            error: result.error,
            table: table,
            status: result.status,
            statusText: result.statusText
          });
          
          // If we got a 200 status but empty data, it's likely RLS blocking
          if (result.status === 200 && (!result.data || result.data.length === 0) && !result.error) {
            console.warn(`⚠️ Query succeeded but returned no data for ${field.name}. This might indicate an RLS policy is blocking access to table ${table}.`);
            console.warn(`💡 Check your Supabase RLS policies for table ${table} to ensure authenticated users can SELECT from it.`);
            console.warn(`💡 You can test the query directly in Supabase SQL editor: SELECT ${valueField}, ${displayField} FROM ${table} ORDER BY ${displayField || valueField};`);
            
            // Try a simpler query without ordering to see if that helps
            console.log(`🔄 Retrying ${field.name} query without ordering...`);
            const simpleResult = await supabase
              .from(table)
              .select(`${valueField}, ${displayField}`)
              .limit(10);
            console.log(`📊 Simple query result:`, simpleResult);
            
            if (simpleResult.data && simpleResult.data.length > 0) {
              console.log(`✅ Simple query worked! Using that result.`);
              result = simpleResult;
            }
          }
        }
        
        if (result.error) {
          console.error(`❌ Error fetching options for ${field.name} from table ${table}:`, result.error);
          console.error(`❌ Error details:`, JSON.stringify(result.error, null, 2));
          continue;
        }
        
        if (result.data && Array.isArray(result.data)) {
          if (result.data.length > 0) {
            console.log(`📊 Sample data for ${field.name}:`, result.data[0]);
            // Filter out items with null/undefined values and map to options
            const validItems = result.data.filter((item: any) => {
              const hasValue = item[valueField] !== null && item[valueField] !== undefined;
              const hasDisplay = item[displayField] !== null && item[displayField] !== undefined;
              return hasValue && (hasDisplay || hasValue); // Need at least value, prefer display
            });
            
            if (validItems.length > 0) {
              options[field.name] = validItems.map((item: any) => {
                let label = item[displayField] || `Item ${item[valueField]}` || String(item[valueField]);
                
                // Format category display to show subcategory (main category)
                if (table === 'misc_category' && joinTable && joinDisplayField) {
                  // item[joinTable] is already the object, not an array
                  const mainCategory = item[joinTable]?.[joinDisplayField];
                  if (mainCategory) {
                    label = `${label} (${mainCategory})`;
                  }
                }
                
                // Convert value to string (important for bigint IDs and consistency)
                const value = String(item[valueField]);
                
                return {
                  value: value,
                  label: label
                };
              });
              console.log(`✅ Fetched ${validItems.length} valid options for ${field.name} (${result.data.length} total, ${result.data.length - validItems.length} filtered out):`, options[field.name]);
            } else {
              // All items were filtered out (null values)
              options[field.name] = [];
              console.warn(`⚠️ Table ${table} has ${result.data.length} records but all have null/undefined values for ${field.name}`);
            }
          } else {
            // Empty array - no records in table
            options[field.name] = [];
            console.warn(`⚠️ Table ${table} exists but has no records. You may need to add records to this table first.`);
          }
        } else {
          // No data property or not an array
          options[field.name] = [];
          console.warn(`⚠️ No data returned for ${field.name} from table ${table}. Result:`, result);
          if (result.error) {
            const error = result.error as any;
            console.error(`❌ Supabase error details:`, {
              message: error.message,
              details: error.details,
              hint: error.hint,
              code: error.code
            });
          }
        }
      } catch (error) {
        console.error(`❌ Error fetching options for ${field.name}:`, error);
      }
    }
    
    console.log(`🔍 Final foreign key options:`, options);
    setAllForeignKeyOptions(options);
  };

  // Fetch preferred category data for employees
  const fetchPreferredCategoryData = async (records: Record[]) => {
    try {
      const employeeIds = records.map(r => r.id);
      
      if (employeeIds.length === 0) {
        setPreferredCategoryData({});
        return;
      }

      // Fetch preferred categories for these employees
      const { data, error } = await supabase
        .from('tenant_employee_prefered_category')
        .select('empoyee_id, maincategory_id, misc_maincategory!maincategory_id(name)')
        .in('empoyee_id', employeeIds);

      if (error) {
        console.error('Error fetching preferred categories:', error);
        return;
      }

      // Build a map of employee_id -> category names
      const categoryMap: {[employeeId: string]: string[]} = {};
      (data || []).forEach((item: any) => {
        const empId = String(item.empoyee_id);
        const categoryName = item?.misc_maincategory?.name || 'Unknown';
        if (!categoryMap[empId]) {
          categoryMap[empId] = [];
        }
        categoryMap[empId].push(categoryName);
      });

      setPreferredCategoryData(categoryMap);
    } catch (error) {
      console.error('Error in fetchPreferredCategoryData:', error);
    }
  };

  /** Accept numeric IDs up to JS safe integer range. */
  const normalizeFirmSourceIds = (raw: number[]): number[] => {
    const MAX = Number.MAX_SAFE_INTEGER;
    return raw
      .map((n) => (typeof n === 'number' ? n : parseInt(String(n), 10)))
      .filter((n) => Number.isFinite(n) && n >= 1 && n <= MAX && n === Math.floor(n));
  };

  const FIRM_TYPE_UUID_RE =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

  const normalizeFirmTypeIds = (raw: unknown[]): string[] => {
    return raw
      .map((x) => String(x).trim())
      .filter((id) => FIRM_TYPE_UUID_RE.test(id));
  };

  const syncFirmFirmTypes = async (firmId: string, typeIds: string[]) => {
    try {
      if (!firmId) return;
      const { error: deleteError } = await supabase.from('firm_firm_type').delete().eq('firm_id', firmId);
      if (deleteError) {
        console.error('Error clearing firm_firm_type:', deleteError);
        throw deleteError;
      }
      const clean = normalizeFirmTypeIds(typeIds || []);
      if (!clean.length) return;
      const rows = clean.map((firm_type_id) => ({ firm_id: firmId, firm_type_id }));
      const { error: insertError } = await supabase.from('firm_firm_type').insert(rows);
      if (insertError) {
        console.error('Error inserting firm_firm_type:', insertError);
        throw insertError;
      }
    } catch (error) {
      console.error('syncFirmFirmTypes:', error);
      toast.error('Firm saved, but linking firm types failed. Check permissions on firm_firm_type.');
    }
  };

  const enrichFirmTypesForRecords = async (firmRecords: Record[]) => {
    const firmIds = firmRecords.map((r) => r.id).filter(Boolean) as string[];
    if (!firmIds.length) return;

    try {
      const { data, error } = await supabase
        .from('firm_firm_type')
        .select('firm_id, firm_type_id, firm_types ( label )')
        .in('firm_id', firmIds);
      if (error) {
        console.error('Error fetching firm_firm_type:', error);
        return;
      }

      const byFirm = new Map<string, { ids: string[]; labels: string[] }>();
      (data || []).forEach((row: any) => {
        const firmId = String(row.firm_id);
        if (!byFirm.has(firmId)) byFirm.set(firmId, { ids: [], labels: [] });
        const entry = byFirm.get(firmId)!;
        if (row.firm_type_id) entry.ids.push(String(row.firm_type_id));
        const nested = row.firm_types;
        const label =
          (Array.isArray(nested) ? nested[0]?.label : nested?.label)?.trim() || '';
        if (label) entry.labels.push(label);
      });

      const primaryOnlyTypeIds = new Set<string>();
      firmRecords.forEach((r) => {
        const entry = byFirm.get(String(r.id));
        if (entry?.ids.length) {
          (r as any).firm_type_ids = entry.ids;
          (r as any)._firm_type_labels = entry.labels;
        } else if (r.firm_type_id && FIRM_TYPE_UUID_RE.test(String(r.firm_type_id))) {
          const tid = String(r.firm_type_id);
          (r as any).firm_type_ids = [tid];
          (r as any)._firm_type_labels = [];
          primaryOnlyTypeIds.add(tid);
        } else {
          (r as any).firm_type_ids = [];
          (r as any)._firm_type_labels = [];
        }
      });

      if (primaryOnlyTypeIds.size > 0) {
        const { data: typeRows } = await supabase
          .from('firm_types')
          .select('id, label')
          .in('id', [...primaryOnlyTypeIds]);
        const labelById = new Map(
          (typeRows || []).map((t: { id: string; label: string | null }) => [
            String(t.id),
            t.label?.trim() || 'Unnamed type',
          ])
        );
        firmRecords.forEach((r) => {
          if ((r as any)._firm_type_labels?.length) return;
          const tid = r.firm_type_id ? String(r.firm_type_id) : '';
          const label = labelById.get(tid);
          if (label) (r as any)._firm_type_labels = [label];
        });
      }
    } catch (error) {
      console.error('enrichFirmTypesForRecords:', error);
    }
  };

  const syncFirmLeadSources = async (firmId: string, sourceIds: number[]) => {
    try {
      if (!firmId) return;
      const { error: deleteError } = await supabase.from('sources_firms').delete().eq('firm_id', firmId);
      if (deleteError) {
        console.error('Error clearing sources_firms:', deleteError);
        throw deleteError;
      }
      const clean = normalizeFirmSourceIds(sourceIds || []);
      if (!clean.length) return;
      const rows = clean.map((source_id) => ({ firm_id: firmId, source_id }));
      const { error: insertError } = await supabase.from('sources_firms').insert(rows);
      if (insertError) {
        console.error('Error inserting sources_firms:', insertError);
        throw insertError;
      }
    } catch (error) {
      console.error('syncFirmLeadSources:', error);
      toast.error('Firm saved, but linking lead sources failed. Check permissions and run sql/sources_firms.sql.');
    }
  };

  const updatePreferredCategories = async (employeeId: string, categoryIds: string[]) => {
    try {
      if (!employeeId) return;

      const { error: deleteError } = await supabase
        .from('tenant_employee_prefered_category')
        .delete()
        .eq('empoyee_id', employeeId);
      if (deleteError && deleteError.code !== 'PGRST204') {
        console.error('Error deleting preferred categories:', deleteError);
        throw deleteError;
      }

      if (!categoryIds || categoryIds.length === 0) return;

      const { data: maxData, error: maxError } = await supabase
        .from('tenant_employee_prefered_category')
        .select('id')
        .order('id', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (maxError && maxError.code !== 'PGRST116') {
        console.error('Error fetching max preferred category id:', maxError);
        throw maxError;
      }

      let nextId = maxData?.id ? Number(maxData.id) + 1 : 1;
      const rows = categoryIds.map(catId => ({
        id: nextId++,
        empoyee_id: employeeId,
        maincategory_id: parseInt(catId, 10)
      }));

      const { error: insertError } = await supabase
        .from('tenant_employee_prefered_category')
        .insert(rows);
      if (insertError) {
        console.error('Error inserting preferred categories:', insertError);
        throw insertError;
      }
    } catch (error) {
      console.error('Error in updatePreferredCategories:', error);
    }
  };

  useEffect(() => {
    setCurrentPage(1);
  }, [queryModifierKey]);

  useEffect(() => {
    void fetchRecords();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- fetchRecords closes over latest filters/fields
  }, [currentPage, debouncedSearchTerm, isActiveFilter, userActiveFilter, showAllRecords, refreshKey, sortColumn, sortAscending, queryModifierKey]);

  // FK dropdown options only when table/fields change — not on every search keystroke.
  useEffect(() => {
    void fetchAllForeignKeyOptions();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshKey, tableName]);

  // Handle boolean toggle changes
  const handleToggleBoolean = async (record: Record, fieldName: string, newValue: boolean) => {
    try {
      const dbValue = booleanStorage === 'native' ? newValue : (newValue ? 't' : 'f');
      const patch: Record = { [fieldName]: dbValue } as Record;
      // A row that is no longer paid cannot keep a payment date: office expenses have a check
      // constraint saying so, and leaving one behind is wrong on any table that tracks both.
      if (fieldName === 'paid' && !newValue && 'paid_at' in record) {
        patch.paid_at = null;
      }

      const { error } = await supabase
        .from(tableName)
        .update(patch)
        .eq('id', String(record.id));

      if (error) {
        console.error(`Error updating ${fieldName}:`, error);
        toast.error(`Failed to update ${fieldName}`);
      } else {
        // Update local state
        setRecords(prev => prev.map(r => 
          r.id === record.id 
            ? { ...r, ...patch, [fieldName]: newValue }
            : r
        ));
        toast.success(`${fieldName} updated successfully`);
      }
    } catch (error) {
      console.error(`Error in handleToggleBoolean:`, error);
      toast.error(`Failed to update ${fieldName}`);
    }
  };

  // Create user with auth user first
  const createUserWithAuth = async (record: Partial<Record>) => {
    // Check if password is provided for new users
    if (!record.password) {
      throw new Error('Password is required for new users');
    }

    // Create user via API (handles both auth user and database record creation).
    // Backend stores the create email on auth + users.email + users.employee_private_email.
    const response = await fetch(buildApiUrl('/api/users'), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        email: record.email,
        password: record.password,
        employee_private_email: record.employee_private_email,
        first_name: record.first_name,
        last_name: record.last_name,
        full_name: record.full_name,
        role: record.role,
        is_active: record.is_active,
        is_staff: record.is_staff,
        is_superuser: record.is_superuser
      })
    });

    const result = await response.json();

    if (!result.success) {
      throw new Error(result.error || 'Failed to create user');
    }

    toast.success(`${title} created successfully`);

    const created = result.user || {};
    return {
      id: created.id || result.user_id || result.auth_id,
      auth_id: created.auth_id || result.auth_id,
      email: created.email || record.email,
      employee_private_email: created.employee_private_email || record.email,
      first_name: created.first_name ?? record.first_name,
      last_name: created.last_name ?? record.last_name,
      role: created.role ?? record.role,
      is_active: created.is_active ?? record.is_active,
      is_staff: created.is_staff ?? record.is_staff,
      is_superuser: created.is_superuser ?? record.is_superuser
    };
  };

  const manualIdTables = new Set([
    'misc_leadsource',
  ]);

  // Create or update record
  const saveRecord = async (record: Partial<Record>) => {
    const existingRecordId =
      resolveEditingRecordId(editingRecord?.id) ??
      editingRecordIdRef.current ??
      resolveEditingRecordId((record as Partial<Record>).id);

    // Keep only fields configured for this manager.
    // This prevents stale keys from previous schema versions (e.g. is_active/order_value)
    // from leaking into payloads and causing PostgREST column errors.
    const allowedFieldNames = new Set(fields.map((f) => f.name));
    const sanitizedRecord: Partial<Record> = {};
    Object.keys(record as object).forEach((key) => {
      if (allowedFieldNames.has(key) && !key.startsWith('_')) {
        (sanitizedRecord as any)[key] = (record as any)[key];
      }
    });
    record = sanitizedRecord;

    // Apply prepareValueForSave for all fields, including hidden ones
    fields.forEach(field => {
      if (field.prepareValueForSave) {
        // Always apply prepareValueForSave, even if field is not in record (for hidden fields)
        if (field.name in record) {
          record[field.name] = field.prepareValueForSave(record[field.name], record);
        } else {
          // For hidden fields, apply prepareValueForSave and add to record
          record[field.name] = field.prepareValueForSave(undefined, record);
        }
      }
    });

    // Virtual UI field for lead-time fill calendar — expands into real columns below.
    if (tableName === 'tenants_employee' && 'lead_time_reporting_schedule' in record) {
      delete (record as any).lead_time_reporting_schedule;
    }
    if (tableName === 'tenants_employee' && 'whatsapp_connected_numbers' in record) {
      delete (record as any).whatsapp_connected_numbers;
    }
    if (tableName === 'tenants_employee' && 'waba_connected' in record) {
      delete (record as any).waba_connected;
    }

    let preferredCategories: string[] | undefined;
    if (tableName === 'tenants_employee' && 'preferred_category' in record) {
      const rawValue = record.preferred_category;
      preferredCategories = Array.isArray(rawValue)
        ? rawValue
        : rawValue
          ? [rawValue]
          : [];
      delete record.preferred_category;
    }

    // Connected User is stored on users.employee_id — never on tenants_employee.user_id.
    let connectedUserId: string | null | undefined;
    let shouldSyncConnectedUser = false;
    let hireWorkEmail: string | undefined;
    if (tableName === 'tenants_employee' && 'hire_work_email' in record) {
      const rawHireEmail = String((record as any).hire_work_email || '').trim().toLowerCase();
      hireWorkEmail = rawHireEmail || undefined;
      delete (record as any).hire_work_email;
    }
    if (tableName === 'tenants_employee' && 'connected_user_id' in record) {
      shouldSyncConnectedUser = true;
      const raw = record.connected_user_id;
      connectedUserId =
        raw === null || raw === undefined || raw === '' || raw === '---'
          ? null
          : String(raw);
      delete record.connected_user_id;
    }
    // Legacy field name from older forms — strip so it never hits the DB.
    if (tableName === 'tenants_employee' && 'user_id' in record) {
      if (!shouldSyncConnectedUser) {
        shouldSyncConnectedUser = true;
        const raw = record.user_id;
        connectedUserId =
          raw === null || raw === undefined || raw === '' || raw === '---'
            ? null
            : String(raw);
      }
      delete record.user_id;
    }

    let firmLeadSourceIds: number[] | undefined;
    if (tableName === 'firms' && 'lead_source_ids' in record) {
      const raw = (record as any).lead_source_ids;
      const MAX = Number.MAX_SAFE_INTEGER;
      const rawArr = Array.isArray(raw) ? raw : [];
      const parsed = rawArr.map((x: unknown) =>
        typeof x === 'string' ? parseInt(x, 10) : Number(x)
      );
      const finite = parsed.filter((n: number) => Number.isFinite(n) && !Number.isNaN(n));
      firmLeadSourceIds = finite.filter(
        (n: number) => n >= 1 && n <= MAX && n === Math.floor(n)
      );
      if (finite.length !== (firmLeadSourceIds?.length ?? 0)) {
        toast(
          `Some lead source ids were invalid (must be real whole numbers, 1–${Number.MAX_SAFE_INTEGER}) and were ignored.`,
          { duration: 5000 }
        );
      }
      delete (record as any).lead_source_ids;
    }

    let firmFirmTypeIds: string[] | undefined;
    if (tableName === 'firms' && 'firm_type_ids' in record) {
      const raw = (record as any).firm_type_ids;
      const rawArr = Array.isArray(raw) ? raw : [];
      firmFirmTypeIds = normalizeFirmTypeIds(rawArr);
      if (rawArr.length !== firmFirmTypeIds.length) {
        toast('Some firm type ids were invalid and were ignored.', { duration: 5000 });
      }
      (record as any).firm_type_id = firmFirmTypeIds[0] ?? null;
      delete (record as any).firm_type_ids;
      delete (record as any)._firm_type_labels;
    }

    // Handle array fields for Postgres
    ['languages', 'allowed_employee_names', 'groups', 'user_permissions'].forEach((arrayField) => {
      if (arrayField in record) {
        let val = record[arrayField];
        if (typeof val === 'string') {
          if (val.trim() === '') {
            record[arrayField] = null;
          } else {
            try {
              // Try to parse as JSON array
              const parsed = JSON.parse(val);
              if (Array.isArray(parsed)) {
                record[arrayField] = parsed;
              } else {
                record[arrayField] = [val];
              }
            } catch {
              // Fallback: split by comma
              record[arrayField] = val.split(',').map(v => v.trim()).filter(Boolean);
            }
          }
        }
      }
    });

    // Transform boolean fields for database storage
    fields.forEach(field => {
      if (field.type === 'boolean' && field.name in record) {
        const value = record[field.name];
        if (value === null || value === undefined) return;
        if (booleanStorage === 'native') {
          record[field.name] = coerceToAppBoolean(value);
        } else if (value === true) {
          record[field.name] = 't';
        } else if (value === false) {
          record[field.name] = 'f';
        }
      }
    });

    // Optional fields: treat empty string as NULL so columns can stay null
    // (helps for fields like login email / password hash where we don't want to store blanks).
    fields.forEach((field) => {
      if (field.required) return;
      if (!(field.name in record)) return;
      if (record[field.name] === '') {
        record[field.name] = null;
      }
    });

    // Assign manual IDs for tables without database defaults
    if (
      !existingRecordId &&
      manualIdTables.has(tableName) &&
      ((record as any).id === undefined || (record as any).id === null)
    ) {
      try {
        const { data: latest, error: latestError } = await supabase
          .from(tableName)
          .select('id')
          .order('id', { ascending: false })
          .limit(1)
          .maybeSingle();

        if (latestError) {
          console.error(`Error fetching latest ID for ${tableName}:`, latestError);
          (record as any).id = 1;
        } else {
          const nextId = latest?.id ? Number(latest.id) + 1 : 1;
          (record as any).id = nextId;
        }
      } catch (manualIdError) {
        console.error(`Error assigning manual ID for ${tableName}:`, manualIdError);
        (record as any).id = 1;
      }
    }

    try {
      let result;
      const { data: authUser } = await supabase.auth.getUser();
      const authUserId = authUser?.user?.id ?? null;
      const authUserEmail = authUser?.user?.email ?? null;
      let updatedByUserId: string | null = null;
      let currentUserFirmId: number | null = null;
      let currentUserEmployeeId: number | null = null;

      if (authUserId) {
        const { data: userRowByAuth } = await supabase
          .from('users')
          .select('id, employee_id')
          .eq('auth_id', authUserId)
          .maybeSingle();
        if (userRowByAuth?.id) {
          updatedByUserId = String(userRowByAuth.id);
        }
        if (userRowByAuth?.employee_id != null) {
          currentUserEmployeeId = Number(userRowByAuth.employee_id);
        }
      }

      if (!updatedByUserId && authUserEmail) {
        const { data: userRowByEmail } = await supabase
          .from('users')
          .select('id, employee_id')
          .eq('email', authUserEmail)
          .maybeSingle();
        if (userRowByEmail?.id) {
          updatedByUserId = String(userRowByEmail.id);
        }
        if (userRowByEmail?.employee_id != null) {
          currentUserEmployeeId = Number(userRowByEmail.employee_id);
        }
      }

      const auditUserId =
        auditUserIdSource === 'crm' ? updatedByUserId : authUserId;

      // Resolve firm_id via tenants_employee (users table may not have firm_id column).
      if (currentUserFirmId == null && currentUserEmployeeId != null) {
        const { data: employeeRow } = await supabase
          .from('tenants_employee')
          .select('firm_id')
          .eq('id', currentUserEmployeeId)
          .maybeSingle();
        if (employeeRow?.firm_id != null) {
          currentUserFirmId = Number(employeeRow.firm_id);
        }
      }

      // Auto-apply firm_id for tenant-scoped tables.
      // Some managers don't expose firm_id as a field (e.g., misc_leadtag), so
      // we still need to inject it from current user context.
      const hasFirmIdField = fields.some(f => f.name === 'firm_id');
      const requiresFirmIdByTable = new Set([
        'misc_leadtag',
        'misc_maincategory',
        'misc_category',
      ]);
      const shouldInjectFirmId = hasFirmIdField || requiresFirmIdByTable.has(tableName);
      if (shouldInjectFirmId && currentUserFirmId != null && ((record as any).firm_id == null || (record as any).firm_id === '')) {
        (record as any).firm_id = currentUserFirmId;
      }

      if (existingRecordId) {
        // Update existing record
        if (tableName === 'users' && record.new_password && record.new_password.trim() !== '') {
          // Special handling for password change in users table
          const newPassword = record.new_password.trim();
          if (newPassword.length < 6) {
            throw new Error('Password must be at least 6 characters long');
          }

          const {
            data: { session },
          } = await supabase.auth.getSession();
          if (!session?.access_token) {
            throw new Error('Your admin session has expired. Please sign in again.');
          }
          
          // Remove new_password from the record before updating
          const { new_password, ...updateData } = record;
          
          // Call API to update password
          const response = await fetch(buildApiUrl(`/api/users/${existingRecordId}/password`), {
            method: 'PUT',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${session.access_token}`,
            },
            body: JSON.stringify({
              newPassword,
            })
          });

          const passwordResult = await response.json().catch(() => null);
          if (!response.ok || !passwordResult?.success) {
            throw new Error(passwordResult?.error || 'Failed to update password');
          }

          // After password change, sync remaining user fields (incl. email ↔ auth) via backend
          const profileResponse = await fetch(buildApiUrl(`/api/users/${existingRecordId}`), {
            method: 'PUT',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${session.access_token}`,
            },
            body: JSON.stringify({
              email: updateData.email,
              employee_private_email: updateData.employee_private_email,
              first_name: updateData.first_name,
              last_name: updateData.last_name,
              full_name: updateData.full_name,
              role: updateData.role,
              is_active: updateData.is_active,
              is_staff: updateData.is_staff,
              is_superuser: updateData.is_superuser,
              groups: updateData.groups,
              user_permissions: updateData.user_permissions,
              extern: updateData.extern,
              extern_firm_id: updateData.extern_firm_id,
              extern_source_id: updateData.extern_source_id,
              employee_id: updateData.employee_id,
            }),
          });
          const profileResult = await profileResponse.json().catch(() => null);
          if (!profileResponse.ok || !profileResult?.success) {
            throw new Error(profileResult?.error || 'Password updated, but failed to update other user fields');
          }

          result = profileResult.user;
          toast.success(`${title} updated successfully`);
        } else {
          // Regular update - remove fields that shouldn't be updated
          const { 
            new_password,
            password,
            id, 
            created_at, 
            updated_at, 
            created_by,
            auth_id, 
            date_joined, 
            last_login, 
            groups, 
            user_permissions, 
            updated_by,
            preferred_category, // Remove preferred_category as it's stored in separate table
            lead_source_ids,
            firm_type_ids,
            ...updateData
          } = record;

          Object.keys(updateData).forEach(key => {
            if (key.startsWith('_')) {
              delete (updateData as any)[key];
            }
          });

          // users.password_hash is managed by auth/backend — never PATCH from this form
          if (tableName === 'users') {
            delete (updateData as any).password_hash;
          }
          if (tableName === 'tenants_employee') {
            delete (updateData as any).connected_user_id;
            delete (updateData as any).user_id;
            delete (updateData as any).hire_work_email;
          }
          if (tableName === 'firm_contacts') {
            if (updateData.password_hash == null || updateData.password_hash === '') {
              delete updateData.password_hash;
            }
          }

          // users.email must stay in sync with auth — update via backend admin API
          if (tableName === 'users') {
            const {
              data: { session },
            } = await supabase.auth.getSession();
            if (!session?.access_token) {
              throw new Error('Your admin session has expired. Please sign in again.');
            }
            const response = await fetch(buildApiUrl(`/api/users/${existingRecordId}`), {
              method: 'PUT',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${session.access_token}`,
              },
              body: JSON.stringify({
                email: updateData.email,
                employee_private_email: updateData.employee_private_email,
                first_name: updateData.first_name,
                last_name: updateData.last_name,
                full_name: updateData.full_name,
                role: updateData.role,
                is_active: updateData.is_active,
                is_staff: updateData.is_staff,
                is_superuser: updateData.is_superuser,
                groups: updateData.groups,
                user_permissions: updateData.user_permissions,
                extern: updateData.extern,
                extern_firm_id: updateData.extern_firm_id,
                extern_source_id: updateData.extern_source_id,
                employee_id: updateData.employee_id,
              }),
            });
            const apiResult = await response.json().catch(() => null);
            if (!response.ok || !apiResult?.success) {
              throw new Error(apiResult?.error || 'Failed to update user');
            }
            result = apiResult.user;
            toast.success(`${title} updated successfully`);
          } else {
          // First, check if the record exists and get its structure
          const { data: existingRecord, error: checkError } = await supabase
            .from(tableName)
            .select('*')
            .eq('id', existingRecordId)
            .single();
          
          if (checkError) {
            console.error(`Record check error for ${tableName}:`, checkError);
            throw new Error(`Record with ID ${existingRecordId} not found`);
          }
          
          console.log(`Record exists:`, existingRecord);
          
          // Only set updated_by if the table has that column
          const hasUpdatedByColumn = existingRecord && 'updated_by' in existingRecord;
          if (auditUserId && hasUpdatedByColumn) {
            updateData.updated_by = auditUserId;
          } else {
            delete updateData.updated_by;
          }
          
          // Validate and truncate field lengths before update
          for (const field of fields) {
            if (field.maxLength && (field.type === 'text' || field.type === 'textarea') && updateData[field.name]) {
              const value = String(updateData[field.name]);
              if (value.length > field.maxLength) {
                toast.error(`${field.label} must be ${field.maxLength} characters or less. Current length: ${value.length}. Value will be truncated.`);
                // Truncate the value to maxLength
                updateData[field.name] = value.substring(0, field.maxLength);
                console.warn(`⚠️ Truncated ${field.name} from ${value.length} to ${field.maxLength} characters`);
              }
            }
          }
          
          console.log(`Attempting update with query:`, {
            table: tableName,
            id: existingRecordId,
            updateData: updateData
          });
          
          const { data, error } = await supabase
            .from(tableName)
            .update(updateData)
            .eq('id', existingRecordId)
            .select();
          
          console.log(`Update result:`, { data, error });

          if (error) {
            console.error(`Update error for ${tableName}:`, error);
            throw error;
          }

          if (!data || data.length === 0) {
            // Try to get more information about why the update failed
            console.log(`Update failed for ${tableName} record with ID ${existingRecordId}. Attempting to fetch current user info...`);
            
            const { data: currentUser, error: userError } = await supabase.auth.getUser();
            console.log(`Current user:`, currentUser);
            
            // Check the current user's role in the users table (auth.users.id matches users.auth_id, not users.id)
            let currentUserRecord = null;
            if (currentUser?.user?.id) {
              const { data: userRecord, error: currentUserError } = await supabase
                .from('users')
                .select('id, email, role, is_staff, is_superuser')
                .eq('auth_id', currentUser.user.id)
                .maybeSingle();
              
              currentUserRecord = userRecord;
              console.log(`Current user record from users table:`, { currentUserRecord, currentUserError });
            }
            
            // Try a simple select to see if we can read the record
            const { data: selectData, error: selectError } = await supabase
              .from(tableName)
              .select('*')
              .eq('id', existingRecordId);
            
            console.log(`Select test result:`, { selectData, selectError });
            
            if (existingRecord && 'updated_at' in existingRecord) {
              console.log(`Testing minimal update with updated_at...`);
              const { data: testUpdateData, error: testUpdateError } = await supabase
                .from(tableName)
                .update({ updated_at: new Date().toISOString() })
                .eq('id', existingRecordId)
                .select();
              console.log(`Test update result:`, { testUpdateData, testUpdateError });
            } else {
              console.log(`Skipping minimal update test (no updated_at column on ${tableName})`);
            }
            
            // Show user-friendly error message based on available information
            if (currentUserRecord) {
              // We have user record information
              const userRole = currentUserRecord.role || 'user';
              const isStaff = currentUserRecord.is_staff;
              const isSuperuser = currentUserRecord.is_superuser;
              
              if (userRole === 'admin' || isStaff || isSuperuser) {
                toast.error(`Access denied: Your account has ${userRole} role but still cannot update ${title.toLowerCase()} records. Please contact your system administrator.`);
              } else {
                toast.error(`Access denied: You don't have permission to update ${title.toLowerCase()} records. Only admin or superuser accounts can perform this action.`);
              }
            } else {
              // We don't have user record information
              toast.error(`Access denied: You don't have permission to update ${title.toLowerCase()} records. Only admin or superuser accounts can perform this action.`);
            }
            
            throw new Error(`Update failed: No rows were updated for ${tableName} record with ID ${existingRecordId}. This is likely due to Row Level Security policies. Current user: ${currentUser?.user?.email || 'unknown'}`);
          }

          result = data[0];
          toast.success(`${title} updated successfully`);
          }
        }
        
      } else {
        // Create new record
        if (tableName === 'users') {
          // Special handling for users table - create auth user first
          result = await createUserWithAuth(record);
        } else {
          // Regular create for other tables
          // Remove preferred_category from the insert as it's stored in separate table
          // Also remove id for new records — we assign next max(id)+1 below (unless skipIdAssignment)
          const { preferred_category, lead_source_ids, firm_type_ids, id, ...insertRecord } = record;
          
          // Explicitly ensure id is not included (even if it was undefined/null in destructuring)
          // Use multiple methods to ensure id is completely removed
          delete (insertRecord as any).id;
          if ('id' in insertRecord) {
            delete insertRecord.id;
          }
          
          // Create a clean object without id by reconstructing it
          const cleanInsertRecord: any = {};
          Object.keys(insertRecord).forEach(key => {
            if (key !== 'id') {
              cleanInsertRecord[key] = (insertRecord as any)[key];
            }
          });
          
          // Final check: ensure id is completely removed and create a fresh object
          // Also validate and truncate field lengths during construction
          const finalInsertRecord: any = {};
          Object.keys(cleanInsertRecord).forEach(key => {
            if (key !== 'id' && !key.startsWith('_')) {
              let value = cleanInsertRecord[key];
              
              // Validate and truncate text fields during construction
              const field = fields.find(f => f.name === key);
              if (field && field.maxLength && (field.type === 'text' || field.type === 'textarea')) {
                if (value !== null && value !== undefined && value !== '') {
                  const strValue = String(value);
                  if (strValue.length > field.maxLength) {
                    console.warn(`⚠️ Early truncation: ${key} from ${strValue.length} to ${field.maxLength} characters`);
                    value = strValue.substring(0, field.maxLength);
                  }
                }
              }
              
              finalInsertRecord[key] = value;
            }
          });
          
          delete finalInsertRecord.created_at;
          delete finalInsertRecord.updated_at;
          delete finalInsertRecord.created_by;
          delete finalInsertRecord.updated_by;
          delete finalInsertRecord.connected_user_id;
          delete finalInsertRecord.user_id;
          
          // Validate and truncate field lengths before insert
          console.log(`🔍 Validating field lengths before insert...`);
          for (const field of fields) {
            if (field.maxLength && (field.type === 'text' || field.type === 'textarea')) {
              const currentValue = finalInsertRecord[field.name];
              if (currentValue !== null && currentValue !== undefined && currentValue !== '') {
                const value = String(currentValue);
                console.log(`  Checking ${field.name}: length=${value.length}, maxLength=${field.maxLength}, value="${value}"`);
                if (value.length > field.maxLength) {
                  const truncated = value.substring(0, field.maxLength);
                  console.warn(`⚠️ Truncating ${field.name} from ${value.length} to ${field.maxLength} characters: "${value}" -> "${truncated}"`);
                  finalInsertRecord[field.name] = truncated;
                  toast.error(`${field.label} must be ${field.maxLength} characters or less. Current length: ${value.length}. Value has been truncated.`);
                }
              }
            }
          }
          
          // Debug: Log what we're about to insert
          console.log(`🔍 Creating new ${tableName} record:`, {
            originalRecord: record,
            insertRecord: finalInsertRecord,
            hasId: 'id' in finalInsertRecord,
            idValue: finalInsertRecord.id,
            keys: Object.keys(finalInsertRecord),
            jsonPayload: JSON.stringify(finalInsertRecord)
          });
          
          console.log(`✅ Final insert payload (after validation):`, {
            finalInsertRecord,
            hasId: 'id' in finalInsertRecord,
            keys: Object.keys(finalInsertRecord),
            jsonPayload: JSON.stringify(finalInsertRecord)
          });
          
          if (skipIdAssignment) {
            delete finalInsertRecord.id;
            const { data, error } = await supabase
              .from(tableName)
              .insert([finalInsertRecord])
              .select()
              .single();
            if (error) {
              console.error(`❌ Insert error for ${tableName}:`, error);
              const conflictMessage = formatSaveConflictError(tableName, error);
              if (conflictMessage) toast.error(conflictMessage);
              throw error;
            }
            result = data;
          } else {
            // Always use MAX(id)+1 with conflict retry — never fall back to id=1.
            try {
              result = await insertWithNextNumericId(tableName, finalInsertRecord);
              console.log(`✅ Inserted ${tableName} with allocated id:`, (result as any)?.id);
            } catch (error: any) {
              console.error(`❌ Insert error for ${tableName}:`, {
                error,
                insertRecord: finalInsertRecord,
              });
              const conflictMessage = formatSaveConflictError(tableName, error);
              if (conflictMessage) toast.error(conflictMessage);
              throw error;
            }
          }
          toast.success(`${title} created successfully`);
        }
      }

      setRecords((prev) => {
        if (existingRecordId) {
          return prev.map((r) => {
            if (String(r.id) !== String(existingRecordId)) return r;
            const merged: Record = { ...r, ...(result as Record) };
            // Keep table columns (e.g. extern sources count) in sync immediately from the
            // just-saved form payload — don't wait on a full page refresh.
            if (tableName === 'users') {
              if (Object.prototype.hasOwnProperty.call(record, 'extern_source_id')) {
                merged.extern_source_id = (record as Record).extern_source_id;
              }
              if (Object.prototype.hasOwnProperty.call(record, 'extern')) {
                merged.extern = (record as Record).extern;
              }
              if (Object.prototype.hasOwnProperty.call(record, 'extern_firm_id')) {
                merged.extern_firm_id = (record as Record).extern_firm_id;
              }
              if (Object.prototype.hasOwnProperty.call(record, 'employee_id')) {
                merged.employee_id = (record as Record).employee_id;
              }
            }
            return merged;
          });
        }
        return result ? [result as Record, ...prev] : prev;
      });

      // Refresh the records to get updated data including preferred categories
      await fetchRecords();

      // Update preferred categories if needed
      if (tableName === 'tenants_employee' && preferredCategories !== undefined) {
        const targetId = existingRecordId ?? String((result as any)?.id);
        if (targetId) {
          await updatePreferredCategories(targetId, preferredCategories);
          await fetchRecords();
        }
      }

      // Link Connected User via users.employee_id (create + edit)
      if (tableName === 'tenants_employee' && shouldSyncConnectedUser) {
        const employeeId = Number(existingRecordId ?? (result as any)?.id);
        if (Number.isFinite(employeeId) && employeeId > 0) {
          try {
            await syncEmployeeConnectedUser(employeeId, connectedUserId);
          } catch (linkError) {
            console.error('Error linking connected user to employee:', linkError);
            toast.error(
              'Employee saved, but linking the Connected User failed. You can edit the employee to retry.',
            );
          }
        }
      }

      // Hire: switch linked user's auth + users.email to Outlook/work email; keep private email.
      if (
        tableName === 'tenants_employee' &&
        !existingRecordId &&
        hireWorkEmail &&
        connectedUserId
      ) {
        try {
          await applyHireWorkEmail(connectedUserId, hireWorkEmail);
          toast.success(`Login email set to ${hireWorkEmail}`);
        } catch (emailErr) {
          console.error('Failed to apply hire work email:', emailErr);
          toast.error(
            emailErr instanceof Error
              ? `Employee created, but work email sync failed: ${emailErr.message}`
              : 'Employee created, but work email sync failed',
          );
        }
      }

      if (tableName === 'firms' && firmLeadSourceIds !== undefined) {
        const targetFirmId = existingRecordId ?? String((result as any)?.id);
        if (targetFirmId) {
          await syncFirmLeadSources(targetFirmId, firmLeadSourceIds);
          await fetchRecords();
        }
      }

      if (tableName === 'firms' && firmFirmTypeIds !== undefined) {
        const targetFirmId = existingRecordId ?? String((result as any)?.id);
        if (targetFirmId) {
          await syncFirmFirmTypes(targetFirmId, firmFirmTypeIds);
          await fetchRecords();
        }
      }

      const wasCreate = !existingRecordId;
      if ((listHidden || elevatedDrawer) && result) {
        onRecordSaved?.(result);
        if (wasCreate) {
          onRecordCreated?.(result);
        }
      }

      closeModal();
    } catch (error: any) {
      console.error(`Error saving ${tableName}:`, error);
      const conflictMessage = formatSaveConflictError(tableName, error);
      if (conflictMessage) {
        toast.error(conflictMessage);
      } else if (tableName === 'users' && error?.message) {
        toast.error(error.message);
      } else {
        toast.error(`Failed to save ${title}`);
      }
    }
  };

  // Delete record
  const deleteRecord = async () => {
    if (!recordToDelete) return;

    try {
      console.log(`🗑️ Attempting to delete ${tableName} record:`, {
        id: recordToDelete.id,
        idType: typeof recordToDelete.id,
        idString: String(recordToDelete.id),
        record: recordToDelete
      });
      
      // Try both string and number ID formats to handle different ID types
      const idValue = recordToDelete.id;
      
      // For bigint columns (like misc_emailtemplate), we need to use the number value
      // Convert to number if it's a string representation of a number
      let numericId: number | string = idValue;
      if (typeof idValue === 'string' && /^\d+$/.test(idValue)) {
        // It's a string that represents a number, convert it
        numericId = parseInt(idValue, 10);
        console.log(`🔄 Converted string ID to number: ${idValue} -> ${numericId}`);
      } else if (typeof idValue === 'bigint') {
        numericId = Number(idValue);
        console.log(`🔄 Converted bigint ID to number: ${idValue} -> ${numericId}`);
      } else if (typeof idValue === 'number') {
        numericId = idValue;
      }
      
      // For tables with bigint ID columns (like misc_emailtemplate), always use number
      // For UUID columns, use string
      // Try to detect: if it's a numeric string or number, use number; otherwise use string
      let deleteQuery = supabase.from(tableName).delete();
      
      // Always try number first for bigint columns
      if (typeof numericId === 'number' && !isNaN(numericId)) {
        deleteQuery = deleteQuery.eq('id', numericId);
        console.log(`🔢 Using numeric ID for delete: ${numericId} (type: ${typeof numericId})`);
      } else {
        // Fallback to string (for UUID columns)
        deleteQuery = deleteQuery.eq('id', String(idValue));
        console.log(`🔤 Using string ID for delete: ${String(idValue)}`);
      }
      
      // For DELETE operations, Supabase doesn't return count by default
      // We need to check if the delete was successful by verifying the record no longer exists
      const { data, error } = await deleteQuery.select();
      
      console.log(`🗑️ Delete result for ${tableName}:`, {
        data,
        error,
        deletedId: idValue,
        idType: typeof idValue,
        dataLength: data?.length || 0
      });
      
      // After delete, verify the record was actually deleted by trying to fetch it
      let verifyDelete = false;
      if (!error) {
        const { data: verifyData, error: verifyError } = await supabase
          .from(tableName)
          .select('id')
          .eq('id', typeof numericId === 'number' ? numericId : String(idValue))
          .maybeSingle();
        
        verifyDelete = !verifyData && !verifyError;
        console.log(`🔍 Verify delete for ${tableName}:`, {
          recordStillExists: !!verifyData,
          verifyError,
          verifyDelete
        });
      }

      if (error) {
        console.error(`❌ Delete error for ${tableName}:`, {
          error,
          errorCode: error.code,
          errorMessage: error.message,
          errorDetails: error.details,
          errorHint: error.hint,
          idValue,
          idType: typeof idValue
        });
        throw error;
      }
      
      // Check if any rows were actually deleted
      // For DELETE with .select(), Supabase returns the deleted rows in data array
      // If data is empty or null, no rows were deleted
      const rowsDeleted = data && Array.isArray(data) ? data.length : 0;
      
      if (rowsDeleted === 0 && !verifyDelete) {
        console.warn(`⚠️ No rows deleted for ${tableName} with id ${idValue}. This might be due to RLS policies.`);
        
        // Try to fetch the record to see if it still exists
        const { data: checkData, error: checkError } = await supabase
          .from(tableName)
          .select('id')
          .eq('id', typeof numericId === 'number' ? numericId : String(idValue))
          .maybeSingle();
        
        if (checkData) {
          console.error(`❌ Record still exists after delete attempt. RLS policy is likely blocking DELETE.`);
          toast.error(`Failed to delete ${title}. Row-level security policy is preventing deletion. Please check database permissions.`);
        } else {
          toast.error(`Failed to delete ${title}. No rows were deleted. This might be due to permissions or the record doesn't exist.`);
        }
        return;
      }

      console.log(`✅ Successfully deleted ${rowsDeleted} row(s) from ${tableName}`);

      setRecords(prev => prev.filter(r => {
        // Handle both string and number ID comparisons
        const recordId = String(r.id);
        const deleteId = String(idValue);
        return recordId !== deleteId;
      }));
      
      // Refresh the records to get updated data
      await fetchRecords();
      
      toast.success(`${title} deleted successfully`);
      closeDeleteModal();
    } catch (error) {
      console.error(`Error deleting ${tableName}:`, error);
      const errorMessage = error instanceof Error ? error.message : 'Unknown error';
      const errorDetails = (error as any)?.code ? ` (Code: ${(error as any).code})` : '';
      toast.error(`Failed to delete ${title}: ${errorMessage}${errorDetails}`);
    }
  };

  const openModal = async (record?: Record) => {
    console.log(`Opening modal for ${tableName} with record:`, record);

    // Reset searchable-select UI state so it doesn't "stick" between records.
    setSearchTerms({});
    setSearchDropdownOpen({});
    
    if (record && tableName === 'tenants_employee') {
      try {
        const { data } = await supabase
          .from('tenant_employee_prefered_category')
          .select('maincategory_id')
          .eq('empoyee_id', record.id);

        if (data) {
          (record as any).preferred_category = data
            .map((item: any) => (item.maincategory_id ? String(item.maincategory_id) : ''))
            .filter(Boolean);
        }
      } catch (error) {
        console.error('Error fetching preferred categories:', error);
      }

      try {
        const linkedUserId = await fetchUserIdLinkedToEmployee(Number(record.id));
        (record as any).connected_user_id = linkedUserId || '';
      } catch (error) {
        console.error('Error fetching connected user for employee:', error);
        (record as any).connected_user_id = '';
      }
    }

    if (record && tableName === 'firms') {
      try {
        const { data, error } = await supabase
          .from('sources_firms')
          .select('source_id')
          .eq('firm_id', record.id);
        if (error) {
          console.error('Error fetching sources_firms:', error);
        } else {
          const MAX = Number.MAX_SAFE_INTEGER;
          (record as any).lead_source_ids = (data || [])
            .map((r: { source_id: number | string }) => Number(r.source_id))
            .filter((n: number) => Number.isFinite(n) && n >= 1 && n <= MAX && n === Math.floor(n));
        }
      } catch (error) {
        console.error('Error fetching sources_firms:', error);
      }

      try {
        const { data: typeLinks, error: typeErr } = await supabase
          .from('firm_firm_type')
          .select('firm_type_id')
          .eq('firm_id', record.id);
        if (typeErr) {
          console.error('Error fetching firm_firm_type:', typeErr);
        } else {
          const ids = (typeLinks || [])
            .map((r: { firm_type_id: string }) => String(r.firm_type_id))
            .filter((id) => FIRM_TYPE_UUID_RE.test(id));
          if (ids.length) {
            (record as any).firm_type_ids = ids;
          } else if (record.firm_type_id && FIRM_TYPE_UUID_RE.test(String(record.firm_type_id))) {
            (record as any).firm_type_ids = [String(record.firm_type_id)];
          } else {
            (record as any).firm_type_ids = [];
          }
        }
      } catch (error) {
        console.error('Error fetching firm_firm_type:', error);
      }
    }
    
    const isEdit = Boolean(resolveEditingRecordId(record?.id));
    editingRecordIdRef.current = isEdit ? resolveEditingRecordId(record?.id) : null;

    // If creating new record, initialize with default values from fields
    if (!isEdit) {
      const defaultRecord: any = {};
      fields.forEach(field => {
        // Don't include id field for new records - let database auto-generate it
        if (field.name === 'id') return;
        
        if (field.defaultValue !== undefined) {
          defaultRecord[field.name] =
            typeof field.defaultValue === 'function'
              ? field.defaultValue()
              : field.defaultValue;
        } else if (tableName === 'tenants_employee' && field.name === 'preferred_category') {
          defaultRecord[field.name] = [];
        } else if (tableName === 'firms' && field.name === 'lead_source_ids') {
          defaultRecord[field.name] = [];
        } else if (tableName === 'firms' && field.name === 'firm_type_ids') {
          defaultRecord[field.name] = [];
        }
      });
      // Explicitly ensure id is not set
      delete defaultRecord.id;
      if (record) {
        Object.assign(defaultRecord, record);
        delete defaultRecord.id;
      }
      if (createDefaults) {
        Object.assign(defaultRecord, createDefaults);
        delete defaultRecord.id;
      }
      setEditingRecord(defaultRecord);
    } else if (record) {
      const transformedRecord: Record = { ...record };
      if (isEdit) {
        transformedRecord.id = record.id;
      }
      fields.forEach(field => {
        if (field.prepareValueForForm) {
          transformedRecord[field.name] = field.prepareValueForForm(record[field.name], record);
        } else if (tableName === 'tenants_employee' && field.name === 'preferred_category') {
          transformedRecord[field.name] = (record as any).preferred_category || [];
        } else if (tableName === 'firms' && field.name === 'lead_source_ids') {
          transformedRecord[field.name] = (record as any).lead_source_ids || [];
        } else if (tableName === 'firms' && field.name === 'firm_type_ids') {
          transformedRecord[field.name] = (record as any).firm_type_ids || [];
        }
        // Ensure required fields with defaults are initialized if missing
        if (field.required && field.defaultValue !== undefined && (transformedRecord[field.name] === null || transformedRecord[field.name] === undefined || transformedRecord[field.name] === '')) {
          transformedRecord[field.name] = typeof field.defaultValue === 'function'
            ? field.defaultValue()
            : field.defaultValue;
        }
      });
      setEditingRecord(transformedRecord);
    }
    
    setIsModalOpen(true);
  };

  const closeModal = () => {
    setEditingRecord(null);
    editingRecordIdRef.current = null;
    setIsModalOpen(false);
    onExternalAddOpenChange?.(false);
  };

  useEffect(() => {
    if (!listHidden || !externalAddOpen) return;
    if (isModalOpen) return;
    const seed = createDefaults ? ({ ...createDefaults } as Record) : undefined;
    void openModal(seed);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- open when parent toggles externalAddOpen
  }, [externalAddOpen, listHidden]);

  const openDeleteModal = (record: Record) => {
    setRecordToDelete(record);
    setIsDeleteModalOpen(true);
  };

  const closeDeleteModal = () => {
    setRecordToDelete(null);
    setIsDeleteModalOpen(false);
  };

  const totalPages = Math.ceil(totalRecords / pageSize);

    const renderField = (field: Field, value: any, onChange: (value: any) => void) => {
    const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => {
      let newValue: any = e.target.value;
      
      // Enforce maxLength for text fields
      if (field.maxLength && (field.type === 'text' || field.type === 'textarea')) {
        if (newValue.length > field.maxLength) {
          newValue = newValue.substring(0, field.maxLength);
          // Update the input value immediately
          e.target.value = newValue;
          toast.error(`${field.label} is limited to ${field.maxLength} characters. Value has been truncated.`, { duration: 2000 });
        }
      }
      
      if (field.type === 'number') {
        newValue = parseFloat(newValue) || 0;
      } else if (field.type === 'boolean') {
        newValue = (e.target as HTMLInputElement).checked;
      }
      onChange(newValue);
    };

    const commonProps = {
      name: field.name,
      className: `input input-bordered w-full text-gray-900 placeholder:text-gray-400 !placeholder:text-gray-400 placeholder:opacity-100 admin-drawer-input ${field.readOnly ? 'input-disabled bg-gray-100' : ''}`,
      placeholder: field.placeholder,
      value: value || '',
      readOnly: field.readOnly,
      disabled: field.readOnly,
      onChange: field.readOnly ? undefined : handleChange
    };

    switch (field.type) {
      case 'textarea':
        // Detect Hebrew text for RTL support
        const isRTL = value && /[\u0590-\u05FF]/.test(String(value));
        return (
          <textarea
            {...commonProps}
            rows={8}
            value={value || ''}
            onChange={field.readOnly ? undefined : handleChange}
            className="textarea textarea-bordered w-full whitespace-pre-wrap text-gray-900 placeholder:text-gray-400 !placeholder:text-gray-400 placeholder:opacity-100 admin-drawer-textarea"
            dir={isRTL ? 'rtl' : 'ltr'}
            style={{ 
              color: '#111827', 
              WebkitTextFillColor: '#111827',
              textAlign: isRTL ? 'right' : 'left',
              whiteSpace: 'pre-wrap' // Preserve line breaks and whitespace
            } as React.CSSProperties}
          />
        );

      case 'select':
        // If field has foreignKey, use all options from that table
        if (field.isMulti) {
          const options = field.foreignKey ? allForeignKeyOptions[field.name] || [] : field.options || [];
          const selectedValues = Array.isArray(value) ? value : [];
          const handleMultiChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
            const selected = Array.from(e.target.selectedOptions).map(option => option.value);
            onChange(selected);
          };

          return (
            <select
              multiple
              name={field.name}
              value={selectedValues}
              disabled={field.readOnly}
              onChange={field.readOnly ? undefined : handleMultiChange}
              className={`select select-bordered w-full min-h-[120px] ${field.readOnly ? 'select-disabled bg-gray-100' : ''}`}
              style={{ color: '#111827', WebkitTextFillColor: '#111827' } as React.CSSProperties}
            >
              {options.map(option => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          );
        }

        if (field.foreignKey) {
          const options = allForeignKeyOptions[field.name] || [];
          
          // Log for debugging
          if (options.length === 0) {
            console.warn(`⚠️ No options found for ${field.name}. Table: ${field.foreignKey.table}, ValueField: ${field.foreignKey.valueField}, DisplayField: ${field.foreignKey.displayField}`);
          }
          
          if (field.searchableSelect) {
            const resolvedLabel = options.find(option => option.value === value)?.label || '';
            const searchTerm = searchTerms[field.name] ?? resolvedLabel;
            const filteredOptions = searchTerm
              ? options.filter(option =>
                  option.label.toLowerCase().includes(searchTerm.toLowerCase())
                )
              : options;

            return (
              <div className="relative">
                <input
                  type="text"
                  maxLength={field.maxLength}
                  className={`input input-bordered w-full pr-10 text-gray-900 placeholder:text-gray-400 !placeholder:text-gray-400 placeholder:opacity-100 admin-drawer-input ${field.readOnly ? 'input-disabled bg-gray-100' : ''}`}
                  placeholder={`Search ${field.label}`}
                  value={searchTerm}
                  readOnly={field.readOnly}
                  disabled={field.readOnly}
                  onFocus={() =>
                    setSearchDropdownOpen(prev => ({ ...prev, [field.name]: true }))
                  }
                  onBlur={() =>
                    setTimeout(
                      () =>
                        setSearchDropdownOpen(prev => ({ ...prev, [field.name]: false })),
                      150
                    )
                  }
                  onChange={field.readOnly ? undefined : (e) => {
                    const val = e.target.value;
                    setSearchTerms(prev => ({ ...prev, [field.name]: val }));

                    if (!val) {
                      onChange('');
                    }
                  }}
                  style={{ color: '#111827', WebkitTextFillColor: '#111827' } as React.CSSProperties}
                />
                {value && !field.readOnly && (
                  <button
                    type="button"
                    className="absolute right-10 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
                    onClick={() => {
                      onChange('');
                      setSearchTerms(prev => ({ ...prev, [field.name]: '' }));
                    }}
                  >
                    ×
                  </button>
                )}
                <button
                  type="button"
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none"
                >
                  ▼
                </button>

                {searchDropdownOpen[field.name] && !field.readOnly && filteredOptions.length > 0 && (
                  <div className="absolute z-10 mt-1 w-full bg-white border border-gray-200 rounded-lg shadow-lg max-h-60 overflow-auto">
                    {filteredOptions.map(option => (
                      <button
                        key={option.value}
                        type="button"
                        className={`w-full text-left px-4 py-2 hover:bg-gray-50 ${
                          option.value === value ? 'bg-primary/10 text-primary font-semibold' : ''
                        }`}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => {
                          onChange(option.value);
                          setSearchTerms(prev => ({ ...prev, [field.name]: option.label }));
                          setSearchDropdownOpen(prev => ({ ...prev, [field.name]: false }));
                        }}
                      >
                        {option.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            );
          }
          
          // Convert current value to string for comparison
          const stringValue = value ? String(value) : '';
          
          return (
            <select 
              {...commonProps} 
              value={stringValue} 
              onChange={field.readOnly ? undefined : handleChange} 
              className={`input input-bordered w-full ${!stringValue ? 'text-gray-400' : 'text-gray-900'} ${field.readOnly ? 'input-disabled bg-gray-100' : ''}`}
            >
              <option value="">{field.placeholder || `Select ${field.label}`}</option>
              {options.map(option => (
                <option key={String(option.value)} value={String(option.value)}>
                  {option.label || String(option.value)}
                </option>
              ))}
            </select>
          );
        }
        
        // Regular select with manual options
        return (
          <select 
            {...commonProps} 
            value={value || ''} 
            onChange={field.readOnly ? undefined : handleChange} 
            className={`input input-bordered w-full ${!(value || '') ? 'text-gray-400' : 'text-gray-900'} ${field.readOnly ? 'input-disabled bg-gray-100' : ''}`}
          >
            <option value="">Select {field.label}</option>
            {field.options?.map(option => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        );

      case 'boolean':
        return (
          <input
            name={field.name}
            type="checkbox"
            className={`checkbox checkbox-success ${field.readOnly ? 'checkbox-disabled' : ''}`}
            checked={value || false}
            disabled={field.readOnly}
            onChange={field.readOnly ? undefined : (e) => onChange(e.target.checked)}
          />
        );

      case 'date':
        return (
          <input
            {...commonProps}
            type="date"
            value={value ? new Date(value).toISOString().split('T')[0] : ''}
            onChange={field.readOnly ? undefined : handleChange}
            className="input input-bordered w-full"
            style={{ color: '#111827', WebkitTextFillColor: '#111827' } as React.CSSProperties}
          />
        );

      case 'datetime':
        return (
          <input
            {...commonProps}
            type="datetime-local"
            value={value ? new Date(value).toISOString().slice(0, 16) : ''}
            onChange={field.readOnly ? undefined : handleChange}
            className="input input-bordered w-full"
            style={{ color: '#111827', WebkitTextFillColor: '#111827' } as React.CSSProperties}
          />
        );

      case 'custom':
        if (field.customComponent) {
          const CustomComponent = field.customComponent;
          return (
            <CustomComponent
              value={value}
              onChange={onChange}
              record={editingRecord}
              readOnly={field.readOnly}
              {...(field.customProps || {})}
            />
          );
        }
        return <div className="text-sm text-gray-500">Custom component not defined</div>;
        
      case 'jsonb':
        // For JSONB fields, render as JSON editor (textarea with formatted JSON)
        return (
          <textarea
            className="textarea textarea-bordered w-full font-mono text-sm text-gray-900 placeholder:text-gray-400 !placeholder:text-gray-400 placeholder:opacity-100 admin-drawer-textarea"
            rows={6}
            value={value ? JSON.stringify(value, null, 2) : ''}
            onChange={(e) => {
              try {
                const parsed = e.target.value ? JSON.parse(e.target.value) : null;
                onChange(parsed);
              } catch (err) {
                // Invalid JSON, but let user continue typing
                onChange(e.target.value);
              }
            }}
            readOnly={field.readOnly}
            disabled={field.readOnly}
            placeholder={field.placeholder || 'Enter JSON...'}
          />
        );

      default:
        // Detect Hebrew text for RTL support
        const isRTLText = value && /[\u0590-\u05FF]/.test(String(value));
        const hasInputValue = value !== null && value !== undefined && String(value).length > 0;
        return (
          <input 
            {...commonProps} 
            type={field.type} 
            maxLength={field.maxLength}
            className={`input input-bordered w-full ${field.readOnly ? 'input-disabled bg-gray-100' : ''}`}
            dir={isRTLText ? 'rtl' : 'ltr'}
            style={{ 
              color: '#111827', 
              WebkitTextFillColor: hasInputValue ? '#111827' : undefined,
              textAlign: isRTLText ? 'right' : 'left'
            } as React.CSSProperties}
          />
        );
    }
  };

  const modalExistingId = resolveEditingRecordId(editingRecord?.id) ?? editingRecordIdRef.current;

  return (
    <div className="w-full">
      <style>{`
        .admin-drawer-input::placeholder,
        .admin-drawer-textarea::placeholder {
          color: #9CA3AF !important;
          opacity: 1 !important;
        }
      `}</style>
      {!listHidden && (
      <>
      {/* Header */}
      {!hideTitle && (
        <div className="flex justify-between items-center mb-6">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-2xl font-bold text-base-content">{title}</h2>
              {headerExtra}
            </div>
            {description && <p className="text-base-content/70 mt-1">{description}</p>}
          </div>
          {!hideAddButton && (
            <button
              onClick={() => openModal()}
              className="btn btn-primary gap-2 rounded-full px-5"
            >
              <PlusIcon className="w-5 h-5" />
              Add {title}
            </button>
          )}
        </div>
      )}

      {/* Search and Filters */}
      <div className="mb-4 flex flex-col sm:flex-row gap-4 sm:items-center">
        {/* Search Input */}
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-3">
          <div className="relative w-full max-w-md">
            <input
              type="text"
              placeholder={
                tableName === 'tenants_employee'
                  ? 'Search by name, email, phone, or worker ID…'
                  : `Search ${title}...`
              }
              className="input input-bordered w-full"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              aria-busy={isRefreshing}
            />
            {isRefreshing && (
              <span className="loading loading-spinner loading-sm absolute right-3 top-1/2 -translate-y-1/2 text-primary" />
            )}
          </div>
          {searchBarExtra}
        </div>
        
        {/* Filters */}
        <div className="flex flex-col sm:flex-row gap-2 flex-wrap items-center">
          {filterBar}
          {/* Is Active Filter */}
          {fields.some(f => f.name === 'is_active') && (
            <select
              className="select select-bordered w-full sm:w-32"
              value={isActiveFilter}
              onChange={(e) => setIsActiveFilter(e.target.value)}
            >
              <option value="all">All Status</option>
              <option value="yes">Active</option>
              <option value="no">Inactive</option>
            </select>
          )}
          
          {/* User Active Filter (for tenants_employee table with user_id field) */}
          {/* Temporarily disabled until user_id column is added to database */}
          {/* {tableName === 'tenants_employee' && fields.some(f => f.name === 'user_id') && (
            <select
              className="select select-bordered w-full sm:w-40"
              value={userActiveFilter}
              onChange={(e) => setUserActiveFilter(e.target.value)}
            >
              <option value="all">All User Status</option>
              <option value="yes">Active Users</option>
              <option value="no">Inactive Users</option>
            </select>
          )} */}
          
          {/* Show All Records Toggle */}
          <div className="flex items-center gap-2">
            <input
              type="checkbox"
              className="toggle toggle-primary"
              checked={showAllRecords}
              onChange={(e) => setShowAllRecords(e.target.checked)}
            />
            <span className="text-sm">Show All</span>
          </div>
        </div>
      </div>

      {/* Records Table — avoid overflow-hidden so row shadows aren’t clipped */}
      <div className={`w-full py-2 ${isRefreshing ? 'opacity-70 transition-opacity' : ''}`}>
        {loading ? (
          <div className="flex justify-center py-8">
            <div className="loading loading-spinner loading-lg"></div>
          </div>
        ) : (
          <>
            <div className="overflow-x-auto w-full">
              <table className="table w-full border-separate border-spacing-0">
                <thead className="bg-base-200">
                  <tr>
                    {fields.filter(field => !field.hideInTable).map((field, index) => (
                      <th
                        key={field.name}
                        className={`font-semibold ${
                          index === 0
                            ? 'sticky left-0 z-20 bg-white shadow-[2px_0_8px_-2px_rgba(0,0,0,0.12)]'
                            : ''
                        }`}
                      >
                        {field.label}
                      </th>
                    ))}
                    <th className="font-semibold w-20">Actions</th>
                  </tr>
                </thead>
                  <tbody>
                    {records.map(record => (
                      <tr 
                        key={record.id}
                        className="group cursor-pointer"
                        onClick={() => openModal(record)}
                      >
                        {fields.filter(field => !field.hideInTable).map((field, index) => (
                          <td 
                            key={field.name}
                            className={
                              index === 0
                                ? 'sticky left-0 z-10 bg-white group-hover:bg-white shadow-[2px_0_8px_-2px_rgba(0,0,0,0.12)]'
                                : undefined
                            }
                            onClick={(e) => {
                              // Prevent row click if clicking on boolean toggle
                              if (field.type === 'boolean') {
                                e.stopPropagation();
                              }
                            }}
                          >
                            {field.formatValue ? (
                              field.formatValue(record[field.name], record)
                            ) : field.type === 'boolean' ? (
                              <div 
                                onClick={(e) => {
                                  e.stopPropagation();
                                  e.preventDefault();
                                }}
                                onMouseDown={(e) => {
                                  e.stopPropagation();
                                }}
                              >
                                <input
                                  type="checkbox"
                                  className="toggle toggle-success toggle-sm"
                                  checked={record[field.name] || false}
                                  onChange={(e) => {
                                    e.stopPropagation();
                                    e.preventDefault();
                                    handleToggleBoolean(record, field.name, e.target.checked);
                                  }}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    e.preventDefault();
                                  }}
                                />
                              </div>
                            ) : field.type === 'date' || field.type === 'datetime' ? (
                              new Date(record[field.name]).toLocaleDateString()
                            ) : field.foreignKey ? (
                              (() => {
                                const fkKey = record[field.name] !== null && record[field.name] !== undefined
                                  ? String(record[field.name])
                                  : record[field.name];
                                const fkEntry = foreignKeyData[field.name]?.[fkKey] as
                                  | { label?: string; joinLabel?: string }
                                  | string
                                  | undefined;
                                if (!fkEntry) return record[field.name] || '-';
                                if (typeof fkEntry === 'object' && fkEntry !== null) {
                                  const joinLabel = fkEntry.joinLabel ? ` (${fkEntry.joinLabel})` : '';
                                  return `${fkEntry.label}${joinLabel}`;
                                }
                                return fkEntry;
                              })()
                            ) : field.name === 'bonuses_role' ? (
                              getEmployeeRoleDisplayName(String(record[field.name] ?? ''), '-')
                            ) : field.name === 'preferred_category' && tableName === 'tenants_employee' ? (
                              // Display preferred categories from the separate table
                              preferredCategoryData[record.id]?.length
                                ? preferredCategoryData[record.id].join(', ')
                                : '-'
                            ) : field.name === 'groups' || field.name === 'user_permissions' ? (
                              // Special handling for array fields
                              (() => {
                                const value = record[field.name];
                                if (!value) return '-';
                                if (Array.isArray(value)) {
                                  return value.length > 0 ? value.join(', ') : '-';
                                }
                                if (typeof value === 'string') {
                                  try {
                                    const parsed = JSON.parse(value);
                                    if (Array.isArray(parsed)) {
                                      return parsed.length > 0 ? parsed.join(', ') : '-';
                                    }
                                  } catch {
                                    return value || '-';
                                  }
                                }
                                return value || '-';
                              })()
                            ) : (
                              record[field.name] || '-'
                            )}
                          </td>
                        ))}
                        <td className="w-20">
                          {!hideDeleteButton && (
                            <div className="flex justify-center">
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  openDeleteModal(record);
                                }}
                                className="btn btn-ghost btn-sm text-error"
                                title="Delete"
                              >
                                <TrashIcon className="w-4 h-4" />
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Record Count and Pagination */}
              <div className="flex justify-between items-center mt-4">
                <div className="text-sm text-base-content/70">
                  {showAllRecords ? (
                    `Showing all ${totalRecords} records`
                  ) : (
                    `Showing ${((currentPage - 1) * pageSize) + 1} to ${Math.min(currentPage * pageSize, totalRecords)} of ${totalRecords} records`
                  )}
                </div>
                
                {/* Pagination Controls - Only show when not showing all records */}
                {!showAllRecords && totalPages > 1 && (
                  <div className="flex gap-2">
                    <button
                      onClick={() => setCurrentPage(prev => Math.max(1, prev - 1))}
                      disabled={currentPage === 1}
                      className="btn btn-sm btn-outline"
                    >
                      <ChevronLeftIcon className="w-4 h-4" />
                    </button>
                    <span className="btn btn-sm btn-outline">
                      {currentPage} of {totalPages}
                    </span>
                    <button
                      onClick={() => setCurrentPage(prev => Math.min(totalPages, prev + 1))}
                      disabled={currentPage === totalPages}
                      className="btn btn-sm btn-outline"
                    >
                      <ChevronRightIcon className="w-4 h-4" />
                    </button>
                  </div>
                )}
              </div>
            </>
          )}
      </div>
      </>
      )}

      {/* Add/Edit Drawer */}
      {isModalOpen && (
        <div className={`fixed inset-0 flex ${elevatedDrawer ? 'z-[110]' : listHidden ? 'z-[100]' : 'z-50'}`}>
          {/* Overlay */}
          <div className="fixed inset-0 bg-black/30 transition-opacity duration-300" onClick={closeModal} />
          {/* Drawer */}
          <div className="ml-auto w-full max-w-2xl bg-white h-full shadow-2xl p-0 flex flex-col animate-slideInRight z-50 overflow-y-auto border-l border-gray-200">
            {/* Header */}
            <div className="flex items-center justify-between px-8 pt-8 pb-4 border-b border-gray-100">
              <div>
                <h3 className="text-2xl font-bold text-gray-900">
                  {modalExistingId ? `Edit ${title}` : `Add ${title}`}
                </h3>
                <div className="text-base font-medium text-gray-500 mt-1">
                  {modalExistingId ? 'Update record details' : 'Create new record'}
                </div>
              </div>
              <button className="btn btn-ghost btn-sm" onClick={closeModal}>
                <XMarkIcon className="w-6 h-6" />
              </button>
            </div>

            {/* Form Content */}
            <div className="flex-1 overflow-y-auto p-8">
              <form onSubmit={(e) => {
                e.preventDefault();
                if (!editingRecord) return;
                
                const record: Partial<Record> = { ...editingRecord };
                
                if (modalExistingId) {
                  record.id = modalExistingId;
                } else {
                  delete (record as any).id;
                }
                
                // Add boolean fields from editingRecord, including those with default values
                fields.filter(field => field.type === 'boolean').forEach(field => {
                  // Use value from editingRecord if present, otherwise use defaultValue, otherwise false
                  if (editingRecord[field.name] !== undefined && editingRecord[field.name] !== null) {
                    record[field.name] = editingRecord[field.name];
                  } else if (field.defaultValue !== undefined) {
                    record[field.name] = typeof field.defaultValue === 'function'
                      ? field.defaultValue()
                      : field.defaultValue;
                  } else {
                    record[field.name] = false;
                  }
                });

                // Ensure required fields with defaults are included even if missing
                fields.forEach(field => {
                  if (field.required && field.defaultValue !== undefined && (record[field.name] === null || record[field.name] === undefined || record[field.name] === '')) {
                    record[field.name] = typeof field.defaultValue === 'function'
                      ? field.defaultValue()
                      : field.defaultValue;
                  }
                });
                
                // Ensure fields with defaultValue are included even if hidden (for new records)
                if (!modalExistingId) {
                  fields.forEach(field => {
                    if (field.defaultValue !== undefined && (record[field.name] === null || record[field.name] === undefined)) {
                      record[field.name] = typeof field.defaultValue === 'function'
                        ? field.defaultValue()
                        : field.defaultValue;
                    }
                  });
                }

                saveRecord(record);
              }}>
                <div className="grid grid-cols-1 gap-6">
                  {fields.filter(field => {
                    if (field.type === 'boolean' || field.type === 'custom' || field.type === 'jsonb') return false;
                    if (!modalExistingId) {
                      return field.hideInAdd !== true;
                    }
                    return field.hideInEdit !== true;
                  }).map(field => {
                    // Ensure required fields with defaults are initialized
                    let fieldValue = editingRecord?.[field.name];
                    if (field.required && field.defaultValue !== undefined && (fieldValue === null || fieldValue === undefined || fieldValue === '')) {
                      fieldValue = typeof field.defaultValue === 'function'
                        ? field.defaultValue()
                        : field.defaultValue;
                      // Update editingRecord if needed
                      if (editingRecord && fieldValue !== editingRecord[field.name]) {
                        setEditingRecord(prev => prev ? {
                          ...prev,
                          [field.name]: fieldValue
                        } : null);
                      }
                    }
                    return (
                      <div key={field.name} className="form-control">
                        <label className="label">
                          <span className="label-text font-semibold text-gray-700">
                            {field.label}
                            {field.required && !modalExistingId && <span className="text-error ml-1">*</span>}
                          </span>
                        </label>
                        {renderField(
                          field,
                          fieldValue,
                          (value) => {
                            setEditingRecord(prev => prev ? {
                              ...prev,
                              [field.name]: value
                            } : null);
                          }
                        )}
                      </div>
                    );
                  })}
                  
                  {/* Boolean fields */}
                  {fields.filter(field => {
                    if (field.type !== 'boolean') return false;
                    // If we're adding (no id), check hideInAdd - only show if NOT hidden
                    if (!modalExistingId) {
                      return field.hideInAdd !== true;
                    }
                    return field.hideInEdit !== true;
                  }).map(field => (
                    <div key={field.name} className="form-control">
                      <label className="label">
                        <span className="label-text font-semibold text-gray-700">
                          {field.label}
                          {field.required && !modalExistingId && <span className="text-error ml-1">*</span>}
                        </span>
                      </label>
                      {renderField(
                        field,
                        editingRecord?.[field.name],
                        (value) => {
                          setEditingRecord(prev => prev ? {
                            ...prev,
                            [field.name]: value
                          } : null);
                        }
                      )}
                    </div>
                  ))}
                  
                  {/* Custom and JSONB fields */}
                  {fields.filter(field => {
                    if (field.type !== 'custom' && field.type !== 'jsonb') return false;
                    // If we're adding (no id), check hideInAdd - only show if NOT hidden
                    if (!modalExistingId) {
                      return field.hideInAdd !== true;
                    }
                    return field.hideInEdit !== true;
                  }).map(field => (
                    <div key={field.name} className={field.hideLabel ? 'contents' : 'form-control'}>
                      {!field.hideLabel && (
                      <label className="label">
                        <span className="label-text font-semibold text-gray-700">
                          {field.label}
                          {field.required && !modalExistingId && <span className="text-error ml-1">*</span>}
                        </span>
                      </label>
                      )}
                      {renderField(
                        field,
                        editingRecord?.[field.name],
                        (value) => {
                          setEditingRecord(prev => prev ? {
                            ...prev,
                            [field.name]: value
                          } : null);
                        }
                      )}
                    </div>
                  ))}
                </div>

                {/* Action Buttons */}
                <div className="flex justify-end gap-3 mt-8 pt-6 border-t border-gray-100">
                  <button type="button" onClick={closeModal} className="btn btn-ghost">
                    Cancel
                  </button>
                  <button type="submit" className="btn btn-primary">
                    {modalExistingId ? 'Update' : 'Create'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {isDeleteModalOpen && (
        <div className="modal modal-open">
          <div className="modal-box">
            <h3 className="text-lg font-bold mb-4">Confirm Delete</h3>
            <p className="mb-4">
              Are you sure you want to delete this {title.toLowerCase()}? This action cannot be undone.
            </p>
            <div className="modal-action">
              <button onClick={closeDeleteModal} className="btn btn-ghost">
                Cancel
              </button>
              <button onClick={deleteRecord} className="btn btn-error">
                Delete
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default GenericCRUDManager; 