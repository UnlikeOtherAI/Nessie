import { AsyncLocalStorage } from 'node:async_hooks'

import { randomUUID } from 'node:crypto'

import { Prisma, PrismaClient } from '@prisma/client'

import { assertDatabaseServingRole } from './serving-role-guard.js'
import { tenantModels } from './tenant-models.js'
import {
  assertAdmittedTeamScope, requireAdmittedTeamScope, TeamScopeError, withPinnedTeamTransaction,
  type AdmittedTeamScope,
} from './team-data-scope.js'
import { installTransactionScope, signPinnedTransactionFrame } from './transaction-scope-proof.js'
import { upsertInScopedTransaction } from './scoped-upsert.js'
import { assertAuthControlAdmission, type AdmittedAuthControl } from './auth-control-admission.js'
import type { NotificationEndpointInput, NotificationIntentInput } from './notification-intent-contract.js'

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

/** No client, SQL, signer or transaction handle crosses this fixed notification boundary. */
const originalNotificationCommand = async (
  cap: AdmittedAuthControl,
  operation: 'auth_prepare_notification_intents' | 'auth_bind_notification_endpoint' | 'auth_retire_notification_endpoint'
    | 'auth_materialize_notification_intent',
  input: NotificationIntentInput | NotificationEndpointInput
    | Readonly<{ receiptKind: 'uoa' | 'local'; receiptId: string; receiptFence: string }>,
): Promise<unknown> => {
  assertExplicitAdmittedTeamTransaction()
  assertAuthControlAdmission(cap)
  const unit = transactions.getStore()!
  const scope = unit.scope
  const kind = scope.authorityKind === 'human_session' ? 'interactive_session'
    : scope.authorityKind === 'job_claim' ? 'job_receipt'
      : scope.authorityKind === 'sweep_claim' ? 'sweep_receipt' : 'credential_authority'
  if (cap.kind !== kind || cap.principalId !== scope.principalId || cap.subjectVersion !== scope.subjectVersion
    || cap.organizationId !== scope.organizationId || cap.teamId !== scope.teamId
    || cap.authorityRef !== scope.authorityRef || cap.authorityFence !== scope.authorityFence
    || cap.externalOrganizationId !== scope.externalOrganizationId || cap.externalTeamId !== scope.externalTeamId) {
    throw new TeamScopeError('The notification command requires this exact original author.')
  }
  const serialized = JSON.stringify(input)
  if (!serialized || Buffer.byteLength(serialized) > 16_384) throw new TeamScopeError()
  const digest = (await unit.client.$queryRaw<Array<{ digest: string }>>`
    SELECT encode(public.digest(${serialized}::jsonb::text,'sha256'),'hex') AS digest
  `)[0]?.digest
  if (!digest) throw new TeamScopeError()
  const wire = await signPinnedTransactionFrame(async (sql, values) =>
    await unit.client.$queryRawUnsafe<unknown[]>(sql, ...(values ?? [])), (facts, keyId, audience) => {
    assertExplicitAdmittedTeamTransaction()
    assertAuthControlAdmission(cap)
    const now = Date.now()
    return ['1', 'nessie.auth-control.transaction.v1', audience, facts.database, facts.database_oid,
      facts.backend_pid, facts.full_xid, operation, digest, cap.kind, cap.principalId ?? '', cap.subjectVersion ?? '',
      cap.organizationId ?? '', cap.teamId ?? '', cap.authorityRef ?? '', cap.authorityFence ?? '',
      cap.externalOrganizationId ?? '', cap.externalTeamId ?? '', cap.uoaSubject ?? '', cap.uoaTokenVersion ?? '',
      cap.uoaOrganizationRole ?? '', cap.issuerId, cap.evidenceDigest, String(now),
      String(Math.min(cap.expiresAt, scope.expiresAt, now + 30_000)), randomUUID(), keyId]
  })
  const closed = JSON.stringify({ ...JSON.parse(serialized) as Record<string, unknown>, _controlAssertion: wire })
  const rows = operation === 'auth_prepare_notification_intents'
    ? await unit.client.$queryRaw<Array<{ value: unknown }>>`
      SELECT security.prepare_original_notification_intents(${closed}::jsonb) AS value
    `
    : operation === 'auth_bind_notification_endpoint' ? await unit.client.$queryRaw<Array<{ value: unknown }>>`
      SELECT security.bind_original_notification_endpoint(${closed}::jsonb) AS value
    `
      : operation === 'auth_retire_notification_endpoint' ? await unit.client.$queryRaw<Array<{ value: unknown }>>`
        SELECT security.retire_original_notification_endpoint(${closed}::jsonb) AS value
      `
        : await unit.client.$queryRaw<Array<{ value: unknown }>>`
          SELECT security.materialize_original_notification_intent(${closed}::jsonb) AS value
        `
  assertExplicitAdmittedTeamTransaction()
  assertAuthControlAdmission(cap)
  if (rows.length !== 1) throw new TeamScopeError()
  return rows[0]!.value
}

/** Author product writes and prepared metadata share the actual occupied native transaction. */
export const prepareNotificationIntentsInTransaction = (cap: AdmittedAuthControl, input: NotificationIntentInput) =>
  originalNotificationCommand(cap, 'auth_prepare_notification_intents', input)

/** Registration follows the actual successful endpoint write in its original human transaction. */
export const bindNotificationEndpointInTransaction = (cap: AdmittedAuthControl, input: NotificationEndpointInput) =>
  originalNotificationCommand(cap, 'auth_bind_notification_endpoint', input)

/** Fixed own retirement retains stale-registration protection without exporting a counter. */
export const retireNotificationEndpointInTransaction = (cap: AdmittedAuthControl, input: NotificationEndpointInput) =>
  originalNotificationCommand(cap, 'auth_retire_notification_endpoint', input)

/** Internal receipt data never substitutes for the actual occupied recipient or native claim. */
export const materializeNotificationIntentInTransaction = (
  cap: AdmittedAuthControl, input: Readonly<{ receiptKind: 'uoa' | 'local'; receiptId: string; receiptFence: string }>,
) => originalNotificationCommand(cap, 'auth_materialize_notification_intent', input)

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
    timeout: Math.min(options?.timeout ?? 10_000, 10_000) }).catch((error: unknown) => {
    if (process.env.NESSIE_CANONICAL_CORE_DIAGNOSTIC === '1') {
      let current: unknown = error
      let sqlState: string | undefined
      for (let depth = 0; depth < 3 && current && typeof current === 'object'; depth += 1) {
        const record = current as Record<string, unknown>
        for (const candidate of [record.code, (record.meta as Record<string, unknown> | undefined)?.code]) {
          if (typeof candidate === 'string' && /^[0-9]{2}[0-9A-Z]{3}$/.test(candidate)) sqlState = candidate
        }
        const detail = typeof record.message === 'string' ? record.message : ''
        const match = /(?:SQLSTATE|Code):\s*['"]?([0-9]{2}[0-9A-Z]{3})/i.exec(detail)
        if (match) sqlState = match[1]
        current = record.cause
      }
      console.error('[canonical-core-diagnostic] operation=prisma.transaction sqlstate=' + (sqlState ?? 'unknown'))
    }
    return normalizeIntegrityError(error)
  })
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
