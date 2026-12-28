import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import { ChevronDownIcon, NoSymbolIcon } from '@heroicons/react/24/outline';
import { getSoftStageBadgeStyle, getStageColour, getStageName } from '../../lib/stageUtils';
import type { WhatsAppPanelContact, WhatsAppPanelLead } from '../../lib/whatsappContactPanel';

type WhatsAppConnectedMenuProps = {
  leads: WhatsAppPanelLead[];
  contacts: WhatsAppPanelContact[];
  conversationKey?: string;
  /** Fired when a connected lead row is chosen (e.g. close the WhatsApp overlay). */
  onLeadClick?: () => void;
};

const EMPTY_LEADS: WhatsAppPanelLead[] = [];
const EMPTY_CONTACTS: WhatsAppPanelContact[] = [];

const WhatsAppConnectedMenu: React.FC<WhatsAppConnectedMenuProps> = ({
  leads,
  contacts,
  conversationKey,
  onLeadClick,
}) => {
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [menuStyle, setMenuStyle] = useState<React.CSSProperties>({});
  const leadItems = leads.length ? leads : EMPTY_LEADS;
  const contactItems = contacts.length ? contacts : EMPTY_CONTACTS;

  useEffect(() => {
    setOpen(false);
  }, [conversationKey]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (buttonRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      setOpen(false);
    };
    const timer = window.setTimeout(() => {
      document.addEventListener('pointerdown', onPointerDown);
    }, 0);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('pointerdown', onPointerDown);
    };
  }, [open]);

  if (!leadItems.length && !contactItems.length) return null;

  const placeMenu = () => {
    const rect = buttonRef.current?.getBoundingClientRect();
    if (!rect) return;
    const width = Math.min(360, Math.max(240, window.innerWidth - 16));
    const left = Math.min(Math.max(8, rect.right - width), window.innerWidth - width - 8);
    const top = rect.bottom + 8;
    setMenuStyle({
      position: 'fixed',
      top,
      left,
      width,
      maxHeight: Math.min(320, Math.max(120, window.innerHeight - top - 8)),
      zIndex: 10050,
    });
  };

  return (
    <div className="relative shrink-0">
      <button
        ref={buttonRef}
        type="button"
        className="inline-flex h-7 items-center gap-1 rounded-full border-0 bg-gray-100 px-3 text-xs font-medium text-gray-600 hover:bg-gray-200"
        aria-expanded={open}
        aria-haspopup="menu"
        onClick={(event) => {
          event.preventDefault();
          event.stopPropagation();
          placeMenu();
          setOpen((current) => !current);
        }}
      >
        Connected
        <ChevronDownIcon className="h-3.5 w-3.5" />
      </button>
      {open && createPortal(
        <div
          ref={menuRef}
          role="menu"
          style={menuStyle}
          className="overflow-y-auto rounded-xl border border-gray-200 bg-white py-2 shadow-lg"
        >
          {leadItems.length > 0 && (
            <div className="px-3 pb-1 text-[11px] font-semibold uppercase tracking-wide text-gray-400">
              Leads
            </div>
          )}
          {leadItems.map((lead) => {
            const stageName = lead.stage ? getStageName(lead.stage) : '';
            const stageStyle = lead.stage ? getSoftStageBadgeStyle(getStageColour(lead.stage), lead.stage) : null;
            return (
              <Link
                key={lead.key}
                to={lead.path}
                role="menuitem"
                className={`flex flex-col px-3 py-2 ${lead.inactive ? 'bg-gray-100 text-gray-500 hover:bg-gray-200' : 'hover:bg-gray-50'}`}
                onClick={() => {
                  setOpen(false);
                  onLeadClick?.();
                }}
              >
                <span className="flex min-w-0 items-center gap-2">
                  {lead.inactive ? <NoSymbolIcon className="h-4 w-4 shrink-0 text-gray-400" aria-label="Unactivated" /> : null}
                  <span className={`min-w-0 truncate text-sm font-medium ${lead.inactive ? 'text-gray-500' : 'text-gray-900'}`}>{lead.name}</span>
                  {stageStyle && stageName ? (
                    <span
                      className="max-w-[9rem] shrink-0 truncate rounded-full px-2 py-0.5 text-[10px] font-medium leading-4"
                      style={{ backgroundColor: stageStyle.backgroundColor, color: stageStyle.color }}
                      title={stageName}
                    >
                      {stageName}
                    </span>
                  ) : null}
                </span>
                <span className="truncate font-mono text-xs text-gray-500">{lead.number}</span>
              </Link>
            );
          })}
          {contactItems.length > 0 && (
            <div className="px-3 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wide text-gray-400">
              Contacts
            </div>
          )}
          {contactItems.map((contact) => (
            <Link
              key={contact.id}
              to={contact.path}
              role="menuitem"
              className="block truncate px-3 py-2 text-sm text-gray-900 hover:bg-gray-50"
              onClick={() => setOpen(false)}
            >
              {contact.name}
            </Link>
          ))}
        </div>,
        document.body,
      )}
    </div>
  );
};

export default WhatsAppConnectedMenu;
