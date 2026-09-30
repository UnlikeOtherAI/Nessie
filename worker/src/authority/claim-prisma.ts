import type { Prisma, PrismaClient } from '@prisma/client'
import { TeamScopeError } from '@nessie/db'

import { inWorkerContentTransaction, lazyWorkerClaimOperation, runWithFreshWorkerClaim } from './claim-context.js'

/** Lifetime plumbing over the shared restricted facade; no raw Prisma client is created here. */
export const bindPrismaToWorkerClaims = (client: PrismaClient): PrismaClient => new Proxy(client, {
  get: (target, property) => {
    if (property === '$connect' || property === '$disconnect') {
      return Reflect.get(target, property).bind(target)
    }
    if (property === '$transaction') return (callback: unknown, options?: unknown) => {
      if (typeof callback !== 'function') throw new TeamScopeError('Worker transactions require a callback.')
      return lazyWorkerClaimOperation(() => Reflect.apply(target.$transaction, target, [
        (tx: Prisma.TransactionClient) =>
          inWorkerContentTransaction(() => callback(tx)),
        options,
      ]))
    }
    if (typeof property !== 'string' || property.startsWith('_') || property === '$extends') {
      throw new TeamScopeError('The worker cannot access a private database client.')
    }
    const value: unknown = Reflect.get(target, property)
    if (typeof value === 'function') {
      return (...args: unknown[]) => lazyWorkerClaimOperation(async () => Reflect.apply(value, target, args))
    }
    if (!value || typeof value !== 'object') throw new TeamScopeError('Unknown worker database operation.')
    return new Proxy(value, {
      get: (delegate, method) => {
        if (typeof method !== 'string') throw new TeamScopeError('Unknown worker database operation.')
        return (...args: unknown[]) => lazyWorkerClaimOperation(async () => {
          const operation: unknown = Reflect.get(delegate, method)
          if (typeof operation !== 'function') throw new TeamScopeError('Unknown worker database operation.')
          return Reflect.apply(operation, delegate, args)
        })
      },
    })
  },
})

/** Refresh external delivery and service persistence through the same original claim. */
export const recheckWorkerClaim = runWithFreshWorkerClaim
