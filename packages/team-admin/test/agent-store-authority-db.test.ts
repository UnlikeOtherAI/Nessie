import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema } from '@nessie/schemas'

import {
  AgentStoreError,
  resolveAgentPublishAuthority,
  resolveListingManageAuthority,
  type AgentStoreAuthorityDeps,
  type AgentStoreManagedListing,
} from '../src/index.js'
import { createMember, createOrganization, createTeam, dbTest, removeTenants, type MemberRole } from './agent-store-db-fixture.js'

/**
 * Who may publish and who manages a listing, on the live local membership the
 * API's request admission reads (docs/plans/2026-10-05-agent-store/
 * 01-product.md → P2; 03-architecture.md → "Routes").
 */

const seed = async (prisma: PrismaClient) => {
  const organization = await createOrganization(prisma, 'authority')
  const teamA = await createTeam(prisma, organization.id, `Team A ${randomUUID()}`)
  const teamB = await createTeam(prisma, organization.id, `Team B ${randomUUID()}`)
  const owner = await createMember(prisma, organization.id, 'member', [teamA.id, teamB.id])
  const admin = await createMember(prisma, organization.id, 'admin', [teamA.id, teamB.id])
  const colleague = await createMember(prisma, organization.id, 'member', [teamA.id])
  const project = await prisma.project.create({
    data: { name: 'A work', organizationId: organization.id, teamId: teamA.id, visibility: 'public' },
  })
  const room = await prisma.channel.create({
    data: {
      label: 'a-room', organizationId: organization.id, projectId: project.id, slug: `a-room-${randomUUID()}`,
      teamId: teamA.id, visibility: 'public',
    },
  })
  const agent = (name: string, extra: Record<string, unknown> = {}) => prisma.agent.create({
    data: { name, organizationId: organization.id, ownerUserId: owner.id, teamId: teamA.id, visibility: 'team', ...extra },
  })
  const steward = await agent('Steward')
  // Bound in a public room of team A, so the colleague can see it working.
  await prisma.agentBinding.create({ data: { agentId: steward.id, channelId: room.id } })
  const agents = {
    builtIn: await agent('Built in', { ownerUserId: null, systemManaged: true }),
    external: await agent('External', { executionMode: 'external_mcp' }),
    helper: await agent('Helper', { parentAgentId: steward.id }),
    local: await agent('Local', { provider: 'local/ollama' }),
    private: await agent('Private', { visibility: 'private' }),
    steward,
  }
  const actor = (userId: string, role: MemberRole, teamId: string) => AuthorizedActionContextSchema.parse({
    actionContext: { requestId: randomUUID() },
    actor: { actorId: userId, actorType: 'user', roles: [role] },
    tenant: { organizationId: organization.id, teamId },
  })
  return { actor, admin, agents, colleague, organization, owner, teamA, teamB }
}

type Fixture = Awaited<ReturnType<typeof seed>>

/** This package runs its files in one process; a UOA suite configures its deployment at import time. */
const withLocalIdentity = async (run: (prisma: PrismaClient, fixture: Fixture) => Promise<void>): Promise<void> => {
  const uoa = { config: process.env.UOA_CONFIG_URL, domain: process.env.UOA_DOMAIN }
  delete process.env.UOA_CONFIG_URL
  delete process.env.UOA_DOMAIN
  const prisma = new PrismaClient()
  const fixture = await seed(prisma)
  try {
    await run(prisma, fixture)
  } finally {
    await removeTenants(prisma, [fixture.organization.id], [fixture.owner.id, fixture.admin.id, fixture.colleague.id])
    await prisma.$disconnect()
    if (uoa.config !== undefined) process.env.UOA_CONFIG_URL = uoa.config
    if (uoa.domain !== undefined) process.env.UOA_DOMAIN = uoa.domain
  }
}

const documents = (readable: boolean) => {
  const asked: string[] = []
  const deps: AgentStoreAuthorityDeps = {
    canReadAgentDocumentsHome: async (_actor, agentId) => {
      asked.push(agentId)
      return readable
    },
  }
  return { asked, deps }
}

/** A missing agent is the house 404; a refusal is a 403 that names its reason. */
const refusedWith = (code: 'AGENT_NOT_FOUND' | 'AGENT_STORE_NOT_PUBLISHABLE', reason?: string) => (error: unknown): boolean =>
  error instanceof AgentStoreError
  && error.code === code
  && error.statusCode === (code === 'AGENT_NOT_FOUND' ? 404 : 403)
  && (reason === undefined || (error.details as { reason?: string } | undefined)?.reason === reason)

dbTest('publishing takes edit authority and the Documents read; Public takes an owner or admin', async () => {
  await withLocalIdentity(async (prisma, f) => {
    const readable = documents(true)
    const byOwner = await resolveAgentPublishAuthority(prisma, readable.deps, f.actor(f.owner.id, 'member', f.teamA.id),
      f.agents.steward.id)
    assert.equal(byOwner.agent.id, f.agents.steward.id)
    assert.deepEqual(byOwner.audiences, ['team', 'organization'])
    assert.deepEqual(readable.asked, [f.agents.steward.id], 'the Documents home of the agent being published is asked about')

    const byAdmin = await resolveAgentPublishAuthority(prisma, readable.deps, f.actor(f.admin.id, 'admin', f.teamA.id),
      f.agents.steward.id)
    assert.deepEqual(byAdmin.audiences, ['team', 'organization', 'global'])

    await assert.rejects(resolveAgentPublishAuthority(prisma, readable.deps, f.actor(f.colleague.id, 'member', f.teamA.id),
      f.agents.steward.id), refusedWith('AGENT_STORE_NOT_PUBLISHABLE', 'not_yours_to_edit'),
    'a member who sees the agent working but may not edit it')
    await assert.rejects(resolveAgentPublishAuthority(prisma, documents(false).deps,
      f.actor(f.owner.id, 'member', f.teamA.id), f.agents.steward.id),
    refusedWith('AGENT_STORE_NOT_PUBLISHABLE', 'not_yours_to_edit'), 'reading the agent is not enough to carry it out')
  })
})

dbTest('an agent the publisher cannot reach is missing, never refused', async () => {
  await withLocalIdentity(async (prisma, f) => {
    const { deps } = documents(true)
    const missing = refusedWith('AGENT_NOT_FOUND')
    await resolveAgentPublishAuthority(prisma, deps, f.actor(f.owner.id, 'member', f.teamA.id), f.agents.private.id)
    await assert.rejects(resolveAgentPublishAuthority(prisma, deps, f.actor(f.admin.id, 'admin', f.teamA.id),
      f.agents.private.id), missing, 'another person\'s private agent, for an organisation admin too')
    await assert.rejects(resolveAgentPublishAuthority(prisma, deps, f.actor(f.owner.id, 'member', f.teamB.id),
      f.agents.steward.id), missing, 'an agent of another team than the selected one')
    await assert.rejects(resolveAgentPublishAuthority(prisma, deps, f.actor(f.admin.id, 'admin', f.teamA.id),
      f.agents.builtIn.id), missing, 'a built-in agent')
    await assert.rejects(resolveAgentPublishAuthority(prisma, deps, f.actor(f.owner.id, 'member', f.teamA.id),
      randomUUID()), missing)
    const asAgent = AuthorizedActionContextSchema.parse({
      actionContext: { requestId: randomUUID() },
      actor: { actorId: f.agents.steward.id, actorType: 'agent', roles: ['admin'] },
      tenant: { organizationId: f.organization.id, teamId: f.teamA.id },
    })
    await assert.rejects(resolveAgentPublishAuthority(prisma, deps, asAgent, f.agents.steward.id), missing,
      'publishing is a person\'s act')
    await prisma.agent.update({ where: { id: f.agents.steward.id }, data: { deletedAt: new Date() } })
    await assert.rejects(resolveAgentPublishAuthority(prisma, deps, f.actor(f.owner.id, 'member', f.teamA.id),
      f.agents.steward.id), missing, 'a deleted agent')
  })
})

dbTest('a reachable agent that cannot be copied names its reason', async () => {
  await withLocalIdentity(async (prisma, f) => {
    const { deps } = documents(true)
    const asOwner = f.actor(f.owner.id, 'member', f.teamA.id)
    await assert.rejects(resolveAgentPublishAuthority(prisma, deps, f.actor(f.admin.id, 'admin', f.teamA.id),
      f.agents.helper.id), refusedWith('AGENT_STORE_NOT_PUBLISHABLE', 'helper'))
    await assert.rejects(resolveAgentPublishAuthority(prisma, deps, asOwner, f.agents.local.id),
      refusedWith('AGENT_STORE_NOT_PUBLISHABLE', 'local_model'))
    await assert.rejects(resolveAgentPublishAuthority(prisma, deps, asOwner, f.agents.external.id),
      refusedWith('AGENT_STORE_NOT_PUBLISHABLE', 'external_product'))
  })
})

dbTest('a listing is managed from its own team; Withdraw reaches an admin elsewhere only beyond the team', async () => {
  await withLocalIdentity(async (prisma, f) => {
    const listing = (audience: AgentStoreManagedListing['audience'], sourceAgentId: string | null = f.agents.steward.id) => ({
      audience, createdByUserId: f.owner.id, organizationId: f.organization.id, sourceAgentId, teamId: f.teamA.id,
    })
    const manage = (userId: string, role: MemberRole, teamId: string, row: AgentStoreManagedListing, readable = true) =>
      resolveListingManageAuthority(prisma, documents(readable).deps, f.actor(userId, role, teamId), row)
    const team = listing('team')
    const organizationWide = listing('organization')
    const everyone = listing('global')

    assert.deepEqual(await manage(f.owner.id, 'member', f.teamA.id, team),
      { canWithdraw: true, manages: true, sourceAgentAlive: true })
    assert.deepEqual(await manage(f.admin.id, 'admin', f.teamA.id, team),
      { canWithdraw: true, manages: true, sourceAgentAlive: true })
    assert.deepEqual(await manage(f.colleague.id, 'member', f.teamA.id, team),
      { canWithdraw: false, manages: false, sourceAgentAlive: true })
    assert.deepEqual(await manage(f.owner.id, 'member', f.teamA.id, team, false),
      { canWithdraw: false, manages: false, sourceAgentAlive: true }, 'managing reads the Documents home too')
    assert.deepEqual(await manage(f.owner.id, 'member', f.teamB.id, everyone),
      { canWithdraw: false, manages: false, sourceAgentAlive: true }, 'a manager\'s reads stay in the listing\'s team')
    assert.deepEqual(await manage(f.admin.id, 'admin', f.teamB.id, team),
      { canWithdraw: false, manages: false, sourceAgentAlive: true }, 'a team listing is team content')
    for (const reaching of [organizationWide, everyone]) {
      assert.deepEqual(await manage(f.admin.id, 'admin', f.teamB.id, reaching),
        { canWithdraw: true, manages: false, sourceAgentAlive: true }, `${reaching.audience}: Withdraw from any team`)
    }
    assert.deepEqual(await manage(f.owner.id, 'member', f.teamA.id, { ...team, organizationId: randomUUID() }),
      { canWithdraw: false, manages: false, sourceAgentAlive: false }, 'another organisation\'s listing')

    await prisma.agent.update({ where: { id: f.agents.steward.id }, data: { deletedAt: new Date() } })
    assert.deepEqual(await manage(f.owner.id, 'member', f.teamA.id, team),
      { canWithdraw: true, manages: true, sourceAgentAlive: false }, 'its creator keeps it when the agent is gone')
    assert.deepEqual(await manage(f.admin.id, 'admin', f.teamA.id, team),
      { canWithdraw: true, manages: true, sourceAgentAlive: false })
    assert.deepEqual(await manage(f.colleague.id, 'member', f.teamA.id, team),
      { canWithdraw: false, manages: false, sourceAgentAlive: false })
    assert.deepEqual(await manage(f.colleague.id, 'member', f.teamA.id, listing('team', null)),
      { canWithdraw: false, manages: false, sourceAgentAlive: false }, 'a listing whose agent was never recorded')
  })
})
