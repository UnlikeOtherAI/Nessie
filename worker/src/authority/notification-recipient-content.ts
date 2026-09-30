import type { PrismaClient } from '@prisma/client'
import { getPrismaClient, TeamScopeError } from '@nessie/db'
import { assertCurrentTeamNotificationRecipient, currentTeamAuthority, freshTeamAuthority } from '@nessie/runtime'

import { loadPushBadgeCount } from '../control/push-badge.js'

import { assertOutsideWorkerTransaction, captureWorkerClaimGuard,
  captureWorkerClaimOperation } from './claim-context.js'

const readMethods = new Set(['findUnique', 'findUniqueOrThrow', 'findFirst', 'findFirstOrThrow',
  'findMany', 'count', 'aggregate', 'groupBy'])

/** Only inside the genuine registered recipient callback; neither a tuple nor a replacement claim is accepted. */
export const captureNotificationRecipientContent = () => {
  assertOutsideWorkerTransaction()
  assertCurrentTeamNotificationRecipient()
  const original = currentTeamAuthority()
  if (!original || original.scope.authorityKind !== 'human_session' || original.scope.principalKind !== 'user') {
    throw new TeamScopeError('An original notification recipient frame is required.')
  }
  const assertOriginalClaim = captureWorkerClaimGuard()
  const originalAuthor = captureWorkerClaimOperation()
  const run = async <T>(body: () => Promise<T>): Promise<T> => {
    assertOutsideWorkerTransaction()
    assertCurrentTeamNotificationRecipient()
    assertOriginalClaim()
    if (currentTeamAuthority() !== original) throw new TeamScopeError('The original recipient cannot be replaced.')
    await originalAuthor(async () => undefined)
    await freshTeamAuthority()
    const result = await body()
    await freshTeamAuthority()
    await originalAuthor(async () => undefined)
    assertOriginalClaim()
    assertCurrentTeamNotificationRecipient()
    return result
  }
  // This is the shared RLS facade, under the already admitted recipient. It is
  // deliberately readonly and never exposes its underlying client or authority.
  const privatePrisma = getPrismaClient()
  // Empty proxy targets prevent reflective descriptors/prototypes from exposing
  // the client or an unguarded delegate method around the get trap.
  const prisma = new Proxy(Object.create(null), {
    get: (_target, property) => {
      if (typeof property !== 'string' || property.startsWith('_') || property.startsWith('$')) {
        throw new TeamScopeError('Recipient content permits only scoped reads.')
      }
      const value: unknown = Reflect.get(privatePrisma, property)
      if (!value || typeof value !== 'object') throw new TeamScopeError('Unknown recipient content read.')
      return new Proxy(Object.create(null), {
        get: (_delegate, method) => {
          if (typeof method !== 'string' || !readMethods.has(method)) {
            throw new TeamScopeError('Recipient content permits only scoped reads.')
          }
          return (...args: unknown[]) => run(async () => {
            const operation: unknown = Reflect.get(value, method)
            if (typeof operation !== 'function') throw new TeamScopeError('Unknown recipient content read.')
            return Reflect.apply(operation, value, args)
          })
        },
      })
    },
  }) as PrismaClient
  // Fixed zero-input aggregate; raw SQL and its actual client never escape.
  const readBadge = () => run(() => loadPushBadgeCount(privatePrisma, {
    organizationId: original.scope.organizationId, userId: original.scope.principalId,
  }))
  return Object.freeze({ prisma, run, readBadge })
}
