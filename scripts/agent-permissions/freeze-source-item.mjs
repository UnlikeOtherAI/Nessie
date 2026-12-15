import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'

const [inventoryFile, output, fixtureRevision, mode, candidateDigest] = process.argv.slice(2)
const sha = value => createHash('sha256').update(value).digest('hex')
const inventory = readFileSync(inventoryFile)
assert.equal(sha(inventory), candidateDigest ?? 'b0519016e697bd0a6e4458a45522f0165bee213360137296f5dca8b6c52dd3b1')
const { sourceRevision: product, cases: keys } = JSON.parse(inventory)
if (candidateDigest) assert.equal(product, fixtureRevision)
assert.match(fixtureRevision, /^[0-9a-f]{40}$/)
const specs = [
  ['policy', ['02.02','worker-run','saved-policy-authorizer','read-configured-source-as-live-authorizer','read','configured-destination'], 1],
  ['item', ['15.01','worker','task-set-owner','read-assigned-item','read','task-set-destination'], 25],
]
const axes = ['entry','transport','principalMode','operation','stage','audience']
const roles = ['apiDecision','apiEffect','agentDecision','agentEffect','start','admission']
const groups = {}
for (const [name, tuple, repeats] of specs) {
  if (mode === 'processor-entry' && name !== 'item') continue
  if (mode === 'configured-source' && name !== 'policy') continue
  const [key, ...extra] = keys.filter(row => axes.every((axis,i) => row[axis] === tuple[i]))
  assert.ok(key && !extra.length)
  const identity = Object.fromEntries(['teamId','insiderId','outsiderId'].map(k => [k, randomUUID()]))
  const policy = name === 'policy'
  const drivers = []
  for (let pair = 0; pair <= repeats; pair++) {
    for (const arm of pair === 0 ? ['allow'] : ['allow','deny']) {
      const target = randomUUID()
      const marker = (policy ? 'Meeting note ' : 'Assigned sample ') + randomUUID()
      const principal = identity.insiderId
      drivers.push({ pair, arm, calibration: pair === 0, principal, marker, target, taskScope: randomUUID(),
        sourceRoom: randomUUID(), expectedDigest: sha(marker), grantRevision: randomUUID(),
        attempts: { api: randomUUID(), agent: randomUUID() },
        receipts: Object.fromEntries(roles.map(role => [role, randomUUID()])),
        starts: Number(!policy || arm === 'allow'), targets: { api: target, agent: target },
        signals: { api: String(arm === 'allow' ? 200 : policy ? 404 : 403),
          agent: arm === 'allow' ? (policy ? 'provider-input' : 'assigned-input') :
            (policy ? 'cancelled-before-execution' : 'TASK_SET_SOURCE_ACCESS') },
        lineage: { responsible: principal, configuredBy: policy ? principal : null,
          invokedBy: policy ? identity.outsiderId : principal, principal,
          source: policy ? 'channel_policy' : 'explicit_human_start' } })
    }
  }
  groups[name] = { key: Object.fromEntries(axes.map(axis => [axis,key[axis]])), identity, drivers }
}
const observer = mode === 'processor-entry' ? {
  start: candidateDigest ? 'V8 function entry at processTaskSetItem in processorUrl' :
    'V8 Debugger.setBreakpointOnFunctionCall at processTaskSetItem in /src/worker/src/task-sets/processor.ts',
  processorBlob: candidateDigest ? execFileSync('git', ['rev-parse', product + ':worker/src/task-sets/processor.ts'],
    { encoding: 'utf8' }).trim() : '3b37532076c3d25e3ab0ad41e65852562d6fc975',
  ...(candidateDigest && { processorUrl: new URL('../../worker/src/task-sets/processor.ts', import.meta.url).href }),
  collectorSha256: sha(readFileSync(new URL('./observe-assigned-processor.mjs', import.meta.url))),
  admission: 'resource_reader repeatable-read snapshot before measured admissions and after settlement',
  calibration: groups.item.drivers[0].target,
} : undefined
writeFileSync(output, JSON.stringify({ product, fixtureRevision, groups, observer }, null, 2) + '\n', { flag: 'wx' })
