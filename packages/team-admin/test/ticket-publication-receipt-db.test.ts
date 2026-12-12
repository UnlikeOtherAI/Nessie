import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { bindTicketPublicationApproval } from '../src/ticket-publication-approval.js'
import { discardTicketCommentPublication } from '../src/ticket-publication-cleanup.js'
import { ticketPublicationHash } from '../src/ticket-publication-content.js'
import { beginTicketPublicationPost, finishTicketPublicationPost,
  recordTicketPublicationAsset } from '../src/ticket-publication-effects.js'
import { assertConsumedTicketPublication, claimTicketPublication } from '../src/ticket-publication-receipt.js'
import { prepareTicketCommentPublication } from '../src/ticket-publication-stage.js'
import { seedTicketPublication } from './ticket-publication-db-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('publication needs the consumed owner approval and exact live agent continuation, and cannot be claimed twice', async t => {
  const s = await seedTicketPublication()
  t.after(s.cleanup)
  const draft = await prepareTicketCommentPublication(s.prisma, s.input, { fileService: s.files,
    encryptionSecret: 'fixture', canOwnerReadOriginal: async () => false })
  const proof = randomUUID()
  const approval = await s.prisma.approvalRequest.create({ data: { organizationId: s.org.id,
    teamId: s.team.id, channelId: s.channel.id, runId: s.run.id, agentId: s.agent.id,
    requesterId: s.agent.id, action: 'tool.invoke', reason: 'Publish exact comment',
    continuationToken: proof, toolName: 'ticket_comment_add', argsHash: ticketPublicationHash(draft),
    resumeState: { args: draft }, requiredApproverUserId: s.user.id, expiresAt: new Date(Date.now() + 60_000) } })
  await bindTicketPublicationApproval(s.prisma, { publicationId: draft.publicationId,
    approvalId: approval.id, organizationId: s.org.id, teamId: s.team.id })
  const continuation = await s.prisma.run.create({ data: { agentId: s.agent.id, threadId: s.thread.id,
    triggerId: s.trigger.id, ticketWorkId: s.work.id, status: 'running', continuationOfRunId: s.run.id } })
  await s.prisma.run.update({ where: { id: s.run.id }, data: { status: 'completed' } })
  const receipt = { approvalId: approval.id, proof, organizationId: s.org.id, teamId: s.team.id,
    agentId: s.agent.id, runId: continuation.id, threadId: s.thread.id,
    ticketWorkId: s.work.id, taskId: s.task.id, basisHash: draft.basisHash }
  await assert.rejects(claimTicketPublication(s.prisma, receipt), 'pending approval is not a publication capability')
  await s.prisma.approvalRequest.update({ where: { id: approval.id },
    data: { status: 'approved', resolverId: s.user.id, resolvedAt: new Date() } })
  await assert.rejects(claimTicketPublication(s.prisma, receipt), 'approval must first be consumed by normal tool policy')
  await s.prisma.approvalRequest.update({ where: { id: approval.id }, data: { proofConsumedAt: new Date() } })
  for (const changed of [{ proof: randomUUID() }, { runId: s.run.id }, { taskId: randomUUID() },
    { threadId: randomUUID() }, { agentId: randomUUID() }, { basisHash: '0'.repeat(64) }]) {
    await assert.rejects(claimTicketPublication(s.prisma, { ...receipt, ...changed }))
  }
  assert.equal((await claimTicketPublication(s.prisma, receipt)).publicationId, draft.publicationId)
  await assert.rejects(claimTicketPublication(s.prisma, receipt))
  await assert.rejects(recordTicketPublicationAsset(s.prisma, receipt, {
    attachmentId: randomUUID(), assetUrl: 'https://uploads.linear.app/not-approved.png',
  }), 'an unapproved asset cannot enter the exact approved image set')
  assert.deepEqual(await beginTicketPublicationPost(s.prisma, receipt), [])
  await assert.rejects(beginTicketPublicationPost(s.prisma, receipt), 'a post attempt is claimed before the remote request')
  await assert.rejects(finishTicketPublicationPost(s.prisma, receipt, { kind: 'confirmed', expectedBody: draft.body,
    comment: { externalId: randomUUID(), issueExternalId: randomUUID(), body: draft.body, author: null,
      createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() } }), 'a wrong issue echo is not success')
  await finishTicketPublicationPost(s.prisma, receipt, { kind: 'unknown' })
  await assert.rejects(finishTicketPublicationPost(s.prisma, receipt, { kind: 'unknown' }), 'attempt evidence is one-use')
  await assert.rejects(claimTicketPublication(s.prisma, receipt), 'uncertain upstream outcome cannot auto-resubmit')
  assert.equal(await discardTicketCommentPublication(s.prisma, s.files, { publicationId: draft.publicationId,
    organizationId: s.org.id, teamId: s.team.id }), false, 'possibly published bytes must be retained')
  await s.prisma.organizationMember.update({ where: { organizationId_userId: {
    organizationId: s.org.id, userId: s.user.id } }, data: { deactivatedAt: new Date() } })
  await assert.rejects(assertConsumedTicketPublication(s.prisma, receipt), 'revoked owner cannot use the consumed receipt')
  const comment = { externalId: randomUUID(), issueExternalId: draft.externalIssueId,
    body: draft.body, author: null, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() }
  await assert.rejects(finishTicketPublicationPost(s.prisma, { ...receipt, proof: randomUUID() },
    { kind: 'confirmed', expectedBody: draft.body, comment }), 'late evidence still needs the consumed exact proof')
  await finishTicketPublicationPost(s.prisma, receipt, { kind: 'confirmed', expectedBody: draft.body, comment })
  assert.equal((await s.prisma.ticketCommentPublication.findUniqueOrThrow({ where: { id: draft.publicationId } })).state, 'posted')
  await assert.rejects(assertConsumedTicketPublication(s.prisma, receipt), 'recording a late response never restores owner access')
  await assert.rejects(finishTicketPublicationPost(s.prisma, receipt, { kind: 'confirmed', expectedBody: draft.body, comment }),
    'confirmed evidence cannot be replaced by another result')
})
