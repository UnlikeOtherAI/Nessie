import type { Prisma } from '@prisma/client'
import { computeNextCronRunAt, isJsonRecord } from '@nessie/runtime'
import { projectionDestination, weeklyProjectionCadence, weeklyProjectionSubject,
  WEEKLY_CALENDAR_COUNT } from '@nessie/team-admin'
import type { TriggerRunAdmission } from './trigger-run-admission.js'
import type { TriggerRunTarget } from './trigger-run.js'
import { isSupersededCronClaim } from './scheduled-occurrence.js'
import { deliverScheduledMessage } from './scheduled-message.js'

/** Called after the trigger, live launch authority, destination and unique receipt are locked. */
export async function deliverWeeklyProjection(tx: Prisma.TransactionClient, input: {
  trigger: TriggerRunTarget; admission: TriggerRunAdmission; deliveryId: string
  /** Where the post lands; the consent names the target, which is checked below, and both are the same DM. */
  runThreadId: string
  source: string; dedupeKey?: string; payload: unknown
}) {
  const { trigger, admission, payload } = input
  const origin = admission.executionOrigin
  if (trigger.type !== 'scheduled' || input.source !== 'scheduler') return false
  const grant = await tx.weeklyProjectionGrant.findFirst({ where: { triggerId: trigger.id },
    orderBy: [{ withdrawnAt: { sort: 'desc', nulls: 'first' } }, { grantedAt: 'desc' }, { id: 'desc' }] })
  if (!grant) return false
  const cadence = weeklyProjectionCadence(trigger.config)
  const at = isJsonRecord(payload) && payload.triggerId === trigger.id && typeof payload.scheduledFor === 'string'
    ? new Date(payload.scheduledFor) : null
  const skip = async (reason = 'weekly_projection_not_authorized') => {
    await tx.agentTriggerDelivery.update({ where: { id: input.deliveryId }, data: {
      status: 'skipped', result: { reason },
    } })
    return true
  }
  if (grant.withdrawnAt || !at || !Number.isFinite(at.getTime()) || at < grant.grantedAt
    || input.dedupeKey !== `scheduled:${trigger.id}:${at.toISOString()}`
    || grant.launchRevision !== trigger.launchRevision || grant.operation !== WEEKLY_CALENDAR_COUNT
    || !cadence || grant.cron !== cadence.cron || grant.timezone !== cadence.timezone
    || grant.userId !== origin.userId
    || grant.subject !== weeklyProjectionSubject(admission.hosted, grant.userId, origin.uoaIdentity?.subject)
    || grant.organizationId !== origin.organizationId || grant.teamId !== origin.teamId
    || grant.channelId !== trigger.targetChannelId || grant.threadId !== trigger.targetThreadId) return skip()
  const scheduled = computeNextCronRunAt({ config: trigger.config, currentDate: new Date(at.getTime() - 1) })
  if (scheduled?.getTime() !== at.getTime()) return skip()
  // The scheduler fences this claim and reuses existing delivery outcomes before
  // reaching here. Skip a fresh occurrence superseded by a later civil fire.
  if (isSupersededCronClaim(trigger)) return skip('weekly_projection_missed')
  if (!await tx.channel.count({ where: projectionDestination(grant) })) return skip()
  // The Personal Assistant's ordinary launch has a binding exemption. Shared publication has none.
  if (trigger.agent.agentKind === 'personal_assistant') {
    const binding = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM agent_bindings WHERE channel_id = ${grant.channelId}::uuid
        AND agent_id = ${trigger.agentId}::uuid FOR SHARE`
    if (!binding.length) return skip()
  }
  // Keep local account linkage and team ownership stable while consuming the host's admission proof.
  const principal = await tx.$queryRaw<{ id: string }[]>`
    SELECT u.id FROM users u CROSS JOIN teams t JOIN projects p ON p.id = t.project_id
    WHERE u.id = ${grant.userId}::uuid AND u.uoa_sub IS NOT DISTINCT FROM ${origin.uoaIdentity?.subject ?? null}::text
      AND t.id = ${grant.teamId}::uuid AND p.organization_id = ${grant.organizationId}::uuid
      AND t.external_team_id IS NOT DISTINCT FROM ${origin.uoaIdentity?.teamId ?? null}::text
      AND t.external_org_id IS NOT DISTINCT FROM ${origin.uoaIdentity?.organizationId ?? null}::text
    FOR SHARE OF u, t, p`
  if (!principal.length) return skip()
  // Lock the exact personal calendar against deletion or a change of owner until the post commits.
  const calendar = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM nessie_calendars WHERE id = ${grant.calendarId}::uuid AND owner_kind = 'person'
      AND owner_user_id = ${grant.userId}::uuid AND organization_id = ${grant.organizationId}::uuid
      AND team_id = ${grant.teamId}::uuid FOR SHARE`
  if (!calendar.length) return skip()
  const count = await tx.nessieCalendarEvent.count({ where: { calendarId: grant.calendarId,
    organizationId: grant.organizationId, teamId: grant.teamId,
    startsAt: { gte: new Date(at.getTime() - 168 * 3600_000), lt: at } } })
  if (admission.hosted && !await admission.consumeHostedAuthority?.(tx)) return skip()
  // Let withdrawal commit during the read, then fence this exact consent
  // through the message, receipt, and outbox commit. A replacement grant does
  // not authorize the count that was read under the original one.
  const consent = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM weekly_projection_grants
    WHERE id = ${grant.id}::uuid AND withdrawn_at IS NULL FOR SHARE`
  if (!consent.length) return skip()
  await deliverScheduledMessage(tx, {
    trigger, runThreadId: input.runThreadId, deliveryId: input.deliveryId, organizationId: grant.organizationId,
    projectionGrantId: grant.id, message: { content: String(count), basis: [], privateSources: [] },
  })
  return true
}
