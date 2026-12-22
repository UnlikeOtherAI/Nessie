// The hosts, and the param each writes. Adding a strip means adding its row:
// that is what keeps "one model" true rather than aspirational.
export const hosts: ReadonlyArray<readonly [string, string]> = [
  ['../src/components/features/channels/workspace/useChannelTab.ts', 'tab'],
  ['../src/components/features/native-admin/Announcements.tsx', 'tab'],
  ['../src/components/features/model-tiers/useTierCatalogue.ts', 'tab'],
  ['../src/pages/AppDetailPage.tsx', 'tab'],
  ['../src/pages/AppsPage.tsx', 'tier'],
  ['../src/components/features/apps/useAppCatalogue.ts', 'filter'],
  ['../src/components/features/sms/useNumbersHome.ts', 'tab'],
  ['../src/pages/SearchPage.tsx', 'mode'],
  ['../src/components/features/workflow-tools/useToolRegistry.ts', 'source'],
  ['../src/components/features/workflow-tools/useToolRegistry.ts', 'status'],
  ['../src/pages/admin/AutomationsPage.tsx', 'tab'],
  ['../src/pages/admin/OrganizationPage.tsx', 'tab'],
  ['../src/pages/settings/SecurityPage.tsx', 'tab'],
  ['../src/pages/AuditLogPage.tsx', 'outcome'],
  ['../src/components/features/inference-models/home/ModelsTabs.tsx', 'tab'],
  ['../src/pages/admin/TeamPage.tsx', 'tab'],
  // The Computers home is one list and no tabs; a computer's own page and
  // the install steps keep theirs.
  ['../src/components/features/executors/home/InstallTerminal.tsx', 'system'],
  ['../src/pages/settings/ConnectionsPage.tsx', 'tab'],
  ['../src/pages/settings/SecretsPanel.tsx', 'status'],
  ['../src/components/features/agents/page/NewAgentFlow.tsx', 'mode'],
  ['../src/components/features/projects/kanban/TaskDialog.tsx', 'taskTab'],
  // A conversation's Details: `?section=` for four of its sections; People
  // is its own kept route and is chosen by a replacing navigation beside it.
  ['../src/components/features/channels/details/useDetailsSection.ts', 'section'],
  ['../src/components/features/triggers/useTriggersPageState.ts', 'status'],
  ['../src/components/features/agents/page/AgentPage.tsx', 'tab'],
  ['../src/components/features/agents/useAgentsList.ts', 'scope'],
  ['../src/components/features/executors/home/ComputerPage.tsx', 'tab'],
  ['../src/components/features/knowledge/finder/DocumentsFinder.tsx', 'view'],
  ['../src/components/features/knowledge/finder/DocumentsFinder.tsx', 'sort'],
  ['../src/pages/project/ProjectView.tsx', 'board'],
  ['../src/pages/project/ProjectSettingsPage.tsx', 'section'],
  ['../src/components/features/triggers/useTriggersPageState.ts', 'type'],
  ['../src/components/features/settings/MembersRosterPanel.tsx', 'tab'],
  ['../src/pages/admin/LocalPeopleRoster.tsx', 'tab'],
  ['../src/pages/ConnectedMailPage.tsx', 'filter'],
  ['../src/components/features/comms/newsletter/builder/BuilderLayout.tsx', 'assistant'],
  ['../src/components/features/finance/bank/BankWorkspace.tsx', 'tab'],
  // Usage and limits' breakdown and period, and Telemetry's two breakdowns.
  ['../src/components/features/usage/LocalUsageSection.tsx', 'by'],
  ['../src/components/features/usage/LocalUsageSection.tsx', 'period'],
  ['../src/components/features/usage/TelemetrySections.tsx', 'by'],
  ['../src/components/features/usage/TelemetrySections.tsx', 'connectorBy'],
]
