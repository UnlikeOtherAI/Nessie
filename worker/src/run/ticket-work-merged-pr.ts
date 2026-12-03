import { randomUUID } from 'node:crypto'
import { Prisma, type PrismaClient } from '@prisma/client'
import { channelRoomTeamId } from '@nessie/db'
import type { sourceFetchJson } from '@nessie/board-sources'
import { PR_URL, readTicketPullRequest, repositorySource } from './ticket-work-github-read.js'
import { ticketWorkSessionOriginsOf } from '@nessie/executor-manage'
import {
  carryPrivateTicketOwnerGrant, isJsonRecord, resolvePrivateTicketWorkAuthority, runCarriesDisclosureBasis,
  type EncryptionKeyRingInput, type HumanAuthorityAdmission, type PrivateTicketOwnerGrant,
} from '@nessie/runtime'
import {
  BoardColumnStateBindingsSchema, completionProblems, goalView, parseGoalMetadata, TaskEventAuthorshipSchema,
  TicketChangedStoredConfigSchema, UiLanguageSchema, type AuthorizedActionContext, type UiLanguage,
} from '@nessie/schemas'
import {
  boardSourceResultAuthorityFor, consumeBoardSourceResultAuthority, isBoardSourceCredentialError,
  loadBoardSourceConnectionContext, lockTicketForWork, moveProjectTaskToColumn, ticketInWorkFlow,
} from '@nessie/team-admin'

import { invalidateDeliveryRead, reconcileDeliveryRead, reserveDeliveryRead } from './ticket-work-delivery-observation.js'
import { auditDeliveryDecision, invalidateReview, holdRelease, reviewBlocksDelivery, reviewVerdict, ctoReviewEvent, deliveryReceipt, wakeOnMerge, type DeliveryDecision, type DeliveryResult } from './ticket-work-delivery.js'
import { persistScheduledAgentMessage } from '../control/scheduled-message.js'
import { resolveTicketAuthorizerPerson } from '../control/ticket-authorizer-people.js'
import { consumeTicketWorkOwner, prepareTicketWorkOwner } from '../control/ticket-work-owner.js'
import { ticketWorkRequesterConversation } from '../control/ticket-work-started-ack.js'
import type { TicketWorkCodingScope } from './ticket-work-coding-sessions.js'

const englishNotice = (ticket: string, href: string) =>
  `Moved ${ticket || 'the ticket'} to Done after the [pull request](${href}) merged.`
const mergeNotice: Record<UiLanguage, (ticket: string, href: string) => string> = {
  'en-GB': englishNotice,
  'en-US': englishNotice,
  cs: (ticket, href) => `Po sloučení [pull requestu](${href}) je ${ticket || 'úkol'} ve sloupci Hotovo.`,
  de: (ticket, href) =>
    `${ticket || 'Das Ticket'} steht nach dem Merge des [Pull Requests](${href}) in der Spalte „Erledigt“.`,
  es: (ticket, href) =>
    `${ticket || 'El ticket'} está en la columna de completados tras la fusión de la [pull request](${href}).`,
  fr: (ticket, href) =>
    `${ticket || 'Le ticket'} est passé dans la colonne Terminés après la fusion de la [pull request](${href}).`,
  it: (ticket, href) =>
    `${ticket || 'Il ticket'} è nella colonna Completati dopo il merge della [pull request](${href}).`,
}

type MergeDependencies = {
  actor: AuthorizedActionContext
  encryption: EncryptionKeyRingInput
  humanAuthority: HumanAuthorityAdmission
  publicUrl?: string
  /** Replace only the GitHub transport in database tests. */
  readGitHub?: typeof sourceFetchJson
}

const workFor = async (db: Prisma.TransactionClient, scope: TicketWorkCodingScope, sessionId: string) => {
  const work = await db.agentTicketWork.findFirst({
    where: { id: scope.workId, organizationId: scope.organizationId, taskId: scope.taskId,
      agentId: scope.agentId, status: 'active', boardResearchAuthorization: { equals: Prisma.DbNull },
      sessionIds: { has: sessionId } },
    select: { id: true, taskId: true, projectId: true, threadId: true, startedAt: true, startedByUserId: true,
      pullRequestUrl: true, sessionOrigins: true, goalMetadata: true, deliveryReceipt: true, awaitingAnswerAt: true,
      trigger: { select: { id: true, agentId: true, scopeBoardId: true, scopeProjectId: true,
        targetChannelId: true, type: true, enabled: true, status: true, config: true } },
      startedByEvent: { select: { taskId: true, payload: true } },
      agent: { select: { visibility: true, deletedAt: true, toolPolicy: true } },
      task: { select: { status: true, assigneeAgentId: true, archivedAt: true, projectId: true, runId: true,
        title: true, externalLink: { select: { id: true } } } },
    },
  })
  if (!work?.trigger || work.agent.deletedAt || !isJsonRecord(work.agent.toolPolicy)
    || work.agent.toolPolicy['ticket_move'] !== true || work.task.assigneeAgentId !== scope.agentId
    || work.task.projectId !== work.projectId || work.task.archivedAt || work.task.externalLink) return null
  const origin = ticketWorkSessionOriginsOf(work.sessionOrigins)[sessionId]
  if (origin?.executorId !== scope.executorId
    || origin.actorUserId !== scope.actorUserId || origin.contextId !== scope.contextId) return null
  const { trigger } = work
  const config = TicketChangedStoredConfigSchema.safeParse(trigger.config)
  if (!config.success || config.data.boardResearch || trigger.type !== 'ticket_changed' || !trigger.enabled
    || trigger.status !== 'active' || trigger.agentId !== scope.agentId
    || trigger.scopeBoardId !== config.data.boardId || trigger.scopeProjectId !== work.projectId) return null
  return { ...work, origin, pullRequestUrl: work.pullRequestUrl,
    trigger: { ...trigger, agentId: scope.agentId, organizationId: scope.organizationId, config: config.data } }
}

const doneColumnFor = async (db: Prisma.TransactionClient, work: NonNullable<Awaited<ReturnType<typeof workFor>>>) => {
  const boardId = work.trigger.config.boardId
  if (!boardId || !await ticketInWorkFlow(db, { boardId, taskId: work.taskId, config: work.trigger.config })) {
    return null
  }
  const board = await db.board.findFirst({
    where: { id: boardId, projectId: work.projectId, organizationId: work.trigger.organizationId,
      archivedAt: null, managedSourceId: null, project: { archivedAt: null, deletedAt: null } },
    select: { columns: { where: { category: 'done' }, select: { id: true, stateBindings: true } } },
  })
  const columns = board?.columns.filter(column => work.trigger.config.endOn.some(end =>
    'id' in end ? end.id === column.id : end.category === 'done'))
  if (columns?.length !== 1) return null
  const column = columns[0]!
  const bindings = BoardColumnStateBindingsSchema.safeParse(column.stateBindings)
  return bindings.success && bindings.data.length === 0 ? column.id : null
}

export const checkTicketDelivery = async (
  prisma: PrismaClient, scope: TicketWorkCodingScope, sessionId: string, decision: DeliveryDecision,
  body: Record<string, unknown>, deps: MergeDependencies,
): Promise<DeliveryResult | undefined> => {
  const work = await workFor(prisma, scope, sessionId)
  if (!work) return decision === 'observe' ? undefined : { success: false, output: 'This work is no longer available.' }
  const deciding = decision === 'authorize_merge' || decision === 'done' || decision === 'review_result'
  if (decision === 'review_result' && work.origin.role !== 'reviewer') return
  if (deciding !== (work.origin.role === 'reviewer')) return { success: false, output: 'Use the independent review session for this decision.' }
  const trigger = await prepareTicketWorkOwner(prisma, { trigger: work.trigger, workId: work.id }, deps.humanAuthority)
  const lockedWork = async (tx: Prisma.TransactionClient) => {
    await lockTicketForWork(tx, scope.taskId)
    await tx.$queryRaw`SELECT id FROM agent_ticket_work WHERE id = ${work.id}::uuid FOR NO KEY UPDATE`
    const current = await workFor(tx, scope, sessionId)
    if (!current || current.pullRequestUrl !== work.pullRequestUrl || current.origin.role !== work.origin.role
      || current.projectId !== work.projectId || current.trigger.id !== trigger.id) return null
    await consumeTicketWorkOwner(tx, trigger, current.projectId, current.id)
    return await stillHasTicketAccess(tx, deps.actor, scope, current, trigger.ownerGrant) ? current : null
  }
  const attribution = { agentId: scope.agentId, runId: scope.runId, at: new Date().toISOString() }
  if (decision === 'hold') return prisma.$transaction(async tx => {
    const current = await lockedWork(tx)
    if (!current) return { success: false, output: 'Cannot record a hold on this work.' }
    const receipt = deliveryReceipt.parse(current.deliveryReceipt ?? {})
    if (!receipt.hold) {
      await auditDeliveryDecision(tx, scope, 'hold', { at: attribution.at, revokedApproval: receipt.approval ?? null })
      delete receipt.approval
      await tx.agentTicketWork.update({ where: { id: work.id },
        data: { deliveryReceipt: { ...receipt, hold: attribution } } })
    }
    return { success: true, output: 'Delivery is on hold. Keep the ticket in Review until its requester releases the hold.' }
  })
  if (!work.pullRequestUrl) return { success: false, output: 'No GitHub pull request is recorded for the ticket.' }
  const verdict = deciding && body.sessionId === sessionId
    ? reviewVerdict(body, work.pullRequestUrl, scope.reviewer) : null
  if (deciding) await prisma.$transaction(async tx => {
    const current = await lockedWork(tx)
    if (!current) return
    const receipt = deliveryReceipt.parse(current.deliveryReceipt ?? {})
    if (receipt.reviewSessionId !== sessionId) return
    if (!verdict) {
      invalidateReview(receipt)
      await tx.agentTicketWork.update({ where: { id: work.id }, data: { deliveryReceipt: receipt } })
      return
    }
    const previous = receipt.reviews?.[sessionId]
    if (previous && (previous.turn > verdict.turn || (previous.turn === verdict.turn && previous.terminal
      && (!verdict.terminal || previous.head === null
        || (previous.head === verdict.head && previous.key === verdict.key))))) return
    // A terminal finding cannot be contradicted within the same turn. A new request supplies a fresh review key.
    const conflict = previous?.terminal && previous.turn === verdict.turn
    const observation = { ...verdict, runId: scope.runId, head: conflict ? null : verdict.head }
    if (observation.head && observation.key !== receipt.reviewKey) return
    if (!observation.head && (observation.terminal || receipt.approval)) invalidateReview(receipt)
    if (verdict.finding) {
      receipt.openFindings = { ...receipt.openFindings, [sessionId + ':' + verdict.turn]: verdict.finding }
    }
    receipt.reviews = { ...receipt.reviews, [sessionId]: observation }
    await tx.agentTicketWork.update({ where: { id: work.id }, data: { deliveryReceipt: receipt } })
  })
  if (decision === 'review_result') return
  const url = PR_URL.exec(work.pullRequestUrl)
  if (!url?.[1] || !url[2]) return
  const name = url[1]
  const columnId = await doneColumnFor(prisma, work)
  const source = columnId && await repositorySource(prisma, work, scope.organizationId, name)
  const teamId = deps.actor.tenant.teamId ?? deps.actor.actionContext.teamId
  if (!source || !columnId || !teamId) return
  const connection = await loadBoardSourceConnectionContext(prisma, source.connectionId, deps.encryption, {
    organizationId: scope.organizationId, teamId, projectId: work.projectId, humanAuthority: deps.humanAuthority,
  })
  if (isBoardSourceCredentialError(connection) || connection.provider !== 'github') return
  const sourceAuthority = boardSourceResultAuthorityFor(connection)
  if (!sourceAuthority) return
  const serial = await reserveDeliveryRead(prisma, work.id)
  if (!serial) return
  const readback = await readTicketPullRequest(connection, source, { ...work, pullRequestUrl: work.pullRequestUrl },
    deps.publicUrl, deps.readGitHub).catch(() => undefined)
  const currentReceipt = async (tx: Prisma.TransactionClient) => {
    const current = await lockedWork(tx)
    if (!current || await doneColumnFor(tx, current) !== columnId) return null
    await consumeBoardSourceResultAuthority(tx, { id: source.id, sourceAuthority })
    const linked = await repositorySource(tx, current, scope.organizationId, name)
    if (linked?.id !== source.id || linked.connectionId !== source.connectionId) return null
    const receipt = deliveryReceipt.parse(current.deliveryReceipt ?? {})
    return { current, receipt }
  }
  if (!readback) {
    await prisma.$transaction(async tx => {
      const state = await currentReceipt(tx)
      if (state && invalidateDeliveryRead(state.receipt, serial)) await tx.agentTicketWork.update({
        where: { id: work.id }, data: { deliveryReceipt: state.receipt },
      })
    })
    return { success: false, output: 'GitHub did not confirm this ticket, repository, or PR targeting main.' }
  }
  const { pr, target, merge } = readback
  const turn = verdict?.head === target.head ? verdict.turn : null
  const checked = await prisma.$transaction(async tx => {
    const state = await currentReceipt(tx)
    if (!state) return { success: false, message: 'Ticket or GitHub authority changed. Read the ticket again.' }
    const { current, receipt } = state
    if (!reconcileDeliveryRead(receipt, readback, serial)) {
      if (invalidateDeliveryRead(receipt, serial)) await tx.agentTicketWork.update({
        where: { id: work.id }, data: { deliveryReceipt: receipt },
      })
      return { success: false, message: 'A newer GitHub read or a different repository superseded this check.' }
    }
    if (merge) {
      if (!receipt.merge) await wakeOnMerge(tx, work, scope.agentId, scope.runId)
      receipt.merge = merge
    }
    const save = async () => tx.agentTicketWork.update({ where: { id: work.id }, data: { deliveryReceipt: receipt,
      lastPrState: merge ? 'MERGED' : 'OPEN', prSeenAt: new Date() } })
    await save()
    if (decision === 'observe') return { success: true, message: `GitHub reports ${merge ? 'merged' : 'open'} on main at head ${target.head}.` }
    if (!readback.checks?.proof) return { success: false, message: 'Required GitHub checks have not passed for this head.' }
    if (!scope.reviewer) return { success: false, message: 'Publish a delivery reviewer in AGENTS.md and start a new run.' }
    const reviewEventId = current.task.status === 'review' && await ctoReviewEvent(tx, current.taskId, current.id, scope.agentId)
    if (!reviewEventId || current.awaitingAnswerAt) return { success: false, message: 'Move the ticket to Review and resolve any outstanding question first.' }
    if (!turn || receipt.reviews?.[sessionId]?.policy !== scope.reviewer.versionId
      || reviewBlocksDelivery(receipt, sessionId, target.head, turn)) return { success: false, message: 'The independent reviewer has not approved this exact head. Read its findings.' }
    if (decision === 'authorize_merge') {
      if (merge) return { success: false, message: 'The PR already merged. A later authorization cannot authorize an earlier merge.' }
      const previous = receipt.approval
      if (!receipt.hold && previous?.head === target.head && previous.reviewEventId === reviewEventId
        && previous.reviewerSessionId === sessionId && previous.turn === turn && previous.key === receipt.reviewKey
        && previous.policy === scope.reviewer.versionId && previous.checks === readback.checks.proof) {
        return { success: true, message: `You already authorized merge of reviewed head ${target.head}.` }
      }
      let releaseCommentId: string | undefined
      if (receipt.hold) {
        const command = `Release merge hold ${pr.html_url} ${target.head}`
        const requesterId = current.startedByUserId
        if (requesterId && (await resolveTicketAuthorizerPerson(tx, { ...trigger, projectId: current.projectId,
          userId: requesterId })).editor) {
          releaseCommentId = await holdRelease(tx, {
            taskId: current.taskId, requesterId, command, after: receipt.hold.at,
          })
        }
        if (!releaseCommentId) return { success: false, message: `Hold active. Ask the requester to comment: ${command}` }
        delete receipt.hold
      }
      receipt.approval = { ...attribution, at: new Date().toISOString(), ...target, reviewEventId,
        reviewerSessionId: sessionId, turn, key: receipt.reviewKey, policy: scope.reviewer.versionId,
        checks: readback.checks.proof,
        ...(receipt.openFindings ? { resolvedFindings: receipt.openFindings } : {}),
        ...(releaseCommentId ? { releaseCommentId } : {}) }
      delete receipt.openFindings
      await auditDeliveryDecision(tx, scope, 'authorize_merge', { ...receipt.approval,
        ...(releaseCommentId ? { releasedByUserId: current.startedByUserId } : {}) })
      await save()
      return { success: true, message: `You authorized merge of reviewed head ${target.head}. Instruct the implementing session to merge only that head.` }
    }
    const approval = receipt.approval
    if (!merge || receipt.hold || !approval || Date.parse(merge.mergedAt) < Date.parse(approval.at)
      || approval.key !== receipt.reviewKey || approval.policy !== scope.reviewer.versionId
      || approval.checks !== readback.checks.proof
      || approval.head !== target.head || approval.reviewEventId !== reviewEventId
      || approval.reviewerSessionId !== sessionId || approval.turn !== turn) return { success: false, message: 'Delivery remains in Review. The merge needs your prior authorization for this exact reviewed head and no outstanding hold.' }
    return { approval }
  })
  if (!checked.approval || !merge) return { success: checked.success === true, output: checked.message ?? 'Merge is unconfirmed.' }
  const { approval } = checked
  const actor = work.agent.visibility === 'private' && trigger.ownerGrant
    ? carryPrivateTicketOwnerGrant(deps.actor, trigger.ownerGrant) : deps.actor
  if (!actor) return { success: false, output: 'Private ticket authority changed. Read the ticket again.' }
  const resultMove = await moveProjectTaskToColumn(prisma, {
    taskId: work.taskId, organizationId: scope.organizationId, columnId, actorId: null, agentId: scope.agentId,
    unattended: true, origin: { kind: 'agent', agentId: scope.agentId, runId: scope.runId }, actorContext: actor,
  }, undefined, {
    workId: work.id, evidence: { ...merge, reviewedHead: target.head, reviewerSessionId: sessionId,
      reviewTurn: approval.turn, reviewerPolicyVersion: approval.policy!, checks: approval.checks!,
      reviewerProvider: scope.reviewer!.provider, reviewerModel: scope.reviewer!.model,
      authorizedByRunId: approval.runId, completedByRunId: scope.runId },
    beforeMove: async tx => {
      const state = await currentReceipt(tx)
      if (!state || state.receipt.appliedSerial !== state.receipt.readSerial
        || state.receipt.reviewKey !== approval.key || state.receipt.approval?.checks !== approval.checks
        || reviewBlocksDelivery(state.receipt, sessionId, target.head, approval.turn)
        || state.current.task.status !== 'review' || state.current.awaitingAnswerAt || state.receipt.hold
        || state.receipt.approval?.at !== approval.at || state.receipt.approval.runId !== approval.runId
        || await ctoReviewEvent(tx, work.taskId, work.id, scope.agentId) !== approval.reviewEventId) return false
      const goal = parseGoalMetadata(state.current.goalMetadata)
      return !goal || (goalView({ kind: 'ticket_work', id: work.id }, 'active', goal).state === 'active'
        && !completionProblems(goal, 0).length)
    },
    afterMove: async tx => {
      const ended = await tx.agentTicketWork.findUnique({ where: { id: work.id }, select: { endedReason: true } })
      if (ended?.endedReason !== 'merged') throw new Error('Merged ticket work did not end with its board move')
      const author = TaskEventAuthorshipSchema.safeParse(work.startedByEvent?.payload)
      if (!work.startedByUserId || work.startedByEvent?.taskId !== work.taskId || !author.success
        || author.data.origin.kind !== 'session' || author.data.by !== work.startedByUserId) return
      if (!(await resolveTicketAuthorizerPerson(tx, { ...trigger, projectId: work.projectId,
        userId: work.startedByUserId })).editor) return
      const target = await ticketWorkRequesterConversation(tx, { ...work, agentId: scope.agentId,
        organizationId: scope.organizationId, startedByUserId: work.startedByUserId })
      if (!target) return
      // Hosted identity and its preferences belong to UOA. Read the local preference only in local mode.
      const requester = await tx.user.findUnique({ where: { id: work.startedByUserId },
        select: { uoaSub: true, preferences: true } })
      const language = requester?.uoaSub === null && isJsonRecord(requester.preferences)
        ? UiLanguageSchema.safeParse(requester.preferences['language']).data : undefined
      const title = work.task.title?.replace(/[\x60]/g, '').replace(/\s+/g, ' ').trim().slice(0, 120)
      await persistScheduledAgentMessage(tx, {
        messageId: randomUUID(), agentId: scope.agentId,
        organizationId: scope.organizationId, channelId: target.channelId, threadId: target.threadId,
        message: { content: mergeNotice[language ?? 'en-GB'](title ? `\`${title}\`` : '', pr.html_url),
          basis: [{ scopeType: 'project', scopeId: work.projectId },
            ...(target.privateAgent ? [{ scopeType: 'agent' as const, scopeId: scope.agentId }] : [])],
          privateSources: [] },
        metadata: { ticketWorkMerged: { workId: work.id, taskId: work.taskId } },
      })
    },
  })
  return 'error' in resultMove ? { success: false, output: 'Ticket delivery changed. Read the ticket again.' }
    : { success: true, output: 'You moved the reviewed ticket to Done. End your turn.' }
}

const stillHasTicketAccess = async (tx: Prisma.TransactionClient, actor: AuthorizedActionContext,
  scope: TicketWorkCodingScope, work: NonNullable<Awaited<ReturnType<typeof workFor>>>,
  ownerGrant: PrivateTicketOwnerGrant | undefined): Promise<boolean> => {
  const run = await tx.run.findFirst({ where: { id: scope.runId, ticketWorkId: work.id, agentId: scope.agentId,
    triggerId: work.trigger.id, threadId: work.threadId, status: 'running', cancelRequestedAt: null,
    principalUserId: null,
    executorBindings: { some: { ticketWorkId: work.id, executorId: scope.executorId, operationKey: 'mcp.call' } } },
    select: { threadId: true, thread: { select: { channelId: true, channel: { select: {
      organizationId: true, projectId: true, teamId: true, project: { select: { teamId: true } },
    } } } } } })
  if (!run || actor.actor.actorType !== 'agent' || actor.actor.actorId !== scope.agentId
    || actor.actionContext.effectiveUserId || actor.actionContext.ticketWorkId !== work.id
    || actor.actionContext.purpose !== 'ticket.work' || actor.actionContext.threadId !== run.threadId
    || run.thread.channelId !== work.trigger.targetChannelId) return false
  // Execution belongs to the conversation. A private assignment grants the ticket's board separately.
  const room = run.thread.channel
  const teamId = actor.tenant.teamId ?? actor.actionContext.teamId
  if (room.organizationId !== scope.organizationId || actor.tenant.organizationId !== room.organizationId
    || (actor.tenant.projectId ?? null) !== room.projectId || teamId !== channelRoomTeamId(room)) return false
  if (work.agent.visibility === 'private') {
    const authority = await resolvePrivateTicketWorkAuthority(tx, { organizationId: scope.organizationId,
      agentId: scope.agentId, runId: scope.runId, threadId: run.threadId, ticketWorkId: work.id,
      taskId: work.taskId, mode: 'mutate' }, { ownerGrant })
    return authority?.teamId === teamId && authority?.projectId === work.projectId
  }
  return !await runCarriesDisclosureBasis(tx, work.task.runId)
    && await tx.agentBinding.count({ where: { agentId: scope.agentId,
      channel: { id: run.thread.channelId, projectId: work.projectId, deletedAt: null, archivedAt: null } } }) > 0
}
