import type { PrismaClient, CommsCrmAuthority } from '@prisma/client'
import type { SecretResolver } from '@nessie/mcp-manage'
import { sealSecret, type EncryptionKeyRingInput } from '@nessie/runtime'
import type {
  AuthorizedActionContext,
  CrmRecordKind,
  CrmFieldDefinition,
  CrmMutationResult,
  AuditAction,
  ClientProfileRole,
} from '@nessie/schemas'
import { TeamIdSchema, isLifecycleField } from '@nessie/schemas'
import { MAX_LIFECYCLE_STAGES } from '@nessie/team-admin'
import { emitAuditEvent } from '../../audit.js'
import { canConfigureTeamCrm } from '../../deepcrm-readiness.js'
import { listVisibleCustomerAuthorities } from '../customer-authority-access.js'
import { createCrmAuthorityAccess } from './access.js'
import { customerViewer, resolveCustomerProvider, type DeepCrmConnection } from
  '../customer-provider-resolution.js'
import { CrmRecordError, validateCrmValues, type CrmProviderMutation } from './provider.js'
import { resolveCrmRecordProvider } from './resolution.js'
import { resolveCrmAuthorityProvider } from './resolution.js'
import { readProfileMapping } from './access.js'
import { validateProfileValues } from './profile-values.js'
import { OPERATION_RECEIPT_SCOPE } from '@nessie/db'
import { createCrmCreateAttempts, crmCreateAttemptPayload, crmCreateAuthorityHash, toCrmCreateAttemptRecord, type CrmCreateDispatch } from './create-attempt.js'
import { fieldPresentationAfterMutation, openingHoursDefinitionMatches } from './field-presentation.js'
import { createCrmConfirmation } from './confirmation.js'
import { CRM_CONFIRMATION_PURPOSE, type CrmFinishInput } from './confirmation-state.js'
import { createCrmProfileProvisioning } from './profile-provisioning.js'
import { createCrmBulkRecords } from './bulk.js'
import type { resolveCrmTaskCall } from './resolution.js'

/** A delegated DeepCRM search may hide an existing row; its native unique
 * constraint must still reject a duplicate create across record ACLs. */
export const crmEmailHasGlobalUniqueness = (provider: 'deepcrm' | 'hubspot',
  field: { config?: Record<string, unknown> } | undefined): boolean =>
  provider === 'hubspot' || field?.config?.nativeUnique === true

export type CrmScope = {
  kind: CrmRecordKind
  provider: 'deepcrm' | 'hubspot'
  teamId: string
  objectId?: string
}
export type CrmWrite = {
  authorityVersion: string
  schemaVersion: string
} & (
  | {
      operation: 'create' | 'update'
      recordId?: string
      version?: string | null
      values: Record<string, unknown>
      idempotencyKey?: string
    }
  | { operation: 'delete'; recordId: string; version: string }
  | { operation: 'restore'; recordId: string; version: string }
  | { operation: 'define' | 'edit'; field: CrmFieldDefinition }
  | { operation: 'archive'; fieldKey: string }
)
const ACTIONS: Readonly<Record<CrmWrite['operation'], AuditAction>> = {
  create: 'comms.crm.record_created',
  update: 'comms.crm.record_updated',
  define: 'comms.crm.field_defined',
  edit: 'comms.crm.field_updated',
  archive: 'comms.crm.field_archived',
  delete: 'comms.crm.record_deleted',
  restore: 'comms.crm.record_restored',
}

/** No CRM fields persist here: only the selected authority's revision and value-free audit. */
export const createCrmRecordService = (deps: {
  prisma: PrismaClient
  secretResolver: SecretResolver
  deepCrm: DeepCrmConnection
  encryptionKeyRing: EncryptionKeyRingInput
  resolveAuthorityProvider?: typeof resolveCrmAuthorityProvider
  resolveProvider?: typeof resolveCrmRecordProvider
  resolveTaskCall?: typeof resolveCrmTaskCall
}) => {
  const { authorityFor, locked, providerFor: authorityProviderFor } = createCrmAuthorityAccess(deps)
  const providerFor = (actor: AuthorizedActionContext, scope: CrmScope, authority: CommsCrmAuthority) =>
    (deps.resolveProvider ?? resolveCrmRecordProvider)({
      kind: scope.kind,
      objectId: scope.objectId,
      authority,
      viewer: customerViewer(actor, actor.actionContext.requestId),
      secretResolver: deps.secretResolver,
      deepCrm: deps.deepCrm,
    })
  const schemaFor = async (actor: AuthorizedActionContext, scope: CrmScope, authority: CommsCrmAuthority) => {
    const schema = await (await providerFor(actor, scope, authority)).schema()
    const styles = readProfileMapping(authority)?.optionStyles ?? []
    return {
      // The provider's object id wins: a standard-kind scope arrives without one
      // (often as an explicit `undefined`), and spreading it over the resolved
      // object left creates with no object id to record their attempt under.
      ...schema, ...scope, objectId: schema.objectId,
      authorityId: authority.id, authorityBinding: crmCreateAuthorityHash(authority),
      authorityVersion: authority.updatedAt.toISOString(),
      canConfigure: canConfigureTeamCrm(actor, authority.externalTeamId),
      fields: schema.fields.map((field) => ({ ...field, options: field.options.map((option) => {
        const style = styles.find((item) => item.objectId === schema.objectId
          && item.fieldKey === field.key && item.optionKey === option.value)
        return { ...option, ...(style?.icon ? { icon: style.icon } : {}),
          ...(style?.color ? { color: style.color } : {}) }
      }) })),
    }
  }
  const finish = async (
    actor: AuthorizedActionContext,
    scope: CrmScope,
    authority: CommsCrmAuthority,
    input: CrmFinishInput,
    result: CrmProviderMutation,
  ): Promise<CrmMutationResult> => {
    if (result.state === 'confirmation') {
      if (scope.provider !== 'deepcrm') throw new CrmRecordError(502, 'CRM_INVALID_RESPONSE')
      const expires = Date.now() + 14 * 60_000
      const continuation = sealSecret(
        deps.encryptionKeyRing,
        JSON.stringify({
          scope,
          organizationId: actor.tenant.organizationId,
          actorId: actor.actor.actorId,
          subject: actor.actionContext.uoaIdentity?.subject ?? '',
          expires,
          authorityVersion: authority.updatedAt.toISOString(),
          ...input,
          tool: result.tool,
          args: result.args,
          requestState: result.requestState,
          challengeMessage: result.message,
        }),
        CRM_CONFIRMATION_PURPOSE,
      )
      if (input.createAttemptId) {
        const existingRow = await deps.prisma.operationReceipt.findFirst({
          where: {
            id: input.createAttemptId,
            scopeKind: OPERATION_RECEIPT_SCOPE.COMMS_CRM_CREATE_ATTEMPT,
            organizationId: actor.tenant.organizationId,
            AND: [
              { payload: { path: ['teamId'], equals: scope.teamId } },
              { payload: { path: ['actorId'], equals: actor.actor.actorId } },
              { payload: { path: ['authorityId'], equals: authority.id } },
            ],
          },
        })
        if (!existingRow) throw new CrmRecordError(409, 'CRM_CONFIRMATION_INVALID')
        const nextRecord = {
          ...toCrmCreateAttemptRecord(existingRow),
          state: 'awaiting_human',
          pendingToken: continuation,
          pendingTokenExpiresAt: new Date(expires),
        }
        const saved = await deps.prisma.operationReceipt.updateMany({
          where: { id: input.createAttemptId, scopeKind: OPERATION_RECEIPT_SCOPE.COMMS_CRM_CREATE_ATTEMPT },
          data: {
            status: 'awaiting_human',
            expiresAt: nextRecord.pendingTokenExpiresAt,
            payload: crmCreateAttemptPayload(nextRecord),
          },
        })
        if (saved.count !== 1) throw new CrmRecordError(409, 'CRM_CONFIRMATION_INVALID')
      }
      return { state: 'confirmation', message: result.message, continuation }
    }
    if (result.state === 'done') {
      const mapping = fieldPresentationAfterMutation(authority, scope.provider, input)
      if (mapping) {
        await deps.prisma.commsCrmAuthority.update({ where: { id: authority.id },
          data: { profileModel: mapping as import('@prisma/client').Prisma.InputJsonValue } })
      }
      // Every replica's contact summary cache keys include this revision.
      await deps.prisma.commsCrmAuthority.update({
        where: { id: authority.id },
        data: { updatedAt: new Date(Math.max(Date.now(), authority.updatedAt.getTime() + 1)) },
      })
      await emitAuditEvent(deps.prisma, {
        actorContext: { ...actor, tenant: { ...actor.tenant, teamId: TeamIdSchema.parse(scope.teamId) } },
        action: ACTIONS[input.operation],
        resourceType: 'crm_record',
        resourceId: result.recordId ?? input.recordId,
        outcome: 'success',
        metadata: {
          teamId: scope.teamId,
          kind: scope.kind,
          provider: scope.provider,
          fieldKeys: input.fieldKeys,
          ...(actor.actionContext.agentId ? { agentId: actor.actionContext.agentId } : {}),
        },
      })
      if (input.createAttemptId && result.recordId) {
        const existingRow = await deps.prisma.operationReceipt.findFirst({
          where: {
            id: input.createAttemptId,
            scopeKind: OPERATION_RECEIPT_SCOPE.COMMS_CRM_CREATE_ATTEMPT,
            organizationId: actor.tenant.organizationId,
            AND: [
              { payload: { path: ['teamId'], equals: scope.teamId } },
              { payload: { path: ['actorId'], equals: actor.actor.actorId } },
              { payload: { path: ['authorityId'], equals: authority.id } },
            ],
          },
        })
        if (existingRow) {
          const nextRecord = {
            ...toCrmCreateAttemptRecord(existingRow),
            state: 'done',
            recordId: result.recordId,
            finishedAt: new Date(),
            pendingToken: null,
            pendingTokenExpiresAt: null,
          }
          await deps.prisma.operationReceipt.updateMany({
            where: { id: input.createAttemptId, scopeKind: OPERATION_RECEIPT_SCOPE.COMMS_CRM_CREATE_ATTEMPT },
            data: {
              status: 'done',
              expiresAt: null,
              payload: crmCreateAttemptPayload(nextRecord),
            },
          })
        }
      }
    }
    return result
  }
  const confirm = createCrmConfirmation({ ...deps, authorityFor, locked, schemaFor, providerFor,
    authorityProviderFor, finish })
  const provisioning = createCrmProfileProvisioning(deps)
  const bulk = createCrmBulkRecords({ ...deps, authorityFor, locked, schemaFor, providerFor, authorityProviderFor })
  return {
    ...bulk,
    /** Only the revisions a write needs, so a writer need not read the whole object schema again. */
    async revisions(actor: AuthorizedActionContext, scope: CrmScope) {
      const authority = await authorityFor(actor, scope)
      const schema = await schemaFor(actor, scope, authority)
      return { teamId: schema.teamId, provider: schema.provider, objectId: schema.objectId,
        objectType: schema.objectType, authorityId: schema.authorityId, authorityVersion: schema.authorityVersion,
        schemaVersion: schema.schemaVersion }
    },
    async findExactEmail(actor: AuthorizedActionContext, scope: CrmScope,
      email: string): Promise<string[]> {
      const authority = await authorityFor(actor, scope)
      const personObjectId = readProfileMapping(authority)?.objects.person
      if (!personObjectId || scope.kind !== 'contacts') {
        throw new CrmRecordError(409, 'CRM_EMAIL_LOOKUP_UNAVAILABLE')
      }
      const schema = await schemaFor(actor, { ...scope, objectId: personObjectId }, authority)
      const emailFields = schema.fields.filter((field) => field.type === 'email' && !field.readOnly)
      const searchedField = authority.provider === 'hubspot' ? 'email' : authority.emailAttribute
      if (schema.objectId !== personObjectId || !searchedField
        || emailFields.length !== 1 || emailFields[0]?.key !== searchedField
        || !crmEmailHasGlobalUniqueness(authority.provider, emailFields[0])
        || authority.provider === 'deepcrm' && schema.objectType !== authority.objectType
        || authority.provider === 'hubspot' && personObjectId !== '0-1') {
        throw new CrmRecordError(409, 'CRM_EMAIL_LOOKUP_UNAVAILABLE')
      }
      const provider = await resolveCustomerProvider({ authority,
        viewer: customerViewer(actor, actor.actionContext.requestId),
        secretResolver: deps.secretResolver, deepCrm: deps.deepCrm })
      const matches = await provider.findByIdentity({ email })
      return matches.map((record) => record.key.recordId)
    },
    async list(
      actor: AuthorizedActionContext,
      kind: CrmRecordKind,
      query: {
        teamId?: string
        objectId?: string
        recordState?: 'active' | 'deleted'
        role?: ClientProfileRole
        query?: string
        cursor?: string
        limit: number
      },
    ) {
      if (kind === 'objects' && !query.role && (!query.teamId || !query.objectId)) {
        throw new CrmRecordError(400, 'CRM_OBJECT_REQUIRED')
      }
      if (query.cursor && !query.teamId) throw new CrmRecordError(400, 'CRM_TEAM_REQUIRED')
      const authorities = (await listVisibleCustomerAuthorities(deps.prisma, actor)).filter(
        (authority) => !query.teamId || query.teamId === authority.teamId,
      )
      const records = []
      const scopes = []
      for (const visible of authorities) {
        let authority = visible
        // A standard record type the team's CRM lacks is added the first time its administrator reads it.
        if (query.role && !readProfileMapping(visible)?.objects[query.role]) {
          authority = await provisioning.ensure(actor, visible).catch(() => visible)
        }
        const scope = {
          kind,
          provider: authority.provider,
          teamId: authority.teamId,
          objectId: query.role ? readProfileMapping(authority)?.objects[query.role] : query.objectId,
        }
        try {
          if (query.role && !scope.objectId) throw new CrmRecordError(409, 'CRM_MODEL_UNCONFIGURED')
          const provider = await providerFor(actor, scope, authority)
          const schema = await provider.schema()
          const page = await provider.list(query)
          records.push(
            ...page.records.map((record) => ({
              ...record,
              teamId: scope.teamId,
              provider: scope.provider,
              objectId: schema.objectId,
              authorityId: authority.id,
              authorityVersion: authority.updatedAt.toISOString(),
            })),
          )
          scopes.push({ teamId: scope.teamId, status: 'ready', nextCursor: page.nextCursor })
        } catch (error) {
          const code = error instanceof CrmRecordError ? error.code : 'CRM_UNAVAILABLE'
          scopes.push({ teamId: scope.teamId, status: code, nextCursor: null })
        }
      }
      return { records, scopes, nextCursor: query.teamId ? (scopes[0]?.nextCursor ?? null) : null }
    },
    async schema(actor: AuthorizedActionContext, scope: CrmScope) {
      return schemaFor(actor, scope, await authorityFor(actor, scope))
    },
    async get(actor: AuthorizedActionContext, scope: CrmScope, recordId: string,
      options?: { includeDeleted?: boolean }) {
      const authority = await authorityFor(actor, scope)
      const schema = await schemaFor(actor, scope, authority)
      const record = await (await providerFor(actor, scope, authority)).get(recordId, options)
      return { schema, record }
    },
    async write(
      actor: AuthorizedActionContext,
      scope: CrmScope,
      input: CrmWrite,
      dispatch?: { effectId: string },
    ): Promise<CrmMutationResult> {
      const perform = async (authority: CommsCrmAuthority, createDispatch?: CrmCreateDispatch) => {
        const schema = await schemaFor(actor, scope, authority)
        if (schema.schemaVersion !== input.schemaVersion) throw new CrmRecordError(409, 'CRM_SCHEMA_CHANGED')
        const provider = await providerFor(actor, scope, authority)
        let result: CrmProviderMutation
        let keys: string[]
        if (input.operation === 'delete' || input.operation === 'restore') {
          if (actor.actor.actorType !== 'user' || scope.provider !== 'deepcrm')
            throw new CrmRecordError(403, 'CRM_UNAUTHORIZED')
          const current = await provider.get(input.recordId, { includeDeleted: true })
          if (current.id !== input.recordId || current.version !== input.version
            || Boolean(current.deletedAt) !== (input.operation === 'restore'))
            throw new CrmRecordError(409, 'CRM_RECORD_CHANGED')
          result = input.operation === 'delete' ? await provider.delete(input.recordId, input.version)
            : await provider.restore(input.recordId)
          keys = []
        } else if ('values' in input) {
          const current =
            input.operation === 'update' && input.recordId ? await provider.get(input.recordId) : undefined
          if (input.operation === 'update' && (!current || current.version !== input.version)) {
            throw new CrmRecordError(409, 'CRM_RECORD_CHANGED')
          }
          validateCrmValues(schema, input.values, current)
          if (authority.profileModel)
            await validateProfileValues({
              objectId: schema.objectId,
              record: current,
              values: input.values,
              mapping: readProfileMapping(authority),
              provider: await authorityProviderFor(actor, authority),
            })
          result =
            input.operation === 'create'
              ? await (async () => {
                createDispatch?.beforeDispatch()
                return provider.create(input.values, createDispatch?.key)
              })()
              : await provider.update(input.recordId!, input.values, input.version ?? null)
          keys = Object.keys(input.values)
        } else {
          if (!schema.canConfigure) throw new CrmRecordError(403, 'CRM_SCHEMA_FORBIDDEN')
          const fieldKey = input.operation === 'archive' ? input.fieldKey : input.field.key
          const existing = schema.fields.find((field) => field.key === fieldKey)
          if (input.operation === 'define') {
            if (existing && (scope.provider !== 'deepcrm' || !openingHoursDefinitionMatches(existing, input.field)))
              throw new CrmRecordError(409, 'CRM_FIELD_EXISTS')
            if (input.field.type === 'select' && input.field.options.length === 0)
              throw new CrmRecordError(400, 'CRM_FIELD_VALUE_INVALID')
            result = existing ? { state: 'done' } : await provider.defineField(input.field)
          } else {
            const lifecycleEdit = input.operation === 'edit' && existing?.type === 'select'
              && isLifecycleField(fieldKey) && existing.config?.optionsEditable !== false
            if (lifecycleEdit && input.operation === 'edit'
              && (!input.field.options.length || input.field.options.length > MAX_LIFECYCLE_STAGES
                || new Set(input.field.options.map((option) => option.value)).size !== input.field.options.length)) {
              throw new CrmRecordError(400, 'CRM_FIELD_VALUE_INVALID')
            }
            if (!existing || (!lifecycleEdit && (!existing.custom || !existing.archivable)))
              throw new CrmRecordError(403, 'CRM_FIELD_PROTECTED')
            if (input.operation === 'edit') {
              if (input.field.type !== existing.type || input.field.multiple !== existing.multiple) {
                throw new CrmRecordError(400, 'CRM_FIELD_IMMUTABLE')
              }
              result = await provider.updateField(
                input.field,
                JSON.stringify(input.field.options.map(({ value, label }) => ({ value, label })))
                  !== JSON.stringify(existing.options.map(({ value, label }) => ({ value, label }))),
              )
            } else result = await provider.archiveField(fieldKey)
          }
          keys = [fieldKey]
        }
        return finish(
          actor,
          scope,
          authority,
          {
            operation: input.operation,
            schemaVersion: schema.schemaVersion,
            fieldKeys: keys,
            ...((input.operation === 'delete' || input.operation === 'restore') ? {
              canonicalObject: { id: schema.objectId, type: schema.objectType },
              authorityHash: crmCreateAuthorityHash(authority), recordVersion: input.version } : {}),
            ...(createDispatch ? { createAttemptId: createDispatch.receiptId,
              createInputHash: createDispatch.inputHash } : {}),
            ...('values' in input
              ? { canonicalValues: input.values }
              : 'field' in input
                ? { canonicalField: input.field, canonicalObject: { id: schema.objectId, type: schema.objectType } }
                : {}),
            ...('recordId' in input && input.recordId ? { recordId: input.recordId } : {}),
          },
          result,
        )
      }
      return input.operation === 'create' && (input.idempotencyKey || dispatch?.effectId)
        ? createCrmCreateAttempts({ ...deps, authorityFor, schemaFor, providerFor,
          continueConfirmed: (person, target, authority, token) => confirm(person, target, token, authority) })(
          actor, scope, input,
          dispatch?.effectId, perform)
        : locked(actor, scope, input.authorityVersion, perform)
    },
    confirm,
  }
}
