import { performance } from 'node:perf_hooks'
import type { Prisma, PrismaClient } from '@prisma/client'
import { consumeActorHumanAuthority } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { sessionAccessWhere } from '../../executor-session-access.js'

/** Routing references only. None of these fields is an ownership assertion. */
export interface RetainedT3ReadTarget {
  readonly executorId: string
  readonly environmentId: string
  readonly threadId: string
  readonly admittedRootKey: string
  readonly physicalRootKey: string
  readonly captureGeneration: string
}

export type RetainedT3ReadAdmission =
  | { readonly status: 'denied'; readonly reason: 'not_found' | 'authority_expired' }
  | { readonly status: 'unavailable'; readonly reason: 'authority_unavailable' | 'original_owner_unproven' }

type Client = PrismaClient | Prisma.TransactionClient
const MAX_READ_AGE_MS = 60_000
const notFound = (): RetainedT3ReadAdmission => ({ status: 'denied', reason: 'not_found' })

/** Keep the authenticated request fixed across asynchronous checks. The private
 * canonical actor carrier survives the shallow copy; JSON cannot recreate it.
 */
function captureActor(actor: AuthorizedActionContext): AuthorizedActionContext {
  return Object.freeze({ ...actor,
    actor: Object.freeze({ ...actor.actor }),
    tenant: Object.freeze({ ...actor.tenant }),
    actionContext: Object.freeze({ ...actor.actionContext,
      ...(actor.actionContext.uoaIdentity
        ? { uoaIdentity: Object.freeze({ ...actor.actionContext.uoaIdentity }) } : {}),
    }),
  })
}

/** Legacy routing diagnostic only. Native session grants intentionally exclude
 * mapped T3 rows. The active retained facade uses retainedImportSessionAccessWhere
 * with its separately admitted import grant. This diagnostic reads no content.
 *
 * Current UOA admission and a product session grant are necessary, but do not
 * establish who owned historical T3 data. This revision has no original-human
 * evidence producer. In particular, a successful current-access check MUST NOT
 * become a RetainedOriginalOwnerPort lease, signed admission or import receipt.
 */
export async function inspectRetainedT3ReadAdmission(
  prisma: Client, caller: AuthorizedActionContext, input: RetainedT3ReadTarget,
): Promise<RetainedT3ReadAdmission> {
  const actor = captureActor(caller)
  const target = Object.freeze({ executorId: input.executorId, environmentId: input.environmentId,
    threadId: input.threadId, admittedRootKey: input.admittedRootKey,
    physicalRootKey: input.physicalRootKey, captureGeneration: input.captureGeneration })
  if (actor.actor.actorType !== 'user' || !actor.tenant.teamId
    || Object.values(target).some(value => typeof value !== 'string' || value.length === 0)) return notFound()

  const startedAt = Date.now()
  const startedMonotonic = performance.now()
  let deadline = startedAt + MAX_READ_AGE_MS
  const current = () => Date.now() >= startedAt && Date.now() < deadline
    && performance.now() - startedMonotonic < MAX_READ_AGE_MS
  const recheckHuman = async (): Promise<RetainedT3ReadAdmission | undefined> => {
    if (!current()) return { status: 'denied', reason: 'authority_expired' }
    const decision = await consumeActorHumanAuthority(prisma, actor)
    if (decision.status === 'unavailable') return { status: 'unavailable', reason: 'authority_unavailable' }
    if (decision.status !== 'allowed') return { status: 'denied', reason: 'authority_expired' }
    const entitlement = decision.entitlements
    if (entitlement.userId !== actor.actor.actorId || entitlement.organizationId !== actor.tenant.organizationId
      || (entitlement.kind === 'uoa' && !entitlement.teamIds.includes(actor.tenant.teamId!))) return notFound()
    if (entitlement.kind === 'uoa' && !decision.recheckBy) {
      return { status: 'denied', reason: 'authority_expired' }
    }
    if (decision.recheckBy) deadline = Math.min(deadline, decision.recheckBy.getTime())
    return current() ? undefined : { status: 'denied', reason: 'authority_expired' }
  }

  const refusal = await recheckHuman()
  if (refusal) return refusal

  const readTarget = async () => prisma.executorT3SessionSource.findFirst({
    where: {
      executorId: target.executorId, environmentId: target.environmentId, threadId: target.threadId,
      physicalRootKey: target.physicalRootKey, captureGeneration: target.captureGeneration,
      sourceKind: { in: ['t3_v1', 't3_v2'] }, sourceState: { in: ['active', 'archived'] },
      session: { is: await sessionAccessWhere(prisma, actor) },
      sourceRoot: { is: {
        executorId: target.executorId, environmentId: target.environmentId,
        physicalRootKey: target.physicalRootKey, captureGeneration: target.captureGeneration,
        availability: 'available',
        aliases: { some: { executorId: target.executorId, admittedRootKey: target.admittedRootKey } },
        environment: { is: { sourceConflict: false } },
      } },
    },
    select: { sessionId: true, sourceStorageKey: true },
  })
  const before = await readTarget()
  if (!before) return notFound()
  const afterRead = await recheckHuman()
  if (afterRead) return afterRead
  // Do not reuse a grant/root lookup across a revoked share, capture advancement,
  // tombstone, alias change or divergent root. The query repeats the full gate.
  const after = await readTarget()
  if (!after || after.sessionId !== before.sessionId || after.sourceStorageKey !== before.sourceStorageKey) {
    return notFound()
  }
  const finalRefusal = await recheckHuman()
  if (finalRefusal) return finalRefusal
  // No original subject, ownership generation or revocation fence exists in the
  // pinned T3 source. Neither today's pairing owner nor writerGeneration fills it.
  return { status: 'unavailable', reason: 'original_owner_unproven' }
}
