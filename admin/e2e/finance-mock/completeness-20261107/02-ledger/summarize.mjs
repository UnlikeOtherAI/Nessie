import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'

// Combine completed cases from an initial pass and focused harness repair.
// Keep every original run's JSON; never turn a harness failure into a pass.
const root = process.argv[2]
const runs = process.argv.slice(3)
if (!root || !runs.length) throw new Error('Usage: node summarize.mjs <external-root> <run>...')
const selected = new Map()
const attempts = []
let revision
for (const run of runs) {
  const data = JSON.parse(await readFile(resolve(root, run, 'results.json'), 'utf8'))
  revision ??= data.revision
  assert.equal(data.revision, revision)
  attempts.push({ run, cases: data.cases.length, harnessFailures: data.cases.filter(c => c.error).length,
    pageErrors: data.errors, apiRequests: data.api, health: data.health })
  for (const item of data.cases) {
    if (!item.error) selected.set(`${item.width}:${item.id}`, { ...item, run })
  }
}
const cases = [...selected.values()]
const summary = { revision, attempts,
  counts: { completedChecks: cases.length, supported: cases.filter(c => c.meetsExpectation).length,
    findingChecks: cases.filter(c => !c.meetsExpectation).length }, cases }
await writeFile(resolve(root, 'summary.json'), JSON.stringify(summary, null, 2))
console.log(JSON.stringify({ attempts, counts: summary.counts }, null, 2))
