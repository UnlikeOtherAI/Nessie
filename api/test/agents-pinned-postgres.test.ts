import assert from 'node:assert/strict'
import test from 'node:test'

import Fastify from 'fastify'
import { PrismaClient } from '@prisma/client'
import {
  parseOrganizationId,
  parseProjectId,
  parseTeamId,
  type AuthorizedActionContext,
} from '@nessie/schemas'

import { registerAgentsPinnedRoutes } from '../src/routes/agents-pinned.js'
import { countedAgentWhere } from '../src/services/agent-model-pins.js'

/**
 * `GET /api/agents/pinned` — the agents behind a disabled model row's "Still
 * used by N agents". Against a real database because the answer is the
 * caller's agent entitlement (bindings, privacy) cut to one exact pair: it
 * lists what the Agents page would show this person, never another person's
 * private agent, and leaves out what the count leaves out — deleted agents and
 * the subtask helpers an agent spawns.
 */

const suite = 'b4c2'
const id = (n: string) => `00000000-0000-4000-8000-${suite}${n}`
const orgId = id('00000001')
const projectId = id('00000002')
const designId = id('00000003')
const salesId = id('00000004')
const ownerId = id('00000010')
const memberId = id('00000011')
const otherId = id('00000012')
const userIds = [ownerId, memberId, otherId]
const atlasId = id('00000020')

const PROVIDER = `svc-${suite}`
const MODEL_A = `model-a-${suite}`
const MODEL_B = `model-b-${suite}`

const dbTest = process.env.DATABASE_URL ? test : test.skip

const actorFor = (userId: string, role: string, teamId = designId): AuthorizedActionContext => ({
  actor: { actorType: 'user', actorId: userId, roles: [role] },
  tenant: {
    organizationId: parseOrganizationId(orgId),
    projectId: parseProjectId(projectId),
    teamId: parseTeamId(teamId),
  },
  actionContext: { requestId: `req-pinned-${userId}`, teamId: parseTeamId(teamId) },
} as AuthorizedActionContext)

const cleanup = async (prisma: PrismaClient) => {
  await prisma.agent.deleteMany({ where: { organizationId: orgId, parentAgentId: { not: null } } })
  await prisma.agent.deleteMany({ where: { organizationId: orgId } })
  await prisma.team.deleteMany({ where: { id: { in: [designId, salesId] } } })
  await prisma.project.deleteMany({ where: { id: projectId } })
  await prisma.organizationPrincipal.deleteMany({ where: { organizationId: orgId } })
  await prisma.organizationMember.deleteMany({ where: { userId: { in: userIds } } })
  await prisma.user.deleteMany({ where: { id: { in: userIds } } })
  await prisma.organization.deleteMany({ where: { id: orgId } })
}

const seed = async (prisma: PrismaClient) => {
  await prisma.organization.create({ data: { id: orgId, name: `org-pinned-${suite}` } })
  await prisma.user.createMany({
    data: [
      { id: ownerId, displayName: 'Olivia Owner' },
      { id: memberId, displayName: 'Mia Member' },
      { id: otherId, displayName: 'Oscar Other' },
    ].map((user, index) => ({ ...user, email: `pinned-${suite}-${index}@test.local` })),
  })
  // Agent ownership references stable organization attribution; local role
  // and active membership remain the separate access authority.
  await prisma.organizationPrincipal.createMany({
    data: userIds.map((userId) => ({ organizationId: orgId, userId })),
  })
  await prisma.organizationMember.createMany({
    data: [
      { organizationId: orgId, role: 'owner', userId: ownerId },
      { organizationId: orgId, role: 'member', userId: memberId },
      { organizationId: orgId, role: 'member', userId: otherId },
    ],
  })
  await prisma.project.create({ data: { id: projectId, name: `p-${suite}`, organizationId: orgId } })
  await prisma.team.createMany({
    data: [
      { id: designId, name: `Design ${suite}`, projectId },
      { id: salesId, name: `Sales ${suite}`, projectId },
    ],
  })
  const agent = (name: string, fields: Record<string, unknown> = {}) => ({
    model: MODEL_A,
    name,
    organizationId: orgId,
    provider: PROVIDER,
    teamId: designId,
    ...fields,
  })
  await prisma.agent.create({ data: agent('Atlas', { id: atlasId }) })
  await prisma.agent.createMany({
    data: [
      agent('Beacon', { ownerUserId: ownerId, visibility: 'private' }),
      // Somebody else's private agent: counted, never listed to the owner.
      agent('Cipher', { ownerUserId: otherId, visibility: 'private' }),
      agent('Delta helper', { parentAgentId: atlasId }),
      agent('Echo', { deletedAt: new Date() }),
      agent('Foxtrot', { model: MODEL_B }),
      agent('Gamma', { teamId: salesId }),
    ],
  })
}

const withApp = async (
  actor: AuthorizedActionContext,
  run: (inject: (url: string) => Promise<{ names: string[]; status: number }>) => Promise<void>,
) => {
  const prisma = new PrismaClient()
  const app = Fastify({ logger: false })
  try {
    await cleanup(prisma)
    await seed(prisma)
    registerAgentsPinnedRoutes(app, { prisma, requireActorContext: () => actor } as unknown as Parameters<
      typeof registerAgentsPinnedRoutes
    >[1])
    await run(async (url) => {
      const res = await app.inject({ method: 'GET', url })
      const body = res.json() as { data?: Array<{ name: string }> }
      return { names: (body.data ?? []).map((agent) => agent.name), status: res.statusCode }
    })
  } finally {
    await app.close()
    await cleanup(prisma)
    await prisma.$disconnect()
  }
}

const pinned = (fields: Record<string, string>) => `/api/agents/pinned?${new URLSearchParams(fields).toString()}`

dbTest('an owner sees the agents on the pair they may see, and nothing the count leaves out', async () => {
  // Inside the selected team only: Sales's Gamma is that team's.
  await withApp(actorFor(ownerId, 'owner'), async (inject) => {
    const { names, status } = await inject(pinned({ model: MODEL_A, provider: PROVIDER }))
    assert.equal(status, 200)
    assert.deepEqual(names, ['Atlas', 'Beacon'])
  })
})

dbTest('a team’s catalogue asks for that team’s agents only, from inside that team', async () => {
  await withApp(actorFor(ownerId, 'owner', salesId), async (inject) => {
    const { names } = await inject(pinned({ model: MODEL_A, provider: PROVIDER, teamId: salesId }))
    assert.deepEqual(names, ['Gamma'])
  })
})

dbTest('another team’s catalogue names none of its agents', async () => {
  // A team id in the query never replaces the selected team.
  await withApp(actorFor(ownerId, 'owner'), async (inject) => {
    const { names } = await inject(pinned({ model: MODEL_A, provider: PROVIDER, teamId: salesId }))
    assert.deepEqual(names, [])
  })
})

dbTest('the list is the caller’s own agent list narrowed, never widened', async () => {
  // A plain member reaches agents through the channels they are in; nothing
  // here is bound anywhere, so they see none of them — not even the pair.
  await withApp(actorFor(memberId, 'member'), async (inject) => {
    const { names, status } = await inject(pinned({ model: MODEL_A, provider: PROVIDER }))
    assert.equal(status, 200)
    assert.deepEqual(names, [])
  })
})

dbTest('the pair is named whole, or the request is the caller’s error', async () => {
  await withApp(actorFor(ownerId, 'owner'), async (inject) => {
    assert.equal((await inject(pinned({ provider: PROVIDER }))).status, 400)
    assert.equal((await inject(pinned({ model: MODEL_A, provider: PROVIDER, teamId: 'design' }))).status, 400)
  })
})

test('the count and the list read one definition of an agent on a model, inside the selected team', () => {
  assert.deepEqual(countedAgentWhere({ organizationId: 'org-1', teamId: 'team-1' }), {
    deletedAt: null, organizationId: 'org-1', parentAgentId: null, teamId: 'team-1',
  })
})
