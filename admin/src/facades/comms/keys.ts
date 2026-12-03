export const customerCommsKeys = {
  all: ['customer-comms'] as const,
  /** Every Inbox list, whatever its criteria. */
  conversationLists: ['customer-comms', 'conversations'] as const,
  conversations: (filters: Record<string, string>) => ['customer-comms', 'conversations', filters] as const,
  draftApproval: (id: string) => ['customer-comms', 'conversation', id, 'draft-approval'] as const,
  conversation: (id: string) => ['customer-comms', 'conversation', id] as const,
  conversationLifecycle: (id: string, stream: string) =>
    ['customer-comms', 'conversation', id, 'lifecycle', stream] as const,
  crmSuggestions: (id: string) => ['customer-comms', 'conversation', id, 'crm-suggestions'] as const,
  conversationServiceRequests: (id: string) => ['customer-comms', 'conversation', id, 'service-requests'] as const,
  conversationRecords: (id: string) => ['customer-comms', 'conversation', id, 'records'] as const,
  conversationTickets: (id: string) => ['customer-comms', 'conversation', id, 'tickets'] as const,
  sender: (teamKey: string | null, identityId: string, anchorId: string, endpointId?: string) =>
    ['customer-comms', 'sender', teamKey, identityId, anchorId, endpointId] as const,
  messages: (id: string) => ['customer-comms', 'messages', id] as const,
  endpoints: () => ['customer-comms', 'endpoints'] as const,
  assignees: (id: string) => ['customer-comms', 'assignees', id] as const,
  translationSettings: () => ['customer-comms', 'translation-settings'] as const,
  messageTranslation: (conversationId: string, messageId: string, targetLanguage: string | null) =>
    ['customer-comms', 'message-translation', conversationId, messageId, targetLanguage] as const,
  grants: (id: string) => ['customer-comms', 'grants', id] as const,
  grantCandidates: (id: string) => ['customer-comms', 'grant-candidates', id] as const,
  accountActivity: (id: string | undefined, threadId: string | null) =>
    ['customer-comms', 'account-activity', id, threadId] as const,
  accountActivityHistory: (id: string) => ['customer-comms', 'account-activity-history', id] as const,
  endpointAgents: (id: string) => ['customer-comms', 'endpoint-agents', id] as const,
  endpointAgentCandidates: (id: string) => ['customer-comms', 'endpoint-agent-candidates', id] as const,
  /** Every agent's Clients channels list, whatever the agent or team. */
  agentChannelLists: ['customer-comms', 'agent-channels'] as const,
  agentChannels: (agentId: string, teamId: string | null) =>
    ['customer-comms', 'agent-channels', agentId, teamId] as const,
  endpointServices: (id: string) => ['customer-comms', 'endpoint-services', id] as const,
  metaStatus: () => ['customer-comms', 'meta', 'status'] as const,
  whatsAppStatus: () => ['customer-comms', 'whatsapp-status'] as const,
  /** The numbers a person may connect for one audience, in their selected team. */
  smsNumbers: (userId: string | null | undefined, teamId: string | null | undefined, audience: string) =>
    ['customer-comms', 'sms-numbers', userId, teamId, audience] as const,
  personalSms: (userId: string | null | undefined, teamId: string | null | undefined, endpointId: string) =>
    ['customer-comms', 'personal-sms', userId, teamId, endpointId] as const,
  websiteChat: (endpointId: string) => ['customer-comms', 'website-chat', endpointId] as const,
  websiteChatFolders: (endpointId: string) => ['customer-comms', 'website-chat', endpointId, 'folders'] as const,
  metaConnectSession: (id: string) => ['customer-comms', 'meta', 'connect', id] as const,
  accountAttention: ['customer-comms', 'counts', 'account-attention'] as const,
  countsRoot: ['customer-comms', 'counts'] as const,
  counts: (teamId: string) => ['customer-comms', 'counts', teamId] as const,
  stageCounts: (teamId: string) => ['customer-comms', 'counts', 'stages', teamId] as const,

  // Clients › Outreach: a send, a cancel or a resume refreshes the list, the
  // open batch, its recipients and every doorway that names a batch at once.
  outreach: ['customer-comms', 'outreach'] as const,
  outreachBatches: (filter: string) => ['customer-comms', 'outreach', 'batches', filter] as const,
  outreachBatch: (id: string) => ['customer-comms', 'outreach', 'batch', id] as const,
  outreachRecipients: (id: string, state: string, query: string) =>
    ['customer-comms', 'outreach', 'batch', id, 'recipients', state, query] as const,
  outreachTemplates: (channel: string) => ['customer-comms', 'outreach', 'templates', channel] as const,
  outreachTemplate: (id: string) => ['customer-comms', 'outreach', 'template', id] as const,

  // Clients › Outbox: an answer refreshes the menu's counts, the open list,
  // the item and every request card or conversation doorway at once.
  outbox: ['customer-comms', 'outbox'] as const,
  outboxSummary: ['customer-comms', 'outbox', 'summary'] as const,
  outboxItems: (filter: string) => ['customer-comms', 'outbox', 'items', filter] as const,
  outboxItem: (id: string) => ['customer-comms', 'outbox', 'item', id] as const,
  outboxLifecycle: ['customer-comms', 'outbox', 'lifecycle'] as const,
  outboxVersions: (id: string, version: number, status: string) =>
    ['customer-comms', 'outbox', 'item', id, 'versions', version, status] as const,
  outboxVersion: (id: string, version: number) =>
    ['customer-comms', 'outbox', 'item', id, 'version', version] as const,
  outboxRequest: (id: string) => ['customer-comms', 'outbox', 'request', id] as const,
  outboxEmailSenders: ['customer-comms', 'outbox', 'email-senders'] as const,
  appleBusiness: (teamId: string | undefined) => ['customer-comms', 'apple-business', teamId] as const,

  // Everything the Dashboard draws sits under one root, so Refresh refetches
  // exactly the cards on screen and nothing else.
  overview: ['customer-comms', 'overview'] as const,
  overviewQueue: (tab: string, page: number, teamId: string) =>
    ['customer-comms', 'overview', 'queue', tab, page, teamId] as const,
  overviewTeam: (teamId: string) => ['customer-comms', 'overview', 'team', teamId] as const,
  overviewTrend: (days: number, timeZone: string, teamId: string) =>
    ['customer-comms', 'overview', 'trend', days, timeZone, teamId] as const,
  overviewLifecycle: (teamId: string, identity?: string) =>
    ['customer-comms', 'overview', 'lifecycle', teamId, ...(identity === undefined ? [] : [identity])] as const,
  stages: (teamId: string, identity: string) => ['customer-comms', 'overview', 'stages', teamId, identity] as const,
}

// Canonical Task events refresh every Clients Task projection, including the live people picker.
export const clientTaskKeys = {
  all: ['tasks', 'clients'] as const,
  preview: (identity: string, query: string) => ['tasks', 'clients', 'preview', identity, query] as const,
  list: (identity: string, query: string) => ['tasks', 'clients', 'list', identity, query] as const,
  detail: (identity: string, id: string) => ['tasks', 'clients', 'detail', identity, id] as const,
  people: (identity: string) => ['tasks', 'clients', 'people', identity] as const,
}
