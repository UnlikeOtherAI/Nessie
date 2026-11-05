import type { CommsCrmAuthority, CommsCrmCreateAttempt, PrismaClient } from '@prisma/client'
import { deepCrmArgumentsSha256, deepCrmToolArguments } from '@nessie/runtime'
import type { AuthorizedActionContext, CrmMutationResult, CrmObject } from '@nessie/schemas'
import { withCustomerAuthorityLock } from '@nessie/team-admin'
import { CrmRecordError, type CrmRecordProvider } from './provider.js'
import type { CrmScope, CrmWrite } from './service.js'

type CreateInput = Extract<CrmWrite, { values: Record<string, unknown> }>
type Callbacks = {
  prisma: PrismaClient
  authorityFor: (actor: AuthorizedActionContext, scope: CrmScope) => Promise<CommsCrmAuthority>
  schemaFor: (actor: AuthorizedActionContext, scope: CrmScope, authority: CommsCrmAuthority) => Promise<CrmObject>
  providerFor: (actor: AuthorizedActionContext, scope: CrmScope,
    authority: CommsCrmAuthority) => Promise<CrmRecordProvider>
}
export type CrmCreateDispatch = { key: string; receiptId: string; beforeDispatch: () => void }
// Stay inside DeepCRM's documented 24-hour replay contract, including clock/transport margin.
const MAX_PENDING_REPLAY_MS = 23 * 60 * 60 * 1000
const hash = (input: Record<string, unknown>) => deepCrmArgumentsSha256(deepCrmToolArguments(input))
const authorityHash = (authority: CommsCrmAuthority) => hash({ id: authority.id, provider: authority.provider,
  organizationId: authority.organizationId, teamId: authority.teamId, connectionRef: authority.connectionRef,
  externalOrgId: authority.externalOrgId, externalTeamId: authority.externalTeamId,
  providerAccountId: authority.providerAccountId, objectType: authority.objectType,
  displayNameAttribute: authority.displayNameAttribute, emailAttribute: authority.emailAttribute,
  phoneAttribute: authority.phoneAttribute, profileModel: authority.profileModel })

/** Metadata-only receipts distinguish a known exact attempt from a fresh mutation with a stale revision. */
export const createCrmCreateAttempts = (deps: Callbacks) => async (
  actor: AuthorizedActionContext, scope: CrmScope, input: CreateInput, effectId: string | undefined,
  perform: (authority: CommsCrmAuthority, dispatch: CrmCreateDispatch) => Promise<CrmMutationResult>,
): Promise<CrmMutationResult> => {
  if (actor.actor.actorType !== 'user' || actor.tenant.teamId !== scope.teamId || scope.provider !== 'deepcrm')
    throw new CrmRecordError(403, 'CRM_UNAUTHORIZED')
  if (!effectId && !input.idempotencyKey) throw new CrmRecordError(400, 'CRM_CREATE_KEY_REQUIRED', 'not_applied')
  const key = effectId ? `effect:${effectId}` : `client:${input.idempotencyKey}`
  const identity = { organizationId: actor.tenant.organizationId, teamId: scope.teamId,
    actorId: actor.actor.actorId, key }
  const inputHash = hash({ scope, input })
  return withCustomerAuthorityLock(deps.prisma, identity, async () => {
    let receipt: CommsCrmCreateAttempt | null = await deps.prisma.commsCrmCreateAttempt.findUnique({ where: {
      organizationId_teamId_actorId_key: identity } })
    const knownAttempt = receipt !== null
    let dispatched = false
    try {
      if (receipt && (receipt.inputHash !== inputHash
        || receipt.subject !== (actor.actionContext.uoaIdentity?.subject ?? '')))
        throw new CrmRecordError(409, 'CRM_CREATE_ATTEMPT_CHANGED')
      if (receipt?.state === 'not_applied') throw new CrmRecordError(409, 'CRM_CREATE_NOT_APPLIED', 'not_applied')
      if (receipt && (!['pending', 'done', 'awaiting_human'].includes(receipt.state)
        || receipt.state === 'done' && !receipt.recordId)) throw new CrmRecordError(409, 'CRM_CREATE_OUTCOME_UNKNOWN')
      const authority = await deps.authorityFor(actor, scope)
      if (receipt ? receipt.authorityId !== authority.id || receipt.authorityHash !== authorityHash(authority)
        : authority.updatedAt.toISOString() !== input.authorityVersion)
        throw new CrmRecordError(409, 'CRM_AUTHORITY_CHANGED')
      const schema = await deps.schemaFor(actor, scope, authority)
      if (schema.schemaVersion !== input.schemaVersion
        || receipt && (receipt.objectId !== schema.objectId || receipt.schemaVersion !== schema.schemaVersion))
        throw new CrmRecordError(409, 'CRM_SCHEMA_CHANGED')
      if (receipt?.state === 'done' && receipt.recordId) {
        const record = await (await deps.providerFor(actor, scope, authority)).get(receipt.recordId)
        if (record.id !== receipt.recordId) throw new CrmRecordError(409, 'CRM_RECORD_CHANGED')
        return { state: 'done', recordId: record.id }
      }
      if (receipt?.state === 'awaiting_human') return { state: 'approval_required' }
      if (receipt && Date.now() - receipt.createdAt.getTime() >= MAX_PENDING_REPLAY_MS)
        throw new CrmRecordError(409, 'CRM_CREATE_OUTCOME_UNKNOWN')
      receipt ??= await deps.prisma.commsCrmCreateAttempt.create({ data: { ...identity, inputHash,
        subject: actor.actionContext.uoaIdentity?.subject ?? '', authorityId: authority.id,
        authorityHash: authorityHash(authority), objectId: schema.objectId, schemaVersion: schema.schemaVersion } })
      const result = await perform(authority, { key: `nessie:crm:create:${receipt.id}`, receiptId: receipt.id,
        beforeDispatch: () => { dispatched = true } })
      if (result.state === 'done' && !result.recordId) throw new CrmRecordError(502, 'CRM_INVALID_RESPONSE')
      if (result.state !== 'partial') await deps.prisma.commsCrmCreateAttempt.update({ where: { id: receipt.id },
        data: result.state === 'done' ? { state: 'done', recordId: result.recordId, finishedAt: new Date() }
          : { state: 'awaiting_human' } })
      return result
    } catch (error) {
      // Only a new attempt that never reached its native dispatch can be released.
      // A known pending attempt remains uncertain even if this recovery lost access.
      if (!dispatched && !knownAttempt) {
        if (receipt) await deps.prisma.commsCrmCreateAttempt.update({ where: { id: receipt.id },
          data: { state: 'not_applied', finishedAt: new Date() } })
        if (error instanceof CrmRecordError) throw new CrmRecordError(error.status, error.code, 'not_applied')
      }
      throw error
    }
  }, { timeout: 65000 })
}
