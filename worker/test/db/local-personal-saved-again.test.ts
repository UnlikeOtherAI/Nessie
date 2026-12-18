import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { PrismaClient } from '@prisma/client'
import { Pool } from 'pg'
import { loadHeldMemories, markRecallsInjected, recordAskedAgain } from '@nessie/memory'
import type { DecisionAnswer, DecisionModelClient } from '@nessie/runtime'
import { NESSIE_SUPPORT_REPORT_TOOL } from '@nessie/schemas'
import { decideMemoryMerge } from '../../../packages/memory/src/consolidation-filing.js'
import { cleanLocalMemory, seedLocalMemory, seedOtherAgentPreferences, type LocalMemoryFixture } from '../../../packages/runtime/test/explicit-personal-thought-fixture.js'
import { prepareLocalFixtureActor } from '../../test-harness/local-human-authority.js'
import { authorizeContextSources, currentContextSourceReceipt } from '../../src/run/execute/context-source-authority.js'
import { createConsumedSourceSink } from '../../src/run/execute/disclosure-basis.js'
import { MAX_STATED_PREFERENCES, recallStatedPreferences } from '../../src/run/execute/personal-preference-recall.js'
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
type Room = { id: string; projectId: string | null; visibility: string }
type Test = { f: LocalMemoryFixture; prisma: PrismaClient; pool: Pool }
type Asked = Parameters<DecisionModelClient['evaluate']>[0]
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
  held?: Record<string, ['same' | 'replaces' | 'exception' | 'separate', number]>
  lasting?: ['lasting' | 'passing', number]
  missed?: ['missed' | 'no', number]
  theirs?: ['theirs' | 'not_theirs', number]
}
const answer = ([choice, probability]: [string, number]): DecisionAnswer =>
  ({ type: 'choice', choice, probabilities: { [choice]: probability } })
const jev = (reading: Reading, asked: Asked[] = []): DecisionModelClient => ({ evaluate: async (input) => {
  asked.push(input)
  const held = input.state['held'] as Record<string, string>
  return Object.fromEntries(Object.keys(input.questions).map((id) => [id, answer(
    id === 'lasting' ? reading.lasting ?? ['lasting', 0.99]
      : id === 'missed' ? reading.missed ?? ['no', 0.95]
        : id === 'theirs' ? reading.theirs ?? ['theirs', 0.97]
        : reading.held?.[held[id] ?? ''] ?? ['separate', 0.97])]))
} })

/** The owner writes `words`, in a running conversation when one is given; the agent's run for it starts now. */
const says = async ({ f, prisma }: Test, words: string, at: Room = f.channel, after?: Place): Promise<Place> => {
  const place = await f.speak(at, f.agent.id)
  const threadId = after?.thread.id ?? place.thread.id
  const message = await prisma.message.update({ where: { id: place.message.id }, data: { content: words, threadId } })
  const run = await prisma.run.update({ where: { id: place.run.id }, data: { startedAt: new Date(), threadId } })
  return { ...place, message, run, thread: after?.thread ?? place.thread }
}

/** The agent's reply to it, as a run posts one. */
const replies = async ({ f, prisma }: Test, to: Place) => {
  await prisma.message.create({ data: { agentId: f.agent.id, content: 'Aquí tienes…', role: 'assistant',
    metadata: { postedByRunId: to.run.id }, threadId: to.thread.id } })
  return to
}

type With = { assistant?: boolean; client?: DecisionModelClient; floor?: RunContext['recallFloor']; local?: boolean
  offersReport?: boolean; unattended?: boolean }
const contextOf = async ({ f, prisma, pool }: Test, at: Place,
  { assistant, client, floor, local, offersReport, unattended }: With = {}) => {
  const agentKind = assistant ? 'personal_assistant' : 'shared'
  const channel = await prisma.channel.findUniqueOrThrow({ where: { id: at.channel.id } })
  const actorContext = await prepareLocalFixtureActor(prisma, f.actor())
  const consumedSources = createConsumedSourceSink()
  if (!unattended) consumedSources.openRequestedReads({ messageId: at.message.id, userId: f.user.id,
    scopeKeys: new Set([`channel:${at.channel.id}`, `channel:${f.channel.id}`, `project:${f.a.projectId}`, `user:${f.user.id}`]) })
  const runContext = { agent: { ...f.agent, agentKind, systemSlug: null },
    channel: { ...channel, owningTeamId: f.a.id, systemChannelType: assistant ? agentKind : null }, boundAgentIds: [f.agent.id],
    consumedSources, recallFloor: floor ?? { holdsProjectWriteTools: false }, run: at.run,
    task: { id: randomUUID() } } as unknown as RunContext
  return { actorContext, agentId: f.agent.id, agentKind, channel: runContext.channel, consumedSources,
    ledgerIdentity: null, mayClassify: !local,
    memoryCaptureConfig: { lexicalOnly: true, modelClient: {}, pool, ...(client ? { decisionClient: client } : {}) },
    prisma, realtimeTransport: {}, resolvedBuiltinToolIds: new Set(offersReport ? [NESSIE_SUPPORT_REPORT_TOOL] : []),
    run: { id: at.run.id, interactive: true, messageId: at.message.id, threadId: at.thread.id }, runContext, toolCallId: null,
  } as unknown as BuiltinToolRuntimeContext
}

type Save = { saved: string; kind?: string; replaces?: string }
const saves = (context: BuiltinToolRuntimeContext, { saved, kind, ...input }: Save) =>
  runMemorySaveTool(context, { content: saved, kind: kind ?? 'preference', ...input })

/** One turn in which the agent calls `memory_save` for what the person wrote. */
const wish = async (t: Test, input: Save & With & { said: string; reading?: Reading; at?: Room; after?: Place }) => {
  const { after, assistant, at, client, floor, local, offersReport, reading, said, unattended, ...save } = input
  const place = await says(t, said, at, after)
  const context = await contextOf(t, place,
    { assistant, client: client ?? (reading ? jev(reading) : undefined), floor, local, offersReport, unattended })
  return { context, place, text: await saves(context, save) }
}

/** A later turn's recall, with the receipt run setup writes for what the model is shown. */
const told = async (t: Test, at: Place, using?: BuiltinToolRuntimeContext) => {
  const { f, prisma, pool } = t
  const context = using ?? await contextOf(t, at)
  const recalled = await retrieveRunRecall({ learnedMemory: null, prisma, searchConfig: { lexicalOnly: true, modelClient: {}, pool } } as never,
    context.runContext!, { actorContext: context.actorContext, interactive: true, messageId: at.message.id } as never, 'unrelated',
    { kind: 'local', organizationId: f.org.id, userId: f.user.id })
  await markRecallsInjected(recalled.memories.flatMap(memory => memory.recallId ? [memory.recallId] : []), at.run.id, pool)
  const shown = new Map(recalled.memories.map(memory => [memory.id, memory.content]))
  return (recalled.selected?.preferences ?? []).map(entry => shown.get(entry.id))
}

const kept = async ({ f, prisma }: Test) => (await prisma.thought.findMany({
  where: { organizationId: f.org.id, deletedAt: null }, orderBy: { createdAt: 'asc' } })).map(row => row.content)
const metadataOf = async (prisma: PrismaClient, content: string) => (await prisma.thought.findFirstOrThrow({
  where: { content } })).metadata as Record<string, unknown>
/** What was recorded about a memory, oldest first: `thought_audit_logs`, which no recall or memory page reads. */
const history = async ({ f, prisma }: Test, content: string, action: string) => (await prisma.thoughtAuditLog.findMany({
  where: { action, thought: { content, organizationId: f.org.id } }, orderBy: { createdAt: 'asc' } }))
  .map(({ actorId, diff }) => ({ actorId, ...diff as Record<string, unknown> }))
const publicRoom = async ({ f, prisma }: Test) => {
  const room = await prisma.channel.create({ data: { organizationId: f.org.id, teamId: f.a.id, projectId: f.a.projectId,
    type: 'standard', visibility: 'public', label: 'Room', slug: randomUUID(),
    members: { create: f.people.map(person => ({ userId: person.id })) } } })
  await prisma.agentBinding.create({ data: { agentId: f.agent.id, channelId: room.id } })
  return room
}

const SHORTER = 'Prefiere respuestas más cortas.'

dbTest('the same wish in another language is kept once and counts as their newest word', () => fixture(async (t) => {
  const { f, prisma } = t
  const shorter = await f.save(SHORTER)
  await prisma.thought.update({ where: { id: shorter.id }, data: { createdAt: new Date(1_000) } })
  for (let index = 0; index < MAX_STATED_PREFERENCES; index++) await f.save(`Česky, ${index}.`)
  assert.ok(!(await told(t, await says(t, 'co je v kalendáři?'))).includes(shorter.content), 'newer ones fill the list')
  const { text } = await wish(t, { said: 'plz shrter anwsers', saved: 'Wants shorter answers.',
    reading: { held: { [shorter.content]: ['same', 0.97] } } })
  assert.match(text, new RegExp(`^Already remembered.*\\(memory ${shorter.id}\\)`))
  assert.match(text, new RegExp(`call memory_save again with the whole of it and replaces: "${shorter.id}"`))
  assert.doesNotMatch(text, /Prefiere/, 'what it says is opened with memory_read, which keeps its source')
  assert.deepEqual((await history(t, SHORTER, 'save_checked')).map(({ held, outcome }) => ({ held, outcome })),
    [{ held: { [shorter.id]: { choice: 'same', p: 0.97 } }, outcome: 'held' }], 'kept to measure the threshold by')
  assert.equal((await kept(t)).length, MAX_STATED_PREFERENCES + 1)
  assert.equal((await told(t, await says(t, 'a zítra?')))[0], shorter.content)
}))

dbTest('the agent names the wish a new one changes, and no later turn is told the old one', () => fixture(async (t) => {
  const { f, prisma } = t
  const shorter = await f.save(SHORTER)
  const czech = await f.save('Odpovídat vždycky česky.')
  const asked: Asked[] = []
  const { text } = await wish(t, { said: 'mejor con todo el detalle a partir de ahora', replaces: `[memory ${shorter.id}]`,
    saved: 'Ahora prefiere respuestas detalladas.', client: jev({ held: { [shorter.content]: ['replaces', 0.6] } }, asked) })
  assert.match(text, new RegExp(`It replaces memory ${shorter.id}, which no longer counts: tell them`))
  assert.deepEqual(Object.keys(asked[0]!.questions), ['m1', 'm2', 'lasting', 'theirs', 'missed'])
  assert.equal((asked[0]!.state['held'] as Record<string, string>)['m1'], shorter.content, 'the named one first')
  assert.deepEqual(new Set(await told(t, await says(t, 'hola'))), new Set(['Ahora prefiere respuestas detalladas.', czech.content]))
  const old = await prisma.thought.findUniqueOrThrow({ where: { id: shorter.id } })
  assert.ok(old.deletedAt)
  const next = await prisma.thought.findFirstOrThrow({ where: { content: 'Ahora prefiere respuestas detalladas.' } })
  assert.equal((next.metadata as Record<string, unknown>)['supersedes'], shorter.id)
  assert.deepEqual((await history(t, SHORTER, 'replaced')).map(({ actorId, nextId, requestedBy }) => [actorId, nextId, requestedBy]),
    [[f.agent.id, next.id, f.user.id]])
}))

dbTest('told to the Personal Assistant, a changed wish takes the place of the old one', () => fixture(async (t) => {
  const { f } = t
  const home = { assistant: true, floor: { holdsProjectWriteTools: false, privateTodoScope: {
    agentId: f.agent.id, coreAgentId: f.agent.id, homeChannelId: f.channel.id, principalUserId: f.user.id } } }
  const first = await wish(t, { ...home, said: 'Prefiero respuestas más cortas, por favor.', saved: SHORTER })
  const id = /memory ([0-9a-f-]{36})/.exec(first.text)?.[1]
  const { text } = await wish(t, { ...home, after: first.place, said: 'mejor cn todo el detalle', replaces: id,
    saved: 'Ahora prefiere respuestas detalladas.' })
  assert.match(text, new RegExp(`It replaces memory ${id}, which no longer counts`))
  assert.deepEqual(await kept(t), ['Ahora prefiere respuestas detalladas.'])
}))

dbTest('a run told the wish it then replaces goes on to answer, and one told a forgotten wish does not', () => fixture(async (t) => {
  const { f, prisma, pool } = t
  for (const assistant of [false, true]) {
    const shorter = await f.save(SHORTER)
    const at = await says(t, 'mejor cn todo el detalle')
    const context = await contextOf(t, at, { assistant })
    assert.ok((await told(t, at, context)).includes(SHORTER))
    // What a run does before every model call: each source it read has to be readable still.
    const asksTheModelAgain = () => authorizeContextSources({ prisma, searchConfig: { lexicalOnly: true, modelClient: {}, pool } } as never,
      { actorContext: context.actorContext, interactive: true, messageId: at.message.id } as never, context.runContext!,
      [currentContextSourceReceipt(context.runContext!)])
    await asksTheModelAgain()
    assert.match(await saves(context, { saved: `Todo el detalle, ${assistant}.`, replaces: shorter.id }), /It replaces memory/)
    await asksTheModelAgain()
    const { metadata } = await prisma.thought.findUniqueOrThrow({ where: { id: shorter.id } })
    await prisma.thought.update({ where: { id: shorter.id },
      data: { metadata: { ...metadata as Record<string, string>, remember_admission: 'forgotten' } } })
    await assert.rejects(asksTheModelAgain(), /withdrawn/)
  }
}))

dbTest('what the person did not say, and an exception, take no held wish away', () => fixture(async (t) => {
  const shorter = await t.f.save(SHORTER)
  // Something the agent read on the way says what they want; their own message is about the mail.
  const read = await wish(t, { said: 'resume mis correos plz', saved: 'Ya no quiere respuestas cortas.', replaces: shorter.id,
    reading: { held: { [shorter.content]: ['replaces', 0.97] }, theirs: ['not_theirs', 0.95] } })
  assert.match(read.text, new RegExp(`Memory ${shorter.id} was left as it is and still counts`))
  assert.match(await saves(read.context, { saved: 'Ya no quiere respuestas cortas.', replaces: shorter.id }), /was left as it is/,
    'sending it again changes nothing')
  const legal = await wish(t, { said: 'u smluv klidně dlouze', saved: 'U smluv podrobně.', replaces: shorter.id,
    reading: { held: { [shorter.content]: ['exception', 0.95] } } })
  assert.match(legal.text, new RegExp(`Memory ${shorter.id} still counts too: the new one reads as an exception`))
  assert.deepEqual(await kept(t), [SHORTER, 'Ya no quiere respuestas cortas.', 'U smluv podrobně.'])
  assert.match(await saves(legal.context, { saved: 'U smluv podrobně.', replaces: shorter.id }),
    new RegExp(`It replaces memory ${shorter.id}`), 'the agent heard them, so its second word counts')
  assert.deepEqual(await kept(t), ['Ya no quiere respuestas cortas.', 'U smluv podrobně.'])
}))

dbTest('a change Jev alone sees retires nothing until the agent says so', () => fixture(async (t) => {
  const { f } = t
  const shorter = await f.save(SHORTER)
  const { context, text } = await wish(t, { said: 'a partir de ahora con detalle', saved: 'Prefiere respuestas detalladas.',
    reading: { held: { [shorter.content]: ['replaces', 0.96] } } })
  assert.match(text, new RegExp(`^Saved.*It may change memory ${shorter.id}, which still counts`))
  assert.deepEqual(await kept(t), [shorter.content, 'Prefiere respuestas detalladas.'])
  assert.deepEqual((await history(t, 'Prefiere respuestas detalladas.', 'save_checked')).map(({ held, outcome }) => ({ held, outcome })),
    [{ held: { [shorter.id]: { choice: 'replaces', p: 0.96 } }, outcome: 'new' }])
  const settled = await saves(context, { saved: 'Prefiere respuestas detalladas.', replaces: shorter.id })
  assert.match(settled, new RegExp(`It replaces memory ${shorter.id}`))
  assert.deepEqual(await kept(t), ['Prefiere respuestas detalladas.'])
}))

dbTest('a wish that reads as being about one answer is asked about, never dropped', () => fixture(async (t) => {
  const reading: Reading = { lasting: ['passing', 0.97] }
  const context = await contextOf(t, await says(t, 'tentokrát to dej do tabulky'), { client: jev(reading) })
  assert.match(await saves(context, { saved: 'Answer in a table.' }), /^NOT SAVED/)
  assert.deepEqual(await kept(t), [])
  assert.match(await saves(context, { saved: 'Answer in a table.' }), /^Saved/)
  assert.deepEqual((await history(t, 'Answer in a table.', 'save_checked')).map(({ askedWhetherItLasts, passing }) =>
    [askedWhetherItLasts, passing]), [[true, 0.97]], 'the agent overruled it')
  assert.match(await saves(context, { saved: 'Krátké odpovědi.' }), /^NOT SAVED/, 'settled for that one text only')
  assert.match(await saves(context, { saved: 'Export: nejdřív Docs, pak CSV.', kind: 'procedure' }), /^Saved a procedure/,
    'what the agent found out is not judged by the request it was working on')
}))

dbTest('one already held is not asked about, whatever else the message says', () => fixture(async (t) => {
  const tables = await t.f.save('Prefiere tablas.')
  const { text } = await wish(t, { said: 'esta vez en tabla porfa', saved: 'Wants tables.',
    reading: { held: { [tables.content]: ['same', 0.96] }, lasting: ['passing', 0.95] } })
  assert.match(text, /^Already remembered/)
  assert.deepEqual(await kept(t), [tables.content])
}))

dbTest('two saves of one turn read each other, and forgetting one while it is said again loses nothing', () => fixture(async (t) => {
  const { f, pool } = t
  const context = await contextOf(t, await says(t, 'krátce!'))
  const both = await Promise.all([saves(context, { saved: 'Krátce.' }), saves(context, { saved: 'krátce. ' })])
  assert.deepEqual(both.map((text) => text.split(' ')[0]), ['Saved', 'Already'])
  const shorter = await f.save(SHORTER)
  const forgotten = async (saving: () => Promise<{ text: string }>, id: string) => {
    const client = await pool.connect()
    try {
      await client.query('BEGIN')
      await client.query('UPDATE thoughts SET deleted_at = now() WHERE id = $1::uuid', [id])
      const said = saving()
      await delay(400)
      await client.query('COMMIT')
      return (await said).text
    } finally { client.release() }
  }
  assert.match(await forgotten(() => wish(t, { said: 'más corto', saved: SHORTER }), shorter.id), /^Saved/)
  const again = (await t.prisma.thought.findFirstOrThrow({ where: { content: SHORTER, deletedAt: null } })).id
  assert.match(await forgotten(() => wish(t, { said: 'corto, te digo', saved: 'Respuestas cortas.',
    reading: { held: { [SHORTER]: ['same', 0.97] } } }), again), /^Saved/)
  assert.deepEqual(await kept(t), ['Krátce.', 'Respuestas cortas.'])
}))

dbTest('doubt, a failing Jev, no Jev and a run whose evidence stays on its computer save it as before', () => fixture(async (t) => {
  const shorter = await t.f.save(SHORTER)
  const unsure: Reading = { held: { [shorter.content]: ['same', 0.7] }, lasting: ['passing', 0.8] }
  const asked: Asked[] = []
  await wish(t, { said: 'kratší', saved: 'Keep it brief.', reading: unsure })
  await wish(t, { said: 'kratší!', saved: 'Keep it very brief.', client: { evaluate: async () => { throw new Error('ledger down') } } })
  await wish(t, { said: 'kratší!!', saved: 'Keep it extremely brief.' })
  await wish(t, { said: 'kratší!!!', saved: 'One line.', local: true, client: jev({ lasting: ['passing', 0.99] }, asked) })
  assert.equal(asked.length, 0)
  assert.deepEqual(await kept(t), [shorter.content, 'Keep it brief.', 'Keep it very brief.', 'Keep it extremely brief.', 'One line.'])
}))

dbTest('a wish said in a room and one said alone are kept apart', () => fixture(async (t) => {
  const { f } = t
  const room = await publicRoom(t)
  const alone = await f.save(SHORTER)
  const asked: Asked[] = []
  await wish(t, { said: 'kratší odpovědi tady', saved: 'Krátké odpovědi v této místnosti.', at: room, client: jev({}, asked) })
  // Said alone, it is their own: the room's wish neither stands in for it nor is retired by it.
  await wish(t, { said: 'krátké odpovědi', saved: 'Krátké odpovědi.', client: jev({}, asked) })
  assert.deepEqual(asked.map(({ state }) => Object.values(state['held'] as object)), [[], [alone.content]])
  const inRoom = await t.prisma.thought.findFirstOrThrow({ where: { content: 'Krátké odpovědi v této místnosti.' } })
  const { text } = await wish(t, { said: 'actually, long ones', saved: 'Prefers long answers.', replaces: inRoom.id })
  assert.match(text, new RegExp(`Memory ${inRoom.id} was left as it is`))
  assert.deepEqual(await kept(t), [alone.content, inRoom.content, 'Krátké odpovědi.', 'Prefers long answers.'])
  for (const replaces of ['the short one', `not ${inRoom.id}`, `${alone.id}, ${inRoom.id}`]) {
    await assert.rejects(wish(t, { said: 'nic', saved: 'Cokoli.', replaces }), /id of one memory/)
  }
}))

dbTest('one the memory service also keeps is corrected there, not from a chat', () => fixture(async (t) => {
  const shorter = await t.f.save(SHORTER, { remember_revision_id: randomUUID() })
  const { text } = await wish(t, { said: 'largas', saved: 'Prefiere respuestas largas.', replaces: shorter.id })
  assert.match(text, /was left as it is/)
  const facts = await wish(t, { said: 'účetní je v Brně', saved: 'The accountant is in Brno.', kind: 'knowledge' })
  const id = /memory ([0-9a-f-]{36})/.exec(facts.text)![1]!
  await t.prisma.$executeRaw`UPDATE thoughts SET metadata = metadata || '{"remember_revision_id":"r1"}'::jsonb WHERE id = ${id}::uuid`
  const moved = await wish(t, { said: 'do Ostravy', saved: 'The accountant is in Ostrava.', kind: 'knowledge', replaces: id })
  assert.match(moved.text, /was left as it is/)
  assert.equal((await kept(t)).length, 4)
}))

dbTest('a wish the last reply went without is followed strictly, and reported when it keeps happening', () => fixture(async (t) => {
  const { f, pool, prisma } = t
  const shorter = await f.save(SHORTER)
  const again: Reading = { held: { [shorter.content]: ['same', 0.97] }, missed: ['missed', 0.95] }
  const start = await says(t, 'qué tal la factura?')
  assert.deepEqual(await told(t, start), [shorter.content])
  await replies(t, start)
  const ask = (said: string, offersReport = true) =>
    wish(t, { said, saved: 'Respuestas más cortas.', reading: again, offersReport, after: start })
  const first = await ask('te dije MAS CORTO joder')
  assert.match(first.text, /had to ask again, so follow it strictly/)
  assert.doesNotMatch(first.text, /fault worth reporting/)
  // The same message read twice, by a retried job, is one complaint.
  assert.doesNotMatch(await saves(first.context, { saved: 'Respuestas más cortas.' }), /fault worth reporting/)
  // The run above was told by the save itself, so ignoring it again is the model's doing too.
  await replies(t, first.place)
  const second = await ask('otra vez un tocho...')
  assert.match(second.text, new RegExp(`fault worth reporting: offer it with ${NESSIE_SUPPORT_REPORT_TOOL}`))
  await replies(t, second.place)
  const third = await ask('krátce prosím!', false)
  assert.match(third.text, /follow it strictly/)
  assert.doesNotMatch(third.text, /fault worth reporting/, 'nothing is offered that the run cannot do')
  assert.equal((await metadataOf(prisma, shorter.content))['repeat_count'], 4)
  assert.deepEqual((await history(t, SHORTER, 'asked_again')).map(({ actorId, cause, messageId }) => [actorId, cause, messageId]),
    [first, second, third].map(({ place }) => [f.user.id, 'not_followed', place.message.id]))
  assert.deepEqual(await recordAskedAgain(pool, { cause: 'not_followed', messageId: randomUUID(), runId: randomUUID(),
    thoughtId: shorter.id, userId: f.other.id }), { recorded: true, times: 1 }, "a colleague's complaint is their own")
  // Only the last month counts, so an old complaint does not call a new one a habit.
  await prisma.thoughtAuditLog.updateMany({ where: { action: 'asked_again', thoughtId: shorter.id },
    data: { createdAt: new Date(Date.now() - 31 * 86_400_000) } })
  await replies(t, third.place)
  const later = await ask('zase dlouhý')
  assert.match(later.text, /follow it strictly/)
  assert.doesNotMatch(later.text, /fault worth reporting/)
}))

dbTest('a complaint that also changes the wish is still a complaint', () => fixture(async (t) => {
  const shorter = await t.f.save(SHORTER)
  const start = await says(t, 'qué tal la factura?')
  await told(t, start)
  await replies(t, start)
  const { text } = await wish(t, { said: 'dije CORTO, tres frases max!!', saved: 'Tres frases como máximo.', replaces: shorter.id,
    reading: { held: { [shorter.content]: ['replaces', 0.96] }, missed: ['missed', 0.96] }, after: start })
  assert.match(text, new RegExp(`It replaces memory ${shorter.id}.*had to ask again`))
  assert.deepEqual((await history(t, 'Tres frases como máximo.', 'asked_again')).map(({ cause }) => cause), ['not_followed'])
}))

dbTest('saying a saved wish again without a missed reply is no complaint', () => fixture(async (t) => {
  const shorter = await t.f.save(SHORTER)
  const start = await replies(t, await says(t, 'qué tal?'))
  const held = { [shorter.content]: ['same', 0.97] as ['same', number] }
  const fine = await wish(t, { said: 'gracias, así está perfecto', saved: 'Respuestas cortas.', reading: { held }, after: start })
  assert.doesNotMatch(fine.text, /again, so/)
  // A complaint with no reply of ours before it names nothing that went wrong.
  const unfounded = await wish(t, { said: 'KRATŠÍ', saved: 'Krátce.', reading: { held, missed: ['missed', 0.96] } })
  assert.doesNotMatch(unfounded.text, /again, so/)
  assert.deepEqual(await history(t, SHORTER, 'asked_again'), [])
}))

dbTest('a wish this run keeps out is saved again rather than called remembered', () => fixture(async (t) => {
  const { f, prisma } = t
  // Saved while the agent was reading something only they may open, so a run that may write to the project keeps it out.
  await prisma.runBasisScope.create({ data: { runId: f.run.id, organizationId: f.org.id, scopeType: 'user', scopeId: f.user.id } })
  const shorter = await f.save(SHORTER)
  const asked: Asked[] = []
  const { text } = await wish(t, { said: 'kratší, už jsem to psal', saved: 'Krátké odpovědi.', client: jev({}, asked),
    floor: { holdsProjectWriteTools: true } })
  assert.match(text, /^Saved/)
  assert.deepEqual(asked[0]?.state['held'], {})
  assert.match((await wish(t, { said: 'más corto!', saved: SHORTER, floor: { holdsProjectWriteTools: true } })).text, /^Saved/,
    'nor is it remembered for being the same words')
  assert.deepEqual(await kept(t), [shorter.content, 'Krátké odpovědi.', SHORTER])
}))

dbTest('the reply before the complaint tells a memory never shown from one shown and ignored', () => fixture(async (t) => {
  const { f, prisma } = t
  const answered = await says(t, 'jak je na tom faktura?')
  await replies(t, answered)
  const complaint = (await says(t, 'kratší!', f.channel, answered)).message
  const shorter = await f.save(SHORTER)
  const trace = (extra: Partial<Parameters<typeof traceUnfollowedMemory>[1]> = {}) => traceUnfollowedMemory(prisma, {
    agentId: f.agent.id, complaint, heldSince: new Date(1_000), mayHaveBeenKeptOut: false, memoryId: shorter.id,
    threadId: answered.thread.id, toldRunIds: [], userId: f.user.id, ...extra }).then((found) => found?.cause ?? null)
  assert.equal(await trace({ heldSince: shorter.createdAt }), null, 'the reply was written before it was saved')
  assert.equal(await trace(), 'not_shown')
  assert.equal(await trace({ mayHaveBeenKeptOut: true }), null, 'it may have been kept out on purpose')
  assert.equal(await trace({ toldRunIds: [answered.run.id] }), 'not_followed', 'the save itself told it')
  await told(t, answered)
  assert.equal(await trace(), 'not_followed')
  const found = await f.save('Účetní je v Brně.')
  assert.equal(await trace({ memoryId: found.id }), 'not_shown')
  await prisma.thoughtRecall.create({ data: { queryText: 'účetní', rankPosition: 1, runId: answered.run.id, thoughtId: found.id,
    wasReferenced: true } })
  assert.equal(await trace({ memoryId: found.id }), 'not_followed', 'the run found it by a search of its own')
  assert.equal(await trace({ userId: f.other.id }), null, "a colleague's answer is not theirs")
  // Something else they wrote stands between, so the reply they mean is not known.
  assert.equal(await trace({ complaint: (await says(t, 'a ještě něco', f.channel, answered)).message }), null)
  await prisma.run.update({ where: { id: answered.run.id }, data: { personalInferenceSnapshot: { plan: 'theirs' } } })
  assert.equal(await trace(), null, 'a run on their own plan is never told these')
}))

dbTest('knowledge told twice in a room is one memory, and the agent replaces a corrected one', () => fixture(async (t) => {
  const first = await wish(t, { said: 'účetní je v Brně', saved: 'The accountant is in Brno.', kind: 'knowledge', reading: {} })
  const id = /memory ([0-9a-f-]{36})/.exec(first.text)![1]!
  const twice = await wish(t, { said: 'btw účtní sedí v brně', saved: 'Účetní sídlí v Brně.', kind: 'knowledge',
    reading: { held: { 'The accountant is in Brno.': ['same', 0.98] } } })
  assert.match(twice.text, new RegExp(`^Already remembered in this conversation \\(memory ${id}\\)\\.`))
  assert.doesNotMatch(twice.text, /had to ask/, 'a fact said twice is no complaint')
  const method = await wish(t, { said: 'jak mu to poslat?', saved: 'Send it by post.', kind: 'procedure', replaces: id })
  assert.match(method.text, /was left as it is/, 'a way of working takes the place of no fact')
  const alone = await wish(t, { said: 'přestěhoval se', saved: 'The accountant is in Plzeň.', kind: 'knowledge', replaces: id,
    unattended: true })
  assert.match(alone.text, /was left as it is/, 'nobody is asking, so nothing is taken away')
  const moved = await wish(t, { said: 'přestěhoval se do Ostravy', saved: 'The accountant moved to Ostrava.', kind: 'knowledge',
    replaces: id })
  assert.match(moved.text, new RegExp(`It replaces memory ${id}`))
  assert.deepEqual(await kept(t), ['Send it by post.', 'The accountant is in Plzeň.', 'The accountant moved to Ostrava.'])
}))

dbTest('what one person is remembered by is never compared with, or merged into, what another is', () => fixture(async (t) => {
  const { f, prisma, pool } = t
  const room = await publicRoom(t)
  const at = await f.speak(room, f.agent.id)
  const vector = Array.from({ length: 1024 }, (_, index) => index === 0 ? 1 : 0)
  const about = async (content: string, userId: string, at_ = at) => {
    const row = await f.save(content, { memory_origin: 'post_run_consolidation', kind: 'knowledge', subject_user_id: userId }, at_, 'fact')
    await prisma.$executeRaw`UPDATE thoughts SET embedding = ${`[${vector.join(',')}]`}::vector, embedding_model = 'test' WHERE id = ${row.id}::uuid`
    return row
  }
  const theirs = await about('Prefers calls.', f.other.id)
  const held = (subjectUserId?: string | null) => loadHeldMemories(pool, { audienceId: room.id, audienceType: 'channel',
    channelId: room.id, embedding: null, embeddingModel: 'test', kind: 'knowledge', organizationId: f.org.id, subjectUserId, teamId: f.a.id })
  assert.deepEqual((await held(f.user.id)).map(({ id }) => id), [])
  assert.deepEqual((await held(f.other.id)).map(({ id }) => id), [theirs.id])
  assert.deepEqual((await held(null)).map(({ id }) => id), [], 'nor is one about nobody in particular')
  assert.deepEqual((await held()).map(({ id, kind }) => [id, kind]), [[theirs.id, 'knowledge']])
  const filing = { about: null, audienceId: room.id, audienceType: 'channel', cardSlot: null, embedding: vector, embeddingModel: 'test',
    kind: 'knowledge' as const, organizationId: f.org.id, teamId: f.a.id }
  assert.deepEqual(await decideMemoryMerge(pool, { ...filing, subjectUserId: f.user.id }), { action: 'insert' })
  assert.deepEqual(await decideMemoryMerge(pool, { ...filing, subjectUserId: f.other.id }), { action: 'update', thoughtId: theirs.id })

  // What they told another agent is that agent's to follow, however near the wording.
  const [elsewhere] = await seedOtherAgentPreferences(prisma, f, 1)
  await prisma.$executeRaw`UPDATE thoughts SET embedding = ${`[${vector.join(',')}]`}::vector, embedding_model = 'test' WHERE id = ${elsewhere!.id}::uuid`
  const own = { ...filing, agentId: f.agent.id, audienceId: f.user.id, audienceType: 'user', channelId: f.channel.id,
    kind: 'preference' as const }
  assert.deepEqual(await decideMemoryMerge(pool, own), { action: 'insert' })
  // Nor is it read back in another conversation, so a general wish said there is not "already held".
  const here = await f.save('Krátce.')
  await prisma.$executeRaw`UPDATE thoughts SET embedding = ${`[${vector.join(',')}]`}::vector, embedding_model = 'test' WHERE id = ${here.id}::uuid`
  assert.deepEqual(await decideMemoryMerge(pool, { ...own, channelId: room.id }), { action: 'insert' })
  assert.deepEqual(await decideMemoryMerge(pool, { ...own, channelId: room.id, supersedes: [here.id] }), { action: 'insert' })
  assert.deepEqual(await decideMemoryMerge(pool, own), { action: 'update', thoughtId: here.id })
}))

dbTest('a wish is compared with every one that counts here, and a run is told as many as the block holds', () => fixture(async (t) => {
  const { f, prisma, pool } = t
  for (let index = 0; index < MAX_STATED_PREFERENCES + 3; index++) await f.save(`Preference ${index}`)
  const place = await says(t, 'cokoli')
  const asked: Asked[] = []
  const context = await contextOf(t, place, { client: jev({}, asked) })
  await saves(context, { saved: 'Něco nového.' })
  assert.equal(Object.keys(asked[0]?.state['held'] as object).length, MAX_STATED_PREFERENCES + 3)
  assert.equal(asked[0]?.usage.systemComponent, 'memory-save', 'paid for as the save it belongs to')
  assert.equal((await recallStatedPreferences({ learnedMemory: null, prisma, searchConfig: { lexicalOnly: true, modelClient: {} as never, pool } },
    context.runContext!, { actorContext: context.actorContext, interactive: true, messageId: place.message.id },
    { entitlements: { kind: 'local', organizationId: f.org.id, userId: f.user.id }, facts: runDelegationFacts(context.runContext!),
      holdsProjectWriteTools: false })).length, MAX_STATED_PREFERENCES)
  assert.ok((await told(t, await says(t, 'a dál?'))).length > 5)
}))
