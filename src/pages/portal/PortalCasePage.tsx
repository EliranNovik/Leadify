import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import PortalLayout from './PortalLayout';
import { usePortalSession } from './usePortalSession';
import PortalDashboardTab from './tabs/PortalDashboardTab';
import PortalGermanDashboard from './tabs/PortalGermanDashboard';
import PortalAustrianDashboard from './tabs/PortalAustrianDashboard';
import PortalStagesTab from './tabs/PortalStagesTab';
import PortalFinanceTab from './tabs/PortalFinanceTab';
import PortalDocumentsTab from './tabs/PortalDocumentsTab';
import PortalContactsTab from './tabs/PortalContactsTab';
import PortalMeetingsTab from './tabs/PortalMeetingsTab';
import PortalExpertTab from './tabs/PortalExpertTab';
import PortalTabPageTurn from './components/PortalTabPageTurn';
import { PortalTabDataProvider, usePortalTabData } from './context/PortalTabDataContext';
import { PortalLoading } from './components/portalTheme';
import { PortalI18nProvider } from './i18n/PortalI18nProvider';
import type { PortalTabId } from './portalTabTypes';
import {
  portalGetAustrianDashboard,
  portalGetGermanDashboard,
  type PortalAustrianDashboard as PortalAustrianDashboardPayload,
  type PortalGermanDashboard as PortalGermanDashboardPayload,
} from '../../lib/portalApi';
import { isAustrianCitizenshipLead, isGermanCitizenshipLead } from '../../lib/handlingRoles';

export type { PortalTabId } from './portalTabTypes';

const TAB_IDS: PortalTabId[] = [
  'summary',
  'stages',
  'finance',
  'documents',
  'contacts',
  'meetings',
];

const CITIZENSHIP_TAB_IDS: PortalTabId[] = [
  'summary',
  'expert',
  'documents',
  'finance',
  'contacts',
  'meetings',
];

const NAV_LABEL_KEYS: Record<PortalTabId, string> = {
  summary: 'nav.dashboard',
  stages: 'nav.caseStatus',
  expert: 'nav.expert',
  finance: 'nav.payments',
  documents: 'nav.documents',
  contacts: 'nav.contacts',
  meetings: 'nav.appointments',
};

const PortalCaseContent: React.FC<{
  contact: ReturnType<typeof usePortalSession>['contact'];
  refreshSession: () => Promise<void>;
  logout: () => Promise<void>;
  leadSummary: ReturnType<typeof usePortalSession>['leadSummary'];
}> = ({ contact, refreshSession, logout, leadSummary }) => {
  const { t } = useTranslation();
  const [searchParams] = useSearchParams();
  const [activeTab, setActiveTab] = useState<PortalTabId>('summary');
  const [navAction, setNavAction] = useState<{ tab: PortalTabId; action: string } | null>(null);
  const [germanDash, setGermanDash] = useState<PortalGermanDashboardPayload | null>(null);
  const [austrianDash, setAustrianDash] = useState<PortalAustrianDashboardPayload | null>(null);
  const { data, initialLoading, refresh } = usePortalTabData();
  const contactProfileImageUrl = contact?.portal_profile_image_path
    ? data?.contactProfileSignedUrls?.[contact.portal_profile_image_path] ?? null
    : null;

  const reloadCitizenshipDashboards = useCallback(() => {
    Promise.all([
      portalGetGermanDashboard().catch(() => null),
      portalGetAustrianDashboard().catch(() => null),
    ]).then(([germanRow, austrianRow]) => {
      setGermanDash(germanRow);
      setAustrianDash(austrianRow);
    });
  }, []);

  useEffect(() => {
    reloadCitizenshipDashboards();
  }, [leadSummary?.lead_number, reloadCitizenshipDashboards]);

  const categoryLead = {
    category: data?.summary?.category,
    main_category_name: data?.summary?.main_category_name,
    category_name: data?.summary?.category,
  };
  const categoryGerman = isGermanCitizenshipLead(categoryLead);
  const categoryAustrian = isAustrianCitizenshipLead(categoryLead);
  const isGerman = germanDash?.is_german === true || (germanDash == null && categoryGerman && !categoryAustrian);
  const isAustrian =
    !isGerman &&
    (austrianDash?.is_austrian === true || (austrianDash == null && categoryAustrian));
  const isCitizenship = isGerman || isAustrian;
  const tabIds = isCitizenship ? CITIZENSHIP_TAB_IDS : TAB_IDS;

  const navTabs = useMemo(
    () => tabIds.map((id) => ({ id, label: t(NAV_LABEL_KEYS[id]) })),
    [t, tabIds],
  );

  useEffect(() => {
    const tab = searchParams.get('tab');
    if (
      tab === 'meetings'
      || tab === 'summary'
      || tab === 'stages'
      || tab === 'expert'
      || tab === 'finance'
      || tab === 'documents'
      || tab === 'contacts'
    ) {
      setActiveTab(tab as PortalTabId);
    }
  }, [searchParams]);

  useEffect(() => {
    if (isCitizenship && activeTab === 'stages') setActiveTab('summary');
  }, [activeTab, isCitizenship]);

  const goToMeetingsTab = useCallback(() => {
    setActiveTab('meetings');
  }, []);

  const renderTab = useCallback(
    (tab: PortalTabId) => {
      if (initialLoading && !data) {
        return <PortalLoading />;
      }

      switch (tab) {
        case 'summary':
          if (isGerman) {
            return (
              <PortalGermanDashboard
                payload={germanDash?.is_german ? germanDash : null}
                leadSummary={leadSummary}
                applicantFallback={data?.contacts?.contacts?.length ?? null}
                loading={initialLoading && !data && !germanDash}
                onCitizenshipFieldsSaved={reloadCitizenshipDashboards}
              />
            );
          }
          if (isAustrian) {
            return (
              <PortalAustrianDashboard
                payload={austrianDash?.is_austrian ? austrianDash : null}
                leadSummary={leadSummary}
                applicantFallback={data?.contacts?.contacts?.length ?? null}
                loading={initialLoading && !data && !austrianDash}
                onCitizenshipFieldsSaved={reloadCitizenshipDashboards}
              />
            );
          }
          return (
            <PortalDashboardTab
              sessionContact={contact}
              onNavigate={setActiveTab}
              onRequestMeeting={goToMeetingsTab}
              onSessionRefresh={() => void refreshSession()}
            />
          );
        case 'stages':
          return <PortalStagesTab />;
        case 'expert':
          return <PortalExpertTab kind={isAustrian ? 'austrian' : 'german'} />;
        case 'finance':
          return data?.finances ? (
            <PortalFinanceTab
              payments={data.finances.payments ?? []}
              proformas={data.finances.proformas ?? []}
              isLegacy={data.finances.is_legacy}
              navAction={navAction?.tab === 'finance' ? navAction.action : null}
              onNavActionHandled={() => setNavAction(null)}
            />
          ) : (
            <PortalLoading />
          );
        case 'documents':
          return <PortalDocumentsTab sessionContactId={contact?.id ?? null} />;
        case 'contacts':
          return (
            <PortalContactsTab
              onSessionRefresh={() => void refreshSession()}
              sessionContactId={contact?.id}
              navAction={navAction?.tab === 'contacts' ? navAction.action : null}
              onNavActionHandled={() => setNavAction(null)}
              includeAssignedTeam={isCitizenship}
            />
          );
        case 'meetings':
          return data?.meetings ? (
            <PortalMeetingsTab
              meetings={data.meetings.meetings ?? []}
              sessionContactId={contact?.id ?? null}
              onMeetingsChange={() => void refresh('meetings')}
              navAction={navAction?.tab === 'meetings' ? navAction.action : null}
              onNavActionHandled={() => setNavAction(null)}
            />
          ) : (
            <PortalLoading />
          );
        default:
          return null;
      }
    },
    [
      contact,
      data,
      austrianDash,
      germanDash,
      goToMeetingsTab,
      initialLoading,
      isAustrian,
      isCitizenship,
      isGerman,
      leadSummary,
      navAction,
      refresh,
      refreshSession,
      reloadCitizenshipDashboards,
    ],
  );

  const tabTurn = useMemo(
    () => <PortalTabPageTurn activeTab={activeTab} tabOrder={tabIds} renderTab={renderTab} />,
    [activeTab, renderTab, tabIds],
  );

  return (
    <PortalLayout
      leadSummary={leadSummary}
      contact={contact}
      contactProfileImageUrl={contactProfileImageUrl}
      onLogout={logout}
      onSettings={() => setActiveTab('contacts')}
      navTabs={navTabs}
      activeNavTab={activeTab}
      onNavTabChange={(tabId) => {
        setNavAction(null);
        setActiveTab(tabId as PortalTabId);
      }}
      onNavAction={(tabId, actionId) => {
        setActiveTab(tabId as PortalTabId);
        setNavAction({ tab: tabId as PortalTabId, action: actionId });
      }}
      hamburgerNav={isCitizenship}
      flagStripe={isGerman ? 'german' : isAustrian ? 'austrian' : null}
    >
      {tabTurn}
    </PortalLayout>
  );
};

const PortalCasePageInner: React.FC = () => {
  const { loading, valid, leadSummary, contact, logout, refresh, leadRef } = usePortalSession(true);

  if (loading) {
    return (
      <div className="min-h-[100dvh] flex items-center justify-center bg-gradient-to-b from-[#f7f7fb] to-[#f1f2f6]">
        <PortalLoading />
      </div>
    );
  }

  if (!valid) return null;

  return (
    <PortalTabDataProvider leadRef={leadRef} leadSummary={leadSummary}>
      <PortalCaseContent
        contact={contact}
        refreshSession={refresh}
        logout={logout}
        leadSummary={leadSummary}
      />
    </PortalTabDataProvider>
  );
};

const PortalCasePage: React.FC = () => (
  <PortalI18nProvider>
    <PortalCasePageInner />
  </PortalI18nProvider>
);

export default PortalCasePage;
