import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { caseKey, scoreFiles } from './score.mjs'

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')

/** Replay each batch independently. Named observers and attempts are scoped to their own plan. */
export function scoreBatches(manifestPath, manifestSha256, evidenceDirectory = dirname(manifestPath)) {
  const raw = readFileSync(manifestPath)
  assert.equal(sha256(raw), manifestSha256, 'Batch manifest digest mismatch')
  const { inventory, batches } = JSON.parse(raw)
  assert.ok(Array.isArray(batches) && batches.length, 'No scored batches supplied')
  const absolute = path => resolve(evidenceDirectory, path)
  const inventoryFile = absolute(inventory.file)
  const inventoryBytes = readFileSync(inventoryFile)
  assert.equal(sha256(inventoryBytes), inventory.sha256, 'Inventory digest mismatch')
  const census = JSON.parse(inventoryBytes)
  const entries = new Map(census.cases.map(row => [caseKey(row), []]))
  const sources = []
  const names = new Set()
  for (const { name, plan, index } of batches) {
    assert.ok(typeof name === 'string' && name.trim() && !names.has(name), 'Expected unique batch names')
    names.add(name)
    const result = scoreFiles(inventoryFile, inventory.sha256, absolute(plan.file), plan.sha256,
      absolute(index.file), index.sha256)
    for (const { key, verdict } of result.results) {
      entries.get(key)?.push({ batch: name, verdict })
    }
    sources.push({ name, planSha256: plan.sha256, indexSha256: index.sha256,
      scoreSha256: sha256(JSON.stringify(result, null, 2) + '\n'), verdict: result.verdict,
      measured: result.results.length, extra: result.extra, gaps: result.gaps })
  }
  const cases = []
  const missing = []
  const counts = { pass: 0, fail: 0, open: 0 }
  for (const [key, attempts] of entries) {
    if (!attempts.length) {
      missing.push(key)
      continue
    }
    // A repeat can supply previously missing evidence. Preserve any observed failure for review.
    const verdicts = attempts.map(row => row.verdict)
    const verdict = verdicts.includes('FAIL') ? 'FAIL' : verdicts.includes('PASS') ? 'PASS' : 'OPEN'
    counts[verdict.toLowerCase()]++
    cases.push({ key, verdict, attempts })
  }
  const failed = counts.fail || sources.some(source => source.verdict === 'FAIL')
  const incomplete = missing.length || counts.open || sources.some(source => source.extra.length || source.gaps.length)
  return { product: census.sourceRevision, inventorySha256: inventory.sha256, manifestSha256,
    verdict: failed ? 'FAIL' : incomplete ? 'OPEN' : 'PASS', inventoryKeys: entries.size,
    measured: cases.length, qualified: counts.pass, failed: counts.fail, incomplete: counts.open,
    unmeasured: missing.length, unclassified: census.unclassified.length, sources, cases, missing }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    assert.ok([4, 5].includes(process.argv.length), 'Usage: node score-batches.mjs manifest.json SHA256 [evidence-directory]')
    const result = scoreBatches(...process.argv.slice(2))
    console.log(JSON.stringify(result, null, 2))
    process.exitCode = { PASS: 0, FAIL: 1, OPEN: 2 }[result.verdict]
  } catch (error) {
    console.error(JSON.stringify({ verdict: 'OPEN', reason: error.message }))
    process.exitCode = 2
  }
}
