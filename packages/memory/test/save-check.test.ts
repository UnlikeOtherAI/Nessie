import assert from 'node:assert/strict'
import test from 'node:test'
import type { DecisionAnswer, DecisionQuestion } from '@nessie/runtime'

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
  const check = await checkMemorySave(jev({ m1: { same: 0.96 }, lasting: { lasting: 0.99 }, said: { again: 0.9 } }, asked),
    { held: [SHORTER, CZECH], judgeLasting: true, latestMessage: 'omg i sad SHORTER anwsers', proposed: 'Keep answers short.' })
  assert.deepEqual(check, { sameAs: 'shorter', replaces: [], separate: ['czech'], passing: false, said: 'again' })
  assert.equal(asked.length, 1, 'one request, whatever it asks')
  assert.deepEqual(asked[0]!.state, { proposed: 'Keep answers short.',
    held: { m1: SHORTER.content, m2: CZECH.content }, latest_message: 'omg i sad SHORTER anwsers' })
  assert.deepEqual(Object.keys(asked[0]!.questions), ['m1', 'm2', 'lasting', 'said'])
})

test('a changed wish replaces the one it changes', async () => {
  const check = await checkMemorySave(jev({ m1: { replaces: 0.94 } }), { held: [SHORTER, CZECH],
    proposed: 'Ahora prefiere respuestas largas y con detalle.' })
  assert.deepEqual(check, { sameAs: null, replaces: ['shorter'], separate: ['czech'], passing: false, said: null })
})

test('an unsure answer about any held memory does nothing to it', async () => {
  const check = await checkMemorySave(jev({ m1: { same: 0.85, separate: 0.15 }, m2: { replaces: 0.6, same: 0.4 },
    lasting: { passing: 0.85, lasting: 0.15 } }), { held: [SHORTER, CZECH], judgeLasting: true, proposed: 'kratší prosim' })
  assert.deepEqual(check, { sameAs: null, replaces: [], separate: [], passing: false, said: null })
})

test('an exception and a wish not surely meant to last retire nothing', async () => {
  const legal = await checkMemorySave(jev({ m1: { exception: 0.6, separate: 0.35, replaces: 0.05 } }), { held: [SHORTER],
    proposed: 'U právních věcí odpovídat podrobně.' })
  assert.deepEqual([legal?.replaces, legal?.separate], [[], ['shorter']], 'either way the kept one stays')
  const once = async (lasting: Record<string, number>) => (await checkMemorySave(jev({ m1: { replaces: 0.97 }, lasting }),
    { held: [CZECH], judgeLasting: true, latestMessage: 'nur dieses mal auf deutsch', proposed: 'Auf Deutsch antworten.' }))?.replaces
  assert.deepEqual(await once({ passing: 0.8, lasting: 0.2 }), [])
  assert.deepEqual(await once({ lasting: 0.8, passing: 0.2 }), [])
  assert.deepEqual(await once({ lasting: 0.95, passing: 0.05 }), ['czech'])
})

test('only a sure "just this once" is not kept, and only when asked', async () => {
  const once = jev({ lasting: { passing: 0.97 } })
  assert.equal((await checkMemorySave(once, { held: [], judgeLasting: true, proposed: 'esta vez en tabla' }))?.passing, true)
  assert.equal(await checkMemorySave(once, { held: [], proposed: 'esta vez en tabla' }), null, 'nothing to ask')
})

test('saying it now and saying it again share one certainty', async () => {
  const said = async (answer: Record<string, number>) => (await checkMemorySave(jev({ said: answer }),
    { held: [SHORTER], latestMessage: 'kratší!!', proposed: 'Krátké odpovědi.' }))?.said
  assert.equal(await said({ again: 0.5, now: 0.45, no: 0.05 }), 'now')
  assert.equal(await said({ again: 0.85, now: 0.1 }), 'again')
  assert.equal(await said({ again: 0.3, now: 0.3, no: 0.4 }), null)
})

test('no evaluator, a failing one and a text too long to read whole leave the save unchecked', async () => {
  const input = { held: [SHORTER], judgeLasting: true, proposed: 'cokoli' }
  assert.equal(await checkMemorySave(null, input), null)
  assert.equal(await checkMemorySave(async () => { throw new Error('ledger down') }, input), null)
  const asked: Asked[] = []
  assert.equal(await checkMemorySave(jev({}, asked), { ...input, proposed: 'á'.repeat(5_000) }), null)
  assert.equal(asked.length, 0)
})

test('a held memory too long to read whole is left out, and no more than ten are read', async () => {
  const asked: Asked[] = []
  const long = { id: 'long', content: 'x'.repeat(9_000) }
  const held = [long, ...Array.from({ length: 12 }, (_, index) => ({ id: `n${index}`, content: `č. ${index}` }))]
  const check = await checkMemorySave(jev({ m1: { same: 0.95 } }, asked), { held, proposed: 'č. 0' })
  assert.equal(check?.sameAs, 'n0', 'keys name what was sent, not its place in the list')
  assert.equal(Object.keys(asked[0]!.questions).length, MAX_HELD_COMPARED - 1)
})

const READ = { passing: false, replaces: [], said: null, sameAs: null, separate: [] } satisfies SaveCheck
const holding = (...live: string[]) => ({ query: async (_sql: string, values?: readonly unknown[]) =>
  ({ rows: (values?.[0] as string[]).filter((id) => live.includes(id)).map((id) => ({ id })) }) })

test('filing after a run takes a sure answer and leaves the rest to the thresholds', async () => {
  assert.equal(await mergeFromCheck(holding(), null), null)
  assert.equal(await mergeFromCheck(holding(), READ), null)
  assert.equal(await mergeFromCheck(holding('a'), { ...READ, separate: ['a'] }), null)
  assert.deepEqual(await mergeFromCheck(holding('a', 'b'), { ...READ, sameAs: 'a', replaces: ['b'] }),
    { merge: { action: 'update', thoughtId: 'a' }, retires: ['b'] })
  assert.deepEqual(await mergeFromCheck(holding('b', 'c'), { ...READ, replaces: ['b', 'c'] }),
    { merge: { action: 'supersede', thoughtId: 'b' }, retires: ['b', 'c'] })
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

test('a memory retired while Jev was reading no longer decides anything', async () => {
  assert.equal(await mergeFromCheck(holding('b'), { ...READ, sameAs: 'a', replaces: ['b'] }), null)
  assert.equal(await mergeFromCheck(holding(), { ...READ, replaces: ['b'] }), null)
})
