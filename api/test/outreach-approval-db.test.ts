import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { APPROVAL_ACTIONS } from '@nessie/schemas'
import { createOutreachBatch } from '@nessie/team-admin'

import { deliverApprovalEffect } from '../src/services/approval-effect-delivery.js'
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

  const result = await resolveApprovalRequest(f.prisma, approval.id, actorFor(f.seed.organizationId, f.seed.manager.id),
    'approved', undefined, undefined, { outreach: f.services })
  assert.equal(result && 'approval' in result ? result.approval.status : null, 'approved')
  const stored = await f.prisma.outreachBatch.findUniqueOrThrow({ where: { id: batch.id },
    include: { currentAuthority: true } })
  assert.deepEqual([stored.status, stored.approvalId, stored.approvedByUserId, stored.recipientCount],
    ['sending', approval.id, f.seed.manager.id, 2])
  assert.equal(stored.currentAuthority?.userId, f.seed.manager.id)
  // The audience was read as the presser, from the CRM, and never as the agent.
  assert.equal((stored.audienceProgress as { byUserId: string }).byUserId, f.seed.manager.id)
  assert.equal(f.crm.calls.filter((call) => call.method === 'get').length, 2)
  const note = (await f.prisma.approvalRequest.findUniqueOrThrow({ where: { id: approval.id } })).resolutionNote
  assert.match(note ?? '', /effect: sending/u)
})

dbTest('a press in a process without outreach is retried, and the retry sends it once', async (t) => {
  const f = await outreachWorld(t)
  f.person('r1', 'Jana Nováková'); f.person('r2', 'Marek Horák')
  const { approval, batch } = await proposal(f)
  await resolveApprovalRequest(f.prisma, approval.id, actorFor(f.seed.organizationId, f.seed.manager.id), 'approved')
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
