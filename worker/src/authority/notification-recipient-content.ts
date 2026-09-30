import type { PrismaClient } from '@prisma/client'
import { getPrismaClient, TeamScopeError } from '@nessie/db'
import { assertCurrentTeamNotificationRecipient, currentTeamAuthority, freshTeamAuthority } from '@nessie/runtime'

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
  const prisma = new Proxy(getPrismaClient(), {
    get: (target, property) => {
      if (property === '$queryRaw') return (...args: unknown[]) =>
        run(async () => Reflect.apply(target.$queryRaw, target, args))
      if (typeof property !== 'string' || property.startsWith('_') || property.startsWith('$')) {
        throw new TeamScopeError('Recipient content permits only scoped reads.')
      }
      const value: unknown = Reflect.get(target, property)
      if (!value || typeof value !== 'object') throw new TeamScopeError('Unknown recipient content read.')
      return new Proxy(value, {
        get: (delegate, method) => {
          if (typeof method !== 'string' || !readMethods.has(method)) {
            throw new TeamScopeError('Recipient content permits only scoped reads.')
          }
          return (...args: unknown[]) => run(async () => {
            const operation: unknown = Reflect.get(delegate, method)
            if (typeof operation !== 'function') throw new TeamScopeError('Unknown recipient content read.')
            return Reflect.apply(operation, delegate, args)
          })
        },
      })
    },
  }) as PrismaClient
  return Object.freeze({ prisma, run })
}
