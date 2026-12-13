import React, { useState, useEffect } from 'react';
import { supabase } from '../lib/supabase';
import { toast } from 'react-hot-toast';
import { getStageName, getStageColour } from '../lib/stageUtils';
import { isInHighlights } from '../lib/highlightsUtils';
import ClientHeader from './ClientHeader';
import InfoTab from './client-tabs/InfoTab';
import ExternalUserMarketingTab from './external/ExternalUserMarketingTab';
import {
  InformationCircleIcon,
  MegaphoneIcon,
  XMarkIcon,
} from '@heroicons/react/24/outline';
import type { Client } from '../types/client';

interface ExternalUserLeadDetailsModalProps {
  isOpen: boolean;
  onClose: () => void;
  leadId: string | number;
  leadName?: string;
  /** Full page under the external header. Search results open this instead of the overlay. */
  variant?: 'modal' | 'page';
}

interface FetchedLead {
  id: string;
  lead_number: string;
  name: string;
  email?: string;
  phone?: string;
  category?: string;
  topic?: string;
  stage: string;
  handler_stage?: string;
  created_at: string;
  balance?: number;
  balance_currency?: string;
  lead_type?: 'new' | 'legacy';
  master_id?: string | number | null;
  [key: string]: any;
}

const ExternalUserLeadDetailsModal: React.FC<ExternalUserLeadDetailsModalProps> = ({
  isOpen,
  onClose,
  leadId,
  leadName,
  variant = 'modal',
}) => {
  const [selectedClient, setSelectedClient] = useState<FetchedLead | null>(null);
  const [loading, setLoading] = useState(true);
  const [allEmployees, setAllEmployees] = useState<any[]>([]);
  const [isInHighlightsState, setIsInHighlightsState] = useState(false);
  const [isSuperuser, setIsSuperuser] = useState(false);
  const [nextDuePayment, setNextDuePayment] = useState<any>(null);
  const [isSubLead, setIsSubLead] = useState(false);
  const [isMasterLead, setIsMasterLead] = useState(false);
  const [masterLeadNumber, setMasterLeadNumber] = useState<string | null>(null);
  const [subLeadsCount, setSubLeadsCount] = useState(0);
  const [detailTab, setDetailTab] = useState<'info' | 'marketing'>('info');

  const fetchReferenceData = async () => {
    try {
      const { data: employeesData } = await supabase
        .from('tenants_employee')
        .select('id, display_name, official_name, photo_url, photo')
        .order('display_name');
      if (employeesData) setAllEmployees(employeesData);

      const { data: { user } } = await supabase.auth.getUser();
      if (user) {
        const { data: userData } = await supabase
          .from('users')
          .select('is_superuser')
          .eq('auth_id', user.id)
          .single();
        if (userData) setIsSuperuser(Boolean(userData.is_superuser));
      }
    } catch (error) {
      console.error('Error fetching reference data:', error);
    }
  };

  const fetchLead = async () => {
    if (!leadId) return;
    setLoading(true);
    try {
      const leadIdStr = String(leadId);
      const isLegacy = leadIdStr.startsWith('legacy_');
      const actualLeadId = isLegacy ? leadIdStr.replace('legacy_', '') : leadIdStr;

      if (isLegacy) {
        const legacyIdNum = parseInt(actualLeadId, 10);
        const { data: legacyLeadData, error: legacyError } = await supabase
          .from('leads_lead')
          .select('*')
          .eq('id', legacyIdNum)
          .single();
        if (legacyError) throw legacyError;
        if (legacyLeadData) {
          const lead: FetchedLead = {
            ...legacyLeadData,
            id: `legacy_${legacyLeadData.id}`,
            lead_number: String(legacyLeadData.id),
            name: legacyLeadData.name || 'Unknown',
            email: legacyLeadData.email,
            phone: legacyLeadData.phone,
            category: legacyLeadData.category,
            topic: legacyLeadData.topic,
            stage: String(legacyLeadData.stage || ''),
            handler_stage: String(legacyLeadData.stage || ''),
            created_at: legacyLeadData.cdate || '',
            balance: legacyLeadData.total || 0,
            balance_currency: '₪',
            lead_type: 'legacy',
            master_id: legacyLeadData.master_id,
          };
          setSelectedClient(lead);
          const highlightsState = await isInHighlights(parseInt(actualLeadId, 10), true);
          setIsInHighlightsState(highlightsState);
        }
      } else {
        const { data: newLeadData, error: newLeadError } = await supabase
          .from('leads')
          .select('*')
          .eq('id', actualLeadId)
          .single();
        if (newLeadError) throw newLeadError;
        if (newLeadData) {
          const lead: FetchedLead = {
            ...newLeadData,
            id: String(newLeadData.id),
            lead_number: newLeadData.lead_number || String(newLeadData.id),
            name: newLeadData.name || 'Unknown',
            email: newLeadData.email,
            phone: newLeadData.phone,
            category: newLeadData.category,
            topic: newLeadData.topic,
            stage: String(newLeadData.stage || ''),
            handler_stage: String(newLeadData.stage || ''),
            created_at: newLeadData.created_at || '',
            balance: newLeadData.balance || 0,
            balance_currency: newLeadData.balance_currency || '₪',
            lead_type: 'new',
            master_id: newLeadData.master_id,
          };
          setSelectedClient(lead);
          const highlightsState = await isInHighlights(actualLeadId, false);
          setIsInHighlightsState(highlightsState);
        }
      }
    } catch (error: any) {
      console.error('Error fetching lead:', error);
      toast.error('Failed to load lead details');
    } finally {
      setLoading(false);
    }
  };

  const active = variant === 'page' || isOpen;

  useEffect(() => {
    if (active && leadId) {
      setDetailTab('info');
      fetchReferenceData();
      fetchLead();
    } else if (active && !leadId) {
      setLoading(false);
    }
  }, [active, leadId]);

  const getEmployeeDisplayName = (id: string | number | null | undefined): string => {
    if (!id) return '---';
    const employee = allEmployees.find((emp: any) => {
      const empId = typeof emp.id === 'bigint' ? Number(emp.id) : emp.id;
      const searchId = typeof id === 'string' ? parseInt(id, 10) : id;
      if (Number.isNaN(Number(searchId))) return false;
      return empId === searchId || Number(empId) === Number(searchId);
    });
    return employee?.display_name || '---';
  };

  const getStageBadge = (stage: string | number, anchor?: 'badge' | 'mobile' | 'desktop') => {
    const stageStr = String(stage);
    const stageName = getStageName(stageStr);
    const stageColor = getStageColour(stageStr);
    return (
      <span
        className="inline-flex items-center px-3 py-1 rounded-full text-sm font-semibold"
        style={{ backgroundColor: stageColor, color: '#ffffff' }}
      >
        {stageName}
      </span>
    );
  };

  const currentStageName = selectedClient ? getStageName(String(selectedClient.stage)) : '';
  const refreshClientData = async (_clientId: number | string) => {
    await fetchLead();
  };
  const updateLeadStage = async (_newStage: string) => {
    // Read-only for external users; no-op or optional toast
  };
  const handleStartCase = () => {};
  const handleActivation = async () => {};

  if (!active) return null;

  const normalizedLead = selectedClient
    ? { ...selectedClient, id: String(selectedClient.id || '') }
    : null;

  const clientForInfoTab: Client | null = normalizedLead ? (normalizedLead as Client) : null;

  const shellClass =
    variant === 'page'
      ? 'min-h-full bg-gray-100 px-4 py-5 dark:bg-base-300 md:px-8 md:py-6'
      : 'fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black bg-opacity-50';
  const panelClass =
    variant === 'page'
      ? 'mx-auto flex w-full max-w-6xl flex-col gap-4'
      : 'my-4 flex max-h-[95vh] w-full max-w-[95vw] flex-col rounded-lg bg-white shadow-xl';

  return (
    <div
      className={shellClass}
      onClick={variant === 'page' ? undefined : onClose}
    >
      <div
        className={panelClass}
        onClick={(e) => e.stopPropagation()}
      >
        {variant === 'modal' ? (
          <div className="flex items-center justify-between p-4 border-b border-gray-200 flex-shrink-0">
            <h2 className="text-xl font-bold text-gray-900">
              {leadName || selectedClient?.name || 'Lead Details'}
            </h2>
            <button onClick={onClose} className="btn btn-sm btn-circle btn-ghost" type="button">
              <XMarkIcon className="w-5 h-5" />
            </button>
          </div>
        ) : null}

        <div className={variant === 'page' ? 'flex flex-col gap-4' : 'flex-1 overflow-y-auto p-6 min-h-0'}>
          {loading ? (
            <div className="flex items-center justify-center h-64">
              <div className="text-center">
                <div className="loading loading-spinner loading-lg text-primary" />
                <p className="mt-4 text-gray-600">Loading lead details...</p>
              </div>
            </div>
          ) : normalizedLead && clientForInfoTab ? (
            <div className={variant === 'page' ? 'space-y-4' : 'space-y-8'}>
              <div className={variant === 'page' ? 'rounded-2xl bg-white p-4 shadow-sm dark:bg-base-100 md:p-6' : 'border-b border-gray-200 pb-8'}>
                <ClientHeader
                  selectedClient={normalizedLead}
                  refreshClientData={refreshClientData}
                  isSubLead={isSubLead}
                  masterLeadNumber={masterLeadNumber}
                  isMasterLead={isMasterLead}
                  subLeadsCount={subLeadsCount}
                  nextDuePayment={nextDuePayment}
                  setIsBalanceModalOpen={() => {}}
                  currentStageName={currentStageName}
                  handleStartCase={handleStartCase}
                  updateLeadStage={updateLeadStage}
                  isInHighlightsState={isInHighlightsState}
                  isSuperuser={isSuperuser}
                  setShowDeleteModal={() => {}}
                  duplicateContacts={[]}
                  setIsDuplicateDropdownOpen={() => {}}
                  isDuplicateDropdownOpen={false}
                  setShowSubLeadDrawer={() => {}}
                  handleActivation={handleActivation}
                  setShowUnactivationModal={() => {}}
                  renderStageBadge={() => getStageBadge(normalizedLead.stage)}
                  getEmployeeDisplayName={getEmployeeDisplayName}
                  allEmployees={allEmployees}
                  hideHistoryAndTimeline
                  hidePinnedInteractions
                  hideActionsDropdown
                  hideTotalValueBadge
                  disableCategoryModal
                />
              </div>
              <div className={variant === 'page' ? 'rounded-2xl bg-white p-4 shadow-sm dark:bg-base-100 md:p-6' : 'pt-4'}>
                <div
                  role="tablist"
                  aria-label="Lead details"
                  className="mb-5 inline-flex w-full max-w-md rounded-full bg-gray-100 p-1 sm:w-auto"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={detailTab === 'info'}
                    onClick={() => setDetailTab('info')}
                    className={`flex flex-1 items-center justify-center gap-2 rounded-full px-4 py-2 text-sm font-semibold transition sm:flex-none ${
                      detailTab === 'info'
                        ? 'bg-white text-gray-900 shadow-sm'
                        : 'text-gray-500 hover:text-gray-800'
                    }`}
                  >
                    <InformationCircleIcon className="h-4 w-4" />
                    Client Information
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={detailTab === 'marketing'}
                    onClick={() => setDetailTab('marketing')}
                    className={`flex flex-1 items-center justify-center gap-2 rounded-full px-4 py-2 text-sm font-semibold transition sm:flex-none ${
                      detailTab === 'marketing'
                        ? 'bg-white text-gray-900 shadow-sm'
                        : 'text-gray-500 hover:text-gray-800'
                    }`}
                  >
                    <MegaphoneIcon className="h-4 w-4" />
                    Marketing
                  </button>
                </div>
                {detailTab === 'info' ? (
                  <div className="[&_[data-client-tab-title]]:hidden">
                    <InfoTab
                      client={clientForInfoTab}
                      allEmployees={allEmployees}
                      readOnly
                    />
                  </div>
                ) : (
                  <ExternalUserMarketingTab lead={normalizedLead} />
                )}
              </div>
            </div>
          ) : (
            <div className="flex items-center justify-center h-64">
              <p className="text-gray-600">Lead not found</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default ExternalUserLeadDetailsModal;
