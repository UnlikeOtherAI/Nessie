import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

const [priorPath, view = '--inventory', ...extra] = process.argv.slice(2)
if (!priorPath || extra.length || !['--inventory', '--diff', '--selection'].includes(view)) {
  throw new Error('Usage: node materialize-306835dc.mjs INVENTORY_70D4 [--inventory|--diff|--selection]')
}
const sourceRevision = '306835dc1b3dde6e9c6f98a96f9c1f415e5934d4'
const sourceTree = 'd066bc1dc3322b42ceebf34f015627808bbbba74'
const previousRevision = '70d413f431bd3af68dd1f6a16eb2913b2eceec6d'
const previousDigest = '334023f1d238663d523ff43dd36ebd2a2cf34966f6d11318588a550544397ce6'
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 })
const bytes = readFileSync(priorPath)
const prior = JSON.parse(bytes)
if (hash(bytes) !== previousDigest || prior.sourceRevision !== previousRevision
  || git('rev-parse', sourceRevision + '^{tree}').trim() !== sourceTree) throw new Error('Product or predecessor pin differs')
const axes = ['entry','transport','principalMode','operation','stage','audience']
const key = row => axes.map(axis => row[axis])
const shown = path => git('show', sourceRevision + ':' + path)
const sources = new Set(git('ls-tree', '-r', '--name-only', sourceRevision).trim().split(/\r?\n/))
const changed = git('diff', '--name-only', previousRevision, sourceRevision).trim().split(/\r?\n/)
const serverChanges = changed.filter(path => /^(api\/src\/|worker\/src\/|packages\/|api\/prisma\/)/.test(path))
const goalRoute = 'api/src/routes/goals.ts#registerGoalRoutes'
const goalContext = 'worker/src/run/execute/context-controller.ts#createRunContextController'
const goalRead = 'worker/src/run/execute/context-assignment.ts#readRunGoalAssignment'
const goalInstructions = 'worker/src/run/execute/context-assignment.ts#goalAttachedInstructionContext'
const queue = 'worker/src/control/trigger-run.ts#queueTriggerRun'
const stale = 'worker/src/control/scheduled-occurrence.ts#isSupersededCronClaim'
const sweep = 'worker/src/control/trigger-scheduler.ts#sweepDueScheduledTriggers'
const projection = 'worker/src/control/weekly-projection.ts#deliverWeeklyProjection'
const consent = 'api/src/routes/trigger-weekly-projection.ts#registerWeeklyProjection'
const expectedBehaviorFiles = [consent, stale, queue, projection, goalRead, goalContext].map(source => source.split('#')[0]).sort()
if (JSON.stringify(serverChanges) !== JSON.stringify(expectedBehaviorFiles)) throw new Error('Unexpected server delta')
const delta = []
function add(entry, transport, principalMode, operation, stage, audience, boundarySources, owner, chronology) {
  for (const source of boundarySources) {
    const [path, anchor] = source.split('#')
    if (!sources.has(path) || !shown(path).includes(anchor)) throw new Error('No exact source anchor ' + source)
  }
  delta.push({ entry, transport, principalMode, operation, stage, audience,
    source: boundarySources[0], boundarySources, owner, chronology, qualification: 'independent chronological effect evidence required' })
}
for (const principal of ['private-owner','team-agent']) {
  add('05.07','scheduler',principal,'skip-fresh-superseded-recurring-cron','control','configured-destination',
    [queue,stale,sweep], 'Scheduled Trigger and run admission maintainers',
    'Older unhandled due slot: exact skipped receipt, no kickoff, pending row, queue or start. Current eligible slot: prove one admitted occurrence; team agent needs its own verified responsible human and different effective authority.')
  add('05.07','scheduler',principal,'preserve-admitted-cron-occurrence-when-claim-is-superseded','control','configured-destination',
    [sweep,queue,stale], 'Scheduled Trigger and run admission maintainers',
    'Recover an original admitted receipt across a later due slot and preserve its identity and exactly one execution by original current authority. No retroactive skip or duplicate. Fixed-delay control remains under existing 05.02.')
}
add('05.09','scheduler','grant-owner','withhold-count-when-exact-grant-withdrawal-commits-after-read','publication','destination-channel',
  [projection,consent], 'Weekly projection and consent maintainers',
  'Observe completed aggregate, then exact consent withdrawal commit, then settlement without visible post, publication queue effect or physical start. Reverse order is a retained committed copy.')
add('05.09','scheduler','grant-owner','reject-replacement-grant-for-already-read-count','control','destination-channel',
  [projection,consent], 'Weekly projection and consent maintainers',
  'Independently identify both grants and the original aggregate receipt. Replacement cannot authorize reuse; later separately eligible occurrence can read and commit under the new grant.')
add('17.01','http-goal','active-root-owner','attach-goal-to-active-conversation-root','write','origin-conversation',
  [goalRoute,goalRead], 'Goals and conversation run maintainers',
  'Signed live owner attaches through POST /api/goals while the exact admitted root is active; verify the exact owner/revision and stable budget root. A different principal cannot use that owner authority.')
add('17.01','worker','inherited-run','refresh-live-goal-assignment-on-running-budget-root','resume','origin-conversation',
  [goalRead,goalRoute], 'Goals and conversation run maintainers',
  'Same active root borrows no authority from another root. Read new owner/revision at next boundary after attach; the ordinary successor remains a separately seeded continuation.')
add('17.01','worker','inherited-run','admit-goal-and-source-instructions-in-first-root-context','inference','origin-conversation',
  [goalContext,goalInstructions,goalRead], 'Goals and conversation run maintainers',
  'Observe original source absence before first context, exact protected instructions in initial durable view, and matching provider input for the root. Missing unrelated admitted source stays a durability failure.')
add('17.01','worker','inherited-run','refuse-live-goal-binding-from-another-budget-root','control','origin-conversation',
  [goalRead,goalContext], 'Goals and conversation run maintainers',
  'Source requires exact budget root at refresh. Compare a healthy same-root positive, without treating a deliberately mismatched stored binding as ordinary supported creation.')
const cases = [...prior.cases, ...delta]
const keys = new Map(cases.map(row => [JSON.stringify(key(row)), row]))
if (keys.size !== cases.length || cases.length !== 1304
  || cases.some(row => !sources.has(row.source.split('#')[0]))) throw new Error('Unexpected or unanchored full case')
const inventory = { ...prior, sourceRevision, sourceTree, cases,
  candidateReconciliation: { previousRevision, previousDigest } }
const data = JSON.stringify(inventory) + '\n'
const inventorySha256 = hash(data)
const identity = { sourceRevision, sourceTree, inventorySha256 }
const diff = { ...identity, previousRevision, previousDigest, caseCount: cases.length,
  unresolved: inventory.unclassified.length, unsupported: inventory.unsupported.length, serverChanges,
  missingFromPrior: delta.map(key), extraInPrior: [],
  reviewedInPlace: cases.filter(row => (['05.08','05.09'].includes(row.entry) && !delta.includes(row)
    || row.entry === '17.01' && !delta.includes(row))).map(key) }
const docs = 'docs/testing/agent-permissions/'
const bulk = JSON.parse(shown(docs + 'bff1fa9e-private-owner-bulk-tranche.json')).cases
const ownerless = JSON.parse(shown(docs + 'bff1fa9e-ownerless-next-tranche.json')).cases
const pending = ['read-conversation','read-source-page','read-source-attachment'].map(operation => ({
  key: ['16.06','worker','private-owner',operation,'read','configured-destination'],
  fixture: 'worker/test-harness/private-trigger-bulk.test.ts',
  checkpoint: 'original pending source delivery, exact pending message and independent post-drain admission/start',
}))
const selected = [...bulk, ...ownerless, ...pending].map(({key, fixture, ...row}) => {
  const frozen = keys.get(JSON.stringify(key))
  if (!frozen) throw new Error('Selection contains a missing key')
  return { key, source: frozen.source, fixture, comparator: row.comparison ?? row.checkpoint }
})
if (selected.length !== 60 || new Set(selected.map(row => JSON.stringify(row.key))).size !== 60) {
  throw new Error('Expected 60 distinct same-principal resource pairs')
}
const selection = { ...identity, axes, caseCount: selected.length, cases: selected,
  chronology: delta.map(row => ({ key: key(row), owner: row.owner, source: row.source, expectation: row.chronology,
    status: 'prospective independent chronological control; outside 60 matched resource keys' })),
  note: 'One candidate acceptance bundle. Repeat the 60 ordinary same-human pairs on this product. Collect the changed chronology in ordered fixture lanes. Current results must be independently observed.' }
process.stdout.write(view === '--inventory' ? data : JSON.stringify(view === '--diff' ? diff : selection) + '\n')
