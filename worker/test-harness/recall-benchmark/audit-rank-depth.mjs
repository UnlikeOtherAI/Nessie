import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const [dir] = process.argv.slice(2)
if (!dir) throw new Error('Pass the frozen R23 receipt directory')
const read = file => readFileSync(resolve(dir, file), 'utf8')
const json = file => JSON.parse(read(file))
const corpus = json('corpus.json')
const queries = new Map(corpus.queries.map(query => [query.id, query]))
assert.equal(queries.size, 341)
const manifest = json('embedding.json')
assert.equal(manifest.model, 'jina-embeddings-v3')
const key = value => createHash('sha256').update(`none\n${value}`).digest('hex')
const vectors = new Map(read(manifest.file).trimEnd().split('\n').map(line => {
  const { k, v } = JSON.parse(line)
  const bytes = Buffer.from(v, 'base64')
  assert.equal(bytes.length, 4096)
  const values = new Float32Array(bytes.buffer, bytes.byteOffset, 1024)
  let square = 0
  for (const n of values) square += n * n
  return [k, { values, norm: Math.sqrt(square) }]
}))
const vector = text => {
  const found = vectors.get(key(text))
  if (!found) throw new Error('Missing frozen no-task vector')
  return found
}
const cosine = (a, b) => {
  let dot = 0
  for (let index = 0; index < a.values.length; index++) dot += a.values[index] * b.values[index]
  return a.norm && b.norm ? dot / (a.norm * b.norm) : 0
}
const poolAt = size => [...corpus.core, ...corpus.filler.slice(0, size - corpus.core.length)]
const ageById = new Map(poolAt(3000).map(memory => [memory.id, memory.ageDays]))
const raw = size => load('raw', size)
function load(store, size) {
  const run = json(`runs/thoughts-${store}-${size}.json`)
  assert.equal(run.size, size)
  assert.equal(run.store, store)
  assert.equal(run.searchProbe, 'without-exact-nearest')
  assert.equal(run.results.length, queries.size)
  const rows = new Map(run.results.map(row => [row.queryId, row]))
  assert.deepEqual(new Set(rows.keys()), new Set(queries.keys()))
  return rows
}

const previous = raw(1000)
const current = raw(3000)
const rank = (row, wanted) => row.ranked.findIndex(id => wanted.includes(id)) + 1
const nearSix = [...queries.values()].filter(query => {
  const initial = rank(previous.get(query.id), query.relevant)
  return query.style !== 'history' && initial > 0 && initial <= 5
    && rank(current.get(query.id), query.relevant) === 6
}).map(query => {
  const old = previous.get(query.id)
  const row = current.get(query.id)
  const wanted = row.ranked[5]
  const queryVector = vector(query.text)
  const semanticOrder = size => poolAt(size).map(memory => ({
    id: memory.id, age: memory.ageDays, score: cosine(queryVector, vector(memory.text)),
  })).filter(item => item.score > 0.3)
    .sort((a, b) => b.score - a.score || a.age - b.age || a.id.localeCompare(b.id))
  const oldSemantic = semanticOrder(1000)
  const newSemantic = semanticOrder(3000)
  const get = (receipt, id, semantic) => {
    const at = receipt.ranked.indexOf(id)
    const semanticPosition = semantic.findIndex(item => item.id === id) + 1 || null
    const ageDays = ageById.get(id)
    const lexicalMatch = receipt.lexical[at] ?? null
    const approximateSemanticScore = lexicalMatch === false && semanticPosition !== null
      ? (0.95 + 0.05 / (1 + ageDays * 0.01)) / (60 + semanticPosition) : null
    return { id, rank: at === -1 ? null : at + 1, semanticPosition, ageDays,
      cosine: receipt.cosine[at] ?? null, lexicalMatch, approximateSemanticScore }
  }
  const oldPool = new Set(poolAt(1000).map(memory => memory.id))
  return { id: query.id, wantedBefore: get(old, wanted, oldSemantic), wantedAfter: get(row, wanted, newSemantic),
    above: row.ranked.slice(0, 5).map(id => ({
      ...get(row, id, newSemantic), priorFusedRank: get(old, id, oldSemantic).rank, newToStore: !oldPool.has(id),
      label: query.harmful.includes(id) ? 'harmful' : query.acceptable.includes(id) ? 'acceptable' : 'noise',
    })) }
})

const floor = 0.60 // Current Jina preset, benchmark model only.
const policies = {
  prefix5: row => row.ranked.slice(0, 5),
  prefix6: row => row.ranked.slice(0, 6),
  prefix10: row => row.ranked.slice(0, 10),
  productionThoughtFloor: row => row.ranked.slice(0, 5)
    .filter((_, index) => row.cosine[index] == null || row.cosine[index] >= floor),
  lexicalMatchDiagnostic: row => row.ranked.slice(0, 5).filter((_, index) => row.lexical[index]),
}
const output = {}
for (const store of ['raw', 'resolved']) {
  const source = load(store, 3000)
  const panels = {}
  for (const [name, select] of Object.entries(policies)) {
    const counts = { hits: 0, answerable: 0, evidencePairs: 0, completeHistory: 0, availableHistory: 0,
      harmful: 0, total: 0, noise: 0, emptyOff: 0, emptyNear: 0, offEntries: 0, nearEntries: 0,
      negativeLexicalMatchesAtFive: 0 }
    for (const [queryId, row] of source) {
      const q = queries.get(queryId)
      const kept = select(row)
      const relevant = new Set(q.relevant)
      const allowed = new Set([...relevant, ...q.acceptable])
      const harmful = new Set(q.harmful)
      if (q.style !== 'history' && relevant.size > 0) {
        counts.answerable++
        counts.hits += Number(kept.some(id => relevant.has(id)))
      }
      if (q.style === 'history' && store === 'raw') {
        counts.availableHistory++
        counts.completeHistory += Number([...relevant].every(id => kept.includes(id)))
      }
      counts.evidencePairs += [...relevant].filter(id => kept.includes(id)).length
      counts.total += kept.length
      counts.noise += kept.filter(id => !allowed.has(id)).length
      counts.harmful += kept.filter(id => harmful.has(id)).length
      if (q.style === 'off') {
        counts.emptyOff += Number(kept.length === 0)
        counts.offEntries += kept.length
      }
      if (q.style === 'near') {
        counts.emptyNear += Number(kept.length === 0)
        counts.nearEntries += kept.length
      }
      if (q.group === 'no-answer') counts.negativeLexicalMatchesAtFive += row.lexical.slice(0, 5).filter(Boolean).length
    }
    panels[name] = counts
  }
  const negativeMaximumCosines = {}
  for (const style of ['off', 'near']) {
    const values = [...source].filter(([id]) => queries.get(id).style === style)
      .map(([, row]) => Math.max(...row.cosine.slice(0, 5).filter(value => value !== null)))
      .sort((a, b) => a - b)
    const middle = Math.floor(values.length / 2)
    const median = values.length % 2 ? values[middle] : (values[middle - 1] + values[middle]) / 2
    negativeMaximumCosines[style] = { min: values.at(0), median, max: values.at(-1) }
  }
  output[store] = { panels, negativeMaximumCosines }
}
console.log(JSON.stringify({ nearSix, output }, null, 2))
