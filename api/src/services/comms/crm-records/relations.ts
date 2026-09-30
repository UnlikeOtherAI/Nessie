import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { openSecret, sealSecret } from '@nessie/runtime'
import {
  CrmRelationWriteSchema,
  type AuthorizedActionContext,
  type CrmRelationWrite,
  type CrmMutationResult,
} from '@nessie/schemas'
import {
  createCrmAuthorityAccess,
  readProfileMapping,
  type CrmProfileDeps,
  type CrmAuthorityScope,
} from './access.js'
import { CrmRecordError, type CrmProviderMutation } from './provider.js'
import {
  projectedRelationTargets as parentsFor,
  prepareRelationWrite,
  validateRelationReplacement,
} from './relation-policy.js'
import { createRelationRecovery } from './relation-recovery.js'

import { auditCrmStructure } from './audit.js'

const Pending = z.object({
  actorId: z.string(),
  subject: z.string(),
  organizationId: z.string(),
  teamId: z.string(),
  authorityId: z.string(),
  authorityVersion: z.string(),
  schemaVersion: z.string(),
  objectId: z.string(),
  recordId: z.string(),
  write: CrmRelationWriteSchema,
  expires: z.number(),
  tool: z.string(),
  args: z.record(z.unknown()),
  requestState: z.string(),
})
const purpose = 'comms.crm.relationship'
export const createCrmRelationService = (deps: CrmProfileDeps) => {
  const access = createCrmAuthorityAccess(deps)
  const recovery = createRelationRecovery(deps)
  const finish = async (
    actor: AuthorizedActionContext,
    scope: CrmAuthorityScope,
    objectId: string,
    recordId: string,
    authority: Awaited<ReturnType<typeof access.authorityFor>>,
    schemaVersion: string,
    mutation: CrmProviderMutation,
    write: CrmRelationWrite,
  ): Promise<CrmMutationResult> => {
    if (mutation.state === 'confirmation')
      return {
        state: 'confirmation',
        message: mutation.message,
        continuation: sealSecret(
          deps.encryptionKeyRing,
          JSON.stringify({
            actorId: actor.actor.actorId,
            subject: actor.actionContext.uoaIdentity?.subject ?? '',
            organizationId: actor.tenant.organizationId,
            teamId: scope.teamId,
            authorityId: authority.id,
            authorityVersion: authority.updatedAt.toISOString(),
            schemaVersion,
            objectId,
            recordId,
            write,
            expires: Date.now() + 14 * 60_000,
            tool: mutation.tool,
            args: mutation.args,
            requestState: mutation.requestState,
          }),
          purpose,
        ),
      }
    if (mutation.state === 'done') {
      await deps.prisma.commsCrmAuthority.update({
        where: { id: authority.id },
        data: { updatedAt: new Date(Math.max(Date.now(), authority.updatedAt.getTime() + 1)) },
      })
      await auditCrmStructure(deps.prisma, actor, authority, 'comms.crm.relation_updated', {
        objectId,
        recordId,
        relationId: write.relationId,
        operation: write.operation,
        targetObjectId: write.targetObjectId,
        targetRecordId: write.targetRecordId,
      })
    }
    return mutation
  }
  return {
    async pending(
      actor: AuthorizedActionContext,
      scope: CrmAuthorityScope,
      objectId: string,
      recordId: string,
    ) {
      const authority = await access.authorityFor(actor, scope)
      await (await (await access.providerFor(actor, authority)).record(objectId)).get(recordId)
      return recovery.status(actor, scope, authority, objectId, recordId)
    },
    async list(
      actor: AuthorizedActionContext,
      scope: CrmAuthorityScope,
      objectId: string,
      recordId: string,
      query: {
        relationId: string
        direction: 'from' | 'to'
        history?: boolean
        cursor?: string
        limit: number
      },
    ) {
      const authority = await access.authorityFor(actor, scope)
      return (await access.providerFor(actor, authority)).relations(objectId, recordId, query)
    },
    async write(
      actor: AuthorizedActionContext,
      scope: CrmAuthorityScope,
      objectId: string,
      recordId: string,
      input: CrmRelationWrite,
    ) {
      return access.locked(actor, scope, input.authorityVersion, async (authority) => {
        const provider = await access.providerFor(actor, authority)
        const { catalog, relation, fromObjectId, toObjectId, fromId, toId } = await prepareRelationWrite(
          provider,
          readProfileMapping(authority),
          objectId,
          recordId,
          input,
        )
        if (
          (input.operation === 'replace_parent' || input.operation === 'replace_reference') &&
          scope.provider === 'hubspot'
        ) {
          const current = async () => {
            const state = await parentsFor(provider, objectId, recordId, relation.id, toObjectId)
            if (!state.complete) throw new CrmRecordError(409, 'CRM_RELATION_CHECK_INCOMPLETE')
            return state.ids[0] ?? null
          }
          const outcome = await recovery.start(
            actor,
            scope,
            authority,
            {
              objectId,
              recordId,
              targetObjectId: toObjectId,
              targetRecordId: toId,
              previousRecordId: input.displacedRecordId!,
              schemaVersion: catalog.schemaVersion,
              relation,
            },
            provider,
            current,
            () =>
              validateRelationReplacement(
                readProfileMapping(authority),
                provider,
                objectId,
                recordId,
                toObjectId,
                toId,
                relation.id,
              ),
          )
          if (outcome.state === 'done')
            await auditCrmStructure(deps.prisma, actor, authority, 'comms.crm.relation_updated', {
              objectId,
              recordId,
              relationId: relation.id,
              operation: input.operation,
              targetObjectId: toObjectId,
              targetRecordId: toId,
            })
          return outcome
        }
        const mutation = await provider.mutateRelation({
          relation,
          fromObjectId,
          fromId,
          toObjectId,
          toId,
          operation: input.operation === 'unlink' ? 'unlink' : 'link',
          idempotencyKey: randomUUID(),
        })
        return finish(actor, scope, objectId, recordId, authority, catalog.schemaVersion, mutation, input)
      })
    },
    async confirm(
      actor: AuthorizedActionContext,
      scope: CrmAuthorityScope,
      objectId: string,
      recordId: string,
      continuation: string,
    ) {
      const visible = await access.authorityFor(actor, scope)
      const recover = recovery.decode(actor, scope, visible, objectId, recordId, continuation)
      if (recover)
        return access.locked(actor, scope, visible.updatedAt.toISOString(), async (authority) => {
          const frozen = recovery.decode(actor, scope, authority, objectId, recordId, continuation)
          if (!frozen) throw new CrmRecordError(403, 'CRM_CONFIRMATION_INVALID')
          const provider = await access.providerFor(actor, authority)
          const catalog = await provider.catalog()
          const relation = catalog.relations.find((item) => item.id === frozen.relationId)
          if (!relation) throw new CrmRecordError(409, 'CRM_SCHEMA_CHANGED')
          const outcome = await recovery.resume(
            authority,
            frozen,
            provider,
            relation,
            async () => {
              const state = await parentsFor(provider, objectId, recordId, relation.id, frozen.targetObjectId)
              if (!state.complete) throw new CrmRecordError(409, 'CRM_RELATION_CHECK_INCOMPLETE')
              return state.ids[0] ?? null
            },
            () =>
              validateRelationReplacement(
                readProfileMapping(authority),
                provider,
                objectId,
                recordId,
                frozen.targetObjectId,
                frozen.targetRecordId,
                frozen.relationId,
              ),
          )
          if (outcome.state === 'done')
            await auditCrmStructure(deps.prisma, actor, authority, 'comms.crm.relation_updated', {
              objectId,
              recordId,
              relationId: frozen.relationId,
              operation: 'replace',
              targetObjectId: frozen.targetObjectId,
              targetRecordId: frozen.targetRecordId,
            })
          return outcome
        })
      let pending: z.infer<typeof Pending>
      try {
        pending = Pending.parse(JSON.parse(openSecret(deps.encryptionKeyRing, continuation, purpose)))
      } catch {
        throw new CrmRecordError(400, 'CRM_CONFIRMATION_INVALID')
      }
      if (
        pending.actorId !== actor.actor.actorId ||
        pending.subject !== (actor.actionContext.uoaIdentity?.subject ?? '') ||
        pending.organizationId !== actor.tenant.organizationId ||
        pending.teamId !== scope.teamId ||
        pending.objectId !== objectId ||
        pending.recordId !== recordId ||
        pending.expires <= Date.now()
      ) {
        throw new CrmRecordError(403, 'CRM_CONFIRMATION_INVALID')
      }
      return access.locked(actor, scope, pending.authorityVersion, async (authority) => {
        if (authority.id !== pending.authorityId) throw new CrmRecordError(403, 'CRM_CONFIRMATION_INVALID')
        const provider = await access.providerFor(actor, authority)
        const catalog = await provider.catalog()
        if (catalog.schemaVersion !== pending.schemaVersion || !provider.continue) {
          throw new CrmRecordError(409, 'CRM_SCHEMA_CHANGED')
        }
        await prepareRelationWrite(provider, readProfileMapping(authority), objectId, recordId, pending.write)
        const mutation = await provider.continue(pending.tool, pending.args, {
          requestState: pending.requestState,
          inputResponses: { confirm: { action: 'accept', content: { confirmed: true } } },
        })
        return finish(
          actor,
          scope,
          objectId,
          recordId,
          authority,
          catalog.schemaVersion,
          mutation,
          pending.write,
        )
      })
    },
  }
}
