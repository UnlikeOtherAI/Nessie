import type { CommsCrmAuthority, PrismaClient } from '@prisma/client'
import {
  CRM_BULK_FAILURES_SHOWN, CRM_BULK_UPSERT_MAX_BYTES, CrmBulkResultSchema, CrmBulkUpsertResultSchema,
  TeamIdSchema, type AuthorizedActionContext, type CrmBulkResult, type CrmBulkUpsert, type CrmBulkUpsertResult,
  type CrmField,
} from '@nessie/schemas'
import { CustomerProviderError } from '@nessie/team-admin'
import { z } from 'zod'

import { emitAuditEvent } from '../../audit.js'
import { customerViewer, type DeepCrmConnection } from '../customer-provider-resolution.js'
import { readProfileMapping } from './access.js'
import type { CrmAuthorityProvider } from './authority-provider.js'
import { deepCrmBulkTask } from './deepcrm.js'
import { deepCrmPayload } from './deepcrm-transport.js'
import { validateProfileValues } from './profile-values.js'
import { CrmRecordError, validateCrmValues, type CrmProviderSchema, type CrmRecordProvider } from './provider.js'
import { resolveCrmTaskCall } from './resolution.js'
import type { CrmScope } from './service.js'

type Schema = CrmProviderSchema & { authorityVersion: string }

/** What the record service lends its bulk writes: the same authority, revision and schema checks. */
export type CrmBulkDeps = {
  prisma: PrismaClient
  deepCrm: DeepCrmConnection
  resolveTaskCall?: typeof resolveCrmTaskCall
  authorityFor: (actor: AuthorizedActionContext, scope: CrmScope) => Promise<CommsCrmAuthority>
  locked: <T>(actor: AuthorizedActionContext, scope: CrmScope, version: string,
    action: (authority: CommsCrmAuthority) => Promise<T>) => Promise<T>
  schemaFor: (actor: AuthorizedActionContext, scope: CrmScope, authority: CommsCrmAuthority) => Promise<Schema>
  providerFor: (actor: AuthorizedActionContext, scope: CrmScope, authority: CommsCrmAuthority) =>
    Promise<CrmRecordProvider>
  authorityProviderFor: (actor: AuthorizedActionContext, authority: CommsCrmAuthority) =>
    Promise<CrmAuthorityProvider>
}

const rowRefused = (index: number, code: string, status = 400) =>
  new CrmRecordError(status, code, undefined, index)

/** The match field must identify one record: unique, writable and single-valued in the live schema. */
const matchFieldOf = (schema: Schema, key: string): CrmField => {
  const field = schema.fields.find((candidate) => candidate.key === key)
  if (!field || field.readOnly || field.multiple || field.config?.nativeUnique !== true)
    throw new CrmRecordError(400, 'CRM_MATCH_FIELD_INVALID')
  return field
}

const NativeResult = z.object({
  created: z.number().int().nonnegative(),
  updated: z.number().int().nonnegative(),
  failed: z.array(z.object({ index: z.number().int().nonnegative(), code: z.string(), message: z.string() })),
}).passthrough()

const presentResult = (raw: unknown): CrmBulkResult => {
  const result = NativeResult.parse(raw)
  return CrmBulkResultSchema.parse({ created: result.created, updated: result.updated,
    failedCount: result.failed.length,
    failed: result.failed.slice(0, CRM_BULK_FAILURES_SHOWN).map(({ index, code, message }) =>
      ({ index, code, message })) })
}

const taskRefusal = (error: unknown): never => {
  if (error instanceof CustomerProviderError && error.upstreamCode === 'NOT_FOUND')
    throw new CrmRecordError(404, 'CRM_TASK_NOT_FOUND')
  throw error
}

/**
 * Many CRM rows in one write (docs/standards/clients-crm-records.md → "Bulk upsert"). A person
 * queues DeepCRM's own `crm_records_bulk_assert` under one authority/schema revision, as one
 * record write would, and reads its Task back. Every row is checked against the live schema
 * before anything is sent; DeepCRM's native policy then decides each row and reports it.
 */
export const createCrmBulkRecords = (deps: CrmBulkDeps) => ({
  async bulkUpsert(actor: AuthorizedActionContext, scope: CrmScope, input: CrmBulkUpsert):
  Promise<CrmBulkUpsertResult> {
    if (actor.actor.actorType !== 'user') throw new CrmRecordError(403, 'CRM_UNAUTHORIZED')
    if (scope.provider !== 'deepcrm') throw new CrmRecordError(409, 'CRM_BULK_UNSUPPORTED')
    if (Buffer.byteLength(JSON.stringify(input.rows)) > CRM_BULK_UPSERT_MAX_BYTES)
      throw new CrmRecordError(400, 'CRM_BULK_TOO_LARGE')
    return deps.locked(actor, scope, input.authorityVersion, async (authority) => {
      if (authority.provider !== 'deepcrm') throw new CrmRecordError(409, 'CRM_BULK_UNSUPPORTED')
      const schema = await deps.schemaFor(actor, scope, authority)
      if (schema.schemaVersion !== input.schemaVersion) throw new CrmRecordError(409, 'CRM_SCHEMA_CHANGED')
      matchFieldOf(schema, input.matchField)
      const mapping = readProfileMapping(authority)
      const profiles = authority.profileModel ? await deps.authorityProviderFor(actor, authority) : null
      const keys = new Set<string>()
      for (const [index, values] of input.rows.entries()) {
        const match = values[input.matchField]
        if (match === undefined || match === null || match === '') throw rowRefused(index, 'CRM_MATCH_VALUE_REQUIRED')
        for (const key of Object.keys(values)) {
          keys.add(key)
          // A reference needs a visible-record check per value; link those records one at a time.
          if (schema.fields.find((field) => field.key === key)?.type === 'reference')
            throw rowRefused(index, 'CRM_BULK_REFERENCE_UNSUPPORTED')
        }
        try {
          validateCrmValues(schema, values)
          if (profiles) await validateProfileValues({ objectId: schema.objectId, values, mapping, provider: profiles })
        } catch (error) {
          if (error instanceof CrmRecordError) throw rowRefused(index, error.code, error.status)
          throw error
        }
      }
      const provider = await deps.providerFor(actor, scope, authority)
      if (!provider.bulkUpsert) throw new CrmRecordError(409, 'CRM_BULK_UNSUPPORTED')
      const task = await provider.bulkUpsert({ matchField: input.matchField, rows: input.rows,
        idempotencyKey: input.idempotencyKey, ...(input.reason ? { reason: input.reason } : {}) })
      // One revision step for the whole upsert, as one record write takes; summary caches key on it.
      await deps.prisma.commsCrmAuthority.update({ where: { id: authority.id },
        data: { updatedAt: new Date(Math.max(Date.now(), authority.updatedAt.getTime() + 1)) } })
      await emitAuditEvent(deps.prisma, {
        actorContext: { ...actor, tenant: { ...actor.tenant, teamId: TeamIdSchema.parse(scope.teamId) } },
        action: 'comms.crm.records_bulk_upserted',
        resourceType: 'crm_record',
        resourceId: task.taskId,
        outcome: 'success',
        metadata: { teamId: scope.teamId, kind: scope.kind, provider: scope.provider, objectId: schema.objectId,
          rows: input.rows.length, matchField: input.matchField, fieldKeys: [...keys].sort(),
          ...(actor.actionContext.agentId ? { agentId: actor.actionContext.agentId } : {}) },
      })
      return CrmBulkUpsertResultSchema.parse({ task, result: null })
    })
  },

  /** The Task's state, and its per-row outcome once DeepCRM has finished it. */
  async bulkTask(actor: AuthorizedActionContext, scope: CrmScope, taskId: string): Promise<CrmBulkUpsertResult> {
    if (actor.actor.actorType !== 'user') throw new CrmRecordError(403, 'CRM_UNAUTHORIZED')
    if (scope.provider !== 'deepcrm') throw new CrmRecordError(409, 'CRM_BULK_UNSUPPORTED')
    const authority = await deps.authorityFor(actor, scope)
    const calls = (deps.resolveTaskCall ?? resolveCrmTaskCall)({ authority,
      viewer: customerViewer(actor, actor.actionContext.requestId), deepCrm: deps.deepCrm })
    const task = deepCrmBulkTask(await calls.get(taskId).catch(taskRefusal))
    if (task.taskId !== taskId) throw new CrmRecordError(502, 'CRM_INVALID_RESPONSE')
    if (task.status !== 'completed') return CrmBulkUpsertResultSchema.parse({ task, result: null })
    const finished = await calls.result(taskId).catch(taskRefusal)
    return CrmBulkUpsertResultSchema.parse({ task, result: presentResult(deepCrmPayload(finished)) })
  },
})
