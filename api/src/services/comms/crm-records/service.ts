import type { PrismaClient, CommsCrmAuthority } from '@prisma/client'
import type { SecretResolver } from '@nessie/mcp-manage'
import { openSecret, sealSecret, type EncryptionKeyRingInput } from '@nessie/runtime'
import type {
  AuthorizedActionContext,
  CrmRecordKind,
  CrmFieldDefinition,
  CrmMutationResult,
  AuditAction,
  ClientProfileRole,
} from '@nessie/schemas'
import { ClientRecordReferenceSchema, CrmFieldDefinitionSchema, TeamIdSchema, isLifecycleField } from '@nessie/schemas'
import { z } from 'zod'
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
import { createCrmCreateAttempts, type CrmCreateDispatch } from './create-attempt.js'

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
  | { operation: 'define' | 'edit'; field: CrmFieldDefinition }
  | { operation: 'archive'; fieldKey: string }
)
const Pending = z.object({
  scope: z.object({
    kind: z.enum(['contacts', 'businesses', 'objects']),
    provider: z.literal('deepcrm'),
    teamId: z.string(),
    objectId: z.string().optional(),
  }),
  organizationId: z.string(),
  actorId: z.string(),
  subject: z.string(),
  expires: z.number(),
  authorityVersion: z.string(),
  schemaVersion: z.string(),
  createAttemptId: z.string().uuid().optional(),
  operation: z.enum(['create', 'update', 'define', 'edit', 'archive']),
  recordId: z.string().optional(),
  canonicalValues: z.record(z.unknown()).optional(),
  canonicalField: CrmFieldDefinitionSchema.optional(),
  canonicalObject: z.object({ id: z.string(), type: z.string() }).optional(),
  fieldKeys: z.array(z.string()),
  tool: z.string(),
  args: z.record(z.unknown()),
  requestState: z.string(),
})
const PURPOSE = 'comms.crm.confirmation'
const ACTIONS: Readonly<Record<CrmWrite['operation'], AuditAction>> = {
  create: 'comms.crm.record_created',
  update: 'comms.crm.record_updated',
  define: 'comms.crm.field_defined',
  edit: 'comms.crm.field_updated',
  archive: 'comms.crm.field_archived',
}

/** No CRM fields persist here: only the selected authority's revision and value-free audit. */
export const createCrmRecordService = (deps: {
  prisma: PrismaClient
  secretResolver: SecretResolver
  deepCrm: DeepCrmConnection
  encryptionKeyRing: EncryptionKeyRingInput
  resolveAuthorityProvider?: typeof resolveCrmAuthorityProvider
  resolveProvider?: typeof resolveCrmRecordProvider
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
      ...schema, ...scope, authorityId: authority.id,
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
    input: {
      operation: CrmWrite['operation']
      schemaVersion: string
      fieldKeys: string[]
      recordId?: string
      canonicalValues?: Record<string, unknown>
      canonicalField?: CrmFieldDefinition
      canonicalObject?: { id: string; type: string }
      createAttemptId?: string
    },
    result: CrmProviderMutation,
  ): Promise<CrmMutationResult> => {
    if (result.state === 'confirmation') {
      if (scope.provider !== 'deepcrm') throw new CrmRecordError(502, 'CRM_INVALID_RESPONSE')
      const continuation = sealSecret(
        deps.encryptionKeyRing,
        JSON.stringify({
          scope,
          organizationId: actor.tenant.organizationId,
          actorId: actor.actor.actorId,
          subject: actor.actionContext.uoaIdentity?.subject ?? '',
          expires: Date.now() + 14 * 60_000,
          authorityVersion: authority.updatedAt.toISOString(),
          ...input,
          tool: result.tool,
          args: result.args,
          requestState: result.requestState,
        }),
        PURPOSE,
      )
      return { state: 'confirmation', message: result.message, continuation }
    }
    if (result.state === 'done') {
      const existingMapping = readProfileMapping(authority)
      if (input.canonicalField && input.canonicalObject && (
        input.canonicalField.options.some((option) => option.icon || option.color)
        || existingMapping?.optionStyles?.length
      )) {
        const object = input.canonicalObject
        const mapping = existingMapping ?? { version: 1 as const, objects: {}, relations: {}, presentations: [] }
        mapping.optionStyles = [
          ...(mapping.optionStyles ?? []).filter((item) =>
            item.objectId !== object.id || item.fieldKey !== input.canonicalField!.key),
          ...input.canonicalField.options.filter((option) => option.icon || option.color).map((option) => ({
            objectId: object.id, objectType: object.type, fieldKey: input.canonicalField!.key,
            optionKey: option.value, ...(option.icon ? { icon: option.icon } : {}),
            ...(option.color ? { color: option.color } : {}),
          })),
        ]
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
      if (input.createAttemptId && result.recordId) await deps.prisma.commsCrmCreateAttempt.updateMany({
        where: { id: input.createAttemptId, organizationId: actor.tenant.organizationId,
          teamId: scope.teamId, actorId: actor.actor.actorId, authorityId: authority.id },
        data: { state: 'done', recordId: result.recordId, finishedAt: new Date() } })
    }
    return result
  }
  return {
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
      for (const authority of authorities) {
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
    async get(actor: AuthorizedActionContext, scope: CrmScope, recordId: string) {
      const authority = await authorityFor(actor, scope)
      const schema = await schemaFor(actor, scope, authority)
      const record = await (await providerFor(actor, scope, authority)).get(recordId)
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
        if ('values' in input) {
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
            if (existing) throw new CrmRecordError(409, 'CRM_FIELD_EXISTS')
            if (input.field.type === 'select' && input.field.options.length === 0)
              throw new CrmRecordError(400, 'CRM_FIELD_VALUE_INVALID')
            if (
              ['hours', 'currency', 'location', 'personal_name', 'decimal'].includes(input.field.type) ||
              (scope.provider === 'hubspot' &&
                !['reference', 'select', 'number', 'boolean', 'date', 'datetime'].includes(
                  input.field.type,
                ) &&
                (input.field.multiple || ['email', 'url', 'phone'].includes(input.field.type)))
            ) {
              const mapping = readProfileMapping(authority) ?? {
                version: 1 as const,
                objects: {},
                relations: {},
                presentations: [],
              }
              mapping.presentations = mapping.presentations.filter(
                (item) => item.objectId !== schema.objectId || item.fieldKey !== input.field.key,
              )
              mapping.presentations.push({
                objectId: schema.objectId,
                fieldKey: input.field.key,
                type: input.field.type as (typeof mapping.presentations)[number]['type'],
                multiple: input.field.multiple,
                ...(input.field.type === 'hours' ? { model: 'opening_hours' as const } : {}),
              })
              authority.profileModel = mapping as import('@prisma/client').Prisma.JsonValue
              authority.updatedAt = new Date(Math.max(Date.now(), authority.updatedAt.getTime() + 1))
              await deps.prisma.commsCrmAuthority.update({
                where: { id: authority.id },
                data: {
                  profileModel: mapping as import('@prisma/client').Prisma.InputJsonValue,
                  updatedAt: authority.updatedAt,
                },
              })
            }
            result = await provider.defineField(input.field)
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
            ...(createDispatch ? { createAttemptId: createDispatch.receiptId } : {}),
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
        ? createCrmCreateAttempts({ ...deps, authorityFor, schemaFor, providerFor })(actor, scope, input,
          dispatch?.effectId, perform)
        : locked(actor, scope, input.authorityVersion, perform)
    },
    async confirm(
      actor: AuthorizedActionContext,
      scope: CrmScope,
      continuation: string,
    ): Promise<CrmMutationResult> {
      let pending: z.infer<typeof Pending>
      try {
        pending = Pending.parse(JSON.parse(openSecret(deps.encryptionKeyRing, continuation, PURPOSE)))
      } catch {
        throw new CrmRecordError(400, 'CRM_CONFIRMATION_INVALID')
      }
      if (
        pending.actorId !== actor.actor.actorId ||
        pending.organizationId !== actor.tenant.organizationId ||
        pending.subject !== actor.actionContext.uoaIdentity?.subject ||
        pending.expires <= Date.now() ||
        pending.scope.teamId !== scope.teamId ||
        pending.scope.kind !== scope.kind ||
        pending.scope.provider !== scope.provider ||
        pending.scope.objectId !== scope.objectId
      ) {
        throw new CrmRecordError(403, 'CRM_CONFIRMATION_INVALID')
      }
      return locked(actor, scope, pending.authorityVersion, async (authority) => {
        const schema = await schemaFor(actor, scope, authority)
        if (schema.schemaVersion !== pending.schemaVersion)
          throw new CrmRecordError(409, 'CRM_SCHEMA_CHANGED')
        if (['define', 'edit', 'archive'].includes(pending.operation) && !schema.canConfigure) {
          throw new CrmRecordError(403, 'CRM_SCHEMA_FORBIDDEN')
        }
        const provider = await providerFor(actor, scope, authority)
        if (pending.operation === 'update') {
          const record = await provider.get(pending.recordId ?? '')
          if (record.version !== String(pending.args.expected_version))
            throw new CrmRecordError(409, 'CRM_RECORD_CHANGED')
          if (
            pending.fieldKeys.some(
              (key) =>
                record.redactedKeys.includes(key) ||
                schema.fields.find((field) => field.key === key)?.readOnly !== false,
            )
          ) {
            throw new CrmRecordError(403, 'CRM_FIELD_NOT_WRITABLE')
          }
        }
        if (pending.canonicalValues) {
          const current = pending.operation === 'update' ? await provider.get(pending.recordId!) : undefined
          validateCrmValues(schema, pending.canonicalValues, current)
          const authorityProvider = await authorityProviderFor(actor, authority)
          await validateProfileValues({
            objectId: schema.objectId,
            record: current,
            values: pending.canonicalValues,
            mapping: readProfileMapping(authority),
            provider: authorityProvider,
          })
          for (const field of schema.fields.filter(
            (item) => item.type === 'reference' && Object.hasOwn(pending.canonicalValues!, item.key),
          )) {
            const value = pending.canonicalValues[field.key]
            for (const raw of Array.isArray(value) ? value : value ? [value] : []) {
              const reference = ClientRecordReferenceSchema.parse(raw)
              const target = await (
                await authorityProvider.record(reference.objectId)
              ).get(reference.recordId)
              if (target.id !== reference.recordId) throw new CrmRecordError(409, 'CRM_REFERENCE_CHANGED')
            }
          }
        }
        if (!provider.continue) throw new CrmRecordError(400, 'CRM_CONFIRMATION_INVALID')
        if (pending.createAttemptId) await deps.prisma.commsCrmCreateAttempt.updateMany({
          where: { id: pending.createAttemptId, actorId: actor.actor.actorId, authorityId: authority.id },
          data: { state: 'pending' } })
        return finish(
          actor,
          scope,
          authority,
          pending,
          await provider.continue(pending.tool, pending.args, {
            requestState: pending.requestState,
            inputResponses: { confirm: { action: 'accept', content: { confirmed: true } } },
          }),
        )
      })
    },
  }
}
