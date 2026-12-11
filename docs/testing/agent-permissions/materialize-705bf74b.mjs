import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

const sourceRevision = '705bf74b50026fce35a165dc81502da845190906'
const sourceTree = 'e96b424726d08a27ff0d81e870093774d9928bbf'
const previousRevision = 'bff1fa9e81414dd5dbcb53242abcad8604abacb7'
const previousDigest = '9bb7d978a0382b3a5ad6a28ae94e9347b65b5b3df8b1bbae0763bb71db991101'
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 })
const [priorPath, view = '--inventory', ...extra] = process.argv.slice(2)
if (!priorPath || extra.length || !['--inventory', '--diff'].includes(view)) {
  throw new Error('Usage: node materialize-705bf74b.mjs PRIOR_INVENTORY [--inventory|--diff]')
}
if (git('rev-parse', sourceRevision + '^{tree}').trim() !== sourceTree) throw new Error('Product tree differs from pin')
const bytes = readFileSync(priorPath)
if (hash(bytes) !== previousDigest) throw new Error('Previous inventory digest differs')
const prior = JSON.parse(bytes)
if (prior.sourceRevision !== previousRevision) throw new Error('Previous product revision differs')

const axes = ['entry', 'transport', 'principalMode', 'operation', 'stage', 'audience']
const key = row => axes.map(axis => row[axis])
const keyId = row => JSON.stringify(key(row))
const paths = new Set(git('ls-tree', '-r', '--name-only', sourceRevision).trim().split(/\r?\n/))
const changes = git('diff', '--name-only', previousRevision, sourceRevision).trim().split(/\r?\n/)
const mock = 'packages/mock-llm/src/server.ts'
const productionChanges = changes.filter(path => path !== mock && !/^(api\/test\/|worker\/test-harness\/|worker\/test\/|docs\/|scripts\/agent-permissions\/)/.test(path))
if (productionChanges.length || !changes.includes(mock)) throw new Error('Unexpected source delta')
const rows = new Map(prior.cases.map(row => [keyId(row), row]))
if (rows.size !== 1292 || rows.size !== prior.cases.length) throw new Error('Unexpected previous case set')
const replaced = []

function checkAnchor(source) {
  const [path, anchor] = source.split('#')
  if (!paths.has(path) || !git('show', sourceRevision + ':' + path).includes(anchor)) {
    throw new Error('Missing replacement source ' + source)
  }
}

function replace(old, replacements, reason) {
  const oldId = JSON.stringify(old)
  const original = rows.get(oldId)
  if (!original || !rows.delete(oldId)) throw new Error('Missing original ' + oldId)
  for (const [transport, operation, stage, source, comparator] of replacements) {
    checkAnchor(source)
    const current = { ...original, transport, operation, stage, source, comparator,
      boundarySources: [source], qualification: 'source-defined; revision-matched independent evidence required' }
    const id = keyId(current)
    if (rows.has(id)) throw new Error('Duplicate replacement ' + id)
    rows.set(id, current)
  }
  replaced.push({ old, current: replacements.map(([transport, operation, stage]) =>
    [old[0], transport, old[2], operation, stage, old[5]]), reason })
}

const refusal = 'worker/src/run/tool-policy.ts#PA_PRESENCE_PRIVATE_READ_TOOL_IDS'
for (const principal of ['private-owner', 'pa-owner-with-live-room-requester']) {
  replace(['01.08', 'worker', principal, 'read-source-page', 'read', 'shared-channel'],
    [['worker', 'withhold-private-page-tool-in-shared-presence', 'control', refusal,
      'Verify the tool-policy refusal under this exact principal circumstance. An ordinary signed owner page read establishes its own scope only.']],
    'Shared PA tool policy withholds kb_page_read. This is a source correction inherited from bff1fa9e.')
}
replace(['01.13', 'native-message-tool', 'destination-agent', 'quote-committed-count-in-original-post-thread', 'publication', 'destination-channel'],
  [['worker-completion', 'quote-committed-count-in-original-post-thread', 'publication',
    'worker/src/run/execute/completion.ts#createAgentMessage', 'Compare the committed root, current audience, author and native completion effect. A signed human reply is a different principal.'],
  ['native-message-tool', 'withhold-explicit-send-without-acting-user', 'control',
    'worker/src/run/pa-tools/message-delivery.ts#requireActingUserId', 'Observe the explicit tool refusal and zero emitted messages. An ordinary completion is a separate effect.']],
  'Requester-free Fern publishes through ordinary completion. Explicit send_message requires an acting user.')

for (const row of rows.values()) {
  if (!paths.has(row.source.split('#')[0])) throw new Error('Missing inherited source ' + row.source)
}
const inventory = { ...prior, sourceRevision, sourceTree, cases: [...rows.values()],
  candidateReconciliation: { previousRevision, previousDigest } }
const data = JSON.stringify(inventory) + '\n'
const delta = { sourceRevision, sourceTree, previousRevision, previousDigest, inventorySha256: hash(data),
  priorCount: prior.cases.length, caseCount: inventory.cases.length, unknownCount: inventory.unclassified.length,
  unsupportedCount: inventory.unsupported.length, productionChanges, fixtureChanges: changes, replaced,
  missingFromPrior: replaced.flatMap(row => row.current), extraInPrior: replaced.map(row => row.old) }
process.stdout.write(view === '--diff' ? JSON.stringify(delta) + '\n' : data)
