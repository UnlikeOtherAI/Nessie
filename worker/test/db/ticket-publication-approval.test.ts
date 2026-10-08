import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { AuthorizedActionContextSchema, RunExecuteJobPayloadSchema } from '@nessie/schemas'
import { resolveApprovalRequest } from '../../../api/src/services/approvals.js'
import { seedTicketPublication } from '../../../packages/team-admin/test/ticket-publication-db-fixture.js'
import { assertConsumedTicketPublication } from '@nessie/team-admin'
import { createConsumedSourceSink } from '../../src/run/execute/disclosure-basis.js'
import { authorizeToolExecution } from '../../src/run/execute/tool-authorization.js'
import { persistRunCheckpoint } from '../../src/run/execute/checkpoint.js'
import type { RunContext } from '../../src/run/execute/types.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('private publication uses the ordinary owner approval, continuation and one-use proof without a human executor', async t => {
  // This file runs in the canonical isolated Node test process, not a shared env fixture.
  const encryptionEnv = {
    NESSIE_ENCRYPTION_KEY_RING: process.env.NESSIE_ENCRYPTION_KEY_RING,
    NESSIE_ENCRYPTION_ACTIVE_KEY_VERSION: process.env.NESSIE_ENCRYPTION_ACTIVE_KEY_VERSION,
  }
  process.env.NESSIE_ENCRYPTION_KEY_RING = JSON.stringify({ fixture: 'publication-approval-test-only-encryption-key' })
  process.env.NESSIE_ENCRYPTION_ACTIVE_KEY_VERSION = 'fixture'
  t.after(() => {
    for (const [key, value] of Object.entries(encryptionEnv)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  })
  const s = await seedTicketPublication()
  t.after(s.cleanup)
  const message = await s.prisma.message.create({ data: { threadId: s.thread.id, userId: s.user.id,
    role: 'user', content: 'Review the draft and approve its publication.' } })
  await s.prisma.run.update({ where: { id: s.run.id }, data: { triggerMessageId: message.id } })
  const actor = AuthorizedActionContextSchema.parse({
    actor: { actorId: s.agent.id, actorType: 'agent', roles: [] },
    tenant: { organizationId: s.org.id, teamId: s.team.id, projectId: s.project.id },
    actionContext: { requestId: randomUUID(), purpose: 'ticket.work', ticketWorkId: s.work.id,
      agentId: s.agent.id, runId: s.run.id, threadId: s.thread.id, channelId: s.channel.id },
  })
  const sink = createConsumedSourceSink()
  sink.addAll(s.input.basis)
  for (const source of s.input.privateSources) sink.addPrivateConversationSource(source)
  const context = { agent: { ...s.agent, agentKind: 'shared' }, boundAgentIds: [],
    consumedSources: sink, channel: s.channel, run: { ...s.run, triggerMessageId: message.id },
    task: s.task } as unknown as RunContext
  const args = { ticketId: s.task.id, body: s.input.body, awaitsAnswer: true }
  const auth = { agentKind: 'shared' as const, allowedToolIds: new Set(['ticket_comment_add']),
    resolvedBuiltinToolIds: new Set(['ticket_comment_add']), projectDelegatedToolIds: new Set(['ticket_comment_add']),
    maySuspendForApproval: true, parentAgentId: null, toolPolicy: { ticket_comment_add: true },
    resumeState: { actorContext: actor, interactive: false, messageId: message.id } }
  const hooks = { deepWaterHandoffGuard: { suppressBuiltin: async () => false } as never,
    emitAudit: async () => undefined }
  const decision = await authorizeToolExecution(s.prisma, actor, context, 'ticket_comment_add', args,
    'publication-call', auth, hooks)
  assert.equal(decision.decision, 'suspend', 'a default/standing allow cannot publish a private draft')
  if (decision.decision !== 'suspend') throw new Error('Expected exact owner approval')
  const approval = await s.prisma.approvalRequest.findUniqueOrThrow({ where: { id: decision.approval.id } })
  assert.equal(approval.requiredApproverUserId, s.user.id)
  assert.equal(approval.requesterId, s.agent.id)
  assert.equal(JSON.stringify(approval.context).includes(s.input.body), false)
  assert.equal(JSON.stringify(approval.context).includes(s.work.id), false)
  const owner = AuthorizedActionContextSchema.parse({ actor: { actorId: s.user.id, actorType: 'user', roles: ['member'] },
    tenant: { organizationId: s.org.id, teamId: s.team.id, projectId: s.project.id },
    actionContext: { requestId: randomUUID() } })
  const tooEarly = await resolveApprovalRequest(s.prisma, approval.id, owner, 'approved')
  assert.equal(tooEarly && 'error' in tooEarly ? tooEarly.error : null, 'RUN_NOT_WAITING')
  await persistRunCheckpoint(s.prisma, { agentId: s.agent.id, organizationId: s.org.id,
    runId: s.run.id, taskId: s.task.id, threadId: s.thread.id, basis: s.input.basis,
    disclosureSources: s.input.privateSources, generation: 1, note: 'Private working notes',
    reason: 'token_limit', rootMessageId: null, sources: [] })
  await s.prisma.run.update({ where: { id: s.run.id }, data: { status: 'waiting_approval' } })
  const other = AuthorizedActionContextSchema.parse({ ...owner,
    actor: { ...owner.actor, actorId: randomUUID(), roles: ['owner'] } })
  assert.equal(await resolveApprovalRequest(s.prisma, approval.id, other, 'approved'), null)
  const resolved = await resolveApprovalRequest(s.prisma, approval.id, owner, 'approved')
  assert.ok(resolved && !('error' in resolved), JSON.stringify(resolved))
  const continued = await s.prisma.run.findFirstOrThrow({ where: { continuationOfRunId: s.run.id } })
  assert.equal(continued.ticketWorkId, s.work.id)
  assert.equal(continued.principalUserId, null)
  const job = await s.prisma.queueJob.findFirstOrThrow({ where: { topic: 'run.execute',
    payload: { path: ['runId'], equals: continued.id } } })
  const payload = RunExecuteJobPayloadSchema.parse(job.payload)
  assert.equal(payload.actorContext.actor.actorType, 'agent')
  assert.equal(payload.actorContext.actionContext.effectiveUserId, undefined)
  await s.prisma.run.update({ where: { id: continued.id }, data: { status: 'running' } })
  const resumed = { ...context, run: { ...continued, status: 'running' } } as unknown as RunContext
  await assert.rejects(authorizeToolExecution(s.prisma, payload.actorContext, resumed, 'ticket_comment_add',
    { ...args, body: 'An unreviewed replacement' }, 'changed-call', auth, hooks))
  const allowed = await authorizeToolExecution(s.prisma, payload.actorContext, resumed, 'ticket_comment_add', args,
    'resumed-call', auth, hooks)
  assert.equal(allowed.decision, 'allow')
  if (allowed.decision !== 'allow' || !allowed.ticketPublicationReceipt) throw new Error('Expected consumed exact receipt')
  assert.equal((await assertConsumedTicketPublication(s.prisma, allowed.ticketPublicationReceipt)).body, s.input.body)
  assert.ok((await s.prisma.approvalRequest.findUniqueOrThrow({ where: { id: approval.id } })).proofConsumedAt)
  await assert.rejects(authorizeToolExecution(s.prisma, payload.actorContext, resumed, 'ticket_comment_add', args,
    'replay-call', auth, hooks), 'a used approval cannot authorize another dispatch')
  await s.prisma.organizationMember.update({ where: { organizationId_userId: {
    organizationId: s.org.id, userId: s.user.id } }, data: { deactivatedAt: new Date() } })
  await assert.rejects(assertConsumedTicketPublication(s.prisma, allowed.ticketPublicationReceipt))
})
