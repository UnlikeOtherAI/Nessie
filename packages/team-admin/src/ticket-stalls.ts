import type { Prisma } from '@prisma/client'
import { executorHeartbeatCutoff, reportedExecutorCodingSessions } from '@nessie/db'
import { liveDevThreadStates, ticketWorkSessionOriginsOf } from '@nessie/executor-manage'
import {
  RUN_FAILURES_WITHOUT_A_MODEL, TICKET_STALL_IDLE_MS, TICKET_STALL_QUIET_MS, TICKET_WORK_LIVE_STATUSES,
  type TicketStallReason,
} from '@nessie/schemas'

import {
  LEGACY_IDLE_REVIEW_CHECK_NOTE,
  TICKET_WORK_BLOCKED_IDLE_CHECK_NOTE,
  TICKET_WORK_HOURLY_CHECK_NOTE,
  TICKET_WORK_IDLE_REVIEW_CHECK_NOTE,
} from './agent-reminders.js'

/**
 * The one deterministic check of a project's tickets In progress
 * (docs/standards/ticket-stalls.md): which are not moving, and the structural
 * fact that says so. Overview, the agents' `ticket_list` and the hourly check
 * all read it, so they can never disagree about what stalled means.
 *
 * It reads no ticket text and decides nothing about what should happen: that is
 * judged by whoever reads it.
 */

const LIVE_WORK = new Set<string>(TICKET_WORK_LIVE_STATUSES)
const RUNNING = ['pending', 'running'] as const
const WAITING = ['waiting_approval', 'waiting_input'] as const

/** Oldest first, so a project over this many always shows the ones waiting longest. */
export const TICKET_STALL_SCAN_LIMIT = 200

export type TicketStallFacts = {
  assignedToAgent: boolean
  assignedToPerson: boolean
  /** The newest thing that happened to the ticket. An agent waking itself to look is not one. */
  lastActivityAt: Date
  openDependencies: number
  work: {
    awaitingAnswerAt: Date | null
    /** Its last run failed and none has started since: when the first of those failures was, and what kind. */
    failing: { noModel: boolean; since: Date } | null
    merged: boolean
    /** The agent said when it will look again. The automatic hourly check says nothing. */
    planned: boolean
    status: string
  } | null
  /** An agent run or a coding session is working on it now. */
  running: boolean
  /** Since when a run or a coding session has waited for a person. */
  waitingSince: Date | null
}

export type TicketStall = { reason: TicketStallReason; since: Date }

/** Pure, so every rule is tested without a database. Null means it is moving. */
export const ticketStallOf = (facts: TicketStallFacts, now: Date): TicketStall | null => {
  const { work } = facts
  const live = work !== null && LIVE_WORK.has(work.status)
  const since = facts.lastActivityAt
  const quietFor = now.getTime() - since.getTime()

  // A run elsewhere on the ticket does not answer a question a person was asked.
  const asked = facts.waitingSince ?? (live ? work.awaitingAnswerAt : null)
  if (asked) return { reason: 'waiting_person', since: asked }
  // Said at once, even while a coding session works: nobody is there to read what it reports.
  if (live && work.failing) {
    return { reason: work.failing.noModel ? 'model_unavailable' : 'failing', since: work.failing.since }
  }
  if (facts.running) return null
  // A plan earns patience, not silence: an agent can put a ticket off for days.
  if (live && work.planned) return quietFor >= TICKET_STALL_QUIET_MS ? { reason: 'quiet', since } : null
  if (work?.status === 'waiting_machine' || work?.status === 'queued') return { reason: 'waiting_machine', since }
  if (facts.openDependencies > 0) return { reason: 'blocked', since }
  if (work?.status === 'parked') return { reason: 'stopped', since }

  if (quietFor < TICKET_STALL_IDLE_MS) return null
  if (work?.merged) return { reason: 'merged', since }
  if (live) return { reason: 'idle', since }
  // A person took it over: they work without leaving a trace, so only days of nothing count.
  if (!facts.assignedToPerson) {
    if (work) return { reason: 'stopped', since }
    if (facts.assignedToAgent) return { reason: 'not_started', since }
  }
  return quietFor >= TICKET_STALL_QUIET_MS ? { reason: 'quiet', since } : null
}

export type StalledTicket = TicketStall & {
  runId: string | null
  taskId: string
  title: string | null
  work: { agentId: string; id: string; status: string } | null
}

/** Wakes in which an agent only looks at its own ticket. What it then does leaves its own trace. */
const SELF_WAKES = new Set(['reminder', 'quiet'])

const newest = (...dates: Array<Date | null | undefined>): Date | null =>
  dates.reduce<Date | null>((latest, date) => (date && (!latest || date > latest) ? date : latest), null)

type StallReader = Pick<
  Prisma.TransactionClient, 'agentTicketWork' | 'devThreadLink' | 'executor' | 'run' | 'task' | 'taskEvent'
>

/** The work whose newest finished run failed, with the first failure since a run last ended otherwise. */
const readFailingWork = async (
  prisma: StallReader,
  input: {
    finishedRuns: ReadonlyArray<{ ticketWorkId: string | null; status: string; _max: { finishedAt: Date | null } }>
    workIds: readonly string[]
  },
): Promise<Map<string, { noModel: boolean; since: Date }>> => {
  const streaks = input.workIds.flatMap((workId) => {
    const ends = input.finishedRuns.filter((run) => run.ticketWorkId === workId)
    const failedAt = newest(...ends.filter((run) => run.status === 'failed').map((run) => run._max.finishedAt))
    const endedAt = newest(...ends.filter((run) => run.status !== 'failed').map((run) => run._max.finishedAt))
    return failedAt && (!endedAt || failedAt > endedAt) ? [{ endedAt, workId }] : []
  })
  if (streaks.length === 0) return new Map()
  const runs = await prisma.run.findMany({
    where: { status: 'failed', OR: streaks.map(({ endedAt, workId }) => ({
      ticketWorkId: workId, finishedAt: endedAt ? { gt: endedAt } : { not: null },
    })) },
    orderBy: { finishedAt: 'asc' }, select: { id: true, finishedAt: true, ticketWorkId: true },
  })
  const last = new Map(runs.map((run) => [run.ticketWorkId!, run.id]))
  const events = await prisma.taskEvent.findMany({
    where: { eventType: 'run.failed', task: { runId: { in: [...last.values()] } } },
    select: { payload: true, task: { select: { runId: true } } },
  })
  const noModel = new Set(events.flatMap(({ payload, task }) => {
    const reason = payload && typeof payload === 'object' && !Array.isArray(payload) ? payload.reason : null
    return typeof reason === 'string' && RUN_FAILURES_WITHOUT_A_MODEL.has(reason) ? [task.runId] : []
  }))
  return new Map(streaks.map(({ workId }) => [workId, {
    noModel: noModel.has(last.get(workId) ?? null),
    since: runs.find((run) => run.ticketWorkId === workId)!.finishedAt!,
  }]))
}

/**
 * Every ticket In progress in the given project (or the named tickets) that is
 * not moving, longest first. The caller has already admitted the reader to the
 * project; a run-derived ticket's `runId` is returned for the caller's own
 * readability check.
 */
export const readStalledTickets = async (
  prisma: StallReader,
  input: { organizationId: string; projectId: string; taskIds?: readonly string[]; now?: Date },
): Promise<StalledTicket[]> => {
  const { organizationId, projectId } = input
  const now = input.now ?? new Date()
  const tasks = await prisma.task.findMany({
    where: {
      organizationId, projectId, archivedAt: null, status: 'in_progress',
      ...(input.taskIds ? { id: { in: [...input.taskIds] } } : {}),
    },
    orderBy: { updatedAt: 'asc' },
    take: TICKET_STALL_SCAN_LIMIT,
    select: {
      id: true, title: true, runId: true, updatedAt: true, assigneeAgentId: true, assigneeUserId: true,
      // An epic moves with its tickets, and a ticket an agent's own run opened moves with that run.
      childTasks: { where: { archivedAt: null }, orderBy: { updatedAt: 'desc' }, take: 1, select: { updatedAt: true } },
      comments: { where: { deletedAt: null }, orderBy: { createdAt: 'desc' }, take: 1, select: { createdAt: true } },
      dependencies: {
        where: { dependsOn: { archivedAt: null, status: { notIn: ['done', 'cancelled'] } } },
        select: { dependsOnTaskId: true },
      },
      events: { orderBy: { createdAt: 'desc' }, take: 1, select: { createdAt: true } },
      run: { select: { createdAt: true, finishedAt: true, startedAt: true, status: true } },
    },
  })
  if (tasks.length === 0) return []
  const taskIds = tasks.map((task) => task.id)

  const [works, links] = await Promise.all([
    prisma.agentTicketWork.findMany({
      where: { organizationId, taskId: { in: taskIds } },
      orderBy: { startedAt: 'desc' },
      select: {
        id: true, taskId: true, agentId: true, status: true, startedAt: true, endedAt: true, lastWakeAt: true,
        lastWakeReason: true, awaitingAnswerAt: true, executorId: true, lastPrState: true, sessionIds: true,
        sessionOrigins: true,
        _count: {
          select: {
            reminders: {
              where: {
                status: 'pending',
                note: {
                  notIn: [
                    TICKET_WORK_HOURLY_CHECK_NOTE,
                    LEGACY_IDLE_REVIEW_CHECK_NOTE,
                    TICKET_WORK_IDLE_REVIEW_CHECK_NOTE,
                    TICKET_WORK_BLOCKED_IDLE_CHECK_NOTE,
                  ],
                },
              },
            },
          },
        },
      },
    }),
    prisma.devThreadLink.findMany({
      where: { organizationId, projectId, taskId: { in: taskIds }, state: { in: [...liveDevThreadStates] } },
      select: { taskId: true, state: true, updatedAt: true },
    }),
  ])
  // One record speaks for the ticket: its live one, or else the newest that ended.
  const workByTask = new Map<string, (typeof works)[number]>()
  for (const work of works) {
    const current = workByTask.get(work.taskId)
    if (!current || (LIVE_WORK.has(work.status) && !LIVE_WORK.has(current.status))) workByTask.set(work.taskId, work)
  }
  const taskByWork = new Map(works.map((work) => [work.id, work.taskId]))
  const workIds = works.map((work) => work.id)
  const executorIds = [...new Set([...workByTask.values()].filter((work) => LIVE_WORK.has(work.status))
    .flatMap((work) => [
      ...(work.executorId ? [work.executorId] : []),
      ...Object.values(ticketWorkSessionOriginsOf(work.sessionOrigins)).map((origin) => origin.executorId),
    ]))]

  const [activeRuns, finishedRuns, executors] = await Promise.all([
    workIds.length === 0 ? [] : prisma.run.findMany({
      where: { ticketWorkId: { in: workIds }, status: { in: [...RUNNING, ...WAITING] } },
      select: { ticketWorkId: true, status: true, createdAt: true, startedAt: true },
    }),
    workIds.length === 0 ? [] : prisma.run.groupBy({
      by: ['ticketWorkId', 'status'], where: { ticketWorkId: { in: workIds }, finishedAt: { not: null } },
      _max: { finishedAt: true },
    }),
    executorIds.length === 0 ? [] : prisma.executor.findMany({
      // A computer that stopped reporting says nothing about what still runs on it.
      where: { id: { in: executorIds }, organizationId, status: 'online', lastSeenAt: { gte: executorHeartbeatCutoff(now) } },
      select: { localMcp: true },
    }),
  ])
  const failing = await readFailingWork(prisma, {
    // A run that is on its way is the retry: it has not failed yet.
    finishedRuns, workIds: workIds.filter((id) => !activeRuns.some((run) => run.ticketWorkId === id)),
  })
  const taskOfRun = (run: { ticketWorkId: string | null }) => run.ticketWorkId && taskByWork.get(run.ticketWorkId)
  const workingSessions = new Set(executors.flatMap((executor) => reportedExecutorCodingSessions(executor.localMcp)
    .filter((session) => session.status === 'starting' || session.status === 'working')
    .map((session) => session.sessionId)))

  return tasks.flatMap((task): StalledTicket[] => {
    const work = workByTask.get(task.id) ?? null
    const runs = [
      ...activeRuns.filter((run) => taskOfRun(run) === task.id),
      ...(task.run ? [task.run] : []),
    ]
    const threads = links.filter((link) => link.taskId === task.id)
    const waitingRun = runs.find((run) => run.status === 'waiting_approval' || run.status === 'waiting_input')
    const waitingThread = threads.find((link) => link.state === 'waiting')
    const selfWoken = SELF_WAKES.has(work?.lastWakeReason ?? '')
    const stall = ticketStallOf({
      assignedToAgent: task.assigneeAgentId !== null,
      assignedToPerson: task.assigneeUserId !== null,
      lastActivityAt: newest(
        task.updatedAt, task.childTasks[0]?.updatedAt, task.comments[0]?.createdAt, task.events[0]?.createdAt,
        task.run?.finishedAt,
        work?.startedAt, work?.endedAt,
        ...(selfWoken ? [] : [work?.lastWakeAt,
          ...finishedRuns.filter((run) => taskOfRun(run) === task.id).map((run) => run._max.finishedAt)]),
        ...threads.map((link) => link.updatedAt),
      )!,
      openDependencies: task.dependencies.length,
      running: runs.some((run) => run.status === 'pending' || run.status === 'running')
        || threads.some((link) => link.state === 'starting' || link.state === 'working')
        || Boolean(work && LIVE_WORK.has(work.status) && work.sessionIds.some((id) => workingSessions.has(id))),
      waitingSince: waitingRun ? waitingRun.startedAt ?? waitingRun.createdAt : waitingThread?.updatedAt ?? null,
      work: work && {
        awaitingAnswerAt: work.awaitingAnswerAt, failing: failing.get(work.id) ?? null,
        merged: work.lastPrState === 'MERGED', planned: work._count.reminders > 0, status: work.status,
      },
    }, now)
    return stall ? [{
      ...stall, runId: task.runId, taskId: task.id, title: task.title,
      work: work && { agentId: work.agentId, id: work.id, status: work.status },
    }] : []
  }).sort((left, right) => left.since.getTime() - right.since.getTime())
}

const STALL_SENTENCES: Record<TicketStallReason, string> = {
  waiting_person: 'it waits for a person to answer',
  model_unavailable: 'its agent could not run, because its AI model was refused or out of credit',
  failing: 'its agent’s last run failed',
  waiting_machine: 'its agent waits for a computer',
  blocked: 'nothing is running, and a ticket it depends on is not finished',
  merged: 'its pull request merged, but the ticket was not moved on',
  stopped: 'its agent’s work stopped, and nobody took the ticket over',
  not_started: 'it is assigned to an agent that never started',
  idle: 'its agent’s work is open, but nothing is moving it',
  quiet: 'nothing has happened on it for days',
}

/** The fact as an agent reads it. People read a translated line keyed by `reason`. */
export const ticketStallSentence = (stall: TicketStall): string =>
  `${STALL_SENTENCES[stall.reason]} (since ${stall.since.toISOString().slice(0, 16).replace('T', ' ')} UTC)`
