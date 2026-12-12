import { type EncryptionKeyRingInput } from '@nessie/runtime'
import { ClientRecordReferenceSchema, type AuthorizedActionContext,
  type CrmMutationResult, type CrmObject } from '@nessie/schemas'
import type { CommsCrmAuthority, PrismaClient } from '@prisma/client'
import { withCustomerAuthorityLock } from '@nessie/team-admin'
import { CrmRecordError, validateCrmValues, type CrmRecordProvider, type CrmProviderMutation } from './provider.js'
import type { CrmAuthorityProvider } from './authority-provider.js'
import type { CrmScope } from './service.js'
import { readProfileMapping } from './access.js'
import { validateProfileValues } from './profile-values.js'
import { OPERATION_RECEIPT_SCOPE } from '@nessie/db'
import { crmCreateAuthorityHash, toCrmCreateAttemptRecord } from './create-attempt.js'
import { readCrmConfirmation, type CrmConfirmation, type CrmFinishInput } from './confirmation-state.js'
type Deps = {
  prisma: PrismaClient; encryptionKeyRing: EncryptionKeyRingInput
  authorityFor: (actor: AuthorizedActionContext, scope: CrmScope) => Promise<CommsCrmAuthority>
  locked: <T>(actor: AuthorizedActionContext, scope: CrmScope, version: string,
    action: (authority: CommsCrmAuthority) => Promise<T>) => Promise<T>
  schemaFor: (actor: AuthorizedActionContext, scope: CrmScope, authority: CommsCrmAuthority) => Promise<CrmObject>
  providerFor: (actor: AuthorizedActionContext, scope: CrmScope,
    authority: CommsCrmAuthority) => Promise<CrmRecordProvider>
  authorityProviderFor: (actor: AuthorizedActionContext, authority: CommsCrmAuthority) => Promise<CrmAuthorityProvider>
  finish: (actor: AuthorizedActionContext, scope: CrmScope, authority: CommsCrmAuthority,
    input: CrmFinishInput, result: CrmProviderMutation) => Promise<CrmMutationResult>
}

/** A sealed exact human continuation keeps its native protocol; a known create tolerates only cache revision drift. */
export const createCrmConfirmation = (deps: Deps) => async (
  actor: AuthorizedActionContext, scope: CrmScope, continuation: string, heldAuthority?: CommsCrmAuthority,
): Promise<CrmMutationResult> => {
  let pending: CrmConfirmation
  try { pending = readCrmConfirmation(deps.encryptionKeyRing, continuation) }
  catch { throw new CrmRecordError(400, 'CRM_CONFIRMATION_INVALID') }
  if (actor.actor.actorType !== 'user' || pending.actorId !== actor.actor.actorId
    || pending.organizationId !== actor.tenant.organizationId
    || pending.subject !== actor.actionContext.uoaIdentity?.subject || pending.expires <= Date.now()
    || pending.scope.teamId !== scope.teamId || pending.scope.kind !== scope.kind
    || pending.scope.provider !== scope.provider || pending.scope.objectId !== scope.objectId)
    throw new CrmRecordError(403, 'CRM_CONFIRMATION_INVALID')
  const perform = async (authority: CommsCrmAuthority): Promise<CrmMutationResult> => {
    const schema = await deps.schemaFor(actor, scope, authority)
    if (schema.schemaVersion !== pending.schemaVersion) throw new CrmRecordError(409, 'CRM_SCHEMA_CHANGED')
    if (['define', 'edit', 'archive'].includes(pending.operation) && !schema.canConfigure)
      throw new CrmRecordError(403, 'CRM_SCHEMA_FORBIDDEN')
    const provider = await deps.providerFor(actor, scope, authority)
    if (pending.operation === 'delete' || pending.operation === 'restore') {
      const record = await provider.get(pending.recordId ?? '', { includeDeleted: true })
      if (pending.authorityHash !== crmCreateAuthorityHash(authority)
        || pending.canonicalObject?.id !== schema.objectId || pending.canonicalObject.type !== schema.objectType
        || pending.tool !== `crm_record_${pending.operation}` || pending.args.id !== pending.recordId
        || record.id !== pending.recordId || record.version !== pending.recordVersion
        || Boolean(record.deletedAt) !== (pending.operation === 'restore')
        || pending.operation === 'delete' && String(pending.args.expected_version) !== record.version)
        throw new CrmRecordError(409, 'CRM_RECORD_CHANGED')
    }
    if (pending.operation === 'update') {
      const record = await provider.get(pending.recordId ?? '')
      if (record.version !== String(pending.args.expected_version)) throw new CrmRecordError(409, 'CRM_RECORD_CHANGED')
      if (pending.fieldKeys.some(key => record.redactedKeys.includes(key)
        || schema.fields.find(field => field.key === key)?.readOnly !== false))
        throw new CrmRecordError(403, 'CRM_FIELD_NOT_WRITABLE')
    }
    if (pending.canonicalValues) {
      const current = pending.operation === 'update' ? await provider.get(pending.recordId!) : undefined
      validateCrmValues(schema, pending.canonicalValues, current)
      if (authority.profileModel) {
        const authorityProvider = await deps.authorityProviderFor(actor, authority)
        await validateProfileValues({ objectId: schema.objectId, record: current, values: pending.canonicalValues,
          mapping: readProfileMapping(authority), provider: authorityProvider })
      }
      for (const field of schema.fields.filter(item => item.type === 'reference'
        && Object.hasOwn(pending.canonicalValues!, item.key))) {
        const authorityProvider = await deps.authorityProviderFor(actor, authority)
        const value = pending.canonicalValues[field.key]
        for (const raw of Array.isArray(value) ? value : value ? [value] : []) {
          const reference = ClientRecordReferenceSchema.parse(raw)
          const target = await (await authorityProvider.record(reference.objectId)).get(reference.recordId)
          if (target.id !== reference.recordId) throw new CrmRecordError(409, 'CRM_REFERENCE_CHANGED')
        }
      }
    }
    if (!provider.continue) throw new CrmRecordError(400, 'CRM_CONFIRMATION_INVALID')
    if (pending.createAttemptId) await deps.prisma.operationReceipt.updateMany({
      where: {
        id: pending.createAttemptId,
        scopeKind: OPERATION_RECEIPT_SCOPE.COMMS_CRM_CREATE_ATTEMPT,
        AND: [
          { payload: { path: ['actorId'], equals: actor.actor.actorId } },
          { payload: { path: ['authorityId'], equals: authority.id } },
        ],
      },
      data: { status: 'confirming' },
    })
    return deps.finish(actor, scope, authority, pending, await provider.continue(pending.tool, pending.args, {
      requestState: pending.requestState,
      inputResponses: { confirm: { action: 'accept', content: { confirmed: true } } },
    }))
  }
  if (!pending.createAttemptId) return deps.locked(actor, scope, pending.authorityVersion, perform)
  const continueKnownCreate = async (authority: CommsCrmAuthority): Promise<CrmMutationResult> => {
      const receiptRow = await deps.prisma.operationReceipt.findFirst({
        where: {
          id: pending.createAttemptId,
          scopeKind: OPERATION_RECEIPT_SCOPE.COMMS_CRM_CREATE_ATTEMPT,
          organizationId: actor.tenant.organizationId,
          AND: [
            { payload: { path: ['teamId'], equals: scope.teamId } },
            { payload: { path: ['actorId'], equals: actor.actor.actorId } },
          ],
        },
      })
      const receipt = receiptRow ? toCrmCreateAttemptRecord(receiptRow) : null
      const schema = await deps.schemaFor(actor, scope, authority)
      if (!receipt || receipt.subject !== pending.subject || receipt.authorityId !== authority.id
        || receipt.inputHash !== pending.createInputHash
        || receipt.authorityHash !== crmCreateAuthorityHash(authority) || receipt.objectId !== schema.objectId
        || receipt.schemaVersion !== pending.schemaVersion || schema.schemaVersion !== pending.schemaVersion
        || pending.operation !== 'create' || pending.tool !== 'crm_record_create'
        || pending.args.idempotency_key !== `nessie:crm:create:${receipt.id}`)
        throw new CrmRecordError(409, 'CRM_CONFIRMATION_INVALID')
      if (receipt.pendingToken && receipt.pendingToken !== continuation)
        throw new CrmRecordError(409, 'CRM_CONFIRMATION_INVALID')
      if (receipt.pendingTokenExpiresAt && receipt.pendingTokenExpiresAt.getTime() <= Date.now())
        throw new CrmRecordError(410, 'CRM_CONFIRMATION_EXPIRED')
      if (receipt.state === 'done' && receipt.recordId) {
        const record = await (await deps.providerFor(actor, scope, authority)).get(receipt.recordId)
        if (record.id !== receipt.recordId) throw new CrmRecordError(409, 'CRM_RECORD_CHANGED')
        return { state: 'done', recordId: record.id }
      }
      if (!['pending', 'confirming', 'awaiting_human'].includes(receipt.state))
        throw new CrmRecordError(409, 'CRM_CONFIRMATION_INVALID')
      return perform(authority)
  }
  // Only the service's exact-attempt path supplies an authority whose team lock it already holds.
  if (heldAuthority) return continueKnownCreate(heldAuthority)
  return withCustomerAuthorityLock(deps.prisma, { organizationId: actor.tenant.organizationId, teamId: scope.teamId },
    async () => continueKnownCreate(await deps.authorityFor(actor, scope)), { timeout: 65000 })
}
