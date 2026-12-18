import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import { Pool } from 'pg'
import { markRecallsInjected } from '@nessie/memory'
import type { DecisionAnswer, RunDecisionEvaluator } from '@nessie/runtime'
import { NESSIE_SUPPORT_REPORT_TOOL } from '@nessie/schemas'
import { cleanLocalMemory, seedLocalMemory, type LocalMemoryFixture } from '../../../packages/runtime/test/explicit-personal-thought-fixture.js'
import { prepareLocalFixtureActor } from '../../test-harness/local-human-authority.js'
import { createConsumedSourceSink } from '../../src/run/execute/disclosure-basis.js'
import { recallStatedPreferences } from '../../src/run/execute/personal-preference-recall.js'
import { retrieveRunRecall, runDelegationFacts } from '../../src/run/execute/memory.js'
import type { RunContext } from '../../src/run/execute/types.js'
import { runMemorySaveTool } from '../../src/run/pa-tools/memory-tools.js'
import { traceUnfollowedMemory } from '../../src/run/pa-tools/repeated-ask.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'

/**
 * `memory_save` beside what is already held, over the real database
 * (docs/standards/agent-memories.md → "Before a memory is saved" and "When a
 * saved wish was not followed"). Jev is a stub that answers by the held text,
 * so these pin what follows from an answer, not whether it is right.
 */

const dbTest = process.env.DATABASE_URL ? test : test.skip
type Place = Awaited<ReturnType<LocalMemoryFixture['speak']>>
type Test = { f: LocalMemoryFixture; prisma: PrismaClient; pool: Pool }
const fixture = async (body: (t: Test) => Promise<void>) => {
  const prisma = new PrismaClient()
  const pool = new Pool({ connectionString: process.env.DATABASE_URL })
  const f = await seedLocalMemory(prisma)
  try { await body({ f, prisma, pool }) } finally {
    try { await cleanLocalMemory(prisma, f) } finally { await pool.end(); await prisma.$disconnect() }
  }
}

type Reading = {
  /** What Jev says of a held memory, by its exact text. Anything else is about something else. */
  held?: Record<string, ['same' | 'replaces' | 'separate', number]>
  lasting?: ['lasting' | 'passing', number]
  said?: ['again' | 'now' | 'no', number]
}
const answer = ([choice, probability]: [string, number]): DecisionAnswer =>
  ({ type: 'choice', choice, probabilities: { [choice]: probability } })
const jev = (reading: Reading, asked: Parameters<RunDecisionEvaluator>[0][] = []): RunDecisionEvaluator => async (input) => {
  asked.push(input)
  const held = input.state['held'] as Record<string, string>
  return Object.fromEntries(Object.keys(input.questions).map((id) => [id, answer(
    id === 'lasting' ? reading.lasting ?? ['lasting', 0.99]
      : id === 'said' ? reading.said ?? ['now', 0.95]
        : reading.held?.[held[id] ?? ''] ?? ['separate', 0.97])]))
}

/** The owner writes `words`; the agent's run for it starts now. */
const says = async ({ f, prisma }: Test, words: string, at: { id: string; visibility: string } = f.channel,
  extra: { completed?: boolean } = {}): Promise<Place> => {
  const place = await f.speak(at, f.agent.id)
  await prisma.message.update({ where: { id: place.message.id }, data: { content: words } })
  await prisma.run.update({ where: { id: place.run.id },
    data: { startedAt: new Date(), status: extra.completed === false ? 'running' : 'completed' } })
  return place
}

const contextOf = async ({ f, prisma, pool }: Test, at: Place, decide?: RunDecisionEvaluator,
  options: { floor?: RunContext['recallFloor']; offersReport?: boolean } = {}) => {
  const channel = await prisma.channel.findUniqueOrThrow({ where: { id: at.channel.id } })
  const actorContext = await prepareLocalFixtureActor(prisma, f.actor())
  const consumedSources = createConsumedSourceSink()
  consumedSources.openRequestedReads({ messageId: at.message.id, userId: f.user.id,
    scopeKeys: new Set([`channel:${at.channel.id}`, `channel:${f.channel.id}`, `project:${f.a.projectId}`, `user:${f.user.id}`]) })
  const runContext = { agent: { ...f.agent, agentKind: 'shared', systemSlug: null },
    channel: { ...channel, owningTeamId: f.a.id, systemChannelType: null }, boundAgentIds: [f.agent.id],
    consumedSources, recallFloor: options.floor ?? { holdsProjectWriteTools: false }, run: at.run,
    task: { id: randomUUID() } } as unknown as RunContext
  return { actorContext, agentId: f.agent.id, agentKind: 'shared', channel: runContext.channel, consumedSources,
    ...(decide ? { decide } : {}), ledgerIdentity: null, memoryCaptureConfig: { lexicalOnly: true, modelClient: {}, pool },
    prisma, realtimeTransport: {}, resolvedBuiltinToolIds: new Set(options.offersReport ? [NESSIE_SUPPORT_REPORT_TOOL] : []),
    run: { id: at.run.id, interactive: true, messageId: at.message.id, threadId: at.thread.id }, runContext, toolCallId: null,
  } as unknown as BuiltinToolRuntimeContext
}

/** One turn in which the agent calls `memory_save` for what the person wrote. */
const wish = async (t: Test, input: { said: string; saved: string; reading?: Reading; decide?: RunDecisionEvaluator
  at?: { id: string; visibility: string }; kind?: string; floor?: RunContext['recallFloor']; offersReport?: boolean }) => {
  const place = await says(t, input.said, input.at)
  const context = await contextOf(t, place, input.decide ?? (input.reading ? jev(input.reading) : undefined), input)
  const text = await runMemorySaveTool(context, { content: input.saved, kind: input.kind ?? 'preference' })
  return { place, text }
}

/** A later turn's recall, with the receipt run setup writes for what the model is shown. */
const told = async ({ f, prisma, pool }: Test, at: Place) => {
  const context = await contextOf({ f, prisma, pool }, at)
  const recalled = await retrieveRunRecall({ learnedMemory: null, prisma, searchConfig: { lexicalOnly: true, modelClient: {}, pool } } as never,
    context.runContext!, { actorContext: context.actorContext, interactive: true, messageId: at.message.id } as never, 'unrelated',
    { kind: 'local', organizationId: f.org.id, userId: f.user.id })
  await markRecallsInjected(recalled.memories.flatMap(memory => memory.recallId ? [memory.recallId] : []), at.run.id, pool)
  return (recalled.selected?.preferences ?? []).map(entry => entry.content)
}

const kept = async ({ f, prisma }: Test) => (await prisma.thought.findMany({
  where: { organizationId: f.org.id, deletedAt: null }, orderBy: { createdAt: 'asc' } })).map(row => row.content)
const metadataOf = async (prisma: PrismaClient, content: string) => (await prisma.thought.findFirstOrThrow({
  where: { content } })).metadata as Record<string, unknown>

dbTest('the same wish in another language is kept once and counts as their newest word', () => fixture(async (t) => {
  const { f, prisma } = t
  const shorter = await f.save('Prefiere respuestas más cortas.')
  await prisma.thought.update({ where: { id: shorter.id }, data: { createdAt: new Date(1_000) } })
  for (let index = 0; index < 5; index++) await f.save(`Odpovídat česky, varianta ${index}.`)
  assert.ok(!(await told(t, await says(t, 'co je v kalendáři?'))).includes(shorter.content), 'five newer ones come first')
  const { text } = await wish(t, { said: 'plz shrter anwsers', saved: 'Wants shorter answers.',
    reading: { held: { [shorter.content]: ['same', 0.97] } } })
  assert.match(text, new RegExp(`Already remembered.*${shorter.id}`))
  assert.equal((await kept(t)).length, 6)
  assert.equal((await told(t, await says(t, 'a zítra?')))[0], shorter.content)
}))

dbTest('a changed wish replaces the old one, which no later turn is told', () => fixture(async (t) => {
  const shorter = await t.f.save('Prefiere respuestas más cortas.')
  const czech = await t.f.save('Odpovídat vždycky česky.')
  const { text } = await wish(t, { said: 'mejor con todo el detalle a partir de ahora', saved: 'Ahora prefiere respuestas detalladas.',
    reading: { held: { [shorter.content]: ['replaces', 0.95] } } })
  assert.match(text, new RegExp(`replaces what was saved before \\(memory ${shorter.id}\\)`))
  assert.deepEqual(new Set(await told(t, await says(t, 'hola'))), new Set(['Ahora prefiere respuestas detalladas.', czech.content]))
  const old = await t.prisma.thought.findUniqueOrThrow({ where: { id: shorter.id } })
  assert.ok(old.deletedAt)
  assert.equal((await metadataOf(t.prisma, 'Ahora prefiere respuestas detalladas.'))['supersedes'], shorter.id)
}))

dbTest('a wish about one answer is not kept, and the agent is told so', () => fixture(async (t) => {
  const { text } = await wish(t, { said: 'tentokrát to dej do tabulky', saved: 'Answer in a table.',
    reading: { lasting: ['passing', 0.97] } })
  assert.match(text, /^Not saved: it only concerns this one answer/)
  assert.deepEqual(await kept(t), [])
}))

dbTest('doubt, a failing Jev and a run without Jev save it as before', () => fixture(async (t) => {
  const shorter = await t.f.save('Prefiere respuestas más cortas.')
  const unsure: Reading = { held: { [shorter.content]: ['same', 0.7] }, lasting: ['passing', 0.8] }
  await wish(t, { said: 'kratší', saved: 'Keep it brief.', reading: unsure })
  await wish(t, { said: 'kratší!', saved: 'Keep it very brief.', decide: async () => { throw new Error('ledger down') } })
  await wish(t, { said: 'kratší!!', saved: 'Keep it extremely brief.' })
  assert.deepEqual(await kept(t), [shorter.content, 'Keep it brief.', 'Keep it very brief.', 'Keep it extremely brief.'])
}))

dbTest('a wish said in a room neither counts as, nor retires, one said elsewhere', () => fixture(async (t) => {
  const { f, prisma } = t
  const room = await prisma.channel.create({ data: { organizationId: f.org.id, teamId: f.a.id, projectId: f.a.projectId,
    type: 'standard', visibility: 'public', label: 'Room', slug: randomUUID(),
    members: { create: f.people.map(person => ({ userId: person.id })) } } })
  await prisma.agentBinding.create({ data: { agentId: f.agent.id, channelId: room.id } })
  const alone = await f.save('Prefiere respuestas más cortas.')
  const asked: Parameters<RunDecisionEvaluator>[0][] = []
  // In the room the private wish does not count, so Jev is not even shown it.
  const inRoom = await wish(t, { said: 'kratší odpovědi tady', saved: 'Krátké odpovědi v této místnosti.', at: room,
    decide: jev({}, asked) })
  assert.match(inRoom.text, /^Saved/)
  assert.deepEqual(asked[0]?.state['held'], {})
  // Alone, the room's wish does count, yet a newer word said alone leaves the room its own.
  const back = await wish(t, { said: 'actually, long ones', saved: 'Prefers long answers.', reading: { held: {
    [alone.content]: ['replaces', 0.96], 'Krátké odpovědi v této místnosti.': ['replaces', 0.96] } } })
  assert.match(back.text, new RegExp(`\\(memory ${alone.id}\\)`))
  assert.deepEqual(await kept(t), ['Krátké odpovědi v této místnosti.', 'Prefers long answers.'])
}))

dbTest('a wish that had to be repeated is followed strictly, and reported when it keeps happening', () => fixture(async (t) => {
  const shorter = await t.f.save('Prefiere respuestas más cortas.')
  const again: Reading = { held: { [shorter.content]: ['same', 0.97] }, said: ['again', 0.93] }
  assert.deepEqual(await told(t, await says(t, 'qué tal la factura?')), [shorter.content])
  const first = await wish(t, { said: 'te dije MAS CORTO joder', saved: 'Respuestas más cortas.', reading: again, offersReport: true })
  assert.match(first.text, /had to ask for this again, so follow it strictly/)
  assert.doesNotMatch(first.text, /fault worth reporting/)
  // The run above was told by the save itself, so ignoring it again is the model's doing too.
  const second = await wish(t, { said: 'otra vez un tocho...', saved: 'Más corto.', reading: again, offersReport: true })
  assert.match(second.text, new RegExp(`fault worth reporting: offer it with ${NESSIE_SUPPORT_REPORT_TOOL}`))
  const third = await wish(t, { said: 'krátce prosím!', saved: 'Krátce.', reading: again })
  assert.doesNotMatch(third.text, /fault worth reporting/, 'nothing is offered that the run cannot do')
  assert.equal((await metadataOf(t.prisma, shorter.content))['asked_again_count'], 3)
  assert.equal((await metadataOf(t.prisma, shorter.content))['repeat_count'], 4)
}))

dbTest('mentioning a saved wish, or one this run keeps out, is not a fault', () => fixture(async (t) => {
  const shorter = await t.f.save('Prefiere respuestas más cortas.')
  await told(t, await says(t, 'qué tal?'))
  const held = { [shorter.content]: ['same', 0.97] as ['same', number] }
  const fine = await wish(t, { said: 'gracias, así está perfecto', saved: 'Respuestas cortas.', reading: { held, said: ['no', 0.9] } })
  assert.doesNotMatch(fine.text, /again/)
  assert.equal((await metadataOf(t.prisma, shorter.content))['asked_again_count'], undefined)
  // Saved while the agent was reading something only they may open, so a run that may write to the project keeps it out.
  await t.prisma.runBasisScope.create({ data: { runId: t.f.run.id, organizationId: t.f.org.id, scopeType: 'user',
    scopeId: t.f.user.id } })
  const floor = { holdsProjectWriteTools: true }
  const again: Reading = { held, said: ['again', 0.95] }
  const keptOut = await wish(t, { said: 'kratší, už jsem to psal', saved: 'Krátké odpovědi.', reading: again, floor })
  assert.match(keptOut.text, /Already remembered/)
  assert.doesNotMatch(keptOut.text, /had to ask/)
  assert.equal((await metadataOf(t.prisma, shorter.content))['asked_again_count'], 0)
}))

dbTest('the receipt tells a memory that was never shown from one that was shown and ignored', () => fixture(async (t) => {
  const { f, prisma } = t
  const shorter = await f.save('Prefiere respuestas más cortas.')
  const trace = async (runId: string, toldRunIds: string[] = []) => traceUnfollowedMemory(prisma, { agentId: f.agent.id,
    channelId: f.channel.id, heldSince: shorter.createdAt, kind: 'preference', memoryId: shorter.id, runId, toldRunIds,
    userId: f.user.id })
  const complaining = await says(t, 'kratší!', f.channel, { completed: false })
  assert.equal(await trace(complaining.run.id), null, 'no answer since it was saved')

  const answered = await says(t, 'jak je na tom faktura?')
  assert.equal(await trace(complaining.run.id), 'not_shown')
  assert.equal(await trace(complaining.run.id, [answered.run.id]), 'not_followed', 'the save itself told it')
  await told(t, answered)
  assert.equal(await trace(complaining.run.id), 'not_followed')

  const ownPlan = await says(t, 'jednou denně')
  await prisma.run.update({ where: { id: ownPlan.run.id }, data: { personalInferenceSnapshot: { plan: 'theirs' } } })
  assert.equal(await trace(complaining.run.id), null, 'a run on their own plan is never told these')
  await prisma.run.update({ where: { id: ownPlan.run.id }, data: { startedAt: new Date(1_000) } })
  const foreign = await says(t, 'cizí')
  await prisma.message.update({ where: { id: foreign.message.id }, data: { userId: f.other.id } })
  assert.equal(await trace(complaining.run.id), 'not_followed', "a colleague's answer is not theirs")
}))

dbTest('knowledge told twice in a room is one memory, and a corrected one replaces the old', () => fixture(async (t) => {
  const first = await wish(t, { said: 'účetní je v Brně', saved: 'The accountant is in Brno.', kind: 'knowledge', reading: {} })
  const id = /memory ([0-9a-f-]{36})/.exec(first.text)?.[1]
  const twice = await wish(t, { said: 'btw účtní sedí v brně', saved: 'Účetní sídlí v Brně.', kind: 'knowledge',
    reading: { held: { 'The accountant is in Brno.': ['same', 0.98] } } })
  assert.equal(twice.text, `Already remembered in this conversation (memory ${id}).`, 'a fact said twice is no complaint')
  const moved = await wish(t, { said: 'přestěhoval se do Ostravy', saved: 'The accountant moved to Ostrava.', kind: 'knowledge',
    reading: { held: { 'The accountant is in Brno.': ['replaces', 0.96] } } })
  assert.match(moved.text, new RegExp(`replaces what was saved before \\(memory ${id}\\)`))
  assert.deepEqual(await kept(t), ['The accountant moved to Ostrava.'])
}))

dbTest('what a run is told and what a wish is compared with is the same reading', () => fixture(async (t) => {
  const { f, prisma, pool } = t
  for (let index = 0; index < 7; index++) await f.save(`Preference ${index}`)
  const place = await says(t, 'cokoli')
  const asked: Parameters<RunDecisionEvaluator>[0][] = []
  const context = await contextOf(t, place, jev({}, asked))
  await runMemorySaveTool(context, { content: 'Něco nového.', kind: 'preference' })
  assert.equal(Object.keys(asked[0]?.state['held'] as object).length, 7, 'also the ones past the five a run is told')
  assert.equal((await recallStatedPreferences({ learnedMemory: null, prisma, searchConfig: { lexicalOnly: true, modelClient: {} as never, pool } },
    context.runContext!, { actorContext: context.actorContext, interactive: true, messageId: place.message.id },
    { entitlements: { kind: 'local', organizationId: f.org.id, userId: f.user.id }, facts: runDelegationFacts(context.runContext!),
      holdsProjectWriteTools: false })).length, 5)
}))
