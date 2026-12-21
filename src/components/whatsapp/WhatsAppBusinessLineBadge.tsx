import React, { useEffect, useState } from 'react';
import { supabase } from '../../lib/supabase';
import {
  COMPANY_WHATSAPP_LINE,
  mergeWhatsAppBusinessLines,
  whatsAppLineForMessage,
  type WhatsAppBusinessLine,
} from '../../lib/whatsappBusinessLine';

export function useWhatsAppBusinessLines(): WhatsAppBusinessLine[] {
  const [lines, setLines] = useState<WhatsAppBusinessLine[]>(() => mergeWhatsAppBusinessLines([]));

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { data } = await supabase
        .from('whatsapp_coexistence_numbers')
        .select('phone_number_id, display_phone_number, status, employee_id');
      if (cancelled || !data?.length) return;
      const employeeIds = [...new Set(data.map((row) => Number(row.employee_id)).filter((id) => Number.isFinite(id)))];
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
      if (cancelled) return;
      setLines(mergeWhatsAppBusinessLines(data.map((row) => ({
        ...row,
        employee_name: names.get(Number(row.employee_id)) || null,
        employee_id: row.employee_id,
      }))));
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
  const employeeName = line.employeeName || '';
  const showWaba = !outgoing && !line.test;

  return (
    <span
      className={`mb-1 inline-flex max-w-full items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium leading-none ${
        line.test ? 'bg-amber-100 text-amber-900' : 'bg-white text-base-content/70 shadow-sm'
      }`}
      title={outgoing ? `Sent from ${line.display}` : `Sent to ${line.display}`}
    >
      {employeeName ? <span className="truncate">{employeeName}</span> : null}
      {employeeName ? <span aria-hidden="true">·</span> : null}
      <span className="truncate">{line.display}</span>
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
