/** Feature-owned catalogs loaded by the shared i18next instance. */
export const translationNamespaces = [
  'sms', 'toolFeedback', 'platformSkills',
  'accountMenu', 'shell', 'projects', 'settings', 'nativeShell', 'common', 'feedback', 'inbox',
  'auth', 'search', 'knowledgeFinder', 'knowledgeContent', 'spreadsheet', 'presence',
  'channels', 'agentConversations', 'agents', 'agentPage', 'opsBudget', 'operations', 'billing', 'triggers',
  'mailConnections', 'emailSignatures', 'comms', 'workflows', 'taskSets', 'apps', 'browserCloud', 'announcements',
  'workflowTools', 'settingsConnections', 'deepWater', 'deepCrm', 'dashboards', 'executors',
  'hubspotSync', 'statusSentences', 'specialistTeams', 'commsCrm', 'commsSavedReplies', 'commsNewsletter', 'commsOutreach', 'commsOutbox', 'contactForms', 'modelTiers',
  'agentSetup',
  'emailTriggerReplies',
  'agentStore',
  'computersHome',
  'computerPage',
  'aiModels',
  'kelpie',
  'websiteChat',
  'siteAgents',
  'outreachTemplates',
  'dev', 'finance',
  'financeNativeIssuer', 'financeNativeDocuments', 'financeNativeActions', 'financeNativeSettlements', 'financeNativeSummary',
] as const

export type TranslationNamespace = (typeof translationNamespaces)[number]
