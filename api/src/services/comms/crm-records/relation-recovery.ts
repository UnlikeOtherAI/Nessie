import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { Prisma, type CommsCrmAuthority } from '@prisma/client'
import { openSecret, sealSecret } from '@nessie/runtime'
import type { AuthorizedActionContext, CrmMutationResult, CrmRelationIdentity } from '@nessie/schemas'
import { CrmRecordError, schemaFingerprint } from './provider.js'
import type { CrmProfileDeps, CrmAuthorityScope } from './access.js'
import type { CrmAuthorityProvider } from './authority-provider.js'

const Journal = z.object({
  id: z.string().uuid(),
  authorityId: z.string(),
  signature: z.string(),
  actorId: z.string(),
  subject: z.string(),
  organizationId: z.string(),
  teamId: z.string(),
  expires: z.number(),
  objectId: z.string(),
  recordId: z.string(),
  targetObjectId: z.string(),
  targetRecordId: z.string(),
  previousRecordId: z.string(),
  schemaVersion: z.string(),
  relationId: z.string(),
  state: z.enum(['removing', 'linking', 'reconcile']),
})
type RecoveryJournal = z.infer<typeof Journal>
const purpose = 'comms.crm.relation-recovery'
const signature = (authority: CommsCrmAuthority) =>
  schemaFingerprint({
    id: authority.id,
    provider: authority.provider,
    externalOrgId: authority.externalOrgId,
    externalTeamId: authority.externalTeamId,
    providerAccountId: authority.providerAccountId,
    objectType: authority.objectType,
  })
const matchesActor = (
  journal: RecoveryJournal,
  actor: AuthorizedActionContext,
  scope: CrmAuthorityScope,
  authority: CommsCrmAuthority,
  objectId: string,
  recordId: string,
) =>
  journal.authorityId === authority.id &&
  journal.signature === signature(authority) &&
  journal.actorId === actor.actor.actorId &&
  journal.subject === (actor.actionContext.uoaIdentity?.subject ?? '') &&
  journal.organizationId === actor.tenant.organizationId &&
  journal.teamId === scope.teamId &&
  journal.objectId === objectId &&
  journal.recordId === recordId &&
  journal.expires > Date.now()

/** A short lived structural write intent, never a mirror of CRM records or relationships. */
export const createRelationRecovery = (deps: CrmProfileDeps) => {
  const persist = async (authority: CommsCrmAuthority, journal: RecoveryJournal | null) => {
    authority.updatedAt = new Date(Math.max(Date.now(), authority.updatedAt.getTime() + 1))
    authority.relationWrite = journal as unknown as Prisma.JsonValue
    await deps.prisma.commsCrmAuthority.update({
      where: { id: authority.id },
      data: {
        relationWrite: journal ? (journal as Prisma.InputJsonValue) : Prisma.DbNull,
        updatedAt: authority.updatedAt,
      },
    })
  }
  const partial = (journal: RecoveryJournal): CrmMutationResult => ({
    state: 'partial',
    message: 'CRM_RELATION_REPLACEMENT_PARTIAL',
    continuation: sealSecret(deps.encryptionKeyRing, JSON.stringify({ journalId: journal.id }), purpose),
  })
  const find = (
    actor: AuthorizedActionContext,
    scope: CrmAuthorityScope,
    authority: CommsCrmAuthority,
    objectId: string,
    recordId: string,
  ) => {
    const parsed = Journal.safeParse(authority.relationWrite)
    return parsed.success && matchesActor(parsed.data, actor, scope, authority, objectId, recordId)
      ? parsed.data
      : null
  }
  const drive = async (
    authority: CommsCrmAuthority,
    journal: RecoveryJournal,
    provider: CrmAuthorityProvider,
    relation: CrmRelationIdentity,
    current: () => Promise<string | null>,
    validate: () => Promise<void>,
  ) => {
    try {
      await validate()
      let parent = await current()
      if (parent === journal.targetRecordId) {
        await persist(authority, null)
        return { state: 'done' as const }
      }
      if (parent !== null && parent !== journal.previousRecordId)
        throw new CrmRecordError(409, 'CRM_PARENT_CHANGED')
      if (parent === journal.previousRecordId) {
        journal.state = 'removing'
        await persist(authority, journal)
        const removed = await provider.mutateRelation({
          relation,
          fromObjectId: journal.objectId,
          fromId: journal.recordId,
          toObjectId: journal.targetObjectId,
          toId: journal.previousRecordId,
          operation: 'unlink',
          idempotencyKey: `${journal.id}:unlink`,
        })
        if (removed.state !== 'done') throw new CrmRecordError(409, 'CRM_RELATION_REPLACEMENT_PARTIAL')
        parent = await current()
        if (parent === journal.targetRecordId) {
          await persist(authority, null)
          return { state: 'done' as const }
        }
        if (parent !== null) throw new CrmRecordError(409, 'CRM_PARENT_CHANGED')
      }
      await validate()
      journal.state = 'linking'
      await persist(authority, journal)
      const added = await provider.mutateRelation({
        relation,
        fromObjectId: journal.objectId,
        fromId: journal.recordId,
        toObjectId: journal.targetObjectId,
        toId: journal.targetRecordId,
        operation: 'link',
        idempotencyKey: `${journal.id}:link`,
      })
      if (added.state !== 'done' || (await current()) !== journal.targetRecordId) {
        throw new CrmRecordError(409, 'CRM_RELATION_REPLACEMENT_PARTIAL')
      }
      await persist(authority, null)
      return { state: 'done' as const }
    } catch {
      // A timeout can mean the native write succeeded. Only a fresh exact read settles it.
      try {
        if ((await current()) === journal.targetRecordId) {
          await persist(authority, null)
          return { state: 'done' as const }
        }
      } catch {
        /* Keep the durable intent when the provider cannot establish current state. */
      }
      journal.state = 'reconcile'
      await persist(authority, journal)
      return partial(journal)
    }
  }
  return {
    status(
      actor: AuthorizedActionContext,
      scope: CrmAuthorityScope,
      authority: CommsCrmAuthority,
      objectId: string,
      recordId: string,
    ) {
      const journal = find(actor, scope, authority, objectId, recordId)
      return journal ? partial(journal) : null
    },
    async start(
      actor: AuthorizedActionContext,
      scope: CrmAuthorityScope,
      authority: CommsCrmAuthority,
      input: {
        objectId: string
        recordId: string
        targetObjectId: string
        targetRecordId: string
        previousRecordId: string
        schemaVersion: string
        relation: CrmRelationIdentity
      },
      provider: CrmAuthorityProvider,
      current: () => Promise<string | null>,
      validate: () => Promise<void>,
    ) {
      const active = Journal.safeParse(authority.relationWrite)
      if (active.success && active.data.expires > Date.now())
        throw new CrmRecordError(409, 'CRM_RELATION_OPERATION_PENDING')
      const journal: RecoveryJournal = {
        id: randomUUID(),
        authorityId: authority.id,
        signature: signature(authority),
        actorId: actor.actor.actorId,
        subject: actor.actionContext.uoaIdentity?.subject ?? '',
        organizationId: actor.tenant.organizationId,
        teamId: scope.teamId,
        expires: Date.now() + 60 * 60_000,
        objectId: input.objectId,
        recordId: input.recordId,
        targetObjectId: input.targetObjectId,
        targetRecordId: input.targetRecordId,
        previousRecordId: input.previousRecordId,
        schemaVersion: input.schemaVersion,
        relationId: input.relation.id,
        state: 'removing',
      }
      await persist(authority, journal)
      return drive(authority, journal, provider, input.relation, current, validate)
    },
    decode(
      actor: AuthorizedActionContext,
      scope: CrmAuthorityScope,
      authority: CommsCrmAuthority,
      objectId: string,
      recordId: string,
      continuation: string,
    ) {
      const journal = find(actor, scope, authority, objectId, recordId)
      let token: { journalId: string }
      try {
        token = z
          .object({ journalId: z.string().uuid() })
          .parse(JSON.parse(openSecret(deps.encryptionKeyRing, continuation, purpose)))
      } catch {
        return null
      }
      if (!journal || journal.id !== token.journalId)
        throw new CrmRecordError(403, 'CRM_CONFIRMATION_INVALID')
      return journal
    },
    async resume(
      authority: CommsCrmAuthority,
      journal: RecoveryJournal,
      provider: CrmAuthorityProvider,
      relation: CrmRelationIdentity,
      current: () => Promise<string | null>,
      validate: () => Promise<void>,
    ) {
      if ((await provider.catalog()).schemaVersion !== journal.schemaVersion)
        throw new CrmRecordError(409, 'CRM_SCHEMA_CHANGED')
      return drive(authority, journal, provider, relation, current, validate)
    },
  }
}
