import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

const [priorPath, view = '--inventory', ...extra] = process.argv.slice(2)
if (!priorPath || extra.length || !['--inventory', '--diff', '--selection'].includes(view)) {
  throw new Error('Usage: node materialize-weekly-recipient.mjs PRIOR_705_INVENTORY [--inventory|--diff|--selection]')
}
const sourceRevision = '70d413f431bd3af68dd1f6a16eb2913b2eceec6d'
const sourceTree = 'bbd58426f98598af3f675e73144e7a05f1a60f2d'
const previousRevision = '705bf74b50026fce35a165dc81502da845190906'
const previousDigest = '7e8deb24056c72c9505611c9bd442233d262ce058749952a53c914c8d6b01e1c'
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 })
const bytes = readFileSync(priorPath)
if (hash(bytes) !== previousDigest) throw new Error('Previous inventory digest differs')
const prior = JSON.parse(bytes)
if (prior.sourceRevision !== previousRevision || git('rev-parse', sourceRevision + '^{tree}').trim() !== sourceTree) {
  throw new Error('Product pin differs')
}
const changedPaths = git('diff', '--name-only', previousRevision, sourceRevision).trim().split(/\r?\n/)
const productionChanges = changedPaths.filter(path =>
  !/^(api\/test\/|worker\/test-harness\/|worker\/test\/|docs\/|scripts\/agent-permissions\/|web\/src\/i18n\/locales\/|admin\/release-notes\/)/.test(path))
const expected = ['worker/src/control/trigger-run.ts', 'worker/src/control/trigger-scheduler.ts', 'worker/src/control/weekly-projection.ts']
if (JSON.stringify(productionChanges) !== JSON.stringify(expected)) throw new Error('Unexpected behavior file delta')
const axis = ['entry', 'transport', 'principalMode', 'operation', 'stage', 'audience']
const key = row => axis.map(name => row[name])
const projection = 'worker/src/control/weekly-projection.ts#deliverWeeklyProjection'
const scheduler = 'worker/src/control/trigger-scheduler.ts#sweepDueScheduledTriggers'
const projectionBody = git('show', sourceRevision + ':' + projection.split('#')[0])
if (!projectionBody.includes("skip('weekly_projection_missed')")) throw new Error('Missing missed-occurrence control')
const reviewedInPlace = []
const cases = prior.cases.map(row => {
  if (!['05.08', '05.09'].includes(row.entry) || row.transport !== 'scheduler'
    || row.source !== 'worker/src/control/scheduled-task-disclosure.ts') return row
  const source = row.operation === 'invoke-entry' ? scheduler : projection
  reviewedInPlace.push({ key: key(row), source })
  return { ...row, source, boundarySources: [scheduler, projection] }
})
const missed = { entry: '05.08', transport: 'scheduler', principalMode: 'grant-owner',
  operation: 'skip-wholly-missed-weekly-occurrence', stage: 'control', audience: 'destination-channel',
  source: projection, boundarySources: [scheduler, projection],
  owner: 'Weekly projection and scheduler maintainers',
  comparator: 'A fresh authoritative claim superseded by a later civil occurrence yields one skipped delivery, no source projection or publication and no agent start. Existing delivery outcomes retain deduplication. Use separately witnessed live scheduling and storage.',
  qualification: 'source-defined; revision-matched independent evidence required' }
cases.push(missed)
if (new Set(cases.map(row => JSON.stringify(key(row)))).size !== 1294) throw new Error('Unexpected exact case count')
const currentPaths = new Set(git('ls-tree', '-r', '--name-only', sourceRevision).trim().split(/\r?\n/))
if (cases.some(row => !currentPaths.has(row.source.split('#')[0]))) throw new Error('Missing inherited source')
const inventory = { ...prior, sourceRevision, sourceTree, cases, candidateReconciliation: { previousRevision, previousDigest } }
const data = JSON.stringify(inventory) + '\n'
const inventorySha256 = hash(data)
const identities = { sourceRevision, sourceTree, inventorySha256 }
const delta = { ...identities, previousRevision, previousDigest, caseCount: cases.length,
  unresolved: inventory.unclassified.length, unsupported: inventory.unsupported.length,
  productionChanges, reviewedInPlace, missingFromPrior: [key(missed)], extraInPrior: [] }
const copyOperations = new Set(['read-released-integer','read-released-copy-after-grant-withdrawal',
  'read-copy-after-membership-change','quote-committed-count-in-original-post-thread',
  'withhold-quote-after-destination-membership-withdrawal'])
const selected = cases.filter(row => row.entry === '01.12' && copyOperations.has(row.operation)
  || row.entry === '01.13' && row.transport === 'mcp-ticket-comment').map(key)
if (selected.length !== 13) throw new Error('Unexpected 13-key selection')
const selection = { ...identities, axes: axis, caseCount: selected.length, cases: selected,
  note: 'Prospective exact keys. Scope-only ticket credential decisions and live resource ACL decisions require distinct evidence.' }
process.stdout.write(view === '--inventory' ? data : JSON.stringify(view === '--diff' ? delta : selection) + '\n')
