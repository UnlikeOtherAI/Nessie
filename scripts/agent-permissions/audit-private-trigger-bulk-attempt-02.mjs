import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const [directory, inventoryFile, earlierScoreFile, output] = process.argv.slice(2)
assert.ok(output)
const productRevision = 'bff1fa9e81414dd5dbcb53242abcad8604abacb7'
const fixtureRevision = 'ac9a08a0116e1e7e84cfda351fa44e604deb064e'
const inventorySha256 = '9bb7d978a0382b3a5ad6a28ae94e9347b65b5b3df8b1bbae0763bb71db991101'
const earlierScoreSha256 = 'd946ee44be5e8f4b9f5403e83e2852d0d0d4e9f064e362b57b1ce6bc98708408'
const indexSha256 = 'e57511522aec0c43bee3e1fab60c92121178b3abff611230a21005ba5639c36d'
const planSha256 = '6008d08d86b472e10af1b1fc1db4b0f291e827d6d3a474e1b8d61e1fdb986a7f'
const batchSha256 = '27b4e84d9be2406b2274baedc539642e4bf76e6f6eb970bcd6de389cb65fce85'
const hash = data => createHash('sha256').update(data).digest('hex')
const read = (path, sha) => {
  const bytes = readFileSync(path)
  assert.equal(hash(bytes), sha, path)
  return JSON.parse(bytes)
}
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()
assert.equal(git('merge-base', productRevision, fixtureRevision), productRevision)
assert.equal(git('diff', '--name-only', productRevision, fixtureRevision, '--', '.',
  ':(exclude)api/test/', ':(exclude)worker/test/', ':(exclude)worker/test-harness/',
  ':(exclude)docs/testing/', ':(exclude)scripts/agent-permissions/'), '')
const inventory = read(inventoryFile, inventorySha256)
assert.equal(inventory.sourceRevision, productRevision)
const earlier = read(earlierScoreFile, earlierScoreSha256)
const index = read(join(directory, 'index.json'), indexSha256)
assert.equal(index.sourceRevision, fixtureRevision)
const references = new Map(index.files.map(ref => [ref.file, ref.sha256]))
assert.equal(references.size, index.files.length)
for (const [file, digest] of references) read(join(directory, file), digest)
assert.equal(references.get('plan.json'), planSha256)
assert.equal(references.get('batch-results.json'), batchSha256)
const plan = read(join(directory, 'plan.json'), planSha256)
const bulk = read(join(directory, 'batch-results.json'), batchSha256)
assert.equal(plan.sourceRevision, fixtureRevision)
assert.deepEqual(bulk.plan, { file: 'plan.json', sha256: planSha256 })
assert.equal(bulk.formalQualified, 0)

const axes = ['entry', 'transport', 'principalMode', 'operation', 'stage', 'audience']
const expected = new Set(inventory.cases.map(row => JSON.stringify(axes.map(axis => row[axis]))))
const earlierPass = new Set(earlier.results.filter(row => row.verdict === 'PASS').map(row => row.key))
const entries = new Map(plan.cases.map(row => [row.key.join('|'), row]))
assert.equal(entries.size, 54)
assert.equal(bulk.cases.length, entries.size)
const seen = new Set()
const keys = []
const perOperation = {}
for (const result of bulk.cases) {
  const planned = entries.get(result.key)
  assert.ok(planned && !seen.has(result.key))
  seen.add(result.key)
  const key = JSON.stringify(planned.key)
  assert.ok(expected.has(key))
  assert.equal(planned.arms.length, 2)
  assert.equal(result.observation.length, 2)
  const arms = planned.arms.map(arm => {
    const observed = result.observation.find(value => value.arm === arm.id)
    assert.ok(observed)
    assert.match(arm.threadId, /^[a-f0-9-]{36}$/)
    const failure = observed.status === 'observed' ? undefined : observed.api?.status === 'failed'
      ? (observed.api.error.includes('ordinaryManual') ? 'Control GET blocked by fixture mode'
        : observed.api.error.includes('500 !== 200') ? 'Entitled control GET returned HTTP 500' : 'API comparator failed')
      : observed.worker?.status === 'failed' ? 'Native positive projection did not contain the matched fixture text'
      : 'Component arm open'
    return { arm: arm.id, threadId: arm.threadId, component: observed.status, failure }
  })
  const observed = arms.every(arm => arm.component === 'observed')
  const retained = earlierPass.has(key)
  const operation = planned.key[3]
  const counts = perOperation[operation] ?? { planned: 0, componentObserved: 0, retainedFormal: 0 }
  counts.planned++
  counts.componentObserved += Number(observed)
  counts.retainedFormal += Number(retained)
  perOperation[operation] = counts
  keys.push({ key: planned.key, arms, componentObserved: observed,
    formal: retained ? 'retained-earlier-pass' : 'open' })
}
assert.equal(keys.filter(row => row.componentObserved).length, bulk.fullyObserved)
assert.equal(keys.filter(row => row.formal === 'retained-earlier-pass').length, 16)
const report = { productRevision, fixtureRevision, inventorySha256, earlierScoreSha256, indexSha256,
  planSha256, batchSha256, filesVerified: references.size, planned: keys.length, componentObserved: bulk.fullyObserved,
  formalFromBulk: 0, formalRetained: 16, formallyOpen: 38, overlap: bulk.productOverlap, perOperation, keys }
const data = JSON.stringify(report, null, 2) + '\n'
writeFileSync(output, data, { flag: 'wx', mode: 0o600 })
console.log(JSON.stringify({ auditSha256: hash(data), filesVerified: references.size, perOperation }))
