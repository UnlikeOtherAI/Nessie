import { prepareLocalFixtureActor } from '../../test-harness/local-human-authority.js'
import { randomUUID } from 'node:crypto'

import { PrismaClient } from '@prisma/client'
import { EMBEDDING_DIMENSIONS } from '@nessie/schemas'
import { Pool } from 'pg'

import { createConsumedSourceSink, type ConsumedSourceSink } from '../../src/run/execute/disclosure-basis.js'
import { retrieveRelevantMemories } from '../../src/run/execute/memory.js'

/**
 * The finance and developer rooms (docs/standards/disclosure-boundaries.md →
 * "Memory and sharing — the rules"), at the one place recalled content enters a
 * run. One team holds a public developers' room and a locked finance project
 * with its locked room, which only the CEO and the CFO are in; a second team
 * holds its own memory. The documentation agent works in both rooms.
 */

export const vector = (): number[] => [1, ...Array<number>(EMBEDDING_DIMENSIONS - 1).fill(0)]
/** A second, unrelated direction: a "vendor" question finds only what was embedded along it. */
const vendorVector = (): number[] => [0, 1, ...Array<number>(EMBEDDING_DIMENSIONS - 2).fill(0)]
export const embedQuestion = async (text: string): Promise<number[]> =>
  text.toLowerCase().includes('vendor') ? vendorVector() : vector()

export type Seed = {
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

export type Room = { agentKind: 'personal_assistant' | 'shared'; channelId: string; systemChannelType: string | null }

export const roomRun = (s: Seed, room: Room, sink: ConsumedSourceSink) => ({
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

export const askerPayload = async (prisma: PrismaClient, s: Seed, userId: string) => ({
  actorContext: await prepareLocalFixtureActor(prisma, {
    actionContext: { effectiveUserId: userId, requestId: randomUUID() },
    actor: { actorId: userId, actorType: 'user', roles: ['member'] },
    tenant: { organizationId: s.organizationId, teamId: s.teamId },
  }),
  interactive: true,
})

export const recallDetailsIn = async (
  prisma: PrismaClient,
  pool: Pool,
  s: Seed,
  room: Room,
  userId: string,
  sink = createConsumedSourceSink(),
) => {
  const memories = await retrieveRelevantMemories(
    { prisma, searchConfig: { modelClient: { embed: async () => vector() }, pool } } as never,
    roomRun(s, room, sink) as never,
    await askerPayload(prisma, s, userId) as never,
    'spend',
    { kind: 'local', organizationId: s.organizationId, userId },
  )
  return memories
}

export const recallIn = async (
  prisma: PrismaClient, pool: Pool, s: Seed, room: Room, userId: string,
  sink = createConsumedSourceSink(),
): Promise<string[]> => (await recallDetailsIn(prisma, pool, s, room, userId, sink)).map(({ id }) => id).sort()

export const devRoom = (s: Seed): Room => ({ agentKind: 'shared', channelId: s.devRoomId, systemChannelType: null })
export const paHome = (channelId: string): Room => ({
  agentKind: 'personal_assistant', channelId, systemChannelType: 'personal_assistant',
})

export const withSeed = async (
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
