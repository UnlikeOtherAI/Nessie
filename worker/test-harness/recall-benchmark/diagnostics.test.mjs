import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import { diagnoseFamilies, observedSearches, observePacked } from './diagnostics.ts'

const read = name => JSON.parse(readFileSync(new URL(`./corpus/${name}.json`, import.meta.url), 'utf8'))
const [chain] = read('changes').chains
const ids = chain.versions.map((_, index) => `change/${chain.id}/v${index + 1}`)
const current = { id: 'current', group: 'change', style: 'current', relevant: [ids.at(-1)], acceptable: [],
  harmful: ids.slice(0, -1) }
const history = { ...current, id: 'history', style: 'history', relevant: [...ids, ids.at(-1)], harmful: [] }
const store = ids.map((id, index) => ({ id, supersededBy: ids[index + 1] ?? null }))
const result = (queryId, ranked) => ({ queryId, ranked })
const run = results => ({ results })

test('retired history is unavailable, duplicates consume slots, and a missing search is unobserved', () => {
  const searches = observedSearches([current, history], [run([result(history.id, [ids.at(-1), ids.at(-1)])])], 5)
  const raw = diagnoseFamilies(store, 'raw', searches).at(0)
  assert.equal(raw.family, 'changed/history')
  assert.equal(raw.queries, 1)
  assert.equal(raw.labelledEvidence, ids.length)
  assert.equal(raw.missedEvidence, ids.length - 1)
  assert.equal(raw.entries, 2)
  const resolved = diagnoseFamilies(store, 'resolved', searches).at(0)
  assert.equal(resolved.unavailableEvidence, ids.length - 1)
  assert.equal(resolved.missedEvidence, 0)
})

test('a packed block can drop retrieved evidence and add a different memory outside search', () => {
  const searched = observedSearches([history],
    [run([result(history.id, [ids[0]])]), run([result(history.id, [ids[0]])])], 5)
  const packed = observePacked(searched, [{ queryId: history.id, budget: 240, kept: [ids.at(-1)] }], 240)
  const row = diagnoseFamilies(store, 'raw', packed).at(0)
  assert.equal(row.missedEvidence, ids.length - 1)
  assert.equal(row.searchEvidenceDropped, 1)
  assert.equal(row.evidenceAddedOutsideSearch, 1)
})

test('an explicitly empty search differs from an unfiled clue and a missing result', () => {
  const [clue] = read('clues').clues
  const unfiled = { ...current, id: clue.id, group: 'clue', style: 'buried', relevant: [`clue/${clue.id}/fact`] }
  const empty = { ...current, id: 'empty', group: 'no-answer', style: 'off', relevant: [], harmful: [] }
  const missing = { ...empty, id: 'missing' }
  const rows = diagnoseFamilies(store, 'raw', observedSearches([current, unfiled, empty, missing],
    [run([current, unfiled, empty].map(query => result(query.id, [])))], 5))
  assert.deepEqual(rows.map(row => [row.family, row.queries, row.unavailableEvidence, row.unexpectedEmpty,
    row.intentionalEmpty, row.missedEvidence]), [
    ['buried-clue', 1, 1, 0, 0, 0],
    ['changed/current', 1, 0, 1, 0, 1],
    ['empty/off', 1, 0, 0, 1, 0],
  ])
})

test('returning an exception counterpart is harmless and returning a marked distractor is harmful noise', () => {
  const family = read('singles').families.find(({ id }) => id === 'friday-deploys')
  const prefix = `single/${family.id}`
  const query = family.q[1]
  const exception = { ...query, id: `${prefix}#1`, group: 'single',
    relevant: query.relevant.map(id => `${prefix}/${id}`), acceptable: query.acceptable.map(id => `${prefix}/${id}`),
    harmful: [] }
  const searches = observedSearches([exception, current],
    [run([result(exception.id, exception.acceptable), result(current.id, [ids[0]])])], 5)
  const rows = diagnoseFamilies([...store, ...exception.relevant.map(id => ({ id, supersededBy: null }))], 'raw',
    searches)
  assert.deepEqual(rows.map(row => [row.family, row.noiseEntries, row.harmfulEntries, row.missedEvidence]), [
    ['changed/current', 1, 1, 1], ['rule-exception', 0, 0, 1],
  ])
})
