import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { APPROVAL_ACTIONS } from '@nessie/schemas'
import { createOutreachBatch } from '@nessie/team-admin'

import { deliverApprovalEffect } from '../src/services/approval-effect-delivery.js'
import { reviewBatch } from '../src/services/comms/outreach/batches.js'
import { resolveApprovalRequest, sweepExpiredApprovals } from '../src/services/approvals.js'
import { actorFor } from './comms-contacts-fixture.js'
import { outreachWorld, type OutreachWorld } from './outreach-fixture.js'

/**
 * The `clients.batch.send` approval (docs/standards/outreach.md → "One
 * card"): an agent's proposed batch goes out only when a person presses Send,
 * and then as that person — their reading of the audience, their rendering,
 * their send authority. Cancel and expiry end the proposal.
 */
const dbTest = process.env.DATABASE_URL ? test : test.skip

const reviewAsManager = async (f: OutreachWorld, batchId: string) => {
  const actor = actorFor(f.seed.organizationId, f.seed.manager.id)
  const scope = { organizationId: f.seed.organizationId, teamId: f.seed.teamA, userId: f.seed.manager.id }
  for (let step = 0; step < 10; step += 1) {
    const read = await reviewBatch(f.services(), actor, scope, batchId, { restart: step === 0 })
    if (read.preview) return { expectedRevision: read.batch.revision }
  }
  throw new Error('The bounded fixture audience was not reviewed')
}

/** A batch an agent proposed with no person live: only its definition is stored. */
const proposal = async (f: OutreachWorld, input: { expiresAt?: Date } = {}) => {
  const agent = await f.agent()
  const list = await f.list(`Regulars ${randomUUID().slice(0, 8)}`, ['r1', 'r2'])
  const batch = await createOutreachBatch(f.prisma, { organizationId: f.seed.organizationId, teamId: f.seed.teamA,
    userId: f.seed.manager.id }, { audience: { kind: 'list', listId: list.id }, endpointId: f.seed.endpoints.mail.id,
    body: 'Hallo {{first_name}}, am Samstag bleibt der Laden zu.', name: 'Samstag', purpose: 'service',
    sourceLanguage: 'de', subject: 'Samstag geschlossen' },
  { proposedByAgentId: agent.id, proposedInRunId: null, status: 'proposed' })
  const approval = await f.prisma.approvalRequest.create({ data: {
    action: APPROVAL_ACTIONS.clientsBatchSend, agentId: agent.id, context: { batchId: batch.id, teamId: f.seed.teamA },
    continuationToken: randomUUID(), expiresAt: input.expiresAt ?? new Date(Date.now() + 3_600_000),
    organizationId: f.seed.organizationId, reason: 'Send Samstag to 2 people', requesterId: agent.id,
    requiredApproverUserId: f.seed.manager.id, status: 'pending', teamId: f.seed.teamA,
  } })
  return { approval, batch }
}

dbTest('Send on the card admits the batch as the person who pressed it', async (t) => {
  const f = await outreachWorld(t)
  f.person('r1', 'Jana Nováková'); f.person('r2', 'Marek Horák')
  const { approval, batch } = await proposal(f)
  assert.equal(batch.audienceState, 'none')

  // A paired program answers nothing that messages customers, even pinned to its own person.
  const program = { ...actorFor(f.seed.organizationId, f.seed.manager.id),
    actionContext: { agentCredentialId: randomUUID(), requestId: randomUUID() } }
  const refused = await resolveApprovalRequest(f.prisma, approval.id, program as never, 'approved')
  assert.equal(refused && 'error' in refused ? refused.error : null, 'APPROVER_REQUIRED')

  const review = await reviewAsManager(f, batch.id)
  const readsBeforeSend = f.crm.calls.length
  const result = await resolveApprovalRequest(f.prisma, approval.id, actorFor(f.seed.organizationId, f.seed.manager.id),
    'approved', undefined, undefined, { outreach: f.services }, review)
  assert.equal(result && 'approval' in result ? result.approval.status : null, 'approved')
  const stored = await f.prisma.outreachBatch.findUniqueOrThrow({ where: { id: batch.id },
    include: { currentAuthority: true } })
  assert.deepEqual([stored.status, stored.approvalId, stored.approvedByUserId, stored.recipientCount],
    ['sending', approval.id, f.seed.manager.id, 2])
  assert.equal(stored.currentAuthority?.userId, f.seed.manager.id)
  // The audience was read as the presser, from the CRM, and never as the agent.
  assert.equal((stored.audienceProgress as { byUserId: string }).byUserId, f.seed.manager.id)
  assert.equal(f.crm.calls.filter((call) => call.method === 'get').length, 2)
  assert.equal(f.crm.calls.length, readsBeforeSend, 'Send must not read a new audience after the preview')
  const note = (await f.prisma.approvalRequest.findUniqueOrThrow({ where: { id: approval.id } })).resolutionNote
  assert.match(note ?? '', /effect: sending/u)
})

dbTest('a press in a process without outreach is retried, and the retry sends it once', async (t) => {
  const f = await outreachWorld(t)
  f.person('r1', 'Jana Nováková'); f.person('r2', 'Marek Horák')
  const { approval, batch } = await proposal(f)
  const review = await reviewAsManager(f, batch.id)
  await resolveApprovalRequest(f.prisma, approval.id, actorFor(f.seed.organizationId, f.seed.manager.id),
    'approved', undefined, undefined, {}, review)
  const waiting = await f.prisma.approvalRequest.findUniqueOrThrow({ where: { id: approval.id } })
  assert.equal(waiting.effectCompletedAt, null)
  assert.match(waiting.resolutionNote ?? '', /effect failed: Outreach sending is not available/u)
  assert.equal((await f.prisma.outreachBatch.findUniqueOrThrow({ where: { id: batch.id } })).status, 'proposed')

  await f.prisma.approvalRequest.update({ where: { id: approval.id }, data: { effectRetryAt: new Date(0) } })
  await deliverApprovalEffect(f.prisma, approval.id, undefined, { outreach: f.services })
  await deliverApprovalEffect(f.prisma, approval.id, undefined, { outreach: f.services })
  const sent = await f.prisma.outreachBatch.findUniqueOrThrow({ where: { id: batch.id } })
  assert.equal(sent.status, 'sending')
  assert.equal(await f.prisma.outreachSendAuthorityEpoch.count({ where: { batchId: batch.id } }), 1)
  assert.ok((await f.prisma.approvalRequest.findUniqueOrThrow({ where: { id: approval.id } })).effectCompletedAt)
})

dbTest('an unseen or changed outreach review leaves the approval pending', async (t) => {
  const f = await outreachWorld(t)
  f.person('r1', 'Jana Nováková'); f.person('r2', 'Marek Horák')
  const { approval, batch } = await proposal(f)
  const actor = actorFor(f.seed.organizationId, f.seed.manager.id)
  const unseen = await resolveApprovalRequest(f.prisma, approval.id, actor, 'approved',
    undefined, undefined, { outreach: f.services })
  assert.equal(unseen && 'error' in unseen ? unseen.error : null, 'OUTREACH_RENDERING_STALE')
  const review = await reviewAsManager(f, batch.id)
  await f.prisma.outreachBatch.update({ where: { id: batch.id }, data: { revision: { increment: 1 },
    body: 'Das ist ein anderer Text.' } })
  const changed = await resolveApprovalRequest(f.prisma, approval.id, actor, 'approved',
    undefined, undefined, { outreach: f.services }, review)
  assert.equal(changed && 'error' in changed ? changed.error : null, 'OUTREACH_REVISION_CONFLICT')
  assert.equal((await f.prisma.approvalRequest.findUniqueOrThrow({ where: { id: approval.id } })).status, 'pending')
  assert.equal(await f.prisma.outreachSendAuthorityEpoch.count({ where: { batchId: batch.id } }), 0)
})

dbTest('a pinned approver who no longer manages the channel cannot approve the batch', async (t) => {
  const f = await outreachWorld(t)
  f.person('r1', 'Jana Nováková'); f.person('r2', 'Marek Horák')
  const { approval, batch } = await proposal(f)
  const review = await reviewAsManager(f, batch.id)
  await f.prisma.commsEndpointGrant.update({ where: { endpointId_userId: {
    endpointId: f.seed.endpoints.mail.id, userId: f.seed.manager.id } }, data: { role: 'responder' } })
  const result = await resolveApprovalRequest(f.prisma, approval.id, actorFor(f.seed.organizationId, f.seed.manager.id),
    'approved', undefined, undefined, { outreach: f.services }, review)
  assert.equal(result && 'error' in result ? result.error : null, 'OUTREACH_NOT_AUTHORIZED')
  assert.equal((await f.prisma.approvalRequest.findUniqueOrThrow({ where: { id: approval.id } })).status, 'pending')
  assert.equal(await f.prisma.outreachSendAuthorityEpoch.count({ where: { batchId: batch.id } }), 0)
})

dbTest('a changed revision during a delayed approval effect sends nothing', async (t) => {
  const f = await outreachWorld(t)
  f.person('r1', 'Jana Nováková'); f.person('r2', 'Marek Horák')
  const { approval, batch } = await proposal(f)
  const review = await reviewAsManager(f, batch.id)
  await resolveApprovalRequest(f.prisma, approval.id, actorFor(f.seed.organizationId, f.seed.manager.id),
    'approved', undefined, undefined, {}, review)
  await f.prisma.outreachBatch.update({ where: { id: batch.id }, data: { revision: { increment: 1 },
    body: 'Morgen wird ein anderer Text verschickt.' } })
  const readsBeforeEffect = f.crm.calls.length
  await f.prisma.approvalRequest.update({ where: { id: approval.id }, data: { effectRetryAt: new Date(0) } })
  await deliverApprovalEffect(f.prisma, approval.id, undefined, { outreach: f.services })
  assert.equal((await f.prisma.outreachBatch.findUniqueOrThrow({ where: { id: batch.id } })).status, 'proposed')
  assert.equal(await f.prisma.outreachSendAuthorityEpoch.count({ where: { batchId: batch.id } }), 0)
  assert.equal(f.crm.calls.length, readsBeforeEffect)
  const result = await f.prisma.approvalRequest.findUniqueOrThrow({ where: { id: approval.id } })
  assert.ok(result.effectCompletedAt)
  assert.match(result.resolutionNote ?? '', /OUTREACH_REVISION_CONFLICT/u)
})

dbTest('a new CRM reading invalidates an earlier Send even when the batch definition is unchanged', async (t) => {
  const f = await outreachWorld(t)
  f.person('r1', 'Jana Nováková'); f.person('r2', 'Marek Horák')
  const { approval, batch } = await proposal(f)
  const review = await reviewAsManager(f, batch.id)
  await resolveApprovalRequest(f.prisma, approval.id, actorFor(f.seed.organizationId, f.seed.manager.id),
    'approved', undefined, undefined, {}, review)
  f.person('r1', 'Different merge value')
  const reread = await reviewAsManager(f, batch.id)
  assert.ok(reread.expectedRevision > review.expectedRevision)
  await f.prisma.approvalRequest.update({ where: { id: approval.id }, data: { effectRetryAt: new Date(0) } })
  await deliverApprovalEffect(f.prisma, approval.id, undefined, { outreach: f.services })
  assert.equal(await f.prisma.outreachSendAuthorityEpoch.count({ where: { batchId: batch.id } }), 0)
  const result = await f.prisma.approvalRequest.findUniqueOrThrow({ where: { id: approval.id } })
  assert.match(result.resolutionNote ?? '', /OUTREACH_REVISION_CONFLICT/u)
})

dbTest('an older tab cannot resolve Send after the same manager reviewed newer CRM values', async (t) => {
  const f = await outreachWorld(t)
  f.person('r1', 'Jana Nováková'); f.person('r2', 'Marek Horák')
  const { approval, batch } = await proposal(f)
  await f.prisma.outreachBatch.update({ where: { id: batch.id }, data: { translate: true } })
  const reviewA = await reviewAsManager(f, batch.id)
  f.person('r1', 'Different merge value')
  await f.speaks('email', 'r1@example.test', 'cs')
  const reviewB = await reviewAsManager(f, batch.id)
  assert.ok(reviewB.expectedRevision > reviewA.expectedRevision)
  assert.ok(((await f.prisma.outreachBatch.findUniqueOrThrow({ where: { id: batch.id }, select: { renderings: true } })).renderings as Array<{ translatedFromRevision: number; language: string }>).some(
    (r) => r.translatedFromRevision === reviewB.expectedRevision && r.language === 'cs',
  ), 'the newer review includes different wording')
  const refused = await resolveApprovalRequest(f.prisma, approval.id,
    actorFor(f.seed.organizationId, f.seed.manager.id), 'approved', undefined, undefined,
    { outreach: f.services }, reviewA)
  assert.equal(refused && 'error' in refused ? refused.error : null, 'OUTREACH_REVISION_CONFLICT')
  assert.equal((await f.prisma.approvalRequest.findUniqueOrThrow({ where: { id: approval.id } })).status, 'pending')
  assert.equal(await f.prisma.outreachSendAuthorityEpoch.count({ where: { batchId: batch.id } }), 0)
})

dbTest('Cancel on the card, or a card nobody answered, ends the proposal and sends nothing', async (t) => {
  const f = await outreachWorld(t)
  f.person('r1', 'Jana Nováková'); f.person('r2', 'Marek Horák')
  const cancelled = await proposal(f)
  await resolveApprovalRequest(f.prisma, cancelled.approval.id, actorFor(f.seed.organizationId, f.seed.manager.id),
    'rejected', undefined, undefined, { outreach: f.services })
  assert.equal((await f.prisma.outreachBatch.findUniqueOrThrow({ where: { id: cancelled.batch.id } })).status,
    'rejected')

  const lapsed = await proposal(f, { expiresAt: new Date(Date.now() - 1_000) })
  // The sweep takes a bounded page of the whole database's lapsed cards; ours is reached within a few.
  for (let pass = 0; pass < 10; pass += 1) {
    await sweepExpiredApprovals(f.prisma)
    const row = await f.prisma.approvalRequest.findUniqueOrThrow({ where: { id: lapsed.approval.id } })
    if (row.status === 'expired') break
  }
  assert.equal((await f.prisma.approvalRequest.findUniqueOrThrow({ where: { id: lapsed.approval.id } })).status,
    'expired')
  assert.equal((await f.prisma.outreachBatch.findUniqueOrThrow({ where: { id: lapsed.batch.id } })).status, 'rejected')
  assert.equal(await f.prisma.outreachSendAuthorityEpoch.count({ where: { batchId: lapsed.batch.id } }), 0)
})
