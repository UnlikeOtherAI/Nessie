import type { Prisma } from '@prisma/client'
import { computeNextCronRunAt, isJsonRecord } from '@nessie/runtime'
import { projectionDestination, weeklyProjectionCadence, WEEKLY_CALENDAR_COUNT } from '@nessie/team-admin'
import type { TriggerExecutionOrigin } from './trigger-origin.js'
import type { TriggerRunTarget } from './trigger-run.js'
import { deliverScheduledMessage } from './scheduled-message.js'

/** Called after the trigger, live launch authority, destination and unique receipt are locked. */
export async function deliverWeeklyProjection(tx: Prisma.TransactionClient, input: {
  trigger: TriggerRunTarget; origin: TriggerExecutionOrigin; deliveryId: string
  source: string; dedupeKey?: string; payload: unknown
}) {
  const { trigger, origin, payload } = input
  if (trigger.type !== 'scheduled' || input.source !== 'scheduler') return false
  const grant = await tx.weeklyProjectionGrant.findFirst({ where: { triggerId: trigger.id },
    orderBy: [{ withdrawnAt: { sort: 'desc', nulls: 'first' } }, { grantedAt: 'desc' }, { id: 'desc' }] })
  if (!grant) return false
  const cadence = weeklyProjectionCadence(trigger.config)
  const at = isJsonRecord(payload) && payload.triggerId === trigger.id && typeof payload.scheduledFor === 'string'
    ? new Date(payload.scheduledFor) : null
  const skip = async () => {
    await tx.agentTriggerDelivery.update({ where: { id: input.deliveryId }, data: {
      status: 'skipped', result: { reason: 'weekly_projection_not_authorized' },
    } })
    return true
  }
  if (grant.withdrawnAt || !at || !Number.isFinite(at.getTime()) || at < grant.grantedAt
    || input.dedupeKey !== `scheduled:${trigger.id}:${at.toISOString()}`
    || grant.launchRevision !== trigger.launchRevision || grant.operation !== WEEKLY_CALENDAR_COUNT
    || !cadence || grant.cron !== cadence.cron || grant.timezone !== cadence.timezone
    || grant.userId !== origin.userId || grant.subject !== (origin.uoaIdentity?.subject ?? origin.userId)
    || grant.organizationId !== origin.organizationId || grant.teamId !== origin.teamId
    || grant.channelId !== trigger.targetChannelId || grant.threadId !== trigger.targetThreadId) return skip()
  const scheduled = computeNextCronRunAt({ config: trigger.config, currentDate: new Date(at.getTime() - 1) })
  if (scheduled?.getTime() !== at.getTime()) return skip()
  if (!await tx.channel.count({ where: projectionDestination(grant) })) return skip()
  // Lock the exact personal calendar against deletion or a change of owner until the post commits.
  const calendar = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM nessie_calendars WHERE id = ${grant.calendarId}::uuid AND owner_kind = 'person'
      AND owner_user_id = ${grant.userId}::uuid AND organization_id = ${grant.organizationId}::uuid
      AND team_id = ${grant.teamId}::uuid FOR SHARE`
  if (!calendar.length) return skip()
  const count = await tx.nessieCalendarEvent.count({ where: { calendarId: grant.calendarId,
    organizationId: grant.organizationId, teamId: grant.teamId,
    startsAt: { gte: new Date(at.getTime() - 168 * 3600_000), lt: at } } })
  await deliverScheduledMessage(tx, { trigger, deliveryId: input.deliveryId, organizationId: grant.organizationId,
    message: { content: String(count), basis: [{ scopeId: grant.channelId, scopeType: 'channel' }], privateSources: [] } })
  return true
}
