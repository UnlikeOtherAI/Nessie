import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { attributionFromActorContext } from '@nessie/runtime'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { readCommsEndpointAuthorityBinding, syncCommsMailboxEndpoint } from '@nessie/team-admin'
import { loadRunBillingOrigin } from '../../../packages/runtime/src/run-billing-origin.js'
import { queueClientsReplyRun } from '../../src/control/clients-reply-run.js'
import { withEmail, message } from './clients-email-fixture.js'
import { META_WORKER_ENCRYPTION } from './comms-meta-fixture.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('UOA-backed email intake atomically admits project-free billing and recovers the same receipt', async () => {
  await withEmail(async (fixture) => {
    const { prisma, organizationId, teamId, agentId, memberId, endpointId } = fixture
    await fixture.grant('draft', endpointId)
    await fixture.activate()
    const suffix = randomUUID()
    const uoaIdentity = { organizationId: `issuer-org-${suffix}`, teamId: `issuer-team-${suffix}`,
      subject: `issuer-owner-${suffix}`, tokenVersion: 7 }
    await prisma.organization.update({ where: { id: organizationId },
      data: { externalOrgId: uoaIdentity.organizationId } })
    await prisma.team.update({ where: { id: teamId },
      data: { externalOrgId: uoaIdentity.organizationId, externalTeamId: uoaIdentity.teamId } })
    await prisma.productAccountLink.create({ data: { organizationId, userId: memberId,
      productSlug: 'nessie', status: 'linked', uoaSub: uoaIdentity.subject,
      uoaTokenVersion: uoaIdentity.tokenVersion } })
    const binding = await readCommsEndpointAuthorityBinding(prisma, { endpointId, agentId })
    assert.ok(binding)
    // This case exercises billing and rollback after an admitted wake; source custody has its own gate.
    const authority = { endpointId, binding, consume: async () => true }
    const incoming = message({ to: [fixture.address] })
    let rollback = true
    const sync = () => syncCommsMailboxEndpoint(prisma, { endpointId, organizationId,
      actorUserId: memberId, history: false, monitorOnly: true }, {
      encryptionSecret: META_WORKER_ENCRYPTION,
      authorizeRead: async () => 'allowed',
      listThreads: async () => ({ items: [{ id: incoming.threadId, subject: incoming.subject,
        participants: [incoming.from!], snippet: '', receivedAt: incoming.receivedAt,
        unread: true, hasAttachments: false, messageCount: 1 }] }),
      readThread: async () => ({ id: incoming.threadId, messages: [incoming], earlierMessagesMayExist: false }),
      onEligibleInbound: async (tx, arrival) => {
        assert.equal((await queueClientsReplyRun(tx, arrival, { authority })).kind, 'started')
        if (rollback) throw new Error('Roll back after the real wake admission')
      },
    })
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
    assert.deepEqual(context.actionContext.billingOrigin, { userId: memberId, uoaIdentity })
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
  })
})
