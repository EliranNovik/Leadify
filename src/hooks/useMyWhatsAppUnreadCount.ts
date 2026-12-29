import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuthContext } from '../contexts/AuthContext';
import { buildApiUrl } from '../lib/api';
import { supabase } from '../lib/supabase';
import {
  MY_WHATSAPP_UNREAD_CHANGED_EVENT,
  cloudApiLineIdsFromNumbers,
  cloudApiUnreadSinceFromNumbers,
  countUnreadOnCloudApiLines,
} from '../lib/whatsappMyUnread';
import { useRealtimeRefresh } from './useRealtimeRefresh';

async function authHeader(): Promise<Record<string, string>> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  return token ? { Authorization: `Bearer ${token}` } : {};
}

export function useMyWhatsAppUnreadCount(): number {
  const { supabaseSessionReady } = useAuthContext();
  const [count, setCount] = useState(0);
  const [lineIds, setLineIds] = useState<string[]>([]);
  const lineIdsRef = useRef<string[]>([]);
  lineIdsRef.current = lineIds;

  const refresh = useCallback(async () => {
    if (!supabaseSessionReady) {
      setCount(0);
      setLineIds([]);
      return;
    }
    try {
      const response = await fetch(buildApiUrl('/api/whatsapp/coexistence/mine'), {
        headers: await authHeader(),
      });
      if (!response.ok) {
        setCount(0);
        setLineIds([]);
        return;
      }
      const body = await response.json().catch(() => ({}));
      const numbers = body.numbers || [];
      const ids = cloudApiLineIdsFromNumbers(numbers);
      setLineIds(ids);
      if (!ids.length) {
        setCount(0);
        return;
      }
      setCount(await countUnreadOnCloudApiLines(supabase, ids, cloudApiUnreadSinceFromNumbers(numbers)));
    } catch {
      setCount(0);
      setLineIds([]);
    }
  }, [supabaseSessionReady]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    const onChanged = () => {
      void refresh();
    };
    window.addEventListener(MY_WHATSAPP_UNREAD_CHANGED_EVENT, onChanged);
    return () => window.removeEventListener(MY_WHATSAPP_UNREAD_CHANGED_EVENT, onChanged);
  }, [refresh]);

  useRealtimeRefresh({
    channelName: 'my-whatsapp-unread',
    enabled: supabaseSessionReady && lineIds.length > 0,
    debounceMs: 300,
    tables: [
      {
        table: 'whatsapp_messages',
        match: (payload) => {
          const row = (payload.new || payload.old) as { business_phone_number_id?: string | null } | null;
          const phoneNumberId = String(row?.business_phone_number_id || '').trim();
          return Boolean(phoneNumberId && lineIdsRef.current.includes(phoneNumberId));
        },
      },
    ],
    onChange: () => refresh(),
  });

  return count;
}
