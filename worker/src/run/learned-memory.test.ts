import assert from 'node:assert/strict'
import test from 'node:test'

import type { RememberCardEntry, RememberDescriptor } from '@nessie/schemas'

import { MEMORY_ENTRY_CHARS, packMemorySection, renderMemorySection } from './execute/memory-budget.js'
import { buildLearnedContext, type LearnedRecall } from './learned-memory.js'

const entry = (revisionId: string, text: string, slot: string | null = null) =>
  ({ revisionId, slot, sources: [], text }) as unknown as RememberCardEntry

const descriptor = (revisionId: string, text: string, applicability: string) =>
  ({ applicability, descriptor: text, revisionId, role: 'knowledge' }) as unknown as RememberDescriptor

const recall = (input: Partial<LearnedRecall>): LearnedRecall =>
  ({ descriptors: [], entries: [], scopes: [], slots: [], unavailable: false, ...input })

test('nothing learned offers nothing', () => {
  assert.equal(buildLearnedContext(recall({})), null)
})

test('card slots and learned entries become capped lines whose memory reference survives', () => {
  const long = 'Release reviews happen on Mondays and need the product lead. '.repeat(10)
  const learned = buildLearnedContext(recall({
    descriptors: [descriptor('rev-d', long, 'a release is being prepared')],
    entries: [entry('rev-e', long)],
    slots: [entry('rev-s', 'Call me Petra.', 'form_of_address')],
  }))
  assert.ok(learned)
  const text = renderMemorySection({ cards: learned.cards, learned: learned.learned, procedures: [], thoughts: [] })
    .text ?? ''
  assert.match(text, /^How the person asking wants to be treated:\n- form of address: Call me Petra\.$/mu)
  const lines = text.split('\n').filter((line) => line.startsWith('- ') && line.includes('[memory rev-'))
  assert.equal(lines.length, 2)
  for (const line of lines) {
    assert.ok(line.length - 2 <= MEMORY_ENTRY_CHARS, `${line.length - 2} chars`)
    assert.match(line, /\.\.\. \[memory rev-[de]\]$/u)
  }
})

test('a learned entry a thought already shows is skipped', () => {
  const learned = buildLearnedContext(recall({ entries: [entry('rev-1', 'Shown'), entry('rev-2', 'New')] }),
    { skipRevisionIds: new Set(['rev-1']) })
  assert.deepEqual(learned?.learned.map((line) => line.id), ['rev-2'])
})

test('service document descriptors without relevance and tool metadata do not bypass the local index gate', () => {
  for (const role of ['procedure', 'template', 'example'] as const) {
    assert.equal(buildLearnedContext(recall({ descriptors: [{
      ...descriptor('rev-document', 'Unchecked steps', 'Any request'), role,
    }] })), null)
  }
})

test('learned entries are placed whole by the budget, never cut to fit', () => {
  const learned = buildLearnedContext(recall({
    entries: Array.from({ length: 8 }, (_, index) => entry(`rev-${index}`, `${'x'.repeat(150)} ${index}`)),
  }))!
  const packed = packMemorySection({ ...learned, budgetTokens: 240, procedures: [], thoughts: [] })
  assert.ok(packed.tokens <= 240)
  assert.ok(packed.selected.learned.length > 0 && packed.selected.learned.length < 8)
  assert.deepEqual(packed.omitted.map((omission) => omission.reason), packed.omitted.map(() => 'budget'))
  for (const kept of packed.selected.learned) assert.ok(packed.text?.includes(`[memory ${kept.id}]`))
})
