import type { Prisma } from '@prisma/client'
import { isJsonRecord, parseScheduledCronConfig } from '@nessie/runtime'

export const WEEKLY_CALENDAR_COUNT = 'personal-calendar.startsAt.count.previous-168-hours.protected-channel.v1'

export function weeklyProjectionSubject(hosted: boolean, userId: string, subject?: string) {
  if (hosted) return subject ? `uoa:${subject}` : null
  return subject === undefined ? `local:${userId}` : null
}

export function weeklyProjectionCadence(config: unknown) {
  if (!isJsonRecord(config) || config.mode || config.skipWhenEmpty || config.scheduledMessage
    || config.todoTemplateId || typeof config.cron !== 'string') return null
  // Exactly one minute, hour and weekday. The scheduler evaluates this expression in the saved zone.
  if (!/^([0-9]|[1-5][0-9]) ([0-9]|1[0-9]|2[0-3]) \* \* [0-7]$/.test(config.cron)) return null
  const schedule = parseScheduledCronConfig(config)
  return schedule?.timezone ? { cron: schedule.cron, timezone: schedule.timezone } : null
}

export const projectionDestination = (input: {
  channelId: string; teamId: string; organizationId: string; userId: string
}): Prisma.ChannelWhereInput => ({
  id: input.channelId, teamId: input.teamId, organizationId: input.organizationId,
  type: 'standard', visibility: 'protected', systemChannelType: null, dashboardId: null,
  archivedAt: null, deletedAt: null,
  adminOnlyPosting: false, members: { some: { userId: input.userId } },
})
