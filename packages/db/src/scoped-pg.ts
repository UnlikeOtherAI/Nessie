import { AsyncLocalStorage } from 'node:async_hooks'

import { Pool, type ClientConfig, type PoolConfig, type PoolClient } from 'pg'

import {
  assertAdmittedTeamScope, requireAdmittedTeamScope, type AdmittedTeamScope, TeamScopeError, withPinnedTeamTransaction,
} from './team-data-scope.js'
import { installTransactionScope } from './transaction-scope-proof.js'
import { assertDatabaseServingQuery } from './serving-role-guard.js'

declare const pinnedPgClient: unique symbol
export type ScopedPgClient = Pick<PoolClient, 'query'> & { readonly [pinnedPgClient]: true }
type NativeUnit = { pool: Pool; scope: AdmittedTeamScope; client: ScopedPgClient; active: boolean }
const rawPools = new WeakMap<Pool, Pool>()
const units = new AsyncLocalStorage<NativeUnit>()
const startups = new WeakMap<Pool, Promise<void>>()

const refuseClientSubmission = (input: unknown): void => {
  if (input && typeof input === 'object' && 'submit' in input) {
    throw new TeamScopeError('Native query streams cannot expose a pinned connection.')
  }
}

const normalizeIntegrityError = (error: unknown): never => {
  if (error && typeof error === 'object' && 'code' in error
    && ['23503', '23505', '23514', '42501'].includes(String(error.code))) {
    const refusal = new Error('The scoped database operation was refused.') as Error & { code: string }
    refusal.code = String(error.code)
    throw refusal
  }
  throw error
}

export const withScopedPgTransaction = async <T>(
  pool: Pool, scope: AdmittedTeamScope, body: (client: ScopedPgClient) => Promise<T>,
): Promise<T> => {
  assertAdmittedTeamScope(scope)
  if (requireAdmittedTeamScope() !== scope) throw new TeamScopeError('A native transaction cannot replace admission.')
  const inherited = units.getStore()
  if (inherited) {
    if (inherited.pool !== pool || inherited.scope !== scope || !inherited.active) {
      throw new TeamScopeError('A native transaction cannot change pool or admission.')
    }
    return body(inherited.client)
  }
  const raw = rawPools.get(pool)
  if (!raw) throw new Error('A serving native pool must be created by the scoped factory.')
  let startup = startups.get(pool)
  if (!startup) {
    startup = assertDatabaseServingQuery(async (sql, values) =>
      (await raw.query(sql, values ? [...values] : undefined)).rows)
    startups.set(pool, startup)
  }
  await startup
  const connection = await raw.connect()
  let unit: NativeUnit | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let discard = false
  try {
    await connection.query('BEGIN ISOLATION LEVEL READ COMMITTED')
    await installTransactionScope(async (sql, values) =>
      (await connection.query(sql, values ? [...values] : undefined)).rows, scope)
    const scoped = Object.freeze({
      query: ((...args: unknown[]) => {
        refuseClientSubmission(args[0])
        if (!unit?.active) throw new TeamScopeError('The native transaction has ended.')
        if (requireAdmittedTeamScope() !== scope) throw new TeamScopeError('A pinned native query cannot change admission.')
        assertAdmittedTeamScope(scope)
        return Reflect.apply(connection.query, connection, args)
      }) as PoolClient['query'],
    }) as ScopedPgClient
    unit = { pool, scope, client: scoped, active: true }
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        if (unit) unit.active = false
        discard = true
        reject(new Error('The scoped native transaction exceeded ten seconds.'))
      }, 10_000)
    })
    const result = await Promise.race([withPinnedTeamTransaction(() => units.run(unit!, () => body(scoped))), timeout])
    assertAdmittedTeamScope(scope)
    if (requireAdmittedTeamScope() !== scope) throw new TeamScopeError('A native callback changed its admission.')
    await connection.query('SELECT security.require_team_scope()')
    await connection.query('COMMIT')
    return result
  } catch (error) {
    try { await connection.query('ROLLBACK') } catch { discard = true }
    return normalizeIntegrityError(error)
  } finally {
    if (unit) unit.active = false
    if (timer) clearTimeout(timer)
    connection.release(discard)
  }
}

/** Closed public shape: no raw pool properties, connect/acquire events, or client escape. */
export const createScopedPgPool = (
  config: string | ClientConfig, options: Pick<PoolConfig, 'max' | 'min'> = {},
): Pool => {
  const raw = new Pool(typeof config === 'string' ? { connectionString: config, ...options } : { ...config, ...options })
  raw.on('error', () => { /* The caller can subscribe to redacted pool errors. */ })
  const serving = {
    query: ((...input: unknown[]) => {
      refuseClientSubmission(input[0])
      const args = [...input]
      const last = args.at(-1)
      const callback = typeof last === 'function' ? args.pop() as (err: unknown, result?: unknown) => void : undefined
      const promise = Promise.resolve().then(async () => {
        const scope = requireAdmittedTeamScope()
        const unit = units.getStore()
        if (unit && unit.pool === serving as unknown as Pool && unit.scope === scope && unit.active) {
          return Reflect.apply(unit.client.query, unit.client, args)
        }
        return withScopedPgTransaction(serving as unknown as Pool, scope, async (client) =>
          Reflect.apply(client.query, client, args))
      })
      if (callback) {
        void promise.then((result) => callback(null, result), (error: unknown) => callback(error))
        return undefined
      }
      return promise
    }) as Pool['query'],
    connect: () => { throw new TeamScopeError('Use withScopedPgTransaction; serving connect is unavailable.') },
    end: () => raw.end(),
    on: (event: string, listener: (...args: unknown[]) => void) => {
      if (event !== 'error') throw new Error('Native connection events are private.')
      raw.on('error', () => listener(new Error('The database connection was interrupted.')))
      return serving
    },
    get totalCount() { return raw.totalCount },
    get idleCount() { return raw.idleCount },
    get waitingCount() { return raw.waitingCount },
  }
  rawPools.set(serving as unknown as Pool, raw)
  return serving as unknown as Pool
}
