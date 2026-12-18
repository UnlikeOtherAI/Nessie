import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { BOARD_ISSUE_TRIAGE_TOOLS, parseOrganizationId, RunExecuteJobPayloadSchema,
  type BoardSourceStateMapping, type BoardSourceFieldMapping } from '@nessie/schemas'
import { recordInboundItemEvents } from '@nessie/team-admin'
import { attributionFromActorContext, completeLedgerAttribution, captureHumanAuthorityReference,
  sealSecret, AT_REST_SECRET_PURPOSE } from '@nessie/runtime'
import { clearBoardSourceAdapters, registerBoardSourceAdapter,
  type BoardSourceAdapter, type NormalisedItem, type OutboundChange } from '@nessie/board-sources'

import { dispatchBoardIssueArrived } from '../../src/control/board-issue-arrived.js'
import { revalidateQueuedRunAdmission } from '../../src/run/execute/queued-run-admission.js'
import { runToolConfinement } from '../../src/run/execute/run-tool-confinement.js'
import { resolveRunKickoffPrompt } from '../../src/run/execute/run-kickoff-prompt.js'
import { messageRequest } from '../../src/run/execute/trigger-words.js'
import type { RunContext } from '../../src/run/execute/types.js'
import { runAgentTriggerCreateTool } from '../../src/run/pa-tools/provisioning.js'
import { assertHumanRunScope, consumePreparedWorkerAuthority, createWorkerHumanAuthority,
  HumanAuthorityDeferredError } from '../../src/run/human-authority.js'
import { seedUoaProjectOperator } from './project-operator-uoa-fixture.js'
import { runDatabaseTest } from './support.js'
import { cancelRefusedWake } from './refused-wake.js'
import { createConsumedSourceSink } from '../../src/run/execute/disclosure-basis.js'
import { runTicketUpdateTool, runTicketMoveTool } from '../../src/run/pa-tools/tickets.js'
import { runTicketCommentAddTool } from '../../src/run/pa-tools/ticket-comments.js'
import { assertProjectWriteDestination } from '../../src/run/pa-tools/ticket-context.js'
import { publicationTeamCanReadAgent } from '../../src/run/pa-tools/publication-audience.js'

runDatabaseTest('UOA custody reaches arrival, queued admission and every triage tool; revocation stops it', async (t) => {
  const { prisma, world: w, context, authority } = await seedUoaProjectOperator(t)
  await prisma.agent.update({ where: { id: w.ctoId }, data: {
    toolPolicy: { project_operator: true, ...Object.fromEntries(BOARD_ISSUE_TRIAGE_TOOLS.map(id => [id, true])) },
  } })
  const connection = await prisma.boardSourceConnection.create({ data: {
    organizationId: w.organizationId, ownerUserId: w.ownerId, provider: 'github',
    externalAccountId: randomUUID(), selectedTeamId: w.teamId,
  } })
  const secret = 'triage-publication-synthetic-encryption'
  const epoch = await prisma.boardSourceAuthorityEpoch.create({ data: {
    connectionId: connection.id, organizationId: w.organizationId, teamId: w.teamId, ownerUserId: w.ownerId,
    authorizerOrigin: captureHumanAuthorityReference(context.actorContext), keyVersion: 'legacy',
    accessTokenCiphertext: sealSecret(secret, 'synthetic-provider-token', AT_REST_SECRET_PURPOSE.boardSourceCredential),
  } })
  await prisma.boardSourceConnection.update({ where: { id: connection.id },
    data: { currentAuthorityEpochId: epoch.id } })
  const columns = await prisma.boardColumn.findMany({ where: { boardId: w.boardId } })
  const done = columns.find(column => column.category === 'done')!
  const source = await prisma.boardSource.create({ data: {
    organizationId: w.organizationId, projectId: w.projectId, boardId: w.boardId,
    connectionId: connection.id, createdByUserId: w.ownerId, provider: 'github',
    name: 'Kelpie', container: { kind: 'repository', owner: 'example', repo: 'kelpie' },
    containerKey: 'example/kelpie', writeMode: 'read_write',
    fieldMappings: [{ externalKey: 'labels', externalLabel: 'Labels',
      target: 'native:labels' }] satisfies BoardSourceFieldMapping[],
    stateMapping: [
      { externalStateId: 'open', externalStateName: 'Open', category: 'todo',
        isDefaultForCategory: true },
      { externalStateId: 'closed', externalStateName: 'Closed', category: 'done',
        isDefaultForCategory: true },
    ] satisfies BoardSourceStateMapping[],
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
    externalId: '42', externalKey: '#42', externalUrl: 'https://github.com/example/kelpie/issues/42',
    remoteStateId: 'open', remoteStateName: 'Open',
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
  const request = await resolveRunKickoffPrompt(prisma, running, {
    actorContext: payload.actorContext, messageId: kickoff.id, metadata: kickoff.metadata,
    request: messageRequest(kickoff.content),
  }, { humanAuthority: authority.admission, assuranceResolver: authority.resolver })
  const { prompt } = request
  assert.match(prompt, /Label, prioritise and check duplicates/)
  assert.doesNotMatch(prompt, /authorizerOrigin|assuranceCredentialId/)
  const tool = { context: running, actorContext: payload.actorContext,
    toolName: 'ticket_read', args: { ticketId: task.id } }
  assert.equal(await runToolConfinement(prisma, tool), null)
  const sink = createConsumedSourceSink()
  sink.add({ scopeType: 'agent', scopeId: w.ctoId })
  sink.add({ scopeType: 'project', scopeId: w.projectId })
  const toolContext = { ...context, actorContext: payload.actorContext, consumedSources: sink,
    channel: { ...context.channel, id: w.engId, projectId: w.projectId, owningTeamId: w.teamId },
    run: { ...context.run, id: run.id, threadId: run.threadId }, boardSourceEncryptionSecret: secret,
  }
  const audience = { organizationId: w.organizationId, teamId: w.teamId, agentId: w.ctoId }
  assert.equal(await publicationTeamCanReadAgent(toolContext, audience), true)
  assert.equal(await publicationTeamCanReadAgent(toolContext, { ...audience, agentId: w.scoutId }), false)
  assert.equal(await publicationTeamCanReadAgent(toolContext, { ...audience, teamId: randomUUID() }), false)
  const write = { organizationId: w.organizationId, projectId: w.projectId }
  await prisma.agent.update({ where: { id: w.ctoId }, data: { visibility: 'private', ownerUserId: w.ownerId } })
  assert.equal(await publicationTeamCanReadAgent(toolContext, audience), false)
  const beforeRoster = authority.requestCount()
  await assert.rejects(assertProjectWriteDestination(toolContext, write), /original author/)
  assert.equal(authority.requestCount(), beforeRoster, 'machine work never signs a roster read as its installer')
  await prisma.agent.update({ where: { id: w.ctoId }, data: { visibility: 'team' } })
  await prisma.channel.update({ where: { id: w.engId }, data: { visibility: 'protected' } })
  assert.equal(await publicationTeamCanReadAgent(toolContext, audience), false)
  await assert.rejects(assertProjectWriteDestination(toolContext, write), /original author/)
  await prisma.channel.update({ where: { id: w.engId }, data: { visibility: 'public' } })
  const label = await prisma.taskLabel.create({ data: { organizationId: w.organizationId,
    projectId: w.projectId, boardId: w.boardId, sourceId: source.id,
    name: 'bug', normalizedName: 'bug', externalId: 'bug',
  } })
  let remote: NormalisedItem = { externalId: '42', externalKey: '#42',
    url: 'https://github.com/example/kelpie/issues/42', title: task.title, description: null,
    stateId: 'open', stateName: 'Open', priority: null, dueDate: null, assignee: null,
    labels: [], fields: {}, archived: false,
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
  }
  const effects: Array<OutboundChange | { comment: string }> = []
  const adapter = { provider: 'github', allowedHosts: ['api.github.com'],
    auth: { oauth: { buildAuthorizeUrl: () => { throw new Error('No synthetic login') },
      exchange: async () => { throw new Error('No synthetic exchange') }, refresh: async credential => credential } },
    applyChange: async (_context, _container, _item, change, options) => {
      await options?.beforeEffect?.()
      effects.push(change)
      remote = { ...remote, ...(change.stateId ? { stateId: change.stateId,
        stateName: change.stateId === 'closed' ? 'Closed' : 'Open' } : {}),
        ...(change.labelIds ? { labels: change.labelIds.map(id => ({ id, label: id })) } : {}) }
      return remote
    },
    createComment: async (_context, _container, item, body, options) => {
      await options?.beforeEffect?.()
      effects.push({ comment: body })
      return { externalId: randomUUID(), issueExternalId: item.externalId, body,
        author: null, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() }
    },
  } satisfies Pick<BoardSourceAdapter, 'provider' | 'allowedHosts' | 'auth' | 'applyChange' | 'createComment'>
  clearBoardSourceAdapters()
  registerBoardSourceAdapter('github', () => adapter as BoardSourceAdapter)
  t.after(clearBoardSourceAdapters)
  const invoke = async (name: string, args: Record<string, unknown>, call: () => Promise<unknown>) => {
    assert.equal(await runToolConfinement(prisma, { context: running,
      actorContext: toolContext.actorContext, toolName: name, args }), null)
    return call()
  }
  const update = { ticketId: task.id, labelIds: [label.id], priority: 'low' }
  await invoke('ticket_update', update, () => runTicketUpdateTool(toolContext, update))
  assert.equal((await prisma.task.findUniqueOrThrow({ where: { id: task.id } })).priority, 'low')
  assert.equal(await prisma.taskLabelLink.count({ where: { taskId: task.id, labelId: label.id } }), 1)
  const comment = { ticketId: task.id, body: 'Ověřeno: stejná chyba; duplicate of #41.' }
  await invoke('ticket_comment_add', comment, () => runTicketCommentAddTool(toolContext, comment))
  assert.equal(await prisma.taskComment.count({ where: { taskId: task.id, body: comment.body } }), 1)
  const move = { ticketId: task.id, columnId: done.id }
  await invoke('ticket_move', move, () => runTicketMoveTool(toolContext, move))
  assert.equal((await prisma.task.findUniqueOrThrow({ where: { id: task.id } })).status, 'done')
  assert.ok(effects.some(effect => 'labelIds' in effect && effect.labelIds?.includes('bug')))
  assert.ok(effects.some(effect => 'comment' in effect && effect.comment === comment.body))
  assert.ok(effects.some(effect => 'stateId' in effect && effect.stateId === 'closed'))
  assert.equal(toolContext.actorContext.actionContext.effectiveUserId ?? null, null)
  assert.equal(toolContext.actorContext.actionContext.uoaIdentity, undefined)
  await prisma.uoaAssuranceCredential.update({
    where: { id: authority.identity(w.ownerId).assuranceCredentialId }, data: { revokedAt: new Date() },
  })
  assert.equal((await runToolConfinement(prisma, tool))?.source, 'board_issue_triage')
  const refusal = await revalidateQueuedRunAdmission(prisma, running, payload, authority.admission)
  assert.equal(await cancelRefusedWake(prisma, run.id, refusal), true)
  assert.equal((await prisma.agentTrigger.findUniqueOrThrow({ where: { id: trigger.id } })).status, 'error')
  assert.equal(await prisma.agentTicketWork.count({ where: { agentId: w.ctoId } }), 0)
})
