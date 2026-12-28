import type { CompanyLineConversationKeys } from './whatsappContactPanel';
import { cloneCompanyLineConversationKeys } from './whatsappContactPanel';
import type {
  WhatsAppConversationIdScope,
  WhatsAppConversationIndexState,
} from './whatsappPageLoadHelpers';

export type WhatsAppOlderScopeCache = {
  newLeadIds: string[];
  uniqueLeadIds: string[];
  uniqueLegacyIds: string[];
  uniqueContactIds: number[];
};

export type WhatsAppPageCache = {
  conversationIndex: WhatsAppConversationIndexState | null;
  conversationFilterKey: string;
  companyLineKeys: CompanyLineConversationKeys | null;
  companyLineKeysFailed: boolean;
  archivedContactKeys: string[];
  hasArchived: boolean;
  olderChatsCompleteByTab: { my: boolean; all: boolean };
  remainingOlderByTab: { my: WhatsAppOlderScopeCache | null; all: WhatsAppOlderScopeCache | null };
};

const emptyCache = (): WhatsAppPageCache => ({
  conversationIndex: null,
  conversationFilterKey: '',
  companyLineKeys: null,
  companyLineKeysFailed: false,
  archivedContactKeys: [],
  hasArchived: false,
  olderChatsCompleteByTab: { my: false, all: false },
  remainingOlderByTab: { my: null, all: null },
});

let cache: WhatsAppPageCache = emptyCache();

export function whatsappConversationFilterKey(opts: {
  showMyContactsOnly: boolean;
  employeeId?: number | null;
  employeeName?: string | null;
}): string {
  if (!opts.showMyContactsOnly) return 'all';
  return `my:${String(opts.employeeId ?? '')}:${String(opts.employeeName || '').trim().toLowerCase()}`;
}

export function serializeConversationIdScope(scope: WhatsAppConversationIdScope): WhatsAppOlderScopeCache {
  return {
    newLeadIds: [...scope.newLeadIds],
    uniqueLeadIds: Array.from(scope.uniqueLeadIds),
    uniqueLegacyIds: Array.from(scope.uniqueLegacyIds),
    uniqueContactIds: Array.from(scope.uniqueContactIds),
  };
}

export function deserializeConversationIdScope(
  cached: WhatsAppOlderScopeCache | null | undefined,
): WhatsAppConversationIdScope {
  return {
    newLeadIds: [...(cached?.newLeadIds || [])],
    uniqueLeadIds: new Set(cached?.uniqueLeadIds || []),
    uniqueLegacyIds: new Set(cached?.uniqueLegacyIds || []),
    uniqueContactIds: new Set(cached?.uniqueContactIds || []),
  };
}

export function readWhatsAppPageCache(): WhatsAppPageCache {
  return {
    ...cache,
    archivedContactKeys: [...cache.archivedContactKeys],
    companyLineKeys: cache.companyLineKeys
      ? cloneCompanyLineConversationKeys(cache.companyLineKeys)
      : null,
    olderChatsCompleteByTab: { ...cache.olderChatsCompleteByTab },
    remainingOlderByTab: {
      my: cache.remainingOlderByTab.my
        ? {
            newLeadIds: [...cache.remainingOlderByTab.my.newLeadIds],
            uniqueLeadIds: [...cache.remainingOlderByTab.my.uniqueLeadIds],
            uniqueLegacyIds: [...cache.remainingOlderByTab.my.uniqueLegacyIds],
            uniqueContactIds: [...cache.remainingOlderByTab.my.uniqueContactIds],
          }
        : null,
      all: cache.remainingOlderByTab.all
        ? {
            newLeadIds: [...cache.remainingOlderByTab.all.newLeadIds],
            uniqueLeadIds: [...cache.remainingOlderByTab.all.uniqueLeadIds],
            uniqueLegacyIds: [...cache.remainingOlderByTab.all.uniqueLegacyIds],
            uniqueContactIds: [...cache.remainingOlderByTab.all.uniqueContactIds],
          }
        : null,
    },
  };
}

export function writeWhatsAppPageCache(patch: Partial<WhatsAppPageCache>) {
  cache = {
    ...cache,
    ...patch,
    archivedContactKeys: patch.archivedContactKeys
      ? [...patch.archivedContactKeys]
      : cache.archivedContactKeys,
    companyLineKeys: patch.companyLineKeys
      ? cloneCompanyLineConversationKeys(patch.companyLineKeys)
      : patch.companyLineKeys === null
        ? null
        : cache.companyLineKeys,
    olderChatsCompleteByTab: patch.olderChatsCompleteByTab
      ? { ...patch.olderChatsCompleteByTab }
      : cache.olderChatsCompleteByTab,
    remainingOlderByTab: patch.remainingOlderByTab
      ? {
          my: patch.remainingOlderByTab.my,
          all: patch.remainingOlderByTab.all,
        }
      : cache.remainingOlderByTab,
  };
}

export function resetWhatsAppPageCache() {
  cache = emptyCache();
}
