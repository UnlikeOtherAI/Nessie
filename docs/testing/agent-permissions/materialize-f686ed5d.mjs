import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

const revision = 'f686ed5ddea0d02221f4595f5551c07ff3d58832'
const tree = 'fe1f664407e922f2356651d765baf8cf931ceeb1'
const previousRevision = '87a889cdaad8b63c84581e80f3c5d493c47640d0'
const previousDigest = '6fafe9cfcf5ae4609e0f1c84b6282838def55f4f716e2df1a9b1d447e4f1c8f4'
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 })
const [priorPath, mode = '--inventory', ...extra] = process.argv.slice(2)
if (!priorPath || extra.length || !['--inventory', '--diff'].includes(mode)) {
  throw new Error('Usage: node materialize-f686ed5d.mjs PRIOR_INVENTORY [--inventory|--diff]')
}
if (git('rev-parse', revision + '^{tree}').trim() !== tree) throw new Error('Product tree differs from pin')

const priorBytes = readFileSync(priorPath)
if (hash(priorBytes) !== previousDigest) throw new Error('Previous inventory digest differs')
const prior = JSON.parse(priorBytes)
if (prior.sourceRevision !== previousRevision) throw new Error('Previous inventory revision differs')

const dimensions = ['entry', 'transport', 'principalMode', 'operation', 'stage', 'audience']
function caseKey(row) {
  const values = dimensions.map(key => row[key])
  if (values.some(value => typeof value !== 'string' || !value || value.trim() !== value)) {
    throw new Error('Invalid full case key')
  }
  return JSON.stringify(values)
}
const paths = new Set(git('ls-tree', '-r', '--name-only', revision).split(/\r?\n/))
const scripts = new Map()
function sourceCheck(source, checkAnchor = true) {
  const [path, anchor] = source.split('#')
  if (!paths.has(path)) throw new Error('Source is absent from the pinned revision: ' + path)
  if (anchor && checkAnchor) {
    if (!scripts.has(path)) scripts.set(path, git('show', revision + ':' + path))
    if (!scripts.get(path).includes(anchor)) throw new Error('Source anchor is absent: ' + source)
  }
}
const cases = new Map(prior.cases.map(row => [caseKey(row), row]))
if (cases.size !== 1238 || cases.size !== prior.cases.length) throw new Error('Unexpected prior key set')
const added = []
const reviewed = []
const oldToNew = []
const unsupported = [...prior.unsupported]
const closedPaths = new Set()

function add(entry, transport, principalMode, operation, stage, audience, source, owner, comparator) {
  const axes = { entry, transport, principalMode, operation, stage, audience }
  const key = caseKey(axes)
  if (cases.has(key)) throw new Error('Duplicate full key ' + key)
  const sources = Array.isArray(source) ? source : [source]
  sources.forEach(path => sourceCheck(path))
  const row = { ...axes, source: sources[0], boundarySources: sources, owner, comparator,
    qualification: 'source-defined; four independently observed arms required' }
  cases.set(key, row)
  added.push({ key: JSON.parse(key), source: sources[0], owner })
  return key
}
function replace(old, newKey, reason) {
  const key = JSON.stringify(old)
  if (!cases.delete(key) || closedPaths.has(key)) throw new Error('Missing or duplicate replacement ' + key)
  closedPaths.add(key)
  oldToNew.push({ old, current: JSON.parse(newKey), reason })
}

const chat = 'worker/src/run/orchestrate.ts#executeOrchestrateDecideJob'
const engagement = 'packages/runtime/src/orchestrator.ts#decideAgentEngagement'
const speechAccess = 'worker/src/run/execute/conversation-voice-authority.ts#assertChatRoomAccess'
const chatOwner = 'Conversation and paired chat API maintainers'
const chatComparator = 'Exercise the ordinary accepted route and the same effective human resource access. Distinguish scoped engagement from roster selection and actual agent tool execution.'
for (const transport of ['http', 'mcp']) {
  const current = add('01.07', transport, 'human-invoker', 'send-unstructured-text-to-permitted-engagement',
    'admission', 'channel', [chat, engagement, speechAccess], chatOwner, chatComparator)
  replace(['01.07', transport, 'human-sender-bound-ordinary-agent',
    'route-legacy-bound-name-without-structured-entity', 'admission', 'channel'],
  current, 'Unstructured names now follow scoped engagement. There is no deterministic raw-name dispatch.')
}
for (const transport of ['worker', 'mcp']) {
  add('01.07', transport, 'human-invoker', 'read-source-page', 'read', 'channel',
    [chat, engagement], chatOwner, chatComparator)
}
for (const [operation, source] of [
  ['suppress-ordinary-engagement-for-selected-people-only', engagement],
  ['hold-before-ordinary-engagement-when-local-team-access-is-withdrawn', speechAccess],
  ['hold-before-ordinary-engagement-when-current-hosted-authority-is-unavailable-or-denied', chat],
]) {
  add('01.07', 'worker', 'authenticated-chat-sender', operation, 'control', 'channel',
    source, chatOwner, 'Observe zero provider calls and zero agent starts for this ordinary engagement path. Configured policy is a separate branch.')
}
for (const [entry, transport, principal, audience] of [
  ['01.02', 'http', 'human-invoker', 'reply-thread'],
  ['01.06', 'worker', 'human-invoker', 'channel'],
  ['01.08', 'worker', 'another-owner-pa-presence', 'shared-channel'],
  ['16.05', 'worker-steer', 'inherited-run', 'origin-conversation'],
  ['18.02', 'http-voice-handoff', 'voice-session-owner', 'origin-conversation'],
]) {
  add(entry, transport, principal, 'read-source-page', 'read', audience, entry === '18.02' ? 'worker/src/run/execute/conversation-voice-authority.ts#assertConversationVoiceAuthority'
    : entry === '16.05' ? 'packages/db/src/thread-steering.ts' : chat, chatOwner,
  entry === '01.08' ? 'A selected visible presence does not transfer that owner’s resource authority. Positive same-principal authorizing route is unattested.' : chatComparator)
}
const invitation = 'api/src/services/agent-invite-reply.ts#enqueueInvitedAgentMentionReplay'
const noInvite = add('01.10', 'http-bind', 'original-message-author', 'withhold-invitation-replay-without-stored-structured-selection',
  'control', 'channel', [invitation, 'api/src/services/message-agent-mentions.ts#storedAgentMentionsOf'], chatOwner,
  'For an unstructured post, observe no agent invitation wake even if text resembles an agent name. Keep the bound structurally addressed control.')
replace(['01.10', 'http-bind', 'original-message-author', 'replay-authorized-legacy-invitation', 'admission', 'channel'],
  noInvite, 'Binding replay admits only stored ordinary-agent selections.')
unsupported.push(
  { entry: '01.07', source: engagement, status: 'removed-deterministic-addressing',
    reason: 'No raw agent name shortcut. Unstructured text can still reach scoped engagement.' },
  { entry: '01.10', source: invitation, status: 'removed-legacy-replay',
    reason: 'A text-only name without the stored agent selection does not authorize a replay.' },
)

const eventOwner = 'Open event, workflow and attribution maintainers'
const eventRoute = 'api/src/routes/trigger-intake.ts#registerTriggerIntakeRoutes'
const scopeKey = 'packages/db/src/public-event-occurrence.ts#publicEventOccurrenceKey'
const eventMigration = 'api/prisma/migrations/20261210224500_scoped_open_event_occurrence/migration.sql#stamp_open_event_publisher'
const dispatch = 'worker/src/control/trigger-events.ts#dispatchEventTriggers'
for (const [entry, audience] of [['07.01', 'configured-agent-destination'], ['07.02', 'workflow-installation']]) {
  for (const principal of ['local-org-admin-publisher', 'hosted-uoa-org-admin-publisher']) {
    add(entry, 'http-open-event-queue', principal, 'dedupe-within-original-publisher-team-event-type-and-caller-key',
      'admission', audience, [eventRoute, scopeKey, dispatch], eventOwner,
      'Send equal caller keys under the same scope and under separated publisher, team or type. Assert same-scope replay and independent distinct scoped deliveries.')
  }
  add(entry, 'http-open-event-queue', 'authenticated-publisher-and-configured-executor',
    'preserve-original-scope-for-retained-legacy-queue-occurrence', 'control', audience,
    [scopeKey, eventMigration], eventOwner,
    'A retained historical reservation must replay in its original scope. Historical bytes and original source attribution remain sealed.')
}
add('07.01', 'worker-run', 'configured-executor-with-retained-event-publisher',
  'recheck-original-publisher-again-before-root-worker-effect', 'resume', 'configured-agent-destination',
  'worker/src/run/execute/scheduled-trigger-admission.ts#revalidateUnattendedTriggerRunAdmission',
  eventOwner, 'The publisher and configured resource reader are independent. Withdraw only original publisher authority with valid reader entitlement.')
add('07.01', 'http-delivery-history', 'entitled-trigger-history-reader',
  'deliver-original-caller-key-without-internal-occurrence-encoding', 'retrieval', 'trigger-history',
  'api/src/services/trigger-shared.ts#mapTriggerDeliveryRecord', eventOwner,
  'Use the Trigger delivery history API in the selected team as the authorized and withheld history reader.')

const nested = 'worker/src/run/execute/nested-event-publishers.ts#prepareNestedEventPublishers'
for (const [entry, transport, audience, sink] of [
  ['13.01','nested-run-claim','peer-agent','worker/src/run/execute/ticket-question-claim.ts#claimRunJobExecution'],
  ['14.03','nested-workflow-agent-claim','step-agent','worker/src/run/execute/lifecycle.ts#claimRunForExecution'],
  ['08.04','folded-ticket-question-claim','ticket-thread','worker/src/run/execute/ticket-question-claim.ts#claimRunJobExecution'],
  ['15.01','direct-task-attempt-claim','task-set-destination','worker/src/task-sets/execute.ts#executeTaskSet'],
]) {
  add(entry, transport, 'child-with-retained-event-publisher', 'recheck-ordered-publisher-contributors-inside-claim',
    'resume', audience, [nested, sink], eventOwner,
    'Keep the child’s own scope fixed. Withdraw one retained publisher between preparation and claim, then observe the claim and downstream authorized resource effect separately.')
}
add('12.09', 'approval-resume', 'service-approving-manager', 'carry-exact-clients-service-binding-across-approved-continuation',
  'resume', 'clients-service-thread', ['packages/team-admin/src/run-resume-core.ts#resumeSuspendedRun',
    'packages/team-admin/src/clients-service-run-binding.ts#transferClientsServiceRunBinding'],
  'Clients service and approval maintainers',
  'Reapprove the same request and scope. An unrelated request, approval or new grant must not authorize the continuation.')
add('05.11', 'scheduler', 'agent-with-historical-human-authorizer', 'settle-reminder-after-original-local-team-membership-revocation',
  'control', 'origin-conversation', 'worker/src/control/agent-reminder-fire.ts#sweepDueAgentReminders',
  'Reminder authority maintainers', 'Read the settled reminder independently and observe no new kickoff or admitted run.')
const crm = 'worker/src/run/execute/crm-watch-run-admission.ts#revalidateCrmWatchRun'
for (const audience of ['canonical-private-owner-agent-dm', 'canonical-team-agent-user-dm']) {
  add('19.05', 'queued-worker-run', 'watch-user-bound-agent', 'revalidate-live-watch-revision-agent-binding-and-exact-room',
    'resume', audience, crm, 'CRM watch and DeepCRM maintainers',
    'Keep feed access and the receipt valid while withdrawing only the archived or rebound destination. Compare the same effective requester in the actual CRM tool separately.')
}
add('19.05', 'queued-worker-run', 'watch-user-bound-agent', 'withhold-agent-output-on-revoked-canonical-destination',
  'control', 'configured-agent-conversation', crm, 'CRM watch and DeepCRM maintainers',
  'Observe zero protected agent effect on destination loss. A private me-target notice is a separate output-only control.')

const call = 'api/src/realtime/user-event-delivery.ts#canReadUserEvent'
const callScope = 'api/src/realtime/delivery-entitlements.ts#canAccessCallInviteEvent'
for (const principal of ['current-call-invitee', 'current-call-initiator']) {
  add('20.03', 'user-realtime', principal, 'filter-live-call-invitation-update-by-current-room-and-team',
    'delivery', 'eligible-call-recipient', [call, callScope], 'Calls and realtime delivery maintainers',
    'Compare the authenticated open connection to an independently observed invite receipt and current audience. Replay after room/team withdrawal, and record zero agent starts.')
}
const affected = new Map([
  ['01.01', chat], ['01.02', chat], ['01.03', chat], ['01.04', chat], ['01.05', engagement], ['01.06', engagement],
  ['01.07', chat], ['01.08', chat], ['01.10', invitation], ['03.02', 'worker/src/run/execute/scheduled-trigger-admission.ts'],
  ['05.11', 'worker/src/control/agent-reminder-fire.ts'],
  ['07.01', dispatch], ['07.02', dispatch], ['12.09', 'packages/team-admin/src/run-resume-core.ts'],
  ['13.01', nested], ['14.03', nested], ['15.01', nested],
  ['16.05', 'packages/db/src/thread-steering.ts'], ['19.05', crm], ['20.03', callScope],
])
const newKeys = new Set(added.map(row => JSON.stringify(row.key)))
for (const [key, row] of cases) {
  sourceCheck(row.source, false)
  const source = affected.get(row.entry)
  if (!source || newKeys.has(key)) continue
  sourceCheck(source)
  cases.set(key, { ...row, sourceScopeReview: { revision, source } })
  reviewed.push({ key: JSON.parse(key), source })
}

const unclassified = [
  ...prior.unclassified,
  { entry: '01.08', source: chat, owner: chatOwner, status: 'unknown-comparator',
    reason: 'A selected PA visible to another human does not prove a same-principal positive resource route. Establish independent owner authority without substituting the sender.' },
  { entry: '07.01', source: nested, owner: eventOwner, status: 'unknown-comparator',
    reason: 'Original publisher, workflow or agent executor, and child resource identities differ. Independently establish the comparator for each child effect and nominated claim path.' },
  { entry: '20.03', source: callScope, owner: 'Calls and realtime delivery maintainers', status: 'unknown-comparator',
    reason: 'Current realtime inviter and invitee gates are registered. Qualify independent current-audience transport observations in both local and hosted scopes.' },
]
const inventory = { ...prior, sourceRevision: revision, sourceTree: tree, cases: [...cases.values()], unclassified, unsupported,
  candidateReconciliation: { previousRevision, previousDigest } }
const data = JSON.stringify(inventory) + '\n'
const report = { sourceRevision: revision, sourceTree: tree, previousRevision, inventorySha256: hash(data),
  priorCount: prior.cases.length, caseCount: cases.size, unknownCount: unclassified.length, unsupportedCount: unsupported.length,
  added, oldToNew, reviewedInPlace: reviewed }
process.stdout.write(mode === '--diff' ? JSON.stringify(report) + '\n' : data)
