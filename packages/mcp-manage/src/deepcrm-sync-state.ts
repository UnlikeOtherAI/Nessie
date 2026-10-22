import { consumeActorHumanAuthority } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { Prisma, PrismaClient } from '@prisma/client'
import {
  matchesActorAuthorityReference,
  DEEP_CRM_PRODUCT_SLUG,
  DeepCrmSyncStateSchema,
  type DeepCrmSyncHealth,
  type DeepCrmSyncState,
} from '@nessie/schemas'

import type { DeepCrmSyncIdentity } from './deepcrm-projection.js'
import { runWithProductTransitionLock } from './product-transition-lock.js'

/**
 * A sync attempt that did not re-project, recorded on the team's
 * `ProductTeamEnablement.metadata.sync` (team-enablement.md → "The sync
 * state"; capability-health-alerts.md): its time, and the health it found. A
 * health transition bumps `healthRevision`, the key the owners' alert is
 * raised once on. The projection stays exactly as it was.
 *
 * The one writer the API's Refresh / Sync as me and the worker's sweep share.
 */
export type DeepCrmSyncAttempt = {
  sourceActor?: AuthorizedActionContext
  now: Date
  health: DeepCrmSyncHealth
  reason: string | null
  /** DeepCRM answered with the list the projection already has: `lastSyncedAt` moves too. */
  synced: boolean
  /** Sync as me on an unchanged list: the presser becomes the sync identity. */
  adoptIdentity?: DeepCrmSyncIdentity
  /**
   * The sweep's guard: write nothing when the stored sync identity is no
   * longer this one — a person pressed Sync as me meanwhile, and the outcome
   * belonged to the identity they replaced.
   */
  expectIdentity?: DeepCrmSyncIdentity
}

export type DeepCrmSyncAttemptRecord = {
  /** The health moved; `healthRevision` is the new one. */
  transitioned: boolean
  healthRevision: number
}

type TeamScope = { organizationId: string; teamId: string }

const sameIdentity = (left: DeepCrmSyncIdentity, right: DeepCrmSyncIdentity): boolean =>
  left.userId === right.userId && left.subject === right.subject
  && left.tokenVersion === right.tokenVersion && left.capturedAt === right.capturedAt
  && left.organizationId === right.organizationId && left.teamId === right.teamId
  && (left.authorizerOrigin || right.authorizerOrigin
    ? Boolean(left.authorizerOrigin && right.authorizerOrigin
      && matchesActorAuthorityReference(left.authorizerOrigin, right.authorizerOrigin!)) : true)

/**
 * Null when there was nothing to record: the team has no sync state, or the
 * sync identity changed under an `expectIdentity` guard.
 */
export const recordDeepCrmSyncAttempt = (
  db: PrismaClient | Prisma.TransactionClient,
  scope: TeamScope,
  attempt: DeepCrmSyncAttempt,
): Promise<DeepCrmSyncAttemptRecord | null> => {
  // Named field by field: a caller's scope may carry more than the key.
  const key = { organizationId: scope.organizationId, teamId: scope.teamId, productSlug: DEEP_CRM_PRODUCT_SLUG }
  return runWithProductTransitionLock(db, key, async (tx) => {
    const row = await tx.productTeamEnablement.findUnique({
      where: { organizationId_teamId_productSlug: key },
      select: { metadata: true },
    })
    const current = DeepCrmSyncStateSchema.safeParse(row?.metadata)
    if (!current.success) return null
    const sync = current.data.sync
    if (attempt.expectIdentity && !sameIdentity(sync.identity, attempt.expectIdentity)) return null
    if (attempt.sourceActor || attempt.adoptIdentity) {
      const actor = attempt.sourceActor
      const current = actor ? await consumeActorHumanAuthority(tx, actor) : null
      const externalTeamId = actor?.actionContext.uoaIdentity?.teamId
      if (!actor || actor.tenant.organizationId !== scope.organizationId
        || (actor.tenant.teamId ?? actor.actionContext.teamId) !== scope.teamId
        || !current || current.status !== 'allowed' || current.entitlements.kind !== 'uoa'
        || !current.entitlements.teamIds.includes(scope.teamId)
        || !(['owner', 'admin'].includes(current.entitlements.organizationRole)
          || ['owner', 'admin'].includes(current.entitlements.teamRoles[externalTeamId ?? ''] ?? ''))
        || (attempt.adoptIdentity && (!attempt.adoptIdentity.authorizerOrigin
          || !matchesActorAuthorityReference(attempt.adoptIdentity.authorizerOrigin, actor)))) {
        const unavailable = current?.status === 'unavailable' || current?.status === 'expired'
        throw Object.assign(new Error('Your team access has changed.'),
          { statusCode: unavailable ? 503 : 403, authorityStatus: unavailable ? 'unavailable' : 'denied' })
      }
    }
    const transitioned = sync.health !== attempt.health
    const at = attempt.now.toISOString()
    const next: DeepCrmSyncState = {
      ...current.data,
      sync: {
        ...sync,
        ...(attempt.adoptIdentity ? { identity: attempt.adoptIdentity } : {}),
        lastAttemptAt: at,
        ...(attempt.synced ? { lastSyncedAt: at } : {}),
        health: attempt.health,
        healthReason: attempt.reason,
        healthRevision: sync.healthRevision + (transitioned ? 1 : 0),
      },
    }
    await tx.productTeamEnablement.update({
      where: { organizationId_teamId_productSlug: key },
      data: { metadata: DeepCrmSyncStateSchema.parse(next) as unknown as Prisma.InputJsonValue },
    })
    return { transitioned, healthRevision: next.sync.healthRevision }
  })
}
