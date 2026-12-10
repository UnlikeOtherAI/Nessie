import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const revision = '87a889cdaad8b63c84581e80f3c5d493c47640d0'
const tree = 'ee277f96e3d3374b682708867d6029633c57f7f4'
const previousRevision = '5713e550f49761bb7689d9b87027139c202c4c80'
const previousDigest = '5439a6836ca3385df9e1cca341f1b2a879b77d345bef8facd5d72013769c46ab'
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()
const [priorPath, mode = '--inventory', ...extra] = process.argv.slice(2)
if (!priorPath || extra.length || !['--inventory', '--diff'].includes(mode)) {
  throw new Error('Usage: node materialize-87a889cd.mjs PREVIOUS_INVENTORY [--inventory|--diff]')
}
const root = git('rev-parse', '--show-toplevel')
if (resolve(root) !== resolve(process.cwd()) || git('rev-parse', 'HEAD') !== revision ||
    git('rev-parse', 'HEAD^{tree}') !== tree ||
    git('status', '--porcelain', '--untracked-files=no', '--ignore-submodules=none')) {
  throw new Error('Expected the exact clean 87a889cd product checkout')
}

const priorBytes = readFileSync(priorPath)
if (hash(priorBytes) !== previousDigest) throw new Error('Previous inventory digest differs')
const prior = JSON.parse(priorBytes)
if (prior.sourceRevision !== previousRevision) throw new Error('Previous inventory revision differs')
const { caseKey } = await import(pathToFileURL(join(root, 'scripts/agent-permissions/score.mjs')))
const sourceCache = new Map()
function checkSource(source) {
  const [path, anchor] = source.split('#')
  if (!sourceCache.has(path)) sourceCache.set(path, readFileSync(join(root, path), 'utf8'))
  if (anchor && !sourceCache.get(path).includes(anchor)) throw new Error('Missing candidate source anchor ' + source)
}

const cases = new Map(prior.cases.map(row => [caseKey(row), row]))
if (cases.size !== 1206 || cases.size !== prior.cases.length) throw new Error('Unexpected previous key set')
for (const row of cases.values()) checkSource(row.source)
const added = []
const changed = []
function add(entry, transport, principalMode, operation, stage, audience, source, owner, comparator) {
  const dimensions = { entry, transport, principalMode, operation, stage, audience }
  const key = caseKey(dimensions)
  if (cases.has(key)) throw new Error('Duplicate exact case key ' + key)
  const paths = Array.isArray(source) ? source : [source]
  paths.forEach(checkSource)
  const row = { ...dimensions, source: paths[0], boundarySources: paths, owner, comparator,
    evidenceStatus: 'source classification; match separately collected four-arm observations' }
  cases.set(key, row)
  added.push(row)
}

const explicitOwner = 'Explicit launch and Knowledge resource API owners'
const resourceRead = 'Use the ordinary authenticated page API and the tool in the same scoped run. Hold the invoke authority constant across the resource arms.'
for (const [entry, audience, source] of [
  ['04.01','configured-destination','api/src/routes/agent-todos.ts'],
  ['04.05','personal-assistant-conversation','api/src/routes/integrations/handoffs.ts'],
  ['04.07','project-manager-conversation','api/src/routes/global-agents.ts#registerGlobalAgentRoutes'],
]) {
  add(entry, 'http', 'human-invoker', 'read-source-page', 'read', audience, source, explicitOwner, resourceRead)
}
const computer = 'api/src/routes/executor-session-starts.ts#registerExecutorSessionStartRoutes'
const paired = 'packages/executor-manage/src/t3-session/authorization/actor-operation-authority.ts'
const launchAttempt = 'packages/executor-manage/src/t3-session/broker/launch-attempt.ts#readT3LaunchAttempt'
const computerOwner = 'Computer and paired MCP owners'
add('04.04', 'http', 'session-owner', 'dispatch-scoped-session-command', 'write', 'session',
  [computer, 'api/src/services/executor-session-starts.ts#startExecutorSession'], computerOwner,
  'Compare owner HTTP start intent and the exact worker command. This is the command effect, separate from completed native session launch.')
add('17.03', 'paired-mcp-native-broker', 'paired-credential-with-live-human-sponsor',
  'prepare-receipt-after-team-admission-and-bind-live-sponsor', 'admission', 'paired-computer-session',
  [paired, 'packages/executor-manage/src/t3-session/authorization/paired-launch-origin.ts#prepareT3PairedLaunchOrigin'],
  computerOwner, 'Personal settings authenticate the credential owner; compare a fresh paired launch using the same scoped paired credential.')
add('17.03', 'paired-mcp-native-broker', 'paired-credential-with-live-human-sponsor',
  'match-existing-attempt-by-persisted-target-and-correlation', 'control', 'paired-computer-session',
  launchAttempt, computerOwner, 'Verify the same attempt is recovered without authorizing a second native launch. A mismatched installation or correlation supplies no existing authority.')

const eventOwner = 'Open event dispatch and Trigger admission owners'
const eventRoute = 'api/src/routes/trigger-intake.ts'
const eventPublisher = 'worker/src/control/open-event-publisher.ts#prepareOpenEventPublisher'
const publisherCommit = 'worker/src/control/open-event-publisher.ts#admitOpenEventDelivery'
const publisherReceipt = 'api/prisma/migrations/20261210223000_event_publisher/migration.sql#stamp_open_event_publisher'
const eventRetry = 'worker/src/control/trigger-retry-dispatch.ts#reattemptTriggerDelivery'
for (const [entry, audience, sink] of [
  ['07.01', 'configured-agent-destination', 'worker/src/control/trigger-run.ts#queueTriggerRun'],
  ['07.02', 'workflow-installation', 'worker/src/control/workflow-trigger-run.ts#queueWorkflowTriggerRun'],
]) {
  for (const principal of ['local-org-admin-publisher', 'hosted-uoa-org-admin-publisher']) {
    add(entry, 'http-open-event-queue', principal, 'recheck-publisher-at-delivery-without-substituting-configured-executor',
      'admission', audience, [eventRoute, eventPublisher, publisherCommit, sink], eventOwner,
      'Compare signed local or hosted publisher intake separately from the configured executor’s protected operation; the publisher may not read as that executor.')
    add(entry, 'failed-delivery-retry', principal, 'recover-original-publisher-after-queue-retention',
      'resume', audience, [eventRetry, publisherReceipt, sink], eventOwner,
      'Use a comparable failed delivery with the verified saved publisher. Withhold work after admin or selected-team authority changes and inspect the original delivery.')
  }
  add(entry, 'http-open-event-queue', 'authenticated-publisher-and-configured-executor', 'retain-queue-linked-publisher-in-immutable-delivery',
    'write', audience, [publisherReceipt, sink], eventOwner,
    'Compare the authenticated entry request to the independently observed queue and durable delivery; correlate the run’s distinct responsible and execution principals.')
  add(entry, 'failed-delivery-retry', 'publisher-withdrawn-or-unattributed', 'settle-denied-retry-with-zero-starts',
    'control', audience, [eventRetry, publisherCommit], eventOwner,
    'The withdrawn or unverifiable original publisher cannot be replaced by a new admin. Observe a terminal skipped delivery and no independent run.')
}
add('07.01', 'open-event-dispatch', 'publisher-authority-temporarily-unavailable', 'defer-without-new-agent-start-until-fresh-proof',
  'control', 'configured-agent-destination', eventPublisher, eventOwner,
  'Observe queue defer independently of a definite refusal; neither authorizes a new start while proof is unavailable.')
add('07.02', 'open-event-dispatch', 'publisher-authority-temporarily-unavailable', 'defer-without-new-workflow-start-until-fresh-proof',
  'control', 'workflow-installation', eventPublisher, eventOwner,
  'Observe queue defer separately from workflow disabled or known withdrawal.')

const sponsorCheck = 'worker/src/run/execute/nested-sponsored-authority.ts#assertNestedSponsoredAuthority'
const sponsorOwner = 'Nested run, Clients and configured sponsorship owners'
for (const [entry, principalMode, audience, operation] of [
  ['02.02','saved-policy-authorizer','configured-destination','recheck-original-policy-room-kickoff-and-authorizer'],
  ['05.11','agent-with-historical-human-authorizer','origin-conversation','recheck-original-reminder-parent-and-sponsor'],
  ['12.09','service-standing-grantor','clients-service-thread','recheck-original-service-request-and-grantor'],
  ['12.09','service-approving-manager','clients-service-thread','recheck-original-service-approval-and-manager'],
  ['12.11','owner-bound-agent-with-guest-receipt','private-owner-approval','recheck-original-sms-booking-and-owner-review'],
  ['12.11','owner-bound-agent-with-guest-receipt','private-owner-approval','recheck-original-voice-booking-and-owner-review'],
]) {
  add(entry, 'nested-worker-run', principalMode, operation, 'resume', audience, sponsorCheck, sponsorOwner,
    'Keep the child’s identity and the original sponsored root separate. Revoke only the relevant original grant while child scope stays healthy; verify the protected child effect independently.')
}
const clientsStart = 'worker/src/control/clients-service-start.ts#startClientsServiceRequest'
for (const principal of ['service-standing-grantor', 'service-approving-manager']) {
  add('12.09', 'clients-service-job', principal, 'hold-start-if-responsible-human-is-missing-from-source',
    'control', 'clients-service-thread', clientsStart, sponsorOwner,
    'Withhold the start for absent authority. The current responsible human must come from the exact standing grant or approval branch.')
}
add('03.02', 'worker-run', 'team-agent', 'resolve-actual-agent-placement-and-room-from-retained-manual-invocation',
  'resume', 'configured-destination', 'worker/src/run/execute/scheduled-trigger-admission.ts#revalidateUnattendedTriggerRunAdmission',
  'Manual Trigger authority owners',
  'The persisted origin does not carry ambient project identity. Check current original invoker, live agent placement and binding at the exact room.')

const visibility = 'packages/runtime/src/disclosure-access.ts'
add('09.05', 'worker-reply', 'authenticated-effective-human', 'withhold-exact-space-reply-without-a-resolved-human',
  'publication', 'authorized-reply-destination', 'worker/src/run/execute/completion.ts#completeRunExecution',
  'Knowledge and reply publication owners', 'Resolve the exact actor principal. An agent identifier is not a human scope.')
add('09.05', 'http-thread-read', 'destination-member', 'retain-direct-source-requirement-for-mixed-space-and-conversation-lineage',
  'retrieval', 'authorized-reply-destination', visibility, 'Knowledge and reply publication owners',
  'Compare authenticated direct membership current at use. A message/scope grant alone cannot replace the exact-space or unattributed private-source requirement.')
add('20.03', 'http-alert-read', 'formerly-invited-room-member', 'withhold-missed-call-alert-after-room-membership-withdrawal',
  'retrieval', 'eligible-call-recipient', 'packages/db/src/user-alerts.ts#visibleUserAlertWhere',
  'Alerts and Voice owners', 'Use the same invitee on the alert API before and after room membership revocation. Observe no new agent start.')

const affected = new Map([
  ['04.01', 'api/src/routes/agent-todos.ts'],
  ['04.04', computer],
  ['04.05', 'api/src/routes/integrations/handoffs.ts'],
  ['04.07', 'api/src/routes/global-agents.ts#registerGlobalAgentRoutes'],
  ['04.08', 'api/src/routes/designer.ts'],
  ['04.09', 'api/src/routes/mailbox.ts'],
  ['07.01', publisherReceipt],
  ['07.02', publisherReceipt],
  ['17.03', paired],
  ['12.09', sponsorCheck],
  ['12.11', sponsorCheck],
  ['02.02', sponsorCheck],
  ['05.11', sponsorCheck],
  ['03.02', 'worker/src/run/execute/scheduled-trigger-admission.ts#revalidateUnattendedTriggerRunAdmission'],
  ['09.05', visibility],
  ['20.03', 'packages/db/src/user-alerts.ts#visibleUserAlertWhere'],
])
const additions = new Set(added.map(caseKey))
for (const [key, row] of cases) {
  const source = affected.get(row.entry)
  if (!source || additions.has(key)) continue
  // Type-only refactors do not add operations. Existing keys remain comparable
  // on shape while their evidence remains separately scoped to the product pin.
  checkSource(source)
  cases.set(key, { ...row, attributionReview: { revision, source } })
  changed.push({ key: JSON.parse(key), source })
}
const unclassified = [
  ...prior.unclassified,
  { entry: '07.02', source: 'worker/src/control/workflow-trigger-run.ts#queueWorkflowTriggerRun', owner: eventOwner,
    reason: 'The published fact API authenticates the publisher. The configured workflow actor’s same-principal resource operation and protected effect still need an independent comparator.' },
  { entry: '12.09', source: sponsorCheck, owner: sponsorOwner,
    reason: 'Manager or grantor HTTP access grants neither child-tool authority nor proof of a protected nested effect. Compare each actual child principal separately.' },
]
const inventory = { ...prior, sourceRevision: revision, sourceTree: tree, cases: [...cases.values()], unclassified,
  candidateReconciliation: { previousRevision, previousDigest } }
const serialized = JSON.stringify(inventory) + '\n'
const diff = { sourceRevision: revision, sourceTree: tree, previousRevision, inventorySha256: hash(serialized),
  priorCount: prior.cases.length, caseCount: cases.size, unclassifiedCount: unclassified.length,
  added: added.map(row => ({ key: JSON.parse(caseKey(row)), source: row.source, owner: row.owner })),
  removed: [], reviewedInPlace: changed }
process.stdout.write(mode === '--diff' ? JSON.stringify(diff) + '\n' : serialized)
