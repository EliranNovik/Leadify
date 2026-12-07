import React, { useEffect, useState } from 'react';
import {
  AcademicCapIcon,
  BanknotesIcon,
  CalendarDaysIcon,
  ChevronDownIcon,
  DocumentTextIcon,
  FlagIcon,
  IdentificationIcon,
  Squares2X2Icon,
  UserGroupIcon,
} from '@heroicons/react/24/outline';
import { useTranslation } from 'react-i18next';
import PublicPageContactButtons from '../../components/public/PublicPageContactButtons';
import type { PortalContact, PortalLeadSummary } from '../../lib/portalApi';
import { PORTAL_SHELL_CLASS } from './components/portalTheme';
import PortalProfileMenu from './components/PortalProfileMenu';
import PortalNotifications from './components/PortalNotifications';
import PortalFooter from './components/PortalFooter';
import PortalAppLanguageSwitcher from './components/PortalAppLanguageSwitcher';

export type PortalNavTab = { id: string; label: string };

const PORTAL_NAV_MENUS: Record<string, { id: string; labelKey: string }[]> = {
  meetings: [
    { id: 'create', labelKey: 'nav.actions.meetings.create' },
    { id: 'past', labelKey: 'nav.actions.meetings.past' },
  ],
  contacts: [{ id: 'create', labelKey: 'nav.actions.contacts.create' }],
  finance: [
    { id: 'paid', labelKey: 'nav.actions.finance.paid' },
    { id: 'due', labelKey: 'nav.actions.finance.due' },
    { id: 'invoices', labelKey: 'nav.actions.finance.invoices' },
    { id: 'taxReceipts', labelKey: 'nav.actions.finance.taxReceipts' },
  ],
};

const PORTAL_NAV_ICONS: Record<string, React.ComponentType<{ className?: string }>> = {
  summary: Squares2X2Icon,
  applicants: IdentificationIcon,
  stages: FlagIcon,
  expert: AcademicCapIcon,
  finance: BanknotesIcon,
  documents: DocumentTextIcon,
  contacts: UserGroupIcon,
  meetings: CalendarDaysIcon,
};

type Props = {
  leadSummary: PortalLeadSummary | null;
  contact: PortalContact | null;
  contactProfileImageUrl?: string | null;
  onLogout: () => void;
  onSettings?: () => void;
  navTabs?: PortalNavTab[];
  activeNavTab?: string;
  onNavTabChange?: (tabId: string) => void;
  onNavAction?: (tabId: string, actionId: string) => void;
  /** Put every section behind a hamburger on desktop as well as mobile. */
  hamburgerNav?: boolean;
  /** Thin flag ribbon at the top of citizenship dashboards. */
  flagStripe?: 'german' | 'austrian' | null;
  children: React.ReactNode;
};

function PortalMenuToggle({
  open,
  onClick,
  label,
}: {
  open: boolean;
  onClick: () => void;
  label: string;
}) {
  return (
    <button
      type="button"
      className="portal-menu-toggle"
      onClick={onClick}
      aria-expanded={open}
      aria-label={label}
    >
      <span className={`portal-menu-toggle-bars ${open ? 'is-open' : ''}`} aria-hidden>
        <span />
        <span />
        <span />
      </span>
    </button>
  );
}

const PortalLayout: React.FC<Props> = ({
  leadSummary,
  contact,
  contactProfileImageUrl,
  onLogout,
  onSettings,
  navTabs,
  activeNavTab,
  onNavTabChange,
  onNavAction,
  hamburgerNav = false,
  flagStripe = null,
  children,
}) => {
  const { t } = useTranslation();
  const coverKey = `portal::${leadSummary?.lead_number || 'case'}::${contact?.name || 'user'}`;
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [expandedNavId, setExpandedNavId] = useState<string | null>(null);
  const hasNav = Boolean(navTabs?.length && onNavTabChange);
  const hamburgerEverywhere = hasNav && hamburgerNav;

  useEffect(() => {
    setMobileNavOpen(false);
  }, [activeNavTab]);

  useEffect(() => {
    if (!mobileNavOpen) setExpandedNavId(null);
  }, [mobileNavOpen]);

  useEffect(() => {
    if (!mobileNavOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileNavOpen(false);
    };
    document.addEventListener('keydown', onKeyDown);
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = '';
    };
  }, [mobileNavOpen]);

  const selectTab = (tabId: string) => {
    onNavTabChange?.(tabId);
    setMobileNavOpen(false);
  };

  const dashboardWash = activeNavTab === 'summary' && !hamburgerNav;

  const renderNavItems = (opts?: { onPick?: () => void }) =>
    navTabs!.map((tab) => {
      const active = activeNavTab === tab.id;
      const menu = PORTAL_NAV_MENUS[tab.id];
      const expanded = expandedNavId === tab.id;
      const Icon = PORTAL_NAV_ICONS[tab.id];
      return (
        <div key={tab.id} className="flex flex-col">
          <div
            className={`flex w-full items-stretch rounded-2xl transition-colors duration-200 ${
              active
                ? 'bg-[#16161d] text-white shadow-[0_12px_28px_rgba(22,22,29,0.18)]'
                : 'text-[#3f3f48] hover:bg-white'
            }`}
          >
            <button
              type="button"
              onClick={() => {
                selectTab(tab.id);
                opts?.onPick?.();
              }}
              className="flex min-w-0 flex-1 items-center gap-3 px-3.5 py-2.5 text-start"
            >
              {Icon ? (
                <Icon
                  className={`h-6 w-6 shrink-0 ${active ? 'text-white/70' : 'text-[#8b8b94]'}`}
                />
              ) : null}
              <span className={`min-w-0 truncate text-[15px] tracking-tight ${active ? 'font-semibold' : 'font-medium'}`}>
                {tab.label}
              </span>
            </button>
            {menu?.length ? (
              <button
                type="button"
                className={`inline-flex w-11 shrink-0 items-center justify-center ${
                  active ? 'text-white/80' : 'text-[#9a9aa3]'
                }`}
                aria-expanded={expanded}
                aria-label={expanded ? t('layout.menuClose') : t('layout.menuOpen')}
                onClick={(e) => {
                  e.stopPropagation();
                  setExpandedNavId((current) => (current === tab.id ? null : tab.id));
                }}
              >
                <ChevronDownIcon
                  className={`h-4 w-4 shrink-0 transition-transform duration-200 ${expanded ? 'rotate-180' : ''}`}
                />
              </button>
            ) : null}
          </div>
          {menu?.length && expanded ? (
            <div className="ms-8 mt-1 mb-2 flex flex-col gap-0.5 border-s border-[rgba(20,20,30,0.08)] ps-3">
              {menu.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className="rounded-lg px-2 py-2 text-start text-sm font-medium text-[#5c5c66] transition-colors hover:bg-white hover:text-[#16161d]"
                  onClick={() => {
                    onNavAction?.(tab.id, item.id);
                    setMobileNavOpen(false);
                    opts?.onPick?.();
                  }}
                >
                  {t(item.labelKey)}
                </button>
              ))}
            </div>
          ) : null}
        </div>
      );
    });

  const drawerInner = (
    <>
      <div className="flex items-center justify-between px-4 pt-5 pb-3">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.28em] text-[#9a9aa3]">
            {t('layout.menuKicker')}
          </p>
          <p className="mt-1 text-lg font-semibold tracking-tight text-[#16161d]">
            Decker Pex
          </p>
        </div>
        <PortalMenuToggle
          open
          onClick={() => setMobileNavOpen(false)}
          label={t('layout.menuClose')}
        />
      </div>
      <nav className="flex-1 overflow-y-auto px-3 pb-4 pt-2" aria-label={t('nav.ariaCaseSections')}>
        <div className="flex flex-col gap-1">{renderNavItems()}</div>
      </nav>
      {leadSummary?.lead_number ? (
        <div className="border-t border-[rgba(20,20,30,0.06)] px-5 py-4">
          <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-[#9a9aa3]">
            {t('layout.menuCase')}
          </p>
          <p className="mt-1 text-sm font-semibold text-[#16161d]">{leadSummary.lead_number}</p>
        </div>
      ) : null}
    </>
  );

  return (
    <div
      className={`${PORTAL_SHELL_CLASS} flex flex-col ${dashboardWash ? 'portal-dashboard-wash' : ''} ${
        flagStripe === 'german'
          ? 'portal-german-flag-stripe'
          : flagStripe === 'austrian'
            ? 'portal-austrian-flag-stripe'
            : ''
      }`}
    >
      {/* Mobile header */}
      <header className="sticky top-0 z-30 bg-[#f7f7fb] md:hidden">
        <div className="relative flex w-full items-center gap-2 px-2 py-2">
          {hasNav ? (
            <PortalMenuToggle
              open={mobileNavOpen}
              onClick={() => setMobileNavOpen((open) => !open)}
              label={mobileNavOpen ? t('layout.menuClose') : t('layout.menuOpen')}
            />
          ) : null}

          <img
            src="/DPL-LOGO1.png"
            alt={t('layout.logoAlt')}
            className="h-8 w-auto max-w-[96px] shrink-0 object-contain"
          />

          <div className="flex-1" />

          <PortalAppLanguageSwitcher />

          {contact?.name ? (
            <PortalProfileMenu
              name={contact.name}
              leadNumber={leadSummary?.lead_number}
              imageUrl={contactProfileImageUrl}
              stableKey={coverKey}
              onLogout={onLogout}
              onSettings={onSettings}
              showIdentity={false}
            />
          ) : null}

          {/* Last on the row, so the bell is in the corner and its list opens inside the screen. */}
          {hasNav ? (
            <PortalNotifications
              onNavigate={(tabId) => selectTab(tabId)}
              storageKey={leadSummary?.lead_number}
            />
          ) : null}
        </div>
      </header>

      {/* Desktop header — same grey as the page, so it does not read as a white bar. */}
      <header className="sticky top-0 z-40 hidden h-14 w-full items-center gap-3 overflow-visible bg-[#f7f7fb] px-4 md:flex lg:px-6">
        {hamburgerEverywhere ? (
          <PortalMenuToggle
            open={mobileNavOpen}
            onClick={() => setMobileNavOpen((open) => !open)}
            label={mobileNavOpen ? t('layout.menuClose') : t('layout.menuOpen')}
          />
        ) : null}
        <img
          src="/DPL-LOGO1.png"
          alt={t('layout.logoAlt')}
          className="h-8 w-auto max-w-[130px] shrink-0 object-contain lg:h-9 lg:max-w-[140px]"
        />

        {hasNav && !hamburgerEverywhere ? (
          <nav
            className="mx-auto flex min-w-0 flex-wrap items-center justify-center gap-x-2"
            aria-label={t('nav.ariaCaseSections')}
          >
            {navTabs!.map((tab) => {
              const active = activeNavTab === tab.id;
              const menu = PORTAL_NAV_MENUS[tab.id];
              const tabButton = (
                <button
                  type="button"
                  onClick={() => selectTab(tab.id)}
                  className={`inline-flex shrink-0 items-center gap-1 border-b-2 px-2 py-1 text-xs transition-colors lg:px-3 lg:py-1.5 lg:text-sm ${
                    active
                      ? 'border-blue-900 font-semibold text-blue-900'
                      : 'border-transparent font-medium text-[#747684] hover:text-[#16161d]'
                  }`}
                >
                  {tab.label}
                  {menu?.length ? (
                    <ChevronDownIcon className="h-3.5 w-3.5 shrink-0 transition-transform group-hover:rotate-180" />
                  ) : null}
                </button>
              );
              if (!menu?.length) return <React.Fragment key={tab.id}>{tabButton}</React.Fragment>;
              return (
                <div key={tab.id} className="group relative">
                  {tabButton}
                  <div className="invisible absolute left-1/2 top-full z-50 w-52 -translate-x-1/2 pt-2 opacity-0 transition group-hover:visible group-hover:opacity-100 group-focus-within:visible group-focus-within:opacity-100">
                    <div className="rounded-2xl bg-white py-1.5 shadow-[0_16px_40px_rgba(15,23,42,0.14)] ring-1 ring-black/5">
                      {menu.map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          className="block w-full px-4 py-2.5 text-start text-sm font-medium text-[#16161d] transition-colors hover:bg-[#f4f5f8]"
                          onClick={() => onNavAction?.(tab.id, item.id)}
                        >
                          {t(item.labelKey)}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              );
            })}
          </nav>
        ) : (
          <div className="mx-auto" />
        )}

        <div className="flex shrink-0 items-center gap-2 lg:gap-3">
          <PortalAppLanguageSwitcher />
          {contact?.name ? (
            <PortalProfileMenu
              name={contact.name}
              leadNumber={leadSummary?.lead_number}
              imageUrl={contactProfileImageUrl}
              stableKey={coverKey}
              onLogout={onLogout}
              onSettings={onSettings}
            />
          ) : null}
          {hasNav ? (
            <PortalNotifications
              onNavigate={(tabId) => selectTab(tabId)}
              storageKey={leadSummary?.lead_number}
            />
          ) : null}
        </div>
      </header>

      {hasNav && mobileNavOpen && hamburgerEverywhere ? (
        <>
          <button
            type="button"
            className="portal-nav-overlay fixed inset-0 z-50 bg-[#16161d]/35 backdrop-blur-[2px]"
            aria-label={t('layout.menuClose')}
            onClick={() => setMobileNavOpen(false)}
          />
          <aside className="portal-nav-drawer fixed inset-y-0 start-0 z-50 flex w-[min(100%,19.5rem)] flex-col overflow-hidden rounded-e-3xl bg-[#fbfbfd] shadow-[20px_0_60px_rgba(15,23,42,0.16)]">
            {drawerInner}
          </aside>
        </>
      ) : null}

      {hasNav && mobileNavOpen && !hamburgerEverywhere ? (
        <div className="portal-nav-drawer fixed inset-0 z-50 flex flex-col bg-[#fbfbfd] md:hidden">
          {drawerInner}
        </div>
      ) : null}

      <main className="w-full flex-1 overflow-visible px-2 py-6 pb-[max(2.5rem,env(safe-area-inset-bottom,0px))] md:px-10 md:py-8 md:pb-12">
        {children}
      </main>

      <PortalFooter tone="gray" logoSrc="/DPL-LOGO1.png" />

      <PublicPageContactButtons
        gradient
        needHelpLabel={t('common.needHelp')}
        contactUsLabel={t('common.contactUs')}
        whatsappLabel={t('common.teamContact.whatsApp')}
        emailLabel={t('common.teamContact.email')}
        callLabel={t('common.teamContact.call')}
      />
    </div>
  );
};

export default PortalLayout;
