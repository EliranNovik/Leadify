import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
import PortalApplicantsPage from './tabs/PortalApplicantsPage';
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
  'applicants',
  'expert',
  'documents',
  'finance',
  'contacts',
  'meetings',
];

const NAV_LABEL_KEYS: Record<PortalTabId, string> = {
  summary: 'nav.dashboard',
  applicants: 'nav.applicants',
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
  const [citizenshipDashLoaded, setCitizenshipDashLoaded] = useState(false);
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
      setCitizenshipDashLoaded(true);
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
      || tab === 'applicants'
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
    if (!isCitizenship && activeTab === 'applicants') setActiveTab('summary');
    if (isCitizenship && activeTab === 'stages') setActiveTab('summary');
  }, [activeTab, isCitizenship]);

  const goToMeetingsTab = useCallback(() => {
    setActiveTab('meetings');
  }, []);

  const openApplicantsPage = useCallback(() => {
    setActiveTab('applicants');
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
                onOpenApplicants={openApplicantsPage}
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
                onOpenApplicants={openApplicantsPage}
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
        case 'applicants':
          return (
            <PortalApplicantsPage
              onBack={() => setActiveTab('summary')}
              kind={isAustrian ? 'austrian' : 'german'}
              currentStageSlug={
                isAustrian
                  ? austrianDash?.current_stage_slug
                  : germanDash?.current_stage_slug
              }
              stageLoaded={citizenshipDashLoaded}
            />
          );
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
      citizenshipDashLoaded,
      germanDash,
      goToMeetingsTab,
      initialLoading,
      isAustrian,
      isCitizenship,
      isGerman,
      leadSummary,
      navAction,
      openApplicantsPage,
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
  const debugPortalCaseRenderStart = performance.now();
  // #region agent log
  const debugPortalCaseSlowLogs = useRef(0);
  useEffect(() => {
    const ms = Math.round(performance.now() - debugPortalCaseRenderStart);
    const first = debugPortalCaseSlowLogs.current === 0;
    if ((first || ms > 80) && debugPortalCaseSlowLogs.current < 8) {
      debugPortalCaseSlowLogs.current += 1;
      fetch('http://127.0.0.1:7749/ingest/9c9678ba-e2f1-4674-912c-04bfd28cdf03',{method:'POST',headers:{'Content-Type':'application/json','X-Debug-Session-Id':'c66c1d'},body:JSON.stringify({sessionId:'c66c1d',hypothesisId:'H19',location:'PortalCasePage.tsx:render',message:'portal case render',data:{ms,path:window.location.pathname},timestamp:Date.now()})}).catch(()=>{});
    }
  });
  // #endregion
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
