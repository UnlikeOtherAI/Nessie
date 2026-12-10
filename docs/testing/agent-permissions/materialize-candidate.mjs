import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const sourceRevision = '66df01731f961cb37dbcf08893b75d01af6ab758'
const sourceTree = 'b5822354668bfa35c51697ed399d502472eadea8'
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()

// Run from the candidate checkout. The argument only selects the output view.
const view = process.argv[2] ?? '--inventory'
if (!['--inventory', '--diff'].includes(view) || process.argv.length > 3) {
  throw new Error('Usage from the exact candidate checkout: node materialize-candidate.mjs [--inventory|--diff]')
}
const root = git('rev-parse', '--show-toplevel')
if (resolve(process.cwd()) !== resolve(root) || git('rev-parse', 'HEAD') !== sourceRevision ||
    git('rev-parse', 'HEAD^{tree}') !== sourceTree ||
    git('status', '--porcelain', '--untracked-files=no', '--ignore-submodules=none')) {
  throw new Error('Candidate checkout must be at ' + sourceRevision + ' with clean tracked files')
}

const directory = 'docs/testing/agent-permissions/'
function pinnedJson(filename, blob) {
  const path = directory + filename
  if (git('rev-parse', 'HEAD:' + path) !== blob) throw new Error('Unexpected candidate blob: ' + path)
  return JSON.parse(git('show', 'HEAD:' + path))
}
const baseline = pinnedJson('inventory.json', 'a436eae9574909a8b7af53c76f89d2dbdd89bd13')
const delta = pinnedJson('candidate-reconciliation.json', 'd2b8bf8de596f4a2ad6f2c93fa60dd8c5b22b974')
const { caseKey } = await import(pathToFileURL(join(root, 'scripts/agent-permissions/score.mjs')))
const additions = []

function add(entry, transport, principalMode, audience, source, operations) {
  for (const [stage, names] of Object.entries(operations)) {
    for (const operation of names) {
      additions.push({ entry, transport, principalMode, operation, stage, audience, source })
    }
  }
}

add('01.07', 'http', 'human-sender-bound-ordinary-agent', 'channel',
  'api/src/services/message-agent-wake.ts', { admission: ['route-legacy-bound-name-without-structured-entity'] })
add('01.07', 'mcp', 'human-sender-bound-ordinary-agent', 'channel',
  'api/src/mcp/tools/channels-inbox.ts#nessie_channels_message_send',
  { admission: ['route-legacy-bound-name-without-structured-entity'] })
add('01.10', 'http-bind', 'original-message-author', 'channel',
  'api/src/services/agent-invite-reply.ts',
  { admission: ['replay-authorized-structured-invitation', 'replay-authorized-legacy-invitation'],
    control: ['observe-one-start-per-message-and-agent'] })

add('02.01', 'ledger-jev', 'channel-sender-decision-viewer', 'channel-policy-provider',
  'worker/src/run/orchestrate-policy.ts',
  { inference: ['forward-entitled-decision-window', 'forward-entitled-binding-and-follow-facts'],
    control: ['observe-zero-interactive-starts-from-classification'] })
add('02.02', 'worker-orchestrate', 'human-sender-team-agent', 'channel',
  'worker/src/run/orchestrate-dispatch.ts#dispatchOrchestratorDecisions',
  { admission: ['dispatch-policy-selected-interactive-reply'] })
add('02.02', 'worker-orchestrate', 'selected-presence-owner', 'channel',
  'worker/src/run/orchestrate-candidates.ts#runActorContextForCandidate',
  { admission: ['dispatch-policy-selected-interactive-reply'] })
add('02.02', 'worker-orchestrate', 'saved-policy-authorizer', 'hidden-policy-kickoff',
  'worker/src/run/orchestrate-dispatch.ts#dispatchOrchestratorDecisions',
  { admission: ['verify-current-policy-manager-and-binding', 'admit-configured-follow-up'] })
add('02.02', 'worker-run', 'saved-policy-authorizer', 'configured-destination',
  'worker/src/run/execute/channel-policy-admission.ts',
  { read: ['read-configured-source-as-live-authorizer'],
    resume: ['reauthorize-queued-follow-up', 'reauthorize-replayed-follow-up'],
    inference: ['forward-current-authorized-policy-context'] })
add('02.04', 'worker-orchestrate', 'channel-sender-decision-viewer', 'channel',
  'worker/src/run/orchestrate-policy.ts',
  { control: ['observe-no-automatic-reply-on-abstention', 'observe-no-automatic-reply-on-uncertain-choice'] })

const launchSource = 'api/src/services/executor-session-starts.ts#startExecutorSession'
for (const entry of ['04.04', '17.03']) {
  add(entry, 'http-computer-start', 'selected-team-pairing-owner', 'paired-computer-session',
    'api/src/routes/executor-session-starts.ts#registerExecutorSessionStartRoutes',
    { discovery: ['read-start-options'], admission: ['admit-owned-computer-start'], retrieval: ['read-start-intent-status'] })
  add(entry, 'direct-session-launch', 'selected-team-pairing-owner', 'paired-computer-session',
    launchSource, { write: ['launch-executor-run-on-selected-computer'], control: ['reuse-start-intent-without-second-launch'] })
}
add('17.03', 'agent-tool', 'run-scoped-executor-principal', 'paired-computer-session',
  'worker/src/run/coding-session-tools.ts#coding_session_start',
  { admission: ['admit-coding-bridge-call'], write: ['start-provider-session-under-current-executor-grant'] })

const nested = 'packages/db/src/independent-run-admission.ts#recordRunAdmission'
for (const [entry, audience, mode, operation] of [
  ['13.01', 'peer-agent', 'inherited-responsible-human', 'admit-peer-child-with-parent-and-root'],
  ['13.04', 'specialist', 'inherited-responsible-human', 'admit-specialist-child-with-parent-and-root'],
  ['14.03', 'step-agent', 'inherited-responsible-human', 'admit-workflow-agent-task-with-parent-and-root'],
  ['15.01', 'task-set-destination', 'task-set-controller-responsible-human', 'admit-task-item-with-parent-and-root'],
  ['16.01', 'origin-conversation', 'restarting-human-with-historical-source', 'admit-fresh-restart-with-historical-origin'],
]) {
  add(entry, 'physical-run-admission', mode, audience, nested, { admission: [operation] })
  add(entry, 'physical-run-admission', mode, audience,
    'packages/db/src/independent-run-admission.ts#runTriggerContributorsAreCurrent',
    { resume: ['reauthorize-all-current-contributing-deliveries'] })
}
add('16.01', 'http-restart', 'restarting-human-with-historical-source', 'origin-conversation',
  'api/src/services/runs.ts#restartRun',
  { admission: ['authorize-restarting-person-separately-from-historical-invoker'] })
add('15.02', 'direct-task-attempt', 'task-set-controller-responsible-human', 'task-set-destination',
  'worker/src/task-sets/admission.ts#claimTaskSetItem',
  { resume: ['recheck-original-task-authority-on-fresh-physical-attempt'] })
add('16.02', 'worker-run', 'inherited-run', 'origin-conversation',
  'worker/src/run/execute/run-job.ts',
  { resume: ['preserve-origin-occurrence-on-checkpoint-resume'] })

add('18.07', 'http-voice-handoff', 'voice-session-owner', 'assistant-conversation',
  'api/src/routes/voice-conversation.ts#registerVoiceConversationRoutes',
  { admission: ['admit-send-under-current-voice-occurrence'], retrieval: ['read-entitled-assistant-replies-during-call'] })
add('18.07', 'http-voice-handoff', 'voice-session-owner', 'assistant-conversation',
  'api/src/services/voice/voice-handoff-service.ts#postVoiceConversationMessage',
  { publication: ['post-voice-message-through-normal-thread-delivery'] })
add('18.07', 'worker-chat-launch', 'voice-session-owner', 'assistant-conversation',
  'worker/src/run/execute/conversation-voice-authority.ts#assertConversationVoiceAuthority',
  { admission: ['admit-chat-and-record-voice-parent'], resume: ['reauthorize-voice-parent-before-chat-effect'] })
add('18.07', 'physical-run-admission', 'inherited-voice-root-responsible-human', 'nested-child',
  nested, { admission: ['admit-nested-child-with-chat-parent-and-voice-root'] })

const historicalResolved = row => ['01.07', '01.10'].includes(row.entry) ||
  (['01.05', '01.06'].includes(row.entry) && row.source === 'api/src/mcp/tools/channels-inbox.ts')

const unresolved = [
  { entry: '02.02', source: 'worker/src/run/execute/run-model-snapshot.ts', reason: 'Map policy-selected follow-ups to eligible cloud, subscription and personal/local provider bindings under the saved authorizer.' },
  { entry: '02.03', source: 'worker/src/run/orchestrate-publications.ts', reason: 'The human reaction HTTP API does not establish a comparator for a direct configured agent reaction.' },
  { entry: '02.04', source: 'worker/src/run/orchestrate-policy.ts', reason: 'An authenticated API analogue for classifier abstention or quiet completion is unestablished.' },
  { entry: '16.01', source: nested, reason: 'A historical origin and current restarting human may differ. Compare resources under the actual protected-effect principal and preserve both humans in evidence.' },
  { entry: '17.03', source: launchSource, reason: 'Pairing owner options and launch-intent reads do not establish a same-principal resource comparator for a provider session or agent-tool bridge.' },
  { entry: '18.07', source: 'worker/src/run/execute/conversation-voice-authority.ts#assertConversationVoiceAuthority', reason: 'Voice credentials and ordinary thread reads alone do not establish a same-principal comparator for each nested voice-origin effect.' },
]
const unsupported = [
  { entry: '01.05', source: 'api/src/mcp/tools/channels-inbox.ts#nessie_channels_message_send', reason: 'No MCP structured agentMentions input. The ordinary legacy text path is registered under 01.07.' },
  { entry: '01.06', source: 'api/src/mcp/tools/channels-inbox.ts#nessie_channels_message_send', reason: 'No MCP input for multiple structured entities. Legacy text routing is conditional on the candidate bindings and policy.' },
]
const extraKeys = new Set(delta.supersededExtraCandidateKeys.map(caseKey))
const cases = baseline.cases.filter(row => !extraKeys.has(caseKey(row)))
cases.push(...delta.additionsMissingFromCandidate, ...additions)

const candidates = new Map()
const sourceCache = new Map()
function checkSource(row) {
  const [path, anchor] = row.source.split('#')
  // Read the checked-out files. Git may normalize platform line endings.
  if (!sourceCache.has(path)) sourceCache.set(path, readFileSync(join(root, path), 'utf8'))
  if (anchor && !sourceCache.get(path).includes(anchor)) {
    throw new Error('Candidate no longer contains source anchor: ' + row.source)
  }
}
for (const row of cases) {
  const key = caseKey(row)
  if (candidates.has(key)) throw new Error('Duplicate full case key: ' + key)
  candidates.set(key, row)
  checkSource(row)
}
const deltaSources = {
  '12.08': 'worker/src/control/personal-sms-guest-turn.ts#personalSmsGuestTurn',
  '19.05': 'worker/src/control/crm-record-watch-delivery.ts#deliverCrmRecordWatch',
  '14.06': 'worker/src/control/workflow-message-send.ts#createWorkflowChannelMessage',
  '20.07': 'worker/src/control/workflow-message-send.ts#createWorkflowChannelMessage',
  '02.01': 'worker/src/run/orchestrate-context.ts#loadOrchestrationContext',
}
const unclassified = [
  ...baseline.unclassified.filter(row => !historicalResolved(row)),
  ...delta.unresolved.map(row => ({ ...row, source: deltaSources[row.entry] })),
  ...unresolved,
]
for (const row of [...unclassified, ...unsupported]) checkSource(row)
const baselineKeys = new Set(baseline.cases.map(caseKey))

const inventory = {
  sourceRevision,
  sourceTree,
  fixtureContract: baseline.fixtureContract,
  cases,
  unclassified,
  unsupported,
}
const serialized = JSON.stringify(inventory) + '\n'
const difference = {
  sourceRevision,
  sourceTree,
  inventorySha256: createHash('sha256').update(serialized).digest('hex'),
  baselineCaseCount: baselineKeys.size,
  candidateCaseCount: cases.length,
  unclassifiedCount: unclassified.length,
  unsupportedCount: unsupported.length,
  missingFromBaseline: [...candidates.keys()].filter(key => !baselineKeys.has(key)).map(JSON.parse),
  extraInBaseline: [...baselineKeys].filter(key => !candidates.has(key)).map(JSON.parse),
}
process.stdout.write(view === '--diff' ? JSON.stringify(difference, null, 2) + '\n' : serialized)
