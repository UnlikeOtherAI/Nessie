import type { PrismaClient, CommsCrmAuthority } from '@prisma/client'
import type { SecretResolver } from '@nessie/mcp-manage'
import { openSecret, sealSecret, type EncryptionKeyRingInput } from '@nessie/runtime'
import type { AuthorizedActionContext, CrmRecordKind, CrmFieldDefinition, CrmMutationResult,
  AuditAction } from '@nessie/schemas'
import { TeamIdSchema } from '@nessie/schemas'
import { z } from 'zod'
import { emitAuditEvent } from '../../audit.js'
import { canConfigureTeamCrm } from '../../deepcrm-readiness.js'
import { listVisibleCustomerAuthorities, loadVisibleCustomerAuthority } from '../customer-authority-access.js'
import { withCustomerAuthorityLock } from '../customer-authority-lock.js'
import { customerViewer, type DeepCrmConnection } from '../customer-provider-resolution.js'
import { CrmRecordError, validateCrmValues, type CrmProviderMutation } from './provider.js'
import { resolveCrmRecordProvider } from './resolution.js'

export type CrmScope = { kind: CrmRecordKind; provider: 'deepcrm' | 'hubspot'; teamId: string }
export type CrmWrite = {
  authorityVersion: string; schemaVersion: string;
} & ({ operation: 'create' | 'update'; recordId?: string; version?: string | null; values: Record<string, unknown> }
  | { operation: 'define' | 'edit'; field: CrmFieldDefinition }
  | { operation: 'archive'; fieldKey: string })
const Pending = z.object({
  scope: z.object({ kind: z.enum(['contacts', 'businesses']), provider: z.literal('deepcrm'), teamId: z.string() }),
  organizationId: z.string(), actorId: z.string(), subject: z.string(), expires: z.number(),
  authorityVersion: z.string(), schemaVersion: z.string(), operation: z.enum(['create', 'update', 'define',
    'edit', 'archive']),
  recordId: z.string().optional(), fieldKeys: z.array(z.string()), tool: z.string(), args: z.record(z.unknown()),
  requestState: z.string(),
})
const PURPOSE = 'comms.crm.confirmation'
const ACTIONS: Readonly<Record<CrmWrite['operation'], AuditAction>> = {
  create: 'comms.crm.record_created', update: 'comms.crm.record_updated', define: 'comms.crm.field_defined',
  edit: 'comms.crm.field_updated', archive: 'comms.crm.field_archived',
}

/** No CRM fields persist here: only the selected authority's revision and value-free audit. */
export const createCrmRecordService = (deps: {
  prisma: PrismaClient; secretResolver: SecretResolver; deepCrm: DeepCrmConnection;
  encryptionKeyRing: EncryptionKeyRingInput; resolveProvider?: typeof resolveCrmRecordProvider;
}) => {
  const authorityFor = async (actor: AuthorizedActionContext, scope: CrmScope) => {
    const authority = await loadVisibleCustomerAuthority(deps.prisma, actor, scope.teamId)
    if (!authority || authority.provider !== scope.provider) throw new CrmRecordError(404, 'CRM_SCOPE_NOT_FOUND')
    return authority
  }
  const providerFor = (actor: AuthorizedActionContext, scope: CrmScope, authority: CommsCrmAuthority) =>
    (deps.resolveProvider ?? resolveCrmRecordProvider)({ kind: scope.kind, authority,
      viewer: customerViewer(actor, actor.actionContext.requestId), secretResolver: deps.secretResolver,
        deepCrm: deps.deepCrm })
  const schemaFor = async (actor: AuthorizedActionContext, scope: CrmScope, authority: CommsCrmAuthority) => ({
    ...await (await providerFor(actor, scope, authority)).schema(), ...scope,
    authorityVersion: authority.updatedAt.toISOString(), canConfigure: canConfigureTeamCrm(actor,
      authority.externalTeamId),
  })
  const assertRevision = (authority: CommsCrmAuthority, version: string) => {
    if (authority.updatedAt.toISOString() !== version) throw new CrmRecordError(409, 'CRM_AUTHORITY_CHANGED')
  }
  const locked = async <T>(actor: AuthorizedActionContext, scope: CrmScope, version: string,
    action: (authority: CommsCrmAuthority) => Promise<T>): Promise<T> => {
    // Recheck live membership; the provider independently enforces each human's rights.
    const visible = await authorityFor(actor, scope)
    assertRevision(visible, version)
    return withCustomerAuthorityLock(deps.prisma, { organizationId: actor.tenant.organizationId, teamId: scope.teamId },
      async (tx) => {
        const authority = await tx.commsCrmAuthority.findUnique({ where: { id: visible.id } })
        if (!authority) throw new CrmRecordError(404, 'CRM_SCOPE_NOT_FOUND')
        assertRevision(authority, version)
        return action(authority)
      }, { timeout: 65000 })
  }
  const finish = async (actor: AuthorizedActionContext, scope: CrmScope, authority: CommsCrmAuthority,
    input: { operation: CrmWrite['operation']; schemaVersion: string; fieldKeys: string[]; recordId?: string },
    result: CrmProviderMutation): Promise<CrmMutationResult> => {
    if (result.state === 'confirmation') {
      if (scope.provider !== 'deepcrm') throw new CrmRecordError(502, 'CRM_INVALID_RESPONSE')
      const continuation = sealSecret(deps.encryptionKeyRing, JSON.stringify({
        scope, organizationId: actor.tenant.organizationId, actorId: actor.actor.actorId,
        subject: actor.actionContext.uoaIdentity?.subject ?? '', expires: Date.now() + 14 * 60_000,
        authorityVersion: authority.updatedAt.toISOString(), ...input,
        tool: result.tool, args: result.args, requestState: result.requestState,
      }), PURPOSE)
      return { state: 'confirmation', message: result.message, continuation }
    }
    if (result.state === 'done') {
      // Every replica's contact summary cache keys include this revision.
      await deps.prisma.commsCrmAuthority.update({ where: { id: authority.id },
        data: { updatedAt: new Date(Math.max(Date.now(), authority.updatedAt.getTime() + 1)) } })
      await emitAuditEvent(deps.prisma, { actorContext: { ...actor, tenant: { ...actor.tenant,
        teamId: TeamIdSchema.parse(scope.teamId) } },
        action: ACTIONS[input.operation], resourceType: 'crm_record', resourceId: result.recordId ?? input.recordId,
        outcome: 'success', metadata: { teamId: scope.teamId, kind: scope.kind, provider: scope.provider,
          fieldKeys: input.fieldKeys } })
    }
    return result
  }
  return {
    async list(actor: AuthorizedActionContext, kind: CrmRecordKind,
      query: { teamId?: string; query?: string; cursor?: string; limit: number }) {
      if (query.cursor && !query.teamId) throw new CrmRecordError(400, 'CRM_TEAM_REQUIRED')
      const authorities = (await listVisibleCustomerAuthorities(deps.prisma, actor))
        .filter((authority) => !query.teamId || query.teamId === authority.teamId)
      const records = []; const scopes = []
      for (const authority of authorities) {
        const scope = { kind, provider: authority.provider, teamId: authority.teamId }
        try {
          const provider = await providerFor(actor, scope, authority)
          await provider.schema()
          const page = await provider.list(query)
          records.push(...page.records.map((record) => ({ ...record, teamId: scope.teamId, provider: scope.provider })))
          scopes.push({ teamId: scope.teamId, status: 'ready', nextCursor: page.nextCursor })
        } catch (error) {
          const code = error instanceof CrmRecordError ? error.code : 'CRM_UNAVAILABLE'
          scopes.push({ teamId: scope.teamId, status: code, nextCursor: null })
        }
      }
      return { records, scopes, nextCursor: query.teamId ? scopes[0]?.nextCursor ?? null : null }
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
    async write(actor: AuthorizedActionContext, scope: CrmScope, input: CrmWrite): Promise<CrmMutationResult> {
      return locked(actor, scope, input.authorityVersion, async (authority) => {
        const schema = await schemaFor(actor, scope, authority)
        if (schema.schemaVersion !== input.schemaVersion) throw new CrmRecordError(409, 'CRM_SCHEMA_CHANGED')
        const provider = await providerFor(actor, scope, authority)
        let result: CrmProviderMutation; let keys: string[]
        if ('values' in input) {
          const current = input.operation === 'update'
            && input.recordId ? await provider.get(input.recordId) : undefined
          if (input.operation === 'update' && (!current || current.version !== input.version)) {
            throw new CrmRecordError(409, 'CRM_RECORD_CHANGED')
          }
          validateCrmValues(schema, input.values, current)
          result = input.operation === 'create' ? await provider.create(input.values)
            : await provider.update(input.recordId!, input.values, input.version ?? null)
          keys = Object.keys(input.values)
        } else {
          if (!schema.canConfigure) throw new CrmRecordError(403, 'CRM_SCHEMA_FORBIDDEN')
          const fieldKey = input.operation === 'archive' ? input.fieldKey : input.field.key
          const existing = schema.fields.find((field) => field.key === fieldKey)
          if (input.operation === 'define') {
            if (existing) throw new CrmRecordError(409, 'CRM_FIELD_EXISTS')
            if (input.field.type === 'select' && input.field.options.length === 0) throw new CrmRecordError(400,
              'CRM_FIELD_VALUE_INVALID')
            result = await provider.defineField(input.field)
          } else {
            if (!existing?.custom || !existing.archivable) throw new CrmRecordError(403, 'CRM_FIELD_PROTECTED')
            if (input.operation === 'edit') {
              if (input.field.type !== existing.type || input.field.multiple !== existing.multiple) {
                throw new CrmRecordError(400, 'CRM_FIELD_IMMUTABLE')
              }
              result = await provider.updateField(input.field,
                JSON.stringify(input.field.options) !== JSON.stringify(existing.options))
            } else result = await provider.archiveField(fieldKey)
          }
          keys = [fieldKey]
        }
        return finish(actor, scope, authority, { operation: input.operation, schemaVersion: schema.schemaVersion,
          fieldKeys: keys, ...('recordId' in input && input.recordId ? { recordId: input.recordId } : {}) }, result)
      })
    },
    async confirm(actor: AuthorizedActionContext, scope: CrmScope, continuation: string): Promise<CrmMutationResult> {
      let pending: z.infer<typeof Pending>
      try { pending = Pending.parse(JSON.parse(openSecret(deps.encryptionKeyRing, continuation, PURPOSE))) }
      catch { throw new CrmRecordError(400, 'CRM_CONFIRMATION_INVALID') }
      if (pending.actorId !== actor.actor.actorId || pending.organizationId !== actor.tenant.organizationId
        || pending.subject !== actor.actionContext.uoaIdentity?.subject || pending.expires <= Date.now()
        || pending.scope.teamId !== scope.teamId || pending.scope.kind !== scope.kind
          || pending.scope.provider !== scope.provider) {
        throw new CrmRecordError(403, 'CRM_CONFIRMATION_INVALID')
      }
      return locked(actor, scope, pending.authorityVersion, async (authority) => {
        const schema = await schemaFor(actor, scope, authority)
        if (schema.schemaVersion !== pending.schemaVersion) throw new CrmRecordError(409, 'CRM_SCHEMA_CHANGED')
        if (['define', 'edit', 'archive'].includes(pending.operation) && !schema.canConfigure) {
          throw new CrmRecordError(403, 'CRM_SCHEMA_FORBIDDEN')
        }
        const provider = await providerFor(actor, scope, authority)
        if (pending.operation === 'update') {
          const record = await provider.get(pending.recordId ?? '')
          if (record.version !== String(pending.args.expected_version)) throw new CrmRecordError(409,
            'CRM_RECORD_CHANGED')
          if (pending.fieldKeys.some((key) => record.redactedKeys.includes(key)
            || schema.fields.find((field) => field.key === key)?.readOnly !== false)) {
            throw new CrmRecordError(403, 'CRM_FIELD_NOT_WRITABLE')
          }
        }
        if (!provider.continue) throw new CrmRecordError(400, 'CRM_CONFIRMATION_INVALID')
        return finish(actor, scope, authority, pending, await provider.continue(pending.tool, pending.args, {
          requestState: pending.requestState, inputResponses: { confirm: { action: 'accept',
            content: { confirmed: true } } },
        }))
      })
    },
  }
}
