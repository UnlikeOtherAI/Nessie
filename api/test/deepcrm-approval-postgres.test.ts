import assert from 'node:assert/strict'

import type { RunExecuteJobPayload } from '@nessie/schemas'

import { resolveApprovalRequest, sweepExpiredApprovals } from '../src/services/approvals.js'
import {
  actorFor,
  seedParkedDeepCrmApproval,
  withDeepCrmSeed,
  type DeepCrmSeed,
} from './deepcrm-postgres-fixture.js'

/**
 * A DeepCRM card answered in Nessie (approvals.md; waves-and-verification.md
 * case 19): who may press it, and the continuation both decisions resume —
 * the frozen call prepared before any model turn, signed as the presser.
 */

const continuationJob = async (s: DeepCrmSeed, parkedRunId: string): Promise<RunExecuteJobPayload> => {
  const continuation = await s.prisma.run.findFirst({ where: { continuationOfRunId: parkedRunId } })
  assert.ok(continuation, 'the parked run has one continuation')
  const jobs = await s.prisma.$queryRaw<Array<{ payload: RunExecuteJobPayload }>>`
    SELECT payload FROM queue_jobs WHERE idempotency_key = ${`run:approval:${continuation.id}`}
  `
  assert.equal(jobs.length, 1)
  return jobs[0]!.payload
}

withDeepCrmSeed('an approval: a different team admin presses, and the continuation is signed as them', async (s) => {
  const parked = await seedParkedDeepCrmApproval(s, { kind: 'approval', requester: s.member })
  const id = parked.approval.id

  const requester = await resolveApprovalRequest(s.prisma, id,
    (await actorFor(s, s.member, { orgRole: 'member', teamRole: 'admin' })), 'approved', undefined, s.authority.humanAuthority)
  assert.equal(requester && 'error' in requester ? requester.error : null, 'DEEPCRM_APPROVER_MUST_DIFFER')

  const unsigned = await resolveApprovalRequest(s.prisma, id,
    (await actorFor(s, s.admin, { orgRole: 'member', teamRole: 'admin', signedIn: false })), 'approved', undefined, s.authority.humanAuthority)
  assert.equal(unsigned && 'error' in unsigned ? unsigned.error : null, 'DEEPCRM_SIGN_IN_REQUIRED')

  const member = await resolveApprovalRequest(s.prisma, id,
    (await actorFor(s, s.colleague, { orgRole: 'member', teamRole: 'member' })), 'approved', undefined, s.authority.humanAuthority)
  assert.equal(member && 'error' in member ? member.error : null, 'DEEPCRM_APPROVER_ROLE_REQUIRED')
  assert.equal((await s.prisma.approvalRequest.findUniqueOrThrow({ where: { id } })).status, 'pending')

  const approved = await resolveApprovalRequest(s.prisma, id,
    (await actorFor(s, s.admin, { orgRole: 'member', teamRole: 'admin' })), 'approved', 'Both are the same person.', s.authority.humanAuthority)
  assert.ok(approved && !('error' in approved), JSON.stringify(approved))
  const payload = await continuationJob(s, parked.run.id)
  assert.deepEqual(payload.preparedToolCalls, [{
    toolCallId: `approval:${id}`,
    toolName: 'mcp_crm_merge_records',
    arguments: parked.args,
  }])
  assert.deepEqual(payload.deepCrmContinuation, { approvalId: id, decision: 'approved', note: 'Both are the same person.' })
  assert.equal(payload.actorContext.approval?.approverId, s.admin.id)
  assert.equal(payload.actorContext.approval?.approverIdentity?.subject, `uoa-${s.admin.id}`)
  assert.equal(payload.actorContext.approval?.approvalProof, parked.approval.continuationToken)
  assert.equal(payload.actorContext.actor.actorId, s.member.id, 'the continuation still acts as the parked run did')
  assert.equal(payload.resumedByUserId, s.admin.id)
  assert.equal((await s.prisma.run.findUniqueOrThrow({ where: { id: parked.run.id } })).status, 'completed')
})

withDeepCrmSeed('a rejection resumes the run too; an owner-only change needs an owner', async (s) => {
  const parked = await seedParkedDeepCrmApproval(s, { kind: 'approval', requester: s.member, requiredRole: 'owner' })
  const id = parked.approval.id

  const admin = await resolveApprovalRequest(s.prisma, id,
    (await actorFor(s, s.admin, { orgRole: 'member', teamRole: 'admin' })), 'rejected', undefined, s.authority.humanAuthority)
  assert.equal(admin && 'error' in admin ? admin.error : null, 'DEEPCRM_APPROVER_ROLE_REQUIRED',
    'an admin never satisfies an owner-only approval')

  const rejected = await resolveApprovalRequest(s.prisma, id,
    (await actorFor(s, s.owner, { orgRole: 'member', teamRole: 'owner' })), 'rejected', 'Not this one.', s.authority.humanAuthority)
  assert.ok(rejected && !('error' in rejected), JSON.stringify(rejected))
  const payload = await continuationJob(s, parked.run.id)
  assert.deepEqual(payload.deepCrmContinuation, { approvalId: id, decision: 'rejected', note: 'Not this one.' })
  assert.equal(payload.preparedToolCalls?.[0]?.toolCallId, `approval:${id}`)
  assert.equal(payload.actorContext.approval?.approverIdentity?.subject, `uoa-${s.owner.id}`)
})

withDeepCrmSeed('a confirmation is the requester\'s alone', async (s) => {
  const parked = await seedParkedDeepCrmApproval(s, { kind: 'confirm', requester: s.member })
  const id = parked.approval.id

  // A named approver's request is not even visible to anybody else.
  const other = await resolveApprovalRequest(s.prisma, id,
    (await actorFor(s, s.owner, { orgRole: 'owner', teamRole: 'owner' })), 'approved', undefined, s.authority.humanAuthority)
  assert.equal(other, null)

  const confirmed = await resolveApprovalRequest(s.prisma, id,
    (await actorFor(s, s.member, { orgRole: 'member', teamRole: 'member' })), 'approved', undefined, s.authority.humanAuthority)
  assert.ok(confirmed && !('error' in confirmed), JSON.stringify(confirmed))
  const payload = await continuationJob(s, parked.run.id)
  assert.equal(payload.deepCrmContinuation?.decision, 'approved', undefined, s.authority.humanAuthority)
  assert.equal(payload.actorContext.approval?.approverIdentity?.subject, `uoa-${s.member.id}`)
})

withDeepCrmSeed('nobody deciding in time ends the parked run with the sentence that says so', async (s) => {
  const late = await seedParkedDeepCrmApproval(s, {
    kind: 'approval', requester: s.member, expiresAt: new Date(Date.now() - 1_000),
  })
  const expired = await resolveApprovalRequest(s.prisma, late.approval.id,
    (await actorFor(s, s.admin, { orgRole: 'member', teamRole: 'admin' })), 'approved', undefined, s.authority.humanAuthority)
  assert.equal(expired && 'error' in expired ? expired.error : null, 'EXPIRED')
  assert.equal((await s.prisma.run.findUniqueOrThrow({ where: { id: late.run.id } })).status, 'failed')
  const notice = await s.prisma.message.findFirst({ where: { threadId: late.thread.id, role: 'assistant' } })
  assert.equal(notice?.content, 'Nobody decided within 23 hours on crm_merge_records; ask again if it still matters.')

  const swept = await seedParkedDeepCrmApproval(s, {
    kind: 'confirm', requester: s.member, expiresAt: new Date(Date.now() - 1_000),
  })
  await sweepExpiredApprovals(s.prisma)
  assert.equal((await s.prisma.approvalRequest.findUniqueOrThrow({ where: { id: swept.approval.id } })).status, 'expired')
  assert.equal((await s.prisma.run.findUniqueOrThrow({ where: { id: swept.run.id } })).status, 'failed')
  const sweptNotice = await s.prisma.message.findFirst({ where: { threadId: swept.thread.id, role: 'assistant' } })
  assert.equal(sweptNotice?.content,
    'Nobody decided within 14 minutes on crm_merge_records; ask again if it still matters.')
})
