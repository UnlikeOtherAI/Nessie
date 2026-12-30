import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { basename, dirname, posix, relative, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const REPO_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))
const DEFAULT_ADMIN_DIR = resolve(REPO_ROOT, 'admin')
const DEFAULT_RUN_TESTS_PATH = resolve(REPO_ROOT, 'admin/scripts/run-tests.mjs')

const runTestsModule = existsSync(DEFAULT_RUN_TESTS_PATH)
  ? await import(pathToFileURL(DEFAULT_RUN_TESTS_PATH).href)
  : null

const toPosix = value => String(value).replaceAll('\\', '/')

const stripLeadingDotSlash = value => value.replace(/^(?:\.\/)+/, '')

function normalizeRepoPath(filePath) {
  let normalized = stripLeadingDotSlash(toPosix(String(filePath ?? '').trim()))
  if (normalized.startsWith('/')) normalized = normalized.slice(1)
  return normalized
}

export function normalizeAdminTestPath(relPath) {
  const normalized = stripLeadingDotSlash(toPosix(String(relPath ?? '').trim()))
  if (normalized.startsWith('admin/')) return normalized.slice('admin/'.length)
  return normalized
}

const EXACT_TEST_OWNER = {
  'program-approval-callback': 'shell-nav',
  // shell-nav
  'admin-menu-model': 'shell-nav',
  'admin-overhaul-removals': 'shell-nav',
  'admin-release-notes': 'shell-nav',
  'ambient-refresh-gate': 'shell-nav',
  'app-pages': 'shell-nav',
  'avatar-navigation': 'shell-nav',
  'chat-sidebar-navigation': 'shell-nav',
  'comms-connect-navigation': 'shell-nav',
  'deep-water-research-navigation': 'shell-nav',
  'directory-recovery': 'shell-nav',
  'entry-departure': 'shell-nav',
  'entry-document-csp': 'shell-nav',
  'entry-stage-ownership': 'shell-nav',
  'entry-stage-store': 'shell-nav',
  'error-reporting': 'shell-nav',
  'finance-settings-navigation': 'shell-nav',
  'full-bleed-layers': 'shell-nav',
  'group-dm-sidebar-label': 'shell-nav',
  'incoming-session-restoration': 'shell-nav',
  'instance-admin-nav': 'shell-nav',
  'invitation-return': 'shell-nav',
  'landing': 'shell-nav',
  'landing-teams-gate': 'shell-nav',
  'leave-guard-registry': 'shell-nav',
  'live-directory': 'shell-nav',
  'live-view-recovery': 'shell-nav',
  'local-back-registry': 'shell-nav',
  'members-nav-doorway': 'shell-nav',
  'menu-presence': 'shell-nav',
  'nessie-help-navigation': 'shell-nav',
  'page-arrival': 'shell-nav',
  'page-help': 'shell-nav',
  'people-agents-tree': 'shell-nav',
  'personal-settings-navigation': 'shell-nav',
  'prewarm': 'shell-nav',
  'project-overview-navigation': 'shell-nav',
  'recent-channels-menu': 'shell-nav',
  'resizable-sidebar': 'shell-nav',
  'section-order': 'shell-nav',
  'selected-team-recovery': 'shell-nav',
  'service-worker-call-push': 'shell-nav',
  'session-snapshot-startup': 'shell-nav',
  'session-startup': 'shell-nav',
  'settings-channels-page-removal': 'shell-nav',
  'sign-in-brand': 'shell-nav',
  'stale-build-recovery': 'shell-nav',
  'storage-session-mode': 'shell-nav',
  'super-users-navigation': 'shell-nav',
  'tables-navigation': 'shell-nav',
  'team-archive-navigation': 'shell-nav',
  'team-avatar-shell': 'shell-nav',
  'team-interface': 'shell-nav',
  'team-path': 'shell-nav',
  'team-reauthorization-navigation': 'shell-nav',
  'team-sign-in-arrival': 'shell-nav',
  'team-switch-recovery': 'shell-nav',
  'team-switch-unlinked': 'shell-nav',
  'visible-starred-entries': 'shell-nav',
  'window-layouts': 'shell-nav',

  // conversations-agents
  'allowed-by-rule-card': 'conversations-agents',
  'app-setup-card': 'conversations-agents',
  'card-previews': 'conversations-agents',
  'composer-send-attempt': 'conversations-agents',
  'create-channel-dialog': 'conversations-agents',
  'dictation-text': 'conversations-agents',
  'document-trigger-form': 'conversations-agents',
  'email-trigger-form': 'conversations-agents',
  'feed-streams': 'conversations-agents',
  'in-app-message-banner': 'conversations-agents',
  'incoming-call-details': 'conversations-agents',
  'local-dictation-contract': 'conversations-agents',
  'liveness-hint': 'conversations-agents',
  'mention-alert-link': 'conversations-agents',
  'new-message-composer': 'conversations-agents',
  'open-event-instructions': 'conversations-agents',
  'private-agent-home': 'conversations-agents',
  'private-ticket-trigger-form': 'conversations-agents',
  'recruit-setup-view': 'conversations-agents',
  'rename-conversation-doorway': 'conversations-agents',
  'run-timing-presentation': 'conversations-agents',
  'schedule-words': 'conversations-agents',
  'self-conversation-browser': 'conversations-agents',
  'sent-message-cache': 'conversations-agents',
  'sentry-webhook-form': 'conversations-agents',
  'steering-reach': 'conversations-agents',
  'team-voice-outbox': 'conversations-agents',
  'ticket-trigger-form': 'conversations-agents',
  'unread-messages-inbox': 'conversations-agents',
  'web-push-cache-update': 'conversations-agents',

  // finance-clients
  'add-contacts-model': 'finance-clients',
  'browser-billing-recovery': 'finance-clients',
  'budget-presentation': 'finance-clients',
  'customer-import-mapping': 'finance-clients',
  'native-clients-routes': 'finance-clients',
  'native-finance-doorway': 'finance-clients',

  // knowledge-projects
  'archive-folder-title': 'knowledge-projects',
  'bulk-export-transport': 'knowledge-projects',
  'create-menu-ticket': 'knowledge-projects',
  'delegated-ticket-draft': 'knowledge-projects',
  'github-ci': 'knowledge-projects',
  'highlight-passage': 'knowledge-projects',
  'html-merge': 'knowledge-projects',
  'html-session': 'knowledge-projects',
  'indexing-copy': 'knowledge-projects',
  'live-draft-store': 'knowledge-projects',
  'managed-board-moves': 'knowledge-projects',
  'page-creation-recovery-state': 'knowledge-projects',
  'recover-page-creation': 'knowledge-projects',
  'recoverable-page-save': 'knowledge-projects',
  'research-projected-references': 'knowledge-projects',
  'research-report': 'knowledge-projects',
  'resolve-home-board': 'knowledge-projects',

  // settings-ops
  'admin-overview-rows': 'settings-ops',
  'app-lock-presentation': 'settings-ops',
  'app-store-app': 'settings-ops',
  'authorization-team-steps': 'settings-ops',
  'automatic-membership-tab': 'settings-ops',
  'billing-ops-boundary': 'settings-ops',
  'coding-session-consent': 'settings-ops',
  'custom-theme-resolution': 'settings-ops',
  'enterprise-sso': 'settings-ops',
  'folder-sync-surfaces': 'settings-ops',
  'google-workspace-connect': 'settings-ops',
  'imported-session-policy': 'settings-ops',
  'integration-copy': 'settings-ops',
  'live-entitlements': 'settings-ops',
  'signed-in-teams': 'settings-ops',
  'team-authorization-retry': 'settings-ops',
  'team-avatar-revision': 'settings-ops',
  'calendar-plan': 'settings-ops',
  'calendar-plan-site-agent': 'settings-ops',
  'calendar-shifts': 'settings-ops',
  'team-calendar-availability': 'settings-ops',
  'team-calendar-help': 'settings-ops',
  'team-calendar-month': 'settings-ops',
  'team-calendar-site-agent': 'settings-ops',
  'team-content-context': 'settings-ops',
  'team-diagram': 'settings-ops',
  'team-invitation-cache': 'settings-ops',
  'team-setting-doorways': 'settings-ops',
  'terminal-session-logout': 'settings-ops',
  'user-avatar-precedence': 'settings-ops',

  // platform-i18n
  'admin-facade-query-policy': 'platform-i18n',
  'admin-wire-contracts': 'platform-i18n',
  'attachment-preview-kind': 'platform-i18n',
  'blob-cache': 'platform-i18n',
  'bounded-text-preview': 'platform-i18n',
  'bundle-budget': 'platform-i18n',
  'catalogue-grid': 'platform-i18n',
  'catalogue-highlight': 'platform-i18n',
  'centred-modal-a11y': 'platform-i18n',
  'coalesced-refresh': 'platform-i18n',
  'component-ownership': 'platform-i18n',
  'conversation-overlays-first-load': 'platform-i18n',
  'conversation-tab-panels-on-demand': 'platform-i18n',
  'dialog-adopters': 'platform-i18n',
  'draft-surfaces': 'platform-i18n',
  'early-load': 'platform-i18n',
  'event-stream-rotation': 'platform-i18n',
  'form-errors': 'platform-i18n',
  'icon-library': 'platform-i18n',
  'identity-avatar-consistency': 'platform-i18n',
  'jsx-comment-text': 'platform-i18n',
  'language-preselection': 'platform-i18n',
  'lazy-doorway': 'platform-i18n',
  'mutation-feedback': 'platform-i18n',
  'native-file-download': 'platform-i18n',
  'navigation-read-cache': 'platform-i18n',
  'nested-stage-adopters': 'platform-i18n',
  'open-external-url': 'platform-i18n',
  'organization-theme-tokens': 'platform-i18n',
  'overlay-portal': 'platform-i18n',
  'page-header-actions': 'platform-i18n',
  'page-size-preference': 'platform-i18n',
  'paged-list-cursor-trail': 'platform-i18n',
  'patch-queue-rollback': 'platform-i18n',
  'place-popover': 'platform-i18n',
  'popover-placement': 'platform-i18n',
  'push-surface': 'platform-i18n',
  'realtime-gap-bootstrap': 'platform-i18n',
  'responsive-page-header-layout': 'platform-i18n',
  'shared-event-stream': 'platform-i18n',
  'side-panel-geometry': 'platform-i18n',
  'sidebar-menu-shape': 'platform-i18n',
  'sidebar-tree-window': 'platform-i18n',
  'status-sentences': 'platform-i18n',
  'tab-bar-fit': 'platform-i18n',
  'theme-resolution': 'platform-i18n',
  'token-input-keys': 'platform-i18n',
  'transient-menu-context': 'platform-i18n',
  'use-file-drop': 'platform-i18n',
  'viewport-store': 'platform-i18n',
}

function matchesTestForComponent(componentId, base) {
  const exact = EXACT_TEST_OWNER[base]
  if (exact !== undefined) return exact === componentId

  if (componentId === 'shell-nav') {
    return /^(?:a11y-navigation|desktop-|direct-desktop-|native-|navigation-|phone-back-|phone-navigation-|route-|screen-bar|shell-|sidebar-|tenant-)/.test(base)
  }
  if (componentId === 'conversations-agents') {
    return /^(?:agent-|agents-|browser-|channel-|channels-|chat-|conversation-|kelpie-|message-|site-agent-|thinking-|thought-|thread-|trigger-|voice-|workflow-)/.test(base)
  }
  if (componentId === 'finance-clients') {
    return /^(?:billing-|client-|clients-|comms-|crm-|deep-crm-|finance-|newsletter-|outbox-|outreach-|sms-|uoa-billing-)/.test(base)
  }
  if (componentId === 'knowledge-projects') {
    return /^(?:board-|collab-|dashboard-|deep-test-|deep-water-|document-|documents-|finder-|knowledge-|linear-|project-|projects-|search-|spreadsheet-|tables-|task-|ticket-|wireframe-|workbook-)/.test(base)
  }
  if (componentId === 'settings-ops') {
    return /^(?:account-|accounts-|apps-|audit-|auth-|computer-|connected-mail-|dev-|email-|execution-issuer-|executor-|external-auth-|family-|local-cli-|local-inference-|machine-access-|mail-|mailbox-|member-|members-|mixpanel-analytics|model-|models-|organization-|person-|personal-settings-|product-usage|retained-import-|session-|super-users-|supervisor-|t3-|teams$|tier-plan-|tool-group-|usage-)/.test(base)
  }
  if (componentId === 'platform-i18n') {
    return /^(?:localization-|query-key|read-cache-|read-query-cache|vite-)/.test(base)
  }
  return false
}

export const ADMIN_COMPONENTS = [
  {
    id: 'shell-nav',
    label: 'Shell, Navigation, Routing & Startup',
    description:
      'Navigation stack, phone/desktop chrome, layout, router, native bridges, startup/tenant restoration, error reporting, and build freshness.',
    testPatterns: [
      'test/a11y-navigation.test.ts', 'test/navigation-*.test.ts', 'test/phone-navigation-*.test.ts',
      'test/route-*.test.ts', 'test/screen-bar*.test.ts', 'test/shell-*.test.ts',
      'test/sidebar-*.test.ts', 'test/tenant-*.test.ts', 'test/desktop-*.test.ts', 'test/native-*.test.ts',
    ],
    ownedPaths: [
      'admin/src/main.tsx',
      'admin/src/router*.tsx',
      'admin/src/router-lazy-pages.ts',
      'admin/src/styles.css',
      'admin/src/bridges/',
      'admin/src/layouts/',
      'admin/src/navigation/',
      'admin/src/pages/BootstrapPage.tsx',
      'admin/src/pages/NotFoundPage.tsx',
      'admin/src/pages/RouteErrorPage.tsx',
      'admin/src/facades/native-app-icon.ts',
      'admin/src/facades/navigation-directory/',
      'admin/src/facades/nessie-help/',
      'admin/src/facades/page-help/',
      'admin/src/facades/realtime/',
      'admin/src/lib/admin-release-notes.ts',
      'admin/src/lib/build-freshness.ts',
      'admin/src/lib/desktop*.ts',
      'admin/src/lib/direct-desktop-updater.ts',
      'admin/src/lib/disable-zoom.ts',
      'admin/src/lib/entry-departure.ts',
      'admin/src/lib/entry-stage-store.ts',
      'admin/src/lib/error-reporting.ts',
      'admin/src/lib/interface-app.ts',
      'admin/src/lib/interface/',
      'admin/src/lib/invitation-return.ts',
      'admin/src/lib/native-*.ts',
      'admin/src/lib/navigation-*.ts',
      'admin/src/lib/open-team-session.ts',
      'admin/src/lib/opening-team.ts',
      'admin/src/lib/platform.ts',
      'admin/src/lib/program-approval-team.ts',
      'admin/src/lib/program-handoff-location.ts',
      'admin/src/lib/reload-shortcut.ts',
      'admin/src/lib/session-snapshot-storage.ts',
      'admin/src/lib/shell-actions.ts',
      'admin/src/lib/sign-in-brand.ts',
      'admin/src/lib/sign-in-continuation.ts',
      'admin/src/lib/storage.ts',
      'admin/src/lib/team-archive.ts',
      'admin/src/lib/team-path.ts',
      'admin/src/lib/team-switch-*.ts',
      'admin/src/lib/tenant-*.ts',
      'admin/src/providers/EntryStageProvider.tsx',
      'admin/src/providers/FocusModeProvider.tsx',
      'admin/src/providers/FontScaleProvider.tsx',
      'admin/src/providers/LeaveGuardProvider.tsx',
      'admin/src/providers/ShellEnvironmentProvider.tsx',
      'admin/src/providers/ShellStateContext.tsx',
      'admin/src/providers/ambient-refresh-gate*.ts',
      'admin/src/providers/incoming-session-restoration.ts',
      'admin/src/providers/leave-guard-registry.ts',
      'admin/src/providers/native-memory-warning.ts',
      'admin/src/providers/session-query-client.ts',
      'admin/src/providers/session-snapshot-restoration.ts',
      'admin/src/providers/session-startup.ts',
      'admin/src/providers/team-query-state.ts',
      'admin/src/providers/useAdmissionRecovery.ts',
      'admin/src/providers/useCrossTabSessionRecovery.ts',
      'admin/src/providers/useLeaveGuard.ts',
      'admin/src/providers/useNativeHostedLink.ts',
      'admin/src/providers/useSectionFeatures.ts',
      'admin/src/providers/useSessionRestoration.ts',
      'admin/src/providers/useSessionSnapshotPersistence.ts',
      'admin/src/providers/useTeamContentContext.ts',
      'admin/src/providers/useTeamSessionRecovery.ts',
      'admin/src/providers/useTeamSwitchNavigation.ts',
      'admin/src/providers/useTenantHandoffRestoration.ts',
    ],
    sharedTriggerPaths: [
      'admin/index.html',
      'admin/public/boot-theme.js',
      'admin/public/sw.js',
      'infrastructure/docker/admin-nginx.conf',
    ],
  },
  {
    id: 'conversations-agents',
    label: 'Conversations, Agents, Triggers & Workflows',
    description:
      'Channels, messages, inbox, voice & calls, Kelpie/cloud browser, agents, site agents, triggers, and workflow designer.',
    testPatterns: [
      'test/agent-*.test.ts', 'test/agents-*.test.ts', 'test/browser-*.test.ts',
      'test/channel-*.test.ts', 'test/channels-*.test.ts', 'test/chat-*.test.ts',
      'test/conversation-*.test.ts', 'test/kelpie-*.test.ts', 'test/message-*.test.ts',
      'test/site-agent-*.test.ts', 'test/thinking-*.test.ts', 'test/thought-*.test.ts',
      'test/thread-*.test.ts', 'test/trigger-*.test.ts', 'test/voice-*.test.ts', 'test/workflow-*.test.ts',
    ],
    ownedPaths: [
      'admin/src/components/features/agent-portraits/',
      'admin/src/components/features/agent-store/',
      'admin/src/components/features/agent-templates/',
      'admin/src/components/features/agents/',
      'admin/src/components/features/announcements/',
      'admin/src/components/features/browser-cloud/',
      'admin/src/components/features/channels/',
      'admin/src/components/features/kelpie/',
      'admin/src/components/features/memory/',
      'admin/src/components/features/platform-skills/',
      'admin/src/components/features/recruits/',
      'admin/src/components/features/site-agents/',
      'admin/src/components/features/triggers/',
      'admin/src/components/features/voice/',
      'admin/src/components/features/workflow-designer/',
      'admin/src/components/features/workflow-tools/',
      'admin/src/components/features/workflows/',
      'admin/src/facades/agent-cards/',
      'admin/src/facades/agent-mailbox/',
      'admin/src/facades/agent-portraits/',
      'admin/src/facades/agent-store/',
      'admin/src/facades/agent-templates/',
      'admin/src/facades/agent-todos/',
      'admin/src/facades/agents/',
      'admin/src/facades/alerts/',
      'admin/src/facades/announcements/',
      'admin/src/facades/browser-cloud/',
      'admin/src/facades/calls/',
      'admin/src/facades/channels/',
      'admin/src/facades/designer/',
      'admin/src/facades/favorites/',
      'admin/src/facades/global-agents/',
      'admin/src/facades/kelpie/',
      'admin/src/facades/memory/',
      'admin/src/facades/messages/',
      'admin/src/components/features/notifications/',
      'admin/src/facades/notifications/',
      'admin/src/facades/personal-assistant/',
      'admin/src/facades/platform-push/',
      'admin/src/facades/platform-skills/',
      'admin/src/facades/presence/',
      'admin/src/facades/recruits/',
      'admin/src/facades/runs/',
      'admin/src/facades/site-agents/',
      'admin/src/facades/specialist-teams/',
      'admin/src/facades/threads/',
      'admin/src/facades/triggers/',
      'admin/src/facades/voice/',
      'admin/src/facades/web-push/',
      'admin/src/facades/workflows/',
      'admin/src/lib/agent-card-diagram.ts',
      'admin/src/lib/agent-identity.ts',
      'admin/src/lib/browser-window.ts',
      'admin/src/lib/channel-*.ts',
      'admin/src/lib/chat-message-link.ts',
      'admin/src/lib/conversation-*.ts',
      'admin/src/lib/dictation-text.ts',
      'admin/src/lib/message-markdown.ts',
      'admin/src/lib/presence-order.ts',
      'admin/src/lib/repository-setup-channel.ts',
      'admin/src/lib/schedule-words.ts',
      'admin/src/lib/site-agent-*.ts',
      'admin/src/lib/specialist-team-diagram.ts',
      'admin/src/lib/trigger-text.ts',
      'admin/src/lib/virtual-transcript.ts',
      'admin/src/lib/web-push.ts',
      'admin/src/lib/workflow-designer/',
      'admin/src/pages/Agent*.tsx',
      'admin/src/pages/AlertsPage.tsx',
      'admin/src/pages/AnnouncementsPage.tsx',
      'admin/src/pages/BrowserWindowPage.tsx',
      'admin/src/pages/Channel*.tsx',
      'admin/src/pages/NewsPage.tsx',
      'admin/src/pages/SiteAgent*.tsx',
      'admin/src/pages/ThreadsPage.tsx',
      'admin/src/pages/Trigger*.tsx',
      'admin/src/pages/UnreadMessagesPage.tsx',
      'admin/src/pages/Workflow*.tsx',
      'admin/src/pages/admin/Agent*.tsx',
      'admin/src/pages/admin/AutomationsPage.tsx',
      'admin/src/pages/admin/CloudBrowserSettingsPage.tsx',
      'admin/src/pages/admin/PlatformSkillsPage.tsx',
      'admin/src/pages/admin/SiteAgentsPage.tsx',
      'admin/src/pages/channels/',
      'admin/src/pages/thread-inbox-filter.ts',
      'admin/src/pages/workflow-designer/',
      'admin/src/providers/AgentIdentityProvider.tsx',
      'admin/src/providers/BrowserFloatContext.ts',
      'admin/src/providers/IncomingCallProvider.tsx',
      'admin/src/providers/PresenceProvider.tsx',
      'admin/src/providers/SiteAgent*.tsx',
      'admin/src/providers/notifications.css',
      'admin/src/providers/site-agent-*.ts',
      'admin/src/providers/useDirectConversationNavigation.ts',
      'admin/src/providers/useSiteAgentHostSdk.ts',
    ],
    sharedTriggerPaths: [
      'admin/src/hooks/useSiteAgent*.ts',
      'native/dictation/contract.ts',
      'native/dictation/transcription.ts',
    ],
  },
  {
    id: 'finance-clients',
    label: 'Finance, Billing, Clients & Comms CRM',
    description:
      'Live finance, payroll, cash, invoices, credits, UOA billing, clients, comms inbox/CRM, HubSpot sync, newsletters, outreach, and SMS.',
    testPatterns: [
      'test/billing-*.test.ts', 'test/client-*.test.ts', 'test/clients-*.test.ts',
      'test/comms-*.test.ts', 'test/crm-*.test.ts', 'test/deep-crm-*.test.ts',
      'test/finance-*.test.ts', 'test/newsletter-*.test.ts', 'test/outbox-*.test.ts',
      'test/outreach-*.test.ts', 'test/sms-*.test.ts', 'test/uoa-billing-*.test.ts',
    ],
    ownedPaths: [
      'admin/src/components/features/billing/',
      'admin/src/components/features/comms/',
      'admin/src/components/features/deep-crm/',
      'admin/src/components/features/finance/',
      'admin/src/components/features/hubspot-sync/',
      'admin/src/components/features/sms/',
      'admin/src/facades/billing/',
      'admin/src/facades/comms/',
      'admin/src/facades/comms-*/**',
      'admin/src/facades/finance-*/**',
      'admin/src/facades/finance-*.ts',
      'admin/src/facades/hubspot-sync/',
      'admin/src/facades/sms/',
      'admin/src/lib/billing-*.ts',
      'admin/src/lib/sms-review.ts',
      'admin/src/pages/Billing*.tsx',
      'admin/src/pages/Comms*.tsx',
      'admin/src/pages/ContactFormPublicPage.tsx',
      'admin/src/pages/FinancePage.tsx',
      'admin/src/pages/Newsletter*.tsx',
      'admin/src/pages/PayrollPage.tsx',
      'admin/src/pages/admin/FinanceSettingsPage.tsx',
      'admin/src/pages/admin/Sms*.tsx',
      'admin/src/pages/comms/',
      'admin/src/pages/finance-payroll/',
      'admin/src/providers/useFinancePageAdmission.ts',
    ],
    sharedTriggerPaths: [],
  },
  {
    id: 'knowledge-projects',
    label: 'Knowledge, Documents, Tables, Boards & Projects',
    description:
      'Knowledge base, documents, wireframes, spreadsheets, tables, Deepwater research, search, boards, projects, tickets, and tasks.',
    testPatterns: [
      'test/board-*.test.ts', 'test/collab-*.test.ts', 'test/dashboard-*.test.ts',
      'test/deep-test-*.test.ts', 'test/deep-water-*.test.ts',
      'test/document-*.test.ts', 'test/documents-*.test.ts',
      'test/finder-*.test.ts', 'test/knowledge-*.test.ts', 'test/linear-*.test.ts',
      'test/project-*.test.ts', 'test/projects-*.test.ts', 'test/search-*.test.ts',
      'test/spreadsheet-*.test.ts', 'test/tables-*.test.ts', 'test/task-*.test.ts',
      'test/ticket-*.test.ts', 'test/wireframe-*.test.ts', 'test/workbook-*.test.ts',
    ],
    ownedPaths: [
      'admin/src/components/features/dashboards/',
      'admin/src/components/features/deep-water/',
      'admin/src/components/features/deep-test/',
      'admin/src/components/features/knowledge/',
      'admin/src/components/features/projects/',
      'admin/src/components/features/search/',
      'admin/src/components/features/tables/',
      'admin/src/components/features/task-sets/',
      'admin/src/components/features/ticket-work/',
      'admin/src/facades/approvals/',
      'admin/src/facades/board-sources/',
      'admin/src/facades/boards/',
      'admin/src/facades/dashboards/',
      'admin/src/facades/deep-water/',
      'admin/src/facades/deeptest/',
      'admin/src/facades/github-ci/',
      'admin/src/facades/iterations/',
      'admin/src/facades/knowledge/',
      'admin/src/facades/outcome-jobs/',
      'admin/src/facades/projects/',
      'admin/src/facades/related/',
      'admin/src/facades/search/',
      'admin/src/components/features/statuses/',
      'admin/src/facades/statuses/',
      'admin/src/facades/tables/',
      'admin/src/facades/task-attachments/',
      'admin/src/facades/task-comments/',
      'admin/src/facades/task-fields/',
      'admin/src/facades/task-labels/',
      'admin/src/facades/task-sets/',
      'admin/src/facades/task-types/',
      'admin/src/facades/tasks/',
      'admin/src/facades/ticket-work/',
      'admin/src/facades/web-search/',
      'admin/src/lib/activity-feed.ts',
      'admin/src/lib/collaboration-presence/',
      'admin/src/lib/document-*.ts',
      'admin/src/lib/highlight-passage.ts',
      'admin/src/lib/markdown-editor.ts',
      'admin/src/lib/project-icon*.ts',
      'admin/src/lib/research-report.ts',
      'admin/src/lib/share-document-link.ts',
      'admin/src/lib/shared-document-location.ts',
      'admin/src/lib/spreadsheet-*.ts',
      'admin/src/pages/DocumentWindowPage.tsx',
      'admin/src/pages/KnowledgeBasePage.tsx',
      'admin/src/pages/ProjectsIndexPage.tsx',
      'admin/src/pages/SearchPage.tsx',
      'admin/src/pages/SecurityProjectPage.tsx',
      'admin/src/pages/SharedDocumentPage.tsx',
      'admin/src/pages/TablesPage.tsx',
      'admin/src/pages/TaskSet*.tsx',
      'admin/src/pages/project/',
      'admin/src/providers/DashboardRealtimeProvider.tsx',
    ],
    sharedTriggerPaths: [],
  },
  {
    id: 'settings-ops',
    label: 'Settings, UOA, Teams, Auth, Computers & Connections',
    description:
      'Admin settings, UOA, teams, people, family mode, auth, computers/executors, T3 sessions, local inference, secrets, usage, MCP, and mail connections.',
    testPatterns: [
      'test/account-*.test.ts', 'test/accounts-*.test.ts', 'test/apps-*.test.ts',
      'test/audit-*.test.ts', 'test/auth-*.test.ts', 'test/computer-*.test.ts',
      'test/connected-mail-*.test.ts', 'test/dev-*.test.ts', 'test/executor-*.test.ts',
      'test/external-auth-*.test.ts', 'test/family-*.test.ts', 'test/mail-*.test.ts',
      'test/mailbox-*.test.ts', 'test/member-*.test.ts', 'test/model-*.test.ts',
      'test/models-*.test.ts', 'test/organization-*.test.ts', 'test/person-*.test.ts',
      'test/personal-settings-*.test.ts', 'test/session-*.test.ts', 'test/t3-*.test.ts', 'test/usage-*.test.ts',
    ],
    ownedPaths: [
      'admin/src/family/',
      'admin/src/components/features/accounts/',
      'admin/src/components/features/apps/',
      'admin/src/components/features/audit/',
      'admin/src/components/features/brand-marks.tsx',
      'admin/src/components/features/calendar/',
      'admin/src/components/features/calendar-sharing/',
      'admin/src/components/features/connected-mail/',
      'admin/src/components/features/dev/',
      'admin/src/components/features/email-addresses/',
      'admin/src/components/features/email-signatures/',
      'admin/src/components/features/executors/',
      'admin/src/components/features/google/',
      'admin/src/components/features/inference-models/',
      'admin/src/components/features/local-inference/',
      'admin/src/components/features/mailbox-connections/',
      'admin/src/components/features/mailbox/',
      'admin/src/components/features/member-rules/',
      'admin/src/components/features/members/',
      'admin/src/components/features/microsoft/',
      'admin/src/components/features/model-tiers/',
      'admin/src/components/features/overview/',
      'admin/src/components/features/paired-agents/',
      'admin/src/components/features/people/',
      'admin/src/components/features/person-settings/',
      'admin/src/components/features/safeguarding/',
      'admin/src/components/features/secrets/',
      'admin/src/components/features/settings/',
      'admin/src/components/features/supervision/',
      'admin/src/components/features/team-calendar/',
      'admin/src/components/features/tool-feedback/',
      'admin/src/components/features/usage/',
      'admin/src/facades/accounts/',
      'admin/src/facades/admin-overview/',
      'admin/src/facades/agent-access/',
      'admin/src/facades/app-connection-requests/',
      'admin/src/facades/apps/',
      'admin/src/facades/audit/',
      'admin/src/facades/auth/',
      'admin/src/facades/automatic-membership/',
      'admin/src/facades/connections/',
      'admin/src/facades/dev/',
      'admin/src/facades/email-media/',
      'admin/src/facades/email-signature/',
      'admin/src/facades/executors/',
      'admin/src/facades/feedback/',
      'admin/src/facades/gmail/',
      'admin/src/facades/inference-models/',
      'admin/src/facades/inference-profiles/',
      'admin/src/facades/integrations/',
      'admin/src/facades/local-inference/',
      'admin/src/facades/mail/',
      'admin/src/facades/mailbox-connections/',
      'admin/src/facades/member-rules/',
      'admin/src/facades/ops-health/',
      'admin/src/facades/organization/',
      'admin/src/facades/person-settings/',
      'admin/src/facades/policy/',
      'admin/src/facades/safeguarding/',
      'admin/src/facades/secrets/',
      'admin/src/facades/settings/',
      'admin/src/facades/standing-policies/',
      'admin/src/facades/subscriptions/',
      'admin/src/facades/supervision/',
      'admin/src/facades/system-tool-feedback/',
      'admin/src/facades/team-calendar/',
      'admin/src/facades/team/',
      'admin/src/facades/tool-grants/',
      'admin/src/facades/tools/',
      'admin/src/facades/usage/',
      'admin/src/facades/users/',
      'admin/src/lib/access-token-timing.ts',
      'admin/src/lib/account-slots.ts',
      'admin/src/lib/app-store-app.ts',
      'admin/src/lib/browser-handoff.ts',
      'admin/src/lib/brand-marks.ts',
      'admin/src/lib/dev-*.ts',
      'admin/src/lib/executor-*.ts',
      'admin/src/lib/external-auth*.ts',
      'admin/src/lib/family-sign-up.ts',
      'admin/src/lib/imported-session-policy.ts',
      'admin/src/lib/local-inference-desktop.ts',
      'admin/src/lib/member-display-name.ts',
      'admin/src/lib/mixpanel-analytics.ts',
      'admin/src/lib/organization-theme-style.ts',
      'admin/src/lib/pkce.ts',
      'admin/src/lib/portable-sign-in.ts',
      'admin/src/lib/product-usage*.ts',
      'admin/src/lib/recent-t3-sessions.ts',
      'admin/src/lib/render-team-diagram.ts',
      'admin/src/lib/resume-t3-lists.ts',
      'admin/src/lib/retained-import-navigation.ts',
      'admin/src/lib/secret-scopes.ts',
      'admin/src/lib/session-catalog.ts',
      'admin/src/lib/session-client.ts',
      'admin/src/lib/session-debug-*.ts',
      'admin/src/lib/session-device.ts',
      'admin/src/lib/session-page-controls.ts',
      'admin/src/lib/session-tool-schemas.ts',
      'admin/src/lib/signed-in-accounts.ts',
      'admin/src/lib/t3-catalog-pages.ts',
      'admin/src/lib/t3-thread-groups.ts',
      'admin/src/lib/team-avatar.ts',
      'admin/src/lib/team-content-context.ts',
      'admin/src/lib/team-diagram.ts',
      'admin/src/lib/team-invitation-label.ts',
      'admin/src/lib/teams.ts',
      'admin/src/lib/theme-storage.ts',
      'admin/src/lib/time-zones.ts',
      'admin/src/lib/tool-group-evaluation-webmcp.ts',
      'admin/src/lib/user-display-label.ts',
      'admin/src/pages/AppDetailPage.tsx',
      'admin/src/pages/AppsPage.tsx',
      'admin/src/pages/AuditLogPage.tsx',
      'admin/src/pages/Computer*.tsx',
      'admin/src/pages/ConnectedMailPage.tsx',
      'admin/src/pages/Dev*.tsx',
      'admin/src/pages/Executor*.tsx',
      'admin/src/pages/FeedbackPage.tsx',
      'admin/src/pages/Login*.tsx',
      'admin/src/pages/OpsHealthPage.tsx',
      'admin/src/pages/PolicyPage.tsx',
      'admin/src/pages/TeamArchiveReceiptPage.tsx',
      'admin/src/pages/TeamCalendarPage.tsx',
      'admin/src/pages/TokenUsagePage.tsx',
      'admin/src/pages/Tool*.tsx',
      'admin/src/pages/admin/AddEmailAddressPage.tsx',
      'admin/src/pages/admin/AuditEntryPage.tsx',
      'admin/src/pages/admin/CompanyConnectionsPage.tsx',
      'admin/src/pages/admin/EmailAddressesPage.tsx',
      'admin/src/pages/admin/EnterprisePage.tsx',
      'admin/src/pages/admin/KeysPage.tsx',
      'admin/src/pages/admin/LocalPeopleRoster.tsx',
      'admin/src/pages/admin/Model*.tsx',
      'admin/src/pages/admin/Organization*.tsx',
      'admin/src/pages/admin/OverviewPage.tsx',
      'admin/src/pages/admin/PeoplePage.tsx',
      'admin/src/pages/admin/Safeguarding*.tsx',
      'admin/src/pages/admin/SessionDebugPage.tsx',
      'admin/src/pages/admin/Super*.tsx',
      'admin/src/pages/admin/Team*.tsx',
      'admin/src/pages/admin/TelemetryPage.tsx',
      'admin/src/pages/admin/ToolFeedbackPage.tsx',
      'admin/src/pages/admin/UsagePage.tsx',
      'admin/src/pages/admin/integrations/',
      'admin/src/pages/feedback/',
      'admin/src/pages/login/',
      'admin/src/pages/settings/',
      'admin/src/providers/AuthSessionProvider.tsx',
      'admin/src/providers/ExternalAuthProvider.tsx',
      'admin/src/providers/MixpanelAnalyticsProvider.tsx',
      'admin/src/providers/ProductUsageProvider.tsx',
      'admin/src/providers/ShakeFeedbackContext.tsx',
      'admin/src/providers/ThemeProvider.tsx',
      'admin/src/providers/auth-session-*.ts',
      'admin/src/providers/external-auth-navigation.ts',
      'admin/src/providers/me-response-identity.ts',
      'admin/src/providers/terminal-session-logout.ts',
      'admin/src/providers/theme-resolution.ts',
      'admin/src/providers/useAccessTokenRenewal.ts',
      'admin/src/providers/useAccountSessions.ts',
      'admin/src/providers/useInteractiveSignIn.ts',
      'admin/src/providers/useSessionLogout.ts',
    ],
    sharedTriggerPaths: [],
  },
  {
    id: 'platform-i18n',
    label: 'Platform, i18n, Primitives & Design-System Invariants',
    description:
      'Localization catalogs, UI copy/query-key/mutation-feedback invariants, shared primitives, overlays, hooks, cache utilities, and Vite/bundle rules.',
    testPatterns: [
      'test/localization-*.test.ts', 'test/query-key*.test.ts', 'test/read-cache-*.test.ts',
      'test/read-query-cache.test.ts', 'test/vite-*.test.ts', 'test/bundle-budget.test.ts',
      'test/mutation-feedback.test.ts', 'test/component-ownership.test.ts',
    ],
    ownedPaths: [
      'admin/src/components/overlays/',
      'admin/src/components/primitives/',
      'admin/src/components/shared/',
      'admin/src/facades/forms/',
      'admin/src/facades/pagination/',
      'admin/src/facades/shared/',
      'admin/src/hooks/',
      'admin/src/lib/avatar.ts',
      'admin/src/lib/blob-cache.ts',
      'admin/src/lib/bounded-text-preview.ts',
      'admin/src/lib/capture-video-still.ts',
      'admin/src/lib/claimed-errors.ts',
      'admin/src/lib/countries.ts',
      'admin/src/lib/draft-storage.ts',
      'admin/src/lib/error-reporting-client.ts',
      'admin/src/lib/format-bytes.ts',
      'admin/src/lib/haptics.ts',
      'admin/src/lib/identity-shape.ts',
      'admin/src/lib/local-datetime.ts',
      'admin/src/lib/open-external-url.ts',
      'admin/src/lib/popover-placement.ts',
      'admin/src/lib/push-surface.ts',
      'admin/src/lib/read-query-cache.ts',
      'admin/src/lib/seed-hash.ts',
      'admin/src/lib/sha256-hex.ts',
      'admin/src/lib/sse.ts',
      'admin/src/lib/status-sentences.ts',
      'admin/src/lib/textarea-caret.ts',
      'admin/src/lib/upload-xhr.ts',
      'admin/src/lib/uploads.ts',
      'admin/src/lib/url.ts',
      'admin/src/providers/read-cache-policy.ts',
      'admin/src/providers/useContentMutation.ts',
    ],
    sharedTriggerPaths: [
      'admin/scripts/check-bundle-budget.mjs',
      'admin/scripts/precompress-dist.mjs',
    ],
  },
]

export const ADMIN_COMPONENT_IDS = ADMIN_COMPONENTS.map(component => component.id)
const COMPONENT_BY_ID = new Map(ADMIN_COMPONENTS.map(component => [component.id, component]))

export const GLOBAL_ADMIN_TRIGGER_PATHS = [
  'package.json',
  'pnpm-lock.yaml',
  'pnpm-workspace.yaml',
  'turbo.json',
  'turbo.jsonc',
  'tsconfig.json',
  'tsconfig.base.json',
  'eslint.config.js',
  '.npmrc',
  'scripts/admin-components.mjs',
  'admin/package.json',
  'admin/turbo.json',
  'admin/tsconfig*.json',
  'admin/vite*',
  'admin/scripts/run-tests.mjs',
  'admin/src/i18n/',
  'admin/src/lib/api-client.ts',
  'admin/src/lib/api-base-url.ts',
  'admin/src/lib/query-keys.ts',
  'admin/src/providers/ApiClientProvider.tsx',
  'admin/src/providers/AppProvider.tsx',
  'admin/src/providers/LocalizationProvider.tsx',
  'admin/src/providers/QueryProvider.tsx',
  'admin/src/providers/TeamQueryProvider.tsx',
  'admin/src/providers/ToastProvider.tsx',
  'admin/test/support/',
  'packages/',
  'api/prisma/',
  'executor/pnpm-lock.yaml',
  'executor/scripts/compile.mjs',
  'executor/tsconfig.base.json',
  'executor/packages/protocol/',
  'executor/packages/support/',
  'executor/packages/t3-session-source/',
  'executor/packaging/session-engine/',
  'executor/patches/t3-session/',
  'executor/src/t3-session/requests/',
]

function matchesPattern(filePath, pattern) {
  if (pattern.includes('*')) {
    return posix.matchesGlob(filePath, pattern.endsWith('/') ? `${pattern}**` : pattern)
  }
  if (pattern.endsWith('/')) return filePath === pattern.slice(0, -1) || filePath.startsWith(pattern)
  return filePath === pattern
}

function isGlobalTrigger(filePath) {
  return GLOBAL_ADMIN_TRIGGER_PATHS.some(pattern => matchesPattern(filePath, pattern))
}

function isAdminE2ePath(filePath) {
  return filePath === 'admin/e2e' || filePath.startsWith('admin/e2e/')
}

function isPureDocPath(filePath) {
  if (filePath === 'AGENTS.md' || filePath.startsWith('docs/') || filePath.startsWith('memory/')) return true
  return filePath.endsWith('.md') && !/(?:^|\/)(?:test|tests|fixtures|__fixtures__)\//.test(filePath)
}

function createFallbackUiClassifier() {
  const UI_MARKERS = /from '(jsdom|react-dom\/server|react-dom\/client)'/
  const UI_HARNESSES = /support\/phone-navigation-viewport-harness|deep-water-render-fixture/
  const LOCAL_IMPORTS = /\b(?:from\s*|import\s*(?:\(\s*)?)['"](\.\.?\/[^'"]+)['"]/g
  const EXTENSIONS = ['.ts', '.tsx', '.js', '.mjs', '/index.ts', '/index.tsx']
  const uiResultCache = new Map()
  const parsedCache = new Map()
  const isFile = path => {
    try { return statSync(path).isFile() } catch { return false }
  }
  const parseFile = resolvedPath => {
    if (parsedCache.has(resolvedPath)) return parsedCache.get(resolvedPath)
    const source = readFileSync(resolvedPath, 'utf8')
    const directUi = UI_MARKERS.test(source) || UI_HARNESSES.test(source)
    const fromDir = dirname(resolvedPath)
    const localImports = []
    for (const match of source.matchAll(LOCAL_IMPORTS)) {
      const imported = resolve(fromDir, match[1])
      const stem = imported.replace(/\.[cm]?jsx?$/, '')
      const local = [imported, ...EXTENSIONS.map(ext => stem + ext)].find(isFile)
      if (local && !localImports.includes(local)) localImports.push(local)
    }
    const parsed = { directUi, localImports }
    parsedCache.set(resolvedPath, parsed)
    return parsed
  }
  const isFileUi = filename => {
    const entry = resolve(filename)
    if (uiResultCache.has(entry)) return uiResultCache.get(entry)
    let nextIndex = 0
    const indices = new Map()
    const lowlink = new Map()
    const stack = []
    const onStack = new Set()
    const strongConnect = node => {
      const idx = nextIndex++
      indices.set(node, idx)
      lowlink.set(node, idx)
      stack.push(node)
      onStack.add(node)
      for (const dep of parseFile(node).localImports) {
        if (uiResultCache.has(dep)) continue
        if (!indices.has(dep)) {
          strongConnect(dep)
          lowlink.set(node, Math.min(lowlink.get(node), lowlink.get(dep)))
        } else if (onStack.has(dep)) {
          lowlink.set(node, Math.min(lowlink.get(node), indices.get(dep)))
        }
      }
      if (lowlink.get(node) === idx) {
        const members = []
        let member
        do {
          member = stack.pop()
          onStack.delete(member)
          members.push(member)
        } while (member !== node)
        const hasUi = members.some(m => {
          const info = parsedCache.get(m)
          return info.directUi || info.localImports.some(d => uiResultCache.get(d) === true)
        })
        for (const m of members) uiResultCache.set(m, hasUi)
      }
    }
    strongConnect(entry)
    return uiResultCache.get(entry) === true
  }
  return { isFileUi }
}

/**
 * Classifies one non-UI `@nessie/admin` unit test path (`test/...` or `admin/test/...`)
 * into exactly one of the 6 components, throwing on unknown or ambiguous paths.
 */
export function classifyAdminUnitTestFile(relPath) {
  const rel = normalizeAdminTestPath(relPath)
  if (!rel.startsWith('test/') || !/\.test\.tsx?$/.test(rel)) {
    throw new Error(`Expected an admin test path under test/**/*.test.{ts,tsx}, received "${relPath}"`)
  }
  const base = basename(rel).replace(/\.test\.tsx?$/, '')
  const matched = []
  for (const component of ADMIN_COMPONENTS) {
    if (matchesTestForComponent(component.id, base)) matched.push(component.id)
  }
  if (matched.length === 0) {
    throw new Error(`Admin unit test file "${rel}" did not match any component`)
  }
  if (matched.length > 1) {
    throw new Error(`Admin unit test file "${rel}" matched multiple components: ${matched.join(', ')}`)
  }
  return matched[0]
}

/**
 * Enumerates all non-UI unit test files under `<adminDir>/test/**` (returning `[]` when absent).
 */
export function walkAdminUnitTestFiles(adminDir = DEFAULT_ADMIN_DIR) {
  const resolvedAdminDir = resolve(adminDir)
  const testRoot = resolve(resolvedAdminDir, 'test')
  if (!existsSync(testRoot)) return []

  const classifier = runTestsModule?.createUiTestClassifier
    ? runTestsModule.createUiTestClassifier()
    : createFallbackUiClassifier()
  const files = []
  const visit = currentDir => {
    for (const entry of readdirSync(currentDir, { withFileTypes: true })) {
      const fullPath = resolve(currentDir, entry.name)
      if (entry.isDirectory()) visit(fullPath)
      else if (entry.isFile() && /\.test\.tsx?$/.test(entry.name) && !classifier.isFileUi(fullPath)) {
        files.push(normalizeAdminTestPath(relative(resolvedAdminDir, fullPath)))
      }
    }
  }
  visit(testRoot)
  return files.sort()
}

/**
 * Lists sorted non-UI unit test files (`test/...`) belonging to `componentId`.
 */
export function listAdminComponentTestFiles(componentId, adminDir = DEFAULT_ADMIN_DIR) {
  if (!COMPONENT_BY_ID.has(componentId)) {
    throw new Error(
      `Unknown admin component "${componentId}". Expected one of: ${ADMIN_COMPONENT_IDS.join(', ')}`,
    )
  }
  return walkAdminUnitTestFiles(adminDir).filter(rel => classifyAdminUnitTestFile(rel) === componentId)
}

/**
 * Maps repository-relative changed files to the affected `@nessie/admin` unit components using
 * component path rules, the memoized reverse-import graph, and safe global fallbacks.
 */
export function resolveAffectedAdminComponents(changedFiles, { adminDir = DEFAULT_ADMIN_DIR } = {}) {
  if (!Array.isArray(changedFiles)) {
    throw new TypeError('changedFiles must be an array of repository-relative file paths')
  }
  if (changedFiles.length === 0) return []

  const resolvedAdminDir = resolve(adminDir)
  const resolvedRepoRoot = resolve(resolvedAdminDir, '..')
  const hasAdminTestDir = existsSync(resolve(resolvedAdminDir, 'test'))
  const graph = hasAdminTestDir && runTestsModule?.buildAdminUnitTestGraph
    ? runTestsModule.buildAdminUnitTestGraph({ adminDir: resolvedAdminDir, repoRoot: resolvedRepoRoot })
    : null

  const affected = new Set()
  const nonGlobalCandidateAbs = []

  for (const rawFile of changedFiles) {
    const filePath = normalizeRepoPath(rawFile)
    if (!filePath || isAdminE2ePath(filePath) || isPureDocPath(filePath)) continue

    if (isGlobalTrigger(filePath)) {
      return [...ADMIN_COMPONENT_IDS]
    }

    if (filePath.startsWith('admin/test/') && /\.test\.tsx?$/.test(filePath)) {
      const adminRel = normalizeAdminTestPath(filePath)
      const absPath = resolve(resolvedAdminDir, adminRel)
      if (graph) {
        if (graph.uiTestSet.has(adminRel)) continue
        if (!graph.unitTestSet.has(adminRel) && existsSync(absPath) && graph.classifier.isFileUi(absPath)) continue
      }
      try {
        affected.add(classifyAdminUnitTestFile(filePath))
      } catch {
        return [...ADMIN_COMPONENT_IDS]
      }
      nonGlobalCandidateAbs.push(absPath)
      continue
    }

    let matchedAnyComponent = false
    for (const component of ADMIN_COMPONENTS) {
      const hit = component.ownedPaths.some(pattern => matchesPattern(filePath, pattern))
        || component.sharedTriggerPaths.some(pattern => matchesPattern(filePath, pattern))
      if (hit) {
        affected.add(component.id)
        matchedAnyComponent = true
      }
    }

    if (filePath.startsWith('admin/')) {
      const absPath = resolve(resolvedAdminDir, filePath.slice('admin/'.length))
      if (!matchedAnyComponent) {
        const isUiHelper = filePath.startsWith('admin/test/')
          && graph
          && existsSync(absPath)
          && graph.classifier.isFileUi(absPath)
        if (isUiHelper) continue
        if (graph && graph.findReverseDependentUnitTests([absPath]).length > 0) {
          nonGlobalCandidateAbs.push(absPath)
          continue
        }
        return [...ADMIN_COMPONENT_IDS]
      }
      nonGlobalCandidateAbs.push(absPath)
    } else {
      nonGlobalCandidateAbs.push(resolve(resolvedRepoRoot, filePath))
    }
  }

  if (graph && nonGlobalCandidateAbs.length > 0) {
    for (const dependentTest of graph.findReverseDependentUnitTests(nonGlobalCandidateAbs)) {
      try {
        affected.add(classifyAdminUnitTestFile(dependentTest))
      } catch {
        return [...ADMIN_COMPONENT_IDS]
      }
    }
  }

  return ADMIN_COMPONENT_IDS.filter(id => affected.has(id))
}

/**
 * Verifies that every non-UI unit test under `<adminDir>/test` maps to exactly one of the 6
 * components and every component is non-empty. Skips cleanly when `<adminDir>/test` is absent.
 */
export function verifyAdminComponentsPartition(adminDir = DEFAULT_ADMIN_DIR) {
  const testRoot = resolve(adminDir, 'test')
  if (!existsSync(testRoot)) {
    return {
      skipped: true,
      reason: 'admin/test directory not found; skipping partition check.',
      totalTests: 0,
      counts: Object.fromEntries(ADMIN_COMPONENT_IDS.map(id => [id, 0])),
    }
  }

  const testFiles = walkAdminUnitTestFiles(adminDir)
  const counts = Object.fromEntries(ADMIN_COMPONENT_IDS.map(id => [id, 0]))
  const errors = []

  for (const rel of testFiles) {
    try {
      const id = classifyAdminUnitTestFile(rel)
      counts[id] += 1
    } catch (error) {
      errors.push(error instanceof Error ? error.message : String(error))
    }
  }

  for (const id of ADMIN_COMPONENT_IDS) {
    if (counts[id] === 0) {
      errors.push(`Admin component "${id}" has 0 assigned unit test files`)
    }
  }

  if (errors.length > 0) {
    throw new Error(`Admin component partition verification failed:\n${errors.join('\n')}`)
  }

  return {
    skipped: false,
    totalTests: testFiles.length,
    counts,
  }
}

function main(args) {
  let check = false
  let json = false
  let adminDir = DEFAULT_ADMIN_DIR

  for (let index = 0; index < args.length; index += 1) {
    const token = args[index]
    if (token === '--check') {
      check = true
    } else if (token === '--json') {
      json = true
    } else if (token.startsWith('--admin-dir=')) {
      adminDir = resolve(token.slice('--admin-dir='.length))
    } else if (token === '--admin-dir') {
      index += 1
      if (index >= args.length) throw new Error('--admin-dir requires a directory path')
      adminDir = resolve(args[index])
    } else {
      console.error('Usage: node scripts/admin-components.mjs [--check] [--json] [--admin-dir <dir>]')
      process.exitCode = 2
      return
    }
  }

  if (!check && !json && args.length > 0) {
    console.error('Usage: node scripts/admin-components.mjs [--check] [--json] [--admin-dir <dir>]')
    process.exitCode = 2
    return
  }

  const result = verifyAdminComponentsPartition(adminDir)
  if (json) {
    console.log(JSON.stringify(result, null, 2))
    return
  }
  if (result.skipped) {
    console.log(`admin-components: ${result.reason}`)
    return
  }

  const summary = ADMIN_COMPONENT_IDS.map(id => `${id}=${result.counts[id]}`).join(', ')
  console.log(`admin-components: verified ${result.totalTests} unit test file(s) across 6 components (${summary})`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    main(process.argv.slice(2))
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  }
}
