import React, { useEffect, useState } from 'react';
import { supabase } from '../../lib/supabase';
import { buildApiUrl } from '../../lib/api';
import {
  COMPANY_WHATSAPP_LINE,
  formatWhatsAppLineDisplay,
  mergeWhatsAppBusinessLines,
  receivedWhatsAppLineBadgeText,
  whatsAppLineForMessage,
  type WhatsAppBusinessLine,
} from '../../lib/whatsappBusinessLine';

export function useWhatsAppBusinessLines(): WhatsAppBusinessLine[] {
  const [lines, setLines] = useState<WhatsAppBusinessLine[]>(() => mergeWhatsAppBusinessLines([]));

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { data: sessionData } = await supabase.auth.getSession();
      const token = sessionData.session?.access_token;
      let rows: Array<{
        phone_number_id?: string | null;
        display_phone_number?: string | null;
        status?: string | null;
        employee_id?: number | string | null;
        employee_name?: string | null;
      }> = [];
      if (token) {
        try {
          const response = await fetch(buildApiUrl('/api/whatsapp/coexistence/lines'), {
            headers: { Authorization: `Bearer ${token}` },
          });
          if (response.ok) {
            const body = await response.json();
            if (Array.isArray(body?.lines)) rows = body.lines;
          }
        } catch {
          rows = [];
        }
      }
      if (!rows.length) {
        const { data } = await supabase
          .from('whatsapp_coexistence_numbers')
          .select('phone_number_id, display_phone_number, status, employee_id');
        rows = data || [];
        const employeeIds = [...new Set(rows.map((row) => Number(row.employee_id)).filter((id) => Number.isFinite(id)))];
        const names = new Map<number, string>();
        if (employeeIds.length) {
          const { data: employees } = await supabase
            .from('tenants_employee')
            .select('id, display_name')
            .in('id', employeeIds);
          for (const employee of employees || []) {
            if (employee.display_name) names.set(Number(employee.id), employee.display_name);
          }
        }
        rows = rows.map((row) => ({
          ...row,
          employee_name: names.get(Number(row.employee_id)) || null,
        }));
      }
      if (cancelled || !rows.length) return;
      setLines(mergeWhatsAppBusinessLines(rows));
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  return lines;
}

export function WhatsAppBusinessLineBadge({
  direction,
  businessPhoneNumberId,
  lines,
}: {
  direction: string;
  businessPhoneNumberId?: string | null;
  lines: WhatsAppBusinessLine[];
}) {
  const line = whatsAppLineForMessage(businessPhoneNumberId, lines);
  if (!line.test && line.phoneNumberId === COMPANY_WHATSAPP_LINE.phoneNumberId) return null;

  const outgoing = direction === 'out';
  const display = formatWhatsAppLineDisplay(line.display, line.phoneNumberId);
  const receivedLabel = receivedWhatsAppLineBadgeText(line);
  const receivedText = receivedLabel ? `Sent to ${receivedLabel}` : '';
  const showWaba = !line.test;

  return (
    <span
      className={`${outgoing ? 'mb-1' : 'mt-1'} inline-flex max-w-full items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium leading-none ${
        line.test ? 'bg-amber-100 text-amber-900' : 'bg-white text-base-content/70 shadow-sm'
      }`}
      title={outgoing ? `Sent from ${display || 'WhatsApp number'}` : (receivedText ? `${receivedText} WhatsApp Business` : 'WhatsApp Business')}
    >
      {!outgoing && receivedText ? <span className="truncate">{receivedText}</span> : null}
      {outgoing && display ? <span className="truncate">{display}</span> : null}
      {showWaba ? (
        <span className="shrink-0 rounded-full bg-emerald-600 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-white">
          WABA
        </span>
      ) : null}
      {line.test ? (
        <span className="rounded bg-amber-500 px-1 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-white">
          Test
        </span>
      ) : null}
    </span>
  );
}
