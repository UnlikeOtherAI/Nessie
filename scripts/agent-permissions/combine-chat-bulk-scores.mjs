import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const [inventoryFile, output, ...replays] = process.argv.slice(2)
assert.ok(replays.length)
const sha = value => createHash('sha256').update(value).digest('hex')
const inventoryBytes = readFileSync(inventoryFile)
const inventorySha256 = sha(inventoryBytes)
assert.equal(inventorySha256, '7e8deb24056c72c9505611c9bd442233d262ce058749952a53c914c8d6b01e1c')
const census = JSON.parse(inventoryBytes)
const dimensions = ['entry', 'transport', 'principalMode', 'operation', 'stage', 'audience']
const expected = new Set(census.cases.map(row => JSON.stringify(dimensions.map(field => row[field]))))
const passed = new Map()
const sources = []
for (const replay of replays) {
  const statusBytes = readFileSync(join(replay, 'status.json'))
  const scoreBytes = readFileSync(join(replay, 'score.json'))
  const result = JSON.parse(statusBytes)
  assert.deepEqual([result.product, result.preflight.inventorySha256, result.resultSha256],
    [census.sourceRevision, inventorySha256, sha(scoreBytes)])
  const score = JSON.parse(scoreBytes)
  assert.deepEqual(score.extra, [])
  const source = { fixture: result.fixture, statusSha256: sha(statusBytes), scoreSha256: result.resultSha256 }
  assert.ok(!sources.some(previous => previous.statusSha256 === source.statusSha256))
  for (const row of score.results.filter(row => row.verdict === 'PASS')) {
    assert.ok(expected.has(row.key))
    assert.ok(!passed.has(row.key), 'overlapping formal cases require explicit reconciliation')
    assert.deepEqual([row.gaps, row.failures], [[], []])
    passed.set(row.key, source.scoreSha256)
  }
  sources.push(source)
}
const result = { product: census.sourceRevision, inventorySha256, keys: expected.size, formalPassed: passed.size,
  open: expected.size - passed.size, sources, passes: [...passed].sort(([left], [right]) => left.localeCompare(right)) }
const bytes = JSON.stringify(result, null, 2) + '\n'
writeFileSync(output, bytes, { flag: 'wx', mode: 0o600 })
console.log(JSON.stringify({ formalPassed: result.formalPassed, open: result.open, sha256: sha(bytes) }))
