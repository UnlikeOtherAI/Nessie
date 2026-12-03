import { randomUUID } from 'node:crypto'
import { Prisma, type PrismaClient } from '@prisma/client'
import { sourceFetchJson } from '@nessie/board-sources'
import { z } from 'zod'
import { ticketWorkSessionOriginsOf } from '@nessie/executor-manage'
import {
  isJsonRecord, resolvePrivateTicketWorkAuthority, runCarriesDisclosureBasis,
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

import { approvedTurn, ctoReviewEvent, deliveryReceipt, sha, wakeOnMerge, type DeliveryDecision } from './ticket-work-delivery.js'
import { persistScheduledAgentMessage } from '../control/scheduled-message.js'
import { resolveTicketAuthorizerPerson } from '../control/ticket-authorizer-people.js'
import { consumeTicketWorkOwner, prepareTicketWorkOwner } from '../control/ticket-work-owner.js'
import { ticketWorkRequesterConversation } from '../control/ticket-work-started-ack.js'
import type { TicketWorkCodingScope } from './ticket-work-coding-sessions.js'

const PR_URL = /^https:\/\/github\.com\/([a-z\d-]+\/[a-z\d_.-]+)\/pull\/([1-9]\d*)$/i
const repository = z.object({ kind: z.literal('repository'), owner: z.string(), repo: z.string() })
const pullRequest = z.object({
  html_url: z.string(), number: z.number().int().positive(), created_at: z.string().datetime(), body: z.string(),
  base: z.object({ ref: z.literal('main'), repo: z.object({ id: z.number().int().positive(), full_name: z.string() }) }),
  head: z.object({ sha }), merged: z.boolean(), state: z.enum(['open', 'closed']),
  merged_at: z.string().datetime().nullable(), merge_commit_sha: sha.nullable(),
  merged_by: z.object({ id: z.number().int().positive() }).nullable(),
})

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

const linksTicket = (body: string, taskId: string, projectId: string, publicUrl?: string): boolean => {
  // Match an actual URL to this ticket, including the API link used by existing sessions.
  const configuredOrigin = publicUrl ? URL.parse(publicUrl)?.origin : undefined
  return [...body.matchAll(/https:\/\/[^\s<>()"'\x60]+/g)].some(([link]) => {
    const url = URL.parse(link)
    if (!url || url.username || url.password || !(url.origin === configuredOrigin
      || url.hostname === 'nessie.works' || url.hostname.endsWith('.nessie.works'))) return false
    return url.pathname === `/api/tasks/${taskId}`
      || (url.pathname.endsWith(`/projects/${projectId}/board`) && url.searchParams.get('task') === taskId)
  })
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
      task: { select: { status: true, assigneeAgentId: true, archivedAt: true, projectId: true, runId: true, title: true,
        externalLink: { select: { id: true } } } },
    },
  })
  if (!work?.trigger || !work.pullRequestUrl || work.agent.deletedAt || !isJsonRecord(work.agent.toolPolicy)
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

const repositorySource = async (db: Prisma.TransactionClient, work: { projectId: string },
  organizationId: string, name: string) => {
  const sources = await db.boardSource.findMany({
    where: { projectId: work.projectId, organizationId, provider: 'github', healthState: 'active',
      containerKey: { equals: `repo:${name}`, mode: 'insensitive' },
      OR: [{ boardId: null }, { board: { archivedAt: null } }] },
    select: { id: true, connectionId: true, container: true },
    take: 2,
  })
  if (sources.length !== 1) return null
  const source = sources[0]!
  const parsed = repository.safeParse(source.container)
  return parsed.success && `${parsed.data.owner}/${parsed.data.repo}`.toLowerCase() === name.toLowerCase()
    ? source : null
}

export const checkTicketDelivery = async (
  prisma: PrismaClient, scope: TicketWorkCodingScope, sessionId: string, decision: DeliveryDecision,
  body: Record<string, unknown>, deps: MergeDependencies,
): Promise<string | undefined> => {
  const work = await workFor(prisma, scope, sessionId)
  if (!work) return
  const deciding = decision === 'authorize_merge' || decision === 'done'
  if (deciding !== (work.origin.role === 'reviewer')) return 'Use the independent review session for this decision.'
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
    if (!current) return 'Cannot record a hold on this work.'
    const receipt = deliveryReceipt.parse(current.deliveryReceipt ?? {})
    if (!receipt.hold) {
      delete receipt.approval
      await tx.agentTicketWork.update({ where: { id: work.id }, data: { deliveryReceipt: { ...receipt, hold: attribution } } })
    }
    return 'Delivery is on hold. Keep the ticket in Review until its requester releases the hold.'
  })
  const url = PR_URL.exec(work.pullRequestUrl)
  if (!url?.[1] || !url[2]) return
  const [, name, number] = url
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
  const get = (url: string) => (deps.readGitHub ?? sourceFetchJson)<unknown>({
    url, allowedHosts: ['api.github.com'],
    ...(connection.assertCurrent ? { assertCurrent: connection.assertCurrent } : {}),
    ...(connection.signal ? { signal: connection.signal } : {}),
    headers: { authorization: `Bearer ${connection.credential.accessToken}`, accept: 'application/vnd.github+json',
      'x-github-api-version': '2022-11-28', 'user-agent': 'nessie-board-source' },
  })
  const repoUrl = `https://api.github.com/repos/${name}`
  const repo = z.object({ id: z.number().int().positive(), full_name: z.string() }).safeParse(await get(repoUrl))
  if (!repo.success || repo.data.full_name.toLowerCase() !== name.toLowerCase()) return
  const result = pullRequest.safeParse(await get(`${repoUrl}/pulls/${number}`))
  if (!result.success) return 'GitHub did not confirm this PR targets main.'
  const pr = result.data
  const openedAt = Date.parse(pr.created_at)
  if (pr.html_url.toLowerCase() !== work.pullRequestUrl.toLowerCase() || String(pr.number) !== number
    || pr.base.repo.full_name.toLowerCase() !== name.toLowerCase()
    || repo.data.id !== pr.base.repo.id || openedAt < Math.floor(work.startedAt.getTime() / 1000) * 1000
    || (pr.merged_at && Date.parse(pr.merged_at) < openedAt)
    || !linksTicket(pr.body, work.taskId, work.projectId, deps.publicUrl)) return

  const target = { sourceId: source.id, connectionId: source.connectionId, repositoryId: repo.data.id,
    pullNumber: pr.number, target: pr.base.ref, head: pr.head.sha }
  const merge = pr.merged && pr.state === 'closed' && pr.merge_commit_sha && pr.merged_at && pr.merged_by
    ? { ...target, mergeCommit: pr.merge_commit_sha, mergedAt: pr.merged_at, mergedByGitHubId: pr.merged_by.id } : null
  if (!merge && (pr.merged || pr.state !== 'open')) return 'GitHub did not confirm an open or merged PR.'
  const turn = approvedTurn(body, work.pullRequestUrl, target.head)
  const currentReceipt = async (tx: Prisma.TransactionClient) => {
    const current = await lockedWork(tx)
    if (!current || await doneColumnFor(tx, current) !== columnId) return null
    await consumeBoardSourceResultAuthority(tx, { id: source.id, sourceAuthority })
    const linked = await repositorySource(tx, current, scope.organizationId, name)
    if (linked?.id !== source.id || linked.connectionId !== source.connectionId) return null
    const receipt = deliveryReceipt.parse(current.deliveryReceipt ?? {})
    const pinned = receipt.repository
    if (pinned && (pinned.repositoryId !== target.repositoryId || pinned.sourceId !== source.id
      || pinned.connectionId !== source.connectionId || pinned.pullNumber !== pr.number)) return null
    if (receipt.merge && (!merge || receipt.merge.mergeCommit !== merge.mergeCommit || receipt.merge.head !== target.head)) return null
    return { current, receipt }
  }
  const checked = await prisma.$transaction(async tx => {
    const state = await currentReceipt(tx)
    if (!state) return { message: 'Ticket or GitHub authority changed. Read the ticket again.' }
    const { current, receipt } = state
    receipt.repository = { sourceId: source.id, connectionId: source.connectionId,
      repositoryId: target.repositoryId, pullNumber: pr.number }
    if (merge && !receipt.merge) {
      receipt.merge = merge
      await wakeOnMerge(tx, work, scope.agentId, scope.runId)
    }
    const save = async () => tx.agentTicketWork.update({ where: { id: work.id }, data: { deliveryReceipt: receipt,
      lastPrState: merge ? 'MERGED' : 'OPEN', prSeenAt: new Date() } })
    await save()
    if (decision === 'observe') return { message: `GitHub reports ${merge ? 'merged' : 'open'} on main at head ${target.head}.` }
    const reviewEventId = current.task.status === 'review' && await ctoReviewEvent(tx, current.taskId, current.id, scope.agentId)
    if (!reviewEventId || current.awaitingAnswerAt) return { message: 'Move the ticket to Review and resolve any outstanding question first.' }
    if (!turn || body.sessionId !== sessionId) return { message: 'The independent reviewer has not approved this exact head. Read its findings.' }
    if (decision === 'authorize_merge') {
      if (merge) return { message: 'The PR already merged. A later authorization cannot authorize an earlier merge.' }
      let releaseCommentId: string | undefined
      if (receipt.hold) {
        const command = `Release merge hold ${pr.html_url} ${target.head}`
        const release = current.startedByUserId && await tx.taskComment.findFirst({ where: {
          taskId: current.taskId, authorUserId: current.startedByUserId, authorAgentId: null, sourceId: null,
          body: command, createdAt: { gt: new Date(receipt.hold.at) }, deletedAt: null, editedAt: null,
        } })
        if (!release || !await tx.taskEvent.count({ where: { taskId: current.taskId, eventType: 'comment_added', AND: [
          { payload: { path: ['commentId'], equals: release.id } }, { payload: { path: ['origin', 'kind'], equals: 'session' } },
          { payload: { path: ['by'], equals: current.startedByUserId! } },
        ] } }) || !(await resolveTicketAuthorizerPerson(tx, { ...trigger, projectId: current.projectId,
          userId: current.startedByUserId! })).editor) return { message: `Hold active. Ask the requester to comment: ${command}` }
        releaseCommentId = release.id
        delete receipt.hold
      }
      receipt.approval = { ...attribution, ...target, reviewEventId, reviewerSessionId: sessionId, turn,
        ...(releaseCommentId ? { releaseCommentId } : {}) }
      await save()
      return { message: `You authorized merge of reviewed head ${target.head}. Instruct the implementing session to merge only that head.` }
    }
    const approval = receipt.approval
    if (!merge || receipt.hold || !approval || Date.parse(merge.mergedAt) < Math.floor(Date.parse(approval.at) / 1000) * 1000
      || approval.head !== target.head || approval.reviewEventId !== reviewEventId
      || approval.reviewerSessionId !== sessionId || approval.turn !== turn) return { message: 'Delivery remains in Review. The merge needs your prior authorization for this exact reviewed head and no outstanding hold.' }
    return { approval }
  })
  if (!checked.approval || !merge) return checked.message
  const { approval } = checked
  const resultMove = await moveProjectTaskToColumn(prisma, {
    taskId: work.taskId, organizationId: scope.organizationId, columnId, actorId: null, agentId: scope.agentId,
    unattended: true, origin: { kind: 'agent', agentId: scope.agentId, runId: scope.runId }, actorContext: deps.actor,
  }, undefined, {
    workId: work.id, evidence: { ...merge, reviewedHead: target.head, reviewerSessionId: sessionId,
      reviewTurn: approval.turn, authorizedByRunId: approval.runId, completedByRunId: scope.runId },
    beforeMove: async tx => {
      const state = await currentReceipt(tx)
      if (!state || state.current.task.status !== 'review' || state.current.awaitingAnswerAt || state.receipt.hold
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
  return 'error' in resultMove ? 'Ticket delivery changed. Read the ticket again.' : 'You moved the reviewed ticket to Done. End your turn.'
}

const stillHasTicketAccess = async (tx: Prisma.TransactionClient, actor: AuthorizedActionContext,
  scope: TicketWorkCodingScope, work: NonNullable<Awaited<ReturnType<typeof workFor>>>,
  ownerGrant: PrivateTicketOwnerGrant | undefined): Promise<boolean> => {
  const run = await tx.run.findFirst({ where: { id: scope.runId, ticketWorkId: work.id, agentId: scope.agentId,
    triggerId: work.trigger.id, threadId: work.threadId, status: 'running', cancelRequestedAt: null,
    principalUserId: null,
    executorBindings: { some: { ticketWorkId: work.id, executorId: scope.executorId, operationKey: 'mcp.call' } } },
    select: { threadId: true, thread: { select: { channelId: true } } } })
  if (actor.actor.actorType !== 'agent' || actor.actor.actorId !== scope.agentId
    || actor.actionContext.purpose !== 'ticket.work' || !run || run.thread.channelId !== work.trigger.targetChannelId
    || actor.actionContext.ticketWorkId !== work.id || actor.tenant.projectId !== work.projectId) return false
  if (work.agent.visibility === 'private') return Boolean(await resolvePrivateTicketWorkAuthority(tx, {
    organizationId: scope.organizationId, agentId: scope.agentId, runId: scope.runId,
    threadId: run.threadId, ticketWorkId: work.id, taskId: work.taskId, mode: 'mutate',
  }, { ownerGrant }))
  return !await runCarriesDisclosureBasis(tx, work.task.runId)
    && await tx.agentBinding.count({ where: { agentId: scope.agentId,
      channel: { id: run.thread.channelId, projectId: work.projectId, deletedAt: null, archivedAt: null } } }) > 0
}
