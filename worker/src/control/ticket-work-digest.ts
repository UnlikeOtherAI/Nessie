import { DevSessionOrganizeStateSchema } from '@nessie/schemas'
import { archivedUnsettledLinkSql } from '@nessie/team-admin'
import { Prisma } from '@prisma/client'
import {
  aggregateSessionUsageRows,
  compactPreview,
  extractModel,
  hasTransferPending,
  isShutdownArchived,
  isTransferredReceipt,
  parseCheckCounts,
  parseFeedbackSnapshot,
  parsePrNumber,
  parseSettlementReceipts,
  sumOptionalBigInt,
  type FeedbackConflictState,
  type GroupedUsageRow,
  type SessionUsageDigest,
  type TicketWorkDigest,
} from './ticket-work-digest-parse.js'

const MAX_OPEN_EVALS = 10
const MAX_OPEN_STEPS = 5
const MAX_COMMENTS = 3
const MAX_COMMENT_CHARS = 220
const MAX_WRITERS = 3

export { renderTicketWorkDigest } from './ticket-work-digest-render.js'
export type { FeedbackConflictState, SessionUsageDigest, TicketWorkDigest }

/**
 * Compact verified live ticket state embedded in every `ticket.work` kickoff
 * so routine wakes can act immediately instead of burning 6-10 boilerplate
 * read calls before inspecting what changed.
 */
export const loadTicketWorkDigest = async (
  prisma: Prisma.TransactionClient,
  input: {
    taskId: string
    organizationId?: string | null
    teamId?: string | null
    projectId: string | null
    workId: string
  },
): Promise<TicketWorkDigest | null> => {
  const db = prisma as Partial<Prisma.TransactionClient>
  if (!db.taskEval || !db.taskChecklist || !db.taskDependency || !db.taskComment || !db.devTicketWriter) {
    return null
  }
  const usageThreadScope = {
    ...(input.organizationId ? { organizationId: input.organizationId } : {}),
    ...(input.teamId ? { teamId: input.teamId } : {}),
    ...(input.projectId ? { projectId: input.projectId } : {}),
  }
  const scopedUsageWhere = {
    taskId: input.taskId,
    ...(Object.keys(usageThreadScope).length > 0 ? { thread: usageThreadScope } : {}),
  }
  const [
    evalRows, checklist, blockerRows, dependentCount, commentRows, writerRows, totalWriterCount,
    workRow, usageAgg, unavailableRuns,
  ] = await Promise.all([
    db.taskEval.findMany({
      where: { taskId: input.taskId },
      orderBy: { sequence: 'asc' },
      select: { id: true, title: true, checkedAt: true, liveVerification: true },
    }),
    db.taskChecklist.findUnique({
      where: { taskId: input.taskId },
      select: {
        steps: {
          orderBy: { sequence: 'asc' },
          select: { key: true, title: true, completedAt: true },
        },
      },
    }),
    db.taskDependency.findMany({
      where: { taskId: input.taskId },
      select: {
        dependsOn: {
          select: {
            id: true,
            projectId: true,
            status: true,
            archivedAt: true,
            number: true,
            title: true,
            agentWork: {
              where: {
                status: { in: ['active', 'parked', 'waiting_machine'] },
                pullRequestUrl: { not: null },
              },
              orderBy: { updatedAt: 'desc' },
              take: 1,
              select: { pullRequestUrl: true, lastPrState: true },
            },
          },
        },
      },
      take: 25,
    }),
    db.taskDependency.count({
      where: { dependsOnTaskId: input.taskId },
    }),
    db.taskComment.findMany({
      where: { taskId: input.taskId, deletedAt: null },
      orderBy: { createdAt: 'desc' },
      take: MAX_COMMENTS,
      select: {
        id: true,
        body: true,
        createdAt: true,
        externalAuthorDisplay: true,
        authorUser: { select: { displayName: true } },
        authorAgent: { select: { name: true } },
      },
    }),
    db.devTicketWriter.findMany({
      where: { taskId: input.taskId, workId: input.workId },
      orderBy: { createdAt: 'desc' },
      take: MAX_WRITERS,
      select: {
        id: true,
        sessionId: true,
        workUnitId: true,
        branch: true,
        prNumber: true,
        prHead: true,
        feedbackState: true,
        feedbackCheckedAt: true,
        shutdown: true,
        pendingTurn: true,
        releasedAt: true,
        withdrawnAt: true,
        intent: true,
        configured: true,
        coordination: {
          where: { kind: 'question', status: { in: ['open', 'human'] } },
          select: { id: true, status: true, verdict: true },
        },
      },
    }),
    typeof db.devTicketWriter.count === 'function'
      ? db.devTicketWriter.count({ where: { taskId: input.taskId, workId: input.workId } })
      : Promise.resolve(null),
    db.agentTicketWork
      ? db.agentTicketWork.findUnique({
          where: { id: input.workId },
          select: { pullRequestUrl: true, lastPrState: true, lastChecks: true },
        })
      : Promise.resolve(null),
    db.devRunUsage
      ? db.devRunUsage.aggregate({
          where: {
            ...scopedUsageWhere,
            coverage: { notIn: ['not_started', 'unavailable'] },
          },
          _count: { _all: true, inputTokens: true, cacheReadTokens: true },
          _sum: {
            inputTokens: true,
            cacheReadTokens: true,
            outputTokens: true,
            otherInputTokens: true,
            otherOutputTokens: true,
          },
        })
      : Promise.resolve(null),
    typeof db.devRunUsage?.count === 'function'
      ? db.devRunUsage.count({
          where: { ...scopedUsageWhere, coverage: 'unavailable' },
        })
      : Promise.resolve(0),
  ])

  const writerIds = writerRows.map((row) => row.id)
  const [links, turnRows, archivedCandidateRows] = writerIds.length > 0
    ? await Promise.all([
        db.devThreadLink
          ? db.devThreadLink.findMany({
              where: { id: { in: writerIds } },
              select: {
                id: true, environmentId: true, state: true, waitingKind: true,
                organizeState: true, lastCheckedAt: true,
              },
            })
          : Promise.resolve([]),
        typeof db.devTicketTurn?.findMany === 'function'
          ? db.devTicketTurn.findMany({
              where: { writerId: { in: writerIds } },
              select: { writerId: true, requestKey: true, receipt: true },
            })
          : Promise.resolve([]),
        typeof db.$queryRaw === 'function'
          ? db.$queryRaw<Array<{ id: string }>>(Prisma.sql`
              SELECT d.id FROM dev_ticket_writers d
              JOIN agent_ticket_work w ON w.id = d.work_id
              JOIN dev_thread_links l ON l.id = d.id
              WHERE d.work_id = ${input.workId}::uuid AND d.task_id = ${input.taskId}::uuid
                AND d.id IN (${Prisma.join(writerIds.map((id) => Prisma.sql`${id}::uuid`))})
                AND (${archivedUnsettledLinkSql})
            `)
          : Promise.resolve(null),
      ])
    : [[], [], null]
  const linkById = new Map(links.map((link) => [link.id, link]))
  const transferredKeysByWriter = new Map<string, string[]>()
  for (const turn of turnRows) {
    if (!isTransferredReceipt(turn.receipt)) continue
    const list = transferredKeysByWriter.get(turn.writerId) ?? []
    list.push(turn.requestKey)
    transferredKeysByWriter.set(turn.writerId, list)
  }
  const archivedCandidateIds = archivedCandidateRows ? new Set(archivedCandidateRows.map((r) => r.id)) : null

  const sessionUsageByKey = new Map<string, SessionUsageDigest>()
  const sessionThreadIds = [...new Set(writerRows.map((r) => r.sessionId).filter((id): id is string => Boolean(id)))]
  const sessionEnvIds = [...new Set(links.map((l) => l.environmentId).filter((id): id is string => Boolean(id)))]
  if (sessionThreadIds.length > 0 && sessionEnvIds.length > 0
    && typeof db.devUsageThread?.findMany === 'function' && typeof db.devRunUsage?.groupBy === 'function') {
    const usageThreads = await db.devUsageThread.findMany({
      where: {
        taskId: input.taskId,
        ...usageThreadScope,
        threadId: { in: sessionThreadIds },
        environmentId: { in: sessionEnvIds },
      },
      select: { id: true, environmentId: true, threadId: true },
    })
    if (usageThreads.length > 0) {
      const usageThreadIds = usageThreads.map((t) => t.id)
      const grouped = await db.devRunUsage.groupBy({
        by: ['usageThreadId', 'coverage'],
        where: {
          ...scopedUsageWhere,
          coverage: { not: 'not_started' },
          usageThreadId: { in: usageThreadIds },
        },
        _count: { _all: true, inputTokens: true, cacheReadTokens: true },
        _sum: { inputTokens: true, cacheReadTokens: true, otherInputTokens: true },
        _max: { inputTokens: true },
      })
      const rowsByThreadId = new Map<string, GroupedUsageRow[]>()
      for (const row of grouped) {
        const list = rowsByThreadId.get(row.usageThreadId) ?? []
        list.push(row)
        rowsByThreadId.set(row.usageThreadId, list)
      }
      for (const ut of usageThreads) {
        const summary = aggregateSessionUsageRows(rowsByThreadId.get(ut.id) ?? [])
        if (summary) sessionUsageByKey.set(`${ut.environmentId}\0${ut.threadId}`, summary)
      }
    }
  }

  const ticked = evalRows.filter((row) => row.checkedAt !== null).length
  const openEvals = evalRows
    .filter((row) => row.checkedAt === null)
    .slice(0, MAX_OPEN_EVALS)
    .map((row) => ({
      id: row.id,
      title: compactPreview(row.title, 120),
      liveVerification: Boolean(row.liveVerification),
    }))

  const checklistDigest = checklist
    ? {
        total: checklist.steps.length,
        completed: checklist.steps.filter((s) => s.completedAt !== null).length,
        open: checklist.steps
          .filter((s) => s.completedAt === null)
          .slice(0, MAX_OPEN_STEPS)
          .map((s) => ({ key: s.key, title: compactPreview(s.title, 100) })),
      }
    : null

  const incompleteBlockers = blockerRows
    .map((row) => row.dependsOn)
    .filter((dep) => dep.archivedAt === null && dep.status !== 'done' && dep.status !== 'cancelled')
    .map((dep) => {
      const sameProject = Boolean(input.projectId && dep.projectId === input.projectId)
      const blockerWork = sameProject ? dep.agentWork?.[0] : undefined
      return {
        id: dep.id,
        status: dep.status,
        sameProject,
        // Never leak titles or PRs of tickets from another project across project disclosure boundaries.
        number: sameProject ? dep.number : null,
        title: sameProject && dep.title ? compactPreview(dep.title, 80) : null,
        prNumber: sameProject ? parsePrNumber(blockerWork?.pullRequestUrl) : null,
        prState: sameProject ? (blockerWork?.lastPrState ?? null) : null,
      }
    })

  const recentComments = commentRows.map((row) => ({
    id: row.id,
    author: row.authorUser?.displayName ?? row.authorAgent?.name ?? row.externalAuthorDisplay ?? 'Unknown',
    createdAt: row.createdAt,
    preview: compactPreview(row.body, MAX_COMMENT_CHARS),
  }))

  const workPrNumber = parsePrNumber(workRow?.pullRequestUrl)
  const workPrState = workRow?.lastPrState ?? null
  const workPrTerminal = workPrState !== null && ['MERGED', 'CLOSED'].includes(workPrState.toUpperCase())
  const primaryPrRow = workPrNumber !== null
    ? (writerRows.find((r) => r.prNumber === workPrNumber && !r.withdrawnAt && !r.releasedAt)
        ?? writerRows.find((r) => r.prNumber === workPrNumber) ?? null)
    : (writerRows.find((r) => r.prNumber !== null && !r.withdrawnAt && !r.releasedAt)
        ?? writerRows.find((r) => r.prNumber !== null) ?? null)

  const nowMs = Date.now()
  const sessions = writerRows.map((row) => {
    const link = linkById.get(row.id)
    const organized = DevSessionOrganizeStateSchema.safeParse(link?.organizeState).data
    const rawSnooze = organized?.snoozedUntil
    const snoozedUntil = organized?.snoozed !== false
      && typeof rawSnooze === 'string' && Date.parse(rawSnooze) > nowMs ? rawSnooze : null
    const fb = row.prNumber !== null
      ? parseFeedbackSnapshot(row.feedbackState)
      : { head: null, conflicts: null, state: null }
    const sameAsWorkPr = workPrNumber !== null && row.prNumber === workPrNumber
    const headMatched = !row.prHead || !fb.head || fb.head === row.prHead
    const sessionOpen = fb.state === 'OPEN' && (!sameAsWorkPr || !workPrTerminal)
    const sessionConflicts = !row.releasedAt && !row.withdrawnAt && sessionOpen && headMatched ? fb.conflicts : null
    const feedbackHead = fb.head && row.prHead && fb.head !== row.prHead ? fb.head : null
    const usage = link?.environmentId && row.sessionId
      ? (sessionUsageByKey.get(`${link.environmentId}\0${row.sessionId}`) ?? null)
      : null
    const linkState = link?.state ?? (row.releasedAt ? 'released' : row.withdrawnAt ? 'withdrawn' : 'unknown')
    const showSettlement = Boolean(row.releasedAt || linkState === 'closed')
    const archivedFromShutdown = Boolean(row.releasedAt && isShutdownArchived(row.shutdown)
      && (!link?.lastCheckedAt || link.lastCheckedAt < row.releasedAt))
    const archived = archivedFromShutdown
      ? true
      : (typeof organized?.archived === 'boolean' ? organized.archived : undefined)
    const receipts = showSettlement ? parseSettlementReceipts(row.intent, row.feedbackState, nowMs) : null
    const sessionPrState = row.prNumber !== null
      ? (sameAsWorkPr && workPrTerminal ? workPrState : (fb.state ?? (sameAsWorkPr ? workPrState : null)))
      : null
    const transferPending = showSettlement && hasTransferPending(
      row.intent, row.feedbackState, row.workUnitId, row.prNumber, transferredKeysByWriter.get(row.id) ?? [],
    )
    const engineeringQuestions = row.coordination.filter(
      (q) => q.status === 'open' && q.verdict === 'engineering',
    ).length
    const humanQuestions = row.coordination
      .filter((q) => q.status === 'human')
      .map((q) => q.verdict ?? 'unknown')
    const pendingQuestions = row.coordination.filter(
      (q) => q.status === 'open' && q.verdict !== 'engineering',
    ).length
    const questionBreakdown = row.coordination.length > 0
      ? { engineering: engineeringQuestions, human: humanQuestions, pending: pendingQuestions }
      : undefined
    return {
      sessionId: row.id,
      state: linkState,
      ...(link?.waitingKind ? { waitingKind: link.waitingKind } : {}),
      branch: row.branch,
      model: extractModel(row.intent, row.configured),
      prNumber: row.prNumber,
      ...(sessionPrState ? { prState: sessionPrState } : {}),
      prHead: row.prHead ?? fb.head,
      ...(feedbackHead ? { feedbackHead } : {}),
      ...(sessionConflicts ? { prConflicts: sessionConflicts } : {}),
      pendingTurn: Boolean(row.pendingTurn),
      released: Boolean(row.releasedAt),
      ...(row.withdrawnAt ? { withdrawn: true } : {}),
      ...(showSettlement && typeof organized?.settled === 'boolean' ? { settled: organized.settled } : {}),
      ...(showSettlement && typeof archived === 'boolean' ? { archived } : {}),
      ...(archivedCandidateIds !== null ? { archiveSettleCandidate: archivedCandidateIds.has(row.id) } : {}),
      ...(receipts?.mergeSettledSha ? { mergeSettledSha: receipts.mergeSettledSha } : {}),
      ...(receipts?.importSettlement ? { importSettlement: receipts.importSettlement } : {}),
      ...(receipts?.importSettledSha ? { importSettledSha: receipts.importSettledSha } : {}),
      ...(transferPending ? { transferPending: true } : {}),
      openQuestions: row.coordination.length,
      ...(questionBreakdown ? { questionBreakdown } : {}),
      snoozedUntil,
      ...(usage ? { usage } : {}),
    }
  })

  const primaryFb = primaryPrRow ? parseFeedbackSnapshot(primaryPrRow.feedbackState) : null
  const primaryHasFb = Boolean(primaryFb && (primaryFb.state || primaryFb.head || primaryFb.conflicts))
  const primaryLive = Boolean(primaryPrRow && !primaryPrRow.releasedAt && !primaryPrRow.withdrawnAt)
  const prState = workPrState ?? primaryFb?.state ?? null
  const prOpen = (prState ?? '').toUpperCase() === 'OPEN'
  const primaryHeadMatched = !primaryPrRow?.prHead || !primaryFb?.head || primaryFb.head === primaryPrRow.prHead
  const showPrimaryHead = primaryLive || !prOpen
  const prHead = showPrimaryHead ? (primaryPrRow?.prHead ?? primaryFb?.head ?? null) : null
  const prFeedbackHead = showPrimaryHead && primaryFb?.head && primaryPrRow?.prHead
    && primaryFb.head !== primaryPrRow.prHead
    ? primaryFb.head
    : null
  const prConflicts = primaryLive && prOpen && primaryHeadMatched ? (primaryFb?.conflicts ?? null) : null
  const prCheckedAt = primaryLive && primaryHasFb ? (primaryPrRow?.feedbackCheckedAt ?? null) : null
  const parsedChecks = parseCheckCounts(workRow?.lastChecks)
  const prStatus = prState || parsedChecks || prConflicts
    ? {
        state: prState,
        ...(prHead ? { head: prHead } : {}),
        ...(prFeedbackHead ? { feedbackHead: prFeedbackHead } : {}),
        ...(prConflicts ? { conflicts: prConflicts } : {}),
        ...(prCheckedAt ? { checkedAt: prCheckedAt } : {}),
        checks: parsedChecks,
      }
    : null
  const measuredRuns = usageAgg?._count._all ?? 0
  const totalRuns = measuredRuns + unavailableRuns
  const aggCompleteMain = measuredRuns > 0 && usageAgg != null && usageAgg._count.inputTokens === measuredRuns
  const aggCompleteCache = aggCompleteMain && usageAgg._count.cacheReadTokens === measuredRuns
  const codingUsage = totalRuns > 0
    ? {
        runs: totalRuns,
        ...(unavailableRuns > 0 ? { unmeasuredRuns: unavailableRuns } : {}),
        inputTokens: measuredRuns > 0
          ? sumOptionalBigInt(usageAgg?._sum.inputTokens, usageAgg?._sum.otherInputTokens)
          : null,
        ...(aggCompleteMain && usageAgg._sum.inputTokens != null
          ? { mainInputTokens: Number(usageAgg._sum.inputTokens) }
          : {}),
        ...(aggCompleteCache && usageAgg._sum.cacheReadTokens != null
          ? { cacheReadTokens: Number(usageAgg._sum.cacheReadTokens) }
          : {}),
        outputTokens: measuredRuns > 0
          ? sumOptionalBigInt(usageAgg?._sum.outputTokens, usageAgg?._sum.otherOutputTokens)
          : null,
      }
    : null

  const omittedSessionCount = totalWriterCount != null && totalWriterCount > writerRows.length
    ? totalWriterCount - writerRows.length
    : 0

  return {
    evals: { total: evalRows.length, ticked, open: openEvals },
    checklist: checklistDigest,
    dependencies: { incompleteBlockers, dependentCount },
    prStatus,
    codingUsage,
    recentComments,
    sessions,
    ...(omittedSessionCount > 0 ? { omittedSessionCount } : {}),
  }
}
