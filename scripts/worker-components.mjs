import { existsSync, readdirSync } from 'node:fs'
import { basename, posix, relative, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const REPO_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))
const DEFAULT_WORKER_DIR = resolve(REPO_ROOT, 'worker')
const SKIP_WALK_DIRS = new Set(['node_modules', 'dist', '.artifacts', '.turbo'])

const toPosix = value => String(value).replaceAll('\\', '/')

const stripLeadingDotSlash = value => value.replace(/^(?:\.\/)+/, '')

function normalizeRepoPath(filePath) {
  let normalized = stripLeadingDotSlash(toPosix(filePath.trim()))
  if (normalized.startsWith('/')) normalized = normalized.slice(1)
  return normalized
}

export function normalizeWorkerTestPath(relPath) {
  const normalized = stripLeadingDotSlash(toPosix(relPath.trim()))
  if (normalized.startsWith('worker/')) return normalized.slice('worker/'.length)
  return normalized
}

/**
 * Explicit component owners for tests outside `test/db/` that connect to
 * Postgres or gate on `DATABASE_URL` (directly or via a DB test fixture).
 */
const NON_DB_DIR_DB_OWNER = {
  'src/control/catalog-content-review.test.ts': 'db-knowledge',
  'src/run/corrections-session.test.ts': 'db-knowledge',
  'src/run/development-docs.test.ts': 'db-knowledge',
  'src/run/generic-worker-persistence.test.ts': 'db-orchestration',
  'src/run/pa-tools/knowledge-folder.test.ts': 'db-knowledge',
  'src/run/pa-tools/personal-todos.test.ts': 'db-workflows',
  'src/run/pa-tools/todo-payload-scope.test.ts': 'db-workflows',
  'src/run/pa-tools/todo-start-contract.test.ts': 'db-workflows',
  'src/run/pa-tools/todo-step-progress.test.ts': 'db-workflows',
  'src/run/pa-tools/todos.test.ts': 'db-workflows',
  'src/task-sets/finalize.test.ts': 'db-workflows',
  'src/task-sets/nested-lineage.test.ts': 'db-workflows',
  'src/task-sets/processor-continuation.test.ts': 'db-workflows',
  'src/task-sets/processor.test.ts': 'db-workflows',
  'src/task-sets/recovery.test.ts': 'db-workflows',
  'src/task-sets/settlement.test.ts': 'db-workflows',
  'src/task-sets/team-access.test.ts': 'db-workflows',
  'test/account-connections.test.ts': 'db-sessions',
  'test/agent-config-tools.test.ts': 'db-orchestration',
  'test/agent-protected-access-tools.test.ts': 'db-sessions',
  'test/agent-store-prepare-races.test.ts': 'db-orchestration',
  'test/agent-store-prepare.test.ts': 'db-orchestration',
  'test/board-source-attempt-state-db.test.ts': 'db-boards',
  'test/board-source-contention.test.ts': 'db-boards',
  'test/board-source-managed-schema.test.ts': 'db-boards',
  'test/board-source-sync-activity.test.ts': 'db-boards',
  'test/comms-contact-judge.test.ts': 'db-comms',
  'test/comms-crm-suggestion-review.test.ts': 'db-comms',
  'test/completion-followup-authority.test.ts': 'db-orchestration',
  'test/continuation-source-authority.test.ts': 'db-orchestration',
  'test/executor-command-cancellation.test.ts': 'db-sessions',
  'test/helper-list-tools-db.test.ts': 'db-boards',
  'test/kelpie-image-resume-db.test.ts': 'db-sessions',
  'test/knowledge-transfer.test.ts': 'db-knowledge',
  'test/pa-tools-ticket-activity.test.ts': 'db-boards',
  'test/pa-tools-ticket-epics.test.ts': 'db-boards',
  'test/pa-tools-ticket-project-default.test.ts': 'db-boards',
  'test/pa-tools-ticket-types.test.ts': 'db-boards',
  'test/team-week-tool-db.test.ts': 'db-boards',
  'test/workflow-agent-task-target.test.ts': 'db-workflows',
  'test/xero-first-party-recovery.test.ts': 'db-sessions',
}

const EXACT_DB_TEST_OWNER = {
  // db-orchestration
  'automatic-membership-rate-limit': 'db-orchestration',
  'automatic-membership-stranded-claim': 'db-orchestration',
  'compaction-replay': 'db-orchestration',
  'company-room-assistant': 'db-orchestration',
  'connected-app-turn': 'db-orchestration',
  'core-instruction-recovery': 'db-orchestration',
  'entity-links': 'db-orchestration',
  'generic-worker-pipeline': 'db-orchestration',
  'global-agent-identity-tools': 'db-orchestration',
  'guest-agent-answer': 'db-orchestration',
  'inherited-investigation': 'db-orchestration',
  'live-progress': 'db-orchestration',
  'live-progress-tools': 'db-orchestration',
  'member-rules-run': 'db-orchestration',
  'message-disclosure-grant-revocation': 'db-orchestration',
  'message-history': 'db-orchestration',
  'organisation-model-run': 'db-orchestration',
  'own-chat-turn': 'db-orchestration',
  'product-awareness-run': 'db-orchestration',
  'reliability-worker-acceptance': 'db-orchestration',
  'requester-authority': 'db-orchestration',
  'room-shared-post': 'db-orchestration',
  'steering-input-cleanup': 'db-orchestration',
  'worker-drain': 'db-orchestration',
  'working-context-lifecycle': 'db-orchestration',

  // db-comms
  'email-media-agents': 'db-comms',
  'human-mailbox-authority': 'db-comms',
  'peer-mailbox-admission': 'db-comms',
  'personal-assistant-own-mail-disclosure': 'db-comms',
  'prepared-card-call': 'db-comms',
  'nessie-open-page': 'db-comms',
  'nessie-support-loop': 'db-comms',

  // db-knowledge
  'agent-documents-home-access': 'db-knowledge',
  'cfo-scripted-method': 'db-knowledge',
  'first-party-attachments': 'db-knowledge',
  'google-card-disclosure': 'db-knowledge',
  'hidden-system-search': 'db-knowledge',
  'message-embedding-signed-origin': 'db-knowledge',
  'message-search-shared': 'db-knowledge',
  'platform-skill-behavior': 'db-knowledge',
  'retired-agent-documents': 'db-knowledge',
  'standing-facts-recall': 'db-knowledge',
  'thought-recall-ranking': 'db-knowledge',
  'web-picture-read': 'db-knowledge',
  'workbook-read': 'db-knowledge',

  // db-boards
  'agent-design-proposal': 'db-boards',
  'live-verification-recheck': 'db-boards',
  'personal-assistant-board-create': 'db-boards',
  'private-ticket-work': 'db-boards',

  // db-workflows
  'event-producer-resource-pairs': 'db-workflows',
  'nested-event-publisher': 'db-workflows',
  'nested-workflow-event': 'db-workflows',
  'open-event-publisher': 'db-workflows',
  'public-event-occurrence': 'db-workflows',

  // db-sessions
  'personal-message-embedding-source': 'db-sessions',
  'run-executor-fencing': 'db-sessions',
  'repository-feedback-routing': 'db-sessions',
  'repository-feedback-watch': 'db-sessions',
  'secure-entry-chrome': 'db-sessions',
  'ticket-work-coding-tools': 'db-sessions',
  'ticket-work-dequeue-guards': 'db-sessions',
  'ticket-work-host-output': 'db-sessions',
  'ticket-work-rules': 'db-sessions',
  'ticket-work-local-coding-discovery': 'db-sessions',
  'ticket-work-local-original': 'db-sessions',
  'tool-argument-scope': 'db-sessions',
}

const EXACT_TOP_UNIT_TEST_OWNER = {
  // unit-runtime
  'attention-dispatch': 'unit-runtime',
  'budget-alert-dispatch': 'unit-runtime',
  'circuit-breaker': 'unit-runtime',
  'configured-authority': 'unit-runtime',
  'context-pilot-fixtures': 'unit-runtime',
  'conversation-organisation-cases': 'unit-runtime',
  'error-reporting': 'unit-runtime',
  'execute': 'unit-runtime',
  'execution-provider-ref-derivation': 'unit-runtime',
  'human-authority': 'unit-runtime',
  'identity-delegation': 'unit-runtime',
  'k16-bank': 'unit-runtime',
  'k16-memory-only-bank': 'unit-runtime',
  'k16-transfer-bank': 'unit-runtime',
  'lifecycle-drain': 'unit-runtime',
  'live-acting-member': 'unit-runtime',
  'live-progress-snapshot': 'unit-runtime',
  'memory-consolidation': 'unit-runtime',
  'message-embed': 'unit-runtime',
  'mock-llm-loop': 'unit-runtime',
  'model-replacement-probe': 'unit-runtime',
  'person-displays': 'unit-runtime',
  'private-ticket-memory-admission': 'unit-runtime',
  'prompt-cache-key': 'unit-runtime',
  'publication-audience': 'unit-runtime',
  'recall-benchmark-pack': 'unit-runtime',
  'dev-thread-stop': 'unit-runtime',
  'dev-ticket-publisher': 'unit-runtime',
  'repository-feedback': 'unit-runtime',
  'repository-feedback-outbox': 'unit-runtime',
  'remember-maintenance-protocol': 'unit-runtime',
  'run-executor-fence': 'unit-runtime',
  'scheduled-pa-origin': 'unit-runtime',
  'smoke-multi-diagnostics': 'unit-runtime',
  'subscription-lane': 'unit-runtime',
  'subtask-visibility': 'unit-runtime',
  'task-embed': 'unit-runtime',
  'task-set-actor-context': 'unit-runtime',
  'team-model-availability': 'unit-runtime',
  'web-push-delivery': 'unit-runtime',

  // unit-tools
  'atlas-travel-tools': 'unit-tools',
  'builtin-dashboard-dispatch': 'unit-tools',
  'call-ring-dispatch': 'unit-tools',
  'check-back-in-tool': 'unit-tools',
  'customer-link-hosts': 'unit-tools',
  'external-email': 'unit-tools',
  'helper-purchase-gate': 'unit-tools',
  'kelpie-selection': 'unit-tools',
  'mention-alerts': 'unit-tools',
  'outreach-batch-gate': 'unit-tools',
  'pdf-text': 'unit-tools',
  'registry-sync-sweep': 'unit-tools',
  'sales-lifecycle': 'unit-tools',
  'subscriber-email': 'unit-tools',
  'system-tool-feedback': 'unit-tools',
  'nessie-help-tools': 'unit-tools',
  'nessie-support-report-offer': 'unit-tools',
  'task-set-search-dispatch': 'unit-tools',
  'web-discovery': 'unit-tools',
  'web-fetch-private-source': 'unit-tools',
  'website-chat-run': 'unit-tools',
}

const prefixRe = (...patterns) => new RegExp(`^(?:${patterns.join('|')})`)

const DB_SESSION_RE = prefixRe(
  'executor-', 'browser-', 'kelpie-', 'local-inference-', 'local-review-',
  'local-usage-', 'local-personal-', 'personal-inference-', 'standing-policy-',
  'ticket-work-session-', 'dev-', 'builderella-',
)
const DB_COMMS_RE = prefixRe(
  'agent-email-', 'agent-mailbox-', 'mail-', 'mailbox-', 'gmail-',
  'private-mailbox-', 'clients-', 'comms-', 'crm-', 'deepcrm-', 'sales-',
  'newsletter-', 'outbox-', 'outreach-', 'contact-form-', 'website-chat-',
  'social-comment-', 'slack-', 'call-',
)
const DB_KNOWLEDGE_RE = prefixRe(
  'knowledge-', 'kb-', 'document-session-', 'document-stream-',
  'document-workflow$', 'attachment-', 'spreadsheet-', 'table-', 'dashboard-',
  'deep-water-', 'memory-', 'learning-',
)
const DB_BOARDS_RE = prefixRe(
  'board-', 'project-',
  'ticket-(?!work-(?:session-|coding-tools$|dequeue-guards$|host-output$|local-))',
  'support-triage(?:-|$)', 'sentry-', 'deepsignal-', 'designer-',
)
const DB_WORKFLOWS_RE = prefixRe(
  'workflow-', 'execution-', 'trigger-', 'scheduled-', 'schedule-',
  'email-trigger-', 'document-trigger', 'internal-event-', 'outcome-',
  'task-set-', 'todo-', 'goal-',
)
const DB_ORCHESTRATION_RE = prefixRe(
  'agent-(?!email-|mailbox-|documents-|design-proposal$)', 'channel-',
  'checkpoint-', 'context-', 'delegation-', 'push-', 'reply-', 'requester-authority-', 'root-',
  'run-(?!executor-fencing$)', 'specialist-', 'sub-agent-', 'supervised-',
  'supervision-',
)

const UNIT_RUNTIME_SRC_RUN_RE = prefixRe(
  'agentic-loop', 'capability-worker$', 'completion-review-', 'context-',
  'delegate$', 'discovery-continuation$', 'error-classification',
  'external-conversation$', 'follow-up-review$', 'generic-worker-',
  'handoff-bounds$', 'inference-', 'learned-memory$', 'loop-',
  'memory-candidate-', 'orchestrate', 'orchestration-notice$',
  'responses-continuation$', 'run-', 'supervision-judgement$', 'work-idle$',
  'worker-report-receipts$',
)
const UNIT_TOOLS_SRC_RUN_RE = prefixRe(
  'advertising-', 'browser-control-', 'channel-', 'clients-',
  'coding-session-', 'deepcrm-', 'deepwater-', 'dev-build-tools$', 'dev-machine-report$', 'dev-thread-',
  'dev-ticket-placement$', 'dev-ticket-pr-read$', 'dev-ticket-question-classifier$', 'dev-ticket-workspace-scan$',
  'executor-', 'finance-compliance-', 'finance-docs$', 'finance-native-', 'finance-register-sync$',
  'history-lookup$', 'kelpie-result$', 'local-program-catalog$', 'mail-tool-',
  'mcp-', 'mention-people$', 'message-attachments', 'nessie-',
  'platform-skill-', 'project-operator-', 'retained-import-', 'treg-',
  'sandboxed-tool-', 'schedule-', 'subtask-tools$', 'task-set-tools$',
  'ticket-work-', 'tool-', 'web-',
)

const UNIT_RUNTIME_TOP_RE = prefixRe(
  'agent-store-', 'agentic-loop', 'automatic-membership-', 'learning-',
  'push-', 'trigger-', 'workflow-', 'workflows$',
)
const UNIT_TOOLS_TOP_RE = prefixRe(
  'board-source-', 'browser-', 'clients-', 'comms-', 'document-', 'email-',
  'executor-', 'global-agent-', 'gmail-', 'google-drive-', 'knowledge-',
  'mailbox-', 'pa-', 'ticket-', 'tool-',
)

function matchesDbTest(componentId, base) {
  const exact = EXACT_DB_TEST_OWNER[base]
  if (exact !== undefined) return exact === componentId
  if (componentId === 'db-sessions') return DB_SESSION_RE.test(base)
  if (componentId === 'db-comms') return DB_COMMS_RE.test(base)
  if (componentId === 'db-knowledge') return DB_KNOWLEDGE_RE.test(base)
  if (componentId === 'db-boards') return DB_BOARDS_RE.test(base)
  if (componentId === 'db-workflows') return DB_WORKFLOWS_RE.test(base)
  if (componentId === 'db-orchestration') return DB_ORCHESTRATION_RE.test(base)
  return false
}

function matchesTestForComponent(componentId, rel, base) {
  const dbOverride = NON_DB_DIR_DB_OWNER[rel]
  if (dbOverride !== undefined) return dbOverride === componentId

  if (rel.startsWith('test/db/')) {
    return matchesDbTest(componentId, base)
  }

  // Adversarial guard: any *-db.test.ts or *-postgres.test.ts outside test/db must never land in unit-*.
  if (/-(?:db|postgres)\.test\.ts$/.test(rel)) {
    return false
  }

  if (componentId !== 'unit-runtime' && componentId !== 'unit-tools') {
    return false
  }

  if (rel === 'src/local-inference-channel-client.test.ts') {
    return componentId === 'unit-runtime'
  }
  if (rel.startsWith('src/control/') || rel.startsWith('src/run/execute/') || rel.startsWith('src/run/outcome-jobs/')) {
    return componentId === 'unit-runtime'
  }
  if (rel.startsWith('src/run/pa-tools/') || rel.startsWith('src/run/builtin-handlers/')) {
    return componentId === 'unit-tools'
  }
  if (rel.startsWith('src/run/') && !rel.slice('src/run/'.length).includes('/')) {
    return componentId === 'unit-runtime'
      ? UNIT_RUNTIME_SRC_RUN_RE.test(base)
      : UNIT_TOOLS_SRC_RUN_RE.test(base)
  }
  if (rel.startsWith('test/') && !rel.slice('test/'.length).includes('/')) {
    const exact = EXACT_TOP_UNIT_TEST_OWNER[base]
    if (exact !== undefined) return exact === componentId
    return componentId === 'unit-runtime'
      ? UNIT_RUNTIME_TOP_RE.test(base)
      : UNIT_TOOLS_TOP_RE.test(base)
  }
  return false
}

export const WORKER_COMPONENTS = [
  {
    id: 'unit-runtime',
    label: 'Pure Unit: Control, Execute Loop, Inference & Orchestration',
    description:
      'DB-free unit tests for worker/src/control, worker/src/run/execute, orchestration, loop, and memory.',
    requiresDb: false,
    ciShards: 2,
    concurrency: 4,
    timeout: null,
    timeoutMs: null,
    testPatterns: [
      'src/local-inference-channel-client.test.ts',
      'src/control/**/*.test.ts (excluding DB tests)',
      'src/run/execute/**/*.test.ts',
      'src/run/outcome-jobs/**/*.test.ts',
      'src/run/*.test.ts (loop/context/inference/orchestrate/run/memory)',
      'test/*.test.ts (non-DB runtime/loop/learning/push/trigger/workflow)',
    ],
    ownedPaths: [
      'worker/src/local-inference-channel-client.ts',
      'worker/src/control/',
      'worker/src/run/execute/',
      'worker/src/run/delegation/',
      'worker/src/run/outcome-jobs/',
      'worker/src/task-sets/',
      'worker/src/run/capability-worker.ts',
      'worker/src/run/circuit-breaker.ts',
      'worker/src/run/context-*.ts',
      'worker/src/run/core-instruction-recovery.ts',
      'worker/src/run/delegate.ts',
      'worker/src/run/discovery-continuation.ts',
      'worker/src/run/external-conversation*.ts',
      'worker/src/run/failure-notice-test-copy.ts',
      'worker/src/run/follow-up-review.ts',
      'worker/src/run/generic-worker-*.ts',
      'worker/src/run/handoff-bounds.ts',
      'worker/src/run/inline-worker-policy.ts',
      'worker/src/run/learned-memory.ts',
      'worker/src/run/local-inference-run-recovery.ts',
      'worker/src/run/memory-*.ts',
      'worker/src/run/orchestrate*.ts',
      'worker/src/run/orchestration-notice.ts',
      'worker/src/run/output-admission.ts',
      'worker/src/run/output-finalization.ts',
      'worker/src/run/plans.ts',
      'worker/src/run/responses-continuation.ts',
      'worker/src/run/root-allowance-stop.ts',
      'worker/src/run/save-turn.ts',
      'worker/src/run/supervision-judgement.ts',
      'worker/src/run/team-practice*.ts',
      'worker/src/run/temporary-worker.test-support.ts',
      'worker/src/run/work-idle.ts',
      'worker/src/run/work-receipts.ts',
      'worker/src/run/worker-receipt-platform.ts',
      'worker/src/run/worker-report-contract.ts',
      'worker/src/run/workflow-step-finish.ts',
      'worker/src/run/workflows.ts',
      'worker/test/fixtures/prompt-budget.json',
      'worker/test/push-dispatch-test-support.ts',
      'worker/test/db/remember-fixture.ts',
    ],
    sharedTriggerPaths: [
      'worker/src/run/dev-ticket-base-head.ts',
      'worker/src/run/dev-ticket-merged-evidence.ts',
      'worker/src/run/dev-ticket-pr-read.ts',
      'worker/src/run/dev-ticket-pull-request.ts',
      'worker/src/run/dev-ticket-workspace.ts',
      'worker/src/run/dev-ticket-writer.ts',
      'admin/src/i18n/locales/en-GB/channels.json',
      'api/prisma/historical-test-fixtures/20260911110002_message_embedding_projection/migration.sql',
      'api/prisma/historical-test-fixtures/20260923090000_task_embedding_projection/migration.sql',
      'api/src/routes/executor-daemon-routes.ts',
      'worker/src/control/untrusted-input.ts',
      'worker/src/run/advertising-arguments.ts',
      'worker/src/run/advertising-campaign.ts',
      'worker/src/run/channel-scope.test-support.ts',
      'worker/src/run/coding-session-tools.ts',
      'worker/src/run/deepcrm.test-support.ts',
      'worker/src/run/executor-host-output.ts',
      'worker/src/run/executor-toolset.ts',
      'worker/src/run/local-program-catalog.ts',
      'worker/src/run/mcp-toolset-fixtures.ts',
      'worker/src/run/mcp-toolset.ts',
      'worker/src/run/message-redaction.ts',
      'worker/src/run/pa-tools/clients-management.ts',
      'worker/src/run/pa-tools/knowledge-basis.ts',
      'worker/src/run/pa-tools/mailbox-reach.fixture.ts',
      'worker/src/run/pa-tools/memory-tools.ts',
      'worker/src/run/pa-tools/provisioning.ts',
      'worker/src/run/pa-tools/publication-audience.ts',
      'worker/src/run/pa-tools/workflow-authoring.ts',
      'worker/src/run/repository-feedback-changes.ts',
      'worker/src/run/repository-feedback-read.ts',
      'worker/src/run/schedule-tools.fixture.ts',
      'worker/src/run/schedule-tools.ts',
      'worker/src/run/subtask-tools.ts',
      'worker/test/db/repository-feedback-host-fixture.ts',
    ],
    docsFixtures: [],
  },
  {
    id: 'unit-tools',
    label: 'Pure Unit: PA Tools, Builtin Handlers & Integrations',
    description:
      'DB-free unit tests for pa-tools, builtin handlers, tool dispatch, docs/sheets, connectors, and evals.',
    requiresDb: false,
    ciShards: 2,
    concurrency: 4,
    timeout: null,
    timeoutMs: null,
    testPatterns: [
      'src/run/pa-tools/**/*.test.ts (excluding DB tests)',
      'src/run/builtin-handlers/**/*.test.ts',
      'src/run/*.test.ts (tools/browser/clients/deepcrm/deepwater/executor/mcp/web)',
      'test/*.test.ts (non-DB documents/tools/comms/browser/executor/tool-group)',
    ],
    ownedPaths: [
      'worker/src/google-calendar-transport.ts',
      'worker/src/pdf-text.ts',
      'worker/src/documents/',
      'worker/src/evaluation/',
      'worker/src/run/browser-cloud/',
      'worker/src/run/builtin-handlers/',
      'worker/src/run/pa-tools/',
      'worker/src/task-sets/',
      'worker/src/run/advertising-*.ts',
      'worker/src/run/board-research-*.ts',
      'worker/src/run/browser-*.ts',
      'worker/src/run/channel-*.ts',
      'worker/src/run/clients-*.ts',
      'worker/src/run/coding-session-*.ts',
      'worker/src/run/content-tools.ts',
      'worker/src/run/deepcrm*.ts',
      'worker/src/run/deepwater-*.ts',
      'worker/src/run/dev-*.ts',
      'worker/src/run/executor-*.ts',
      'worker/src/run/external-chat-turn.ts',
      'worker/src/run/external-email*.ts',
      'worker/src/run/file-tool-dispatch.ts',
      'worker/src/run/finance-native-*.ts',
      'worker/src/run/first-party-attachments.ts',
      'worker/src/run/google-tool-dispatch.ts',
      'worker/src/run/history-lookup.ts',
      'worker/src/run/kb-tool-dispatch.ts',
      'worker/src/run/kelpie-*.ts',
      'worker/src/run/local-program-catalog.ts',
      'worker/src/run/local-ticket-coding-sessions.ts',
      'worker/src/run/mail-tool-dispatch.ts',
      'worker/src/run/mcp-*.ts',
      'worker/src/run/mention-*.ts',
      'worker/src/run/message-attachments.ts',
      'worker/src/run/message-cards.ts',
      'worker/src/run/message-read-dispatch.ts',
      'worker/src/run/message-redaction.ts',
      'worker/src/run/microsoft-tool-dispatch.ts',
      'worker/src/run/nessie-*.ts',
      'worker/src/run/platform-skill-tools.ts',
      'worker/src/run/project-drive-tools.ts',
      'worker/src/run/project-operator-admission.ts',
      'worker/src/run/retained-import-tools.ts',
      'worker/src/run/treg-*.ts',
      'worker/src/run/sandboxed-tool-dispatch.ts',
      'worker/src/run/schedule-*.ts',
      'worker/src/run/sheet-tool-dispatch.ts',
      'worker/src/run/social-*.ts',
      'worker/src/run/subtask-tools.ts',
      'worker/src/run/system-tool-feedback.ts',
      'worker/src/run/t3-catalog-tools.ts',
      'worker/src/run/table-tool-dispatch.ts',
      'worker/src/run/task-set-tools.ts',
      'worker/src/run/ticket-*.ts',
      'worker/src/run/tool-discovery-inventory.ts',
      'worker/src/run/web-*.ts',
      'worker/src/run/workflow-builtin-tools.ts',
      'worker/test/email-send-gate-fixture.ts',
      'worker/test/fixtures/code-reviews-discovery.ts',
      'worker/test/fixtures/dev-thread-discovery.ts',
      'worker/test/fixtures/documents/',
      'worker/test/fixtures/google-drive-discovery.ts',
      'worker/test/fixtures/tables-discovery.ts',
      'worker/test/fixtures/web-http-discovery.ts',
      'worker/test/fixtures/web-run-update-discovery.ts',
      'worker/test/pdf-fixture.ts',
      'worker/test/spreadsheet-fixture.ts',
      'worker/test/spreadsheet-namespace-fixture.ts',
    ],
    sharedTriggerPaths: [
      'worker/src/run/execute/m365-send-approval.ts',
      'worker/src/control/finance-register-sync.ts',
      'worker/src/run/execute/finance-docs.ts',
      'executor/src/',
      'executor/test/',
      'worker/src/control/arrival-watch-expiry.ts',
      'worker/src/control/arrival-watch-gate.ts',
      'worker/src/control/arrival-watch-keys.ts',
      'worker/src/control/board-source-sync.ts',
      'worker/src/control/board-source-webhook.ts',
      'worker/src/control/call-ring-dispatch.ts',
      'worker/src/control/clients-reply-billing.ts',
      'worker/src/control/clients-reply-kickoff.ts',
      'worker/src/control/comms-arrival-access.ts',
      'worker/src/control/comms-arrival-prompt.ts',
      'worker/src/control/comms-arrival-triggers.ts',
      'worker/src/control/comms-mail-receipt.ts',
      'worker/src/control/comms-message-screening.ts',
      'worker/src/control/comms-sync-authority.ts',
      'worker/src/control/comms-sync.ts',
      'worker/src/control/email-trigger-arrival-matching.ts',
      'worker/src/control/gmail-send-sweep.ts',
      'worker/src/control/knowledge-embed.ts',
      'worker/src/control/knowledge-extract.ts',
      'worker/src/control/knowledge-markdown-backfill.ts',
      'worker/src/control/mail-automation-routing.ts',
      'worker/src/control/notice-language.ts',
      'worker/src/control/registry-sync-sweep.ts',
      'worker/src/control/sales-lifecycle/decision.ts',
      'worker/src/control/scheduled-task-disclosure.ts',
      'worker/src/control/slack-arrival-triggers.ts',
      'worker/src/control/ticket-authorizer-people.ts',
      'worker/src/control/ticket-trigger-decision.ts',
      'worker/src/control/workflow-trigger-run.ts',
      'worker/src/repository-hooks/',
      'worker/src/run/execute/executor-reach-facts.ts',
      'worker/src/run/execute/mail-automation-outcome.ts',
      'worker/src/run/pa-tools/nessie-help-tools.ts',
      'worker/src/run/repository-computer.ts',
      'worker/src/control/agent-email/subscriber-delivery.ts',
      'worker/src/run/capability-worker.ts',
      'worker/src/run/circuit-breaker.ts',
      'worker/src/run/context-compaction.ts',
      'worker/src/run/context-management.ts',
      'worker/src/run/context-window.ts',
      'worker/src/run/execute/agent-behavior-prompt.ts',
      'worker/src/run/execute/checkpoint-note.ts',
      'worker/src/run/execute/clients-agent-access.ts',
      'worker/src/run/execute/clients-batch-gate.ts',
      'worker/src/run/execute/clients-reply-setup.ts',
      'worker/src/run/execute/clients-send-gate.ts',
      'worker/src/run/execute/crm-write-disclosure.ts',
      'worker/src/run/execute/customer-link-hosts.ts',
      'worker/src/run/execute/deepcrm-routing.ts',
      'worker/src/run/execute/document-stream-edit.ts',
      'worker/src/run/execute/email-conversation-context.ts',
      'worker/src/run/execute/email-send-gate.ts',
      'worker/src/run/execute/global-agent-catalogue.ts',
      'worker/src/run/execute/global-agent-placement.ts',
      'worker/src/run/execute/internal-event-run-setup.ts',
      'worker/src/run/execute/mailbox-routing.ts',
      'worker/src/run/execute/mailbox-send-gate.ts',
      'worker/src/run/execute/subscriber-email-gate.ts',
      'worker/src/run/execute/ticket-work-setup.ts',
      'worker/src/run/execute/ticket-work-standing-gate.ts',
      'worker/src/run/temporary-worker.test-support.ts',
      'worker/src/run/watch-accounts.ts',
      'worker/src/run/watch-tools.ts',
      'worker/src/run/work-idle.ts',
    ],
    docsFixtures: [
      'docs/plans/2026-11-17-supported-apps/services.json',
    ],
  },
  {
    id: 'db-orchestration',
    label: 'DB: Agents, Channels, Runs, Context, Steering & Supervision',
    description:
      'Postgres suites for agents, channels, run admission/checkpoint/recovery/steering, context, and push.',
    requiresDb: true,
    ciShards: 3,
    concurrency: 1,
    timeout: 180_000,
    timeoutMs: 180_000,
    testPatterns: [
      'test/db/agent-*.test.ts (excluding email/mailbox/documents/design)',
      'test/db/channel-*.test.ts',
      'test/db/checkpoint-*.test.ts',
      'test/db/context-*.test.ts',
      'test/db/delegation-*.test.ts',
      'test/db/push-*.test.ts',
      'test/db/reply-*.test.ts',
      'test/db/root-*.test.ts',
      'test/db/run-*.test.ts (excluding run-executor-fencing)',
      'test/db/specialist-*.test.ts',
      'test/db/sub-agent-*.test.ts',
      'test/db/supervised-*.test.ts',
      'test/db/supervision-*.test.ts',
      'test/agent-store-prepare*.test.ts',
      'test/agent-config-tools.test.ts',
      'test/completion-followup-authority.test.ts',
      'test/continuation-source-authority.test.ts',
      'src/run/generic-worker-persistence.test.ts',
    ],
    ownedPaths: [
      'worker/src/control/automatic-membership/',
      'worker/src/control/agent-portrait-card.ts',
      'worker/src/control/agent-reminder-fire.ts',
      'worker/src/control/agent-run-start.ts',
      'worker/src/control/agent-store-prepare*.ts',
      'worker/src/control/announcement-reminders.ts',
      'worker/src/control/attention-dispatch.ts',
      'worker/src/control/budget-*.ts',
      'worker/src/control/entity-link-backfill.ts',
      'worker/src/control/live-progress/',
      'worker/src/control/channels.ts',
      'worker/src/control/conversation-title.ts',
      'worker/src/control/push-*.ts',
      'worker/src/control/registry-sync-sweep.ts',
      'worker/src/control/run-credit-budget.ts',
      'worker/src/control/supervisor-concern-push.ts',
      'worker/src/control/system-tool-feedback-embed.ts',
      'worker/src/control/uoa-revocation-sweep.ts',
      'worker/src/control/web-push-*.ts',
      'worker/src/run/delegation/',
      'worker/src/run/capability-worker.ts',
      'worker/src/run/channel-*.ts',
      'worker/src/run/circuit-breaker.ts',
      'worker/src/run/context-*.ts',
      'worker/src/run/core-instruction-recovery.ts',
      'worker/src/run/delegate.ts',
      'worker/src/run/discovery-continuation.ts',
      'worker/src/run/follow-up-review.ts',
      'worker/src/run/generic-worker-*.ts',
      'worker/src/run/handoff-bounds.ts',
      'worker/src/run/history-lookup.ts',
      'worker/src/run/inline-worker-policy.ts',
      'worker/src/run/live-progress-tools.ts',
      'worker/src/run/mention-*.ts',
      'worker/src/run/message-cards.ts',
      'worker/src/run/message-read-dispatch.ts',
      'worker/src/run/message-redaction.ts',
      'worker/src/run/orchestrate*.ts',
      'worker/src/run/orchestration-notice.ts',
      'worker/src/run/output-admission.ts',
      'worker/src/run/output-finalization.ts',
      'worker/src/run/plans.ts',
      'worker/src/run/responses-continuation.ts',
      'worker/src/run/root-allowance-stop.ts',
      'worker/src/run/subtask-tools.ts',
      'worker/src/run/supervision-judgement.ts',
      'worker/src/run/system-tool-feedback.ts',
      'worker/src/run/temporary-worker.test-support.ts',
      'worker/src/run/work-idle.ts',
      'worker/src/run/worker-receipt-platform.ts',
      'worker/src/run/worker-report-contract.ts',
      'worker/src/run/execute/agent-behavior-prompt.ts',
      'worker/src/run/execute/agent-cards-prompt.ts',
      'worker/src/run/execute/agent-core-admission.ts',
      'worker/src/run/execute/agent-hours-answer.ts',
      'worker/src/run/execute/agent-loop*.ts',
      'worker/src/run/execute/budget-*.ts',
      'worker/src/run/execute/channel-*.ts',
      'worker/src/run/execute/checkpoint*.ts',
      'worker/src/run/execute/conversation-*.ts',
      'worker/src/run/execute/crash-*.ts',
      'worker/src/run/execute/delegated-run-scopes.ts',
      'worker/src/run/execute/discovery-review.ts',
      'worker/src/run/execute/finance-*.ts',
      'worker/src/run/execute/form-of-address.ts',
      'worker/src/run/execute/funding-owner-authority.ts',
      'worker/src/run/execute/global-agent-*.ts',
      'worker/src/run/execute/handoff-routing.ts',
      'worker/src/run/execute/inference-failure-redaction.ts',
      'worker/src/run/execute/inline-workers.ts',
      'worker/src/run/execute/investigation-*.ts',
      'worker/src/run/execute/isolated-worker-context.ts',
      'worker/src/run/execute/member-rules-admission.ts',
      'worker/src/run/execute/message-notes.ts',
      'worker/src/run/execute/model-replacement-probe.ts',
      'worker/src/run/execute/narrative-investigation*.ts',
      'worker/src/run/execute/native-app-reach.ts',
      'worker/src/run/execute/one-on-one-plan.ts',
      'worker/src/run/execute/organisation-model*.ts',
      'worker/src/run/execute/personal-assistant-presence-placement.ts',
      'worker/src/run/execute/private-agent-placement.ts',
      'worker/src/run/execute/product-access-context.ts',
      'worker/src/run/execute/product-awareness.ts',
      'worker/src/run/execute/provider-write-approval.ts',
      'worker/src/run/execute/returned-worker-evidence.ts',
      'worker/src/run/execute/root-*.ts',
      'worker/src/run/execute/specialist-routing.ts',
      'worker/src/run/execute/sub-agent-authorization.ts',
      'worker/src/run/execute/subscription-*.ts',
      'worker/src/run/execute/supervised-run-confinement.ts',
      'worker/src/run/pa-tools/agent-access.ts',
      'worker/src/run/pa-tools/agent-avatar-generation.ts',
      'worker/src/run/pa-tools/agent-card-post.ts',
      'worker/src/run/pa-tools/agent-catalogue.ts',
      'worker/src/run/pa-tools/agent-communications.ts',
      'worker/src/run/pa-tools/agent-config.ts',
      'worker/src/run/pa-tools/agent-conversation*.ts',
      'worker/src/run/pa-tools/agent-handoff.ts',
      'worker/src/run/pa-tools/agent-lifecycle.ts',
      'worker/src/run/pa-tools/agent-management-dispatch.ts',
      'worker/src/run/pa-tools/agent-messages.ts',
      'worker/src/run/pa-tools/agent-model-description.ts',
      'worker/src/run/pa-tools/agent-placement.ts',
      'worker/src/run/pa-tools/agent-portrait-offer.ts',
      'worker/src/run/pa-tools/agent-specialists.ts',
      'worker/src/run/pa-tools/app-search*.ts',
      'worker/src/run/pa-tools/app-setup.ts',
      'worker/src/run/pa-tools/bound-channel-references.ts',
      'worker/src/run/pa-tools/channels*.ts',
      'worker/src/run/pa-tools/check-back-in.ts',
      'worker/src/run/pa-tools/connector*.ts',
      'worker/src/run/pa-tools/conversation-search.ts',
      'worker/src/run/pa-tools/flight-search.ts',
      'worker/src/run/pa-tools/integrations.ts',
      'worker/src/run/pa-tools/member-guidance.ts',
      'worker/src/run/pa-tools/message-delivery.ts',
      'worker/src/run/pa-tools/message-destination.ts',
      'worker/src/run/pa-tools/message-history.ts',
      'worker/src/run/pa-tools/message-thread-reader.ts',
      'worker/src/run/pa-tools/message-search-basis.ts',
      'worker/src/run/pa-tools/peer-delegation.ts',
      'worker/src/run/pa-tools/presence.ts',
      'worker/src/run/pa-tools/provider-scope-request.ts',
      'worker/src/run/pa-tools/provisioning-fixture.ts',
      'worker/src/run/pa-tools/provisioning-structure.ts',
      'worker/src/run/pa-tools/provisioning.ts',
      'worker/src/run/pa-tools/publication-audience.ts',
      'worker/src/run/pa-tools/sub-agent-hire.ts',
      'worker/src/run/pa-tools/team-structure.ts',
      'worker/src/run/pa-tools/team-write-destination.ts',
      'worker/src/run/pa-tools/teams-tools.ts',
      'worker/test/agent-config-fixture.ts',
      'worker/test/agent-store-prepare-fixture.ts',
      'worker/test/continuation-source.fixture.ts',
      'worker/test/db/agent-history-fixture.ts',
      'worker/test/db/compaction-replay.fixture.ts',
      'worker/test/db/completion-commit-ack-fixture.ts',
      'worker/test/db/pending-research-return.ts',
      'worker/test/db/research-return-fixture.ts',
      'worker/test/db/run-chat-resource-fixture.ts',
      'worker/test/db/run-chat-resource-plan.ts',
      'worker/test/db/run-chat-resource-sink.ts',
      'worker/test/db/specialist-fixture.ts',
    ],
    sharedTriggerPaths: [
      'worker/src/run/outcome-jobs/open.ts',
      'worker/src/run/outcome-jobs/tools.ts',
      'worker/src/control/trigger-events.ts',
      'worker/src/control/trigger-scheduler.ts',
      'worker/src/control/trigger-webhook.ts',
      'worker/src/run/execute/catalog-tool-call.ts',
      'worker/src/run/execute/failure-commit.ts',
      'worker/src/run/execute/nested-manual-authority.ts',
      'worker/src/run/execute/operator-withheld-tools.ts',
      'worker/src/run/execute/team-audience.ts',
      'worker/src/run/execute/trigger-words.ts',
      'worker/src/run/execute/unstarted-run.ts',
      'worker/src/run/executor-command-dispatch.ts',
      'worker/src/run/pa-tools/clients-batch-tool.ts',
      'worker/src/run/pa-tools/clients-identity-tool.ts',
      'worker/src/run/pa-tools/clients-management.ts',
      'worker/src/run/pa-tools/clients-outbox-tool.ts',
      'worker/src/run/pa-tools/knowledge-page-gate.ts',
      'worker/src/run/pa-tools/knowledge.ts',
      'worker/src/run/pa-tools/newsletter-access.ts',
      'worker/src/run/pa-tools/own-chat-turn.ts',
      'worker/src/run/pa-tools/table-disclosure.ts',
      'worker/src/run/pa-tools/tickets.ts',
      'worker/src/run/save-turn.ts',
      'worker/src/run/work-receipts.ts',
      'worker/test/db/connected-app-fixture.ts',
      'worker/test/db/designer-team-fixture.ts',
      'worker/test/db/outreach-agent-fixture.ts',
      'worker/test/db/project-operator-fixture.ts',
      'worker/test/db/ticket-steer-fixture.ts',
      'worker/test/db/trigger-resource-fixture.ts',
      'worker/test/push-dispatch-test-support.ts',
    ],
    docsFixtures: [],
  },
  {
    id: 'db-comms',
    label: 'DB: Mail, Clients, CRM, Newsletters, Outreach & Calls',
    description:
      'Postgres suites for agent email, mailboxes, Gmail/M365, Clients/CRM, newsletters, outreach, and calls.',
    requiresDb: true,
    ciShards: 3,
    concurrency: 1,
    timeout: 180_000,
    timeoutMs: 180_000,
    testPatterns: [
      'test/db/agent-email-*.test.ts',
      'test/db/agent-mailbox-*.test.ts',
      'test/db/mail-*.test.ts',
      'test/db/mailbox-*.test.ts',
      'test/db/clients-*.test.ts',
      'test/db/comms-*.test.ts',
      'test/db/crm-*.test.ts',
      'test/db/deepcrm-*.test.ts',
      'test/db/newsletter-*.test.ts',
      'test/db/outbox-*.test.ts',
      'test/db/outreach-*.test.ts',
      'test/db/contact-form-*.test.ts',
      'test/db/website-chat-*.test.ts',
      'test/db/social-comment-*.test.ts',
      'test/db/call-*.test.ts',
      'test/comms-*.test.ts',
    ],
    ownedPaths: [
      'worker/src/google-calendar-transport.ts',
      'worker/src/control/agent-email/',
      'worker/src/control/comms-attachments/',
      'worker/src/control/contact/',
      'worker/src/control/newsletter/',
      'worker/src/control/outbox/',
      'worker/src/control/outreach/',
      'worker/src/control/sales-lifecycle/',
      'worker/src/control/call-*.ts',
      'worker/src/control/clients-*.ts',
      'worker/src/control/comms-*.ts',
      'worker/src/control/crm-*.ts',
      'worker/src/control/deepcrm-*.ts',
      'worker/src/control/gmail-*.ts',
      'worker/src/control/mail-*.ts',
      'worker/src/control/mailbox*.ts',
      'worker/src/control/personal-sms-*.ts',
      'worker/src/control/personal-voice-*.ts',
      'worker/src/control/sales-lifecycle-*.ts',
      'worker/src/control/sms-*.ts',
      'worker/src/control/social-page-comment-event.ts',
      'worker/src/control/website-chat-*.ts',
      'worker/src/run/advertising-*.ts',
      'worker/src/run/clients-*.ts',
      'worker/src/run/deepcrm*.ts',
      'worker/src/run/external-chat-turn.ts',
      'worker/src/run/external-conversation*.ts',
      'worker/src/run/external-email*.ts',
      'worker/src/run/google-tool-dispatch.ts',
      'worker/src/run/mail-tool-dispatch.ts',
      'worker/src/run/microsoft-tool-dispatch.ts',
      'worker/src/run/orchestrate-outbox.ts',
      'worker/src/run/social-*.ts',
      'worker/src/run/execute/agent-mailbox-tools.ts',
      'worker/src/run/execute/clients-*.ts',
      'worker/src/run/execute/comms-*.ts',
      'worker/src/run/execute/crm-*.ts',
      'worker/src/run/execute/customer-link-hosts.ts',
      'worker/src/run/execute/deepcrm-routing.ts',
      'worker/src/run/execute/email-approver.ts',
      'worker/src/run/execute/email-conversation-context.ts',
      'worker/src/run/execute/email-run-admission.ts',
      'worker/src/run/execute/email-send-gate.ts',
      'worker/src/run/execute/email-source-receipt.ts',
      'worker/src/run/execute/gmail-send-approval.ts',
      'worker/src/run/execute/hosted-email-send.ts',
      'worker/src/run/execute/m365-send-approval.ts',
      'worker/src/run/execute/mail-*.ts',
      'worker/src/run/execute/mailbox-*.ts',
      'worker/src/run/execute/prepared-card-call.ts',
      'worker/src/run/execute/queue-hosted-email-send.ts',
      'worker/src/run/execute/send-boundary-judge.ts',
      'worker/src/run/execute/social-comment-gate.ts',
      'worker/src/run/execute/subscriber-email-gate.ts',
      'worker/src/run/execute/website-chat-answer-spaces.ts',
      'worker/src/run/pa-tools/agent-access-deepcrm.ts',
      'worker/src/run/pa-tools/agent-email*.ts',
      'worker/src/run/pa-tools/calendar-*.ts',
      'worker/src/run/pa-tools/calls.ts',
      'worker/src/run/pa-tools/clients-*.ts',
      'worker/src/run/pa-tools/comms-card.ts',
      'worker/src/run/pa-tools/email-account*.ts',
      'worker/src/run/pa-tools/email-attachments.ts',
      'worker/src/run/pa-tools/email-body-media.ts',
      'worker/src/run/pa-tools/gmail-*.ts',
      'worker/src/run/pa-tools/m365-mail-*.ts',
      'worker/src/run/pa-tools/mail-*.ts',
      'worker/src/run/pa-tools/mailbox-*.ts',
      'worker/src/run/pa-tools/microsoft-access.ts',
      'worker/src/run/pa-tools/newsletter-*.ts',
      'worker/src/run/pa-tools/outbox-request-card.ts',
      'worker/src/run/pa-tools/slack-*.ts',
      'worker/src/run/pa-tools/social-comment-*.ts',
      'worker/src/run/pa-tools/subscriber-email*.ts',
      'worker/src/worker-comms-sweeps.ts',
      'worker/src/worker-mail-sweeps.ts',
      'worker/test/db/agent-email-external-fixture.ts',
      'worker/test/db/agent-email-processing-fixture.ts',
      'worker/test/db/clients-email-fixture.ts',
      'worker/test/db/clients-email-smtp-fixture.ts',
      'worker/test/db/clients-fixture.ts',
      'worker/test/db/comms-meta-fixture.ts',
      'worker/test/db/deepcrm-authority-fixture.ts',
      'worker/test/db/deepcrm-fixture.ts',
      'worker/test/db/mailbox-serialization-fixture.ts',
      'worker/test/db/newsletter-fixture.ts',
      'worker/test/db/newsletter-follow-up-fixture.ts',
      'worker/test/db/newsletter-tools-fixture.ts',
      'worker/test/db/outreach-agent-fixture.ts',
      'worker/test/db/outreach-fixture.ts',
      'worker/test/db/screening-fixture.ts',
      'worker/test/db/social-comment-fixture.ts',
      'worker/test/db/support/comms-arrival-fixture.ts',
      'worker/test/db/support/gmail-mailbox-fixture.ts',
      'worker/test/db/website-chat-crm-fixture.ts',
      'worker/test/db/website-chat-fixture.ts',
      'worker/test/fixtures/contact-judge-names.json',
    ],
    sharedTriggerPaths: [
      'worker/src/run/message-redaction.ts',
      'api/src/services/agent-mail-folders.ts',
      'worker/src/control/agent-dm-report-conversation.ts',
      'worker/src/control/arrival-watch-expiry.ts',
      'worker/src/control/arrival-watch-gate.ts',
      'worker/src/control/nessie-support-relay.ts',
      'worker/src/control/trigger-events.ts',
      'worker/src/control/trigger-retry-dispatch.ts',
      'worker/src/run/channel-scope.test-support.ts',
      'worker/src/run/deepwater-handoff-guard.ts',
      'worker/src/run/execute/internal-event-run-setup.ts',
      'worker/src/run/execute/mail-automation-outcome.ts',
      'worker/src/run/execute/message-notes.ts',
      'worker/src/run/execute/nested-manual-authority.ts',
      'worker/src/run/execute/parent-workflow.ts',
      'worker/src/run/execute/product-awareness.ts',
      'worker/src/run/execute/root-tool-admission.ts',
      'worker/src/run/execute/scheduled-trigger-admission.ts',
      'worker/src/run/execute/team-audience.ts',
      'worker/src/run/mcp-toolset.ts',
      'worker/src/run/message-cards.ts',
      'worker/src/run/orchestrate-card-answer.ts',
      'worker/src/run/pa-tools/agent-card-post.ts',
      'worker/src/run/pa-tools/agent-config.ts',
      'worker/src/run/pa-tools/attachment-read-access.ts',
      'worker/src/run/pa-tools/knowledge-website-chat-scope.ts',
      'worker/src/run/pa-tools/knowledge.ts',
      'worker/src/run/pa-tools/message-history.ts',
      'worker/src/run/pa-tools/message-thread-reader.ts',
      'worker/src/run/pa-tools/nessie-help-tools.ts',
      'worker/src/run/pa-tools/nessie-report-offer.ts',
      'worker/src/run/pa-tools/publication-audience.ts',
      'worker/src/run/watch-accounts.ts',
      'worker/src/run/watch-tools.ts',
      'worker/src/run/workflows.ts',
      'worker/test/db/internal-event-fixture.ts',
      'worker/test/db/refused-wake.ts',
    ],
    docsFixtures: [],
  },
  {
    id: 'db-knowledge',
    label: 'DB: Knowledge, Docs, Sheets, Tables, Deepwater & Memory',
    description:
      'Postgres suites for knowledge base, docs, attachments, sheets, tables, dashboards, Deepwater, and memory.',
    requiresDb: true,
    ciShards: 3,
    concurrency: 1,
    timeout: 180_000,
    timeoutMs: 180_000,
    testPatterns: [
      'test/db/knowledge-*.test.ts',
      'test/db/kb-*.test.ts',
      'test/db/document-session-*.test.ts',
      'test/db/document-stream-*.test.ts',
      'test/db/attachment-*.test.ts',
      'test/db/spreadsheet-*.test.ts',
      'test/db/table-*.test.ts',
      'test/db/dashboard-*.test.ts',
      'test/db/deep-water-*.test.ts',
      'test/db/memory-*.test.ts',
      'test/db/learning-*.test.ts',
      'test/knowledge-transfer.test.ts',
      'src/control/catalog-content-review.test.ts',
      'src/run/corrections-session.test.ts',
      'src/run/development-docs.test.ts',
      'src/run/pa-tools/knowledge-folder.test.ts',
    ],
    ownedPaths: [
      'worker/src/pdf-text.ts',
      'worker/src/documents/',
      'worker/src/control/attachment-thumbnail.ts',
      'worker/src/control/catalog-content-review.ts',
      'worker/src/control/dashboard-refresh.ts',
      'worker/src/control/deepwater-*.ts',
      'worker/src/control/document-extract.ts',
      'worker/src/control/document-index.ts',
      'worker/src/control/document-session-reaper.ts',
      'worker/src/control/knowledge-*.ts',
      'worker/src/control/message-embed*.ts',
      'worker/src/control/program-document-access.ts',
      'worker/src/control/retired-agent-documents.ts',
      'worker/src/control/finance-compliance-recipients.ts',
      'worker/src/control/finance-register-sync.ts',
      'worker/src/control/spreadsheet-*.ts',
      'worker/src/control/team-data-*.ts',
      'worker/src/run/content-tools.ts',
      'worker/src/run/deepwater-*.ts',
      'worker/src/run/finance-native-*.ts',
      'worker/src/run/first-party-attachments.ts',
      'worker/src/run/kb-tool-dispatch.ts',
      'worker/src/run/learned-memory.ts',
      'worker/src/run/memory-*.ts',
      'worker/src/run/message-attachments.ts',
      'worker/src/run/nessie-*.ts',
      'worker/src/run/platform-skill-tools.ts',
      'worker/src/run/sheet-tool-dispatch.ts',
      'worker/src/run/table-tool-dispatch.ts',
      'worker/src/run/team-practice*.ts',
      'worker/src/run/web-*.ts',
      'worker/src/run/execute/agent-documents.ts',
      'worker/src/run/execute/development-docs.ts',
      'worker/src/run/execute/finance-docs.ts',
      'worker/src/run/execute/document-session-claim.ts',
      'worker/src/run/execute/document-stream*.ts',
      'worker/src/run/execute/learned-recall.ts',
      'worker/src/run/execute/research-routing.ts',
      'worker/src/run/execute/session-corrections.ts',
      'worker/src/run/execute/standing-fact*.ts',
      'worker/src/run/execute/watch-status*.ts',
      'worker/src/run/pa-tools/attachment*.ts',
      'worker/src/run/pa-tools/collaboration-presence*.ts',
      'worker/src/run/pa-tools/corrections.ts',
      'worker/src/run/pa-tools/dashboard*.ts',
      'worker/src/run/pa-tools/document-*.ts',
      'worker/src/run/pa-tools/excel-tools.ts',
      'worker/src/run/pa-tools/google-access.ts',
      'worker/src/run/pa-tools/google-docs-tools.ts',
      'worker/src/run/pa-tools/google-drive-tools.ts',
      'worker/src/run/pa-tools/google-fetch.ts',
      'worker/src/run/pa-tools/google-file-*.ts',
      'worker/src/run/pa-tools/google-sheets-tools.ts',
      'worker/src/run/pa-tools/html-file.ts',
      'worker/src/run/pa-tools/kb-comments.ts',
      'worker/src/run/pa-tools/knowledge*.ts',
      'worker/src/run/pa-tools/memory-*.ts',
      'worker/src/run/pa-tools/microsoft-file-tools.ts',
      'worker/src/run/pa-tools/reference-list.ts',
      'worker/src/run/pa-tools/spreadsheet-*.ts',
      'worker/src/run/pa-tools/table-*.ts',
      'worker/src/run/pa-tools/web-picture-save.ts',
      'worker/src/run/pa-tools/wireframe-*.ts',
      'worker/test/db/deep-water-brief-action-fixture.ts',
      'worker/test/db/deep-water-run-binder-fixture.ts',
      'worker/test/db/deep-water-watch-fixture.ts',
      'worker/test/db/document-session-fixture.ts',
      'worker/test/db/knowledge-published-pa-reply.ts',
      'worker/test/db/knowledge-scheduled-review.ts',
      'worker/test/db/memory-catalogue-matrix-helper.ts',
      'worker/test/db/memory-gating-fixture.ts',
      'worker/test/db/memory-learned-fixture.ts',
      'worker/test/db/memory-team-practice-fixture.ts',
      'worker/test/db/memory-tool-fixture.ts',
      'worker/test/db/platform-skill-behavior-loop.fixture.ts',
      'worker/test/db/platform-skill-behavior.fixture.ts',
      'worker/test/db/remember-fixture.ts',
      'worker/test/db/spreadsheet-fixture.ts',
      'worker/test/pdf-fixture.ts',
      'worker/test/spreadsheet-fixture.ts',
      'worker/test/spreadsheet-namespace-fixture.ts',
    ],
    sharedTriggerPaths: [
      'worker/src/run/pa-tools/retro-traces.ts',
      'worker/src/control/mailbox-arrivals.ts',
      'worker/src/control/ticket-thread-message-dispatch.ts',
      'worker/src/control/ticket-trigger-dispatch.ts',
      'worker/src/control/ticket-work-started-ack.ts',
      'worker/src/control/trigger-events.ts',
      'worker/src/control/trigger-run-admission.ts',
      'worker/src/control/trigger-scheduler.ts',
      'worker/src/control/trigger-webhook.ts',
      'worker/src/control/workflow-failure-dispatch.ts',
      'worker/src/run/browser-cloud/download.ts',
      'worker/src/run/context-management.ts',
      'worker/src/run/delegation/dispatch.ts',
      'worker/src/run/execute/deepwater-wake-admission.ts',
      'worker/src/run/execute/email-trigger-reply-confinement.ts',
      'worker/src/run/execute/exact-space-publication.ts',
      'worker/src/run/execute/local-inference-recipient.ts',
      'worker/src/run/generic-worker-assignment.ts',
      'worker/src/run/mail-tool-dispatch.ts',
      'worker/src/run/orchestrate.ts',
      'worker/src/run/pa-tools/agent-messages.ts',
      'worker/src/run/pa-tools/conversation-search.ts',
      'worker/src/run/pa-tools/email-trigger-replies.ts',
      'worker/src/run/pa-tools/gmail-organise-tools.ts',
      'worker/src/run/pa-tools/mailbox-tools.ts',
      'worker/src/run/pa-tools/memory-tools.ts',
      'worker/src/run/pa-tools/message-delivery.ts',
      'worker/src/run/schedule-tools.ts',
      'worker/test/db/clients-email-smtp-fixture.ts',
      'worker/test/db/completion-commit-ack-fixture.ts',
      'worker/test/db/email-trigger-imap-fixture.ts',
      'worker/test/db/support/gmail-mailbox-fixture.ts',
      'worker/test/db/trigger-resource-fixture.ts',
    ],
    docsFixtures: [],
  },
  {
    id: 'db-boards',
    label: 'DB: Projects, Boards, Tickets, Sentry & DeepSignal',
    description:
      'Postgres suites for boards, board sources/research, projects, tickets/epics, Sentry, and DeepSignal.',
    requiresDb: true,
    ciShards: 2,
    concurrency: 1,
    timeout: 180_000,
    timeoutMs: 180_000,
    testPatterns: [
      'test/db/board-*.test.ts',
      'test/db/project-*.test.ts',
      'test/db/ticket-*.test.ts (excluding session/coding/local/host-output)',
      'test/db/support-triage.test.ts',
      'test/db/support-triage-*.test.ts',
      'test/db/sentry-*.test.ts',
      'test/db/deepsignal-*.test.ts',
      'test/db/designer-*.test.ts',
      'test/board-source-*.test.ts',
      'test/pa-tools-ticket-*.test.ts',
      'test/helper-list-tools-db.test.ts',
      'test/team-week-tool-db.test.ts',
    ],
    ownedPaths: [
      'worker/src/control/board-*.ts',
      'worker/src/control/deepsignal-insight.ts',
      'worker/src/control/private-ticket-work-admission.ts',
      'worker/src/control/sentry-*.ts',
      'worker/src/control/support-triage.ts',
      'worker/src/control/task-embed*.ts',
      'worker/src/control/ticket-*.ts',
      'worker/src/run/board-research-*.ts',
      'worker/src/run/project-operator-admission.ts',
      'worker/src/run/ticket-*.ts',
      'worker/src/run/execute/board-*.ts',
      'worker/src/run/execute/operator-withheld-tools.ts',
      'worker/src/run/execute/sentry-triage-scope.ts',
      'worker/src/run/execute/support-triage-scope.ts',
      'worker/src/run/execute/ticket-*.ts',
      'worker/src/run/pa-tools/agent-design-discovery.ts',
      'worker/src/run/pa-tools/board-research-ready.ts',
      'worker/src/run/pa-tools/private-ticket-authority.ts',
      'worker/src/run/pa-tools/project-*.ts',
      'worker/src/run/pa-tools/provisioning-operator-trigger.ts',
      'worker/src/run/pa-tools/provisioning-ticket-trigger.ts',
      'worker/src/run/pa-tools/support-report.ts',
      'worker/src/run/pa-tools/team-week-read.ts',
      'worker/src/run/pa-tools/ticket*.ts',
      'worker/test/db/board-research-fixture.ts',
      'worker/test/db/designer-team-fixture.ts',
      'worker/test/db/private-ticket-home-fixture.ts',
      'worker/test/db/project-operator-fixture.ts',
      'worker/test/db/project-operator-uoa-fixture.ts',
      'worker/test/db/sentry-webhook-fixture.ts',
      'worker/test/db/ticket-delivery-locks.ts',
      'worker/test/db/ticket-trigger-dispatch-fixture.ts',
      'worker/test/db/ticket-work-blocked-idle-cases.ts',
      'worker/test/db/ticket-work-blocked-idle-ci-cases.ts',
      'worker/test/db/ticket-work-import-peer-recovery-cases.ts',
      'worker/test/db/ticket-work-setup-fixture.ts',
    ],
    sharedTriggerPaths: [
      'worker/src/control/project-autonomous-drive.ts',
      'worker/src/run/execute/local-inference-dispatch-error.ts',
      'worker/src/run/delegation/dispatch.ts',
      'worker/src/run/execute/project-lead-facts.ts',
      'worker/src/run/generic-worker-assignment.ts',
      'worker/src/run/platform-skill-tools.ts',
      'worker/test/db/platform-skill-behavior-loop.fixture.ts',
      'worker/test/db/platform-skill-behavior.fixture.ts',
      'api/src/services/approvals.ts',
      'api/src/services/run-continuation.ts',
      'api/src/services/runs.ts',
      'api/test/agent-card-waiting-fixture.ts',
      'api/test/comms-fixture.ts',
      'api/test/comms-meta-fixture.ts',
      'api/test/support-triage-fixture.ts',
      'worker/src/control/agent-reminder-fire.ts',
      'worker/src/control/internal-event-hooks.ts',
      'worker/src/control/scheduled-message.ts',
      'worker/src/control/standalone-verification-sweep.ts',
      'worker/src/control/trigger-health.ts',
      'worker/src/control/trigger-origin.ts',
      'worker/src/control/trigger-retry-dispatch.ts',
      'worker/src/control/trigger-webhook.ts',
      'worker/src/control/triggers.ts',
      'worker/src/run/channel-scope.test-support.ts',
      'worker/src/run/deepcrm-toolset.ts',
      'worker/src/run/deepcrm.test-support.ts',
      'worker/src/run/deepwater-handoff-guard.ts',
      'worker/src/run/execute/agent-todo-disclosure.ts',
      'worker/src/run/execute/checkpoint.ts',
      'worker/src/run/execute/clients-reply-setup.ts',
      'worker/src/run/execute/delegated-run-scopes.ts',
      'worker/src/run/execute/global-agent-catalogue.ts',
      'worker/src/run/execute/internal-event-run-setup.ts',
      'worker/src/run/execute/private-agent-placement.ts',
      'worker/src/run/execute/root-tool-admission.ts',
      'worker/src/run/execute/trigger-words.ts',
      'worker/src/run/forgejo-deployment-ancestry.ts',
      'worker/src/run/mcp-toolset.ts',
      'worker/src/run/pa-tools/agent-config.ts',
      'worker/src/run/pa-tools/agent-conversation-move.ts',
      'worker/src/run/pa-tools/agent-conversation-send.ts',
      'worker/src/run/pa-tools/agent-lifecycle.ts',
      'worker/src/run/pa-tools/agent-placement.ts',
      'worker/src/run/pa-tools/calendar-tools.ts',
      'worker/src/run/pa-tools/cards.ts',
      'worker/src/run/pa-tools/channels.ts',
      'worker/src/run/pa-tools/conversation-search.ts',
      'worker/src/run/pa-tools/event-result-tool.ts',
      'worker/src/run/pa-tools/kb-comments.ts',
      'worker/src/run/pa-tools/knowledge-compose.ts',
      'worker/src/run/pa-tools/knowledge-document-io.ts',
      'worker/src/run/pa-tools/knowledge-edit.ts',
      'worker/src/run/pa-tools/knowledge-page-gate.ts',
      'worker/src/run/pa-tools/knowledge-provider.ts',
      'worker/src/run/pa-tools/knowledge.ts',
      'worker/src/run/pa-tools/message-delivery.ts',
      'worker/src/run/pa-tools/peer-delegation.ts',
      'worker/src/run/pa-tools/provisioning-structure.ts',
      'worker/src/run/pa-tools/provisioning.ts',
      'worker/src/run/pa-tools/publication-audience.ts',
      'worker/src/run/pa-tools/team-structure.ts',
      'worker/src/run/pa-tools/todos.ts',
      'worker/src/run/pa-tools/workflow-authoring.ts',
      'worker/test/db/deepcrm-authority-fixture.ts',
      'worker/test/db/deepcrm-fixture.ts',
      'worker/test/db/internal-event-fixture.ts',
      'worker/test/db/refused-wake.ts',
      'worker/test/db/ticket-steer-fixture.ts',
    ],
    docsFixtures: [],
  },
  {
    id: 'db-workflows',
    label: 'DB: Workflows, Triggers, Schedules, Task Sets, Goals & Todos',
    description:
      'Postgres suites for workflows, execution containers, triggers, schedules, task sets, goals, and todos.',
    requiresDb: true,
    ciShards: 2,
    concurrency: 1,
    timeout: 180_000,
    timeoutMs: 180_000,
    testPatterns: [
      'test/db/workflow-*.test.ts',
      'test/db/execution-*.test.ts',
      'test/db/trigger-*.test.ts',
      'test/db/scheduled-*.test.ts',
      'test/db/schedule-*.test.ts',
      'test/db/email-trigger-*.test.ts',
      'test/db/document-trigger*.test.ts',
      'test/db/internal-event-*.test.ts',
      'test/db/outcome-*.test.ts',
      'test/db/task-set-*.test.ts',
      'test/db/todo-*.test.ts',
      'test/db/goal-*.test.ts',
      'src/task-sets/*.test.ts',
      'src/run/pa-tools/*todo*.test.ts',
      'test/workflow-agent-task-target.test.ts',
    ],
    ownedPaths: [
      'worker/src/control/execution/',
      'worker/src/control/execution.ts',
      'worker/src/control/document-trigger-*.ts',
      'worker/src/control/email-trigger-arrival-matching.ts',
      'worker/src/control/internal-event-*.ts',
      'worker/src/control/scheduled-*.ts',
      'worker/src/control/task-set-mailbox.ts',
      'worker/src/control/trigger*.ts',
      'worker/src/control/workflow*.ts',
      'worker/src/repository-hooks/',
      'worker/src/run/outcome-jobs/',
      'worker/src/task-sets/',
      'worker/src/run/repository-computer.ts',
      'worker/src/run/schedule-*.ts',
      'worker/src/run/task-set-tools.ts',
      'worker/src/run/workflow-*.ts',
      'worker/src/run/workflows.ts',
      'worker/src/run/execute/agent-todo-*.ts',
      'worker/src/run/execute/document-trigger-admission.ts',
      'worker/src/run/execute/email-trigger-reply-confinement.ts',
      'worker/src/run/execute/explicit-goal-*.ts',
      'worker/src/run/execute/goal-loop-disposition.ts',
      'worker/src/run/execute/internal-event-run-setup.ts',
      'worker/src/run/execute/outcome-job-prompt.ts',
      'worker/src/run/execute/parent-workflow.ts',
      'worker/src/run/execute/scheduled-trigger-admission.ts',
      'worker/src/run/execute/todo-kickoff.ts',
      'worker/src/run/pa-tools/email-trigger-*.ts',
      'worker/src/run/pa-tools/event-result-tool.ts',
      'worker/src/run/pa-tools/own-trigger-scope.ts',
      'worker/src/run/pa-tools/provisioning-document-trigger.ts',
      'worker/src/run/pa-tools/repository-setup.ts',
      'worker/src/run/pa-tools/todo*.ts',
      'worker/src/run/pa-tools/workflow-*.ts',
      'worker/test/db/document-trigger-fixture.ts',
      'worker/test/db/trigger-dispatch-failure.ts',
      'worker/test/db/trigger-resource-fixture.ts',
      'api/test/fixtures/trigger-resource-api.ts',
      'worker/test/db/email-trigger-imap-fixture.ts',
      'worker/test/db/internal-event-fixture.ts',
      'worker/test/db/workflow-local-fixture.ts',
    ],
    sharedTriggerPaths: [
      'worker/src/run/delegation/chat-requester.ts',
      'worker/src/run/pa-tools/own-chat-turn.ts',
      'worker/src/run/work-receipts.ts',
      'api/src/services/workflow-run-controls.ts',
      'worker/src/control/untrusted-input.ts',
      'worker/src/run/channel-scope.test-support.ts',
      'worker/src/run/deepcrm.test-support.ts',
      'worker/src/run/dev-ticket-pull-request.ts',
      'worker/src/run/dev-ticket-writer.ts',
      'worker/src/run/mcp-toolset.ts',
      'worker/src/run/pa-tools/agent-lifecycle.ts',
      'worker/src/run/project-operator-admission.ts',
      'worker/src/control/agent-email/admitted-wake.ts',
      'worker/src/control/agent-email/authority.ts',
      'worker/src/control/agent-email/inbound.ts',
      'worker/src/control/agent-email/processing.ts',
      'worker/src/control/agent-run-start.ts',
      'worker/src/control/clients-reply-billing.ts',
      'worker/src/control/clients-reply-run.ts',
      'worker/src/control/comms-sync.ts',
      'worker/src/control/mailbox-actor-context.ts',
      'worker/src/control/mailbox-arrivals.ts',
      'worker/src/control/mailbox.ts',
      'worker/src/control/open-event-publisher.ts',
      'worker/src/control/project-operator.ts',
      'worker/src/control/ticket-thread-message-dispatch.ts',
      'worker/src/control/ticket-trigger-dispatch.ts',
      'worker/src/control/ticket-work-started-ack.ts',
      'worker/src/control/ticket-work.ts',
      'worker/src/run/delegation/budget.ts',
      'worker/src/run/delegation/completion.ts',
      'worker/src/run/delegation/dispatch.ts',
      'worker/src/run/delegation/reconcile.ts',
      'worker/src/run/delegation/return.ts',
      'worker/src/run/delegation/tools.ts',
      'worker/src/run/execute/agent-core-admission.ts',
      'worker/src/run/execute/agent-hours-answer.ts',
      'worker/src/run/execute/clients-reply-admission.ts',
      'worker/src/run/execute/conversation-arrivals.ts',
      'worker/src/run/execute/crash-checkpoint.ts',
      'worker/src/run/execute/email-run-admission.ts',
      'worker/src/run/execute/email-send-gate.ts',
      'worker/src/run/execute/email-trigger-reply-confinement.ts',
      'worker/src/run/execute/investigation-note.ts',
      'worker/src/run/execute/mail-arrival-admission.ts',
      'worker/src/run/execute/nested-event-publishers.ts',
      'worker/src/run/execute/project-operator-admission.ts',
      'worker/src/run/generic-worker-assignment.ts',
      'worker/src/run/mail-tool-dispatch.ts',
      'worker/src/run/pa-tools/agent-placement.ts',
      'worker/src/run/pa-tools/agent-trigger-provisioning.ts',
      'worker/src/run/pa-tools/gmail-tools.ts',
      'worker/src/run/pa-tools/knowledge-email-reply-scope.ts',
      'worker/src/run/pa-tools/knowledge-page-gate.ts',
      'worker/src/run/pa-tools/knowledge-provider.ts',
      'worker/src/run/pa-tools/knowledge.ts',
      'worker/src/run/pa-tools/project-operator.ts',
      'worker/src/run/pa-tools/provisioning.ts',
      'worker/test/db/clients-email-smtp-fixture.ts',
      'worker/test/db/deepcrm-authority-fixture.ts',
      'worker/test/db/deepcrm-fixture.ts',
      'worker/test/db/dev-verified-host.ts',
      'worker/test/db/mailbox-serialization-fixture.ts',
      'worker/test/db/project-operator-fixture.ts',
      'worker/test/db/published-schedule-event.ts',
      'worker/test/db/refused-wake.ts',
      'worker/test/db/sentry-webhook-fixture.ts',
      'worker/test/db/specialist-fixture.ts',
      'worker/test/db/support/comms-arrival-fixture.ts',
      'worker/test/db/workflow-unit-publication.ts',
    ],
    docsFixtures: [],
  },
  {
    id: 'db-sessions',
    label: 'DB: Executors, Coding Sessions, Local Inference, Browser & Kelpie',
    description:
      'Postgres suites for executors, coding sessions, local/personal inference, browser/Kelpie, and connections.',
    requiresDb: true,
    ciShards: 2,
    concurrency: 1,
    timeout: 180_000,
    timeoutMs: 180_000,
    testPatterns: [
      'test/db/builderella-*.test.ts',
      'test/db/dev-*.test.ts',
      'test/db/repository-feedback-routing.test.ts',
      'test/db/repository-feedback-watch.test.ts',
      'test/db/executor-*.test.ts',
      'test/db/browser-*.test.ts',
      'test/db/kelpie-*.test.ts',
      'test/db/local-inference-*.test.ts',
      'test/db/local-review-*.test.ts',
      'test/db/local-usage-*.test.ts',
      'test/db/local-personal-*.test.ts',
      'test/db/personal-inference-*.test.ts',
      'test/db/standing-policy-*.test.ts',
      'test/db/ticket-work-session-*.test.ts',
      'test/db/ticket-work-coding-tools.test.ts',
      'test/db/ticket-work-local-*.test.ts',
      'test/account-connections.test.ts',
      'test/agent-protected-access-tools.test.ts',
      'test/executor-command-cancellation.test.ts',
      'test/kelpie-image-resume-db.test.ts',
      'test/xero-first-party-recovery.test.ts',
    ],
    ownedPaths: [
      'worker/src/local-inference-channel-client.ts',
      'worker/src/control/executor-*.ts',
      'worker/src/control/folder-sync-sweeps.ts',
      'worker/src/control/ticket-*.ts',
      'worker/src/run/browser-cloud/',
      'worker/src/run/builtin-handlers/',
      'worker/src/run/browser-*.ts',
      'worker/src/run/coding-session-*.ts',
      'worker/src/control/dev-thread-*.ts',
      'worker/src/control/repository-feedback*.ts',
      'worker/src/run/repository-feedback*.ts',
      'worker/test/db/repository-feedback-host-fixture.ts',
      'worker/test/db/repository-feedback-retired-ci.ts',
      'worker/test/db/repository-feedback-routing-fixture.ts',
      'worker/src/run/dev-*.ts',
      'worker/src/run/executor-*.ts',
      'worker/src/run/file-tool-dispatch.ts',
      'worker/src/run/kelpie-*.ts',
      'worker/src/run/local-inference-run-recovery.ts',
      'worker/src/run/local-program-catalog.ts',
      'worker/src/run/local-ticket-coding-sessions.ts',
      'worker/src/run/mcp-*.ts',
      'worker/src/run/retained-import-tools.ts',
      'worker/src/run/sandboxed-tool-dispatch.ts',
      'worker/src/run/t3-catalog-tools.ts',
      'worker/src/run/ticket-*.ts',
      'worker/src/run/execute/browser-grant-gate.ts',
      'worker/src/run/execute/executor-*.ts',
      'worker/src/run/execute/kelpie-suspend.ts',
      'worker/src/run/execute/local-cli-engine.ts',
      'worker/src/run/execute/local-inference-*.ts',
      'worker/src/run/execute/personal-inference-*.ts',
      'worker/src/run/execute/personal-preference-recall.ts',
      'worker/src/run/execute/private-builtin-choice.ts',
      'worker/src/run/execute/ticket-*.ts',
      'worker/src/run/pa-tools/account-connections.ts',
      'worker/src/run/pa-tools/executor*.ts',
      'worker/src/run/pa-tools/retained-import.ts',
      'worker/test/db/dev-t3-project-setup-checks.ts',
      'worker/test/db/dev-t3-readiness-access.ts',
      'worker/test/db/dev-t3-readiness-budget.ts',
      'worker/test/db/dev-t3-readiness-checks.ts',
      'worker/test/db/dev-ticket-trigger-coverage.ts',
      'worker/test/db/executor-lane-fixture.ts',
      'worker/test/db/private-ticket-home-fixture.ts',
      'worker/test/db/ticket-work-machines-fixture.ts',
      'worker/test/fixtures/dev-thread-discovery.ts',
    ],
    sharedTriggerPaths: [
      'worker/src/run/pa-tools/memory-read.ts',
      'worker/src/run/execute/session-corrections.ts',
      'worker/src/run/message-redaction.ts',
      'worker/src/run/pa-tools/ticket-evals.ts',
      'worker/test/db/ticket-work-setup-fixture.ts',
      'admin/e2e/secure-entry/',
      'api/src/routes/board-sources/connection-persist.ts',
      'api/src/services/agent-local-memories.ts',
      'api/src/services/local-inference-attempt-control.ts',
      'api/src/services/message-embedding.ts',
      'api/test/fixtures/personal-inference-admission.ts',
      'executor/src/',
      'executor/test/',
      'worker/src/control/agent-reminder-fire.ts',
      'worker/src/control/board-source-sync.ts',
      'worker/src/control/build-revision-wake.ts',
      'worker/src/control/clients-reply-run.ts',
      'worker/src/control/comms-meta-webhook.ts',
      'worker/src/control/dev-ticket-reconcile.ts',
      'worker/src/control/message-embed.ts',
      'worker/src/control/message-embedding-backfill.ts',
      'worker/src/control/message-embedding-sweep.ts',
      'worker/src/run/context-management.ts',
      'worker/src/run/delegation/return.ts',
      'worker/src/run/execute/agent-core-admission.ts',
      'worker/src/run/execute/checkpoint.ts',
      'worker/src/run/execute/crash-checkpoint.ts',
      'worker/src/run/execute/investigation-note.ts',
      'worker/src/run/execute/operator-withheld-tools.ts',
      'worker/src/run/execute/root-technical-admission.ts',
      'worker/src/run/execute/root-tool-admission.ts',
      'worker/src/run/execute/sub-agent-authorization.ts',
      'worker/src/run/execute/supervised-run-confinement.ts',
      'worker/src/run/follow-up-review.ts',
      'worker/src/run/generic-worker-result.ts',
      'worker/src/run/inline-worker-policy.ts',
      'worker/src/run/mcp-toolset.ts',
      'worker/src/run/message-attachments.ts',
      'worker/src/run/pa-tools/access.ts',
      'worker/src/run/pa-tools/agent-card-post.ts',
      'worker/src/run/pa-tools/agent-config.ts',
      'worker/src/run/pa-tools/agent-messages.ts',
      'worker/src/run/pa-tools/comment-passage.ts',
      'worker/src/run/pa-tools/memory-tools.ts',
      'worker/src/run/pa-tools/peer-delegation.ts',
      'worker/src/run/pa-tools/project-setup.ts',
      'worker/src/run/pa-tools/repeated-ask.ts',
      'worker/src/run/pa-tools/ticket-comments.ts',
      'worker/src/run/pa-tools/ticket-rule.ts',
      'worker/src/run/pa-tools/tickets.ts',
      'worker/test/db/clients-fixture.ts',
      'worker/test/db/comms-meta-fixture.ts',
      'worker/test/db/dev-*.ts',
      'worker/test/db/dev-verified-host.ts',
      'worker/test/db/newsletter-follow-up-fixture.ts',
      'worker/test/db/social-comment-fixture.ts',
      'worker/test/db/ticket-delivery-locks.ts',
      'worker/test/db/ticket-imported-identity.ts',
      'worker/test/db/ticket-launch-evidence.ts',
    ],
    docsFixtures: [],
  },
]

export const WORKER_COMPONENT_IDS = WORKER_COMPONENTS.map(component => component.id)
export const WORKER_UNIT_COMPONENT_IDS = WORKER_COMPONENTS.filter(c => !c.requiresDb).map(c => c.id)
export const WORKER_DB_COMPONENT_IDS = WORKER_COMPONENTS.filter(c => c.requiresDb).map(c => c.id)
const COMPONENT_BY_ID = new Map(WORKER_COMPONENTS.map(component => [component.id, component]))

export function workerShardsForComponent(componentId) {
  const component = COMPONENT_BY_ID.get(componentId)
  if (!component) {
    throw new Error(`Unknown worker component "${componentId}". Expected one of: ${WORKER_COMPONENT_IDS.join(', ')}`)
  }
  return component.ciShards
}

export const GLOBAL_WORKER_TRIGGER_PATHS = [
  'package.json',
  'pnpm-lock.yaml',
  'pnpm-workspace.yaml',
  'turbo.json',
  'tsconfig.json',
  'tsconfig.base.json',
  'eslint.config.js',
  '.env',
  'scripts/worker-components.mjs',
  'scripts/ci-tests.mjs',
  'scripts/ci-scope.mjs',
  'scripts/ci-package-scope.mjs',
  'scripts/turbo-scoped.mjs',
  'packages/',
  'executor/packages/',
  'executor/scripts/compile.mjs',
  'executor/tsconfig.base.json',
  'executor/pnpm-lock.yaml',
  'executor/packaging/session-engine/',
  'executor/patches/t3-session/',
  'executor/src/t3-session/requests/',
  'worker/package.json',
  'worker/tsconfig.json',
  'worker/tsconfig.build.json',
  'worker/tsconfig.typecheck.json',
  'worker/tsconfig.workspace-declarations.json',
  'worker/scripts/',
  'worker/test-harness/',
  'worker/src/at-rest-key-ring.ts',
  'worker/src/attachment-content.ts',
  'worker/src/checkpoint-admission.ts',
  'worker/src/context-policy.ts',
  'worker/src/index.ts',
  'worker/src/instrument.ts',
  'worker/src/legacy-card-answer.ts',
  'worker/src/lifecycle.ts',
  'worker/src/parked-card.ts',
  'worker/src/queue.ts',
  'worker/src/tool-groups.ts',
  'worker/src/worker-runtime-types.ts',
  'worker/src/worker-subscriptions-*.ts',
  'worker/src/worker-sweeps*.ts',
  'worker/src/control/trigger-run.ts',
  'worker/src/run/agentic-loop*.ts',
  'worker/src/run/approval-card.ts',
  'worker/src/run/at-rest-key-ring.fixture.ts',
  'worker/src/run/configured-authority.ts',
  'worker/src/run/delegated-identity.ts',
  'worker/src/run/error-classification.ts',
  'worker/src/run/execute.ts',
  'worker/src/run/file-service.ts',
  'worker/src/run/human-authority*.ts',
  'worker/src/run/inference*.ts',
  'worker/src/run/local-human-authority.fixture.ts',
  'worker/src/run/loop-*.ts',
  'worker/src/run/pa-tools.ts',
  'worker/src/run/pa-tools/access.ts',
  'worker/src/run/pa-tools/cards.ts',
  'worker/src/run/pa-tools/card-secrets.ts',
  'worker/src/run/pa-tools/people.ts',
  'worker/src/run/pa-tools/pointer-card.ts',
  'worker/src/run/pa-tools/tool-message-basis.ts',
  'worker/src/run/pa-tools/tool-output.ts',
  'worker/src/run/person-displays.ts',
  'worker/src/run/person-ui-language.ts',
  'worker/src/run/run-authority.fixture.ts',
  'worker/src/run/run-budget.ts',
  'worker/src/run/run-live-authority.ts',
  'worker/src/run/thread-serialization.ts',
  'worker/src/run/tool-argument-coercion.ts',
  'worker/src/run/tool-batch.ts',
  'worker/src/run/tool-call-guard.ts',
  'worker/src/run/tool-catalog-adapter.ts',
  'worker/src/run/tool-dispatch.ts',
  'worker/src/run/tool-execution-errors.ts',
  'worker/src/run/tool-http.ts',
  'worker/src/run/tool-image-attachments.ts',
  'worker/src/run/tool-images.ts',
  'worker/src/run/tool-loop-detection.ts',
  'worker/src/run/tool-mcp.ts',
  'worker/src/run/tool-original-output.ts',
  'worker/src/run/tool-policy.ts',
  'worker/src/run/tool-types.ts',
  'worker/src/run/tool-util.ts',
  'worker/src/run/tools.ts',
  'worker/src/run/uoa-human-authority.fixture.ts',
  'worker/src/run/execute/access-suspend.ts',
  'worker/src/run/execute/agent-message.ts',
  'worker/src/run/execute/approval-suspend.ts',
  'worker/src/run/execute/approver.ts',
  'worker/src/run/execute/auto-review.ts',
  'worker/src/run/execute/builtin-runtime-context.ts',
  'worker/src/run/execute/cancel-stop.ts',
  'worker/src/run/execute/card-preview.ts',
  'worker/src/run/execute/card-suspend.ts',
  'worker/src/run/execute/catalog-dispatch.ts',
  'worker/src/run/execute/claimed-run-execution.ts',
  'worker/src/run/execute/completion*.ts',
  'worker/src/run/execute/confined-run-toolsets.ts',
  'worker/src/run/execute/context-*.ts',
  'worker/src/run/execute/continuation*.ts',
  'worker/src/run/execute/disclosure-*.ts',
  'worker/src/run/execute/failure.ts',
  'worker/src/run/execute/inherited-context-evidence.ts',
  'worker/src/run/execute/lifecycle.ts',
  'worker/src/run/execute/memory*.ts',
  'worker/src/run/execute/policy.ts',
  'worker/src/run/execute/private-conversation-*.ts',
  'worker/src/run/execute/prompt*.ts',
  'worker/src/run/execute/provenanced-provider-input.ts',
  'worker/src/run/execute/queued-run-admission.ts',
  'worker/src/run/execute/realtime.ts',
  'worker/src/run/execute/reply-*.ts',
  'worker/src/run/execute/requester-authority.ts',
  'worker/src/run/execute/run-*.ts',
  'worker/src/run/execute/scopes.ts',
  'worker/src/run/execute/stream-redaction.ts',
  'worker/src/run/execute/structural-gates.ts',
  'worker/src/run/execute/terminal-cleanup.ts',
  'worker/src/run/execute/thinking-recorder.ts',
  'worker/src/run/execute/thread-token.ts',
  'worker/src/run/execute/tool-*.ts',
  'worker/src/run/execute/types.ts',
  'worker/src/run/execute/utility-model.ts',
  'worker/src/run/execute/working-marker.ts',
]

export const DB_WORKER_TRIGGER_PATHS = [
  'api/prisma/',
  'deploy-incompatible-migrations.json',
  'worker/src/control/ticket-thread-message-dispatch.ts',
  'worker/src/control/ticket-trigger-dispatch.ts',
  'worker/src/control/ticket-work-started-ack.ts',
  'worker/test/checkpoint-search-evidence.fixture.ts',
  'worker/test/db/agent-handoff-fixture.ts',
  'worker/test/db/one-on-one-run-fixture.ts',
  'worker/test/db/room-run-harness.ts',
  'worker/test/db/support.ts',
  'worker/test/db/ticket-work-fixture.ts',
  'worker/test/db/uoa-worker-authority-fixture.ts',
]

function matchesPattern(filePath, pattern) {
  if (pattern.endsWith('/')) return filePath.startsWith(pattern)
  if (pattern.includes('*')) return posix.matchesGlob(filePath, pattern)
  return filePath === pattern
}

function isGlobalTrigger(filePath) {
  return GLOBAL_WORKER_TRIGGER_PATHS.some(pattern => matchesPattern(filePath, pattern))
}

function isDbWideTrigger(filePath) {
  return DB_WORKER_TRIGGER_PATHS.some(pattern => matchesPattern(filePath, pattern))
}

export function classifyWorkerTestFile(relPath) {
  const rel = normalizeWorkerTestPath(relPath)
  if ((!rel.startsWith('src/') && !rel.startsWith('test/')) || !rel.endsWith('.test.ts')) {
    throw new Error(`Expected a worker test path under src/**/*.test.ts or test/**/*.test.ts, received "${relPath}"`)
  }
  const base = basename(rel, '.test.ts')
  const matched = []
  for (const component of WORKER_COMPONENTS) {
    if (matchesTestForComponent(component.id, rel, base)) matched.push(component.id)
  }
  if (matched.length === 0) {
    throw new Error(`Worker test file "${rel}" did not match any component`)
  }
  if (matched.length > 1) {
    throw new Error(`Worker test file "${rel}" matched multiple components: ${matched.join(', ')}`)
  }
  return matched[0]
}

export function walkWorkerTestFiles(workerDir = DEFAULT_WORKER_DIR) {
  const resolvedWorkerDir = resolve(workerDir)
  const files = []
  const visit = currentDir => {
    for (const entry of readdirSync(currentDir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (!SKIP_WALK_DIRS.has(entry.name)) visit(resolve(currentDir, entry.name))
      } else if (entry.isFile() && entry.name.endsWith('.test.ts')) {
        files.push(normalizeWorkerTestPath(relative(resolvedWorkerDir, resolve(currentDir, entry.name))))
      }
    }
  }
  for (const rootName of ['src', 'test']) {
    const rootDir = resolve(resolvedWorkerDir, rootName)
    if (existsSync(rootDir)) visit(rootDir)
  }
  return files.sort()
}

export function listWorkerComponentTestFiles(componentId, workerDir = DEFAULT_WORKER_DIR) {
  if (!COMPONENT_BY_ID.has(componentId)) {
    throw new Error(`Unknown worker component "${componentId}". Expected one of: ${WORKER_COMPONENT_IDS.join(', ')}`)
  }
  return walkWorkerTestFiles(workerDir).filter(rel => classifyWorkerTestFile(rel) === componentId)
}

export function resolveAffectedWorkerComponents(changedFiles) {
  if (!Array.isArray(changedFiles)) {
    throw new TypeError('changedFiles must be an array of repository-relative file paths')
  }
  if (changedFiles.length === 0) return []

  const affected = new Set()
  for (const rawFile of changedFiles) {
    const filePath = normalizeRepoPath(rawFile)
    if (!filePath) continue

    if ((filePath.startsWith('worker/src/') || filePath.startsWith('worker/test/')) && filePath.endsWith('.test.ts')) {
      try {
        affected.add(classifyWorkerTestFile(filePath))
      } catch {
        // Unknown or unmapped test paths fail safely by running all worker components.
        return [...WORKER_COMPONENT_IDS]
      }
      continue
    }

    if (isGlobalTrigger(filePath)) {
      return [...WORKER_COMPONENT_IDS]
    }

    let matchedAnyComponent = false
    if (isDbWideTrigger(filePath)) {
      for (const id of WORKER_DB_COMPONENT_IDS) affected.add(id)
      matchedAnyComponent = true
    }

    for (const component of WORKER_COMPONENTS) {
      const hit = component.ownedPaths.some(pattern => matchesPattern(filePath, pattern))
        || component.sharedTriggerPaths.some(pattern => matchesPattern(filePath, pattern))
        || component.docsFixtures.some(pattern => matchesPattern(filePath, pattern))
      if (hit) {
        affected.add(component.id)
        matchedAnyComponent = true
      }
    }

    if (!matchedAnyComponent && filePath.startsWith('worker/')) {
      // Any uncategorized file inside worker/ fails safely by running every component.
      return [...WORKER_COMPONENT_IDS]
    }
  }

  return WORKER_COMPONENT_IDS.filter(id => affected.has(id))
}

export function verifyWorkerComponentsPartition(workerDir = DEFAULT_WORKER_DIR) {
  const testRoot = resolve(workerDir, 'test')
  if (!existsSync(testRoot)) {
    return {
      skipped: true,
      reason: 'worker/test directory not found; skipping partition check.',
      totalTests: 0,
      counts: Object.fromEntries(WORKER_COMPONENT_IDS.map(id => [id, 0])),
    }
  }

  const testFiles = walkWorkerTestFiles(workerDir)
  const counts = Object.fromEntries(WORKER_COMPONENT_IDS.map(id => [id, 0]))
  const errors = []

  for (const rel of testFiles) {
    try {
      const id = classifyWorkerTestFile(rel)
      counts[id] += 1
    } catch (error) {
      errors.push(error instanceof Error ? error.message : String(error))
    }
  }

  for (const id of WORKER_COMPONENT_IDS) {
    if (counts[id] === 0) {
      errors.push(`Worker component "${id}" has 0 assigned test files`)
    }
  }

  if (errors.length > 0) {
    throw new Error(`Worker component partition verification failed:\n${errors.join('\n')}`)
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
  let workerDir = DEFAULT_WORKER_DIR

  for (let index = 0; index < args.length; index += 1) {
    const token = args[index]
    if (token === '--check') {
      check = true
    } else if (token === '--json') {
      json = true
    } else if (token.startsWith('--worker-dir=')) {
      workerDir = resolve(token.slice('--worker-dir='.length))
    } else if (token === '--worker-dir') {
      index += 1
      if (index >= args.length) throw new Error('--worker-dir requires a directory path')
      workerDir = resolve(args[index])
    } else {
      console.error('Usage: node scripts/worker-components.mjs [--check] [--json] [--worker-dir <dir>]')
      process.exitCode = 2
      return
    }
  }

  if (!check && !json && args.length > 0) {
    console.error('Usage: node scripts/worker-components.mjs [--check] [--json] [--worker-dir <dir>]')
    process.exitCode = 2
    return
  }

  const result = verifyWorkerComponentsPartition(workerDir)
  if (json) {
    console.log(JSON.stringify(result, null, 2))
    return
  }
  if (result.skipped) {
    console.log(`worker-components: ${result.reason}`)
    return
  }

  const summary = WORKER_COMPONENT_IDS.map(id => `${id}=${result.counts[id]}`).join(', ')
  console.log(`worker-components: verified ${result.totalTests} test file(s) across 8 components (${summary})`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    main(process.argv.slice(2))
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  }
}
