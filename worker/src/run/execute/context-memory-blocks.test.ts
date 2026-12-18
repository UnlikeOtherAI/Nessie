import assert from 'node:assert/strict'
import test from 'node:test'

import type { ProviderMessage } from '@nessie/runtime'

import { keptMemories, memoryGroupId, memoryOfGroup } from './context-memory-blocks.js'
import { LEADING_PREFERENCES, packMemorySection, renderMemoryBlocks, renderMemorySection,
  type MemorySectionInput } from './memory-budget.js'
import { memoryIndexParts } from './memory-index.js'
import { buildMemoryContext } from './memory.js'
import { buildModelPrompt } from './prompt.js'
import { makeContext } from './prompt.fixture.js'
import { coverProviderInputComponent, finalizeProvenancedProviderInput, providerInputAdapterOf }
  from './provenanced-provider-input.js'
import { estimatePromptTokensByAdapter, measurePromptSections } from './run-timing-stages.js'

/**
 * One block per recalled memory, and what an edit of the working view kept.
 * The memories are Czech and slang on purpose: the code never reads them.
 */

const THOUGHT = '00000000-0000-4000-8000-000000000001'
const OTHER = '00000000-0000-4000-8000-000000000002'
const PROCEDURE = '00000000-0000-4000-8000-000000000003'
const GROUP = 'group:9f2c:51ab:1:4'

const procedure = { id: PROCEDURE, content: 'Celý postup se čte zvlášť.', similarity: 0.04, relevanceSimilarity: 0.8,
  metadata: { learning: { kind: 'procedure', state: 'active', descriptor: 'Export dokumentu',
    applicability: 'Dokument je vybraný.', toolNames: [], evidence: { runIds: ['run'], toolCallIds: ['call'] },
    supersedes: [], uncertainty: 0.5, provenance: 'observed' } } }

const section = (): MemorySectionInput => ({
  cards: [{ id: 'rev-card', text: 'tone: stručně, bez omáčky' }, { id: 'rev-card-2', text: 'language: česky' }],
  learned: [{ id: 'rev-7', reference: '[memory rev-7]', text: 'Faktury chodí v pondělí' }],
  ...memoryIndexParts([
    { id: THOUGHT, content: 'faktury pro Acme jdou na ucetni@acme.example', similarity: 0.03 },
    { id: OTHER, content: 'standup je v 10:15 lol', similarity: 0.02 },
    procedure,
  ]),
})

test('every memory is a block of its own; the card slots stay together', () => {
  const blocks = renderMemoryBlocks(section())
  assert.deepEqual(blocks.map((block) => [block.section, block.memoryId, block.applies]), [
    ['memory_cards', undefined, undefined],
    ['memory_procedures', PROCEDURE, false],
    ['memory_thoughts', THOUGHT, true],
    ['memory_thoughts', OTHER, true],
    ['memory_learned', 'rev-7', false],
  ])
  assert.equal(blocks[0]!.text, 'How the person asking wants to be treated:\n- tone: stručně, bez omáčky\n- language: česky')
  assert.equal(blocks[2]!.text,
    `Memory: faktury pro Acme jdou na ucetni@acme.example [memory ${THOUGHT}]`)
  assert.equal(blocks[4]!.text, 'Learned memory: Faktury chodí v pondělí [memory rev-7]')
  // Each entry says what the one block says about it: same body, same reference.
  const whole = renderMemorySection(section()).text!
  for (const block of blocks.slice(1)) assert.ok(whole.includes(block.text.slice(block.text.indexOf(': ') + 2)))
  assert.deepEqual(renderMemoryBlocks({ cards: [], learned: [], procedures: [], thoughts: [] }), [])
})

test('what the person said about how to answer them comes first, in full, and as something to follow', () => {
  const said = 'Prefiere respuestas más cortas, sin introducciones ni resúmenes al final.'
  const input: MemorySectionInput = { ...section(), preferences: [
    { id: THOUGHT.replace(/1$/u, '9'), text: said, reference: '[memory pref-1]' },
    { id: OTHER.replace(/2$/u, '8'), text: 'shorter pls', reference: '[memory pref-2]' },
  ] }
  const blocks = renderMemoryBlocks(input)
  assert.equal(blocks[0]!.text, `How they want to be answered, so follow it: ${said} [memory pref-1]`)
  assert.equal(blocks[0]!.section, 'memory_cards')
  const lines = renderMemorySection(input).text!.split('\n')
  assert.match(lines[0]!, /^The person asking told you how they want to be answered\. Follow it in this reply, unless/u)
  assert.equal(lines[1], `- ${said} [memory pref-1]`)
  assert.equal(lines[2], '- shorter pls [memory pref-2]')
  // Packed before anything else, so a small budget keeps it and drops the rest.
  const packed = packMemorySection({ ...input, budgetTokens: 130 })
  assert.deepEqual(packed.selected.preferences?.map((entry) => entry.reference), ['[memory pref-1]', '[memory pref-2]'])
  assert.ok(packed.omitted.length > 0)
})

test('many wishes leave room for the rest, and take what is left at the end', () => {
  const wishes = (length: number, text: string) => Array.from({ length }, (_, index) =>
    ({ id: `w${index}`, reference: `[memory w${index}]`, text: `${index}. ${text}` }))
  const { preferences: _none, ...rest } = section()
  const long = packMemorySection({ ...rest, budgetTokens: 480, preferences: wishes(12, 'ž'.repeat(190)) })
  assert.deepEqual(long.selected.preferences?.slice(0, LEADING_PREFERENCES).map(({ id }) => id), ['w0', 'w1', 'w2', 'w3', 'w4'])
  assert.ok(long.selected.preferences!.length < 12)
  assert.equal(long.selected.thoughts.length, rest.thoughts.length, 'twelve long wishes used to take the whole block')
  const short = packMemorySection({ ...rest, budgetTokens: 900, preferences: wishes(12, 'kratší') })
  assert.deepEqual(short.selected.preferences?.map(({ id }) => id), wishes(12, '').map(({ id }) => id))
  const none = { cards: [], learned: [], procedures: [], thoughts: [] }
  assert.ok(packMemorySection({ ...none, budgetTokens: 480, preferences: wishes(12, 'ž'.repeat(90)) })
    .selected.preferences!.length > LEADING_PREFERENCES, 'nothing else wants the space')
})

test('the prompt carries one memory component per block, where the one block would be', () => {
  const blocks = renderMemoryBlocks(section())
  const whole = renderMemorySection(section()).text
  const isMemory = (message: ProviderMessage) => providerInputAdapterOf(message) === 'memory'
  const one = buildModelPrompt([], makeContext('Aria'), 'kam s tou fakturou??', whole)
  const split = buildModelPrompt([], makeContext('Aria'), 'kam s tou fakturou??', whole, { memoryBlocks: blocks })
  assert.equal(one.filter(isMemory).length, 1)
  assert.deepEqual(split.filter(isMemory).map((message) => message.content), blocks.map((block) => block.text))
  assert.equal(split.findIndex(isMemory), one.findIndex(isMemory))
  assert.equal(split.length, one.length + blocks.length - 1)
  assert.equal(finalizeProvenancedProviderInput(split).kind, 'ready')
  assert.equal(buildModelPrompt([], makeContext('Aria'), 'ahoj', null, { memoryBlocks: [] }).some(isMemory), false)
})

test('a saved procedure shown by its opening is a pointer, not the memory', () => {
  const [block] = buildMemoryContext({ memories: [{ id: THOUGHT, content: 'Krok 1: otevři Docs…', similarity: 0.03,
    memoryType: 'procedural', metadata: { memory_origin: 'agent_memory_save' } }] }).blocks
  assert.equal(block?.memoryId, THOUGHT)
  assert.equal(block?.applies, false)
})

test('a group id names the memory it holds, and only a memory group does', () => {
  const [, pointer, thought] = renderMemoryBlocks(section())
  assert.equal(memoryGroupId(GROUP, thought), `${GROUP}:memory:${THOUGHT}`)
  assert.equal(memoryGroupId(GROUP, pointer), `${GROUP}:memory-index:${PROCEDURE}`)
  assert.equal(memoryGroupId(GROUP, undefined), GROUP)
  assert.equal(memoryGroupId(GROUP, renderMemoryBlocks(section())[0]), GROUP, 'the card slots hold no one memory')
  assert.deepEqual(memoryOfGroup(`${GROUP}:memory:${THOUGHT}`), { applies: true, memoryId: THOUGHT })
  assert.deepEqual(memoryOfGroup(`${GROUP}:memory-index:rev:7`), { applies: false, memoryId: 'rev:7' })
  for (const id of [GROUP, `compact:2:0:memory:${THOUGHT}`, `view:3:1`, `memory:${THOUGHT}`]) {
    assert.equal(memoryOfGroup(id), undefined)
  }
})

test('an edit keeps the memories it retains or quotes, once each, and no pointer', () => {
  const kept = keptMemories({ expectedRevision: 4, blocks: [
    { type: 'retain', id: `${GROUP}:memory:${THOUGHT}` },
    { type: 'span', sourceId: `block:${GROUP}:memory:${THOUGHT}`, start: 0, end: 12 },
    { type: 'span', sourceId: `block:group:9f2c:77aa:1:5:memory:${OTHER}`, start: 0, end: 5 },
    { type: 'retain', id: `${GROUP}:memory-index:${PROCEDURE}` },
    { type: 'retain', id: 'group:9f2c:0000:1:9' },
    { type: 'span', sourceId: `evidence:${THOUGHT}`, start: 0, end: 5 },
    { type: 'note', content: `nechávám si jen [memory ${PROCEDURE}]` },
  ] })
  assert.deepEqual(kept, [THOUGHT, OTHER])
})

test('each block is measured under its own section', () => {
  const blocks = renderMemoryBlocks(section())
  const built = [
    coverProviderInputComponent({ role: 'system' as const, content: 'You are Aria.' }, 'prompt_system'),
    ...blocks.map((block) => coverProviderInputComponent({ role: 'system' as const, content: block.text }, 'memory')),
  ]
  const ledger = measurePromptSections(built,
    { memory: { memory_thoughts: 999 }, memoryBlocks: blocks, todoFacts: null })
  const totals = estimatePromptTokensByAdapter(built, [], ledger)
  assert.deepEqual(Object.keys(totals).sort(),
    ['memory', 'memory_cards', 'memory_learned', 'memory_procedures', 'memory_thoughts', 'prompt_system'])
  // Two thoughts, each counted once; the whole-block figure is not used.
  assert.ok(totals['memory_thoughts']! < 80)
  assert.equal(totals['memory'], 4 * blocks.length)
})
