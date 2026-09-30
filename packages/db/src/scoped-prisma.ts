import { AsyncLocalStorage } from 'node:async_hooks'

import { Prisma, PrismaClient } from '@prisma/client'

import { assertDatabaseServingRole } from './serving-role-guard.js'
import { tenantModels } from './tenant-models.js'
import {
  assertAdmittedTeamScope, requireAdmittedTeamScope, TeamScopeError, withPinnedTeamTransaction,
  type AdmittedTeamScope,
} from './team-data-scope.js'
import { installTransactionScope } from './transaction-scope-proof.js'
import { upsertInScopedTransaction } from './scoped-upsert.js'

export type DbClientOptions = { connectionLimit?: number; log?: Prisma.LogLevel[] }
type Unit = { scope: AdmittedTeamScope; client: Prisma.TransactionClient; active: boolean; explicit: boolean }
const transactions = new AsyncLocalStorage<Unit>()
let raw: PrismaClient | undefined
let serving: PrismaClient | undefined
let startup: Promise<void> | undefined

/** An effect permit must share the caller's explicit, original content transaction. */
export const assertExplicitAdmittedTeamTransaction = (): void => {
  const scope = requireAdmittedTeamScope()
  const unit = transactions.getStore()
  if (!unit?.active || !unit.explicit || unit.scope !== scope) {
    throw new TeamScopeError('An explicit original admitted content transaction is required.')
  }
}

const normalizeIntegrityError = (error: unknown): never => {
  if (error instanceof Prisma.PrismaClientUnknownRequestError) {
    throw new Prisma.PrismaClientKnownRequestError('The scoped database operation was refused.', {
      code: 'P2004', clientVersion: error.clientVersion,
    })
  }
  if (error instanceof Prisma.PrismaClientKnownRequestError
    && ['P2002', 'P2003', 'P2004', 'P2010'].includes(error.code)) {
    throw new Prisma.PrismaClientKnownRequestError('The scoped database operation was refused.', {
      code: error.code, clientVersion: error.clientVersion,
    })
  }
  throw error
}

const refuseIsolation = (options?: { isolationLevel?: string; maxWait?: number; timeout?: number }): void => {
  if (options?.isolationLevel && options.isolationLevel !== 'ReadCommitted') {
    throw new TeamScopeError('Content transactions require READ COMMITTED.')
  }
  if (options?.timeout && options.timeout > 10_000) throw new TeamScopeError('Content transactions are bounded to ten seconds.')
}

const checkOwner = (model: string, args: unknown, scope: AdmittedTeamScope): void => {
  const rule = tenantModels[model]
  if (!rule?.teamField || !args || typeof args !== 'object') return
  const checkData = (value: unknown): void => {
    if (Array.isArray(value)) { value.forEach(checkData); return }
    if (!value || typeof value !== 'object') return
    const data = value as Record<string, unknown>
    for (const [field, expected] of [[rule.orgField, scope.organizationId], [rule.teamField, scope.teamId]]) {
      if (!field || data[field] === undefined) continue
      const actual = data[field]
      const scalar = actual && typeof actual === 'object' && 'set' in actual ? actual.set : actual
      if (scalar !== expected) throw new TeamScopeError('Supplied ownership does not match the admitted scope.')
    }
  }
  const input = args as Record<string, unknown>
  checkData(input.data); checkData(input.create); checkData(input.update)
  // Database BEFORE guards derive missing owners; they also cover nested/raw writes and immutable kind.
}

const scopedUnit = async <T>(
  scope: AdmittedTeamScope, body: (tx: Prisma.TransactionClient) => Promise<T>,
  options?: { isolationLevel?: string; maxWait?: number; timeout?: number },
  explicit = false,
): Promise<T> => {
  refuseIsolation(options)
  if (requireAdmittedTeamScope() !== scope) throw new TeamScopeError('A query cannot move between admissions.')
  const active = transactions.getStore()
  if (active) {
    if (!active.active || active.scope !== scope) throw new TeamScopeError('A transaction cannot change admission.')
    return body(active.client)
  }
  if (!raw) throw new Error('The serving Prisma client is unavailable.')
  await (startup ??= assertDatabaseServingRole(raw))
  return raw.$transaction(async (tx) => {
    await installTransactionScope((sql, values) => tx.$queryRawUnsafe<unknown[]>(sql, ...(values ?? [])), scope)
    const unit: Unit = { scope, client: tx, active: true, explicit }
    try {
      return await withPinnedTeamTransaction(async () => {
        const result = await transactions.run(unit, () => body(tx))
        assertAdmittedTeamScope(scope)
        if (requireAdmittedTeamScope() !== scope) throw new TeamScopeError('A callback changed its admission.')
        await tx.$queryRawUnsafe('SELECT security.require_team_scope()')
        return result
      })
    } finally { unit.active = false }
  }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted, maxWait: options?.maxWait ?? 5_000,
    timeout: Math.min(options?.timeout ?? 10_000, 10_000) }).catch(normalizeIntegrityError)
}

const lazy = <T>(scope: AdmittedTeamScope, operation: () => Promise<T>): Prisma.PrismaPromise<T> => {
  let execution: Promise<T> | undefined
  const createdUnit = transactions.getStore()
  const execute = (): Promise<T> => {
    if (requireAdmittedTeamScope() !== scope) throw new TeamScopeError('A lazy query belongs to its original admission.')
    if (createdUnit && (!createdUnit.active || transactions.getStore() !== createdUnit)) {
      throw new TeamScopeError('A transaction query cannot escape its originating transaction.')
    }
    return execution ??= operation()
  }
  return {
    [Symbol.toStringTag]: 'PrismaPromise',
    then: (onfulfilled, onrejected) => Promise.resolve().then(execute).then(onfulfilled, onrejected),
    catch: (onrejected) => Promise.resolve().then(execute).catch(onrejected),
    finally: (onfinally) => Promise.resolve().then(execute).finally(onfinally),
  }
}

const facade = (): PrismaClient => new Proxy({} as PrismaClient, {
  get: (_target, property) => {
    if (property === '$transaction') return async (
      callback: unknown, options?: { isolationLevel?: string; maxWait?: number; timeout?: number },
    ) => {
      if (typeof callback !== 'function') throw new TeamScopeError('Use a callback transaction; batch promises are unavailable.')
      const scope = requireAdmittedTeamScope()
      return scopedUnit(scope, async () => callback(facade()), options, true)
    }
    if (property === '$connect') return async () => {
      if (!raw) throw new Error('Prisma is unavailable.')
      await (startup ??= assertDatabaseServingRole(raw))
    }
    if (property === '$disconnect') return disconnectPrismaClient
    if (typeof property !== 'string' || property === '$extends' || property.startsWith('_')) {
      throw new TeamScopeError('The raw Prisma client is private.')
    }
    if (['$queryRaw', '$queryRawUnsafe', '$executeRaw', '$executeRawUnsafe'].includes(property)) {
      return (...args: unknown[]) => {
        const scope = requireAdmittedTeamScope()
        return lazy(scope, () => scopedUnit(scope, async (tx) => Reflect.apply(
          Reflect.get(tx, property) as (...input: unknown[]) => Promise<unknown>, tx, args,
        )))
      }
    }
    const model = Object.keys(tenantModels).find((name) => name[0]!.toLowerCase() + name.slice(1) === property)
    if (!model) throw new TeamScopeError('The requested serving delegate is unavailable.')
    return new Proxy({}, {
      get: (_delegate, method) => {
        if (typeof method !== 'string') throw new TeamScopeError()
        return (...args: unknown[]) => {
          const scope = requireAdmittedTeamScope()
          checkOwner(model, args[0], scope)
          return lazy(scope, () => scopedUnit(scope, async (tx) => {
            const delegate = Reflect.get(tx, property) as object
            if (method === 'upsert' && tenantModels[model]?.teamField) {
              return upsertInScopedTransaction(tx, delegate, args[0], scope)
            }
            const operation = Reflect.get(delegate, method) as (...input: unknown[]) => Promise<unknown>
            if (typeof operation !== 'function') throw new TeamScopeError('Unknown delegate operation.')
            return Reflect.apply(operation, delegate, args)
          }))
        }
      },
    })
  },
})

export const getPrismaClient = (options: DbClientOptions = {}): PrismaClient => {
  if (serving) return serving
  const configured = process.env.DATABASE_URL
  if (!configured) throw new Error('DATABASE_URL must contain the restricted serving credential.')
  const url = new URL(configured)
  if (options.connectionLimit) url.searchParams.set('connection_limit', String(options.connectionLimit))
  // Prisma's direct error/query logs can contain constraint details from hidden rows or scope assertions.
  raw = new PrismaClient({ log: [], datasources: { db: { url: url.toString() } } })
  serving = facade()
  return serving
}

export const disconnectPrismaClient = async (): Promise<void> => {
  const old = raw
  raw = undefined; serving = undefined; startup = undefined
  await old?.$disconnect()
}
