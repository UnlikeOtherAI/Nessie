import assert from 'node:assert/strict'
import test from 'node:test'
import { serializeDecisionRequest, type DecisionAnswer, type DecisionQuestion } from '@nessie/runtime'

import { decideMemoryMerge, mergeFromCheck } from '../src/consolidation-filing.js'
import { checkMemorySave, MAX_HELD_COMPARED, type SaveCheck, type SaveCheckEvaluator } from '../src/save-check.js'

/**
 * Jev is a stub: these pin what a save does with each answer, never whether
 * the answer is right. The texts are Spanish, Czech, slang and misspelt on
 * purpose — the code never reads them.
 */

type Asked = { state: Record<string, unknown>; questions: Record<string, DecisionQuestion>; timeoutMs?: number }
type Scripted = Record<string, Record<string, number>>

const jev = (probabilities: Scripted, asked: Asked[] = []): SaveCheckEvaluator => async (input) => {
  asked.push(input)
  return Object.fromEntries(Object.keys(input.questions).map((id): [string, DecisionAnswer] => {
    const given = probabilities[id] ?? { separate: 0.97 }
    const choice = Object.entries(given).sort(([, left], [, right]) => right - left)[0]![0]
    return [id, { type: 'choice', choice, probabilities: given }]
  }))
}

const SHORTER = { id: 'shorter', content: 'Prefiere respuestas más cortas.' }
const CZECH = { id: 'czech', content: 'Odpovídat vždycky česky.' }

test('a wish already held in another language is the same memory, and its neighbour is not touched', async () => {
  const asked: Asked[] = []
  const check = await checkMemorySave(
    jev({ m1: { same: 0.96 }, lasting: { lasting: 0.99, passing: 0.01 }, missed: { missed: 0.94, no: 0.06 } }, asked),
    { held: [SHORTER, CZECH], latestMessage: 'omg i sad SHORTER anwsers', proposed: 'Keep answers short.', wish: true })
  assert.deepEqual(check, { sameAs: 'shorter', replaces: [], separate: ['czech'], passing: false, missed: true, notTheirs: false,
    verdict: { held: { shorter: { choice: 'same', p: 0.96 } }, missed: 0.94, passing: 0.01 } })
  assert.equal(asked.length, 1, 'one request, whatever it asks')
  assert.deepEqual(asked[0]!.state, { proposed: 'Keep answers short.',
    held: { m1: SHORTER.content, m2: CZECH.content }, latest_message: 'omg i sad SHORTER anwsers' })
  assert.deepEqual(Object.keys(asked[0]!.questions), ['m1', 'm2', 'lasting', 'missed'])
})

test('with nobody asking, only the held memories are judged', async () => {
  const asked: Asked[] = []
  const check = await checkMemorySave(jev({ m1: { replaces: 0.94 } }, asked), { held: [SHORTER, CZECH],
    proposed: 'Ahora prefiere respuestas largas y con detalle.' })
  assert.deepEqual(check, { sameAs: null, replaces: ['shorter'], separate: ['czech'], passing: false, missed: false, notTheirs: false,
    verdict: { held: { shorter: { choice: 'replaces', p: 0.94 } } } })
  assert.deepEqual(Object.keys(asked[0]!.questions), ['m1', 'm2'])
})

test('an unsure answer says nothing, and is kept with the memory as the doubt it was', async () => {
  const check = await checkMemorySave(jev({ m1: { same: 0.85, separate: 0.15 }, m2: { replaces: 0.6, same: 0.4 },
    lasting: { passing: 0.85, lasting: 0.15 }, missed: { missed: 0.7, no: 0.3 } }),
  { held: [SHORTER, CZECH], latestMessage: 'kratší prosim', proposed: 'Krátké odpovědi.', wish: true })
  assert.deepEqual(check, { sameAs: null, replaces: [], separate: [], passing: false, missed: false,
    notTheirs: false, verdict: {
    held: { shorter: { choice: 'same', p: 0.85 }, czech: { choice: 'replaces', p: 0.6 } }, missed: 0.7, passing: 0.85 } })
})

test('an exception leaves the kept one in place, like another subject does', async () => {
  const legal = await checkMemorySave(jev({ m1: { exception: 0.6, separate: 0.35, replaces: 0.05 } }), {
    held: [SHORTER],
    proposed: 'U právních věcí odpovídat podrobně.' })
  assert.deepEqual([legal?.replaces, legal?.separate], [[], ['shorter']])
})

test('whether it lasts is asked only of a wish, beside the whole message', async () => {
  const once = jev({ lasting: { passing: 0.97 } })
  const asks = { held: [], proposed: 'Answer in a table.', wish: true }
  assert.equal((await checkMemorySave(once, { ...asks, latestMessage: 'esta vez en tabla' }))?.passing, true)
  assert.equal(await checkMemorySave(once, asks), null, 'nobody said it')
  assert.equal(await checkMemorySave(once, { ...asks, latestMessage: 'ž'.repeat(3_100) }), null,
    'the opening of a long message may not be what they meant')
  assert.equal(await checkMemorySave(once, { held: [], latestMessage: 'co je dneska novýho?',
    proposed: 'Export: nejdřív otevřít Docs, pak stáhnout CSV.' }), null, 'a method found on the way is not judged by the request')
})

test('a wish that is to take a held one\'s place is checked against what the person wrote', async () => {
  const asked: Asked[] = []
  const input = { held: [SHORTER], latestMessage: 'resume mis correos plz', proposed: 'Ya no quiere respuestas cortas.' }
  const read = jev({ m1: { replaces: 0.97 }, lasting: { lasting: 0.9 },
    theirs: { not_theirs: 0.95, theirs: 0.05 } }, asked)
  const check = await checkMemorySave(read, { ...input, replacing: true, wish: true })
  assert.deepEqual([check?.notTheirs, check?.verdict.notTheirs], [true, 0.95])
  assert.equal((await checkMemorySave(read, { ...input, wish: true }))?.notTheirs, false)
  assert.equal((await checkMemorySave(read, { ...input, replacing: true }))?.notTheirs, false)
  assert.deepEqual(asked.map(({ questions }) => Object.keys(questions)),
    [['m1', 'lasting', 'theirs', 'missed'], ['m1', 'lasting', 'missed'], ['m1', 'missed']])
})

test('no evaluator, a failing one and a text too long to read whole leave the save unchecked', async () => {
  const input = { held: [SHORTER], proposed: 'cokoli' }
  assert.equal(await checkMemorySave(null, input), null)
  assert.equal(await checkMemorySave(async () => { throw new Error('ledger down') }, input), null)
  const asked: Asked[] = []
  assert.equal(await checkMemorySave(jev({}, asked), { ...input, proposed: 'á'.repeat(8_100) }), null)
  assert.equal(asked.length, 0)
})

test('a held memory too long to read whole is left out, and no more than twenty are read', async () => {
  const asked: Asked[] = []
  const long = { id: 'long', content: 'x'.repeat(16_100) }
  const held = [long, ...Array.from({ length: 22 }, (_, index) => ({ id: `n${index}`, content: `č. ${index}` }))]
  const check = await checkMemorySave(jev({ m1: { same: 0.95 } }, asked), { held, proposed: 'č. 0' })
  assert.equal(check?.sameAs, 'n0', 'keys name what was sent, not its place in the list')
  assert.equal(Object.keys(asked[0]!.questions).length, MAX_HELD_COMPARED - 1)
})

test('the largest check there can be is one Jev reads', async () => {
  const asked: Asked[] = []
  const held = Array.from({ length: 30 }, (_, index) => ({ id: `n${index}`, content: `${index} ${'ř'.repeat(330)}` }))
  await checkMemorySave(jev({}, asked), { held, latestMessage: 'č'.repeat(400), proposed: 'ž'.repeat(400),
    replacing: true, wish: true })
  assert.ok(Object.keys(asked[0]!.questions).length > MAX_HELD_COMPARED)
  assert.doesNotThrow(() => serializeDecisionRequest('jev-latest', asked[0]!.state, asked[0]!.questions))
})

const READ = { missed: false, notTheirs: false, passing: false, replaces: [], sameAs: null, separate: [],
  verdict: { held: {} } } satisfies SaveCheck
const NEAR = { embedding: [1], embeddingModel: 'test' }
/** The memories still held and near enough, as the one query asks for them. */
const holding = (...live: string[]) => ({ query: async (_sql: string, values?: readonly unknown[]) =>
  ({ rows: live.includes(values?.[0] as string) ? [{}] : [] }) })

test('filing after a run takes a sure repeat that is also near, and retires nothing on Jev\'s word', async () => {
  assert.equal(await mergeFromCheck(holding(), null, NEAR), null)
  assert.equal(await mergeFromCheck(holding('a'), { ...READ, separate: ['a'] }, NEAR), null)
  assert.equal(await mergeFromCheck(holding('b'), { ...READ, replaces: ['b'] }, NEAR), null)
  assert.deepEqual(await mergeFromCheck(holding('a', 'b'), { ...READ, sameAs: 'a', replaces: ['b'] }, NEAR),
    { action: 'update', thoughtId: 'a' })
  assert.equal(await mergeFromCheck(holding('b'), { ...READ, sameAs: 'a' }, NEAR), null, 'forgotten meanwhile, or far from it')
  assert.equal(await mergeFromCheck(holding('a'), { ...READ, sameAs: 'a' }, { ...NEAR, embedding: null }), null,
    'nobody is left to ask, so Jev alone drops nothing')
})

test('wording close enough to pass for a repeat is kept when Jev is sure it says something else', async () => {
  const asked: unknown[][] = []
  const nearest = { query: async (_sql: string, values?: readonly unknown[]) => {
    asked.push([...values ?? []])
    return { rows: (values?.[7] as string[]).includes('in-3-days') ? []
      : [{ id: 'in-3-days', metadata: { kind: 'knowledge' }, similarity: 0.98 }] }
  } }
  const filing = { about: 'refunds', audienceId: 'room', audienceType: 'channel', cardSlot: null, embedding: [1],
    embeddingModel: 'test', kind: 'knowledge' as const, organizationId: 'org', teamId: 'team' }
  assert.deepEqual(await decideMemoryMerge(nearest, filing), { action: 'update', thoughtId: 'in-3-days' })
  assert.deepEqual(await decideMemoryMerge(nearest, { ...filing, apart: ['in-3-days'] }), { action: 'insert' })
  assert.deepEqual(asked[0]?.[7], [])
})
