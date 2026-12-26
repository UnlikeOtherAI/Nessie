/** Feature-owned catalogs loaded by the shared i18next instance. */
export const translationNamespaces = [
  'sms', 'toolFeedback', 'platformSkills',
  'accountMenu', 'shell', 'projects', 'settings', 'nativeShell', 'common', 'feedback', 'inbox',
  'auth', 'search', 'related', 'knowledgeFinder', 'knowledgeContent', 'spreadsheet', 'presence',
  'channels', 'agentConversations', 'agents', 'agentPage', 'opsBudget', 'operations', 'billing', 'triggers',
  'mailConnections', 'emailSignatures', 'comms', 'workflows', 'taskSets', 'apps', 'browserCloud', 'announcements',
  'workflowTools', 'settingsConnections', 'deepWater', 'deepCrm', 'dashboards', 'executors',
  'hubspotSync', 'statusSentences', 'specialistTeams', 'commsCrm', 'commsSavedReplies', 'commsNewsletter', 'commsOutreach', 'commsOutbox', 'contactForms', 'modelTiers',
  'agentSetup',
  'emailTriggerReplies',
  'agentStore',
  'recruits',
  'safeguarding',
  'computersHome',
  'computerPage',
  'aiModels',
  'kelpie',
  'websiteChat',
  'siteAgents',
  'outreachTemplates',
  'dev', 'finance', 'financeHelp', 'payrollImport', 'tables', 'tablesGrid', 'tablesQuery', 'tablesTransfer',
  'teamCalendar', 'calendarPlan', 'payrollPolicy', 'deepTest',
  'payrollTime', 'financePayroll', 'financeNativeIssuer', 'financeNativeDocuments', 'financeNativeActions', 'financeNativeSettlements', 'financeNativeSummary', 'financeNativeDelivery',
] as const

export type TranslationNamespace = (typeof translationNamespaces)[number]

/**
 * A namespace one interface shows in fewer languages than the admin has, such
 * as a family screen's `family-home` (interface-languages.json). It is not
 * loaded at start-up: a screen that uses it loads it, and a language without
 * it reads the interface's first language instead.
 */
export type ScopedNamespace = `family-${string}`

/** What a locale's merged catalog holds: every namespace, and the scoped ones it has. */
export type LocaleNamespaces = Record<TranslationNamespace, unknown> & Partial<Record<ScopedNamespace, unknown>>
