import type { PrismaClient } from '@prisma/client'
import type { CommsOverviewTrend } from '@nessie/schemas'

import { commsConversationWhere, type CommsConversationScope } from './conversation-query.js'

/** An IANA zone the platform can format dates in; anything else is refused. */
export const isValidTimeZone = (timeZone: string): boolean => {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone })
    return true
  } catch {
    return false
  }
}

/** The calendar date `now` falls on in `timeZone`, as YYYY-MM-DD. */
export const localDateIn = (now: Date, timeZone: string): string => {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(now)
  const part = (type: string) => parts.find((entry) => entry.type === type)?.value ?? ''
  return `${part('year')}-${part('month')}-${part('day')}`
}

const addDays = (date: string, days: number): string => {
  const day = new Date(`${date}T00:00:00Z`)
  day.setUTCDate(day.getUTCDate() + days)
  return day.toISOString().slice(0, 10)
}

type DayCount = { day: string; count: bigint | number }

/**
 * Conversations opened and closed per day of the caller's zone, for the
 * current period and the preceding one of equal length.
 *
 * Opened counts conversations by when they were created. Closed counts, per
 * day, the distinct conversations moved to resolved or closed-after-inactivity
 * — a conversation that needed no action is not a closed piece of work. Both
 * sets come from the Inbox where-builder, so the chart never counts a
 * conversation the caller cannot open; the day buckets are Postgres's
 * `AT TIME ZONE`, so a message at 23:30 in Prague lands on Prague's day.
 */
export const loadCommsOverviewTrend = async (
  prisma: PrismaClient,
  scope: CommsConversationScope,
  input: { days: number; timeZone: string; teamId?: string | undefined; now?: Date },
): Promise<CommsOverviewTrend> => {
  const { days, timeZone } = input
  const today = localDateIn(input.now ?? new Date(), timeZone)
  const start = addDays(today, -(days - 1))
  const previousStart = addDays(today, -(2 * days - 1))
  // A UTC floor a day before the window keeps these reads on the created_at
  // indexes whatever the zone's offset; the exact day filter is Postgres's.
  const floor = new Date(`${addDays(previousStart, -1)}T00:00:00Z`)
  const scoped = commsConversationWhere(scope, { view: 'all', teamId: input.teamId })
  const [opened, closed] = await Promise.all([
    prisma.commsConversation.findMany({
      where: { AND: [scoped, { createdAt: { gte: floor } }] },
      select: { id: true },
    }),
    prisma.commsConversation.findMany({
      where: { AND: [
        scoped,
        { OR: [
          { resolutionOutcome: null },
          { resolutionOutcome: { not: 'no_action_required' } },
        ] },
        { activities: { some: { kind: 'state_changed', createdAt: { gte: floor } } } },
      ] },
      select: { id: true },
    }),
  ])
  const openedIds = opened.map((row) => row.id)
  const closedIds = closed.map((row) => row.id)
  const [openedDays, closedDays] = await Promise.all([
    openedIds.length === 0 ? Promise.resolve<DayCount[]>([]) : prisma.$queryRaw<DayCount[]>`
      SELECT to_char((created_at AT TIME ZONE 'UTC') AT TIME ZONE ${timeZone}, 'YYYY-MM-DD') AS day,
             count(*) AS count
      FROM comms_conversations
      WHERE id = ANY(${openedIds}::uuid[])
        AND ((created_at AT TIME ZONE 'UTC') AT TIME ZONE ${timeZone})::date
          BETWEEN ${previousStart}::date AND ${today}::date
      GROUP BY 1`,
    closedIds.length === 0 ? Promise.resolve<DayCount[]>([]) : prisma.$queryRaw<DayCount[]>`
      SELECT day, count(DISTINCT conversation_id) AS count
      FROM (
        SELECT conversation_id,
               to_char((created_at AT TIME ZONE 'UTC') AT TIME ZONE ${timeZone}, 'YYYY-MM-DD') AS day
        FROM comms_activities
        WHERE conversation_id = ANY(${closedIds}::uuid[])
          AND kind = 'state_changed'
          AND detail->>'to' IN ('resolved', 'closed_inactivity')
          AND ((created_at AT TIME ZONE 'UTC') AT TIME ZONE ${timeZone})::date
            BETWEEN ${previousStart}::date AND ${today}::date
      ) AS closes
      GROUP BY day`,
  ])
  const byDay = (rows: DayCount[]) => new Map(rows.map((row) => [row.day, Number(row.count)]))
  const openedByDay = byDay(openedDays)
  const closedByDay = byDay(closedDays)
  const series = Array.from({ length: days }, (_, index) => {
    const date = addDays(start, index)
    return { date, opened: openedByDay.get(date) ?? 0, closed: closedByDay.get(date) ?? 0 }
  })
  const previousTotal = (counts: Map<string, number>) => Array.from({ length: days }, (_, index) =>
    counts.get(addDays(previousStart, index)) ?? 0).reduce((sum, value) => sum + value, 0)
  return {
    days: series,
    totals: {
      opened: series.reduce((sum, day) => sum + day.opened, 0),
      closed: series.reduce((sum, day) => sum + day.closed, 0),
    },
    previous: { opened: previousTotal(openedByDay), closed: previousTotal(closedByDay) },
  }
}
