import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { BOARD_ISSUE_TRIAGE_TOOLS, parseOrganizationId, RunExecuteJobPayloadSchema } from '@nessie/schemas'
import { recordInboundItemEvents } from '@nessie/team-admin'
import { attributionFromActorContext, completeLedgerAttribution } from '@nessie/runtime'

import { dispatchBoardIssueArrived } from '../../src/control/board-issue-arrived.js'
import { revalidateQueuedRunAdmission } from '../../src/run/execute/queued-run-admission.js'
import { runToolConfinement } from '../../src/run/execute/run-tool-confinement.js'
import { resolveRunKickoffPrompt } from '../../src/run/execute/run-kickoff-prompt.js'
import type { RunContext } from '../../src/run/execute/types.js'
import { runAgentTriggerCreateTool } from '../../src/run/pa-tools/provisioning.js'
import { assertHumanRunScope, consumePreparedWorkerAuthority, createWorkerHumanAuthority,
  HumanAuthorityDeferredError } from '../../src/run/human-authority.js'
import { seedUoaProjectOperator } from './project-operator-uoa-fixture.js'
import { runDatabaseTest } from './support.js'

runDatabaseTest('UOA custody reaches arrival, queued admission and every triage tool; revocation stops it', async (t) => {
  const { prisma, world: w, context, authority } = await seedUoaProjectOperator(t)
  await prisma.agent.update({ where: { id: w.ctoId }, data: {
    toolPolicy: { project_operator: true, ...Object.fromEntries(BOARD_ISSUE_TRIAGE_TOOLS.map(id => [id, true])) },
  } })
  const connection = await prisma.boardSourceConnection.create({ data: {
    organizationId: w.organizationId, ownerUserId: w.ownerId, provider: 'github',
    externalAccountId: randomUUID(), selectedTeamId: w.teamId,
  } })
  const source = await prisma.boardSource.create({ data: {
    organizationId: w.organizationId, projectId: w.projectId, boardId: w.boardId,
    connectionId: connection.id, createdByUserId: w.ownerId, provider: 'github',
    name: 'Kelpie', container: { kind: 'repository', owner: 'example', repo: 'kelpie' },
    containerKey: 'example/kelpie', writeMode: 'read_write',
  } })
  await runAgentTriggerCreateTool(context, {
    agentId: w.ctoId, type: 'event', name: 'Kelpie triage', targetChannelId: w.engId,
    config: { event: 'board.issue_arrived', projectId: w.projectId, sourceId: source.id,
      instructions: { general: 'Label, prioritise and check duplicates. Triage only.' } },
  })
  const trigger = await prisma.agentTrigger.findFirstOrThrow({ where: {
    agentId: w.ctoId, eventName: 'board.issue_arrived',
  } })
  const task = await prisma.task.create({ data: {
    organizationId: w.organizationId, projectId: w.projectId, boardId: w.boardId, title: 'Nová chyba',
  } })
  await prisma.taskExternalLink.create({ data: {
    organizationId: w.organizationId, taskId: task.id, sourceId: source.id,
    externalId: randomUUID(), externalKey: '#42', externalUrl: 'https://github.com/example/kelpie/issues/42',
  } })
  await prisma.$transaction(tx => recordInboundItemEvents(tx, {
    source, taskId: task.id, boardId: w.boardId, previous: null,
    next: { status: task.status, archivedAt: null, assigneeUserId: null, assigneeAgentId: null, detail: null },
    remoteStateId: 'open', providerCreatedAt: new Date(trigger.createdAt.getTime() + 1).toISOString(),
  }))
  const event = await prisma.taskEvent.findFirstOrThrow({ where: { taskId: task.id, eventType: 'created' } })
  const job = { organizationId: parseOrganizationId(w.organizationId), taskEventId: event.id }
  await assert.rejects(dispatchBoardIssueArrived(prisma, job), error =>
    error instanceof HumanAuthorityDeferredError && error.authorityStatus === 'unavailable')
  assert.equal(await prisma.agentTriggerDelivery.count({ where: { triggerId: trigger.id } }), 0)
  await dispatchBoardIssueArrived(prisma, job, { humanAuthorityAdmission: authority.admission })
  const run = await prisma.run.findFirstOrThrow({ where: { triggerId: trigger.id } })
  const queued = await prisma.queueJob.findFirstOrThrow({ where: {
    topic: 'run.execute', payload: { path: ['runId'], equals: run.id },
  } })
  const payload = RunExecuteJobPayloadSchema.parse(queued.payload)
  assert.equal(payload.actorContext.actor.actorType, 'agent')
  assert.equal(payload.actorContext.actionContext.effectiveUserId ?? null, null)
  assert.equal(payload.actorContext.actionContext.uoaIdentity, undefined)
  assert.equal(payload.actorContext.actionContext.authorizerOrigin?.userId, w.ownerId)
  const paid = completeLedgerAttribution(attributionFromActorContext(payload.actorContext, { runId: run.id }))
  assert.equal(paid.userId, w.ownerId)
  assert.equal(paid.actorType, 'agent')
  assert.equal(paid.actorId, w.ctoId)
  assert.deepEqual(paid.uoaIdentity, payload.actorContext.actionContext.authorizerOrigin?.uoaIdentity)
  const assertAuthority = createWorkerHumanAuthority({ prisma,
    humanAuthorityAdmission: authority.admission, uoaAssuranceResolver: authority.resolver }, payload.actorContext)
  await assertHumanRunScope(prisma, run.id, payload.actorContext)
  const prepared = await assertAuthority()
  assert.equal(prepared.status, 'machine')
  await prisma.$transaction(tx => consumePreparedWorkerAuthority(tx, payload.actorContext, prepared))
  const running = { agent: { id: w.ctoId },
    channel: { id: w.engId, organizationId: w.organizationId }, run,
    humanAuthorityAdmission: authority.admission,
  } as unknown as RunContext
  assert.equal(await revalidateQueuedRunAdmission(prisma, running, payload, authority.admission), 'admitted')
  const kickoff = await prisma.message.findUniqueOrThrow({ where: { id: payload.messageId } })
  const prompt = await resolveRunKickoffPrompt(prisma, running, {
    actorContext: payload.actorContext, messageId: kickoff.id, metadata: kickoff.metadata, prompt: kickoff.content,
  }, { humanAuthority: authority.admission, assuranceResolver: authority.resolver })
  assert.match(prompt, /Label, prioritise and check duplicates/)
  assert.doesNotMatch(prompt, /authorizerOrigin|assuranceCredentialId/)
  const tool = { context: running, actorContext: payload.actorContext,
    toolName: 'ticket_read', args: { ticketId: task.id } }
  assert.equal(await runToolConfinement(prisma, tool), null)
  await prisma.uoaAssuranceCredential.update({
    where: { id: authority.identity(w.ownerId).assuranceCredentialId }, data: { revokedAt: new Date() },
  })
  assert.equal((await runToolConfinement(prisma, tool))?.source, 'board_issue_triage')
  assert.equal(await revalidateQueuedRunAdmission(prisma, running, payload, authority.admission), 'cancelled')
  assert.equal((await prisma.agentTrigger.findUniqueOrThrow({ where: { id: trigger.id } })).status, 'error')
  assert.equal(await prisma.agentTicketWork.count({ where: { agentId: w.ctoId } }), 0)
})
