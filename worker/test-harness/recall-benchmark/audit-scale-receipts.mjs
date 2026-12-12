import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'

const [input] = process.argv.slice(2)
if (!input) throw new Error('Pass a benchmark output directory')
const load = file => readFileSync(resolve(input, file))
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const corpusBytes = load('corpus.json')
const corpus = JSON.parse(corpusBytes)
const questions = new Map(corpus.queries.map(query => [query.id, query]))
assert.equal(questions.size, corpus.queries.length)
const percentile = (values, fraction) => values[Math.ceil(values.length * fraction) - 1]
const runs = readdirSync(resolve(input, 'runs')).filter(name => name.endsWith('.json')).sort()
const results = runs.map(name => {
  const bytes = load(`runs/${name}`)
  const run = JSON.parse(bytes)
  const source = [...corpus.core, ...corpus.filler.slice(0, run.size - corpus.core.length)]
  const available = new Set(source.filter(memory => run.store === 'raw' || memory.supersededBy === null)
    .map(memory => memory.id))
  assert.equal(source.length, run.size)
  if (run.liveSize !== undefined) assert.equal(run.liveSize, available.size)
  assert.equal(run.results.length, questions.size)
  assert.deepEqual(new Set(run.results.map(row => row.queryId)), new Set(questions.keys()))
  const metrics = { current: 0, hit1: 0, hit3: 0, hit5: 0, history: 0, availableHistory: 0, historyAll: 0,
    negative: 0, negativeEmpty: 0, unavailablePairs: 0, evidencePairs: 0, keptEvidencePairs: 0,
    slots: 0, noise: 0, harmful: 0 }
  const latencies = []
  for (const row of run.results) {
    const query = questions.get(row.queryId)
    const top = row.ranked.slice(0, 5)
    assert.ok(top.every(id => available.has(id)), `Unavailable result in ${name} for ${query.id}`)
    assert.ok(Number.isFinite(row.elapsedMs) && row.elapsedMs >= 0)
    latencies.push(row.elapsedMs)
    const wanted = new Set(query.relevant)
    const allowed = new Set([...wanted, ...query.acceptable])
    const harmful = new Set(query.harmful)
    const eligible = [...wanted].filter(id => available.has(id))
    metrics.unavailablePairs += wanted.size - eligible.length
    metrics.evidencePairs += eligible.length
    metrics.keptEvidencePairs += eligible.filter(id => top.includes(id)).length
    metrics.slots += top.length
    metrics.noise += top.filter(id => !allowed.has(id)).length
    metrics.harmful += top.filter(id => harmful.has(id)).length
    if (query.group === 'no-answer') {
      metrics.negative++
      metrics.negativeEmpty += Number(top.length === 0)
    } else if (query.style === 'history') {
      metrics.history++
      if (eligible.length === wanted.size && wanted.size > 0) {
        metrics.availableHistory++
        metrics.historyAll += Number(eligible.every(id => top.includes(id)))
      }
    } else if (eligible.length > 0) {
      metrics.current++
      const rank = top.findIndex(id => wanted.has(id)) + 1
      metrics.hit1 += Number(rank === 1)
      metrics.hit3 += Number(rank > 0 && rank <= 3)
      metrics.hit5 += Number(rank > 0)
    }
  }
  latencies.sort((a, b) => a - b)
  return { name, sha256: hash(bytes), engine: run.engine, store: run.store, nominalSize: run.size,
    assertedLiveSize: run.liveSize ?? null, expectedLiveFromCorpus: available.size,
    queries: run.results.length, ...metrics, searchP50Ms: percentile(latencies, 0.5),
    searchP95Ms: percentile(latencies, 0.95), searchDurationsOver800Ms: latencies.filter(ms => ms > 800).length,
    runtimeTimeouts: null, runtimeToolCalls: null, physicalInference: null, cacheCondition: null,
    verifiedSuccesses: null, actualModelTokensPerVerifiedSuccess: null }
})
process.stdout.write(JSON.stringify({ corpusSha256: hash(corpusBytes), results }, null, 2) + '\n')
