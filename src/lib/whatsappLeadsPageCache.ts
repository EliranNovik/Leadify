export type WhatsAppLeadsPageCache = {
  leads: any[];
  selectedLead: any | null;
  messages: any[];
  messagesPhone: string | null;
  archivedPhones: string[];
  employees: any[];
  intakeRuntime: any | null;
  testConversationLead: any | null;
  testConversationLeads: any[];
  showChat: boolean;
  hasList: boolean;
  hasArchived: boolean;
};

const emptyCache = (): WhatsAppLeadsPageCache => ({
  leads: [],
  selectedLead: null,
  messages: [],
  messagesPhone: null,
  archivedPhones: [],
  employees: [],
  intakeRuntime: null,
  testConversationLead: null,
  testConversationLeads: [],
  showChat: false,
  hasList: false,
  hasArchived: false,
});

let cache: WhatsAppLeadsPageCache = emptyCache();

export function readWhatsAppLeadsPageCache(): WhatsAppLeadsPageCache {
  const fallback = emptyCache();
  return {
    ...fallback,
    ...cache,
    leads: Array.isArray(cache.leads) ? cache.leads : fallback.leads,
    messages: Array.isArray(cache.messages) ? cache.messages : fallback.messages,
    archivedPhones: Array.isArray(cache.archivedPhones) ? cache.archivedPhones : fallback.archivedPhones,
    employees: Array.isArray(cache.employees) ? cache.employees : fallback.employees,
    testConversationLeads: Array.isArray(cache.testConversationLeads)
      ? cache.testConversationLeads
      : cache.testConversationLead
        ? [cache.testConversationLead]
        : fallback.testConversationLeads,
  };
}

export function writeWhatsAppLeadsPageCache(patch: Partial<WhatsAppLeadsPageCache>) {
  cache = { ...cache, ...patch };
}
