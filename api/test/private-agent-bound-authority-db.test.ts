import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import type { UoaSessionIdentity } from '@nessie/schemas'
import { ensurePrivateAgentHome } from '@nessie/team-admin'
import type { ResolveLiveEntitlementsDeps } from '@nessie/runtime'

import { resolveHomeAgentConversation } from '../src/services/private-agent-conversations.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

type BoundSeed = {
  agentId: string
  homeChannelId: string
  organizationId: string
  ownerUserId: string
  orgOwnerUserId: string
  otherMemberUserId: string
  prisma: PrismaClient
  teamId: string
  identities: ReadonlyMap<string, UoaSessionIdentity>
  subjects: ReadonlyMap<string, string>
  externalOrgId: string
  externalTeamId: string
}

const seed = async (label: string): Promise<BoundSeed> => {
  const prisma = new PrismaClient()
  const organizationId = randomUUID()
  const externalOrgId = `uoa-private-org-${randomUUID()}`
  const externalTeamId = `uoa-private-team-${randomUUID()}`
  const userIds = [randomUUID(), randomUUID(), randomUUID()]
  const subjects = new Map(userIds.map((userId, index) => [userId, `${label}-${index}-${randomUUID()}`]))
  const organization = await prisma.organization.create({ data: { id: organizationId, externalOrgId, name: null } })
  await prisma.user.createMany({ data: userIds.map(userId => ({ id: userId, uoaSub: subjects.get(userId)! })) })
  await prisma.organizationPrincipal.createMany({ data: userIds.map(userId => ({
    organizationId, userId, uoaSub: subjects.get(userId)!,
  })) })
  await prisma.productAccountLink.createMany({ data: userIds.map(userId => ({
    organizationId, userId, productSlug: 'nessie', status: 'linked', activeOrgId: externalOrgId,
    activeTeamId: externalTeamId, uoaSub: subjects.get(userId)!, uoaTokenVersion: 1,
  })) })
  const anchor = await prisma.project.create({ data: { organizationId, name: null } })
  const team = await prisma.team.create({ data: { name: null, projectId: anchor.id, externalOrgId, externalTeamId } })
  await prisma.project.update({ where: { id: anchor.id }, data: { teamId: team.id } })
  const ownerUserId = userIds[0]!
  const agent = await prisma.$transaction(async tx => {
    const created = await tx.agent.create({ data: { name: 'Pirate', organizationId, ownerUserId,
      teamId: team.id, visibility: 'private' }, select: { id: true } })
    const homeChannelId = await ensurePrivateAgentHome(tx, { agentId: created.id, label: 'Pirate',
      organizationId, ownerUserId, teamId: team.id })
    return { id: created.id, homeChannelId }
  })
  const identities = new Map(userIds.map(userId => [userId, {
    subject: subjects.get(userId)!, tokenVersion: 1, organizationId: externalOrgId, teamId: externalTeamId,
  }]))
  return {
    agentId: agent.id, homeChannelId: agent.homeChannelId,
    ownerUserId, otherMemberUserId: userIds[1]!, orgOwnerUserId: userIds[2]!, organizationId,
    prisma, teamId: team.id, identities, subjects, externalOrgId, externalTeamId,
  }
}

const teardown = async (seeded: BoundSeed) => {
  const { organizationId, prisma } = seeded
  await prisma.agent.deleteMany({ where: { organizationId } })
  await prisma.channel.deleteMany({ where: { organizationId } })
  await prisma.team.deleteMany({ where: { project: { organizationId } } })
  await prisma.project.deleteMany({ where: { organizationId } })
  await prisma.productAccountLink.deleteMany({ where: { organizationId } })
  await prisma.organizationPrincipal.deleteMany({ where: { organizationId } })
  await prisma.user.deleteMany({ where: { id: { in: [seeded.ownerUserId,
    seeded.otherMemberUserId, seeded.orgOwnerUserId] } } })
  await prisma.organization.delete({ where: { id: organizationId } })
  await prisma.$disconnect()
}

const entitlementDeps = (context: BoundSeed): ResolveLiveEntitlementsDeps => {
  const keys = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const settings = { authBaseUrl: 'https://uoa.example.test', clientSecret: 'private-agent-test',
    configUrl: 'https://nessie.example.test/config', sourceDomain: 'nessie.example.test', kid: 'fixture',
    privateKeyPem: keys.privateKey.export({ format: 'pem', type: 'pkcs1' }).toString() }
  return {
    settings, resolveHost: async () => ['8.8.8.8'] as never,
    fetchImpl: (async (_url: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
      const assertion = new Headers(init?.headers).get('X-UOA-Subject-Assertion')!
      const subject = JSON.parse(Buffer.from(assertion.split('.')[1]!, 'base64url').toString()).sub as string
      const isOwner = subject === context.subjects.get(context.ownerUserId)
      const isOrgOwner = subject === context.subjects.get(context.orgOwnerUserId)
      return new Response(JSON.stringify({ org: { org_id: context.externalOrgId,
        org_role: isOrgOwner ? 'owner' : 'member', teams: isOwner ? [context.externalTeamId] : [] } }))
    }) as never,
  }
}

dbTest('bound private-agent home uses current exact-team membership without copied projections', async () => {
  const context = await seed('private-agent-bound-owner')
  const { agentId, organizationId, ownerUserId, prisma, teamId } = context
  const deps = entitlementDeps(context)
  const identity = context.identities.get(ownerUserId)!

  try {
    assert.equal(await prisma.organizationMember.count({ where: { organizationId } }), 0)
    assert.equal(await prisma.teamMember.count({ where: { teamId } }), 0)
    const outcome = await resolveHomeAgentConversation(prisma, {
      agentIds: [agentId], organizationId, teamId, userId: ownerUserId, userIds: [], uoaIdentity: identity,
    }, deps)
    assert.equal(outcome.kind, 'channel')
    if (outcome.kind === 'channel') assert.equal(outcome.channel.id, context.homeChannelId)

    const child = await prisma.agent.create({ data: { name: 'Pirate child', organizationId,
      ownerUserId, parentAgentId: agentId, role: 'subtask', teamId, visibility: 'private' }, select: { id: true } })
    assert.deepEqual(await resolveHomeAgentConversation(prisma, {
      agentIds: [child.id], organizationId, teamId, userId: ownerUserId, userIds: [],
      uoaIdentity: identity,
    }, deps), { kind: 'none' }, 'a child agent is not an owner-addressable private home')

    for (const userId of [context.otherMemberUserId, context.orgOwnerUserId]) {
      assert.deepEqual(await resolveHomeAgentConversation(prisma, {
        agentIds: [agentId], organizationId, teamId, userId, userIds: [],
        uoaIdentity: context.identities.get(userId)!,
      }, deps), { kind: 'none' }, 'organization standing and another principal do not grant the owner home')
    }
  } finally {
    await teardown(context)
  }
})
