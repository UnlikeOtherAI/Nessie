import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import type { PrismaClient } from '@prisma/client'
import { bindAgentToChannel, createAgentRecord } from '@nessie/team-admin'

import { bindHarnessPrismaToSession, createOriginalContentSessionFixture } from './original-session-content-fixture.js'
import { originalContentSuiteFixture } from './original-content-suite-fixture.js'

const suite = 'edit-authority'
const originalForSuite = originalContentSuiteFixture()
type Original = Awaited<ReturnType<typeof createOriginalContentSessionFixture>>
type Issued = Original['session']

export type AgentEditWorld = {
  original: Original
  prisma: PrismaClient
  orgId: string
  projectId: string
  teamId: string
  publicChannelId: string
  privateChannelId: string
  stewardUserId: string
  otherMemberUserId: string
  orgOwnerUserId: string
  outsiderUserId: string
  departedUserId: string
  runAs: <T>(userId: string, body: () => Promise<T>) => Promise<T>
  prismaAs: (userId: string) => PrismaClient
  revokeActor: (userId: string) => Promise<void>
  createPrivateAgent: (prisma: PrismaClient) => ReturnType<typeof createAgentRecord>
  createPersonOwnedAgent: (prisma: PrismaClient) => ReturnType<typeof createAgentRecord>
  createTeamOwnedAgent: (
    prisma: PrismaClient,
    channelId: string,
  ) => Promise<Awaited<ReturnType<typeof createAgentRecord>>>
  actor: (userId: string) => {
    organizationId: string
    userId: string
    uoaIdentity: NonNullable<Issued['claims']['uoaIdentity']>
  }
}

export const withAgentEditWorld = async (run: (world: AgentEditWorld) => Promise<void>) => {
  const original = originalForSuite()
  const orgId = original.session.claims.org
  const teamId = original.session.claims.team
  const projectId = randomUUID()
  const publicChannelId = randomUUID()
  const privateChannelId = randomUUID()
  const stewardSubject = `${suite}-steward-${randomUUID()}`
  const memberSubject = `${suite}-member-${randomUUID()}`
  const departedSubject = `${suite}-departed-${randomUUID()}`
  const outsiderSubject = `${suite}-outsider-${randomUUID()}`
  for (const subject of [stewardSubject, memberSubject, departedSubject, outsiderSubject]) {
    original.state.roles.set(subject, 'member')
  }
  const steward = await original.login(original.teams[0]!, stewardSubject)
  const otherMember = await original.login(original.teams[0]!, memberSubject)
  const departed = await original.login(original.teams[0]!, departedSubject)
  const otherOrganization = original.addOrganization()
  const outsider = await original.login(otherOrganization.teams[0]!, outsiderSubject, otherOrganization.organizationId)
  const orgOwnerUserId = original.session.claims.sub
  const issuedByUserId = new Map<string, Issued>([
    [steward.claims.sub, steward], [otherMember.claims.sub, otherMember],
    [departed.claims.sub, departed], [outsider.claims.sub, outsider],
    [orgOwnerUserId, original.session],
  ])
  const runAs = <T>(userId: string, body: () => Promise<T>) => {
    const issued = issuedByUserId.get(userId)
    assert.ok(issued, 'Each edit-authority operation must use an original UOA-issued session.')
    return original.runSession(issued, body)
  }
  const prismaAs = (userId: string) => {
    const issued = issuedByUserId.get(userId)
    assert.ok(issued, 'Each edit-authority actor must come from an original UOA-issued session.')
    return bindHarnessPrismaToSession(original.prisma, (body) => runAs(userId, body))
  }
  const prisma = prismaAs(orgOwnerUserId)
  await original.run(async () => {
    await original.prisma.project.create({ data: { id: projectId, name: `${suite}-${projectId}`, organizationId: orgId,
      teamId } })
    await original.prisma.channel.createMany({ data: [
      { id: publicChannelId, label: `${suite}-public`, organizationId: orgId, projectId,
        slug: `${suite}-pub-${randomUUID().slice(0, 8)}`, teamId, visibility: 'public' },
      { id: privateChannelId, label: `${suite}-private`, organizationId: orgId, projectId,
        slug: `${suite}-priv-${randomUUID().slice(0, 8)}`, teamId, visibility: 'private' },
    ] })
  })
  const actor = (userId: string) => {
    const issued = issuedByUserId.get(userId)
    assert.ok(issued, 'Actor ids must be backed by an original UOA-issued session.')
    const uoaIdentity = issued.claims.uoaIdentity
    assert.ok(uoaIdentity, 'The edit actor must carry the UOA identity from its issued session.')
    return { organizationId: issued.claims.org, userId: issued.claims.sub, uoaIdentity }
  }
  const revokeActor = async (userId: string) => {
    const issued = issuedByUserId.get(userId)
    assert.ok(issued, 'Only an original fixture person can be revoked.')
    original.excludePersonFromOrganization(issued.claims.uoaIdentity!.subject, original.org)
    await assert.rejects(() => original.runSession(issued, () => original.prisma.user.findFirst({
      where: { id: userId }, select: { id: true },
    })), (error: unknown) => error instanceof Error, 'A UOA-revoked session must no longer be admitted.')
  }
  const createPrivateAgent = (client: PrismaClient) => runAs(steward.claims.sub, () => createAgentRecord(client, {
    name: `private-${randomUUID()}`, organizationId: orgId, ownerUserId: steward.claims.sub,
    role: 'assistant', teamId, visibility: 'private',
  }))
  const createPersonOwnedAgent = (client: PrismaClient) => runAs(steward.claims.sub, () => createAgentRecord(client, {
    name: `person-owned-${randomUUID()}`, organizationId: orgId, ownerUserId: steward.claims.sub,
    projectId, role: 'assistant', teamId,
  }))
  const createTeamOwnedAgent = async (client: PrismaClient, channelId: string) => {
    return runAs(orgOwnerUserId, async () => {
      const agent = await createAgentRecord(client, {
        name: `team-owned-${randomUUID()}`, organizationId: orgId, projectId, role: 'assistant', teamId,
      })
      const binding = await bindAgentToChannel(client, {
        agentId: agent.id, channelId, organizationId: orgId, userId: orgOwnerUserId,
      })
      assert.ok(binding, 'The original owner must be able to bind its product-created agent.')
      return agent
    })
  }
  await run({ original, prisma, orgId, projectId, teamId, publicChannelId, privateChannelId,
    stewardUserId: steward.claims.sub, otherMemberUserId: otherMember.claims.sub,
    orgOwnerUserId, outsiderUserId: outsider.claims.sub, departedUserId: departed.claims.sub,
    runAs, prismaAs, revokeActor, createPrivateAgent, createPersonOwnedAgent, createTeamOwnedAgent, actor })
}
