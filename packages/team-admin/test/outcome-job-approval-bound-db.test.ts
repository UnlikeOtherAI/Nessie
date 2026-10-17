import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { approveOutcomeJobSetup, bindOutcomeJobSetupCard, proposeOutcomeJobSetup } from '../src/outcome-jobs.js'
import type { UoaRosterDeps } from '../src/uoa-org-roster.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
dbTest('bound approval admits two requester agents in one transaction and refuses a revoked team', async () => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const organizationId = randomUUID()
  const projectId = randomUUID()
  const teamId = randomUUID()
  const otherProjectId = randomUUID()
  const otherTeamId = randomUUID()
  const otherChannelId = randomUUID()
  const userId = randomUUID()
  const externalOrgId = `outcome-org-${suffix}`
  const externalTeamId = `outcome-team-${suffix}`
  const otherExternalTeamId = `outcome-team-other-${suffix}`
  const subject = `outcome-owner-${suffix}`
  const identity = { organizationId: externalOrgId, subject, teamId: externalTeamId, tokenVersion: 7 }
  const previousEnv = Object.fromEntries([
    'UOA_DOMAIN', 'UOA_CONFIG_URL', 'UOA_BASE_URL', 'UOA_CONFIG_JWT_PRIVATE_KEY_B64',
    'UOA_CONFIG_JWT_KID', 'UOA_CLIENT_SECRET', 'UOA_JWKS_URL', 'UOA_REDIRECT_URL',
  ].map((key) => [key, process.env[key]]))
  const privateKey = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey
    .export({ format: 'pem', type: 'pkcs8' }).toString()
  Object.assign(process.env, {
    UOA_DOMAIN: 'nessie.example.test', UOA_CONFIG_URL: 'https://nessie.example.test/config',
    UOA_BASE_URL: 'https://8.8.8.8', UOA_CONFIG_JWT_PRIVATE_KEY_B64: Buffer.from(privateKey).toString('base64'),
    UOA_CONFIG_JWT_KID: `outcome-${suffix}`, UOA_CLIENT_SECRET: 'test-only-secret',
    UOA_JWKS_URL: 'https://nessie.example.test/jwks',
    UOA_REDIRECT_URL: 'https://nessie.example.test/auth/callback',
  })
  const originalFetch = globalThis.fetch
  let teamActive = true
  let unavailable = false
  let moveOriginDuringRosterRead = false
  let originMoved = false
  globalThis.fetch = async (input) => {
    const url = new URL(input instanceof Request ? input.url : String(input))
    if (unavailable) return new Response('{}', { status: 503 })
    if (url.pathname.endsWith('/org/me')) {
      return Response.json({ org: {
        org_id: externalOrgId, org_role: 'owner',
        teams: teamActive ? [externalTeamId] : [],
        team_roles: teamActive ? { [externalTeamId]: 'admin' } : {},
      } })
    }
    return new Response('{}', { status: 404 })
  }
  let organizationCreated = false
  try {
    await prisma.$transaction(async (tx) => {
      await tx.organization.create({ data: { id: organizationId, externalOrgId, name: null } })
      organizationCreated = true
      await tx.user.create({ data: { id: userId, uoaSub: subject } })
      await tx.organizationPrincipal.create({ data: { organizationId, userId, uoaSub: subject } })
      await tx.project.create({ data: { id: projectId, organizationId, name: null } })
      await tx.team.create({ data: { id: teamId, projectId, name: null, externalOrgId, externalTeamId } })
      await tx.project.update({ where: { id: projectId }, data: { teamId } })
      await tx.productAccountLink.create({ data: {
        organizationId, userId, productSlug: 'nessie', status: 'linked', uoaSub: subject,
        uoaTokenVersion: 7, activeOrgId: externalOrgId, activeTeamId: externalTeamId,
      } })
      await tx.project.create({ data: { id: otherProjectId, organizationId, name: null } })
      await tx.team.create({ data: { id: otherTeamId, projectId: otherProjectId,
        name: null, externalOrgId, externalTeamId: otherExternalTeamId } })
      await tx.project.update({ where: { id: otherProjectId }, data: { teamId: otherTeamId } })
    })
    const channel = await prisma.channel.create({ data: { organizationId, projectId, teamId,
      slug: `outcome-bound-${suffix}`, label: 'Work', visibility: 'public' } })
    const thread = await prisma.thread.create({ data: { channelId: channel.id } })
    await prisma.channel.create({ data: { id: otherChannelId, organizationId, projectId: otherProjectId,
      teamId: otherTeamId, slug: `outcome-other-${suffix}`, label: 'Other team', visibility: 'public' } })
    const lead = await prisma.agent.create({ data: { organizationId, ownerUserId: userId, teamId,
      visibility: 'private', name: 'Bound lead' } })
    const job = await prisma.outcomeJob.create({ data: { organizationId, requesterUserId: userId,
      originThreadId: thread.id, leadAgentId: lead.id, title: 'Bound approval', outcome: 'A response' } })
    const actor = () => AuthorizedActionContextSchema.parse({
      actor: { actorType: 'user', actorId: userId, roles: ['owner'] },
      tenant: { organizationId, teamId },
      actionContext: { requestId: randomUUID(), uoaIdentity: identity },
    })
    const rosterDeps: UoaRosterDeps = {
      resolveHost: async () => ['8.8.8.8'],
      fetchImpl: async (resource) => {
        const path = new URL(String(resource)).pathname
        if (unavailable) return new Response('{}', { status: 503 })
        if (path.endsWith('/org/me')) return Response.json({ org: {
          org_id: externalOrgId, org_role: 'owner', teams: teamActive ? [externalTeamId] : [],
          team_roles: teamActive ? { [externalTeamId]: 'admin' } : {},
        } })
        if (path.endsWith('/members')) {
          if (moveOriginDuringRosterRead && !originMoved) {
            await prisma.thread.update({ where: { id: thread.id }, data: { channelId: otherChannelId } })
            originMoved = true
          }
          return Response.json({ data: teamActive ? [{
            subject, status: 'ACTIVE', role: 'member', orgRole: 'owner', identity: { displayName: 'Live owner' },
          }] : [], meta: { hasMore: false } })
        }
        return new Response('{}', { status: 404 })
      },
    }
    const proposal = (names: string[]) => ({
      scope: { resourceRefs: [], allowedActions: [], audience: { kind: 'private' as const } },
      budget: { currency: 'USD' as const, maxTokens: 1000 }, members: [],
      proposedAgents: names.map((name) => ({ key: name.toLowerCase(), name,
        role: 'Researcher', instructions: 'Read the source.', toolIds: [] })),
      deliverables: ['Answer in chat'],
    })
    const bindResolvedCard = async (jobId: string, revisionId: string) => {
      const postingRun = await prisma.run.create({ data: {
        agentId: lead.id, threadId: thread.id, outcomeJobId: jobId, status: 'completed',
      } })
      const cardMessage = await prisma.message.create({ data: {
        threadId: thread.id, agentId: lead.id, role: 'assistant', content: 'Review this setup',
      } })
      const response = await prisma.message.create({ data: {
        threadId: thread.id, userId, role: 'user', content: 'Accept',
      } })
      const card = await prisma.agentCard.create({ data: {
        organizationId, channelId: channel.id, threadId: thread.id, agentId: lead.id,
        runId: postingRun.id, messageId: cardMessage.id, responseMessageId: response.id,
        respondentUserIds: [userId], spec: {}, status: 'open',
        preparedActions: { accept: { tool: 'outcome_job_approve', arguments: { jobId, revisionId } } },
      } })
      await bindOutcomeJobSetupCard(prisma, jobId, revisionId, card.id)
      await prisma.agentCard.update({ where: { id: card.id }, data: {
        status: 'resolved', resolvedActionKey: 'accept', resolvedByUserId: userId, resolvedAt: new Date(),
      } })
      return response.id
    }

    const revision = await proposeOutcomeJobSetup(prisma, actor(), job.id,
      proposal(['Bound One', 'Bound Two']), undefined, undefined, rosterDeps)
    const responseId = await bindResolvedCard(job.id, revision.id)
    await approveOutcomeJobSetup(prisma, actor(), job.id, {
      revisionId: revision.id, responseMessageId: responseId,
    }, rosterDeps)
    const configured = await prisma.outcomeJobConfiguredAgent.findMany({ where: { outcomeJobId: job.id } })
    assert.equal(configured.length, 2)
    const approvedAgentIds = configured.map(({ plannedAgentId }) => plannedAgentId)
    assert.equal(await prisma.agent.count({ where: { id: { in: approvedAgentIds } } }), 2)
    assert.equal(await prisma.organizationMember.count({ where: { organizationId, userId } }), 0)
    assert.equal(await prisma.teamMember.count({ where: { teamId, userId } }), 0)
    assert.deepEqual(await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: {
      email: true, displayName: true, avatarUrl: true,
    } }), { email: null, displayName: null, avatarUrl: null })

    const movedJob = await prisma.outcomeJob.create({ data: { organizationId, requesterUserId: userId,
      originThreadId: thread.id, leadAgentId: lead.id, title: 'Moved origin', outcome: 'A response' } })
    const movedRevision = await proposeOutcomeJobSetup(prisma, actor(), movedJob.id,
      proposal(['Must not cross the moved origin']), undefined, undefined, rosterDeps)
    const movedResponseId = await bindResolvedCard(movedJob.id, movedRevision.id)
    moveOriginDuringRosterRead = true
    await assert.rejects(approveOutcomeJobSetup(prisma, actor(), movedJob.id, {
      revisionId: movedRevision.id, responseMessageId: movedResponseId,
    }, rosterDeps), { code: 'OUTCOME_JOB_PROPOSAL_STALE' })
    assert.equal(originMoved, true)
    assert.equal(await prisma.agent.count({ where: {
      organizationId, name: 'Must not cross the moved origin',
    } }), 0)
    await prisma.thread.update({ where: { id: thread.id }, data: { channelId: channel.id } })
    moveOriginDuringRosterRead = false

    const revokedJob = await prisma.outcomeJob.create({ data: { organizationId, requesterUserId: userId,
      originThreadId: thread.id, leadAgentId: lead.id, title: 'Revoked approval', outcome: 'A response' } })
    const revokedRevision = await proposeOutcomeJobSetup(prisma, actor(), revokedJob.id,
      proposal(['Never created']), undefined, undefined, rosterDeps)
    const revokedResponseId = await bindResolvedCard(revokedJob.id, revokedRevision.id)
    teamActive = false
    const before = await prisma.agent.count({ where: { organizationId } })
    await assert.rejects(approveOutcomeJobSetup(prisma, actor(), revokedJob.id, {
      revisionId: revokedRevision.id, responseMessageId: revokedResponseId,
    }, rosterDeps), { code: 'OUTCOME_JOB_ACCESS_DENIED' })
    assert.equal(await prisma.agent.count({ where: { organizationId } }), before)
    teamActive = true
    unavailable = true
    await assert.rejects(approveOutcomeJobSetup(prisma, actor(), revokedJob.id, {
      revisionId: revokedRevision.id, responseMessageId: revokedResponseId,
    }, rosterDeps), { code: 'OUTCOME_JOB_ACCESS_DENIED' })
    assert.equal(await prisma.agent.count({ where: { organizationId } }), before)
  } finally {
    try {
      if (organizationCreated) {
        await prisma.outcomeJob.deleteMany({ where: { organizationId } })
        await prisma.organization.deleteMany({ where: { id: organizationId } })
      }
      await prisma.user.deleteMany({ where: { id: userId } })
    } finally {
      globalThis.fetch = originalFetch
      await prisma.$disconnect()
      for (const [key, value] of Object.entries(previousEnv)) {
        if (value === undefined) delete process.env[key]
        else process.env[key] = value
      }
    }
  }
})
