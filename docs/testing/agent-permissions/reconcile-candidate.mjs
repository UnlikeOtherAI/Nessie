import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const sourceRevision = '66df01731f961cb37dbcf08893b75d01af6ab758'
const baseDigest = '58d8cf86b535deb553e35dda2b03a40262ee66c3a85927aedf113cb01f435bcd'
const reverseDigest = '64fb2fd3473242364b477be9550acd51e01b9d3b996a185ae913b5125a4d0fd6'
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const view = process.argv[2] ?? '--inventory'
if (!['--inventory', '--diff'].includes(view) || process.argv.length > 3) {
  throw new Error('Usage from the pinned checkout: node reconcile-candidate.mjs [--inventory|--diff]')
}
const file = name => fileURLToPath(new URL(name, import.meta.url))
const baseBytes = execFileSync(process.execPath, [file('materialize-candidate.mjs'), '--inventory'])
if (hash(baseBytes) !== baseDigest) throw new Error('Original candidate snapshot digest mismatch')
const base = JSON.parse(baseBytes)
if (base.sourceRevision !== sourceRevision || base.unclassified.length !== 38) {
  throw new Error('Candidate revision or original open dispositions changed')
}
const reverseBytes = readFileSync(file('reverse-census-66df017.json'))
if (hash(reverseBytes) !== reverseDigest) throw new Error('Reverse census addendum digest mismatch')
const reverse = JSON.parse(reverseBytes)
if (reverse.sourceRevision !== sourceRevision || reverse.missing.length !== 41) {
  throw new Error('Unexpected reverse census revision or key count')
}
const { caseKey } = await import(pathToFileURL(join(process.cwd(), 'scripts/agent-permissions/score.mjs')))
const cases = new Map(base.cases.map(row => [caseKey(row), row]))
const additions = []
const superseded = []

// This finite registration audit separates an existing intake alias from its
// actual new-start/continuation effect. The associated resource cases remain.
for (const dimensions of [
  ['18.01', 'http', 'site-session-user', 'invoke-entry', 'admission', 'site-chat'],
  ['18.02', 'websocket', 'voice-session-owner', 'invoke-voice-session', 'admission', 'voice-session'],
  ['18.03', 'http-webhook', 'telephone-caller', 'invoke-voice-session', 'admission', 'telephone-session'],
  ['18.03', 'websocket', 'telephone-caller', 'invoke-voice-session', 'admission', 'telephone-session'],
]) {
  const key = JSON.stringify(dimensions)
  if (!cases.delete(key)) throw new Error('Unknown superseded key ' + key)
  superseded.push(dimensions)
}
function append(row) {
  const key = caseKey(row)
  if (cases.has(key)) throw new Error('Duplicate candidate key ' + key)
  cases.set(key, row)
  additions.push(JSON.parse(key))
}

function boundaryFor(row) {
  if (row.stage === 'control') return { kind: 'control', agentStarts: 'zero-on-withheld-or-duplicate-attempt' }
  if (row.entry === '17.03') return { kind: 'terminal-session', agentStarts: 'zero-additional-agent-starts', responsibleHuman: 'inherited' }
  if (row.transport === 'signed-media-websocket' || row.operation.includes('rotation') ||
      row.operation.startsWith('reauthorize-before-pending')) {
    return { kind: 'continuation', responsibleHuman: 'current-verified' }
  }
  if (row.entry === '18.02' || row.entry === '18.03' || row.entry === '18.01') {
    return { kind: 'interactive-provider-occurrence', responsibleHuman: 'current-verified' }
  }
  return { kind: 'agent-or-authorized-agent-effect', responsibleHuman: 'current-verified' }
}
const comparatorOwners = {
  '05.11': 'Reminder product and API authority owners',
  '05.12': 'Ticket Work and API authority owners',
  '12.09': 'Clients workflow and API authority owners',
  '12.10': 'Clients recovery and API authority owners',
  '12.11': 'Guest booking and source API owners',
  '17.24': 'DeepWater and API authority owners',
  '04.04': 'Executor and API authority owners',
  '16.02': 'Run admission and API authority owners',
  '17.03': 'Executor protocol and API authority owners',
  '18.01': 'Site Agent and API authority owners',
  '18.02': 'Voice identity and provider owners',
  '18.03': 'Telephone identity and provider owners',
}
for (const row of reverse.missing) {
  // A reminder can reach the generic pending seam, but its machine purpose
  // does not supply a verified human. A second scoped service effect may
  // still be legitimate according to the joint ruling.
  const source = row.principalMode === 'machine-reminder-without-responsible-human' &&
    row.transport === 'pending-drain' ? 'packages/db/src/thread-serialization.ts' : row.sink
  append({ ...row, source, startBoundary: boundaryFor(row),
    apiComparator: { status: 'unattested', owner: comparatorOwners[row.entry] } })
}
function add(entry, transport, principalMode, audience, source, operation, stage, startBoundary, apiComparator) {
  append({ entry, transport, principalMode, audience, source, operation, stage, startBoundary, apiComparator })
}
const noStart = { kind: 'output-only', agentStarts: 'zero' }
const continuation = { kind: 'continuation', responsibleHuman: 'current-verified' }
const grantRoute = 'api/src/routes/trigger-weekly-projection.ts#registerWeeklyProjection'
const grantOwner = { status: 'registered-same-human-surface', source: grantRoute }
add('05.08', 'http-projection-grant', 'grant-owner', 'destination-channel', grantRoute,
  'read-scoped-projection-grant', 'read', noStart, grantOwner)
add('05.08', 'http-projection-grant', 'grant-owner', 'destination-channel', grantRoute,
  'authorize-exact-calendar-count-before-occurrence', 'write', noStart, grantOwner)
add('05.09', 'http-projection-grant', 'grant-owner', 'destination-channel', grantRoute,
  'withdraw-exact-projection-grant', 'write', noStart, grantOwner)
add('05.08', 'scheduler', 'grant-owner', 'destination-channel', 'worker/src/control/weekly-projection.ts#deliverWeeklyProjection',
  'observe-zero-agent-starts-for-projection', 'control', noStart,
  { status: 'unattested', owner: 'Calendar and Trigger projection API owners' })
add('18.02', 'websocket', 'voice-session-owner', 'voice-session', 'api/src/routes/voice-stream.ts#registerVoiceStreamRoute',
  'reauthorize-existing-voice-occurrence', 'resume', continuation,
  { status: 'unattested', owner: 'Voice identity and provider owners' })
for (const [transport, source] of [
  ['http-transcript-record', 'api/src/routes/voice-call-record.ts'],
  ['websocket-transcript-batch', 'api/src/routes/voice-stream.ts#registerVoiceStreamRoute'],
]) {
  add('18.05', transport, 'voice-session-owner', 'voice-transcript-destination', source,
    'compact-entitled-transcript-for-record', 'inference', { kind: 'output-utility', agentStarts: 'zero' },
    { status: 'unattested', owner: 'Voice record and tool access owners' })
}

const noProduct = {
  '10.04': ['fixture-only', 'packages/schemas/src/internal-events.ts#registerInternalEventFixture', 'Internal event catalogue owners'],
  '17.08': ['harness-only', 'worker/test-harness/learning/episodes.ts', 'Learning owners'],
  '17.09': ['harness-only', 'worker/test-harness/learning/native-episodes.ts', 'Learning owners'],
  '17.11': ['no-registered-caller', 'worker/src/context-policy.ts#startContextPolicyExperiment', 'Learning policy owners'],
  '17.17': ['no-registered-caller', 'worker/src/run/execute/context-policy-experiment.ts#proposeContextPolicyCandidate', 'Learning policy owners'],
  '17.18': ['no-registered-caller', 'worker/src/context-policy.ts#evaluateContextPolicyCandidate', 'Learning policy owners'],
  '17.19': ['no-registered-caller', 'worker/src/run/execute/context-policy-store.ts#activateContextPolicy', 'Learning policy owners'],
  '17.20': ['no-registered-caller', 'worker/src/run/execute/context-policy-store.ts#rollbackContextPolicy', 'Learning policy owners'],
  '19.11': ['external-driver', 'simulation/run.ts', 'Simulation owners'],
}
const resolved = {
  '05.08': ['registered-output-only', grantRoute, 'Trigger projection owners'],
  '05.09': ['registered-output-only', 'worker/src/control/weekly-projection.ts#deliverWeeklyProjection', 'Trigger projection owners'],
  '05.10': ['registered-output-only', 'worker/src/control/scheduled-message.ts#deliverScheduledMessage', 'Trigger projection owners'],
}
const openOwners = {
  '01.12': 'Native Calendar and destination API owners',
  '01.13': 'Destination agent tools and Calendar API owners',
  '02.01': 'Channel policy provider and API authority owners',
  '02.02': 'Channel policy provider bindings owner',
  '02.03': 'Channel reaction API owner',
  '02.04': 'Channel policy owner',
  '05.01': 'Trigger API authority owners',
  '06.01': 'Trigger API authority owners',
  '06.02': 'Trigger API authority owners',
  '07.01': 'Trigger API authority owners',
  '12.08': 'Guest SMS responder and API authority owners',
  '14.06': 'Workflow installation and posting API owners',
  '16.01': 'Run lineage and API authority owners',
  '17.02': 'Memory consolidation and publication owners',
  '17.03': 'Executor protocol and API authority owners',
  '17.04': 'Executor session action owners',
  '17.10': 'Learning harness and Memory API owners',
  '17.15': 'Learning harness and Memory API owners',
  '17.21': 'Memory recall export owners',
  '17.22': 'Memory model and indexing owners',
  '18.05': 'Voice records and telephone transcript owners',
  '18.07': 'Voice handoff and nested admission owners',
  '19.05': 'CRM watch and DeepCRM API owners',
  '20.07': 'Workflow publication and queue observation owners',
}
const dispositions = []
const open = []
for (const row of base.unclassified) {
  const decision = noProduct[row.entry] ?? resolved[row.entry]
  const owner = decision?.[2] ?? openOwners[row.entry]
  if (!owner) throw new Error('Unreviewed previous disposition: ' + row.entry)
  if (decision) {
    const [status, source] = decision
    dispositions.push({ ...row, historicalSource: row.source, status, source, owner })
    continue
  }
  const status = ['01.12', '01.13', '02.03', '02.04', '05.01', '06.01', '06.02', '07.01', '12.08',
    '14.06', '16.01', '17.03', '18.05', '18.07', '19.05', '20.07'].includes(row.entry)
    ? 'unattested-comparator-or-observer' : 'unresolved-product-scope'
  open.push({ ...row, status, owner })
}

const supplementalOpen = Object.entries(comparatorOwners)
  .filter(([entry]) => !open.some(row => row.entry === entry))
  .map(([entry, owner]) => ({
    entry, owner, status: 'unattested-comparator-or-observer',
    source: reverse.missing.find(row => row.entry === entry).sink,
    reason: 'Registered launch or effect found. The same-principal authenticated resource operation and independently observable effect still require an agreed comparator.',
  }))
const checked = new Map()
for (const row of [...cases.values(), ...open, ...supplementalOpen, ...dispositions]) {
  const [path, anchor] = row.source.split('#')
  if (!checked.has(path)) checked.set(path, readFileSync(join(process.cwd(), path), 'utf8'))
  if (anchor && !checked.get(path).includes(anchor)) throw new Error('Missing checked-out anchor ' + row.source)
}

function annotateControlledEffect(row) {
  if (row.startBoundary) return row
  if (['05.08', '05.09', '05.10', '20.01', '20.02', '20.03', '20.04', '20.05', '20.06', '20.07'].includes(row.entry)) {
    return { ...row, startBoundary: noStart }
  }
  if (['12.07', '09.04', '05.07', '06.06'].includes(row.entry)) {
    return { ...row, startBoundary: { kind: 'control', agentStarts: 'zero' } }
  }
  if (row.entry === '19.05' && ['commit-me-private-notice', 'observe-zero-independent-agent-starts', 'read-committed-me-notice'].includes(row.operation)) {
    return { ...row, startBoundary: noStart }
  }
  return row
}
const inventory = {
  ...base,
  cases: [...cases.values()].map(annotateControlledEffect),
  unclassified: [...open, ...supplementalOpen],
  reviewedDispositions: dispositions,
  reverseCensus: { inputSha256: reverseDigest, admissionPolicy: reverse.admissionPolicy },
}
const serialized = JSON.stringify(inventory) + '\n'
const report = {
  sourceRevision,
  sourceTree: base.sourceTree,
  previousInventorySha256: baseDigest,
  inventorySha256: hash(serialized),
  priorCaseCount: base.cases.length,
  candidateCaseCount: cases.size,
  previousDispositions: base.unclassified.length,
  newlyClassified: dispositions.map(row => [row.entry, row.status, row.source, row.owner]),
  previouslyOpenStillOpen: open.length,
  supplementalOpen: supplementalOpen.map(row => [row.entry, row.owner]),
  unclassifiedCount: inventory.unclassified.length,
  additions,
  superseded,
}
process.stdout.write(view === '--diff' ? JSON.stringify(report, null, 2) + '\n' : serialized)
