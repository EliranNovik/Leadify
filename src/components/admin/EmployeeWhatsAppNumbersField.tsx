import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDownIcon } from '@heroicons/react/24/outline';
import { FaWhatsapp } from 'react-icons/fa';
import { supabase } from '../../lib/supabase';
import { buildApiUrl } from '../../lib/api';
import { formatWhatsAppLineDisplay } from '../../lib/whatsappBusinessLine';

type ConnectedWhatsAppNumber = {
  id: number;
  phone_number_id: string;
  waba_id: string | null;
  display_phone_number: string | null;
  status: string | null;
  history_sync_status: string | null;
  connected_at: string | null;
};

function formatConnectedNumber(row: ConnectedWhatsAppNumber): string {
  return formatWhatsAppLineDisplay(row.display_phone_number, row.phone_number_id)
    || String(row.display_phone_number || '').trim()
    || row.phone_number_id;
}

function statusLabel(row: ConnectedWhatsAppNumber): string {
  const status = String(row.status || '').trim().toLowerCase();
  if (status === 'test') return 'Test number';
  if (status === 'pending') return 'Pending';
  const history = String(row.history_sync_status || '').trim();
  if (history && history !== 'complete' && history !== 'empty' && history !== 'test number') {
    return history;
  }
  return 'Connected';
}

const EmployeeWhatsAppNumbersField: React.FC<{
  value?: unknown;
  onChange?: (value: unknown) => void;
  record?: Record<string, any> | null;
}> = ({ record }) => {
  const employeeId = Number(record?.id);
  const [numbers, setNumbers] = useState<ConnectedWhatsAppNumber[]>([]);
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!Number.isFinite(employeeId) || employeeId <= 0) {
      setNumbers([]);
      return undefined;
    }
    let cancelled = false;
    (async () => {
      try {
        const { data } = await supabase.auth.getSession();
        const token = data.session?.access_token;
        if (!token) {
          if (!cancelled) setNumbers([]);
          return;
        }
        const response = await fetch(buildApiUrl(`/api/whatsapp/coexistence/employee/${employeeId}`), {
          headers: { Authorization: `Bearer ${token}` },
        });
        const body = await response.json().catch(() => ({}));
        if (cancelled) return;
        setNumbers(Array.isArray(body?.numbers) ? body.numbers : []);
      } catch {
        if (!cancelled) setNumbers([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [employeeId]);

  useEffect(() => {
    if (!open) return undefined;
    const onPointer = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onPointer);
    return () => document.removeEventListener('mousedown', onPointer);
  }, [open]);

  const primary = numbers[0] || null;
  const extraCount = Math.max(0, numbers.length - 1);
  const primaryLabel = useMemo(() => (primary ? formatConnectedNumber(primary) : ''), [primary]);

  if (!primary) return null;

  return (
    <div ref={rootRef} className="form-control">
      <label className="label">
        <span className="label-text font-semibold text-gray-700">WhatsApp number</span>
      </label>
      <div className="relative">
        <div className="flex items-center gap-3 rounded-xl border border-emerald-100 bg-emerald-50/70 px-3 py-2.5">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#25D366] text-white">
            <FaWhatsapp className="h-4 w-4" />
          </span>
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-semibold text-slate-900">{primaryLabel}</div>
            <div className="text-xs text-slate-500">{statusLabel(primary)}</div>
          </div>
          {extraCount > 0 ? (
            <button
              type="button"
              className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-white px-2.5 py-1.5 text-xs font-medium text-emerald-800 hover:bg-emerald-50"
              onClick={() => setOpen((value) => !value)}
              aria-expanded={open}
            >
              {numbers.length} numbers
              <ChevronDownIcon className={`h-4 w-4 transition-transform ${open ? 'rotate-180' : ''}`} />
            </button>
          ) : null}
        </div>
        {open && extraCount > 0 ? (
          <div className="absolute z-20 mt-2 w-full overflow-hidden rounded-xl border border-slate-200 bg-white shadow-lg">
            {numbers.map((row) => (
              <div key={row.id || row.phone_number_id} className="flex items-center justify-between gap-3 border-b border-slate-100 px-3 py-2.5 last:border-b-0">
                <div className="min-w-0">
                  <div className="truncate text-sm font-medium text-slate-900">{formatConnectedNumber(row)}</div>
                  <div className="text-xs text-slate-500">{statusLabel(row)}</div>
                </div>
              </div>
            ))}
          </div>
        ) : null}
      </div>
    </div>
  );
};

export default EmployeeWhatsAppNumbersField;
