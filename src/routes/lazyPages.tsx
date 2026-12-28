import { lazy } from 'react';

/** Route-level code splitting — one chunk per import for smaller initial JS on mobile. */
export const LazyDashboard = lazy(() => import('../components/Dashboard'));
export const LazyMeetings = lazy(() => import('../components/Meetings'));
export const LazyClients = lazy(() => import('../components/Clients'));
export const LazyLeadSearchPage = lazy(() => import('../pages/LeadSearchPage'));
export const LazyExpertPage = lazy(() => import('../components/ExpertPage'));
export const LazyCalendarPage = lazy(() => import('../components/CalendarPage'));
export const LazyWaitingForPriceOfferPage = lazy(() => import('../components/WaitingForPriceOfferPage'));
export const LazyCreateNewLead = lazy(() => import('../components/CreateNewLead'));
export const LazyLoginPage = lazy(() => import('../components/LoginPage'));
export const LazyOutlookCalendarPage = lazy(() => import('../components/OutlookCalendarPage'));
export const LazyPipelinePage = lazy(() => import('../components/PipelinePage'));
export const LazyNewCasesPage = lazy(() => import('../pages/NewCasesPage'));
export const LazyNewHandlerCasesPage = lazy(() => import('../pages/NewHandlerCasesPage'));
export const LazyHandlerManagementPage = lazy(() => import('../pages/HandlerManagementPage'));
export const LazyMyCasesPage = lazy(() => import('../pages/MyCasesPage'));
export const LazyCasePipelinePage = lazy(() => import('../pages/CasePipelinePage'));
export const LazyRetainerHandlerCasesPage = lazy(() => import('../pages/RetainerHandlerCasesPage'));
export const LazyCaseManagerPageNew = lazy(() => import('../components/CaseManagerPageNew'));
export const LazyCaseDetailsPage = lazy(() => import('../pages/CaseDetailsPage'));
export const LazyDoubleLeadsPage = lazy(() => import('../pages/DoubleLeadsPage'));
export const LazyAdminPage = lazy(() => import('../components/admin/AdminPage'));
export const LazyTeamsPage = lazy(() => import('../pages/TeamsPage'));
export const LazyWhatsAppPage = lazy(() => import('../pages/WhatsAppPage'));
export const LazyWhatsAppCoexistencePage = lazy(() => import('../pages/WhatsAppCoexistencePage'));
export const LazyWhatsAppWabaAccountsPage = lazy(() =>
  import('../pages/WhatsAppCoexistencePage').then((module) => ({ default: module.WhatsAppWabaAccountsPage })),
);
export const LazyWhatsAppLeadsPage = lazy(() => import('../pages/WhatsAppLeadsPage'));
export const LazyEmailThreadLeadPage = lazy(() => import('../pages/EmailThreadLeadPage'));
export const LazyCollectionPage = lazy(() => import('../pages/CollectionPage'));
export const LazyMyPerformancePage = lazy(() => import('../pages/MyPerformancePage'));
export const LazyProformaViewPage = lazy(() => import('../pages/ProformaViewPage'));
export const LazyProformaLegacyViewPage = lazy(() => import('../pages/ProformaLegacyViewPage'));
export const LazyProformaLegacyCreatePage = lazy(() => import('../pages/ProformaLegacyCreatePage'));
export const LazyReportsPage = lazy(() => import('../pages/ReportsPage'));
export const LazyExternalFirmsReportPage = lazy(() => import('../pages/ExternalFirmsReportPage'));
export const LazyCollectionFinancesReport = lazy(() => import('../pages/CollectionFinancesReport'));
export const LazyCollectionDueReportPage = lazy(() => import('../pages/CollectionDueReportPage'));
export const LazyCloserSuperPipelinePage = lazy(() => import('../pages/CloserSuperPipelinePage'));
export const LazySalesContributionPage = lazy(() => import('../pages/SalesContributionPage'));
export const LazySimpleContributionReportPage = lazy(() => import('../pages/SimpleContributionReportPage'));
export const LazyEditContractsPage = lazy(() => import('../pages/EditContractsPage'));
export const LazyReassignLeadsPage = lazy(() => import('../pages/ReassignLeadsPage'));
export const LazyEmployeeUnavailabilitiesReport = lazy(() => import('../pages/EmployeeUnavailabilitiesReport'));
export const LazyHrManagementPage = lazy(() => import('../pages/HrManagementPage'));
export const LazyFinanceManagementPage = lazy(() => import('../pages/FinanceManagementPage'));
export const LazyEmployeeSalariesReport = lazy(() => import('../pages/EmployeeSalariesReport'));
export const LazyEmployeeInfoReport = lazy(() => import('../pages/EmployeeInfoReport'));
export const LazyEmployeeLeadReportingPage = lazy(() => import('../pages/EmployeeLeadReportingPage'));
export const LazyEmployeeLeadAllocationsReportPage = lazy(() =>
  import('../pages/EmployeeLeadAllocationsReportPage'),
);
export const LazyLeadsManagementReportPage = lazy(() =>
  import('../pages/LeadsManagementReportPage'),
);
export const LazyLeadManagementDetailPage = lazy(() =>
  import('../pages/LeadManagementDetailPage'),
);
export const LazyEmployeeLeadCostPage = lazy(() => import('../pages/EmployeeLeadCostPage'));
export const LazyHoursAllocationAreaPage = lazy(() => import('../pages/HoursAllocationAreaPage'));
export const LazyHoursAllocationEmployeePage = lazy(() => import('../pages/HoursAllocationEmployeePage'));
export const LazySubcontractorFeesReportPage = lazy(() =>
  import('../pages/SubcontractorFeesReportPage'),
);
export const LazyPaymentAttemptsReportPage = lazy(() =>
  import('../pages/PaymentAttemptsReportPage'),
);
export const LazyLeadsReportPage = lazy(() => import('../pages/LeadsReportPage'));
export const LazyTagsManagerPage = lazy(() => import('../pages/TagsManagerPage'));
export const LazyExternalUserAccessLogsPage = lazy(() => import('../pages/ExternalUserAccessLogsPage'));
export const LazyExternalUserHomePage = lazy(() => import('../pages/ExternalUserHomePage'));
export const LazyExternalUserLeadPage = lazy(() => import('../pages/ExternalUserLeadPage'));
export const LazyExternalUserSettingsPage = lazy(() => import('../pages/ExternalUserSettingsPage'));
export const LazyExternalReportsPage = lazy(() => import('../pages/ExternalReportsPage'));
export const LazyMasterLeadPage = lazy(() => import('../components/MasterLeadPage'));
export const LazySettingsPage = lazy(() => import('../pages/SettingsPage'));
export const LazyTimelinePage = lazy(() => import('../components/TimelinePage'));
export const LazyHistoryPage = lazy(() => import('../components/HistoryPage'));
export const LazyScheduleMeetingPage = lazy(() => import('../pages/ScheduleMeetingPage'));
export const LazyRescheduleMeetingPage = lazy(() => import('../pages/RescheduleMeetingPage'));
export const LazyContractPage = lazy(() => import('../components/ContractPage'));
export const LazyWordDocumentPage = lazy(() => import('../components/WordDocumentPage'));
export const LazyPublicWordDocumentView = lazy(() => import('../pages/PublicWordDocumentView'));
export const LazyHrEmployeeContractPage = lazy(() => import('../pages/HrEmployeeContractPage'));
export const LazyHrRecruitmentContractPage = lazy(() => import('../pages/HrRecruitmentContractPage'));
export const LazyHrRecruitmentCandidatePage = lazy(() => import('../pages/HrRecruitmentCandidatePage'));
export const LazyRecruitmentScheduleMeetingPage = lazy(
  () => import('../pages/RecruitmentScheduleMeetingPage'),
);
export const LazyRecruitmentRescheduleMeetingPage = lazy(
  () => import('../pages/RecruitmentRescheduleMeetingPage'),
);
export const LazyExternalFirmContractPage = lazy(() => import('../pages/ExternalFirmContractPage'));
export const LazyPublicProformaViewPage = lazy(() => import('../pages/PublicProformaViewPage'));
export const LazyPublicProformaLegacyViewPage = lazy(() => import('../pages/PublicProformaLegacyViewPage'));
export const LazyPublicContractView = lazy(() => import('../pages/PublicContractView'));
export const LazyPublicHrEmployeeContractView = lazy(() => import('../pages/PublicHrEmployeeContractView'));
export const LazyPublicRecruitmentContractView = lazy(
  () => import('../pages/PublicRecruitmentContractView'),
);
export const LazyPublicFirmContractView = lazy(() => import('../pages/PublicFirmContractView'));
export const LazyPublicLegacyContractView = lazy(() => import('../pages/PublicLegacyContractView'));
export const LazyPaymentPage = lazy(() => import('../pages/PaymentPage'));
export const LazyPaymentSuccessPage = lazy(() =>
  import('../pages/PaymentResultPage').then((m) => ({ default: m.PaymentSuccessPage }))
);
export const LazyPaymentFailedPage = lazy(() =>
  import('../pages/PaymentResultPage').then((m) => ({ default: m.PaymentFailedPage }))
);
export const LazyPaymentCancelledPage = lazy(() =>
  import('../pages/PaymentResultPage').then((m) => ({ default: m.PaymentCancelledPage }))
);
export const LazyCTIPopupPage = lazy(() => import('../pages/CTIPopupPage'));
export const LazyRMQMessagesPage = lazy(() => import('../pages/RMQMessagesPage'));
export const LazyProformaCreatePage = lazy(() => import('../pages/ProformaCreatePage'));
export const LazyAboutPage = lazy(() => import('../pages/AboutPage'));
export const LazyDocumentsPage = lazy(() => import('../pages/DocumentsPage'));
export const LazyDocumentsDrivePage = lazy(() => import('../pages/DocumentsDrivePage'));
export const LazyContactPage = lazy(() => import('../pages/ContactPage'));
export const LazyContactBridgePage = lazy(() => import('../pages/ContactBridgePage'));
export const LazyDuplicateContactsPage = lazy(() => import('../pages/DuplicateContactsPage'));
export const LazyHowItWorksPage = lazy(() => import('../pages/HowItWorksPage'));
export const LazyMeetingSummaryTestPage = lazy(() => import('../pages/MeetingSummaryTestPage'));
export const LazySimpleTestPage = lazy(() => import('../pages/SimpleTestPage'));
export const LazyDebugTestPage = lazy(() => import('../pages/DebugTestPage'));
export const LazyBoiExchangeRatesTestPage = lazy(() => import('../pages/BoiExchangeRatesTestPage'));
export const LazyEmployeePerformancePage = lazy(() => import('../pages/EmployeePerformancePage'));
export const LazyCallsLedgerPage = lazy(() => import('../pages/CallsLedgerPage'));
export const LazySchedulerToolPage = lazy(() => import('../pages/SchedulerToolPage'));
export const LazySignedSalesReportPage = lazy(() => import('../pages/SignedSalesReportPage'));
export const LazyOrganizationPage = lazy(() => import('../pages/OrganizationPage'));
export const LazyMyProfilePage = lazy(() => import('../pages/MyProfilePage'));
export const LazyPublicProfilePage = lazy(() => import('../pages/PublicProfilePage'));
export const LazyBusinessCardPage = lazy(() => import('../pages/BusinessCardPage'));
export const LazyPoaPage = lazy(() => import('../pages/PoaPage'));
export const LazyPoaDocumentEditor = lazy(() => import('../components/poa/PoaDocumentEditor'));
export const LazyPortalLoginPage = lazy(() => import('../pages/portal/PortalLoginPage'));
export const LazyPortalAboutPage = lazy(() => import('../pages/portal/PortalAboutPage'));
export const LazyPortalCasePage = lazy(() => import('../pages/portal/PortalCasePage'));
export const LazyPublicBookingPage = lazy(() => import('../pages/PublicBookingPage'));
export const LazyEntryKioskPage = lazy(() => import('../pages/EntryKioskPage'));
export const LazyClockInEntryPage = lazy(() => import('../pages/ClockInEntryPage'));
export const LazyInternalMeetingDocumentsPage = lazy(() => import('../pages/InternalMeetingDocumentsPage'));
export const LazyRmqAiControlPage = lazy(() => import('../pages/RmqAiControlPage'));
export const LazySmartScanPage = lazy(() => import('../pages/SmartScanPage'));
export const LazyCommunicationsInboxPage = lazy(() => import('../pages/CommunicationsInboxPage'));
