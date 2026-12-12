import { randomUUID } from 'node:crypto'
import type { CommsCrmAuthority, OperationReceipt, Prisma, PrismaClient } from '@prisma/client'
import { OPERATION_RECEIPT_SCOPE } from '@nessie/db'
import { deepCrmArgumentsSha256, deepCrmToolArguments, type EncryptionKeyRingInput } from '@nessie/runtime'
import type { AuthorizedActionContext, CrmMutationResult, CrmObject } from '@nessie/schemas'
import { withCustomerAuthorityLock } from '@nessie/team-admin'
import { CrmRecordError, type CrmRecordProvider } from './provider.js'
import type { CrmScope, CrmWrite } from './service.js'
import { readCrmConfirmation } from './confirmation-state.js'

type CreateInput = Extract<CrmWrite, { values: Record<string, unknown> }>
type Callbacks = {
  prisma: PrismaClient
  encryptionKeyRing: EncryptionKeyRingInput
  authorityFor: (actor: AuthorizedActionContext, scope: CrmScope) => Promise<CommsCrmAuthority>
  schemaFor: (actor: AuthorizedActionContext, scope: CrmScope, authority: CommsCrmAuthority) => Promise<CrmObject>
  providerFor: (actor: AuthorizedActionContext, scope: CrmScope,
    authority: CommsCrmAuthority) => Promise<CrmRecordProvider>
  continueConfirmed: (actor: AuthorizedActionContext, scope: CrmScope, authority: CommsCrmAuthority,
    token: string) => Promise<CrmMutationResult>
}
export type CrmCreateDispatch = { key: string; receiptId: string; inputHash: string; beforeDispatch: () => void }
// Stay inside DeepCRM's documented 24-hour replay contract, including clock/transport margin.
const MAX_PENDING_REPLAY_MS = 23 * 60 * 60 * 1000
const hash = (input: Record<string, unknown>) => deepCrmArgumentsSha256(deepCrmToolArguments(input))
export const crmCreateAuthorityHash = (authority: CommsCrmAuthority) => hash({
  id: authority.id, provider: authority.provider,
  organizationId: authority.organizationId, teamId: authority.teamId, connectionRef: authority.connectionRef,
  externalOrgId: authority.externalOrgId, externalTeamId: authority.externalTeamId,
  providerAccountId: authority.providerAccountId, objectType: authority.objectType,
  displayNameAttribute: authority.displayNameAttribute, emailAttribute: authority.emailAttribute,
  phoneAttribute: authority.phoneAttribute, profileModel: authority.profileModel })

export type CrmCreateAttemptRecord = {
  id: string
  organizationId: string
  teamId: string
  actorId: string
  subject: string
  key: string
  inputHash: string
  authorityId: string
  authorityHash: string
  objectId: string
  schemaVersion: string
  state: string
  pendingToken: string | null
  pendingTokenExpiresAt: Date | null
  recordId: string | null
  createdAt: Date
  finishedAt: Date | null
}

export const crmCreateAttemptScopeId = (organizationId: string, teamId: string, actorId: string): string =>
  `${organizationId}:${teamId}:${actorId}`

export const toCrmCreateAttemptRecord = (row: OperationReceipt): CrmCreateAttemptRecord => {
  const payload = (row.payload && typeof row.payload === 'object' && !Array.isArray(row.payload))
    ? row.payload as Record<string, unknown>
    : {}
  return {
    id: row.id ?? '',
    organizationId: row.organizationId ?? '',
    teamId: typeof payload.teamId === 'string' ? payload.teamId : '',
    actorId: typeof payload.actorId === 'string' ? payload.actorId : '',
    subject: typeof payload.subject === 'string' ? payload.subject : '',
    key: row.operationKey,
    inputHash: row.inputHash ?? '',
    authorityId: typeof payload.authorityId === 'string' ? payload.authorityId : '',
    authorityHash: typeof payload.authorityHash === 'string' ? payload.authorityHash : '',
    objectId: typeof payload.objectId === 'string' ? payload.objectId : '',
    schemaVersion: typeof payload.schemaVersion === 'string' ? payload.schemaVersion : '',
    state: row.status ?? 'pending',
    pendingToken: typeof payload.pendingToken === 'string' ? payload.pendingToken : null,
    pendingTokenExpiresAt: row.expiresAt ?? null,
    recordId: typeof payload.recordId === 'string' ? payload.recordId : null,
    createdAt: row.createdAt,
    finishedAt: typeof payload.finishedAt === 'string' ? new Date(payload.finishedAt) : null,
  }
}

export const crmCreateAttemptPayload = (record: CrmCreateAttemptRecord): Prisma.InputJsonValue => ({
  teamId: record.teamId,
  actorId: record.actorId,
  subject: record.subject,
  authorityId: record.authorityId,
  authorityHash: record.authorityHash,
  objectId: record.objectId,
  schemaVersion: record.schemaVersion,
  pendingToken: record.pendingToken,
  recordId: record.recordId,
  finishedAt: record.finishedAt ? record.finishedAt.toISOString() : null,
})

/** Metadata receipts and expiring encrypted operation intent distinguish exact retries from fresh stale writes. */
export const createCrmCreateAttempts = (deps: Callbacks) => async (
  actor: AuthorizedActionContext, scope: CrmScope, input: CreateInput, effectId: string | undefined,
  perform: (authority: CommsCrmAuthority, dispatch: CrmCreateDispatch) => Promise<CrmMutationResult>,
): Promise<CrmMutationResult> => {
  if (scope.provider !== 'deepcrm') throw new CrmRecordError(403, 'CRM_PROVIDER_UNSUPPORTED', 'not_applied')
  if (actor.actor.actorType !== 'user' || actor.tenant.teamId !== scope.teamId)
    throw new CrmRecordError(403, 'CRM_UNAUTHORIZED')
  if (!effectId && !input.idempotencyKey) throw new CrmRecordError(400, 'CRM_CREATE_KEY_REQUIRED', 'not_applied')
  const key = effectId ? `effect:${effectId}` : `client:${input.idempotencyKey}`
  const identity = { organizationId: actor.tenant.organizationId, teamId: scope.teamId,
    actorId: actor.actor.actorId, key }
  const scopeId = crmCreateAttemptScopeId(identity.organizationId, identity.teamId, identity.actorId)
  const inputHash = hash({ scope, input })
  return withCustomerAuthorityLock(deps.prisma, identity, async () => {
    const existingRow = await deps.prisma.operationReceipt.findUnique({ where: {
      scopeKind_scopeId_operationKey: {
        scopeKind: OPERATION_RECEIPT_SCOPE.COMMS_CRM_CREATE_ATTEMPT,
        scopeId,
        operationKey: key,
      },
    } })
    let receipt: CrmCreateAttemptRecord | null = existingRow ? toCrmCreateAttemptRecord(existingRow) : null
    const knownAttempt = receipt !== null
    let dispatched = false
    const updateReceipt = async (patch: Partial<CrmCreateAttemptRecord>) => {
      if (!receipt) return
      const next: CrmCreateAttemptRecord = { ...receipt, ...patch }
      receipt = next
      await deps.prisma.operationReceipt.update({
        where: { id: next.id },
        data: {
          status: next.state,
          expiresAt: next.pendingTokenExpiresAt,
          payload: crmCreateAttemptPayload(next),
        },
      })
    }
    try {
      if (receipt && (receipt.inputHash !== inputHash
        || receipt.subject !== (actor.actionContext.uoaIdentity?.subject ?? '')))
        throw new CrmRecordError(409, 'CRM_CREATE_ATTEMPT_CHANGED')
      if (receipt?.state === 'not_applied') throw new CrmRecordError(409, 'CRM_CREATE_NOT_APPLIED', 'not_applied')
      if (receipt && (!['pending', 'confirming', 'done', 'awaiting_human'].includes(receipt.state)
        || receipt.state === 'done' && !receipt.recordId)) throw new CrmRecordError(409, 'CRM_CREATE_OUTCOME_UNKNOWN')
      const authority = await deps.authorityFor(actor, scope)
      if (receipt ? receipt.authorityId !== authority.id || receipt.authorityHash !== crmCreateAuthorityHash(authority)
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
      if (receipt?.state === 'confirming') {
        if (!receipt.pendingToken || !receipt.pendingTokenExpiresAt
          || receipt.pendingTokenExpiresAt.getTime() <= Date.now())
          throw new CrmRecordError(409, 'CRM_CREATE_OUTCOME_UNKNOWN')
        // A durable exact human Confirm exists. Reconcile that same continuation,
        // never the unconfirmed create whose preflight could issue another challenge.
        return deps.continueConfirmed(actor, scope, authority, receipt.pendingToken)
      }
      if (receipt?.state === 'awaiting_human') {
        if (!receipt.pendingToken) {
          if (receipt.pendingTokenExpiresAt) throw new CrmRecordError(410, 'CRM_CONFIRMATION_EXPIRED')
          return { state: 'approval_required' }
        }
        let pending
        try { pending = readCrmConfirmation(deps.encryptionKeyRing, receipt.pendingToken) }
        catch { throw new CrmRecordError(409, 'CRM_CONFIRMATION_INVALID') }
        if (!receipt.pendingTokenExpiresAt || receipt.pendingTokenExpiresAt.getTime() <= Date.now()
          || pending.expires <= Date.now()) throw new CrmRecordError(410, 'CRM_CONFIRMATION_EXPIRED')
        if (pending.actorId !== actor.actor.actorId || pending.subject !== receipt.subject
          || pending.createAttemptId !== receipt.id || pending.createInputHash !== receipt.inputHash
          || !pending.challengeMessage)
          throw new CrmRecordError(409, 'CRM_CONFIRMATION_INVALID')
        return { state: 'confirmation', message: pending.challengeMessage, continuation: receipt.pendingToken }
      }
      if (receipt && Date.now() - receipt.createdAt.getTime() >= MAX_PENDING_REPLAY_MS)
        throw new CrmRecordError(409, 'CRM_CREATE_OUTCOME_UNKNOWN')
      if (!receipt) {
        const id = randomUUID()
        const initial: CrmCreateAttemptRecord = {
          id,
          organizationId: identity.organizationId,
          teamId: identity.teamId,
          actorId: identity.actorId,
          subject: actor.actionContext.uoaIdentity?.subject ?? '',
          key: identity.key,
          inputHash,
          authorityId: authority.id,
          authorityHash: crmCreateAuthorityHash(authority),
          objectId: schema.objectId,
          schemaVersion: schema.schemaVersion,
          state: 'pending',
          pendingToken: null,
          pendingTokenExpiresAt: null,
          recordId: null,
          createdAt: new Date(),
          finishedAt: null,
        }
        const created = await deps.prisma.operationReceipt.create({
          data: {
            scopeKind: OPERATION_RECEIPT_SCOPE.COMMS_CRM_CREATE_ATTEMPT,
            scopeId,
            operationKey: key,
            id,
            organizationId: identity.organizationId,
            inputHash,
            status: 'pending',
            expiresAt: null,
            payload: crmCreateAttemptPayload(initial),
          },
        })
        receipt = toCrmCreateAttemptRecord(created)
      }
      const result = await perform(authority, { key: `nessie:crm:create:${receipt.id}`, receiptId: receipt.id,
        inputHash: receipt.inputHash, beforeDispatch: () => { dispatched = true } })
      if (result.state === 'done' && !result.recordId) throw new CrmRecordError(502, 'CRM_INVALID_RESPONSE')
      if (result.state !== 'partial') {
        // Reload in case finish() already stored pendingToken/pendingTokenExpiresAt
        const latestRow = await deps.prisma.operationReceipt.findUnique({ where: { id: receipt.id } })
        if (latestRow) receipt = toCrmCreateAttemptRecord(latestRow)
        await updateReceipt(
          result.state === 'done'
            ? { state: 'done', recordId: result.recordId ?? null, finishedAt: new Date(),
              pendingToken: null, pendingTokenExpiresAt: null }
            : result.state === 'confirmation'
              ? { state: 'awaiting_human' }
              : { state: 'awaiting_human', pendingToken: null, pendingTokenExpiresAt: null },
        )
      }
      return result
    } catch (error) {
      // Only a new attempt that never reached its native dispatch can be released.
      // A known pending attempt remains uncertain even if this recovery lost access.
      if (!dispatched && !knownAttempt) {
        if (receipt) await updateReceipt({ state: 'not_applied', finishedAt: new Date() })
        if (error instanceof CrmRecordError) throw new CrmRecordError(error.status, error.code, 'not_applied')
      }
      throw error
    }
  }, { timeout: 65000 })
}
