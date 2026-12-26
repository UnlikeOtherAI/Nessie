import {
  CalendarShiftAlertMetadataSchema, type CalendarShiftAlertReason, type UiLanguage,
} from '@nessie/schemas'
import { readTimeZone } from '@nessie/team-admin'
import type { PrismaClient } from '@prisma/client'

import type { PushCopyKey } from './push-notification-copy.js'

/**
 * What a `calendar_shift` alert says on a phone or in a browser
 * (docs/standards/nessie-calendars.md → "The bell"): the shift by name and when
 * it is, on the reader's own clock. Several at once are one notification that
 * names the first.
 */

export type CalendarShiftPush = {
  teamId: string
  bodyCopyKey: PushCopyKey
  titleCopyKey: PushCopyKey
  /** The words that depend on the reader's language: the day and the time. */
  copyValuesFor: (locale: UiLanguage) => Record<string, string | number>
  collapseId: string
  url: string
}

const TITLES: Record<CalendarShiftAlertReason, { one: PushCopyKey; many: PushCopyKey }> = {
  published: { one: 'shiftPublishedTitle', many: 'shiftsPublishedTitle' },
  changed: { one: 'shiftChangedTitle', many: 'shiftsChangedTitle' },
  removed: { one: 'shiftRemovedTitle', many: 'shiftsRemovedTitle' },
  declined: { one: 'shiftDeclinedTitle', many: 'shiftDeclinedTitle' },
  taken: { one: 'shiftTakenTitle', many: 'shiftTakenTitle' },
}

const bodyOf = (reason: CalendarShiftAlertReason, count: number): PushCopyKey => {
  if (reason === 'declined') return 'shiftDeclinedBody'
  if (reason === 'taken') return 'shiftTakenBody'
  return count > 1 ? 'shiftsBody' : 'shiftBody'
}

type Alert = {
  id: string; organizationId: string; userId: string; metadata: unknown; nessieCalendarEventId: string | null
}

/** Null when the news no longer stands: the shift is gone, a draft again, or no longer theirs. */
export const calendarShiftPush = async (
  prisma: Pick<PrismaClient, 'nessieCalendarEvent' | 'scopedSetting'>, alert: Alert,
): Promise<CalendarShiftPush | null> => {
  const parsed = CalendarShiftAlertMetadataSchema.safeParse(alert.metadata)
  if (!parsed.success) return null
  const news = parsed.data
  const eventId = alert.nessieCalendarEventId
  if (news.reason !== 'removed') {
    const event = eventId ? await prisma.nessieCalendarEvent.findFirst({
      where: {
        id: eventId, organizationId: alert.organizationId, teamId: news.teamId, draft: false,
        OR: [{ everyone: true }, { attendeeUserIds: { has: alert.userId } }, { createdByUserId: alert.userId }],
      },
      select: { id: true },
    }) : null
    if (!event) return null
  }
  const { timeZone } = await readTimeZone(prisma,
    { organizationId: alert.organizationId, teamId: news.teamId, userId: alert.userId })
  // Whole days are their author's, from midnight to midnight: the reader's own day is the one most of the first is on.
  const start = new Date(Date.parse(news.start) + (news.allDay ? 12 * 60 * 60_000 : 0))
  const day = new Intl.DateTimeFormat('en-CA', { timeZone }).format(start)
  return {
    teamId: news.teamId,
    titleCopyKey: TITLES[news.reason][news.count > 1 ? 'many' : 'one'],
    bodyCopyKey: bodyOf(news.reason, news.count),
    copyValuesFor: (locale) => ({
      title: news.title, count: news.count,
      when: new Intl.DateTimeFormat(locale, {
        timeZone, weekday: 'short', day: 'numeric', month: 'short',
        ...(news.allDay ? {} : { hour: 'numeric', minute: '2-digit' }),
      }).format(start),
    }),
    collapseId: eventId ? `calendar:${eventId}` : `calendar-alert:${alert.id}`,
    url: eventId && news.count === 1 ? `/calendar/events/${eventId}` : `/calendar?tab=mine&view=week&day=${day}`,
  }
}
