import { existsSync, readdirSync } from 'node:fs'
import { basename, posix, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const REPO_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))
const DEFAULT_API_DIR = resolve(REPO_ROOT, 'api')

const toPosix = value => String(value).replaceAll('\\', '/')

const stripLeadingDotSlash = value => value.replace(/^(?:\.\/)+/, '')

function normalizeRepoPath(filePath) {
  let normalized = stripLeadingDotSlash(toPosix(filePath.trim()))
  if (normalized.startsWith('/')) normalized = normalized.slice(1)
  return normalized
}

export function normalizeApiTestPath(relPath) {
  const normalized = stripLeadingDotSlash(toPosix(relPath.trim()))
  if (normalized.startsWith('api/')) return normalized.slice('api/'.length)
  return normalized
}

const CONFORMANCE_COMPONENT = {
  'test/conformance/agents.test.ts': 'agents',
  'test/conformance/alerts.test.ts': 'conversations',
  'test/conformance/approvals.test.ts': 'work-boards',
  'test/conformance/audit-log.test.ts': 'billing-ops',
  'test/conformance/channels.test.ts': 'conversations',
  'test/conformance/knowledge.test.ts': 'knowledge',
  'test/conformance/resources-read.test.ts': 'foundation',
  'test/conformance/runs.test.ts': 'conversations',
  'test/conformance/tenant-store.test.ts': 'foundation',
  'test/conformance/triggers.test.ts': 'work-boards',
}

const EXACT_TEST_OWNER = {
  // foundation
  'api-boot-no-seeding': 'foundation',
  'api-compile-output': 'foundation',
  'api-composition-root': 'foundation',
  'api-drain': 'foundation',
  'brand-logo-instance': 'foundation',
  'browser-handoff': 'foundation',
  'browser-homepage-team': 'foundation',
  'browser-team-session-routes': 'foundation',
  'build-declaration-boundary': 'foundation',
  'cors-origin': 'foundation',
  'external-organization': 'foundation',
  'guest-api-access': 'foundation',
  'guest-roster-db': 'foundation',
  'homepage-region': 'foundation',
  'identity-display': 'foundation',
  'if-match-conditional-writes': 'foundation',
  'native-delta-codec': 'foundation',
  'native-delta-db': 'foundation',
  'navigation-sections': 'foundation',
  'nessie-help-route': 'foundation',
  'password-hash': 'foundation',
  'people-local-postgres': 'foundation',
  'people-routes': 'foundation',
  'person-display-errors': 'foundation',
  'preferences-merge': 'foundation',
  'profile-avatar-patch-gate': 'foundation',
  'public-origin': 'foundation',
  'raw-body-json-parser-postgres': 'foundation',
  'request-admission-facts': 'foundation',
  'request-admission-round-trips': 'foundation',
  'request-team-name': 'foundation',
  'route-size-boundaries': 'foundation',
  'safeguarding-review-db': 'foundation',
  'selected-team-people': 'foundation',
  'selected-team-refresh-postgres': 'foundation',
  'selected-team-user-directory-postgres': 'foundation',
  'sso-email-verification': 'foundation',
  'switch-actor-context-postgres': 'foundation',
  'system-teams-db': 'foundation',
  'typed-domain-errors': 'foundation',
  'workspace-rename-uoa': 'foundation',

  // agents
  'auto-review-policy-facet': 'agents',
  'global-agent-bootstrap-db': 'agents',
  'nessie-recruit-access-db': 'agents',
  'personal-agent-todos-db': 'agents',
  'private-agent-conversation-db': 'agents',
  'private-agent-conversation-route-postgres': 'agents',
  'private-agent-lifecycle': 'agents',
  'public-skill-import': 'agents',
  'remember-maintenance-protocol': 'agents',
  'system-agent-conversation-db': 'agents',

  // conversations
  'announcement-confirmation-display': 'conversations',
  'attention-surface-read': 'conversations',
  'boot-queries-db': 'conversations',
  'chat-catalog-conformance': 'conversations',
  'chat-tool-loop-content': 'conversations',
  'chat-tool-loop-rounds': 'conversations',
  'delegated-system-dm-enqueue-sites': 'conversations',
  'delegated-system-dm-identity-db': 'conversations',
  'device-token-recovery-routes': 'conversations',
  'devices-routes': 'conversations',
  'favorites': 'conversations',
  'guest-channels-db': 'conversations',
  'live-progress-postgres': 'conversations',
  'hidden-system-messages': 'conversations',
  'invitation-alert-display': 'conversations',
  'managed-run-source': 'conversations',
  'mark-read-agent-dm-workspace': 'conversations',
  'mark-read-authority-postgres': 'conversations',
  'markdown-stream': 'conversations',
  'memory-readers-auth-postgres': 'conversations',
  'orchestrate-decide-chokepoint': 'conversations',
  'org-wide-mentions-postgres': 'conversations',
  'original-reader-authority-postgres': 'conversations',
  'presence': 'conversations',
  'presence-since-postgres': 'conversations',
  'reply-threads': 'conversations',
  'selected-mention-tokens': 'conversations',
  'steering-chat-receipt-migration-postgres': 'conversations',
  'thought-audience-access': 'conversations',
  'thought-entity-search-postgres': 'conversations',
  'thought-outcome-postgres': 'conversations',
  'thread-delta-db': 'conversations',
  'thought-practice-audience': 'conversations',
  'thought-search-team-receipts-postgres': 'conversations',
  'unread-badges': 'conversations',
  'unread-direct-messages': 'conversations',
  'user-event-stream': 'conversations',
  'user-statuses': 'conversations',
  'users-channel-placement-postgres': 'conversations',
  'web-push-tenant-scope': 'conversations',
  'ws-directory-recovery': 'conversations',

  // knowledge
  'archive': 'knowledge',
  'canonical-share-audience-postgres': 'knowledge',
  'design-studio-routes-db': 'knowledge',
  'entity-search-route-db': 'knowledge',
  'entity-search-mail-route-db': 'knowledge',
  'entity-search-people-route-db': 'knowledge',
  'guest-documents-db': 'knowledge',
  'related-customer-tickets': 'knowledge',
  'related-entities': 'knowledge',
  'librarian': 'knowledge',
  'local-core-publication-db': 'knowledge',
  'private-reference-access': 'knowledge',
  'reference-list-postgres': 'knowledge',
  'search-query-embedding': 'knowledge',
  'shared-web-page-db': 'knowledge',
  'uploads-authorization': 'knowledge',
  'web-search-routes': 'knowledge',
  'zip-preview': 'knowledge',

  // work-boards
  'guest-reach-crawl-db': 'work-boards',
  'guest-reach-db': 'work-boards',
  'guest-setup-db': 'work-boards',
  'internal-events-contracts-migration': 'work-boards',
  'member-board-sharing-db': 'work-boards',
  'calendar-reach-db': 'work-boards',
  'calendar-schedule-db': 'work-boards',
  'nessie-calendars-db': 'work-boards',
  'product-integration-runs-migration': 'work-boards',
  'resource-lock-release': 'work-boards',
  'scheduled-trigger-origin': 'work-boards',
  'team-calendar-meetings-db': 'work-boards',
  'team-calendar-week-db': 'work-boards',

  // comms
  'conversation-records': 'comms',
  'mobile-channels-clients-loading': 'comms',

  // t3-sessions
  'personal-connection-model': 't3-sessions',
  'personal-knowledge-embedding-source': 't3-sessions',
  'personal-message-delivery': 't3-sessions',
  'server-codex-retirement': 't3-sessions',
  'standing-policy-routes': 't3-sessions',
  'tool-call-screenshots': 't3-sessions',

  // mcp-integrations
  'mcp-dev-computers': 'mcp-integrations',
  'api-apps-store-postgres': 'mcp-integrations',
  'mandatory-actions-postgres': 'mcp-integrations',
  'oauth-client-config': 'mcp-integrations',
  'owned-catalog-routes': 'mcp-integrations',
  'protected-mcp-tool-grants': 'mcp-integrations',

  // billing-ops
  'account-status': 'billing-ops',
  'accounts-routes': 'billing-ops',
  'admin-overview': 'billing-ops',
  'admin-overview-postgres': 'billing-ops',
  'budget-alert-bell-db': 'billing-ops',
  'checkpoint-secret-rotation': 'billing-ops',
  'feedback-issue-privacy': 'billing-ops',
  'file-usage-summary': 'billing-ops',
  'global-rate-limit-hook': 'billing-ops',
  'growing-index-pagination': 'billing-ops',
  'health-readiness': 'billing-ops',
  'held-run-credit-budgets': 'billing-ops',
  'index-history-pagination': 'billing-ops',
  'infisical-vault': 'billing-ops',
  'local-usage-pricing-db': 'billing-ops',
  'log-history-pagination': 'billing-ops',
  'maintenance-timers': 'billing-ops',
  'ops-health-rate-limit-windows': 'billing-ops',
  'platform-announcements': 'billing-ops',
  'rate-limit-client-id': 'billing-ops',
  'request-log-url': 'billing-ops',
  'refused-request-single-answer': 'billing-ops',
  'request-timing': 'billing-ops',
  'resource-sharing-foundation-migration': 'billing-ops',
  'runtime-source-revision': 'billing-ops',
  'security-scoping': 'billing-ops',
  'super-users-routes': 'billing-ops',
  'system-tool-feedback': 'billing-ops',
  'team-inference-model-catalog-routes': 'billing-ops',
  'tool-dispatch': 'billing-ops',
  'tool-grants': 'billing-ops',
  'versioned-at-rest-key-metadata-migration': 'billing-ops',
}

function matchesTestForComponent(componentId, rel, base) {
  if (rel.startsWith('test/conformance/')) {
    return CONFORMANCE_COMPONENT[rel] === componentId
  }
  const exact = EXACT_TEST_OWNER[base]
  if (exact !== undefined) return exact === componentId

  // Specific prefixes beat broader prefixes (e.g. mcp-finance- vs mcp-, uoa-billing- vs uoa-).
  if (componentId === 'finance') return /^(finance-|mcp-finance-)/.test(base)
  if (componentId === 't3-sessions') {
    return /^(t3-|dev-|executor-|kelpie-|local-cli-|local-inference-|personal-inference-|personal-automation-|chatgpt-|browser-)/.test(base)
  }
  if (componentId === 'mcp-integrations') {
    return (/^(mcp|home-widget)-/.test(base) && !/^mcp-finance-/.test(base))
      || /^(app-connection-|app-locks-|apps-|deeptest-|integration-|mail-|mailbox-|connected-mail-|private-mailbox-|gmail-|email-)/.test(base)
  }
  if (componentId === 'comms') {
    return /^(comms-|customer-comms-|clients-|client-|crm-|deepcrm-|deep-crm-|hubspot-sync-|sales-|newsletter-|contact-form|outreach-|outbox-|website-chat-|apple-business-|sms-|support-triage-)/.test(base)
  }
  if (componentId === 'knowledge') {
    return /^(knowledge-|document-|spreadsheet-|tables-|dashboard-|deepwater-|attachment-)/.test(base)
  }
  if (componentId === 'work-boards') {
    return /^(board-|linear-|github-ci-|project-|task-|tasks-|ticket-|workflow-|trigger-|triggers-|approval-|outcome-job-|sentry-webhook-|deepsignal-|execution-)/.test(base)
  }
  if (componentId === 'agents') {
    return /^(agent-|agents-|designer-|external-agent-|platform-skill|site-agent-|personal-assistant-)/.test(base)
  }
  if (componentId === 'conversations') {
    return /^(channel-|channels-|thread-|message-|realtime-|run-|call-|voice-|phone-|telephone-|twilio-|push-|user-alerts|alert-)/.test(base)
  }
  if (componentId === 'billing-ops') {
    return /^(uoa-billing-|uoa-credit-|uoa-sms-|uoa-voice-|uoa-telephone-|tool-group-|model-|inference-|ledger-|audit-|deployment-|error-|custom-theme|secret-|at-rest-secret-|policy-|access-check|disclosure-)/.test(base)
  }
  if (componentId === 'foundation') {
    return /^(auth-|uoa-(?!billing-|credit-|sms-|voice-|telephone-)|team-(?!calendar-|inference-)|organization-|tenant-|scoped-settings-|refresh-|session-|landing-|automatic-membership-|bootstrap-|family-|member-(?!board-)|supervised-|local-(?!cli-|inference-|core-publication-|usage-))/.test(base)
  }
  return false
}

export const API_COMPONENTS = [
  {
    id: 'foundation',
    label: 'Foundation, Auth & Tenancy',
    description: 'Auth, UOA identity/SSO/directory/teams, tenant routing, scoped settings, family supervision, and cross-cutting conformance/build gates.',
    testPatterns: [
      'test/auth-*.test.ts', 'test/uoa-*.test.ts (identity/org/team)', 'test/team-*.test.ts',
      'test/organization-*.test.ts', 'test/tenant-*.test.ts', 'test/scoped-settings-*.test.ts',
      'test/family-*.test.ts', 'test/member-*.test.ts', 'test/supervised-*.test.ts',
      'test/build-declaration-boundary.test.ts', 'test/api-compile-output.test.ts',
    ],
    ownedPaths: [
      'api/src/contracts/auth.ts',
      'api/src/contracts/policy.ts',
      'api/src/contracts/scoped-settings.ts',
      'api/src/contracts/team.ts',
      'api/src/routes/auth*.ts',
      'api/src/routes/automatic-membership*.ts',
      'api/src/routes/avatar-*.ts',
      'api/src/routes/capabilities.ts',
      'api/src/routes/homepage-region.ts',
      'api/src/routes/landing-*.ts',
      'api/src/routes/local-admin*.ts',
      'api/src/routes/local-membership-*.ts',
      'api/src/routes/member-*.ts',
      'api/src/routes/membership-mode-gate.ts',
      'api/src/routes/organization*.ts',
      'api/src/routes/nessie-help.ts',
      'api/src/routes/people.ts',
      'api/src/routes/profile-avatar.ts',
      'api/src/routes/safeguarding.ts',
      'api/src/routes/scoped-settings.ts',
      'api/src/routes/shared-board-access.ts',
      'api/src/routes/shared-boards.ts',
      'api/src/routes/shared-documents.ts',
      'api/src/routes/shared-ticket-comments.ts',
      'api/src/routes/team-*.ts',
      'api/src/routes/teams.ts',
      'api/src/routes/tenant-*.ts',
      'api/src/routes/uoa-*.ts',
      'api/src/routes/user-*.ts',
      'api/src/routes/users.ts',
      'api/src/services/automatic-membership/',
      'api/src/services/actor-context-switch.ts',
      'api/src/services/auth*.ts',
      'api/src/services/avatar-*.ts',
      'api/src/services/capabilities.ts',
      'api/src/services/external-auth.ts',
      'api/src/services/external-organization.ts',
      'api/src/services/family-*.ts',
      'api/src/services/generated-organisation-address.ts',
      'api/src/services/homepage-region.ts',
      'api/src/services/identity-display.ts',
      'api/src/services/landing-*.ts',
      'api/src/services/local-admin*.ts',
      'api/src/services/local-organization-*.ts',
      'api/src/services/local-password-*.ts',
      'api/src/services/local-provider-*.ts',
      'api/src/services/local-session-*.ts',
      'api/src/services/manual-start-visibility.ts',
      'api/src/services/member-*.ts',
      'api/src/services/organization*.ts',
      'api/src/services/organisation*.ts',
      'api/src/services/original-reader-authority.ts',
      'api/src/services/people-roster.ts',
      'api/src/services/profile-avatar*.ts',
      'api/src/services/provisioned-team-interface.ts',
      'api/src/services/refresh*.ts',
      'api/src/services/request-*.ts',
      'api/src/services/safeguarding*.ts',
      'api/src/services/scoped-setting*.ts',
      'api/src/services/selected-*.ts',
      'api/src/services/session*.ts',
      'api/src/services/signed-*.ts',
      'api/src/services/supervised-*.ts',
      'api/src/services/team-app-*.ts',
      'api/src/services/team-archive.ts',
      'api/src/services/team-context.ts',
      'api/src/services/team-custom-*.ts',
      'api/src/services/team-database-*.ts',
      'api/src/services/team-invite-*.ts',
      'api/src/services/team-principal.ts',
      'api/src/services/team-target.ts',
      'api/src/services/tenant-*.ts',
      'api/src/services/uoa-assurance.ts',
      'api/src/services/uoa-auth.ts',
      'api/src/services/uoa-avatar.ts',
      'api/src/services/uoa-base-url.ts',
      'api/src/services/uoa-debug-login.ts',
      'api/src/services/uoa-delegated-credential-authority.ts',
      'api/src/services/uoa-directory-*.ts',
      'api/src/services/uoa-family-*.ts',
      'api/src/services/uoa-identity-*.ts',
      'api/src/services/uoa-locale.ts',
      'api/src/services/uoa-org-*.ts',
      'api/src/services/uoa-organization-*.ts',
      'api/src/services/uoa-public-*.ts',
      'api/src/services/uoa-recovery-*.ts',
      'api/src/services/uoa-refresh-*.ts',
      'api/src/services/uoa-request-*.ts',
      'api/src/services/uoa-roles.ts',
      'api/src/services/uoa-roster-*.ts',
      'api/src/services/uoa-selected-*.ts',
      'api/src/services/uoa-self-*.ts',
      'api/src/services/uoa-session*.ts',
      'api/src/services/uoa-sign-in-*.ts',
      'api/src/services/uoa-team-*.ts',
      'api/src/services/user*.ts',
      'api/src/services/visitor-country.ts',
      'api/test/auth-login-team-target-fixture.ts',
      'api/test/auth-login-team-target-prisma.ts',
      'api/test/member-supervision-fixture.ts',
      'api/test/refresh-token-fixture.ts',
      'api/test/uoa-auth.fixture.ts',
      'api/test/uoa-organization-members-fixture.ts',
      'api/test/uoa-team-avatar-fixture.ts',
      'api/test/uoa-team-members-fixture.ts',
      'api/test/visibility-scope.fixture.ts',
      'api/test/fixtures/local-human-authority.ts',
      'api/test/fixtures/team-context-recovery-prisma.ts',
    ],
    sharedTriggerPaths: [
      'admin/public/family/logo/icon-512.png',
      'admin/public/icon-1024.png',
      'api/src/routes/agents.ts',
      'api/src/routes/dashboards.ts',
      'api/src/routes/dashboard-route-context.ts',
      'api/src/services/executor-run-launch.ts',
      'api/src/services/integration-handoffs.ts',
      'api/src/services/runs.ts',
      'api/src/services/trigger-dispatch.ts',
    ],
    docsFixtures: [],
  },
  {
    id: 'agents',
    label: 'Agents, Skills & Site Assistants',
    description: 'Agent lifecycle, portraits/avatars, cards, memories, todos, templates/store, platform skills, site agents, designer, and personal assistant policies.',
    testPatterns: [
      'test/agent-*.test.ts', 'test/agents-*.test.ts', 'test/designer-*.test.ts',
      'test/external-agent-*.test.ts', 'test/platform-skill*.test.ts', 'test/site-agent-*.test.ts',
      'test/personal-assistant-*.test.ts', 'test/conformance/agents.test.ts',
    ],
    ownedPaths: [
      'api/src/contracts/agent-conversations.ts',
      'api/src/contracts/agent-todos.ts',
      'api/src/contracts/agents.ts',
      'api/src/contracts/designer.ts',
      'api/src/mcp/tools/agent-*.ts',
      'api/src/mcp/tools/agents.ts',
      'api/src/mcp/tools/retro-traces.ts',
      'api/src/mcp/tools/site-pages.ts',
      'api/src/mcp/site-pages-*.ts',
      'api/src/routes/agent-*.ts',
      'api/src/routes/agents*.ts',
      'api/src/routes/designer.ts',
      'api/src/routes/external-agent.ts',
      'api/src/routes/global-agents.ts',
      'api/src/routes/personal-assistant.ts',
      'api/src/routes/platform-skills*.ts',
      'api/src/routes/platform-skill*.ts',
      'api/src/routes/recruits.ts',
      'api/src/routes/site-agent*.ts',
      'api/src/services/agent-*.ts',
      'api/src/services/agents.ts',
      'api/src/services/card-previews.ts',
      'api/src/services/designer*.ts',
      'api/src/services/external-agent*.ts',
      'api/src/services/global-agent*.ts',
      'api/src/services/memory*.ts',
      'api/src/services/nessie-recruit*.ts',
      'api/src/services/personal-assistant*.ts',
      'api/src/services/platform-skill*.ts',
      'api/src/services/private-agent*.ts',
      'api/src/services/public-skill*.ts',
      'api/src/services/site-*.ts',
      'api/src/services/system-agent*.ts',
      'api/test/agent-card-waiting-fixture.ts',
      'api/test/agent-edit-authority.fixture.ts',
      'api/test/agent-memories-route-fixture.ts',
      'api/test/agent-policy-routes.fixture.ts',
      'api/test/agent-store-fixture.ts',
      'api/test/agent-todo-route-fixture.ts',
      'api/test/helpers/external-agent-prisma-fake*.ts',
      'api/test/remember-stub.ts',
      'api/test/site-agent-host.fixture.ts',
      'api/test/site-agent-pilot-fixture.ts',
      'api/test/site-agent-session-handoff.cases.ts',
    ],
    sharedTriggerPaths: [
      'api/src/services/agent-cards*.ts',
      'api/src/services/agent-card-*.ts',
    ],
    docsFixtures: [
      'docs/platform-skills/',
    ],
  },
  {
    id: 'conversations',
    label: 'Conversations, Realtime & Voice',
    description: 'Channels, threads, messages, mentions, unread/presence/favorites, runs & steering, voice/telephony/calls, alerts, notifications, and push.',
    testPatterns: [
      'test/channel-*.test.ts', 'test/thread-*.test.ts', 'test/message-*.test.ts',
      'test/realtime-*.test.ts', 'test/run-*.test.ts', 'test/voice-*.test.ts',
      'test/phone-*.test.ts', 'test/telephone-*.test.ts', 'test/call-*.test.ts',
      'test/push-*.test.ts', 'test/alert-*.test.ts', 'test/user-alerts*.test.ts',
    ],
    ownedPaths: [
      'api/src/contracts/alerts.ts',
      'api/src/contracts/favorites.ts',
      'api/src/contracts/messaging.ts',
      'api/src/contracts/thread-activity.ts',
      'api/src/contracts/users-presence.ts',
      'api/src/mcp/tools/channel-membership.ts',
      'api/src/mcp/tools/channels-inbox.ts',
      'api/src/mcp/tools/live-progress.ts',
      'api/src/mcp/tools/phone-calls.ts',
      'api/src/mcp/tools/telephone-profile.ts',
      'api/src/routes/activity.ts',
      'api/src/routes/alerts.ts',
      'api/src/routes/announcement*.ts',
      'api/src/routes/call*.ts',
      'api/src/routes/channel*.ts',
      'api/src/routes/chat*.ts',
      'api/src/routes/devices.ts',
      'api/src/routes/events.ts',
      'api/src/routes/favorites.ts',
      'api/src/routes/live-progress.ts',
      'api/src/routes/message*.ts',
      'api/src/routes/phone-*.ts',
      'api/src/routes/platform-announcements.ts',
      'api/src/services/internal-release-notes.ts',
      'api/src/routes/platform-push.ts',
      'api/src/routes/presence.ts',
      'api/src/routes/run-*.ts',
      'api/src/routes/runs.ts',
      'api/src/routes/telephone-*.ts',
      'api/src/routes/thought*.ts',
      'api/src/routes/thread*.ts',
      'api/src/routes/unread*.ts',
      'api/src/routes/voice*.ts',
      'api/src/routes/web-push*.ts',
      'api/src/routes/wireframe-message-context.ts',
      'api/src/services/alert*.ts',
      'api/src/services/announcement*.ts',
      'api/src/services/appearance-notification.ts',
      'api/src/services/bulk-message-read.ts',
      'api/src/services/call*.ts',
      'api/src/services/channel*.ts',
      'api/src/services/chat-*.ts',
      'api/src/services/device*.ts',
      'api/src/services/direct-text-recipient.ts',
      'api/src/services/favorites*.ts',
      'api/src/services/invitation-alert-display.ts',
      'api/src/services/managed-run-source.ts',
      'api/src/services/message*.ts',
      'api/src/services/presence*.ts',
      'api/src/services/push*.ts',
      'api/src/services/realtime-events.ts',
      'api/src/services/run-*.ts',
      'api/src/services/runs.ts',
      'api/src/services/thought*.ts',
      'api/src/services/thread*.ts',
      'api/src/services/unread*.ts',
      'api/src/services/voice/',
      'api/src/services/web-push*.ts',
      'api/test/device-token-routes-harness.ts',
      'api/test/fixtures/a2ui-v1/',
      'api/test/message-attachment-harness.ts',
      'api/test/message-send-authority-fixture.ts',
      'api/test/run-checkpoint-cutover.fixture.ts',
      'api/test/support/voice-credential-fixture.ts',
    ],
    sharedTriggerPaths: [
      'admin/src/components/features/channels/agent-card-events.ts',
      'admin/src/components/features/channels/agent-card-surface.ts',
      'admin/src/components/features/channels/integration-result-surface.ts',
      'admin/src/facades/voice/gemini-live-protocol.ts',
      'admin/test/fixtures/agent-card-presenter.ts',
      'api/src/services/selected-mention-tokens.ts',
      // Enqueue sites enumerated by delegated-system-dm-enqueue-sites.test.ts.
      'api/src/services/executor-run-launch.ts',
      'api/src/services/integration-handoffs.ts',
      'api/src/services/trigger-dispatch.ts',
    ],
    docsFixtures: [],
  },
  {
    id: 'knowledge',
    label: 'Knowledge, Documents & Deepwater',
    description: 'Knowledge base spaces/pages, public links, spreadsheets, tables, dashboards, Deepwater research, attachments, uploads, and archives.',
    testPatterns: [
      'test/knowledge-*.test.ts', 'test/document-*.test.ts', 'test/spreadsheet-*.test.ts',
      'test/tables-*.test.ts', 'test/dashboard-*.test.ts', 'test/deepwater-*.test.ts',
      'test/attachment-*.test.ts', 'test/conformance/knowledge.test.ts',
    ],
    ownedPaths: [
      'api/src/contracts/dashboards.ts',
      'api/src/contracts/knowledge-base.ts',
      'api/src/contracts/knowledge-comments.ts',
      'api/src/mcp/tools/document-*.ts',
      'api/src/mcp/tools/documents.ts',
      'api/src/mcp/tools/spreadsheet*.ts',
      'api/src/mcp/tools/table*.ts',
      'api/src/routes/dashboard*.ts',
      'api/src/routes/integrations/deep-water-*.ts',
      'api/src/routes/integrations/research-run*.ts',
      'api/src/routes/knowledge-*.ts',
      'api/src/routes/publish-bulk-read.ts',
      'api/src/routes/reference-list.ts',
      'api/src/routes/search.ts',
      'api/src/routes/storage-quotas.ts',
      'api/src/routes/tables/',
      'api/src/routes/uploads.ts',
      'api/src/routes/related.ts',
      'api/src/routes/web-search*.ts',
      'api/src/services/attachment-*.ts',
      'api/src/services/dashboard*.ts',
      'api/src/services/deepwater-*.ts',
      'api/src/services/document*.ts',
      'api/src/services/knowledge-*.ts',
      'api/src/services/librarian.ts',
      'api/src/services/local-core-publication.ts',
      'api/src/services/reference-list.ts',
      'api/src/services/entity-related-*.ts',
      'api/src/services/entity-search-*.ts',
      'api/src/services/search-*.ts',
      'api/src/services/spreadsheet*.ts',
      'api/src/services/tables/',
      'api/src/services/web-search*.ts',
      'api/test/deepwater-activation-fixture.ts',
      'api/test/deepwater-research-runs-fixture.ts',
      'api/test/deepwater-team-postgres-fixture.ts',
      'api/test/document-window-mcp-writer.mjs',
      'api/test/fixtures/deepwater-research-event.v1.examples.json',
      'api/test/knowledge-task-fixture.ts',
      'api/test/knowledge-transfers-support.ts',
      'api/test/spreadsheet-route-fixture.ts',
      'api/test/tables-routes-fixture.ts',
    ],
    sharedTriggerPaths: [
      'admin/src/facades/threads/stream-retry.js',
      'admin/src/lib/research-report.js',
      'admin/src/lib/sse.js',
      'admin/src/facades/web-search/request.js',
    ],
    docsFixtures: [
      'docs/contracts/',
    ],
  },
  {
    id: 'work-boards',
    label: 'Projects, Boards, Tasks & Workflows',
    description: 'Projects, boards, Linear/GitHub board sources, tasks & tickets, workflows, triggers, approvals, calendars, plans, resource locks, and Sentry/DeepSignal webhooks.',
    testPatterns: [
      'test/board-*.test.ts', 'test/linear-*.test.ts', 'test/github-ci-*.test.ts',
      'test/project-*.test.ts', 'test/task-*.test.ts', 'test/ticket-*.test.ts',
      'test/workflow-*.test.ts', 'test/trigger-*.test.ts', 'test/approval-*.test.ts',
      'test/outcome-job-*.test.ts', 'test/sentry-webhook-*.test.ts',
    ],
    ownedPaths: [
      'api/src/contracts/approvals.ts',
      'api/src/contracts/execution.ts',
      'api/src/contracts/tasks-board.ts',
      'api/src/contracts/triggers.ts',
      'api/src/contracts/workflows.ts',
      'api/src/mcp/calendar-runtime.ts',
      'api/src/mcp/task-assignees.ts',
      'api/src/mcp/tools/board-create.ts',
      'api/src/mcp/tools/board-write-failure.ts',
      'api/src/mcp/tools/boards.ts',
      'api/src/mcp/tools/calendar.ts',
      'api/src/mcp/tools/calendar-schedule.ts',
      'api/src/mcp/tools/labels.ts',
      'api/src/mcp/tools/nessie-calendars.ts',
      'api/src/mcp/tools/project-*.ts',
      'api/src/mcp/tools/projects.ts',
      'api/src/mcp/tools/task-*.ts',
      'api/src/routes/approvals.ts',
      'api/src/routes/calendar-route-kit.ts',
      'api/src/routes/calendar-schedule.ts',
      'api/src/routes/board-*.ts',
      'api/src/routes/board-sources/',
      'api/src/routes/boards*.ts',
      'api/src/routes/execution-*.ts',
      'api/src/routes/github-*.ts',
      'api/src/routes/goals.ts',
      'api/src/routes/iterations.ts',
      'api/src/routes/meeting-links.ts',
      'api/src/routes/nessie-*.ts',
      'api/src/routes/outcome-*.ts',
      'api/src/routes/plans.ts',
      'api/src/routes/project-*.ts',
      'api/src/routes/projects.ts',
      'api/src/routes/resource-locks.ts',
      'api/src/routes/statuses.ts',
      'api/src/routes/task-*.ts',
      'api/src/routes/tasks.ts',
      'api/src/routes/team-calendar*.ts',
      'api/src/routes/ticket-*.ts',
      'api/src/routes/trigger-*.ts',
      'api/src/routes/triggers.ts',
      'api/src/routes/workflows.ts',
      'api/src/routes/workflows/',
      'api/src/services/approval*.ts',
      'api/src/services/board-*.ts',
      'api/src/services/deepsignal-*.ts',
      'api/src/services/execution-*.ts',
      'api/src/services/github*.ts',
      'api/src/services/iterations.ts',
      'api/src/services/linear*.ts',
      'api/src/services/nessie-*.ts',
      'api/src/services/outcome-*.ts',
      'api/src/services/plans.ts',
      'api/src/services/project-*.ts',
      'api/src/services/resource-locks.ts',
      'api/src/services/task-*.ts',
      'api/src/services/tasks.ts',
      'api/src/services/calendar-schedule.ts',
      'api/src/services/team-calendar*.ts',
      'api/src/services/ticket-*.ts',
      'api/src/services/trigger*.ts',
      'api/src/services/workflow*.ts',
      'api/test/fixtures/scheduled-trigger-origin.ts',
      'api/test/task-activity-route-harness.ts',
    ],
    sharedTriggerPaths: [
      'api/src/services/approvals.ts',
      'api/src/services/request-admission.ts',
    ],
    docsFixtures: [],
  },
  {
    id: 'finance',
    label: 'Finance, Payroll & Ledger',
    description: 'Finance books, cash, bank connections/finapi, drafts, forecasts, general ledger, exact money, native accounting/settlements/disputes, payroll, and MCP finance.',
    testPatterns: [
      'test/finance-*.test.ts',
      'test/mcp-finance-*.test.ts',
    ],
    ownedPaths: [
      'api/src/mcp/finance-runtime.ts',
      'api/src/mcp/tools/finance*.ts',
      'api/src/routes/finance*.ts',
      'api/src/routes/payroll-*.ts',
      'api/src/services/finance-*.ts',
      'api/src/services/finance-*/**',
      'api/src/services/payroll-import/',
      'api/src/services/payroll-setup/',
      'api/src/services/payroll-time/',
      'api/test/finance-*.ts',
      'api/test/fixtures/finance-*.ts',
      'api/test/fixtures/nessie-*.json',
    ],
    sharedTriggerPaths: [],
    docsFixtures: [],
  },
  {
    id: 'comms',
    label: 'Clients, CRM, Newsletters, Outreach & SMS',
    description: 'Customer comms, Clients endpoints/inbox/replies, CRM/DeepCRM/HubSpot, newsletters & contact forms, outreach & outbox, Website Chat, Apple Business, and SMS.',
    testPatterns: [
      'test/comms-*.test.ts', 'test/customer-comms-*.test.ts', 'test/clients-*.test.ts',
      'test/crm-*.test.ts', 'test/deepcrm-*.test.ts', 'test/hubspot-sync-*.test.ts',
      'test/newsletter-*.test.ts', 'test/contact-form*.test.ts', 'test/outreach-*.test.ts',
      'test/outbox-*.test.ts', 'test/website-chat-*.test.ts', 'test/sms-*.test.ts',
      'test/support-triage-*.test.ts',
    ],
    ownedPaths: [
      'api/src/contracts/plans-mailbox.ts',
      'api/src/mcp/clients-*.ts',
      'api/src/mcp/tools/clients-*.ts',
      'api/src/mcp/tools/sms-*.ts',
      'api/src/newsletter-embed/',
      'api/src/routes/comms-*.ts',
      'api/src/routes/comms/',
      'api/src/routes/contact-*.ts',
      'api/src/routes/customer-comms-*.ts',
      'api/src/routes/hubspot-*.ts',
      'api/src/routes/integrations/deep-crm.ts',
      'api/src/routes/newsletter-*.ts',
      'api/src/routes/public-form-routes.ts',
      'api/src/routes/sms-*.ts',
      'api/src/routes/website-chat-*.ts',
      'api/src/services/clients-*.ts',
      'api/src/services/comms-*.ts',
      'api/src/services/comms/',
      'api/src/services/contact-*.ts',
      'api/src/services/customer-*.ts',
      'api/src/services/deepcrm*.ts',
      'api/src/services/hubspot-sync/',
      'api/src/services/newsletter-*.ts',
      'api/src/services/visitor-*.ts',
      'api/test/clients-question*.ts',
      'api/test/comms-*.ts',
      'api/test/contact-form-city-fixture.ts',
      'api/test/contact-form-fixture.ts',
      'api/test/deepcrm-*.ts',
      'api/test/fixtures/client-profile-hubspot.ts',
      'api/test/fixtures/sales-relationship-identity.sql',
      'api/test/hubspot-sync-fixture.ts',
      'api/test/mcp-clients-parity-fixture.ts',
      'api/test/mcp-crm-confirmation-fixture.ts',
      'api/test/newsletter-*.ts',
      'api/test/outreach-fixture.ts',
      'api/test/sms-*.ts',
      'api/test/support-triage-fixture.ts',
      'api/test/website-chat-*.ts',
    ],
    sharedTriggerPaths: [
      'api/src/services/trigger-crud.ts',
      'api/src/services/trigger-reauthorize.ts',
    ],
    docsFixtures: [],
  },
  {
    id: 't3-sessions',
    label: 'T3 Sessions, Executors & Local Inference',
    description: 'T3 coding sessions, Nessie Computer executors, folder sync, local CLI/local/personal inference, ChatGPT/Codex retirement, Kelpie, and cloud browser.',
    testPatterns: [
      'test/t3-*.test.ts', 'test/dev-*.test.ts', 'test/executor-*.test.ts', 'test/kelpie-*.test.ts',
      'test/local-cli-*.test.ts', 'test/local-inference-*.test.ts', 'test/personal-inference-*.test.ts',
      'test/personal-automation-*.test.ts', 'test/chatgpt-*.test.ts', 'test/browser-*.test.ts',
    ],
    ownedPaths: [
      'api/src/contracts/browser-*.ts',
      'api/src/contracts/executor-folder-sync.ts',
      'api/src/contracts/executors.ts',
      'api/src/contracts/local-inference.ts',
      'api/src/mcp/tools/coding-sessions.ts',
      'api/src/mcp/tools/dev-builds.ts',
      'api/src/mcp/tools/dev-access.ts',
      'api/src/mcp/tools/dev-work.ts',
      'api/src/mcp/tools/computers.ts',
      'api/src/mcp/tools/dev-model-preferences.ts',
      'api/src/mcp/tools/retained-import.ts',
      'api/src/mcp/tools/t3-catalog.ts',
      'api/src/routes/browser-*.ts',
      'api/src/routes/dev.ts',
      'api/src/routes/dev-*.ts',
      'api/src/routes/executor-*.ts',
      'api/src/routes/executors.ts',
      'api/src/routes/kelpie*.ts',
      'api/src/routes/local-inference*.ts',
      'api/src/routes/personal-connection-model.ts',
      'api/src/routes/standing-policy-views.ts',
      'api/src/routes/t3-*.ts',
      'api/src/services/browser*.ts',
      'api/src/services/dev-*.ts',
      'api/src/services/executor-*.ts',
      'api/src/services/kelpie-*.ts',
      'api/src/services/local-cli-*.ts',
      'api/src/services/local-inference-*.ts',
      'api/src/services/personal-automation-*.ts',
      'api/src/services/personal-connection-*.ts',
      'api/src/services/personal-inference-*.ts',
      'api/src/routes/t3-session-gateway/',
      'api/src/services/t3-session/',
      'api/test/fixtures/chatgpt-installed-*.ts',
      'api/test/fixtures/personal-inference-admission.ts',
      'api/test/fixtures/t3-session-source-upgrade.sql',
      'api/test/local-cli-host.fixture.ts',
      'api/test/local-inference-socket-harness.ts',
    ],
    sharedTriggerPaths: [
      'executor/src/',
      'executor/test/fixtures/',
    ],
    docsFixtures: [],
  },
  {
    id: 'mcp-integrations',
    label: 'MCP, Apps, Connectors & Mailboxes',
    description: 'MCP endpoint/discovery/OAuth/scopes/tools, apps catalog & connection requests/recovery, integrations, connected mail, Gmail, mailboxes, and email signatures/media.',
    testPatterns: [
      'test/mcp-*.test.ts (excluding mcp-finance-*)', 'test/app-*.test.ts', 'test/apps-*.test.ts',
      'test/deeptest-*.test.ts', 'test/integration-*.test.ts', 'test/mail-*.test.ts', 'test/mailbox-*.test.ts',
      'test/home-widget-*.test.ts',
      'test/connected-mail-*.test.ts', 'test/private-mailbox-*.test.ts',
      'test/gmail-*.test.ts', 'test/email-*.test.ts',
    ],
    ownedPaths: [
      'api/src/contracts/tools.ts',
      'api/src/mcp/agents-runtime.ts',
      'api/src/mcp/chatgpt-*.ts',
      'api/src/mcp/connection-teams.ts',
      'api/src/mcp/discovery.ts',
      'api/src/mcp/mail-*.ts',
      'api/src/mcp/scopes.ts',
      'api/src/mcp/server*.ts',
      'api/src/mcp/skill-eval.ts',
      'api/src/mcp/skills/*.ts',
      'api/src/mcp/team-url.ts',
      'api/src/mcp/tool-context.ts',
      'api/src/mcp/tool-contexts.ts',
      'api/src/mcp/team-refusal.ts',
      'api/src/mcp/tool-sections.ts',
      'api/src/mcp/tools/board-create.ts',
      'api/src/mcp/tools/channel-search.ts',
      'api/src/mcp/tools/dev-builds.ts',
      'api/src/mcp/tools/dev-access.ts',
      'api/src/mcp/tools/dev-work.ts',
      'api/src/mcp/tools/computers.ts',
      'api/src/mcp/tools/dev-model-preferences.ts',
      'api/src/mcp/tools/email-signatures.ts',
      'api/src/mcp/tools/mail.ts',
      'api/src/mcp/tools/mail-*.ts',
      'api/src/mcp/tools/team-avatar.ts',
      'api/src/routes/app-*.ts',
      'api/src/routes/apps*.ts',
      'api/src/routes/connected-mail*.ts',
      'api/src/routes/email-*.ts',
      'api/src/routes/gmail-*.ts',
      'api/src/routes/home-widgets.ts',
      'api/src/services/home-widgets/*.ts',
      'api/src/services/delegated-person-context.ts',
      'api/src/routes/integrations.ts',
      'api/src/routes/integrations/deeptest*.ts',
      'api/src/routes/integrations/external-agent.ts',
      'api/src/routes/integrations/handoff-builders.ts',
      'api/src/routes/integrations/handoffs.ts',
      'api/src/routes/integrations/products.ts',
      'api/src/routes/integrations/route-schemas.ts',
      'api/src/routes/mailbox*.ts',
      'api/src/routes/mandatory-actions.ts',
      'api/src/routes/mcp*.ts',
      'api/src/routes/mcp/',
      'api/src/routes/private-mailbox-*.ts',
      'api/src/routes/tool-*.ts',
      'api/src/routes/tools*.ts',
      'api/src/routes/well-known-*.ts',
      'api/src/services/accounts/mail-*.ts',
      'api/src/services/app-*.ts',
      'api/src/services/apps-*.ts',
      'api/src/services/deeptest-*.ts',
      'api/src/services/email-*.ts',
      'api/src/services/gmail-*.ts',
      'api/src/services/integration-*.ts',
      'api/src/services/integrations.ts',
      'api/src/services/mail-*.ts',
      'api/src/services/mailbox*.ts',
      'api/src/services/mandatory-actions*.ts',
      'api/src/services/mcp-*.ts',
      'api/src/services/mcp-agent/',
      'api/src/services/private-mailbox*.ts',
      'api/src/services/product-delegation/',
      'api/src/services/product-webhook-secret.ts',
      'api/src/services/tools.ts',
      'api/test/app-catalog-row.fixture.ts',
      'api/test/fixtures/agent-plugins-*.schema.json',
      'api/test/fixtures/glama-connector.schema.json',
      'api/test/fixtures/mcp-*.schema.json',
      'api/test/helpers/deepsignal-webhook-fake.ts',
      'api/test/mcp-publish-approval-fixture.ts',
      'api/test/mcp-team-admission-fixture.ts',
      'api/test/mcp-oauth-teams-fixture.ts',
    ],
    sharedTriggerPaths: [
      'admin/src/facades/deep-water/keys.js',
      'admin/src/facades/integrations/keys.js',
      'api/src/mcp/tools/board-write-failure.ts',
      'api/src/mcp/tools/finance.ts',
      'infrastructure/docker/web-nginx.conf',
      'infrastructure/compose/docker-compose.prod.yml',
      'infrastructure/mcp-listings/',
    ],
    docsFixtures: [],
  },
  {
    id: 'billing-ops',
    label: 'Billing, Models, Vaults, Access & Ops',
    description: 'UOA billing/credits/usage, model tiers/pricing/subscriptions, tool-group evals, secrets/Infisical/at-rest rotation, disclosure/access-check, audit logs, error reporting, custom themes, and deploy preflight.',
    testPatterns: [
      'test/uoa-billing-*.test.ts', 'test/uoa-credit-*.test.ts', 'test/uoa-sms-*.test.ts',
      'test/uoa-voice-*.test.ts', 'test/uoa-telephone-*.test.ts', 'test/tool-group-*.test.ts',
      'test/model-*.test.ts', 'test/inference-*.test.ts', 'test/ledger-*.test.ts',
      'test/secret-*.test.ts', 'test/at-rest-secret-*.test.ts', 'test/audit-*.test.ts',
      'test/deployment-*.test.ts', 'test/custom-theme-*.test.ts', 'test/error-*.test.ts',
      'test/access-check*.test.ts', 'test/disclosure-*.test.ts',
    ],
    ownedPaths: [
      'api/src/contracts/inference-*.ts',
      'api/src/contracts/model-*.ts',
      'api/src/contracts/ops-budget.ts',
      'api/src/contracts/secrets.ts',
      'api/src/routes/access-check.ts',
      'api/src/routes/account*.ts',
      'api/src/routes/admin-overview.ts',
      'api/src/routes/audit-log.ts',
      'api/src/routes/billing*.ts',
      'api/src/routes/custom-themes.ts',
      'api/src/routes/disclosure*.ts',
      'api/src/routes/feedback.ts',
      'api/src/routes/health.ts',
      'api/src/routes/inference-*.ts',
      'api/src/routes/ledger.ts',
      'api/src/routes/model-*.ts',
      'api/src/routes/policy.ts',
      'api/src/routes/secret*.ts',
      'api/src/routes/system-tool-feedback.ts',
      'api/src/services/accounts/',
      'api/src/services/admin-overview*.ts',
      'api/src/services/api-maintenance.ts',
      'api/src/services/at-rest-secret*.ts',
      'api/src/services/audit*.ts',
      'api/src/services/billing*.ts',
      'api/src/services/budget-*.ts',
      'api/src/services/checkpoint-secret-rotation.ts',
      'api/src/services/custom-theme*.ts',
      'api/src/services/disclosure*.ts',
      'api/src/services/feedback.ts',
      'api/src/services/held-run-credit-budgets.ts',
      'api/src/services/inference-*.ts',
      'api/src/services/infisical-vault.ts',
      'api/src/services/ledger-*.ts',
      'api/src/services/local-usage*.ts',
      'api/src/services/maintenance-timers.ts',
      'api/src/services/model-*.ts',
      'api/src/services/ops-health.ts',
      'api/src/services/policy*.ts',
      'api/src/services/pricing-profiles.ts',
      'api/src/services/rate-limit*.ts',
      'api/src/services/secret-*.ts',
      'api/src/services/secret-vault-authority/',
      'api/src/services/system-tool-feedback*.ts',
      'api/src/services/team-inference-*.ts',
      'api/src/services/token-ledger.ts',
      'api/src/services/tool-group-*.ts',
      'api/src/services/tool-groups*.ts',
      'api/src/services/uoa-billing*.ts',
      'api/src/services/uoa-credit*.ts',
      'api/src/services/uoa-sms*.ts',
      'api/src/services/uoa-telephone*.ts',
      'api/src/services/uoa-voice*.ts',
      'api/test/accounts-harness.ts',
      'api/test/at-rest-secret-fixture.ts',
      'api/test/disclosure-read-fixtures.ts',
      'api/test/secret-vault-authority-fixture.ts',
      'api/test/secret-vault-authority-local-route-fixture.ts',
      'api/test/tool-group-evaluation-fixture.ts',
      'api/test/uoa-billing-authority-fixtures.ts',
      'api/test/uoa-billing-organisation-fixtures.ts',
      'api/test/uoa-billing-statement-fixtures.ts',
    ],
    sharedTriggerPaths: [
      '.github/workflows/deploy.yml',
      'admin/src/components/features/secrets/SecretRevealVerificationDialog.tsx',
      'admin/src/components/features/secrets/SecretValueReveal.tsx',
      'admin/src/components/features/secrets/useSecretValueReveal.ts',
      'admin/src/facades/secrets/reveal.ts',
      'infrastructure/compose/',
    ],
    docsFixtures: [
      'docs/examples/themes/',
    ],
  },
]

export const API_COMPONENT_IDS = API_COMPONENTS.map(component => component.id)
const COMPONENT_BY_ID = new Map(API_COMPONENTS.map(component => [component.id, component]))

export const GLOBAL_API_TRIGGER_PATHS = [
  'package.json',
  'pnpm-lock.yaml',
  'pnpm-workspace.yaml',
  'turbo.json',
  'tsconfig.json',
  'tsconfig.base.json',
  'eslint.config.js',
  '.env',
  'deploy-incompatible-migrations.json',
  'scripts/api-components.mjs',
  'scripts/ci-tests.mjs',
  'scripts/ci-scope.mjs',
  'scripts/ci-package-scope.mjs',
  'scripts/turbo-scoped.mjs',
  'packages/',
  'worker/',
  'executor/packages/',
  'executor/scripts/compile.mjs',
  'executor/tsconfig.base.json',
  'executor/pnpm-lock.yaml',
  'executor/packaging/session-engine/',
  'executor/patches/t3-session/',
  'executor/src/t3-session/requests/',
  'api/package.json',
  'api/turbo.json',
  'api/tsconfig.json',
  'api/tsconfig.build.json',
  'api/patches/',
  'api/scripts/',
  'api/prisma/',
  'api/src/index.ts',
  'api/src/instrument.ts',
  'api/src/lifecycle.ts',
  'api/src/server.ts',
  // Cross-domain MCP handlers keep full API coverage.
  'api/src/mcp/finance-approval-runtime.ts',
  'api/src/mcp/tools/approval-core-drafts.ts',
  'api/src/mcp/tools/approvals.ts',
  'api/src/mcp/tools/dev-thread-organize.ts',
  'api/src/mcp/tools/workflow-v2.ts',
  'api/src/register-api-routes.ts',
  'api/src/sections/',
  'api/src/contracts/api-sections.ts',
  'api/src/routes/types.ts',
  'api/src/contracts/shared.ts',
  'api/src/auth/',
  'api/src/db/',
  'api/src/lib/',
  'api/src/queue/',
  'api/src/realtime/',
  'api/src/types/',
  'api/src/services/contract-helpers.ts',
  'api/src/services/policy.ts',
  'api/src/services/tool-access*.ts',
  'api/src/services/tool-approval*.ts',
  'api/src/services/tool-policy*.ts',
  'api/src/services/tool-runtime*.ts',
  'api/src/services/tool-*.ts',
  'api/test/support/',
  'api/test/helpers/',
  'api/test/conformance/harness.ts',
  'api/test/conformance/tenant-store.ts',
  'api/test/fixtures/canonical-uoa-authority.ts',
  'api/test/fixtures/uoa-assurance-fixture.ts',
]

const SHARED_SERVICE_BASENAMES = new Set([
  'api/src/services/actor-context-switch.ts',
  'api/src/services/agent-cards.ts',
  'api/src/services/approvals.ts',
  'api/src/services/audit.ts',
  'api/src/services/auth.ts',
  'api/src/services/contract-helpers.ts',
  'api/src/services/original-reader-authority.ts',
  'api/src/services/people-roster.ts',
  'api/src/services/policy.ts',
  'api/src/services/rate-limit-rules.ts',
])

const SHARED_SERVICE_PREFIXES = [
  'api/src/services/agent-card-',
  'api/src/services/approval-',
  'api/src/services/audit-',
  'api/src/services/auth-',
  'api/src/services/disclosure',
  'api/src/services/person-display',
  'api/src/services/refresh-',
  'api/src/services/security-',
  'api/src/services/selected-team-',
  'api/src/services/session-',
  'api/src/services/team-context',
  'api/src/services/tenant-',
  'api/src/services/uoa-directory',
  'api/src/services/uoa-identity',
  'api/src/services/uoa-membership',
  'api/src/services/uoa-organization',
  'api/src/services/uoa-request',
  'api/src/services/uoa-session',
  'api/src/services/uoa-team',
]

function matchesPattern(filePath, pattern) {
  if (pattern.endsWith('/')) return filePath.startsWith(pattern)
  if (pattern.includes('*')) return posix.matchesGlob(filePath, pattern)
  return filePath === pattern
}

function isGlobalTrigger(filePath) {
  if (GLOBAL_API_TRIGGER_PATHS.some(pattern => matchesPattern(filePath, pattern))) return true
  if (SHARED_SERVICE_BASENAMES.has(filePath)) return true
  if (SHARED_SERVICE_PREFIXES.some(prefix => filePath.startsWith(prefix))) return true
  return false
}

export function classifyApiTestFile(relPath) {
  const rel = normalizeApiTestPath(relPath)
  if (!rel.startsWith('test/') || !rel.endsWith('.test.ts')) {
    throw new Error(`Expected an API test path under test/**/*.test.ts, received "${relPath}"`)
  }
  const base = basename(rel, '.test.ts')
  const matched = []
  for (const component of API_COMPONENTS) {
    if (matchesTestForComponent(component.id, rel, base)) matched.push(component.id)
  }
  if (matched.length === 0) {
    throw new Error(`API test file "${rel}" did not match any component`)
  }
  if (matched.length > 1) {
    throw new Error(`API test file "${rel}" matched multiple components: ${matched.join(', ')}`)
  }
  return matched[0]
}

export function walkApiTestFiles(apiDir = DEFAULT_API_DIR) {
  const testRoot = resolve(apiDir, 'test')
  if (!existsSync(testRoot)) return []
  const files = []
  const visit = currentDir => {
    for (const entry of readdirSync(currentDir, { withFileTypes: true })) {
      const fullPath = resolve(currentDir, entry.name)
      if (entry.isDirectory()) {
        visit(fullPath)
      } else if (entry.isFile() && entry.name.endsWith('.test.ts')) {
        files.push(normalizeApiTestPath(fullPath.slice(resolve(apiDir).length + 1)))
      }
    }
  }
  visit(testRoot)
  return files.sort()
}

export function listComponentTestFiles(componentId, apiDir = DEFAULT_API_DIR) {
  if (!COMPONENT_BY_ID.has(componentId)) {
    throw new Error(`Unknown API component "${componentId}". Expected one of: ${API_COMPONENT_IDS.join(', ')}`)
  }
  return walkApiTestFiles(apiDir).filter(rel => classifyApiTestFile(rel) === componentId)
}

export function resolveAffectedApiComponents(changedFiles) {
  if (!Array.isArray(changedFiles)) {
    throw new TypeError('changedFiles must be an array of repository-relative file paths')
  }
  if (changedFiles.length === 0) return []

  const affected = new Set()
  for (const rawFile of changedFiles) {
    const filePath = normalizeRepoPath(rawFile)
    if (!filePath) continue

    if (isGlobalTrigger(filePath)) {
      return [...API_COMPONENT_IDS]
    }

    if (filePath.startsWith('api/test/') && filePath.endsWith('.test.ts')) {
      try {
        affected.add(classifyApiTestFile(filePath))
      } catch {
        // Unknown or unmapped test paths fail safely by running all API components.
        return [...API_COMPONENT_IDS]
      }
      continue
    }

    let matchedAnyComponent = false
    for (const component of API_COMPONENTS) {
      const hit = component.ownedPaths.some(pattern => matchesPattern(filePath, pattern))
        || component.sharedTriggerPaths.some(pattern => matchesPattern(filePath, pattern))
        || component.docsFixtures.some(pattern => matchesPattern(filePath, pattern))
      if (hit) {
        affected.add(component.id)
        matchedAnyComponent = true
      }
    }

    if (!matchedAnyComponent && filePath.startsWith('api/')) {
      // Any uncategorized file inside api/ fails safely by running every component.
      return [...API_COMPONENT_IDS]
    }
  }

  return API_COMPONENT_IDS.filter(id => affected.has(id))
}

export function verifyApiComponentsPartition(apiDir = DEFAULT_API_DIR) {
  const testRoot = resolve(apiDir, 'test')
  if (!existsSync(testRoot)) {
    return {
      skipped: true,
      reason: 'api/test directory not found; skipping partition check.',
      totalTests: 0,
      counts: Object.fromEntries(API_COMPONENT_IDS.map(id => [id, 0])),
    }
  }

  const testFiles = walkApiTestFiles(apiDir)
  const counts = Object.fromEntries(API_COMPONENT_IDS.map(id => [id, 0]))
  const errors = []

  for (const rel of testFiles) {
    try {
      const id = classifyApiTestFile(rel)
      counts[id] += 1
    } catch (error) {
      errors.push(error instanceof Error ? error.message : String(error))
    }
  }

  for (const id of API_COMPONENT_IDS) {
    if (counts[id] === 0) {
      errors.push(`API component "${id}" has 0 assigned test files`)
    }
  }

  if (errors.length > 0) {
    throw new Error(`API component partition verification failed:\n${errors.join('\n')}`)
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
  let apiDir = DEFAULT_API_DIR

  for (let index = 0; index < args.length; index += 1) {
    const token = args[index]
    if (token === '--check') {
      check = true
    } else if (token === '--json') {
      json = true
    } else if (token.startsWith('--api-dir=')) {
      apiDir = resolve(token.slice('--api-dir='.length))
    } else if (token === '--api-dir') {
      index += 1
      if (index >= args.length) throw new Error('--api-dir requires a directory path')
      apiDir = resolve(args[index])
    } else {
      console.error('Usage: node scripts/api-components.mjs [--check] [--json] [--api-dir <dir>]')
      process.exitCode = 2
      return
    }
  }

  if (!check && !json && args.length > 0) {
    console.error('Usage: node scripts/api-components.mjs [--check] [--json] [--api-dir <dir>]')
    process.exitCode = 2
    return
  }

  const result = verifyApiComponentsPartition(apiDir)
  if (json) {
    console.log(JSON.stringify(result, null, 2))
    return
  }
  if (result.skipped) {
    console.log(`api-components: ${result.reason}`)
    return
  }

  const summary = API_COMPONENT_IDS.map(id => `${id}=${result.counts[id]}`).join(', ')
  console.log(`api-components: verified ${result.totalTests} test file(s) across 10 components (${summary})`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    main(process.argv.slice(2))
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  }
}
