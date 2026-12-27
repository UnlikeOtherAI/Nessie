import { Prisma, type PrismaClient } from '@prisma/client'
import { LiveProgressContentSchema, type LiveProgressContent } from '@nessie/schemas'
import { liveProgressSwitchedOff, readLiveProgressContent } from '@nessie/team-admin'

import { HumanAuthorityDeferredError } from '../../run/human-authority.js'
import type { WorkerSweepDeps } from '../../worker-runtime-types.js'
import { loadPushCredentials } from '../push-credentials.js'
import { shouldShowPushMessagePreview } from '../push-preferences.js'
import { admitPushRecipient, PushRecipientDeniedError, type PushAuthorityDeps, type PushRecipientContext,
} from '../push-recipient-authority.js'
import { deliverLiveProgress, liveProgressDeviceSelect, liveProgressSenders, withoutWords,
  type LiveProgressDeliveryDeps, type LiveProgressDeviceRow } from './delivery.js'
import { readTicketProgress, readTodoProgress, todoProgressSelect } from './snapshot.js'

/**
 * Following the work (docs/standards/live-progress.md). Every few seconds each
 * live progress that is due is read again from its checklist or tickets, and
 * the person's phones are sent what changed. An agent's own report is never
 * waited for, so it goes on across runs, hand-offs and people moving tickets.
 */

const LEASE_MS = 60_000
const SWEEP_EVERY_MS = 5_000
const BATCH = 50
const CHECK_MOVING_MS = 5_000
const CHECK_QUIET_MS = 20_000
const QUIET_AFTER_MS = 10 * 60_000
const RETRY_MS = 30_000
/** An end no provider took for this long is not worth sending any more. */
const GIVE_UP_AFTER_MS = 60 * 60_000
/** Nothing changed for a day, or it has run for a week: nobody is watching this any more. */
const UNCHANGED_LIFE_MS = 24 * 60 * 60_000
const WHOLE_LIFE_MS = 7 * 24 * 60 * 60_000
const CLEAN_UP_EVERY_MS = 60 * 60_000

export type LiveProgressSweepDeps = PushAuthorityDeps & LiveProgressDeliveryDeps

const rowSelect = {
  id: true, organizationId: true, teamId: true, userId: true, channelId: true, threadId: true,
  content: true, revision: true, changedAt: true, startedAt: true, endedAt: true,
  user: { select: { preferences: true } },
  agent: { select: { name: true, deletedAt: true } },
  todo: { select: todoProgressSelect },
  tickets: { select: { taskId: true } },
  devices: { where: { endedAt: null }, select: liveProgressDeviceSelect },
} satisfies Prisma.LiveProgressSelect

type Row = Prisma.LiveProgressGetPayload<{ select: typeof rowSelect }>

/** What is no longer followed. Work that was called off itself keeps its words, so the person sees which one it was. */
const NOTHING_LEFT: LiveProgressContent = { state: 'stopped', parts: 'steps', title: null, detail: null,
  detailKey: null, done: 0, total: 0, fraction: 0, stepDone: null, stepTotal: null, stepUnit: null }

const isNothingLeft = (content: LiveProgressContent): boolean =>
  content.state === 'stopped' && content.title === null && content.total === 0

const isOver = (content: LiveProgressContent): boolean => content.state !== 'working' && content.state !== 'waiting'

/** The person's live standing for one phone, or null where it may show nothing of theirs. */
const admitDevice = async (
  deps: LiveProgressSweepDeps, row: Row, { deviceToken }: LiveProgressDeviceRow,
): Promise<PushRecipientContext | null> => {
  // The phone signed out, or belongs to somebody else by now.
  if (deviceToken.userId !== row.userId || !deviceToken.liveProgress) return null
  try {
    const reader = await admitPushRecipient({ prisma: deps.prisma, organizationId: row.organizationId,
      surface: { kind: 'channel', channelId: row.channelId, threadId: row.threadId, rootMessageId: null },
      humanAuthorityAdmission: deps.humanAuthorityAdmission, personDisplays: deps.personDisplays }, deviceToken)
    return reader.teamId === row.teamId ? reader : null
  } catch (error) {
    if (error instanceof PushRecipientDeniedError) return null
    throw error
  }
}

const readWork = async (
  prisma: PrismaClient, row: Row, reader: PushRecipientContext,
): Promise<LiveProgressContent | null> => {
  const { todo } = row
  if (!todo) return readTicketProgress(prisma, row.tickets.map((ticket) => ticket.taskId), reader)
  const theirs = todo.teamId === row.teamId && (todo.principalUserId === null || todo.principalUserId === row.userId)
  return theirs ? readTodoProgress(todo) : null
}

const readContent = async (
  deps: LiveProgressSweepDeps, row: Row, stored: LiveProgressContent | null,
  reader: PushRecipientContext | undefined, now: Date,
): Promise<LiveProgressContent> => {
  if (row.endedAt) return stored && isOver(stored) ? stored : NOTHING_LEFT
  if (!reader || row.agent.deletedAt || liveProgressSwitchedOff(row.user.preferences)
    || now.getTime() - row.changedAt.getTime() >= UNCHANGED_LIFE_MS
    || now.getTime() - row.startedAt.getTime() >= WHOLE_LIFE_MS) return NOTHING_LEFT
  return await readWork(deps.prisma, row, reader) ?? NOTHING_LEFT
}

/** A count moving inside one step can wait for a moment that suits the phone; the rest cannot. */
const movedOn = (before: LiveProgressContent | null, after: LiveProgressContent): boolean =>
  !before || before.state !== after.state || before.done !== after.done || before.total !== after.total
    || before.detail !== after.detail || before.detailKey !== after.detailKey

/** Look at one live progress and bring its phones up to date. Returns when to look again. */
export const followLiveProgress = async (
  deps: LiveProgressSweepDeps, id: string, now: Date,
): Promise<Date | null> => {
  const row = await deps.prisma.liveProgress.findUnique({ where: { id }, select: rowSelect })
  if (!row) return null
  const readers = await Promise.all(row.devices.map((device) => admitDevice(deps, row, device)))
  const stored = readLiveProgressContent(row.content)
  // Parsed like the stored one, so the two compare field for field.
  const content = LiveProgressContentSchema.parse(
    await readContent(deps, row, stored, readers.find((reader) => reader !== null) ?? undefined, now))
  const changed = JSON.stringify(stored) !== JSON.stringify(content)
  const ended = row.endedAt !== null || isOver(content)
  const revision = changed ? row.revision + 1 : row.revision
  const changedAt = changed ? now : row.changedAt
  if (changed || (ended && !row.endedAt)) {
    const saved = await deps.prisma.liveProgress.updateMany({
      // Stopped meanwhile: the stop is what the phones are told, on the check it asked for.
      where: { id, endedAt: row.endedAt },
      data: { content, revision, changedAt, ...(ended && !row.endedAt ? { endedAt: now } : {}) },
    })
    if (saved.count === 0) return now
  }
  const words = shouldShowPushMessagePreview(row.user.preferences)
  const shown = words ? content : withoutWords(content)
  const delivery = { id, agentName: row.agent.name, channelId: row.channelId, threadId: row.threadId,
    changedAt, revision, words, now, urgent: movedOn(stored, content) }
  const outcomes = await Promise.all(row.devices.map((device, index) => deliverLiveProgress(deps, device, readers[index]
    ? { ...delivery, ended, removed: isNothingLeft(content), content: shown }
    // This phone may no longer show it: it is told only that it is over.
    : { ...delivery, ended: true, removed: true, content: NOTHING_LEFT })))
  const overSince = row.endedAt ? now.getTime() - row.endedAt.getTime() : 0
  if (outcomes.includes('retry') && overSince < GIVE_UP_AFTER_MS) return new Date(now.getTime() + RETRY_MS)
  if (ended) return null
  return new Date(now.getTime()
    + (now.getTime() - changedAt.getTime() < QUIET_AFTER_MS ? CHECK_MOVING_MS : CHECK_QUIET_MS))
}

/** One pass over everything that is due. Rows are leased, so any number of workers share the work. */
export const sweepLiveProgress = async (deps: LiveProgressSweepDeps, now: Date): Promise<void> => {
  const lease = new Date(now.getTime() + LEASE_MS)
  const due = await deps.prisma.$queryRaw<{ id: string }[]>(Prisma.sql`
    UPDATE live_progress SET next_check_at = ${lease}::timestamp
    WHERE id IN (SELECT id FROM live_progress WHERE next_check_at <= ${now}::timestamp
      ORDER BY next_check_at LIMIT ${BATCH} FOR UPDATE SKIP LOCKED)
    RETURNING id`)
  await Promise.all(due.map(async ({ id }) => {
    let next: Date | null = new Date(now.getTime() + LEASE_MS)
    try {
      next = await followLiveProgress(deps, id, now)
    } catch (error) {
      // UOA cannot answer for this person now: nothing is sent, and it is asked again.
      if (!(error instanceof HumanAuthorityDeferredError)) {
        console.error('[worker.live-progress] check failed', JSON.stringify({ liveProgressId: id }), error)
      }
    }
    // A report or a stop meanwhile asked for a look of its own; keep that one.
    await deps.prisma.liveProgress.updateMany({ where: { id, nextCheckAt: lease }, data: { nextCheckAt: next } })
  }))
}

export const deleteFinishedLiveProgress = async (prisma: PrismaClient, now: Date): Promise<void> => {
  await prisma.liveProgress.deleteMany({ where: { endedAt: { lt: new Date(now.getTime() - WHOLE_LIFE_MS) } } })
}

export const startLiveProgressSweep = (deps: WorkerSweepDeps): (() => void) => {
  let inFlight = false
  let cleanedUpAt = 0
  const interval = setInterval(() => {
    if (inFlight || deps.abortSignal.aborted) return
    inFlight = true
    void (async () => {
      const now = new Date()
      if (await deps.prisma.liveProgress.count({ where: { nextCheckAt: { lte: now } }, take: 1 }) > 0) {
        await sweepLiveProgress({ prisma: deps.prisma, humanAuthorityAdmission: deps.humanAuthorityAdmission,
          personDisplays: deps.personDisplays, credentials: await loadPushCredentials(deps),
          senders: liveProgressSenders }, now)
      }
      if (now.getTime() - cleanedUpAt >= CLEAN_UP_EVERY_MS) {
        await deleteFinishedLiveProgress(deps.prisma, now)
        cleanedUpAt = now.getTime()
      }
    })()
      .catch((error: unknown) => console.error('[worker.live-progress] sweep failed', error))
      .finally(() => { inFlight = false })
  }, SWEEP_EVERY_MS)
  interval.unref?.()
  return () => clearInterval(interval)
}
