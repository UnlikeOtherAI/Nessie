import { z } from 'zod'

/**
 * Every page a person can be shown or taken to by name: what it is called in
 * the menu, where it is, and what it is for. One map for the agents' help tool,
 * the page assistant and any program that asks (docs/standards/help-and-navigation.md).
 *
 * Only pages with a fixed address are here. A project, a document, a chat or an
 * agent is found by its own lookup tool and linked with `nessie_link`. Pages for
 * the people who run the installation are left out. `admin/test/app-pages.test.ts`
 * keeps this total: a route added to the admin app is either listed here or
 * named there as not a place to send somebody.
 */
export const AppPageSchema = z.object({
  /** The address inside the app, and the page's id. */
  path: z.string(),
  name: z.string(),
  /** The way there by menu, as the English app names it. */
  menu: z.string(),
  /** What people do there, in the words they would use. */
  does: z.string(),
  /** Who can open it or change it, when that is not everybody. */
  who: z.string().optional(),
  /** The guide page about it, and its section when one answers directly: `people#invite-someone`. */
  guide: z.string().optional(),
})
export type AppPage = z.infer<typeof AppPageSchema>

const ADMINS = 'Organization owners and admins'

export const APP_PAGES: readonly AppPage[] = [
  // Channels and the inbox
  { path: '/channels', name: 'Channels', menu: 'Channels', guide: 'channels',
    does: 'Talk to agents and teammates: rooms, direct messages and private chats with an agent. Mute a '
      + 'conversation in its Details.' },
  { path: '/channels/new', name: 'New message', menu: 'Channels › New message', guide: 'channels#send-a-direct-message',
    does: 'Start a new conversation with a person, several people or an agent.' },
  { path: '/channels/inbox', name: 'Inbox', menu: 'Channels › Inbox', guide: 'inbox',
    does: 'Read your own and shared email beside unread Nessie conversations.' },
  { path: '/channels/inbox/unread', name: 'Unread messages', menu: 'Channels › Inbox › Unread', guide: 'inbox#nessie-conversations',
    does: 'Every conversation with something you have not read yet.' },
  { path: '/channels/inbox/threads', name: 'Threads', menu: 'Channels › Inbox › Threads', guide: 'inbox#nessie-conversations',
    does: 'Reply threads you take part in.' },
  { path: '/channels/inbox/mail/compose', name: 'New email', menu: 'Channels › Inbox › New email', guide: 'inbox#write-and-send',
    does: 'Write and send an email from a mailbox you use.' },
  { path: '/search', name: 'Search', menu: 'Search', guide: 'using-nessie#search-your-team',
    does: 'Find messages, people, documents, tickets and memories across the team.' },
  { path: '/alerts', name: 'Alerts', menu: 'The bell at the top', guide: 'using-nessie#catch-up-on-alerts',
    does: 'Mentions, invitations, approval requests and other things that need you.' },
  { path: '/news', name: 'News', menu: 'Your account menu › News', guide: 'your-settings#news-and-release-notes',
    does: 'What is new in Nessie: news and release notes about what changed.' },
  { path: '/feedback', name: 'Send feedback', menu: 'Your account menu › Send feedback', guide: 'using-nessie#find-help',
    does: 'Suggest an improvement or report a bug or problem to the people who make Nessie.' },
  { path: '/calendar', name: 'Calendar', menu: 'Clients › Calendars', guide: 'people#plan-your-days',
    does: 'Your own day, week and month; who in the team is free, busy or away; shifts, crews, places and journeys; '
      + 'time off and working hours.' },

  // Projects and development
  { path: '/projects', name: 'Projects', menu: 'Projects', guide: 'projects',
    does: 'Create a project, or open one to make a board or dashboard, add and move tickets, invite guests from '
      + 'outside the team, and change its members and settings.' },
  { path: '/projects/directory', name: 'All projects', menu: 'Projects › Browse all projects', guide: 'projects#where-to-find-them',
    does: 'Every project in the team you may see, including public ones you have not joined.' },
  { path: '/dev', name: 'Dev', menu: 'Dev', guide: 'dev',
    does: 'Tickets that agents are developing, coding sessions and the computers they run on.' },
  { path: '/dev/work', name: 'Work', menu: 'Dev › Work', guide: 'dev#work',
    does: 'Tickets in development, the ones that need you first, with their pull requests.' },
  { path: '/dev/machines', name: 'Machines', menu: 'Dev › Machines', guide: 'dev#machines',
    does: 'Which computers can take coding work now. Start a coding session or pause work here.' },
  { path: '/dev/sessions', name: 'Sessions', menu: 'Dev › Sessions', guide: 'dev#sessions',
    does: 'Every T3 Code session on your computers: read it, answer it, choose its model and send the next message.' },
  { path: '/dev/builderella', name: 'Builderella', menu: 'Dev › Builderella', guide: 'dev#builderella',
    does: 'Open the Builderella dashboard of a controller running on your Nessie Computer.' },
  { path: '/dev/failing-ci', name: 'Failing CI', menu: 'Dev › Failing CI', guide: 'dev#failing-ci',
    does: 'Automated checks that fail on GitHub.' },
  { path: '/dev/model-preferences', name: 'Model preferences', menu: 'Dev › Model preferences', guide: 'dev#model-preferences',
    does: 'Which AI model the team’s coding agents pick for each kind of work, and how much effort they spend.' },
  { path: '/dev/deeptest', name: 'DeepTest', menu: 'Dev › DeepTest', guide: 'deeptest',
    does: 'Security checks run on this team’s projects, and the reports they produce.' },

  // Docs
  { path: '/knowledge-base', name: 'Docs', menu: 'Docs', guide: 'documents',
    does: 'Documents, spreadsheets, files and folders. Create, upload, share and find them here.' },
  { path: '/knowledge-base/latest', name: 'Latest documents', menu: 'Docs › Latest', guide: 'documents#find-a-document',
    does: 'Documents changed most recently.' },
  { path: '/knowledge-base/shared-with-me', name: 'Shared with me', menu: 'Docs › Shared with me', guide: 'documents#share-a-document',
    does: 'Documents other people shared with you.' },
  { path: '/knowledge-base/agents', name: 'Agents’ documents', menu: 'Docs › Agents', guide: 'documents#agents',
    does: 'Documents and instructions that belong to each agent.' },
  { path: '/knowledge-base/tables', name: 'Tables', menu: 'Docs › Tables', guide: 'tables',
    does: 'The team’s databases: make a table, edit rows, filter and ask questions about them.' },
  { path: '/knowledge-base/tables/import', name: 'Import a table', menu: 'Docs › Tables › Import', guide: 'tables#import',
    does: 'Turn a CSV or Excel file into a table.' },
  { path: '/knowledge-base/tables/deleted', name: 'Deleted tables', menu: 'Docs › Tables › Deleted', guide: 'tables#undo-and-history',
    does: 'Bring back a table that was deleted.' },

  // Clients
  { path: '/comms/dashboard', name: 'Clients dashboard', menu: 'Clients › Dashboard', guide: 'clients#dashboard',
    does: 'What is happening with customers: new conversations, replies that wait and connected channels.' },
  { path: '/comms/inbox', name: 'Clients inbox', menu: 'Clients › Inbox', guide: 'clients#answer-a-conversation',
    does: 'Answer customers from email, website chat, WhatsApp, Facebook, Instagram and SMS.' },
  { path: '/comms/tasks', name: 'Customer tasks', menu: 'Clients › Tasks', guide: 'clients#tasks',
    does: 'Follow-ups the team promised customers, with due dates and reminders.' },
  { path: '/comms/outbox', name: 'Outbox', menu: 'Clients › Outbox', guide: 'outreach#outbox',
    does: 'Review, approve, schedule and follow messages to customers before and after they are sent.' },
  { path: '/comms/customers', name: 'Contacts', menu: 'Clients › Contacts › People', guide: 'crm#add-contacts',
    does: 'Customers and other contacts: add, import, sort into lists and open their records.' },
  { path: '/comms/businesses', name: 'Businesses', menu: 'Clients › Businesses › All', guide: 'crm#businesses-and-locations',
    does: 'Companies in your CRM.' },
  { path: '/comms/locations', name: 'Locations', menu: 'Clients › Businesses › Locations', guide: 'crm#businesses-and-locations',
    does: 'Shops, offices and sites of the companies in your CRM.' },
  { path: '/comms/outreach', name: 'Outreach', menu: 'Clients › Outreach', guide: 'outreach#send-a-batch',
    does: 'Send one message to many contacts in a batch, and keep reusable templates.' },
  { path: '/comms/newsletter', name: 'Newsletter', menu: 'Clients › Newsletter', guide: 'newsletters#send-a-campaign',
    does: 'Design and send email campaigns, see how they did and make signup forms.' },
  { path: '/comms/contact-forms', name: 'Contact forms', menu: 'Clients › Contacts › Contact forms', guide: 'contact-forms',
    does: 'Forms for your website that people write to you through.' },

  // Finance
  { path: '/finance/live', name: 'Finance', menu: 'Finance', guide: 'finance',
    does: 'The team’s cash book, bank reconciliation, supplier bills and accounting.', who: 'People given a Finance role' },
  { path: '/finance/live/me', name: 'My pay and expenses', menu: 'Finance › My pay and expenses', guide: 'finance-cash#employee-receipts',
    does: 'Your own receipts, expenses, payslips and time.' },
  { path: '/finance/live/invoices', name: 'Invoices', menu: 'Finance › Invoices', guide: 'finance-invoicing#prepare-and-issue',
    does: 'Draft, issue and follow invoices to customers.', who: 'People given a Finance role' },
  { path: '/finance/live/credits', name: 'Credit notes', menu: 'Finance › Credit notes', guide: 'finance-invoicing#credit-notes',
    does: 'Credit notes against invoices you issued.', who: 'People given a Finance role' },
  { path: '/finance/live/settlements', name: 'Payments received', menu: 'Finance › Payments received', guide: 'finance-invoicing#payments-received',
    does: 'Payments customers made and disputes about them.', who: 'People given a Finance role' },
  { path: '/finance/live/clients', name: 'Finance clients', menu: 'Finance › Clients', guide: 'finance-invoicing#client-balance',
    does: 'What each customer owes and their billing details.', who: 'People given a Finance role' },
  { path: '/finance/live/payroll', name: 'Payroll', menu: 'Finance › Payroll', guide: 'finance-payroll#pay-runs',
    does: 'Pay runs and payslips.', who: 'People given a payroll role' },
  { path: '/finance/live/payroll/people', name: 'Payroll people', menu: 'Finance › People', guide: 'finance-payroll#people',
    does: 'Who is paid, and their pay details.', who: 'People given a payroll role' },
  { path: '/finance/live/payroll/time', name: 'Time', menu: 'Finance › Time', guide: 'finance-payroll#time-and-absences',
    does: 'Hours worked that payroll pays for.', who: 'People given a payroll role' },
  { path: '/finance/live/month-end', name: 'Month end', menu: 'Finance › Month end', guide: 'finance-ledger#month-end',
    does: 'Close the month and prepare its reports.', who: 'People given a Finance role' },
  { path: '/finance/live/compliance', name: 'Compliance & registers', menu: 'Finance › Compliance & registers',
    guide: 'finance-compliance',
    does: 'Track statutory filing deadlines, national register changes and 28-country export formats.',
    who: 'People given a Finance role' },
  { path: '/finance/live/cash/suppliers/bills', name: 'Supplier bills', menu: 'Finance › Suppliers › Supplier bills',
    guide: 'finance-suppliers#supplier-bills', does: 'Bills the team owes suppliers, and which are unpaid.',
    who: 'People given a Finance role' },
  { path: '/finance/live/general-ledger', name: 'General ledger', menu: 'Finance › General ledger',
    guide: 'finance-ledger#setup-books', does: 'The accounts, journals and statements behind the books.',
    who: 'People given a Finance role' },
  { path: '/admin/finance', name: 'Finance settings', menu: 'Admin › Finance', guide: 'finance#access',
    does: 'Who has access to Finance in this team, and how it is set up.', who: 'Team administrators' },

  // Admin: agents and automation
  { path: '/admin/agents', name: 'Agents', menu: 'Admin › Agents', guide: 'agents',
    does: 'Find, open, change and delete agents: instructions, model, skills, tools and access.' },
  { path: '/admin/agents/new', name: 'New agent', menu: 'Admin › Agents › New agent', guide: 'agents#create',
    does: 'Create an agent.' },
  { path: '/admin/agent-store', name: 'Agent Store', menu: 'Admin › Agents › Agent Store', guide: 'agents#agent-store',
    does: 'Add a ready-made agent to the team, hire one for a job or publish your own.' },
  { path: '/admin/site-agents', name: 'Site agents', menu: 'Admin › Agents › Site agents', guide: 'site-agents',
    does: 'Agents that help visitors on your website or in your own product.', who: ADMINS },
  { path: '/admin/automations', name: 'Automations', menu: 'Admin › Workflows', guide: 'agent-automations',
    does: 'Workflows, schedules, triggers and batch jobs that start agents by themselves.' },
  { path: '/admin/automations/workflows/designer', name: 'Workflow designer', menu: 'Admin › Workflows › New workflow',
    guide: 'workflows#draw-a-workflow', does: 'Draw the steps of a workflow.' },
  { path: '/admin/models', name: 'AI models', menu: 'Admin › AI models', guide: 'ai-models',
    does: 'Which AI models people and agents may use, where they run and who may choose each level.',
    who: `Everybody can read it; ${ADMINS.toLowerCase()} change it` },
  { path: '/admin/apps', name: 'Apps', menu: 'Admin › Apps and connections', guide: 'mcp#connect-a-service-in-apps',
    does: 'Connect services such as Google, Microsoft 365, Slack, GitHub, HubSpot or Stripe so agents can use them.' },
  { path: '/admin/connections', name: 'Company connections', menu: 'Admin › Apps and connections › Company connections',
    guide: 'connections#company-connections', does: 'Services connected for the whole team or organization.', who: ADMINS },
  { path: '/admin/computers', name: 'Computers', menu: 'Admin › Computers', guide: 'executors#find-your-computers',
    does: 'Install Nessie Computer, connect a Mac, Windows or Linux computer, share it and sync documents.' },

  // Admin: people, billing and security
  { path: '/admin/people', name: 'People', menu: 'Admin › People', guide: 'people#invite-someone',
    does: 'Invite or add a colleague, coworker or other new team member, remove somebody, and change their role or '
      + 'which sections they can use. Open the blank invitation form at /admin/people?invite=1.',
    who: 'Everybody can see the team; people who manage it invite and change members' },
  { path: '/admin/overview', name: 'Overview', menu: 'Admin › People › Overview', guide: 'teams-and-organisation#check-what-needs-a-decision',
    does: 'Requests and invitations waiting for a decision.', who: ADMINS },
  { path: '/admin/teams', name: 'Teams', menu: 'Admin › People › Teams', guide: 'teams-and-organisation',
    does: 'The teams you belong to: rename a team, change its picture or create another.' },
  { path: '/admin/organisation', name: 'Organization', menu: 'Admin › People › Organization', guide: 'teams-and-organisation#organisation-profile',
    does: 'Organization name, settings and everybody in it.', who: 'People who manage the organization' },
  { path: '/admin/enterprise', name: 'Enterprise', menu: 'Admin › Enterprise', guide: 'teams-and-organisation#own-team-address',
    does: 'The team’s own web address and single sign-on.', who: 'People who manage the organization' },
  { path: '/admin/billing', name: 'Credits and billing', menu: 'Admin › Usage + Billing', guide: 'billing',
    does: 'What you pay for Nessie: plan, seats, credits, payment card and spending limits. '
      + 'Review or cancel subscriptions and add-ons.', who: 'People who manage billing; team admins see their team’s usage' },
  { path: '/admin/billing/invoices', name: 'Invoices from Nessie', menu: 'Admin › Usage + Billing › Invoices', guide: 'billing#billing-history',
    does: 'Download the invoices for your Nessie plan.', who: 'People who manage billing' },
  { path: '/admin/usage', name: 'Operations usage', menu: 'Admin › Usage + Billing › Operations usage', guide: 'billing#prepaid-usage',
    does: 'What agents and models used, by agent and by day.', who: ADMINS },
  { path: '/admin/security', name: 'Security', menu: 'Admin › Security', guide: 'security',
    does: 'Access keys (API tokens), programs and AI apps connected to Nessie, signed-in devices and the audit trail.' },
  { path: '/admin/phone-numbers', name: 'Phone numbers', menu: 'Admin › Phone numbers', guide: 'phone-numbers#add-a-number',
    does: 'Buy a phone number for calls and text messages and give it to a team.', who: ADMINS },
  { path: '/admin/email-addresses', name: 'Email addresses', menu: 'Admin › Email addresses', guide: 'email-addresses',
    does: 'Connect your own mailbox or a shared team address and change its settings.' },
  { path: '/admin/advanced/tools', name: 'Tool registry', menu: 'Admin › Advanced › Tool registry', guide: 'connections#tool-registry',
    does: 'Turn tools on or off for every agent, and delete a team’s data.', who: ADMINS },

  // Admin: clients setup
  { path: '/comms/accounts', name: 'Client channels', menu: 'Admin › Clients › Channels', guide: 'customer-channels#where-to-find-it',
    does: 'Connect website chat, email, WhatsApp, Facebook, Instagram or SMS, and choose who answers.' },
  { path: '/comms/saved-replies', name: 'Saved replies', menu: 'Admin › Clients › Saved replies', guide: 'clients#saved-replies',
    does: 'Short answers the team gives customers often.' },
  { path: '/comms/email-tracking', name: 'Email tracking', menu: 'Admin › Clients › Email tracking', guide: 'outreach#follow-a-batch',
    does: 'Whether opens and link clicks are measured in messages to customers.' },
  { path: '/comms/crm-settings', name: 'Customer records', menu: 'Admin › Clients › Customer records', guide: 'crm#before-you-start',
    does: 'Which CRM keeps the customer records, its fields and the sales stages.' },
  { path: '/comms/sales-lifecycle', name: 'Sales lifecycle', menu: 'Admin › Clients › Customer records › Sales lifecycle',
    guide: 'clients#sales-lifecycle', does: 'The stages a customer moves through, such as cold, lead and won.' },
  { path: '/comms/translation-settings', name: 'Languages & translation', menu: 'Admin › Clients › Languages & translation',
    guide: 'clients#translation', does: 'Languages you speak, and whether customer messages are translated for you.' },

  // Your settings
  { path: '/settings/profile', name: 'Profile', menu: 'Your account menu › Your settings › Profile', guide: 'your-settings#how-you-appear',
    does: 'Your name, picture, time zone and the form of address agents use.' },
  { path: '/settings/notifications', name: 'Notifications', menu: 'Your account menu › Your settings › Notifications',
    guide: 'your-settings#notification-preferences', does: 'Which notifications you get, how and when.' },
  { path: '/settings/appearance', name: 'Appearance', menu: 'Your account menu › Your settings › Appearance',
    guide: 'your-settings#change-appearance',
    does: 'Dark mode or light theme, colors, text size, the order of menu sections and shortcuts. '
      + 'The language of the app is in the account menu itself, under Language.' },
  { path: '/settings/status', name: 'Status', menu: 'Your account menu › Your settings › Status', guide: 'your-settings#set-your-status',
    does: 'The status teammates see beside your name.' },
  { path: '/settings/accounts', name: 'Connected accounts', menu: 'Your account menu › Your settings › Connected accounts',
    guide: 'your-settings#your-calendar',
    does: 'Your own email, calendar and AI accounts, and what the team sees of your calendar.' },
  { path: '/settings/google', name: 'Google', menu: 'Your account menu › Your settings › Google', guide: 'google-workspace',
    does: 'What agents may do with your Google account: Gmail, Calendar, Drive.' },
  { path: '/settings/computers', name: 'Your computers', menu: 'Your account menu › Your settings › Your computers',
    guide: 'executors#find-your-computers', does: 'Computers you connected with Nessie Computer.' },
  { path: '/settings/security', name: 'Your security', menu: 'Your account menu › Your settings › Security',
    guide: 'your-settings#access-keys', does: 'Your saved keys and logins, connected AI apps and signed-in devices.' },
]

export const appPageAt = (path: string): AppPage | undefined => APP_PAGES.find((page) => page.path === path)

/**
 * An address somebody may be taken to: inside the app, with no host, arbitrary query or
 * fragment, so a link in a message can never send a person out or press
 * something for them. The app itself still decides whether it is a page.
 */
export const isAppPagePath = (value: string): boolean =>
  value === '/admin/people?invite=1' ||
  /^\/(?!\/)[A-Za-z0-9._~%/-]{0,400}$/.test(value) && !value.split('/').some((part) => part === '.' || part === '..')
