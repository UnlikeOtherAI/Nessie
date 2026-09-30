import type { Pool } from 'pg'
import { TeamScopeError } from '@nessie/db'

import { assertOutsideWorkerTransaction, captureWorkerClaimGuard, runWithFreshWorkerClaim } from './claim-context.js'
import { bindIteratorToWorkerClaim } from './claim-stream.js'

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

/** Job-created service bundles retain their original frame, including saved nested method references. */
export const retainServiceInWorkerClaim = <T extends object>(service: T): T => {
  const assertOriginal = captureWorkerClaimGuard()
  const retained = new WeakMap<object, object>()
  const wrap = <U extends object>(target: U): U => {
    const previous = retained.get(target)
    if (previous) return previous as U
    const proxy = new Proxy(target, { get: (owner, property) => {
      assertOriginal()
      const value: unknown = Reflect.get(owner, property)
      if (typeof value === 'function') return (...args: unknown[]) => {
        assertOriginal()
        return Reflect.apply(value, owner, args)
      }
      return value && typeof value === 'object' ? wrap(value) : value
    } })
    retained.set(target, proxy)
    return proxy
  }
  return wrap(service)
}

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
    if (options.streamMethods?.includes(property)) return (...args: unknown[]) => {
      if (network) assertOutsideWorkerTransaction()
      return bindIteratorToWorkerClaim(async () => Reflect.apply(value, target, args) as AsyncIterator<unknown>)
    }
    return async (...args: unknown[]) => {
      if (network) assertOutsideWorkerTransaction()
      const result: unknown = await runWithFreshWorkerClaim(async () => Reflect.apply(value, target, args))
      return runWithFreshWorkerClaim(async () => result)
    }
  },
})
