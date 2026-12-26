// Every guide under `/docs/`, category by category in reading order. The
// registry spreads this list into the site's pages; the docs tree
// (`docs-tree.ts`) keeps the order written here inside each category.

import { AgentApprovalsTutorialPage } from './agent-approvals-tutorial'
import { AgentAutomationsPage } from './agent-automations'
import { AgentConversationsPage } from './agent-conversations'
import { AgentsGuidePage } from './agents-guide'
import { AiModelsGuidePage } from './ai-models-guide'
import { ApiPage } from './api'
import { BillingGuidePage } from './billing-guide'
import { BoardSourcesGuidePage } from './board-sources-guide'
import { BoardsGuidePage } from './boards-guide'
import { BrowsersGuidePage } from './browsers-guide'
import { CallsGuidePage } from './calls-guide'
import { TeamChannelsGuidePage } from './channels-guide'
import { ConnectPage } from './connect'
import {
  ChannelsGuidePage, ClientsGuidePage, CrmGuidePage, NewslettersGuidePage, OutreachGuidePage,
} from './crm-guides'
import { ConnectAiAppTutorialPage } from './connect-ai-app-tutorial'
import { ConnectionsGuidePage } from './connections-guide'
import { ContactFormsGuidePage } from './contact-forms-guide'
import { CtoEngineeringGuidePage } from './cto-engineering-guide'
import { DashboardsGuidePage } from './dashboards-guide'
import { DeepTestGuidePage } from './deeptest-guide'
import { DeepwaterGuidePage } from './deepwater-guide'
import { DesktopAppGuidePage } from './desktop-app-guide'
import { DevelopmentGuidePage } from './development-guide'
import { DevGuidePage } from './dev-guide'
import { DocumentsPage } from './documents'
import { EmailAddressesGuidePage } from './email-addresses-guide'
import { ExecutorsPage } from './executors'
import { ExecutorSetupPage } from './executor-setup'
import { FinanceAgentsGuidePage } from './finance-agents-guide'
import { FinanceBankGuidePage } from './finance-bank-guide'
import { FinanceCashGuidePage } from './finance-cash-guide'
import { FinanceComplianceGuidePage } from './finance-compliance-guide'
import { FinanceGuidePage } from './finance-guide'
import { FinanceInvoicingGuidePage } from './finance-invoicing-guide'
import { FinanceLedgerGuidePage } from './finance-ledger-guide'
import { FinancePayrollGuidePage } from './finance-payroll-guide'
import { FinanceSuppliersGuidePage } from './finance-suppliers-guide'
import { FirstAgentTutorialPage } from './first-agent-tutorial'
import { FirstBooksTutorialPage } from './first-books-tutorial'
import { FirstChannelTutorialPage } from './first-channel-tutorial'
import { FirstCodingTicketTutorialPage } from './first-coding-ticket-tutorial'
import { FirstComputerTutorialPage } from './first-computer-tutorial'
import { FirstCustomerTutorialPage } from './first-customer-tutorial'
import { FirstInvoiceTutorialPage } from './first-invoice-tutorial'
import { FirstKnowledgeSpaceTutorialPage } from './first-knowledge-space-tutorial'
import { FirstNewsletterTutorialPage } from './first-newsletter-tutorial'
import { FirstOutreachTutorialPage } from './first-outreach-tutorial'
import { FirstProjectTutorialPage } from './first-project-tutorial'
import { FirstTeamTutorialPage } from './first-team-tutorial'
import { FirstWorkflowTutorialPage } from './first-workflow-tutorial'
import { FolderSyncPage } from './folder-sync'
import { GoogleWorkspaceGuidePage } from './google-workspace-guide'
import { InboxGuidePage } from './inbox-guide'
import { InstallationPage } from './installation'
import { LocalModelsGuidePage } from './local-models-guide'
import { McpPage } from './mcp'
import { Microsoft365GuidePage } from './microsoft-365-guide'
import { ModelsAndCostTutorialPage } from './models-and-cost-tutorial'
import { OwnAiModelTutorialPage } from './own-ai-model-tutorial'
import { docsGuide, type Page } from './page'
import { PeopleGuidePage } from './people-guide'
import { PersonalAssistantGuidePage } from './personal-assistant-guide'
import { PhoneNumbersGuidePage } from './phone-numbers-guide'
import { ProjectsGuidePage } from './projects-guide'
import { SalesAgentGuidePage } from './sales-agent-guide'
import { ScheduledAgentTutorialPage } from './scheduled-agent-tutorial'
import { SecurityGuidePage } from './security-guide'
import { SiteAgentsGuidePage } from './site-agents-guide'
import { SoftwareFactoryGuidePage } from './software-factory-guide'
import { SpreadsheetsPage } from './spreadsheets'
import { TablesGuidePage } from './tables-guide'
import { TaskSetsGuidePage } from './task-sets-guide'
import { TeamsGuidePage } from './teams-guide'
import { UsingNessiePage } from './using-nessie'
import { WorkflowsGuidePage } from './workflows-guide'
import { YourSettingsPage } from './your-settings'

export const docsGuides: Page[] = [
  // Tutorials
  docsGuide('/docs/first-team', 'firstTeamTutorial', FirstTeamTutorialPage, 'tutorials'),
  docsGuide('/docs/first-channel', 'firstChannelTutorial', FirstChannelTutorialPage, 'tutorials'),
  docsGuide('/docs/first-agent', 'firstAgentTutorial', FirstAgentTutorialPage, 'tutorials'),
  docsGuide('/docs/scheduled-agent', 'scheduledAgentTutorial', ScheduledAgentTutorialPage, 'tutorials'),
  docsGuide('/docs/agent-approvals', 'agentApprovalsTutorial', AgentApprovalsTutorialPage, 'tutorials'),
  docsGuide('/docs/first-project', 'firstProjectTutorial', FirstProjectTutorialPage, 'tutorials'),
  docsGuide('/docs/first-knowledge-space', 'firstKnowledgeSpaceTutorial', FirstKnowledgeSpaceTutorialPage, 'tutorials'),
  docsGuide('/docs/first-workflow', 'firstWorkflowTutorial', FirstWorkflowTutorialPage, 'tutorials'),
  docsGuide('/docs/first-customer', 'firstCustomerTutorial', FirstCustomerTutorialPage, 'tutorials'),
  docsGuide('/docs/first-outreach', 'firstOutreachTutorial', FirstOutreachTutorialPage, 'tutorials'),
  docsGuide('/docs/first-newsletter', 'firstNewsletterTutorial', FirstNewsletterTutorialPage, 'tutorials'),
  docsGuide('/docs/first-invoice', 'firstInvoiceTutorial', FirstInvoiceTutorialPage, 'tutorials'),
  docsGuide('/docs/first-books', 'firstBooksTutorial', FirstBooksTutorialPage, 'tutorials'),
  docsGuide('/docs/first-computer', 'firstComputerTutorial', FirstComputerTutorialPage, 'tutorials'),
  docsGuide('/docs/first-coding-ticket', 'firstCodingTicketTutorial', FirstCodingTicketTutorialPage, 'tutorials'),
  docsGuide('/docs/own-ai-model', 'ownAiModelTutorial', OwnAiModelTutorialPage, 'tutorials'),
  docsGuide('/docs/connect-ai-app', 'connectAiAppTutorial', ConnectAiAppTutorialPage, 'tutorials'),
  docsGuide('/docs/models-and-cost', 'modelsAndCostTutorial', ModelsAndCostTutorialPage, 'tutorials'),

  // Team chat
  docsGuide('/docs/channels', 'channelsGuide', TeamChannelsGuidePage, 'chat'),
  docsGuide('/docs/calls', 'callsGuide', CallsGuidePage, 'chat'),
  docsGuide('/docs/inbox', 'inboxGuide', InboxGuidePage, 'chat'),

  // Agents
  docsGuide('/docs/agents', 'agentsGuide', AgentsGuidePage, 'agents'),
  docsGuide('/docs/agent-conversations', 'agentConversations', AgentConversationsPage, 'agents'),
  docsGuide('/docs/personal-assistant', 'personalAssistant', PersonalAssistantGuidePage, 'agents'),
  docsGuide('/docs/agent-automations', 'agentAutomations', AgentAutomationsPage, 'agents', { namespaces: ['docsClients'] }),
  docsGuide('/docs/workflows', 'workflowsGuide', WorkflowsGuidePage, 'agents'),
  docsGuide('/docs/task-sets', 'taskSetsGuide', TaskSetsGuidePage, 'agents'),
  docsGuide('/docs/browsers', 'browsersGuide', BrowsersGuidePage, 'agents'),

  // Projects
  docsGuide('/docs/projects', 'projectsGuide', ProjectsGuidePage, 'projects'),
  docsGuide('/docs/boards', 'boardsGuide', BoardsGuidePage, 'projects'),
  docsGuide('/docs/board-sources', 'boardSourcesGuide', BoardSourcesGuidePage, 'projects', { docsParent: '/docs/boards' }),
  docsGuide('/docs/dashboards', 'dashboardsGuide', DashboardsGuidePage, 'projects'),
  docsGuide('/docs/software-factory', 'softwareFactoryGuide', SoftwareFactoryGuidePage, 'projects'),
  docsGuide('/docs/development', 'developmentGuide', DevelopmentGuidePage, 'projects'),
  docsGuide('/docs/dev', 'devGuide', DevGuidePage, 'projects', { docsParent: '/docs/development' }),
  docsGuide('/docs/cto-engineering', 'ctoEngineeringGuide', CtoEngineeringGuidePage, 'projects', { docsParent: '/docs/development' }),
  docsGuide('/docs/deeptest', 'deepTestGuide', DeepTestGuidePage, 'projects', { docsParent: '/docs/development' }),

  // Documents
  docsGuide('/docs/documents', 'documents', DocumentsPage, 'documents'),
  docsGuide('/docs/folder-sync', 'folderSync', FolderSyncPage, 'documents', { docsParent: '/docs/documents' }),
  docsGuide('/docs/spreadsheets', 'spreadsheets', SpreadsheetsPage, 'documents'),
  docsGuide('/docs/tables', 'tablesGuide', TablesGuidePage, 'documents'),
  docsGuide('/docs/deepwater', 'deepwaterGuide', DeepwaterGuidePage, 'documents'),

  // Clients
  docsGuide('/docs/clients', 'docsClients', ClientsGuidePage, 'clients'),
  docsGuide('/docs/customer-channels', 'docsChannels', ChannelsGuidePage, 'clients', { docsParent: '/docs/clients' }),
  docsGuide('/docs/crm', 'docsCrm', CrmGuidePage, 'clients'),
  docsGuide('/docs/email-addresses', 'emailAddressesGuide', EmailAddressesGuidePage, 'clients'),
  docsGuide('/docs/phone-numbers', 'phoneNumbersGuide', PhoneNumbersGuidePage, 'clients'),
  docsGuide('/docs/contact-forms', 'contactFormsGuide', ContactFormsGuidePage, 'clients'),
  docsGuide('/docs/newsletters', 'docsNewsletters', NewslettersGuidePage, 'clients'),
  docsGuide('/docs/outreach', 'docsOutreach', OutreachGuidePage, 'clients'),
  docsGuide('/docs/sales-agent', 'salesAgentGuide', SalesAgentGuidePage, 'clients'),

  // Finance
  docsGuide('/docs/finance', 'financeGuide', FinanceGuidePage, 'finance'),
  docsGuide('/docs/finance-cash', 'financeCash', FinanceCashGuidePage, 'finance'),
  docsGuide('/docs/finance-bank', 'financeBank', FinanceBankGuidePage, 'finance'),
  docsGuide('/docs/finance-suppliers', 'financeSuppliers', FinanceSuppliersGuidePage, 'finance'),
  docsGuide('/docs/finance-invoicing', 'financeInvoicing', FinanceInvoicingGuidePage, 'finance'),
  docsGuide('/docs/finance-ledger', 'financeLedger', FinanceLedgerGuidePage, 'finance'),
  docsGuide('/docs/finance-payroll', 'financePayroll', FinancePayrollGuidePage, 'finance'),
  docsGuide('/docs/finance-compliance', 'financeCompliance', FinanceComplianceGuidePage, 'finance'),
  docsGuide('/docs/finance-agents', 'financeAgents', FinanceAgentsGuidePage, 'finance'),

  // Computers
  docsGuide('/docs/executors', 'executors', ExecutorsPage, 'computers'),
  docsGuide('/docs/executor-setup', 'executorSetup', ExecutorSetupPage, 'computers', { docsParent: '/docs/executors' }),
  docsGuide('/docs/local-models', 'localModelsGuide', LocalModelsGuidePage, 'computers', { docsParent: '/docs/executors' }),
  docsGuide('/docs/desktop-app', 'desktopAppGuide', DesktopAppGuidePage, 'computers'),

  // Administration
  docsGuide('/docs/teams-and-organisation', 'teamsGuide', TeamsGuidePage, 'admin'),
  docsGuide('/docs/people', 'peopleGuide', PeopleGuidePage, 'admin'),
  docsGuide('/docs/security', 'securityGuide', SecurityGuidePage, 'admin'),
  docsGuide('/docs/ai-models', 'aiModelsGuide', AiModelsGuidePage, 'admin'),
  docsGuide('/docs/connections', 'connectionsGuide', ConnectionsGuidePage, 'admin'),
  docsGuide('/docs/billing', 'billingGuide', BillingGuidePage, 'admin'),

  // Install and connect
  docsGuide('/docs/installation', 'installation', InstallationPage, 'connect'),
  docsGuide('/docs/using-nessie', 'usingNessie', UsingNessiePage, 'connect'),
  docsGuide('/docs/your-settings', 'yourSettings', YourSettingsPage, 'connect'),
  docsGuide('/docs/api', 'api', ApiPage, 'connect'),
  docsGuide('/docs/connect', 'connect', ConnectPage, 'connect'),
  docsGuide('/docs/mcp', 'mcp', McpPage, 'connect'),
  docsGuide('/docs/site-agents', 'siteAgentsGuide', SiteAgentsGuidePage, 'connect'),
  docsGuide('/docs/google-workspace', 'googleWorkspaceGuide', GoogleWorkspaceGuidePage, 'connect'),
  docsGuide('/docs/microsoft-365', 'microsoft365Guide', Microsoft365GuidePage, 'connect'),
]
