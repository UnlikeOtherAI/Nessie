import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { AT_REST_SECRET_PURPOSE, sealSecret } from '@nessie/runtime'
import { consumeToolApprovalProof, dispatchClaimedDraft, fingerprintDraft,
  resolveStandingConsentForToolCall, sendDraftForUser, verifyToolApprovalProof } from '@nessie/team-admin'
import { hasConsumedGmailSendApproval } from '../../src/run/execute/gmail-send-approval.js'
import { hashJsonValue } from '../../src/run/tool-util.js'
import { withClients } from './clients-fixture.js'
import { META_WORKER_ENCRYPTION } from './comms-meta-fixture.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('Gmail exact human receipt fences standing grants, provider dispatch and uncertain replay', async () => {
  await withClients(async (f) => {
    const { prisma, organizationId, memberId, agentId } = f
    const endpoint = await prisma.commsEndpoint.findUniqueOrThrow({ where: { id: f.facebookEndpointId } })
    const connection = await prisma.commsConnection.create({ data: {
      organizationId, teamId: endpoint.teamId, ownerUserId: memberId, provider: 'google',
      externalTenantId: 'google', externalUserId: `gmail-${randomUUID()}@example.test`, status: 'active',
      grantedScopes: ['https://www.googleapis.com/auth/gmail.compose'],
      credentialAccessTokenCiphertext: sealSecret(META_WORKER_ENCRYPTION, 'synthetic-access',
        AT_REST_SECRET_PURPOSE.commsCredential),
      credentialExpiresAt: new Date('2999-01-01'), credentialKeyVersion: 'ci-test', credentialScopeHash: 'fixture',
    } })
    const fingerprint = fingerprintDraft({ to: ['jana@example.test'], subject: 'Reviewed', body: 'Přesná odpověď.',
      threadId: 'thread-1', attachmentIds: [] })
    const draft = await prisma.gmailDraftAction.create({ data: { organizationId, ownerUserId: memberId,
      connectionId: connection.id, providerDraftId: 'provider-1', providerThreadId: 'thread-1',
      contentFingerprint: fingerprint } })
    const grant = await prisma.sendAuthorizationGrant.create({ data: { organizationId, connectionId: connection.id,
      agentId, grantedByUserId: memberId, mode: 'always' } })
    for (const mode of ['always', 'judged'] as const) {
      await prisma.sendAuthorizationGrant.update({ where: { id: grant.id },
        data: { mode, boundary: 'Routine replies.' } })
      assert.deepEqual(await resolveStandingConsentForToolCall(prisma, { toolName: 'gmail_draft_send',
        args: { draftId: draft.id }, organizationId, agentId, requestingUserId: memberId, interactive: true }),
      { outcome: 'ask' })
    }
    const team = await prisma.team.findUniqueOrThrow({ where: { id: endpoint.teamId } })
    const channel = await prisma.channel.create({ data: { organizationId, projectId: team.projectId,
      teamId: endpoint.teamId, label: 'Gmail approval', slug: `gmail-approval-${randomUUID()}`,
      type: 'standard', visibility: 'private' } })
    const thread = await prisma.thread.create({ data: { channelId: channel.id } })
    const parked = await prisma.run.create({ data: { agentId, threadId: thread.id, status: 'waiting_approval' } })
    const continued = await prisma.run.create({ data: { agentId, threadId: thread.id,
      continuationOfRunId: parked.id, status: 'running' } })
    const frozen = { connectionId: connection.id, draftId: draft.id, expectedFingerprint: fingerprint,
      reviewed: { to: ['jana@example.test'], cc: [], bcc: [], subject: 'Reviewed', body: 'Přesná odpověď.' } }
    const approval = await prisma.approvalRequest.create({ data: { organizationId, agentId, runId: parked.id,
      requesterId: agentId, action: 'tool.invoke', reason: 'Review Gmail', status: 'approved',
      toolName: 'gmail_draft_send',
      requiredApproverUserId: memberId, resolverId: memberId, continuationToken: randomUUID(),
      argsHash: hashJsonValue(frozen), resumeState: { args: frozen }, expiresAt: new Date(Date.now() + 60_000),
    } })
    const context = f.toolContext({ wake: false, runId: continued.id })
    context.channel = { ...context.channel, id: channel.id, teamId: endpoint.teamId }
    context.actorContext.approval = { approvalId: approval.id, approvalProof: approval.continuationToken }
    const authorizeAgentSend = () => hasConsumedGmailSendApproval(context, frozen, memberId)
    const input = { organizationId, userId: memberId, draftActionId: draft.id, connectionId: connection.id,
      expectedFingerprint: fingerprint, authorizeAgentSend }
    let sends = 0
    let failSend = false
    const deps = { encryptionSecret: META_WORKER_ENCRYPTION, fetchImpl: (async (url: string) => {
      if (url.includes('/messages/send')) {
        sends += 1
        if (failSend) throw new Error('lost response after send')
        return new Response(JSON.stringify({ id: 'sent-1' }), { status: 200 })
      }
      return new Response(JSON.stringify({ id: 'provider-1', message: { id: 'message-1', threadId: 'thread-1',
        payload: { mimeType: 'text/plain', headers: [{ name: 'To', value: 'jana@example.test' },
          { name: 'Subject', value: 'Reviewed' }],
        body: { data: Buffer.from('Přesná odpověď.').toString('base64url') } },
      } }), { status: 200 })
    }) as never }
    await assert.rejects(sendDraftForUser(prisma, input, deps), /human Send approval/)
    assert.equal(sends, 0, 'an approved but unconsumed row is not a human dispatch receipt')
    const proof = { approvalId: approval.id, proof: approval.continuationToken, argsHash: hashJsonValue(frozen),
      continuationRunId: continued.id, organizationId, toolName: 'gmail_draft_send' }
    assert.ok(await verifyToolApprovalProof(prisma, proof))
    assert.equal(await consumeToolApprovalProof(prisma, proof), true)
    assert.equal(await authorizeAgentSend(), false, 'human send approval alone cannot grant mailbox access')
    await prisma.operationReceipt.create({ data: {
      scopeKind: 'gmail_mailbox_agent_access',
      scopeId: connection.id,
      operationKey: agentId,
      inputHash: memberId,
      payload: {},
    } })
    assert.equal(await authorizeAgentSend(), true)
    context.run = { ...context.run, id: parked.id }
    assert.equal(await authorizeAgentSend(), false, 'another run cannot borrow the consumed receipt')
    context.run = { ...context.run, id: continued.id }
    assert.equal(await hasConsumedGmailSendApproval(context,
      { ...frozen, expectedFingerprint: 'changed' }, memberId), false)
    await prisma.approvalRequest.update({ where: { id: approval.id }, data: { resolverId: null } })
    assert.equal(await authorizeAgentSend(), false)
    await prisma.approvalRequest.update({ where: { id: approval.id }, data: { resolverId: memberId } })
    failSend = true
    await assert.rejects(sendDraftForUser(prisma, input, deps), /delivery unknown/)
    await assert.rejects(sendDraftForUser(prisma, input, deps), /delivery unknown/)
    assert.equal(sends, 1, 'uncertain delivery retains its record and never retries the provider')
    assert.equal((await prisma.gmailDraftAction.findUniqueOrThrow({ where: { id: draft.id } })).state,
      'delivery_unknown')
    assert.equal(await prisma.sendAuthorizationGrant.count({ where: { id: grant.id } }), 1,
      'saved Calendar grant remains')
    await prisma.run.deleteMany({ where: { id: { in: [continued.id, parked.id] } } })
    await prisma.thread.delete({ where: { id: thread.id } })
    await prisma.channel.delete({ where: { id: channel.id } })
  })
})

databaseTest('legacy held Gmail returns to review; a new direct human hold dispatches once', async () => {
  await withClients(async (f) => {
    const endpoint = await f.prisma.commsEndpoint.findUniqueOrThrow({ where: { id: f.facebookEndpointId } })
    const connection = await f.prisma.commsConnection.create({ data: { organizationId: f.organizationId,
      teamId: endpoint.teamId, ownerUserId: f.memberId, provider: 'google', externalTenantId: 'google',
      externalUserId: `hold-${randomUUID()}@example.test`, status: 'active' } })
    const draft = await f.prisma.gmailDraftAction.create({ data: { organizationId: f.organizationId,
      ownerUserId: f.memberId, connectionId: connection.id, providerDraftId: 'legacy-hold',
      contentFingerprint: 'legacy', state: 'sending', sendAfter: new Date(0) } })
    let providerCalls = 0
    const deps = { encryptionSecret: META_WORKER_ENCRYPTION,
      fetchImpl: (async () => { providerCalls += 1; throw new Error('must not contact Gmail') }) as never }
    await assert.rejects(dispatchClaimedDraft(f.prisma, draft.id, deps), /human Send approval/)
    const retained = await f.prisma.gmailDraftAction.findUniqueOrThrow({ where: { id: draft.id } })
    assert.equal(retained.state, 'draft')
    assert.equal(retained.providerDraftId, 'legacy-hold')
    assert.equal(retained.sendAfter, null)
    assert.equal(providerCalls, 0)
    await f.prisma.commsConnection.update({ where: { id: connection.id }, data: {
      grantedScopes: ['https://www.googleapis.com/auth/gmail.compose'],
      credentialAccessTokenCiphertext: sealSecret(META_WORKER_ENCRYPTION, 'synthetic-access',
        AT_REST_SECRET_PURPOSE.commsCredential), credentialScopeHash: 'fixture', credentialExpiresAt: new Date('2999-01-01'),
    } })
    const fingerprint = fingerprintDraft({ to: ['jana@example.test'], subject: 'Human review',
      body: 'Approved directly.', threadId: 'thread-1', attachmentIds: [] })
    await f.prisma.gmailDraftAction.update({ where: { id: draft.id }, data: { contentFingerprint: fingerprint } })
    let sends = 0
    const humanDeps = { encryptionSecret: META_WORKER_ENCRYPTION, fetchImpl: (async (url: string) => {
      if (url.includes('/messages/send')) {
        sends += 1
        return new Response(JSON.stringify({ id: 'human-sent' }), { status: 200 })
      }
      return new Response(JSON.stringify({ id: 'legacy-hold', message: { id: 'message-1', threadId: 'thread-1',
        payload: { mimeType: 'text/plain', headers: [{ name: 'To', value: 'jana@example.test' },
          { name: 'Subject', value: 'Human review' }],
        body: { data: Buffer.from('Approved directly.').toString('base64url') } },
      } }), { status: 200 })
    }) as never }
    const held = await sendDraftForUser(f.prisma, { organizationId: f.organizationId, userId: f.memberId,
      draftActionId: draft.id, expectedFingerprint: fingerprint, holdMs: 15_000 }, humanDeps)
    assert.equal(held.status, 'held')
    const confirmed = await f.prisma.gmailDraftAction.findUniqueOrThrow({ where: { id: draft.id } })
    assert.equal(confirmed.heldHumanSendFingerprint, fingerprint)
    assert.equal(sends, 0)
    await dispatchClaimedDraft(f.prisma, draft.id, { ...humanDeps, now: () => new Date(Date.now() + 30_000) })
    await assert.rejects(dispatchClaimedDraft(f.prisma, draft.id, humanDeps), /draft not sendable/)
    assert.equal(sends, 1)
  })
})
