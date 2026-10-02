import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { PrismaClient } from '@prisma/client'
import { EMBEDDING_DIMENSIONS } from '@nessie/schemas'
import { Pool } from 'pg'

import { roomShareOf } from '../../src/run/execute/agent-message.js'
import { createConsumedSourceSink, type ConsumedSourceSink } from '../../src/run/execute/disclosure-basis.js'
import { resolveDisclosureViewer } from '../../src/run/execute/disclosure-viewer.js'
import { retrieveRelevantMemories } from '../../src/run/execute/memory.js'
import { runMemorySaveTool, runMemorySearchTool } from '../../src/run/pa-tools/memory-tools.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'
import { runDatabaseTest } from './support.js'

/**
 * The finance and developer rooms (docs/standards/disclosure-boundaries.md →
 * "Memory and sharing — the rules"), at the one place recalled content enters a
 * run. One team holds a public developers' room and a locked finance project
 * with its locked room, which only the CEO and the CFO are in; a second team
 * holds its own memory. The documentation agent works in both rooms.
 */

const vector = (): number[] => [1, ...Array<number>(EMBEDDING_DIMENSIONS - 1).fill(0)]
/** A second, unrelated direction: a "vendor" question finds only what was embedded along it. */
const vendorVector = (): number[] => [0, 1, ...Array<number>(EMBEDDING_DIMENSIONS - 2).fill(0)]
const embedQuestion = async (text: string): Promise<number[]> =>
  text.toLowerCase().includes('vendor') ? vendorVector() : vector()

type Seed = {
  agentId: string
  ceoId: string
  ceoPaDmId: string
  cfoId: string
  devId: string
  devPaDmId: string
  devRoomId: string
  financeProjectId: string
  financeRoomId: string
  goneRoomId: string
  organizationId: string
  paAgentId: string
  projectId: string
  teamId: string
  thoughts: {
    cfoNote: string
    devRoom: string
    financeProject: string
    financeRoom: string
    goneRoom: string
    noPerson: string
    otherTeam: string
  }
}

const seed = async (prisma: PrismaClient, pool: Pool, suffix: string): Promise<Seed> => {
  const ceo = await prisma.user.create({ data: { displayName: 'CEO', email: `gating-ceo-${suffix}@example.test` } })
  const dev = await prisma.user.create({ data: { displayName: 'Dev', email: `gating-dev-${suffix}@example.test` } })
  const cfo = await prisma.user.create({ data: { displayName: 'CFO', email: `gating-cfo-${suffix}@example.test` } })
  const organization = await prisma.organization.create({ data: { name: `gating-${suffix}` } })
  await prisma.organizationMember.createMany({
    data: [ceo, dev, cfo].map(({ id }) => ({ organizationId: organization.id, role: 'member', userId: id })),
  })
  const project = await prisma.project.create({ data: { name: `gating-${suffix}`, organizationId: organization.id } })
  const team = await prisma.team.create({ data: { name: `gating-team-${suffix}`, projectId: project.id } })
  await prisma.teamMember.createMany({ data: [ceo, dev, cfo].map(({ id }) => ({ teamId: team.id, userId: id })) })
  await prisma.projectMember.createMany({ data: [ceo, dev].map(({ id }) => ({ projectId: project.id, userId: id })) })
  const financeProject = await prisma.project.create({
    data: { name: `gating-finance-${suffix}`, organizationId: organization.id, teamId: team.id },
  })
  await prisma.projectMember.createMany({
    data: [ceo, cfo].map(({ id }) => ({ projectId: financeProject.id, userId: id })),
  })
  const otherProject = await prisma.project.create({ data: { name: `gating-other-${suffix}`, organizationId: organization.id } })
  const otherTeam = await prisma.team.create({ data: { name: `gating-other-team-${suffix}`, projectId: otherProject.id } })
  await prisma.teamMember.createMany({ data: [ceo, dev].map(({ id }) => ({ teamId: otherTeam.id, userId: id })) })

  const channel = (label: string, extra: Record<string, unknown>) => prisma.channel.create({
    data: {
      label,
      organizationId: organization.id,
      projectId: project.id,
      slug: `${label}-${suffix.slice(0, 8)}`,
      teamId: team.id,
      ...extra,
    },
  })
  const devRoom = await channel('developers', { type: 'standard', visibility: 'public' })
  const financeRoom = await channel('finance', { projectId: financeProject.id, type: 'standard', visibility: 'private' })
  const goneRoom = await channel('old-planning', { deletedAt: new Date(), type: 'standard', visibility: 'private' })
  const paDm = (label: string) => channel(label, {
    systemChannelType: 'personal_assistant', type: 'dm', visibility: 'private',
  })
  const ceoPaDm = await paDm('ceo-assistant')
  const devPaDm = await paDm('dev-assistant')
  await prisma.channelMember.createMany({
    data: [
      { channelId: devRoom.id, userId: ceo.id },
      { channelId: devRoom.id, userId: dev.id },
      { channelId: financeRoom.id, userId: ceo.id },
      { channelId: financeRoom.id, userId: cfo.id },
      { channelId: goneRoom.id, userId: ceo.id },
      { channelId: goneRoom.id, userId: dev.id },
      { channelId: ceoPaDm.id, userId: ceo.id },
      { channelId: devPaDm.id, userId: dev.id },
    ],
  })
  const agent = await prisma.agent.create({
    data: { name: 'Docs', organizationId: organization.id, teamId: team.id },
  })
  await prisma.agentBinding.createMany({
    data: [devRoom, financeRoom, goneRoom].map(({ id }) => ({ agentId: agent.id, channelId: id })),
  })
  const pa = await prisma.agent.create({
    data: {
      agentKind: 'personal_assistant',
      delegationMode: 'act_as_requesting_user',
      name: 'Assistant',
      organizationId: organization.id,
      surfacePolicy: 'dm_only',
      systemManaged: true,
    },
  })

  const thoughts = {
    cfoNote: randomUUID(),
    devRoom: randomUUID(),
    financeProject: randomUUID(),
    financeRoom: randomUUID(),
    goneRoom: randomUUID(),
    noPerson: randomUUID(),
    otherTeam: randomUUID(),
  }
  const insertThought = async (input: {
    audience: { id: string; type: 'channel' | 'organization' | 'project' }
    content: string
    embedding?: number[]
    id: string
    ownerId?: string
    ownerType?: 'agent' | 'user'
    projectId?: string
    teamId?: string
  }) => pool.query(
    `INSERT INTO thoughts (
       id, content, content_hash, embedding, owner_id, owner_type,
       audience_type, audience_id, organization_id, project_id, team_id, visibility,
       sensitivity_tier, importance, metadata, embedding_model, dims, created_at, updated_at
     ) VALUES (
       $1, $2, $3, $4::vector, $5, $6::"ThoughtOwnerType", $7::text::"ThoughtAudienceType", $8, $9, $10, $11,
       $7::text::"ThoughtVisibility", 'normal', 0.9, '{}'::jsonb, 'test-embedding', $12, now(), now()
     )`,
    [
      input.id, input.content, `hash-${input.id}`, `[${(input.embedding ?? vector()).join(',')}]`, input.ownerId ?? agent.id,
      input.ownerType ?? 'agent', input.audience.type, input.audience.id, organization.id,
      input.projectId ?? project.id, input.teamId ?? team.id, EMBEDDING_DIMENSIONS,
    ],
  )
  const authoredBy = (thoughtId: string, channelId: string, authorId: string) => pool.query(
    `INSERT INTO thought_disclosure_sources (
       id, thought_id, organization_id, source_channel_id, source_author_user_id, created_at
     ) VALUES (gen_random_uuid(), $1, $2, $3, $4, now())`,
    [thoughtId, organization.id, channelId, authorId],
  )
  // What the CEO said in the finance room.
  await insertThought({
    audience: { id: financeRoom.id, type: 'channel' },
    content: 'Spend: Q3 spend was 1.2M, mostly cloud.',
    id: thoughts.financeRoom,
    projectId: financeProject.id,
  })
  await authoredBy(thoughts.financeRoom, financeRoom.id, ceo.id)
  // What the CFO said there: the CFO's words to share, not the CEO's.
  await insertThought({
    audience: { id: financeRoom.id, type: 'channel' },
    content: 'Vendor discount negotiated by the CFO.',
    embedding: vendorVector(),
    id: thoughts.cfoNote,
    projectId: financeProject.id,
  })
  await authoredBy(thoughts.cfoNote, financeRoom.id, cfo.id)
  await insertThought({
    audience: { id: financeProject.id, type: 'project' },
    content: 'Spend: the board approved the 2027 budget.',
    id: thoughts.financeProject,
    projectId: financeProject.id,
  })
  await insertThought({
    audience: { id: devRoom.id, type: 'channel' },
    content: 'Spend: cloud spend alerts go to the developers room.',
    id: thoughts.devRoom,
  })
  // Learned with the developer in a room since deleted: the developer's alone.
  await insertThought({
    audience: { id: goneRoom.id, type: 'channel' },
    content: 'Spend: the developer keeps a private list of spend ideas.',
    id: thoughts.goneRoom,
  })
  await authoredBy(thoughts.goneRoom, goneRoom.id, dev.id)
  // The same, with nobody it was learned with: nobody's.
  await insertThought({
    audience: { id: goneRoom.id, type: 'channel' },
    content: 'Spend: an unattributed note about spend in the old room.',
    id: thoughts.noPerson,
  })
  await insertThought({
    audience: { id: organization.id, type: 'organization' },
    content: 'Spend: the other team spent its whole budget.',
    id: thoughts.otherTeam,
    projectId: otherProject.id,
    teamId: otherTeam.id,
  })

  return {
    agentId: agent.id,
    ceoId: ceo.id,
    ceoPaDmId: ceoPaDm.id,
    cfoId: cfo.id,
    devId: dev.id,
    devPaDmId: devPaDm.id,
    devRoomId: devRoom.id,
    financeProjectId: financeProject.id,
    financeRoomId: financeRoom.id,
    goneRoomId: goneRoom.id,
    organizationId: organization.id,
    paAgentId: pa.id,
    projectId: project.id,
    teamId: team.id,
    thoughts,
  }
}

type Room = { agentKind: 'personal_assistant' | 'shared'; channelId: string; systemChannelType: string | null }

const roomRun = (s: Seed, room: Room, sink: ConsumedSourceSink) => ({
  agent: { agentKind: room.agentKind, id: room.agentKind === 'shared' ? s.agentId : s.paAgentId, systemSlug: null },
  boundAgentIds: [s.agentId],
  channel: {
    dmKey: null,
    id: room.channelId,
    organizationId: s.organizationId,
    owningTeamId: s.teamId,
    projectId: s.projectId,
    systemChannelType: room.systemChannelType,
    teamId: s.teamId,
  },
  consumedSources: sink,
  run: { id: randomUUID(), threadId: randomUUID() },
  task: { id: randomUUID() },
})

const askerPayload = (s: Seed, userId: string) => ({
  actorContext: {
    actionContext: { effectiveUserId: userId, requestId: randomUUID() },
    actor: { actorId: userId, actorType: 'user', roles: ['member'] },
    tenant: { organizationId: s.organizationId, teamId: s.teamId },
  },
  interactive: true,
})

const recallIn = async (
  prisma: PrismaClient,
  pool: Pool,
  s: Seed,
  room: Room,
  userId: string,
  sink = createConsumedSourceSink(),
): Promise<string[]> => {
  const memories = await retrieveRelevantMemories(
    { prisma, searchConfig: { modelClient: { embed: async () => vector() }, pool } } as never,
    roomRun(s, room, sink) as never,
    askerPayload(s, userId) as never,
    'spend',
    { kind: 'local', organizationId: s.organizationId, userId },
  )
  return memories.map(({ id }) => id).sort()
}

const devRoom = (s: Seed): Room => ({ agentKind: 'shared', channelId: s.devRoomId, systemChannelType: null })
const paHome = (channelId: string): Room => ({
  agentKind: 'personal_assistant', channelId, systemChannelType: 'personal_assistant',
})

const withSeed = async (
  t: { after: (fn: () => Promise<void>) => void },
  run: (prisma: PrismaClient, pool: Pool, s: Seed) => Promise<void>,
): Promise<void> => {
  const prisma = new PrismaClient()
  const pool = new Pool({ connectionString: process.env.DATABASE_URL })
  const suffix = randomUUID()
  t.after(async () => {
    await prisma.organization.deleteMany({ where: { name: `gating-${suffix}` } })
    await prisma.user.deleteMany({ where: { email: { contains: suffix } } })
    await pool.end()
    await prisma.$disconnect()
  })
  await run(prisma, pool, await seed(prisma, pool, suffix))
}

runDatabaseTest('rule 3: the developers room never recalls finance, even for the CEO who may open it', async (t) => {
  await withSeed(t, async (prisma, pool, s) => {
    for (const asker of [s.ceoId, s.devId]) {
      const sink = createConsumedSourceSink()
      assert.deepEqual(await recallIn(prisma, pool, s, devRoom(s), asker, sink), [s.thoughts.devRoom])
      assert.ok(!sink.list().some((scope) => scope.scopeId === s.financeRoomId || scope.scopeId === s.financeProjectId))
    }
  })
})

runDatabaseTest('a memory of another team is never recalled, whatever its audience', async (t) => {
  await withSeed(t, async (prisma, pool, s) => {
    const recalled = await recallIn(prisma, pool, s, paHome(s.ceoPaDmId), s.ceoId)
    assert.ok(!recalled.includes(s.thoughts.otherTeam))
    // The CEO's own home reaches everything the CEO may open in this team.
    assert.ok(recalled.includes(s.thoughts.financeRoom))
    assert.ok(recalled.includes(s.thoughts.financeProject))
  })
})

runDatabaseTest('rule 5: a memory whose room is gone is private to the person it was learned with', async (t) => {
  await withSeed(t, async (prisma, pool, s) => {
    const devHome = await recallIn(prisma, pool, s, paHome(s.devPaDmId), s.devId)
    assert.ok(devHome.includes(s.thoughts.goneRoom), 'the developer recalls it in their own home')
    assert.ok(!devHome.includes(s.thoughts.noPerson), 'a memory nobody can place is nobody\'s')

    // The CEO was in the old room too, but did not learn it.
    const ceoHome = await recallIn(prisma, pool, s, paHome(s.ceoPaDmId), s.ceoId)
    assert.ok(!ceoHome.includes(s.thoughts.goneRoom))
    assert.ok(!ceoHome.includes(s.thoughts.noPerson))

    // And never in a shared room, not even for the developer.
    const shared = await recallIn(prisma, pool, s, devRoom(s), s.devId)
    assert.ok(!shared.includes(s.thoughts.goneRoom))
  })
})

// ── Rule 4 and the memory tools ─────────────────────────────────────────────

/** Any model call beyond the one embedding a read or a save may make. */
const generativeCalls: string[] = []
const modelClient = new Proxy({ embed: embedQuestion, embeddingModel: 'test-embedding' } as Record<string, unknown>, {
  get: (target, property) => property in target || typeof property !== 'string'
    ? target[property as string]
    : () => {
      generativeCalls.push(property)
      throw new Error(`unexpected model call: ${property}`)
    },
})

/**
 * A run in a room, as run setup leaves it: on a live person's own turn their
 * turn is opened on the sink with what their disclosure viewer may open.
 */
const toolRun = async (
  prisma: PrismaClient,
  pool: Pool,
  s: Seed,
  room: Room,
  asker: { live: boolean; userId: string },
) => {
  const sink = createConsumedSourceSink()
  const payload = askerPayload(s, asker.userId)
  if (asker.live) {
    const viewer = await resolveDisclosureViewer(prisma, payload as never, s.organizationId, s.teamId, {
      kind: 'local', organizationId: s.organizationId, userId: asker.userId,
    })
    assert.equal(viewer.kind, 'user')
    if (viewer.kind === 'user') {
      sink.openRequestedReads({
        messageId: randomUUID(),
        scopeKeys: new Set(viewer.scopes.map((scope) => `${scope.scopeType}:${scope.scopeId}`)),
        userId: asker.userId,
      })
    }
  }
  const run = roomRun(s, room, sink)
  const context = {
    actorContext: payload.actorContext,
    agentId: run.agent.id,
    agentKind: run.agent.agentKind,
    channel: { id: room.channelId, organizationId: s.organizationId, owningTeamId: s.teamId, projectId: s.projectId },
    consumedSources: sink,
    ledgerIdentity: null,
    memoryCaptureConfig: { modelClient, pool },
    prisma,
    realtimeTransport: {},
    run: { id: run.run.id, messageId: randomUUID(), threadId: run.run.threadId },
    runContext: run,
    toolCallId: null,
  } as unknown as BuiltinToolRuntimeContext
  return { context, run, sink }
}

const memoryIdsIn = (output: string): string[] => [...output.matchAll(/memoryId=([0-9a-f-]{36})/g)]
  .map((match) => match[1] ?? '').sort()

runDatabaseTest('rule 4: the CEO asks in the developers room and the answer is the room\'s own', async (t) => {
  await withSeed(t, async (prisma, pool, s) => {
    const { context, run } = await toolRun(prisma, pool, s, devRoom(s), { live: true, userId: s.ceoId })
    const output = await runMemorySearchTool(context, { limit: 10, query: 'spend' })
    const found = memoryIdsIn(output)
    // What the CEO said in the locked finance room, which the agent works in.
    assert.ok(found.includes(s.thoughts.financeRoom), output)
    assert.ok(!found.includes(s.thoughts.cfoNote), 'a vendor question would find that; this one does not')
    assert.ok(!found.includes(s.thoughts.otherTeam), 'never another team')
    assert.ok(!found.includes(s.thoughts.goneRoom), 'never another person\'s gone-room memory')
    assert.match(output, /sourceLink=\/channels\//)
    // The finance read is the CEO's own request, so the reply is the room's.
    assert.deepEqual(roomShareOf(run as never), { requestedBy: s.ceoId, restriction: [], sharedBy: null })
  })
})

runDatabaseTest('the CFO\'s words in the finance room stay the CFO\'s to share, whoever asks', async (t) => {
  await withSeed(t, async (prisma, pool, s) => {
    const { context, run } = await toolRun(prisma, pool, s, devRoom(s), { live: true, userId: s.ceoId })
    const found = memoryIdsIn(await runMemorySearchTool(context, { limit: 10, query: 'vendor discount' }))
    assert.deepEqual(found, [s.thoughts.cfoNote])
    // The CEO may open the room, but the private words are the CFO's: the
    // sole-author rule stands, so the reply stays restricted to the room's
    // readers who may open the finance room.
    const share = roomShareOf(run as never)
    assert.equal(share.requestedBy, null)
    assert.deepEqual(share.restriction, [{ scopeId: s.financeRoomId, scopeType: 'channel' }])
  })
})

runDatabaseTest('a developer who cannot open finance gets none of it, asking the same thing', async (t) => {
  await withSeed(t, async (prisma, pool, s) => {
    const { context, run } = await toolRun(prisma, pool, s, devRoom(s), { live: true, userId: s.devId })
    const found = memoryIdsIn(await runMemorySearchTool(context, { limit: 10, query: 'spend' }))
    assert.ok(found.includes(s.thoughts.devRoom))
    assert.ok(!found.includes(s.thoughts.financeRoom))
    assert.ok(!found.includes(s.thoughts.financeProject))
    assert.ok(!found.includes(s.thoughts.noPerson))
    // The developer's own memory from the room since deleted is theirs to find
    // (rule 5); it is their personal estate, so it keeps the reply theirs alone.
    assert.ok(found.includes(s.thoughts.goneRoom))
    const restriction = roomShareOf(run as never).restriction
    assert.ok(restriction.some((scope) => scope.scopeType === 'user' && scope.scopeId === s.devId))
    assert.ok(!restriction.some((scope) => scope.scopeId === s.financeRoomId || scope.scopeId === s.financeProjectId))
  })
})

runDatabaseTest('with nobody asking, memory_search finds only what the room may read', async (t) => {
  await withSeed(t, async (prisma, pool, s) => {
    // A schedule acting on the CEO's saved authority.
    const { context, run } = await toolRun(prisma, pool, s, devRoom(s), { live: false, userId: s.ceoId })
    const output = await runMemorySearchTool(context, { limit: 10, query: 'spend' })
    assert.deepEqual(memoryIdsIn(output), [s.thoughts.devRoom])
    assert.match(output, /within what this conversation may read/)
    assert.equal(roomShareOf(run as never).requestedBy, null)
  })
})

type ThoughtRow = {
  audience_id: string
  audience_type: string
  channel_id: string
  memory_category: string
  memory_type: string
  team_id: string
  user_id: string | null
}

const thoughtRow = async (pool: Pool, id: string): Promise<ThoughtRow | undefined> => (await pool.query<ThoughtRow>(
  'SELECT audience_type, audience_id, channel_id, team_id, user_id, memory_type, memory_category FROM thoughts WHERE id = $1',
  [id],
)).rows[0]

const savedId = (output: string): string => /memory ([0-9a-f-]{36})/.exec(output)?.[1] ?? ''

runDatabaseTest('memory_save files knowledge under the current room, and the room recalls it', async (t) => {
  await withSeed(t, async (prisma, pool, s) => {
    const { context } = await toolRun(prisma, pool, s, devRoom(s), { live: true, userId: s.devId })
    const output = await runMemorySaveTool(context, { content: 'Spend reviews happen on Fridays.', kind: 'procedure' })
    const id = savedId(output)
    assert.ok(id, output)
    const row = await thoughtRow(pool, id)
    assert.equal(row?.audience_type, 'channel')
    assert.equal(row?.audience_id, s.devRoomId)
    assert.equal(row?.channel_id, s.devRoomId)
    assert.equal(row?.team_id, s.teamId)
    assert.equal(row?.memory_type, 'procedural')
    assert.ok((await recallIn(prisma, pool, s, devRoom(s), s.devId)).includes(id))
    // The model already wrote the memory: one embedding, no extraction call.
    assert.deepEqual(generativeCalls, [])
  })
})

runDatabaseTest('memory_save refuses to file what the room may not read, unless the asker shared it', async (t) => {
  await withSeed(t, async (prisma, pool, s) => {
    // A run nobody is live in that has read the finance room.
    const unattended = await toolRun(prisma, pool, s, devRoom(s), { live: false, userId: s.ceoId })
    unattended.sink.add({ scopeId: s.financeRoomId, scopeType: 'channel' })
    await assert.rejects(
      runMemorySaveTool(unattended.context, { content: 'Spend: Q3 was 1.2M.' }),
      /cannot be filed here/,
    )

    // The CEO's own request fetched it: it is the room's now, and filed there.
    const asked = await toolRun(prisma, pool, s, devRoom(s), { live: true, userId: s.ceoId })
    await runMemorySearchTool(asked.context, { limit: 10, query: 'spend' })
    const id = savedId(await runMemorySaveTool(asked.context, { content: 'Spend: Q3 was 1.2M, shared by the CEO.' }))
    const row = await thoughtRow(pool, id)
    assert.equal(row?.audience_id, s.devRoomId)
    const sources = await pool.query('SELECT source_channel_id FROM thought_disclosure_sources WHERE thought_id = $1', [id])
    assert.deepEqual(sources.rows, [], 'no link back to the finance room')
  })
})

runDatabaseTest('memory_save keeps a preference as the asking person\'s own', async (t) => {
  await withSeed(t, async (prisma, pool, s) => {
    const { context } = await toolRun(prisma, pool, s, devRoom(s), { live: true, userId: s.devId })
    const output = await runMemorySaveTool(context, { content: 'Spend: call me Sam when talking about spend.', kind: 'preference' })
    const id = savedId(output)
    const row = await thoughtRow(pool, id)
    assert.equal(row?.audience_type, 'user')
    assert.equal(row?.audience_id, s.devId)
    assert.equal(row?.memory_category, 'preference')
    // Recalled for that person, never for the room.
    assert.ok(!(await recallIn(prisma, pool, s, devRoom(s), s.devId)).includes(id))
    assert.ok((await recallIn(prisma, pool, s, paHome(s.devPaDmId), s.devId)).includes(id))
    assert.ok(memoryIdsIn(await runMemorySearchTool(context, { limit: 20, query: 'spend' })).includes(id))

    const nobody = await toolRun(prisma, pool, s, devRoom(s), { live: false, userId: s.devId })
    await assert.rejects(
      runMemorySaveTool(nobody.context, { content: 'Spend: be brief.', kind: 'preference' }),
      /nobody is asking/,
    )
  })
})
