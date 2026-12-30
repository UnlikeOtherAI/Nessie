import { DevSessionOrganizeStateSchema } from '@nessie/schemas'
import type { Prisma } from '@prisma/client'

const MAX_OPEN_EVALS = 10
const MAX_OPEN_STEPS = 5
const MAX_COMMENTS = 3
const MAX_COMMENT_CHARS = 220
const MAX_WRITERS = 3

export { renderTicketWorkDigest } from './ticket-work-digest-render.js'

export type FeedbackConflictState = 'present' | 'clear' | 'unknown'

export type SessionUsageDigest = {
  runs: number
  inputTokens: number | null
  mainInputTokens?: number | null
  cacheReadTokens?: number | null
  peakRunInputTokens?: number | null
}

export type TicketWorkDigest = {
  evals: {
    total: number
    ticked: number
    open: Array<{ id: string; title: string; liveVerification: boolean }>
  }
  checklist: {
    total: number
    completed: number
    open: Array<{ key: string; title: string }>
  } | null
  dependencies: {
    incompleteBlockers: Array<{
      id: string
      status: string
      sameProject: boolean
      number: number | null
      title: string | null
      prNumber?: number | null
      prState?: string | null
    }>
    dependentCount: number
  }
  prStatus?: {
    state: string | null
    head?: string | null
    feedbackHead?: string | null
    conflicts?: FeedbackConflictState | null
    checkedAt?: Date | null
    checks: { passed: number; failed: number; pending: number } | null
  } | null
  codingUsage?: {
    runs: number
    inputTokens: number | null
    mainInputTokens?: number | null
    cacheReadTokens?: number | null
    outputTokens: number | null
  } | null
  recentComments: Array<{
    id: string
    author: string
    createdAt: Date
    preview: string
  }>
  sessions: Array<{
    sessionId: string
    state: string
    branch: string | null
    model: string | null
    prNumber: number | null
    prHead: string | null
    feedbackHead?: string | null
    prConflicts?: FeedbackConflictState | null
    pendingTurn: boolean
    released: boolean
    withdrawn?: boolean
    settled?: boolean
    archived?: boolean
    openQuestions: number
    snoozedUntil?: string | null
    usage?: SessionUsageDigest | null
  }>
}

const compactPreview = (text: string, max: number): string => {
  const single = text.replace(/\s+/g, ' ').trim()
  if (single.length <= max) return single
  return `${single.slice(0, max - 1)}…`
}

const parsePrNumber = (url: string | null | undefined): number | null => {
  if (!url) return null
  const match = /\/pulls?\/(\d+)(?:$|[/?#])/.exec(url)
  return match ? Number(match[1]) : null
}

const parseCheckCounts = (raw: unknown): { passed: number; failed: number; pending: number } | null => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const rec = raw as Record<string, unknown>
  if (typeof rec['passed'] !== 'number' || typeof rec['failed'] !== 'number' || typeof rec['pending'] !== 'number') {
    return null
  }
  return { passed: rec['passed'], failed: rec['failed'], pending: rec['pending'] }
}

const parseFeedbackSnapshot = (
  raw: unknown,
): { head: string | null; conflicts: FeedbackConflictState | null; state: string | null } => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { head: null, conflicts: null, state: null }
  const outer = raw as Record<string, unknown>
  if (outer['status'] !== 'confirmed') return { head: null, conflicts: null, state: null }
  const snap = outer['snapshot']
  if (!snap || typeof snap !== 'object' || Array.isArray(snap)) return { head: null, conflicts: null, state: null }
  const rec = snap as Record<string, unknown>
  const head = typeof rec['head'] === 'string' && rec['head'].length > 0 ? rec['head'] : null
  const rawConflicts = rec['conflicts']
  const conflicts: FeedbackConflictState | null = rawConflicts === 'present' || rawConflicts === 'clear'
    || rawConflicts === 'unknown' ? rawConflicts : null
  const state = typeof rec['state'] === 'string' && rec['state'].length > 0 ? rec['state'].toUpperCase() : null
  return { head, conflicts, state }
}

const extractModel = (intent: unknown, configured: unknown): string | null => {
  const pick = (raw: unknown): string | null => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
    const rec = raw as Record<string, unknown>
    const choice = rec['choice']
    if (choice && typeof choice === 'object' && !Array.isArray(choice)) {
      const model = (choice as Record<string, unknown>)['model']
      if (typeof model === 'string' && model) return model
    }
    if (typeof rec['model'] === 'string' && rec['model']) return rec['model']
    return null
  }
  return pick(configured) ?? pick(intent)
}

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
  const [evalRows, checklist, blockerRows, dependentCount, commentRows, writerRows, workRow, usageAgg] =
    await Promise.all([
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
        branch: true,
        prNumber: true,
        prHead: true,
        feedbackState: true,
        feedbackCheckedAt: true,
        pendingTurn: true,
        releasedAt: true,
        withdrawnAt: true,
        intent: true,
        configured: true,
        coordination: {
          where: { kind: 'question', status: { in: ['open', 'human'] } },
          select: { id: true },
        },
      },
    }),
    db.agentTicketWork
      ? db.agentTicketWork.findUnique({
          where: { id: input.workId },
          select: { pullRequestUrl: true, lastPrState: true, lastChecks: true },
        })
      : Promise.resolve(null),
    db.devRunUsage
      ? db.devRunUsage.aggregate({
          where: {
            taskId: input.taskId,
            coverage: { notIn: ['not_started', 'unavailable'] },
            ...(Object.keys(usageThreadScope).length > 0 ? { thread: usageThreadScope } : {}),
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
  ])

  const writerIds = writerRows.map((row) => row.id)
  const links = writerIds.length > 0 && db.devThreadLink
    ? await db.devThreadLink.findMany({
        where: { id: { in: writerIds } },
        select: { id: true, environmentId: true, state: true, organizeState: true },
      })
    : []
  const linkById = new Map(links.map((link) => [link.id, link]))

  const sumOptional = (a: bigint | null | undefined, b: bigint | null | undefined): number | null =>
    a == null && b == null ? null : Number((a ?? 0n) + (b ?? 0n))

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
        by: ['usageThreadId'],
        where: {
          taskId: input.taskId,
          coverage: { notIn: ['not_started', 'unavailable'] },
          usageThreadId: { in: usageThreadIds },
          ...(Object.keys(usageThreadScope).length > 0 ? { thread: usageThreadScope } : {}),
        },
        _count: { _all: true, inputTokens: true, cacheReadTokens: true },
        _sum: { inputTokens: true, cacheReadTokens: true, otherInputTokens: true },
        _max: { inputTokens: true },
      })
      const groupedById = new Map(grouped.map((g) => [g.usageThreadId, g]))
      for (const ut of usageThreads) {
        const g = groupedById.get(ut.id)
        if (!g || g._count._all <= 0) continue
        const completeMain = g._count.inputTokens === g._count._all
        const completeCache = completeMain && g._count.cacheReadTokens === g._count._all
        sessionUsageByKey.set(`${ut.environmentId}\0${ut.threadId}`, {
          runs: g._count._all,
          inputTokens: sumOptional(g._sum.inputTokens, g._sum.otherInputTokens),
          mainInputTokens: completeMain && g._sum.inputTokens != null ? Number(g._sum.inputTokens) : null,
          cacheReadTokens: completeCache && g._sum.cacheReadTokens != null ? Number(g._sum.cacheReadTokens) : null,
          peakRunInputTokens: g._max.inputTokens != null ? Number(g._max.inputTokens) : null,
        })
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
    return {
      sessionId: row.id,
      state: linkState,
      branch: row.branch,
      model: extractModel(row.intent, row.configured),
      prNumber: row.prNumber,
      prHead: row.prHead ?? fb.head,
      ...(feedbackHead ? { feedbackHead } : {}),
      ...(sessionConflicts ? { prConflicts: sessionConflicts } : {}),
      pendingTurn: Boolean(row.pendingTurn),
      released: Boolean(row.releasedAt),
      ...(row.withdrawnAt ? { withdrawn: true } : {}),
      ...(showSettlement && typeof organized?.settled === 'boolean' ? { settled: organized.settled } : {}),
      ...(showSettlement && typeof organized?.archived === 'boolean' ? { archived: organized.archived } : {}),
      openQuestions: row.coordination.length,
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
  const prHead = primaryPrRow?.prHead ?? primaryFb?.head ?? null
  const prFeedbackHead = primaryFb?.head && primaryPrRow?.prHead && primaryFb.head !== primaryPrRow.prHead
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
  const runs = usageAgg?._count._all ?? 0
  const aggCompleteMain = usageAgg != null && usageAgg._count.inputTokens === runs
  const aggCompleteCache = aggCompleteMain && usageAgg._count.cacheReadTokens === runs
  const codingUsage = runs > 0
    ? {
        runs,
        inputTokens: sumOptional(usageAgg?._sum.inputTokens, usageAgg?._sum.otherInputTokens),
        ...(aggCompleteMain && usageAgg._sum.inputTokens != null
          ? { mainInputTokens: Number(usageAgg._sum.inputTokens) }
          : {}),
        ...(aggCompleteCache && usageAgg._sum.cacheReadTokens != null
          ? { cacheReadTokens: Number(usageAgg._sum.cacheReadTokens) }
          : {}),
        outputTokens: sumOptional(usageAgg?._sum.outputTokens, usageAgg?._sum.otherOutputTokens),
      }
    : null

  return {
    evals: { total: evalRows.length, ticked, open: openEvals },
    checklist: checklistDigest,
    dependencies: { incompleteBlockers, dependentCount },
    prStatus,
    codingUsage,
    recentComments,
    sessions,
  }
}
