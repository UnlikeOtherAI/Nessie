import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import { Pool } from 'pg'
import { captureThought } from '@nessie/memory'
import { EMBEDDING_DIMENSIONS, globalAgentHomeKey } from '@nessie/schemas'
import { cleanLocalMemory, seedLocalMemory, seedOtherAgentPreferences, type LocalMemoryFixture } from '../../../packages/runtime/test/explicit-personal-thought-fixture.js'
import { changeLocalMemory } from '../../../api/src/services/agent-local-memories.js'
import { prepareLocalFixtureActor } from '../../test-harness/local-human-authority.js'
import { estimateMessagesTokens } from '../../src/run/context-management.js'
import { buildMemoryContext, retrieveRunRecall } from '../../src/run/execute/memory.js'
import { createConsumedSourceSink } from '../../src/run/execute/disclosure-basis.js'
import { MAX_STATED_PREFERENCES } from '../../src/run/execute/personal-preference-recall.js'
import type { RunContext } from '../../src/run/execute/types.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const fixture = async (body: (f: LocalMemoryFixture, prisma: PrismaClient, pool: Pool) => Promise<void>) => {
  const prisma = new PrismaClient()
  const pool = new Pool({ connectionString: process.env.DATABASE_URL })
  const f = await seedLocalMemory(prisma)
  try { await body(f, prisma, pool) } finally {
    try { await cleanLocalMemory(prisma, f) } finally { await pool.end(); await prisma.$disconnect() }
  }
}

type Place = Awaited<ReturnType<LocalMemoryFixture['speak']>>
const embedded = [1, ...Array<number>(EMBEDDING_DIMENSIONS - 1).fill(0)]

/** One later turn: the same person, by default, asking something unrelated. */
const turn = async (f: LocalMemoryFixture, prisma: PrismaClient, pool: Pool, input: {
  interactive?: boolean; userId?: string; teamId?: string; organizationId?: string; omitSelectedTeam?: boolean
  at?: Place; context?: Partial<RunContext>; agent?: Partial<RunContext['agent']>; systemChannelType?: string; dmKey?: string
  options?: Parameters<typeof retrieveRunRecall>[5]; searchDown?: boolean
} = {}) => {
  const at = input.at ?? { channel: f.channel, message: f.message, run: f.run, thread: f.thread }
  const userId = input.userId ?? f.user.id
  const channel = await prisma.channel.findUniqueOrThrow({ where: { id: at.channel.id } })
  const consumedSources = createConsumedSourceSink()
  const context = { agent: { ...f.agent, agentKind: 'shared', systemSlug: null, ...input.agent },
    channel: { ...channel, owningTeamId: f.a.id, systemChannelType: input.systemChannelType ?? null,
      ...(input.dmKey ? { dmKey: input.dmKey } : {}) },
    consumedSources, boundAgentIds: [f.agent.id],
    run: at.run, task: { id: randomUUID() }, ...input.context } as unknown as RunContext
  const actor = f.actor(input.teamId, userId)
  const payload = { actorContext: { ...actor,
    tenant: { ...actor.tenant, organizationId: input.organizationId ?? actor.tenant.organizationId,
      ...(input.omitSelectedTeam ? { teamId: undefined } : {}) },
    actionContext: { ...actor.actionContext, effectiveUserId: userId } },
    interactive: input.interactive ?? true, messageId: at.message.id }
  const deps = { prisma, learnedMemory: null, searchConfig: { pool, modelClient: {
    embed: async () => { if (input.searchDown) throw new Error('embeddings are down'); return embedded },
    embeddingModel: 'fixture' } } }
  const recalled = await retrieveRunRecall(deps as never, context, payload as never, 'An unrelated arithmetic question',
    { kind: 'local', organizationId: f.org.id, userId }, input.options)
  return { ...recalled, consumedSources, told: (recalled.selected?.preferences ?? []).map(entry => entry.id) }
}

/** A room of both people holding the agent. */
const openRoom = async (f: LocalMemoryFixture, prisma: PrismaClient, visibility: 'private' | 'public') => {
  const channel = await prisma.channel.create({ data: { organizationId: f.org.id, teamId: f.a.id,
    projectId: f.a.projectId, type: 'standard', visibility, label: 'Room', slug: randomUUID(),
    members: { create: f.people.map(person => ({ userId: person.id })) } } })
  await prisma.agentBinding.create({ data: { agentId: f.agent.id, channelId: channel.id } })
  return channel
}

dbTest('a later unrelated turn is told how the person wants to be answered, with a receipt, while learning is off', () => fixture(async (f, prisma, pool) => {
  const thought = await f.save()
  await pool.query('UPDATE thoughts SET embedding=$2::vector, embedding_model=$3,dims=$4 WHERE id=$1',
    [thought.id, `[${embedded.join(',')}]`, 'fixture', EMBEDDING_DIMENSIONS])
  const result = await turn(f, prisma, pool)
  assert.deepEqual(result.told, [thought.id])
  assert.deepEqual(result.memories.map(memory => memory.id), [thought.id], 'the ranked search does not offer it twice')
  const receipt = await prisma.thoughtRecall.findFirstOrThrow({ where: { thoughtId: thought.id } })
  assert.equal(await prisma.thoughtRecall.count({ where: { thoughtId: thought.id } }), 1)
  assert.equal(receipt.requesterUserId, f.user.id)
  assert.equal(receipt.outputAudienceId, f.user.id)
  assert.equal((await prisma.agent.findUniqueOrThrow({ where: { id: f.agent.id } })).memoryEnabled, false)
  const text = buildMemoryContext({ memories: result.memories, selected: result.selected }).text!
  assert.match(text, /^The person asking told you how they want to be answered\. Follow it in this reply/)
  assert.match(text, /At most three decisions/)
  console.log(JSON.stringify({ fixture: 'stated-preference-context', utf8Bytes: Buffer.byteLength(text),
    estimatedTokens: estimateMessagesTokens([{ role: 'user', content: text }]) }))
}))

dbTest('an outage of the memory search does not bring the long answers back', () => fixture(async (f, prisma, pool) => {
  const thought = await f.save('Prefiere respuestas más cortas.')
  const result = await turn(f, prisma, pool, { searchDown: true })
  assert.deepEqual(result.told, [thought.id])
  assert.equal(await prisma.thoughtRecall.count({ where: { thoughtId: thought.id } }), 1)
}))

dbTest('it is followed with the Personal Assistant and with a built-in agent, in their own chat', () => fixture(async (f, prisma, pool) => {
  const thought = await f.save()
  const assistant = await turn(f, prisma, pool, { agent: { agentKind: 'personal_assistant' } as never,
    systemChannelType: 'personal_assistant' })
  assert.deepEqual(assistant.told, [thought.id])
  const builtIn = await turn(f, prisma, pool, { agent: { systemManaged: true, systemSlug: 'agent-designer' } as never,
    systemChannelType: 'system_agent', dmKey: globalAgentHomeKey({ slug: 'agent-designer', organizationId: f.org.id,
      teamId: f.a.id, userId: f.user.id }) })
  assert.deepEqual(builtIn.told, [thought.id])
}))

dbTest('said in a room it is followed in that room, for that person only', () => fixture(async (f, prisma, pool) => {
  for (const visibility of ['public', 'private'] as const) {
    const said = await f.speak(await openRoom(f, prisma, visibility), f.agent.id)
    const thought = await f.save('Shorter answers, please.', {}, said)
    const later = await f.speak(said.channel, f.agent.id)
    const result = await turn(f, prisma, pool, { at: later })
    assert.deepEqual(result.told, [thought.id], visibility)
    assert.ok(!result.consumedSources.list().some(scope => scope.scopeType === 'user'),
      'following it does not make the reply theirs alone')
    const colleague = await prisma.message.create({ data: { threadId: later.thread.id, role: 'user',
      userId: f.other.id, content: 'And me?' } })
    assert.deepEqual((await turn(f, prisma, pool, { at: { ...later, message: colleague }, userId: f.other.id })).told, [],
      visibility)
    const elsewhere = await f.speak(await openRoom(f, prisma, 'public'), f.agent.id)
    assert.deepEqual((await turn(f, prisma, pool, { at: elsewhere })).told, [], 'one room does not tell another')
    assert.deepEqual((await turn(f, prisma, pool)).told.includes(thought.id), true, 'their own chat with the agent does know')
  }
}))

dbTest('said in a private chat it never reaches a shared room', () => fixture(async (f, prisma, pool) => {
  await f.save()
  const room = await f.speak(await openRoom(f, prisma, 'public'), f.agent.id)
  assert.deepEqual((await turn(f, prisma, pool, { at: room })).told, [])
}))

dbTest('said in a room of a project it goes with that project', () => fixture(async (f, prisma, pool) => {
  const said = await f.speak(await openRoom(f, prisma, 'private'), f.agent.id)
  const thought = await f.save('Shorter answers, please.', {}, said)
  assert.deepEqual((await turn(f, prisma, pool)).told, [thought.id])
  await prisma.projectMember.deleteMany({ where: { projectId: f.a.projectId, userId: f.user.id } })
  assert.deepEqual((await turn(f, prisma, pool)).told, [], 'their own chat needs no project, the room does')
  const own = await f.save('At most two sentences.')
  assert.deepEqual((await turn(f, prisma, pool)).told, [own.id])
}))

dbTest('project writes and a private checklist neither lose it nor are shut by it', () => fixture(async (f, prisma, pool) => {
  const thought = await f.save()
  for (const options of [{ holdsProjectWriteTools: true },
    { privateTodoScope: { principalUserId: f.user.id, homeChannelId: f.channel.id } }]) {
    const result = await turn(f, prisma, pool, { options })
    assert.deepEqual(result.told, [thought.id], JSON.stringify(options))
    assert.ok(!result.consumedSources.list().some(scope => scope.scopeType === 'user'), JSON.stringify(options))
  }
}))

dbTest('no background, foreign, sibling-team or delegated run is told', () => fixture(async (f, prisma, pool) => {
  await f.save()
  for (const input of [
    { interactive: false }, { userId: f.other.id }, { teamId: f.b.id }, { omitSelectedTeam: true },
    { organizationId: randomUUID() },
    { context: { run: { ...f.run, delegationInvocationId: randomUUID() } } as Partial<RunContext> },
  ]) assert.deepEqual((await turn(f, prisma, pool, input)).told, [], JSON.stringify(input))
}))

dbTest('a fact about the person stays with their one-person chat, unlike how they want to be answered', () => fixture(async (f, prisma, pool) => {
  const at = { channel: f.channel, message: f.message, run: f.run, thread: f.thread }
  const fact = await f.save('Their accountant is in Brno.', {}, at, 'fact')
  const preference = await f.save()
  const alone = await turn(f, prisma, pool)
  assert.deepEqual(alone.told, [preference.id])
  assert.ok(alone.memories.some(memory => memory.id === fact.id))
  // The database refuses a second member of a shared-agent DM, so reach the
  // state a room from before that rule can be in: join while it has no key.
  await prisma.channel.update({ where: { id: f.channel.id }, data: { dmKey: null } })
  await prisma.channelMember.create({ data: { channelId: f.channel.id, userId: f.other.id } })
  const shared = await turn(f, prisma, pool)
  assert.deepEqual(shared.told, [preference.id])
  assert.ok(!shared.memories.some(memory => memory.id === fact.id))
}))

dbTest('local correction/forget retires old recall aliases and source revocation denies the new revision', () => fixture(async (f, prisma, pool) => {
  const old = await f.save()
  const nextId = await changeLocalMemory({ prisma, pool, client: null, connection: null },
    await prepareLocalFixtureActor(prisma, f.actor()), f.agent.id,
    `local.${old.id}`, { markdown: 'At most two decisions.', requestId: randomUUID() })
  assert.ok(nextId)
  assert.deepEqual((await turn(f, prisma, pool)).told, [nextId.slice(6)])
  await prisma.message.update({ where: { id: f.message.id }, data: { deletedAt: new Date() } })
  assert.deepEqual((await turn(f, prisma, pool)).told, [], 'original source remains required after correction')
  await prisma.message.update({ where: { id: f.message.id }, data: { deletedAt: null } })
  await changeLocalMemory({ prisma, pool, client: null, connection: null },
    await prepareLocalFixtureActor(prisma, f.actor()), f.agent.id, nextId, null)
  assert.deepEqual((await turn(f, prisma, pool)).told, [])
}))

dbTest('the newest are told, as many as the memory block holds, each within the existing 220-character line', () => fixture(async (f, prisma, pool) => {
  const ids: string[] = []
  for (let index = 0; index < MAX_STATED_PREFERENCES + 2; index++) {
    const thought = await f.save(`${index}: ${'uncertainty '.repeat(35)}`)
    await prisma.thought.update({ where: { id: thought.id }, data: { createdAt: new Date(1_000 + index * 1_000) } })
    ids.unshift(thought.id)
  }
  const first = await turn(f, prisma, pool)
  assert.deepEqual(first.told, ids.slice(0, MAX_STATED_PREFERENCES))
  assert.deepEqual((await turn(f, prisma, pool)).told, ids.slice(0, MAX_STATED_PREFERENCES))
  const told = buildMemoryContext({ memories: first.memories, selected: first.selected }).text!.split('\n')
    .filter(line => line.startsWith('- '))
  assert.equal(told.length, MAX_STATED_PREFERENCES)
  for (const line of told) assert.ok(line.replace(/ \[memory [^\]]+\]$/, '').length <= '- '.length + 220, line)
  const small = (await turn(f, prisma, pool, { context: { run: { ...f.run, modelContextWindowTokens: 8_192 } as never } })).told
  assert.ok(small.length > 0 && small.length < 5, `a small model is told ${small.length}`)
  assert.deepEqual(small, ids.slice(0, small.length))
}))

dbTest('unknown original authority and suppressed preferences are not told', () => fixture(async (f, prisma, pool) => {
  const thought = await f.save()
  const metadata = thought.metadata as Record<string, string>
  await prisma.thought.update({ where: { id: thought.id }, data: { metadata: { ...metadata, source_run_id: randomUUID() } } })
  assert.deepEqual((await turn(f, prisma, pool)).told, [])
  await prisma.thought.update({ where: { id: thought.id }, data: { metadata: { ...metadata, suppressed: true } } })
  assert.deepEqual((await turn(f, prisma, pool)).told, [])
  assert.equal(await prisma.thoughtRecall.count({ where: { thoughtId: thought.id } }), 0)
}))

dbTest("thirty newer preferences told to another agent cannot starve this agent's five", () => fixture(async (f, prisma, pool) => {
  const own = []
  for (let index = 0; index < 5; index++) own.push(await f.save(`This agent preference ${index}`))
  const foreign = await seedOtherAgentPreferences(prisma, f)
  assert.deepEqual(new Set((await turn(f, prisma, pool)).told), new Set(own.map(row => row.id)))
  assert.equal(await prisma.thoughtRecall.count({ where: { thoughtId: { in: foreign.map(row => row.id) } } }), 0)
}))

dbTest('the same words said to another agent, in another chat or after a deletion are saved anew', () => fixture(async (f, prisma, pool) => {
  const say = (place: Place, agentId: string) => captureThought({ agentId, audienceId: f.user.id, audienceType: 'user',
    channelId: place.channel.id, content: 'Prefers shorter answers.', embedding: null, memoryCategory: 'preference',
    organizationId: f.org.id, ownerId: f.user.id, ownerType: 'user', projectId: place.channel.projectId, skipExtraction: true,
    teamId: f.a.id, threadId: place.thread.id, userId: f.user.id, metadata: { memory_origin: 'agent_memory_save',
      requested_by_user_id: f.user.id, source_message_id: place.message.id, source_channel_id: place.channel.id,
      source_thread_id: place.thread.id, source_run_id: place.run.id },
  }, { pool, modelClient: {} as never })
  const here = { channel: f.channel, message: f.message, run: f.run, thread: f.thread }
  const first = await say(here, f.agent.id)
  assert.equal(first.isDuplicate, false)
  assert.equal((await say(here, f.agent.id)).id, first.id, 'said twice in one chat, kept once')
  const other = await prisma.agent.create({ data: { name: 'Second', organizationId: f.org.id, teamId: f.a.id } })
  assert.notEqual((await say(await f.speak(f.channel, other.id), other.id)).id, first.id)
  const inRoom = await say(await f.speak(await openRoom(f, prisma, 'public'), f.agent.id), f.agent.id)
  assert.notEqual(inRoom.id, first.id)
  await prisma.message.update({ where: { id: f.message.id }, data: { deletedAt: new Date() } })
  const again = await say(await f.speak(f.channel, f.agent.id), f.agent.id)
  assert.equal(again.isDuplicate, false)
  assert.deepEqual((await turn(f, prisma, pool, { at: await f.speak(f.channel, f.agent.id) })).told, [again.id, inRoom.id])
}))
