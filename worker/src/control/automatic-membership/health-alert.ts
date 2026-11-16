/**
 * Telling somebody when an automatic-membership rule stops working.
 *
 * `docs/standards/capability-health-alerts.md`: "A capability that can stop
 * working owns the way a person finds out." The obligation sits on the
 * **transition**, and the alert must be exactly once per transition — which is
 * what `health_revision` plus the existing `user_alerts (user_id, event_key)`
 * uniqueness buys, with no second marker table.
 *
 * Without this, a rule whose authorizing administrator lost access goes quiet
 * and is discovered only by someone happening to open the tab — the precise
 * failure that standard was written after (a recurring trigger dead and silent
 * for nineteen days).
 */

import type { PrismaClient } from '@prisma/client'
import { queueUserAlertDelivery } from '@nessie/runtime'

/**
 * Alert once per health revision. The revision is in the event key, so a rule
 * that lapses, is repaired and lapses again alerts twice, while a long
 * reconciliation hitting the same refusal on every person alerts once.
 */
export const alertAutomaticMembershipHealth = async (
  prisma: PrismaClient,
  input: {
    organizationId: string
    ruleId: string
    healthRevision: number
    teamId: string
    authorizedByUoaSub: string
    reason: string
  },
): Promise<number> => {
  try {
    // Product rule provenance identifies its author; copied organization roles
    // cannot choose recipients after the original proof has lost authority.
    const author = await prisma.user.findUnique({ where: { uoaSub: input.authorizedByUoaSub }, select: { id: true } })
    if (!author) return 0
    const userIds = [author.id]

    const eventKey = `automatic-membership:rule:${input.ruleId}:${input.healthRevision}`
    const created = await prisma.userAlert.createManyAndReturn({
      // `(userId, eventKey)` is unique, so a replayed job re-alerts nobody.
      data: userIds.map((userId) => ({
        // The relation is what lets the alert clear itself on repair.
        automaticMembershipRuleId: input.ruleId,
        eventKey,
        kind: 'automatic_membership_health' as const,
        metadata: {
          reason: input.reason.slice(0, 500),
          ruleId: input.ruleId,
          teamId: input.teamId,
        },
        organizationId: input.organizationId,
        userId,
      })),
      skipDuplicates: true,
      select: { id: true },
    })
    await queueUserAlertDelivery(prisma, created)
    return created.length
  } catch (error) {
    // Alerting must never take down the work it describes.
    console.error('automatic membership: health alert failed', error)
    return 0
  }
}
