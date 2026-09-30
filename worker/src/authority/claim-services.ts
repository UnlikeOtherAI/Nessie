import type { Pool } from 'pg'
import { TeamScopeError } from '@nessie/db'

import { assertOutsideWorkerTransaction, runWithFreshWorkerClaim } from './claim-context.js'

/** Scoped pg owns BEGIN/pinning. This adapter adds fresh original-claim admission before a new query. */
export const bindPgToWorkerClaims = (pool: Pool): Pool => new Proxy(pool, {
  get: (target, property) => {
    if (property === 'query') return (...args: unknown[]) => {
      const input = [...args]
      const last = input.at(-1)
      const callback = typeof last === 'function'
        ? input.pop() as (error: unknown, result?: unknown) => void : undefined
      const result = runWithFreshWorkerClaim(async () => Reflect.apply(target.query, target, input))
      if (!callback) return result
      void result.then((value) => callback(null, value), (error: unknown) => callback(error))
      return undefined
    }
    const value: unknown = Reflect.get(target, property)
    return typeof value === 'function' ? value.bind(target) : value
  },
})

/** The named service boundary is refreshed before submission and before returning private output. */
export const bindServiceToWorkerClaims = <T extends object>(
  service: T,
  options: {
    lifecycleMethods?: readonly string[]; network?: boolean;
    networkMethods?: readonly string[]; streamMethods?: readonly string[]
  } = {},
): T => new Proxy(service, {
  get: (target, property) => {
    const value: unknown = Reflect.get(target, property)
    if (typeof value !== 'function') return value
    if (typeof property !== 'string') throw new TeamScopeError('Unknown worker service operation.')
    if (options.lifecycleMethods?.includes(property)) return value.bind(target)
    const network = options.network || options.networkMethods?.includes(property)
    if (options.streamMethods?.includes(property)) return async function* (...args: unknown[]) {
      if (network) assertOutsideWorkerTransaction()
      const iterator = await runWithFreshWorkerClaim(async () =>
        Reflect.apply(value, target, args) as AsyncIterator<unknown>)
      try {
        for (;;) {
          const next = await runWithFreshWorkerClaim(() => iterator.next())
          await runWithFreshWorkerClaim(async () => undefined)
          if (next.done) return
          yield next.value
        }
      } finally {
        if (iterator.return) await runWithFreshWorkerClaim(() => iterator.return!())
      }
    }
    return async (...args: unknown[]) => {
      if (network) assertOutsideWorkerTransaction()
      const result: unknown = await runWithFreshWorkerClaim(async () => Reflect.apply(value, target, args))
      return runWithFreshWorkerClaim(async () => result)
    }
  },
})
