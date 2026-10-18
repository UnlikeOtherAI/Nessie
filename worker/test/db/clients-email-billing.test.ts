import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { attributionFromActorContext, consumeActorHumanAuthority } from '@nessie/runtime'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { syncCommsMailboxEndpoint, setCommsEndpointAgentAccess, captureCommsSourceAuthority,
  prepareCommsEndpointMonitor } from '@nessie/team-admin'
import { loadRunBillingOrigin } from '../../../packages/runtime/src/run-billing-origin.js'
import { queueClientsReplyRun, prepareClientsReplyAuthority } from '../../src/control/clients-reply-run.js'
import { withEmail, message } from './clients-email-fixture.js'
import { createUoaWorkerAuthorityFixture } from './uoa-worker-authority-fixture.js'
import { META_WORKER_ENCRYPTION } from './comms-meta-fixture.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('UOA-backed email intake atomically admits project-free billing and recovers the same receipt', async () => {
  await withEmail(async (fixture) => {
    const { prisma, organizationId, teamId, agentId, memberId, endpointId } = fixture
    const suffix = randomUUID()
    const externalOrganizationId = `issuer-org-${suffix}`
    const externalTeamId = `issuer-team-${suffix}`
    const subject = `issuer-owner-${suffix}`
    await prisma.$transaction(async tx => {
      await tx.organizationMember.deleteMany({ where: { organizationId } })
      await tx.teamMember.deleteMany({ where: { teamId } })
      await tx.user.update({ where: { id: memberId }, data: { uoaSub: subject, email: null, displayName: null } })
      await tx.organization.update({ where: { id: organizationId }, data: { name: null,
        externalOrgId: externalOrganizationId } })
      await tx.team.update({ where: { id: teamId }, data: { name: null,
        externalOrgId: externalOrganizationId, externalTeamId } })
    })
    const user = await prisma.user.findUniqueOrThrow({ where: { id: memberId } })
    const authority = await createUoaWorkerAuthorityFixture(prisma, {
      organizationId, teamId, externalOrganizationId, externalTeamId, users: [user],
    })
    try {
    authority.setRole(memberId, 'admin')
    await authority.issueSuccessor(memberId, 7)
    const uoaIdentity = authority.identity(memberId)
    const actor = await authority.prepare(AuthorizedActionContextSchema.parse({
      actor: { actorType: 'user', actorId: memberId, roles: [] },
      tenant: { organizationId, teamId }, actionContext: { requestId: randomUUID(), uoaIdentity },
    }))
    await setCommsEndpointAgentAccess(prisma, { organizationId, endpointId, agentId,
      mode: 'draft', actorUserId: memberId, sourceActor: actor,
      readerAuthority: async (database, scope) => {
        if (scope.organizationId !== organizationId || scope.userId !== memberId) return { status: 'denied' }
        const decision = await consumeActorHumanAuthority(database, actor)
        return decision.status === 'expired' ? { status: 'denied' } : decision
      },
    })
    await prisma.$transaction(async tx => {
      const origin = await captureCommsSourceAuthority(tx, { organizationId, teamId, userId: memberId }, actor)
      await tx.commsEndpoint.update({ where: { id: endpointId }, data: { monitorAuthorizationOrigin: origin } })
    })
    await fixture.activate()
    await prisma.productAccountLink.create({ data: { organizationId, userId: memberId,
      productSlug: 'nessie', status: 'linked', uoaSub: subject, uoaTokenVersion: 7 } })
    const incoming = message({ to: [fixture.address] })
    let rollback = true
    const sync = async () => {
      const deps = { humanAuthority: authority.admission, assuranceResolver: authority.resolver }
      const prepared = await prepareClientsReplyAuthority(prisma, endpointId, deps)
      const monitor = await prepareCommsEndpointMonitor(prisma, endpointId, deps)
      return syncCommsMailboxEndpoint(prisma, { endpointId, organizationId,
      actorUserId: memberId, history: false, monitorOnly: true }, {
      encryptionSecret: META_WORKER_ENCRYPTION,
      authorizeRead: () => prisma.$transaction(tx => monitor(tx)),
      listThreads: async () => ({ items: [{ id: incoming.threadId, subject: incoming.subject,
        participants: [incoming.from!], snippet: '', receivedAt: incoming.receivedAt,
        unread: true, hasAttachments: false, messageCount: 1 }] }),
      readThread: async () => ({ id: incoming.threadId, messages: [incoming], earlierMessagesMayExist: false }),
      onEligibleInbound: async (tx, arrival) => {
        assert.equal((await queueClientsReplyRun(tx, arrival, { authority: prepared })).kind, 'started')
        if (rollback) throw new Error('Roll back after the real wake admission')
      },
    })
    }
    await assert.rejects(sync(), /Roll back after the real wake admission/)
    assert.equal(await prisma.commsMessage.count({ where: { rfcMessageId: incoming.messageId } }), 0)
    assert.equal(await prisma.run.count({ where: { agentId } }), 0)
    assert.equal(await prisma.runBillingOrigin.count({ where: { organizationId } }), 0)
    rollback = false
    await sync()
    const conversation = await prisma.commsConversation.findFirstOrThrow({ where: { organizationId,
      streams: { some: { stream: { endpointId } } } } })
    assert.ok(conversation.agentThreadId)
    const thread = await prisma.thread.findUniqueOrThrow({ where: { id: conversation.agentThreadId },
      include: { channel: true } })
    assert.equal(thread.channel.systemChannelType, 'client_channel')
    assert.equal(thread.channel.projectId, null)
    const run = await prisma.run.findFirstOrThrow({ where: { agentId, threadId: thread.id } })
    const job = await prisma.queueJob.findFirstOrThrow({ where: { idempotencyKey: `run:${run.id}` } })
    const context = AuthorizedActionContextSchema.parse((job.payload as { actorContext: unknown }).actorContext)
    assert.equal(context.actor.actorType, 'agent')
    assert.equal(context.actionContext.effectiveUserId, undefined)
    assert.equal(context.tenant.projectId, undefined)
    assert.deepEqual(context.actionContext.billingOrigin, { userId: memberId, uoaIdentity: {
      subject: uoaIdentity.subject, organizationId: uoaIdentity.organizationId,
      teamId: uoaIdentity.teamId, tokenVersion: uoaIdentity.tokenVersion,
    } })
    assert.ok(context.actionContext.authorizerOrigin?.uoaIdentity?.assuranceCredentialId,
      'the original authorizer retains custody separately from the billing address')
    const origin = await prisma.runBillingOrigin.findUniqueOrThrow({ where: { runId: run.id } })
    assert.equal(origin.projectId, null)
    assert.deepEqual([origin.organizationId, origin.teamId, origin.ownerSubject],
      [organizationId, teamId, uoaIdentity.subject])
    assert.deepEqual(await loadRunBillingOrigin(prisma, attributionFromActorContext(context, { runId: run.id }),
      uoaIdentity.subject), { run_started_at: run.createdAt.toISOString(), run_owner_sub: uoaIdentity.subject,
      budget_run_id: run.id, budget_run_started_at: run.createdAt.toISOString(),
      budget_run_owner_sub: uoaIdentity.subject })
    await assert.rejects(prisma.runBillingOrigin.delete({ where: { runId: run.id } }), /cannot be deleted/)
    await sync()
    assert.equal(await prisma.run.count({ where: { agentId } }), 1, 'the unchanged receipt creates no second wake')
    assert.equal(await prisma.runBillingOrigin.count({ where: { organizationId } }), 1)
    const endpoint = await prisma.commsEndpoint.findUniqueOrThrow({ where: { id: endpointId } })
    assert.equal(endpoint.syncHealthCode, 'healthy')
    } finally { await authority.cleanup() }
  })
})
