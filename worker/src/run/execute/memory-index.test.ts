import assert from 'node:assert/strict'
import test from 'node:test'

import { matchesRankedProcedureQuery, memoryIndexEntry, memoryIndexParts } from './memory-index.js'
import { packMemorySection, PROCEDURE_INDEX_FLOOR, renderMemoryBlocks } from './memory-budget.js'

const memory = (state = 'candidate', relevanceSimilarity: number | null = 0.8) => ({
  id: '00000000-0000-4000-8000-000000000001', content: 'Full procedure body must be read separately.',
  similarity: 0.04, relevanceSimilarity, metadata: { learning: { kind: 'procedure', state,
    descriptor: 'Export an existing document', applicability: 'A readable document has been selected.',
    toolNames: ['document_export'], evidence: { runIds: ['run'], toolCallIds: ['call'] }, supersedes: [],
    uncertainty: 0.5, provenance: 'observed' } },
})

test('ranked procedure search admits lexical hits and relevant vectors independently', () => {
  const weak = memory('candidate', 0.3601)
  assert.equal(matchesRankedProcedureQuery({ ...weak, lexicalMatch: false }), false)
  assert.equal(matchesRankedProcedureQuery({ ...weak, lexicalMatch: true }), true)
  assert.equal(matchesRankedProcedureQuery({ ...weak, lexicalMatch: true, relevanceSimilarity: null }), true)
  assert.equal(matchesRankedProcedureQuery(memory('candidate', PROCEDURE_INDEX_FLOOR)), true)
  assert.equal(matchesRankedProcedureQuery({ ...weak, metadata: {} }), true)
})

test('procedure relevance uses cosine, separately from its small fused ranking score', () => {
  const parts = memoryIndexParts([memory()], new Set(['document_export']))
  const packed = packMemorySection({ ...parts, cards: [], learned: [], budgetTokens: 240 })
  assert.equal(packed.selected.procedures.length, 1)
  assert.match(packed.text!, /\[memory [\da-f-]+, candidate\]/u)
  assert.ok(!packed.text!.includes('Full procedure body'))
  const weak = packMemorySection({ ...memoryIndexParts([memory('candidate', 0.2)]),
    cards: [], learned: [], budgetTokens: 240 })
  assert.equal(weak.selected.procedures.length, 0)
  assert.equal(weak.omitted[0]?.reason, 'floor')
})

test('both prompt formats preserve the full procedure condition or omit the entry', () => {
  const source = memory()
  source.metadata.learning.applicability = 'Use for a selected document with a verified owner and an approved export destination. '
    + 'Confirm the requested revision is still current. Except when the owner has withdrawn approval.'
  const input = { ...memoryIndexParts([source]), cards: [], learned: [] }
  const packed = packMemorySection({ ...input, budgetTokens: 240 })
  const expected = `${source.metadata.learning.applicability}) [memory ${source.id}, candidate]`
  assert.ok(packed.text?.includes(expected))
  assert.ok(renderMemoryBlocks(packed.selected)[0]?.text.includes(expected))
  const tooSmall = packMemorySection({ ...input, budgetTokens: packed.tokens - 1 })
  assert.equal(tooSmall.text, null)
  assert.deepEqual(renderMemoryBlocks(tooSmall.selected), [])
  assert.deepEqual(tooSmall.omitted, [{ id: source.id, reason: 'budget', section: 'memory_procedures' }])
})

test('a recalled thought carries its cosine for a floor, never its fused rank score', () => {
  const thought = { id: '00000000-0000-4000-8000-000000000002', content: 'Standup moved to 10:15.',
    similarity: 0.03, relevanceSimilarity: 0.62 as number | null }
  assert.equal(memoryIndexParts([thought]).thoughts[0]?.score, 0.62)
  assert.equal(memoryIndexParts([{ ...thought, relevanceSimilarity: null }]).thoughts[0]?.score, undefined)
})

test('retired states and procedures without an offered tool stay out of the automatic index', () => {
  for (const state of ['suspended', 'stale', 'rejected', 'superseded', 'tombstoned']) {
    assert.equal(memoryIndexParts([memory(state)]).procedures.length, 0)
  }
  assert.equal(memoryIndexParts([memory()], new Set(['another_tool'])).procedures.length, 0)
  assert.equal(memoryIndexParts([memory('provisional')]).procedures[0]?.reference?.includes('candidate'), true)
  assert.equal(memoryIndexParts([memory('active')]).procedures[0]?.reference?.includes('active'), true)
})

test('an unknown or invalid cosine cannot satisfy the automatic procedure floor', () => {
  for (const relevanceSimilarity of [null, Number.NaN]) {
    const packed = packMemorySection({ ...memoryIndexParts([memory('candidate', relevanceSimilarity)]),
      cards: [], learned: [], budgetTokens: 900 })
    assert.equal(packed.selected.procedures.length, 0)
    assert.equal(packed.omitted[0]?.reason, 'floor')
  }
})

test('a standing fact says whom it is about and carries no score for a floor to read', () => {
  const fact = { id: '00000000-0000-4000-8000-000000000003', content: ' Is away from 15:00 to 17:00 every day. ',
    similarity: 1, relevanceSimilarity: 0.1 as number | null, standing: true as const }
  assert.deepEqual(memoryIndexEntry(fact), { id: fact.id, reference: `[memory ${fact.id}]`,
    text: 'About the person asking: Is away from 15:00 to 17:00 every day.' })
  const packed = packMemorySection({ budgetTokens: 240, cards: [], learned: [], procedures: [], thoughts: [],
    standing: [memoryIndexEntry(fact)], thoughtFloor: 0.6 })
  assert.equal(packed.selected.thoughts.length, 1)
})

