/** Feature-owned catalogs loaded by the shared i18next instance. */
export const translationNamespaces = [
  'sms',
  'accountMenu', 'shell', 'projects', 'settings', 'nativeShell', 'common', 'feedback', 'inbox',
  'auth', 'search', 'knowledgeFinder', 'knowledgeContent', 'spreadsheet',
  'channels', 'agentConversations', 'agents', 'agentPage', 'opsBudget', 'operations', 'billing', 'triggers',
  'mailConnections', 'comms', 'workflows', 'taskSets', 'apps', 'browserCloud', 'announcements',
  'workflowTools', 'settingsConnections', 'deepWater', 'deepCrm', 'dashboards', 'executors',
  'hubspotSync', 'statusSentences', 'specialistTeams', 'commsCrm', 'commsSavedReplies', 'modelTiers',
  'agentSetup',
  'agentStore',
  'computersHome',
  'computerPage',
  'aiModels',
] as const

export type TranslationNamespace = (typeof translationNamespaces)[number]
