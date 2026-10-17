import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync, randomUUID } from 'node:crypto'

import { PrismaClient } from '@prisma/client'
import type { LearnedMemoryService } from '../../src/run/learned-memory.js'
import { EMBEDDING_DIMENSIONS } from '@nessie/schemas'
import { Pool } from 'pg'
import { resolveRunLiveEntitlements } from '../../src/run/run-live-authority.js'
import { createConsumedSourceSink, type ConsumedSourceSink } from '../../src/run/execute/disclosure-basis.js'
import { retrieveRunRecall } from '../../src/run/execute/memory.js'

export type { LearnedMemoryService } from '../../src/run/learned-memory.js'
/**
 * Learned recall and admission (docs/plans/2026-10-02-memory-gating-and-learning.md,
 * build step 8) through the real recall entry point, consolidation job and
 * database, with remember.ninja played by a stand-in. Team A holds a public
 * developers' room and a locked finance room only the CEO is in; team B holds
 * a room of its own. Each team's documentation agent has its memory on.
 */

export const vectorFor = (text: string): number[] => {
  const vector = Array<number>(EMBEDDING_DIMENSIONS).fill(0)
  vector[createHash('sha256').update(text).digest().readUInt32BE(0) % EMBEDDING_DIMENSIONS] = 1
  return vector
}
export const sameVector = (): number[] => [1, ...Array<number>(EMBEDDING_DIMENSIONS - 1).fill(0)]
const authorityKey = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey
  .export({ format: 'pem', type: 'pkcs8' }).toString()

export type Team = { agentId: string; projectId: string; roomId: string; teamId: string; uoaTeamId: string }
export type Seed = {
  a: Team
  b: Team
  ceoId: string
  devId: string
  financeRoomId: string
  organizationId: string
  uoaOrgId: string
}

const seed = async (prisma: PrismaClient, suffix: string): Promise<Seed> => {
  const uoaOrgId = `uoa-org-${suffix}`
  const ceoId = randomUUID()
  const devId = randomUUID()
  const ceo = await prisma.user.create({ data: { id: ceoId, uoaSub: subjectOf(ceoId) } })
  const dev = await prisma.user.create({ data: { id: devId, uoaSub: subjectOf(devId) } })
  const organization = await prisma.organization.create({ data: { externalOrgId: uoaOrgId, name: null } })
  await prisma.organizationPrincipal.createMany({ data: [ceo, dev].map(({ id, uoaSub }) => ({
    organizationId: organization.id, userId: id, uoaSub,
  })) })
  await prisma.productAccountLink.createMany({ data: [ceo, dev].map(({ id, uoaSub }) => ({
    activeOrgId: uoaOrgId,
    activeTeamId: `uoa-team-a-${suffix}`,
    organizationId: organization.id,
    productSlug: 'nessie',
    status: 'linked',
    uoaSub,
    uoaTokenVersion: 1,
    userId: id,
  })) })
  const team = async (key: 'a' | 'b'): Promise<Team> => {
    const project = await prisma.project.create({ data: { name: null, organizationId: organization.id } })
    const uoaTeamId = `uoa-team-${key}-${suffix}`
    const created = await prisma.team.create({
      data: { externalOrgId: uoaOrgId, externalTeamId: uoaTeamId, name: null, projectId: project.id },
    })
    await prisma.project.update({ where: { id: project.id }, data: { teamId: created.id } })
    const room = await prisma.channel.create({
      data: {
        label: `developers-${key}`,
        members: { create: [ceo, dev].map(({ id }) => ({ userId: id })) },
        organizationId: organization.id,
        projectId: project.id,
        slug: `developers-${key}-${suffix.slice(0, 8)}`,
        teamId: created.id,
        type: 'standard',
        visibility: 'public',
      },
    })
    const agent = await prisma.agent.create({
      data: { memoryEnabled: true, name: `Docs ${key}`, organizationId: organization.id, teamId: created.id, visibility: 'team' },
    })
    await prisma.agentBinding.create({ data: { agentId: agent.id, channelId: room.id } })
    return { agentId: agent.id, projectId: project.id, roomId: room.id, teamId: created.id, uoaTeamId }
  }
  const a = await team('a')
  const b = await team('b')
  const finance = await prisma.channel.create({
    data: {
      label: 'finance',
      members: { create: { userId: ceo.id } },
      organizationId: organization.id,
      projectId: a.projectId,
      slug: `finance-${suffix.slice(0, 8)}`,
      teamId: a.teamId,
      type: 'standard',
      visibility: 'private',
    },
  })
  await prisma.agentBinding.create({ data: { agentId: a.agentId, channelId: finance.id } })
  return { a, b, ceoId, devId, financeRoomId: finance.id, organizationId: organization.id, uoaOrgId }
}

export const subjectOf = (userId: string): string => `uoa-subject-${userId}`

export const identity = (s: Seed, userId: string, team: Team) => ({
  organizationId: s.uoaOrgId, subject: subjectOf(userId), teamId: team.uoaTeamId, tokenVersion: 1,
})

export const actorContext = (s: Seed, userId: string, team: Team, sessionTeam = team) => ({
  actionContext: {
    agentId: team.agentId,
    channelId: team.roomId,
    effectiveUserId: userId,
    requestId: randomUUID(),
    teamId: team.teamId,
    uoaIdentity: identity(s, userId, sessionTeam),
  },
  actor: { actorId: userId, actorType: 'user', roles: ['member'] },
  tenant: { channelId: team.roomId, organizationId: s.organizationId, projectId: team.projectId, teamId: team.teamId },
})

export const recallDeps = (prisma: PrismaClient, pool: Pool, learnedMemory?: LearnedMemoryService | null) => ({
  ...(learnedMemory !== undefined ? { learnedMemory } : {}),
  prisma,
  searchConfig: { modelClient: { embed: async () => sameVector(), embeddingModel: 'test-embedding' }, pool },
}) as never

export const liveEntitlementsFor = (prisma: PrismaClient, s: Seed, userId: string, team: Team) =>
  resolveRunLiveEntitlements(prisma, {
    organizationId: s.organizationId,
    uoaIdentity: identity(s, userId, team),
    userId,
  }, {
    fetchImpl: async () => Response.json({ org: {
      org_id: s.uoaOrgId,
      org_role: 'member',
      teams: [team.uoaTeamId],
      team_roles: { [team.uoaTeamId]: 'member' },
    } }),
    resolveHost: async () => ['8.8.8.8'],
    settings: {
      authBaseUrl: 'https://uoa.example.test',
      clientSecret: 'test-only-secret',
      configUrl: 'https://nessie.example.test/config',
      kid: 'learned-recall-test',
      privateKeyPem: authorityKey,
      sourceDomain: 'nessie.example.test',
    },
  })

export const roomContext = (s: Seed, team: Team, sink = createConsumedSourceSink()) => ({
  agent: { agentKind: 'shared', id: team.agentId, systemSlug: null },
  boundAgentIds: [team.agentId],
  channel: {
    dmKey: null,
    id: team.roomId,
    organizationId: s.organizationId,
    owningTeamId: team.teamId,
    projectId: team.projectId,
    systemChannelType: null,
    teamId: team.teamId,
  },
  consumedSources: sink,
  run: { id: randomUUID(), threadId: randomUUID() },
  task: { id: randomUUID() },
}) as never

/** A run's whole recall at setup, as run setup asks for it, in one team's room. */
export const recallIn = async (
  prisma: PrismaClient,
  pool: Pool,
  s: Seed,
  input: {
    learnedMemory?: LearnedMemoryService | null
    sessionTeam?: Team
    sink?: ConsumedSourceSink
    team: Team
    userId: string
  },
) => retrieveRunRecall(
  recallDeps(prisma, pool, input.learnedMemory),
  roomContext(s, input.team, input.sink),
  { actorContext: actorContext(s, input.userId, input.team, input.sessionTeam) } as never,
  'how do we work',
  await liveEntitlementsFor(prisma, s, input.userId, input.sessionTeam ?? input.team),
)

/** An agent's thought in a room; a `matching` one is what any question's embedding finds. */
type Room = { id: string; team: Team }
export const insertThought = async (pool: Pool, s: Seed, room: Room, content: string, matching: boolean) => {
  const id = randomUUID()
  await pool.query(
    `INSERT INTO thoughts (
       id, content, content_hash, embedding, owner_id, owner_type, audience_type, audience_id, organization_id,
       project_id, team_id, visibility, sensitivity_tier, importance, metadata, embedding_model, dims, created_at, updated_at
     ) VALUES (
       $1, $2, $3, $4::vector, $5, 'agent', 'channel', $6, $7, $8, $9, 'channel', 'normal', 0.9, '{}'::jsonb,
       'test-embedding', $10, now(), now()
     )`,
    [
      id, content, `hash-${id}`, `[${(matching ? sameVector() : vectorFor(content)).join(',')}]`, room.team.agentId,
      room.id, s.organizationId, room.team.projectId, room.team.teamId, EMBEDDING_DIMENSIONS,
    ],
  )
  return id
}
export const insertRoomThought = (pool: Pool, s: Seed, team: Team, content: string) =>
  insertThought(pool, s, { id: team.roomId, team }, content, true)
export const withSeed = async (
  t: { after: (fn: () => Promise<void>) => void },
  run: (prisma: PrismaClient, pool: Pool, s: Seed) => Promise<void>,
): Promise<void> => {
  const prisma = new PrismaClient()
  const pool = new Pool({ connectionString: process.env.DATABASE_URL })
  const suffix = randomUUID()
  t.after(async () => {
    await prisma.organization.deleteMany({ where: { externalOrgId: `uoa-org-${suffix}` } })
    await prisma.user.deleteMany({ where: { uoaSub: { contains: suffix } } })
    await pool.end()
    await prisma.$disconnect()
  })
  const s = await seed(prisma, suffix)
  const organization = await prisma.organization.findUniqueOrThrow({
    where: { id: s.organizationId }, select: { externalOrgId: true, name: true },
  })
  assert.deepEqual(organization, { externalOrgId: s.uoaOrgId, name: null })
  const [teams, membershipCounts, people, links] = await Promise.all([
    prisma.team.findMany({ where: { id: { in: [s.a.teamId, s.b.teamId] } }, select: {
      externalOrgId: true, externalTeamId: true, name: true, project: { select: { name: true, teamId: true } },
    }, orderBy: { externalTeamId: 'asc' } }),
    Promise.all([
      prisma.organizationMember.count({ where: { organizationId: s.organizationId } }),
      prisma.teamMember.count({ where: { teamId: { in: [s.a.teamId, s.b.teamId] } } }),
      prisma.projectMember.count({ where: { projectId: { in: [s.a.projectId, s.b.projectId] } } }),
    ]),
    prisma.user.findMany({ where: { id: { in: [s.ceoId, s.devId] } }, select: {
      avatarUrl: true, displayName: true, email: true, passwordHash: true, uoaSub: true,
    } }),
    prisma.productAccountLink.count({ where: {
      organizationId: s.organizationId, productSlug: 'nessie', status: 'linked',
    } }),
  ])
  assert.equal(teams.length, 2)
  assert.ok(teams.every((team) => team.externalOrgId === s.uoaOrgId
    && team.name === null && team.project.name === null && team.project.teamId !== null))
  assert.deepEqual(membershipCounts, [0, 0, 0], 'UOA membership is not mirrored into local membership tables')
  assert.ok(people.every((person) => person.avatarUrl === null && person.displayName === null
    && person.email === null && person.passwordHash === null && person.uoaSub !== null))
  assert.equal(links, 2, 'both UOA people have a stable product link for live entitlement checks')
  await run(prisma, pool, s)
}

export const personal = (s: Seed, userId: string, team: Team) => ({
  agentId: null, organizationId: s.uoaOrgId, scope: 'personal' as const, subject: subjectOf(userId), teamId: team.uoaTeamId,
})
export const shared = (s: Seed, team: Team) => ({
  agentId: team.agentId, organizationId: s.uoaOrgId, scope: 'shared' as const, subject: null, teamId: team.uoaTeamId,
})
