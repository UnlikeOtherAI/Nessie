import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import { Pool } from 'pg'
import { EMBEDDING_DIMENSIONS } from '@nessie/schemas'
import { cleanLocalMemory, seedLocalMemory, seedOtherAgentPreferences, type LocalMemoryFixture } from '../../../packages/runtime/test/explicit-personal-thought-fixture.js'
import { changeLocalMemory } from '../../../api/src/services/agent-local-memories.js'
import { prepareLocalFixtureActor } from '../../test-harness/local-human-authority.js'
import { estimateMessagesTokens } from '../../src/run/context-management.js'
import { buildMemoryContext, recallMemories } from '../../src/run/execute/memory.js'
import { createConsumedSourceSink } from '../../src/run/execute/disclosure-basis.js'
import type { RecallMemoriesOptions } from '../../src/run/execute/memory.js'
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

const recall = (f: LocalMemoryFixture, prisma: PrismaClient, pool: Pool, input: {
  interactive?: boolean; userId?: string; teamId?: string; organizationId?: string; omitSelectedTeam?: boolean;
  context?: Partial<RunContext>; options?: RecallMemoriesOptions
} = {}) => {
  const context = { agent: { ...f.agent, agentKind: 'shared', systemSlug: null },
    channel: { ...f.channel, owningTeamId: f.a.id, systemChannelType: null },
    // Setup has NOT opened requested reads yet; keyed recall must work without widening that boundary.
    consumedSources: createConsumedSourceSink(), boundAgentIds: [f.agent.id],
    run: f.run, task: { id: randomUUID() }, ...input.context } as unknown as RunContext
  const actor = f.actor(input.teamId, input.userId)
  const payload = { actorContext: { ...actor,
    tenant: { ...actor.tenant, organizationId: input.organizationId ?? actor.tenant.organizationId,
      ...(input.omitSelectedTeam ? { teamId: undefined } : {}) }, actionContext: { ...actor.actionContext, effectiveUserId: input.userId ?? f.user.id } },
    interactive: input.interactive ?? true, messageId: f.message.id }
  const deps = { prisma, learnedMemory: null,
    searchConfig: { pool, modelClient: { embed: async () => [1, ...Array<number>(EMBEDDING_DIMENSIONS - 1).fill(0)],
      embeddingModel: 'fixture' } } }
  return recallMemories(deps as never, context, payload as never, 'An unrelated arithmetic question',
    { kind: 'local', organizationId: f.org.id, userId: input.userId ?? f.user.id }, input.options)
}

dbTest('unrelated fresh owner-home turn recalls explicit preference while learning is off, with canonical receipt and lineage', () => fixture(async (f, prisma, pool) => {
  const thought = await f.save()
  await pool.query('UPDATE thoughts SET embedding=$2::vector, embedding_model=$3,dims=$4 WHERE id=$1',
    [thought.id, `[${[1, ...Array<number>(EMBEDDING_DIMENSIONS - 1).fill(0)].join(',')}]`, 'fixture', EMBEDDING_DIMENSIONS])
  const result = await recall(f, prisma, pool)
  assert.deepEqual(result.memories.map(memory => memory.id), [thought.id])
  assert.equal(await prisma.thoughtRecall.count({ where: { thoughtId: thought.id } }), 1, 'semantic/keyed receipt is not duplicated')
  assert.equal(result.learned, null)
  assert.ok(result.memories[0]?.recallId)
  assert.deepEqual(result.lineages[0]?.sources.map(source => source.sourceAuthorUserId), [f.user.id, f.user.id])
  const receipt = await prisma.thoughtRecall.findUniqueOrThrow({ where: { id: result.memories[0]!.recallId } })
  assert.equal(receipt.requesterUserId, f.user.id)
  assert.equal(receipt.outputAudienceType, 'user')
  assert.equal(receipt.outputAudienceId, f.user.id)
  assert.equal(receipt.queryText, 'An unrelated arithmetic question')
  assert.equal((await prisma.agent.findUniqueOrThrow({ where: { id: f.agent.id } })).memoryEnabled, false)
  const context = buildMemoryContext({ memories: result.memories }).text!
  console.log(JSON.stringify({ fixture: 'representative-explicit-personal-context', records: 1,
    utf8Bytes: Buffer.byteLength(context), utf16Units: context.length,
    estimatedTokens: estimateMessagesTokens([{ role: 'user', content: context }]) }))
}))

dbTest('keyed preference recall excludes background, foreign/sibling-team, delegated, shared and protected-write runs', () => fixture(async (f, prisma, pool) => {
  await f.save()
  for (const input of [
    { interactive: false }, { userId: f.other.id }, { teamId: f.b.id }, { omitSelectedTeam: true }, { organizationId: randomUUID() },
    { context: { run: { ...f.run, delegationInvocationId: randomUUID() } } as Partial<RunContext> },
    { options: { holdsProjectWriteTools: true } },
    { options: { privateTodoScope: { principalUserId: f.user.id, homeChannelId: f.channel.id } } },
  ]) assert.deepEqual((await recall(f, prisma, pool, input)).memories, [], JSON.stringify(input))
  // The database refuses a second member of a shared-agent DM, so reach the
  // state a room from before that rule can be in: join while it has no key.
  const { dmKey } = await prisma.channel.findUniqueOrThrow({ where: { id: f.channel.id }, select: { dmKey: true } })
  await prisma.channel.update({ where: { id: f.channel.id }, data: { dmKey: null } })
  await prisma.channelMember.create({ data: { channelId: f.channel.id, userId: f.other.id } })
  await prisma.channel.update({ where: { id: f.channel.id }, data: { dmKey } })
  assert.deepEqual((await recall(f, prisma, pool)).memories, [], 'another member invalidates the owner-only home')
  await prisma.channelMember.deleteMany({ where: { channelId: f.channel.id, userId: f.other.id } })
  await prisma.channel.update({ where: { id: f.channel.id }, data: { dmKey: null, type: 'standard' } })
  assert.deepEqual((await recall(f, prisma, pool)).memories, [], 'private room alone is not a canonical owner home')
}))

dbTest('local correction/forget retires old recall aliases and source revocation denies the new revision', () => fixture(async (f, prisma, pool) => {
  const old = await f.save()
  const nextId = await changeLocalMemory({ prisma, pool, client: null, connection: null },
    await prepareLocalFixtureActor(prisma, f.actor()), f.agent.id,
    `local.${old.id}`, { markdown: 'At most two decisions.', requestId: randomUUID() })
  assert.ok(nextId)
  const result = await recall(f, prisma, pool)
  assert.deepEqual(result.memories.map(memory => memory.id), [nextId.slice(6)])
  await prisma.message.update({ where: { id: f.message.id }, data: { deletedAt: new Date() } })
  assert.deepEqual((await recall(f, prisma, pool)).memories, [], 'original source remains required after correction')
  await prisma.message.update({ where: { id: f.message.id }, data: { deletedAt: null } })
  await changeLocalMemory({ prisma, pool, client: null, connection: null },
    await prepareLocalFixtureActor(prisma, f.actor()), f.agent.id, nextId, null)
  assert.deepEqual((await recall(f, prisma, pool)).memories, [])
}))

dbTest('stable personal recall uses at most five slots and the existing 220-character envelope', () => fixture(async (f, prisma, pool) => {
  const ids: string[] = []
  for (let index = 0; index < 7; index++) {
    const thought = await f.save(`${index}: ${'uncertainty '.repeat(35)}`)
    await prisma.thought.update({ where: { id: thought.id }, data: { createdAt: new Date(1_000 + index * 1_000) } })
    ids.unshift(thought.id)
  }
  const first = await recall(f, prisma, pool)
  assert.deepEqual(first.memories.map(memory => memory.id), ids.slice(0, 5))
  assert.deepEqual((await recall(f, prisma, pool)).memories.map(memory => memory.id), ids.slice(0, 5))
  assert.equal((await recall(f, prisma, pool, { options: { limit: 2 } })).memories.length, 2)
  const context = buildMemoryContext({ memories: first.memories }).text!
  assert.equal(context.split('\n').length, 6)
  for (const row of context.split('\n').slice(1)) assert.ok(row.length <= 223)
  console.log(JSON.stringify({ fixture: 'explicit-personal-context', records: first.memories.length,
    utf8Bytes: Buffer.byteLength(context), utf16Units: context.length,
    estimatedTokens: estimateMessagesTokens([{ role: 'user', content: context }]) }))
}))

dbTest('unknown original authority and suppressed explicit preferences add no keyed context', () => fixture(async (f, prisma, pool) => {
  const thought = await f.save()
  const metadata = thought.metadata as Record<string, string>
  await prisma.thought.update({ where: { id: thought.id }, data: { metadata: { ...metadata, source_run_id: randomUUID() } } })
  assert.deepEqual((await recall(f, prisma, pool)).memories, [])
  await prisma.thought.update({ where: { id: thought.id }, data: { metadata: { ...metadata, suppressed: true } } })
  assert.deepEqual((await recall(f, prisma, pool)).memories, [])
  assert.equal(await prisma.thoughtRecall.count({ where: { thoughtId: thought.id } }), 0)
}))

dbTest("thirty newer other-agent personal saves cannot starve this agent's five keyed preferences", () => fixture(async (f, prisma, pool) => {
  const own = []
  for (let index = 0; index < 5; index++) own.push(await f.save(`This agent preference ${index}`))
  const foreign = await seedOtherAgentPreferences(prisma, f)
  const result = await recall(f, prisma, pool)
  assert.deepEqual(new Set(result.memories.map(row => row.id)), new Set(own.map(row => row.id)))
  assert.equal(await prisma.thoughtRecall.count({ where: { thoughtId: { in: foreign.map(row => row.id) } } }), 0)
}))
