import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { PrismaClient } from '@prisma/client'
import { EMBEDDING_DIMENSIONS } from '@nessie/schemas'
import { Pool } from 'pg'

import { createConsumedSourceSink, type ConsumedSourceSink } from '../../src/run/execute/disclosure-basis.js'
import { retrieveRelevantMemories } from '../../src/run/execute/memory.js'
import { runDatabaseTest } from './support.js'

/**
 * The finance and developer rooms (docs/standards/disclosure-boundaries.md →
 * "Memory and sharing — the rules"), at the one place recalled content enters a
 * run. One team holds a public developers' room, a locked finance room and a
 * finance project only the CEO is in; a second team holds its own memory. The
 * documentation agent is bound to both rooms of the first team.
 */

const vector = (): number[] => [1, ...Array<number>(EMBEDDING_DIMENSIONS - 1).fill(0)]

type Seed = {
  agentId: string
  ceoId: string
  ceoPaDmId: string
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
  const organization = await prisma.organization.create({ data: { name: `gating-${suffix}` } })
  await prisma.organizationMember.createMany({
    data: [ceo, dev].map(({ id }) => ({ organizationId: organization.id, role: 'member', userId: id })),
  })
  const project = await prisma.project.create({ data: { name: `gating-${suffix}`, organizationId: organization.id } })
  const team = await prisma.team.create({ data: { name: `gating-team-${suffix}`, projectId: project.id } })
  await prisma.teamMember.createMany({ data: [ceo, dev].map(({ id }) => ({ teamId: team.id, userId: id })) })
  await prisma.projectMember.createMany({ data: [ceo, dev].map(({ id }) => ({ projectId: project.id, userId: id })) })
  const financeProject = await prisma.project.create({
    data: { name: `gating-finance-${suffix}`, organizationId: organization.id, teamId: team.id },
  })
  await prisma.projectMember.create({ data: { projectId: financeProject.id, userId: ceo.id } })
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
  const financeRoom = await channel('finance', { type: 'standard', visibility: 'private' })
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
      input.id, input.content, `hash-${input.id}`, `[${vector().join(',')}]`, input.ownerId ?? agent.id,
      input.ownerType ?? 'agent', input.audience.type, input.audience.id, organization.id,
      input.projectId ?? project.id, input.teamId ?? team.id, EMBEDDING_DIMENSIONS,
    ],
  )
  await insertThought({
    audience: { id: financeRoom.id, type: 'channel' },
    content: 'Spend: Q3 spend was 1.2M, mostly cloud.',
    id: thoughts.financeRoom,
  })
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
  await pool.query(
    `INSERT INTO thought_disclosure_sources (
       id, thought_id, organization_id, source_channel_id, source_author_user_id, created_at
     ) VALUES (gen_random_uuid(), $1, $2, $3, $4, now())`,
    [thoughts.goneRoom, organization.id, goneRoom.id, dev.id],
  )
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
