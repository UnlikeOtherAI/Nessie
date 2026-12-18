import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import { Pool } from 'pg'
import { decideMemoryMerge, loadHeldMemories, markRecallsInjected, restateMemory, withTransaction } from '@nessie/memory'
import type { DecisionAnswer, DecisionModelClient } from '@nessie/runtime'
import { NESSIE_SUPPORT_REPORT_TOOL } from '@nessie/schemas'
import { cleanLocalMemory, seedLocalMemory, seedOtherAgentPreferences, type LocalMemoryFixture } from '../../../packages/runtime/test/explicit-personal-thought-fixture.js'
import { prepareLocalFixtureActor } from '../../test-harness/local-human-authority.js'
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
type Room = { id: string; visibility: string }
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
}
const answer = ([choice, probability]: [string, number]): DecisionAnswer =>
  ({ type: 'choice', choice, probabilities: { [choice]: probability } })
const jev = (reading: Reading, asked: Asked[] = []): DecisionModelClient => ({ evaluate: async (input) => {
  asked.push(input)
  const held = input.state['held'] as Record<string, string>
  return Object.fromEntries(Object.keys(input.questions).map((id) => [id, answer(
    id === 'lasting' ? reading.lasting ?? ['lasting', 0.99]
      : id === 'missed' ? reading.missed ?? ['no', 0.95]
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

type With = { client?: DecisionModelClient; floor?: RunContext['recallFloor']; local?: boolean; offersReport?: boolean }
const contextOf = async ({ f, prisma, pool }: Test, at: Place, { client, floor, local, offersReport }: With = {}) => {
  const channel = await prisma.channel.findUniqueOrThrow({ where: { id: at.channel.id } })
  const actorContext = await prepareLocalFixtureActor(prisma, f.actor())
  const consumedSources = createConsumedSourceSink()
  consumedSources.openRequestedReads({ messageId: at.message.id, userId: f.user.id,
    scopeKeys: new Set([`channel:${at.channel.id}`, `channel:${f.channel.id}`, `project:${f.a.projectId}`, `user:${f.user.id}`]) })
  const runContext = { agent: { ...f.agent, agentKind: 'shared', systemSlug: null },
    channel: { ...channel, owningTeamId: f.a.id, systemChannelType: null }, boundAgentIds: [f.agent.id],
    consumedSources, recallFloor: floor ?? { holdsProjectWriteTools: false }, run: at.run,
    task: { id: randomUUID() } } as unknown as RunContext
  return { actorContext, agentId: f.agent.id, agentKind: 'shared', channel: runContext.channel, consumedSources,
    ledgerIdentity: null, mayClassify: !local,
    memoryCaptureConfig: { lexicalOnly: true, modelClient: {}, pool, ...(client ? { decisionClient: client } : {}) },
    prisma, realtimeTransport: {}, resolvedBuiltinToolIds: new Set(offersReport ? [NESSIE_SUPPORT_REPORT_TOOL] : []),
    run: { id: at.run.id, interactive: true, messageId: at.message.id, threadId: at.thread.id }, runContext, toolCallId: null,
  } as unknown as BuiltinToolRuntimeContext
}

type Save = { saved: string; kind?: string; replaces?: string }
const saves = (context: BuiltinToolRuntimeContext, { saved, kind, ...input }: Save & { confirmed?: boolean }) =>
  runMemorySaveTool(context, { content: saved, kind: kind ?? 'preference', ...input })

/** One turn in which the agent calls `memory_save` for what the person wrote. */
const wish = async (t: Test, input: Save & With & { said: string; reading?: Reading; at?: Room; after?: Place }) => {
  const { after, at, client, floor, local, offersReport, reading, said, ...save } = input
  const place = await says(t, said, at, after)
  const context = await contextOf(t, place, { client: client ?? (reading ? jev(reading) : undefined), floor, local, offersReport })
  return { context, place, text: await saves(context, save) }
}

/** A later turn's recall, with the receipt run setup writes for what the model is shown. */
const told = async (t: Test, at: Place) => {
  const { f, prisma, pool } = t
  const context = await contextOf(t, at)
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
  assert.match(text, new RegExp(`Already remembered.*${shorter.id}.*"Prefiere respuestas más cortas\\."`))
  assert.match(text, new RegExp(`call memory_save again with the whole of it and replaces: "${shorter.id}"`))
  assert.equal((await kept(t)).length, MAX_STATED_PREFERENCES + 1)
  assert.equal((await told(t, await says(t, 'a zítra?')))[0], shorter.content)
}))

dbTest('the agent names the wish a new one changes, and no later turn is told the old one', () => fixture(async (t) => {
  const { f, prisma } = t
  const shorter = await f.save(SHORTER)
  const czech = await f.save('Odpovídat vždycky česky.')
  const asked: Asked[] = []
  const { text } = await wish(t, { said: 'mejor con todo el detalle a partir de ahora', replaces: `[memory ${shorter.id}]`,
    saved: 'Ahora prefiere respuestas detalladas.', client: jev({}, asked) })
  assert.match(text, new RegExp(`It replaces memory ${shorter.id}, which no longer counts`))
  assert.equal(asked.length, 0, 'the agent heard them, so nobody else is asked')
  assert.deepEqual(new Set(await told(t, await says(t, 'hola'))), new Set(['Ahora prefiere respuestas detalladas.', czech.content]))
  const old = await prisma.thought.findUniqueOrThrow({ where: { id: shorter.id } })
  assert.ok(old.deletedAt)
  assert.equal((await metadataOf(prisma, 'Ahora prefiere respuestas detalladas.'))['supersedes'], shorter.id)
}))

dbTest('a change Jev alone sees retires nothing until the agent says so', () => fixture(async (t) => {
  const { f, prisma } = t
  const shorter = await f.save(SHORTER)
  const { context, text } = await wish(t, { said: 'a partir de ahora con detalle', saved: 'Prefiere respuestas detalladas.',
    reading: { held: { [shorter.content]: ['replaces', 0.96] } } })
  assert.match(text, new RegExp(`^Saved.*may change what was saved before \\(memory ${shorter.id}\\): "Prefiere`))
  assert.deepEqual(await kept(t), [shorter.content, 'Prefiere respuestas detalladas.'])
  assert.deepEqual((await metadataOf(prisma, 'Prefiere respuestas detalladas.'))['save_check'],
    { held: { [shorter.id]: { choice: 'replaces', p: 0.96 } } }, 'kept to measure the threshold by')
  const settled = await saves(context, { saved: 'Prefiere respuestas detalladas.', replaces: shorter.id })
  assert.match(settled, new RegExp(`It replaces memory ${shorter.id}`))
  assert.deepEqual(await kept(t), ['Prefiere respuestas detalladas.'])
}))

dbTest('a wish that reads as being about one answer is asked about, never dropped', () => fixture(async (t) => {
  const { prisma } = t
  const reading: Reading = { lasting: ['passing', 0.97] }
  const asked: Asked[] = []
  const place = await says(t, 'tentokrát to dej do tabulky')
  const context = await contextOf(t, place, { client: jev(reading, asked) })
  assert.match(await saves(context, { saved: 'Answer in a table.', confirmed: true }), /^Not saved yet/,
    'a confirmation of a question nobody asked is no answer')
  assert.deepEqual(await kept(t), [])
  assert.match(await saves(context, { saved: 'Answer in a table.', confirmed: true }), /^Saved/)
  assert.equal(asked.length, 1)
  assert.equal((await metadataOf(prisma, 'Answer in a table.'))['save_confirmed'], true)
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
  await assert.rejects(wish(t, { said: 'nic', saved: 'Cokoli.', replaces: 'the short one' }), /id of one memory/)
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
  const { prisma } = t
  const shorter = await t.f.save(SHORTER)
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
  const metadata = await metadataOf(prisma, shorter.content)
  assert.equal(metadata['repeat_count'], 4)
  assert.deepEqual((metadata['asked_again'] as { cause: string; message_id: string }[]).map(({ cause, message_id }) => [cause, message_id]),
    [first, second, third].map(({ place }) => ['not_followed', place.message.id]))
  // Only the last month counts, so an old complaint does not call a new one a habit.
  const later = await withTransaction(t.pool, (db) => restateMemory(db, { now: new Date(Date.now() + 31 * 86_400_000),
    askedAgain: { cause: 'not_followed', messageId: randomUUID() }, runId: randomUUID(), thoughtId: shorter.id }))
  assert.deepEqual(later, { recorded: true, timesAskedAgain: 1 })
}))

dbTest('saying a saved wish again without a missed reply is no complaint', () => fixture(async (t) => {
  const { f, prisma } = t
  const shorter = await f.save(SHORTER)
  const start = await replies(t, await says(t, 'qué tal?'))
  const held = { [shorter.content]: ['same', 0.97] as ['same', number] }
  const fine = await wish(t, { said: 'gracias, así está perfecto', saved: 'Respuestas cortas.', reading: { held }, after: start })
  assert.doesNotMatch(fine.text, /again, so/)
  // A complaint with no reply of ours before it names nothing that went wrong.
  const unfounded = await wish(t, { said: 'KRATŠÍ', saved: 'Krátce.', reading: { held, missed: ['missed', 0.96] } })
  assert.doesNotMatch(unfounded.text, /again, so/)
  assert.equal((await metadataOf(prisma, shorter.content))['asked_again'], undefined)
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
  assert.deepEqual(await kept(t), [shorter.content, 'Krátké odpovědi.'])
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
  assert.match(twice.text, new RegExp(`^Already remembered in this conversation \\(memory ${id}\\): "The accountant`))
  assert.doesNotMatch(twice.text, /had to ask/, 'a fact said twice is no complaint')
  const moved = await wish(t, { said: 'přestěhoval se do Ostravy', saved: 'The accountant moved to Ostrava.', kind: 'knowledge',
    replaces: id })
  assert.match(moved.text, new RegExp(`It replaces memory ${id}`))
  assert.deepEqual(await kept(t), ['The accountant moved to Ostrava.'])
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
  const held = (subjectUserId: string | null) => loadHeldMemories(pool, { audienceId: room.id, audienceType: 'channel',
    channelId: room.id, embedding: null, embeddingModel: 'test', kind: 'knowledge', organizationId: f.org.id, subjectUserId, teamId: f.a.id })
  assert.deepEqual((await held(f.user.id)).map(({ id }) => id), [])
  assert.deepEqual((await held(f.other.id)).map(({ id }) => id), [theirs.id])
  const filing = { about: null, audienceId: room.id, audienceType: 'channel', cardSlot: null, embedding: vector, embeddingModel: 'test',
    kind: 'knowledge' as const, organizationId: f.org.id, teamId: f.a.id }
  assert.deepEqual(await decideMemoryMerge(pool, { ...filing, subjectUserId: f.user.id }), { action: 'insert' })
  assert.deepEqual(await decideMemoryMerge(pool, { ...filing, subjectUserId: f.other.id }), { action: 'update', thoughtId: theirs.id })

  // What they told another agent is that agent's to follow, however near the wording.
  const [elsewhere] = await seedOtherAgentPreferences(prisma, f, 1)
  await prisma.$executeRaw`UPDATE thoughts SET embedding = ${`[${vector.join(',')}]`}::vector, embedding_model = 'test' WHERE id = ${elsewhere!.id}::uuid`
  const own = { ...filing, audienceId: f.user.id, audienceType: 'user', kind: 'preference' as const }
  assert.deepEqual(await decideMemoryMerge(pool, { ...own, agentId: f.agent.id }), { action: 'insert' })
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
