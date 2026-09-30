import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { openSecret, sealSecret } from '@nessie/runtime'
import { ClientRecordReferenceSchema, CrmRelationWriteSchema, clientParentVerdict, type AuthorizedActionContext,
  type CrmRelationWrite, type CrmMutationResult } from '@nessie/schemas'
import { createCrmAuthorityAccess, readProfileMapping, type CrmProfileDeps, type CrmAuthorityScope } from './access.js'
import { CrmRecordError, type CrmProviderMutation } from './provider.js'
import { validateProfileValues } from './profile-values.js'
import type { CrmAuthorityProvider } from './authority-provider.js'

const Pending = z.object({ actorId: z.string(), subject: z.string(), organizationId: z.string(), teamId: z.string(),
  authorityId: z.string(), authorityVersion: z.string(), schemaVersion: z.string(), objectId: z.string(),
  recordId: z.string(), write: CrmRelationWriteSchema, expires: z.number(), tool: z.string(), args: z.record(z.unknown()), requestState: z.string() })
const purpose = 'comms.crm.relationship'
const parentsFor = async (provider: CrmAuthorityProvider, objectId: string, recordId: string, relationId: string) => {
  const recordProvider = await provider.record(objectId)
  const schema = await recordProvider.schema(); const record = await recordProvider.get(recordId)
  const field = schema.fields.find((item) => item.relationId === relationId || item.relationIds?.includes(relationId))
  if (!field || field.type !== 'reference' || field.multiple || record.redactedKeys.includes(field.key)) {
    return { ids: [], cursor: null, complete: false }
  }
  const value = record.values[field.key]
  if (value == null) return { ids: [], cursor: null, complete: true }
  const reference = ClientRecordReferenceSchema.safeParse(value)
  if (!reference.success || reference.data.objectId !== objectId) return { ids: [], cursor: null, complete: false }
  await (await provider.record(reference.data.objectId)).get(reference.data.recordId)
  return { ids: [reference.data.recordId], cursor: null, complete: true }
}
export const createCrmRelationService = (deps: CrmProfileDeps) => {
  const access = createCrmAuthorityAccess(deps)
  const finish = async (actor: AuthorizedActionContext, scope: CrmAuthorityScope, objectId: string, recordId: string,
    authority: Awaited<ReturnType<typeof access.authorityFor>>, schemaVersion: string,
    mutation: CrmProviderMutation, write: CrmRelationWrite): Promise<CrmMutationResult> => {
    if (mutation.state === 'confirmation') return { state: 'confirmation', message: mutation.message,
      continuation: sealSecret(deps.encryptionKeyRing, JSON.stringify({ actorId: actor.actor.actorId,
        subject: actor.actionContext.uoaIdentity?.subject ?? '', organizationId: actor.tenant.organizationId,
        teamId: scope.teamId, authorityId: authority.id, authorityVersion: authority.updatedAt.toISOString(),
        schemaVersion, objectId, recordId, write, expires: Date.now() + 14 * 60_000,
        tool: mutation.tool, args: mutation.args, requestState: mutation.requestState }), purpose) }
    if (mutation.state === 'done') await deps.prisma.commsCrmAuthority.update({ where: { id: authority.id },
      data: { updatedAt: new Date(Math.max(Date.now(), authority.updatedAt.getTime() + 1)) } })
    return mutation
  }
  return {
    async list(actor: AuthorizedActionContext, scope: CrmAuthorityScope, objectId: string, recordId: string,
      query: { relationId: string; direction: 'from' | 'to'; history?: boolean; cursor?: string; limit: number }) {
      const authority = await access.authorityFor(actor, scope)
      return (await access.providerFor(actor, authority)).relations(objectId, recordId, query)
    },
    async write(actor: AuthorizedActionContext, scope: CrmAuthorityScope, objectId: string, recordId: string,
      input: CrmRelationWrite) {
      return access.locked(actor, scope, input.authorityVersion, async (authority) => {
        const provider = await access.providerFor(actor, authority); const catalog = await provider.catalog()
        if (catalog.schemaVersion !== input.schemaVersion) throw new CrmRecordError(409, 'CRM_SCHEMA_CHANGED')
        const relation = catalog.relations.find((item) => item.id === input.relationId)
        if (!relation) throw new CrmRecordError(404, 'CRM_RELATION_NOT_FOUND')
        const fromObjectId = input.direction === 'from' ? objectId : input.targetObjectId
        const toObjectId = input.direction === 'from' ? input.targetObjectId : objectId
        const fromId = input.direction === 'from' ? recordId : input.targetRecordId
        const toId = input.direction === 'from' ? input.targetRecordId : recordId
        if ((relation.fromObjectId && relation.fromObjectId !== fromObjectId)
          || (relation.toObjectId && relation.toObjectId !== toObjectId)) {
          throw new CrmRecordError(400, 'CRM_REFERENCE_INVALID')
        }
        await (await provider.record(fromObjectId)).get(fromId)
        await (await provider.record(toObjectId)).get(toId)
        const mapping = readProfileMapping(authority)
        if (mapping?.relations.current_turnover?.includes(relation.id) && input.operation !== 'unlink') {
          const source = await (await provider.record(fromObjectId)).get(fromId)
          await validateProfileValues({ objectId: fromObjectId, record: source,
            values: { current_turnover: { objectId: toObjectId, recordId: toId } }, mapping, provider })
        }
        if (mapping?.relations.observation_entity?.includes(relation.id)) throw new CrmRecordError(403,
          'CRM_OBSERVATION_IDENTITY_IMMUTABLE')
        const isParent = [...mapping?.relations.legal_parent ?? [], ...mapping?.relations.physical_parent ?? []]
          .includes(relation.id)
        if (isParent) {
          if (input.direction !== 'from' || fromObjectId !== toObjectId || relation.cardinality !== 'many_to_one') {
            throw new CrmRecordError(400, 'CRM_PARENT_INVALID')
          }
          const existing = await parentsFor(provider, objectId, recordId, relation.id)
          if (!existing.complete) throw new CrmRecordError(409, 'CRM_RELATION_CHECK_INCOMPLETE')
          if (input.operation === 'replace_parent') {
            if (existing.ids.length !== 1 || existing.ids[0] !== input.displacedRecordId
              || input.displacedRecordId === input.targetRecordId) throw new CrmRecordError(409, 'CRM_PARENT_CHANGED')
          } else if (input.operation === 'link' && existing.ids.length) throw new CrmRecordError(409, 'CRM_PARENT_CHANGED')
          else if (input.operation === 'unlink' && existing.ids[0] !== input.targetRecordId) {
            throw new CrmRecordError(409, 'CRM_PARENT_CHANGED')
          }
          if (input.operation !== 'unlink') {
            const verdict = await clientParentVerdict({ childId: recordId, parentId: input.targetRecordId,
              parents: (id) => parentsFor(provider, objectId, id, relation.id) })
            if (verdict !== 'safe') throw new CrmRecordError(409,
              verdict === 'cycle' ? 'CRM_PARENT_CYCLE' : 'CRM_RELATION_CHECK_INCOMPLETE')
          }
        } else if (input.operation === 'replace_parent') throw new CrmRecordError(400, 'CRM_PARENT_INVALID')
        else if (input.operation === 'link' && relation.cardinality !== 'many_to_many') {
          const sourceProvider = await provider.record(fromObjectId)
          const schema = await sourceProvider.schema(); const source = await sourceProvider.get(fromId)
          const field = schema.fields.find((item) => item.relationId === relation.id || item.relationIds?.includes(relation.id))
          if (relation.cardinality !== 'many_to_one' || !field || field.readOnly || field.multiple
            || source.redactedKeys.includes(field.key) || source.values[field.key] != null) {
            throw new CrmRecordError(409, 'CRM_RELATION_REPLACEMENT_REQUIRED')
          }
        }
        if (isParent && input.operation === 'replace_parent' && scope.provider === 'hubspot') {
          const removed = await provider.mutateRelation({ relation, fromObjectId, fromId, toObjectId,
            toId: input.displacedRecordId!, operation: 'unlink', idempotencyKey: randomUUID() })
          if (removed.state !== 'done') throw new CrmRecordError(409, 'CRM_PARENT_REPLACEMENT_PARTIAL')
        }
        let mutation: CrmProviderMutation
        try { mutation = await provider.mutateRelation({ relation, fromObjectId, fromId, toObjectId, toId,
          operation: input.operation === 'unlink' ? 'unlink' : 'link', idempotencyKey: randomUUID() }) }
        catch (error) {
          if (isParent && input.operation === 'replace_parent' && scope.provider === 'hubspot') {
            await finish(actor, scope, objectId, recordId, authority, catalog.schemaVersion, { state: 'done' }, input)
            throw new CrmRecordError(409, 'CRM_PARENT_REPLACEMENT_PARTIAL')
          }
          throw error
        }
        return finish(actor, scope, objectId, recordId, authority, catalog.schemaVersion, mutation, input)
      })
    },
    async confirm(actor: AuthorizedActionContext, scope: CrmAuthorityScope, objectId: string, recordId: string,
      continuation: string) {
      let pending: z.infer<typeof Pending>
      try { pending = Pending.parse(JSON.parse(openSecret(deps.encryptionKeyRing, continuation, purpose))) }
      catch { throw new CrmRecordError(400, 'CRM_CONFIRMATION_INVALID') }
      if (pending.actorId !== actor.actor.actorId || pending.subject !== (actor.actionContext.uoaIdentity?.subject ?? '')
        || pending.organizationId !== actor.tenant.organizationId || pending.teamId !== scope.teamId
        || pending.objectId !== objectId || pending.recordId !== recordId || pending.expires <= Date.now()) {
        throw new CrmRecordError(403, 'CRM_CONFIRMATION_INVALID')
      }
      return access.locked(actor, scope, pending.authorityVersion, async (authority) => {
        if (authority.id !== pending.authorityId) throw new CrmRecordError(403, 'CRM_CONFIRMATION_INVALID')
        const provider = await access.providerFor(actor, authority); const catalog = await provider.catalog()
        if (catalog.schemaVersion !== pending.schemaVersion || !provider.continue) {
          throw new CrmRecordError(409, 'CRM_SCHEMA_CHANGED')
        }
        // Endpoint checks are repeated on the frozen native arguments; the provider enforces policy afresh.
        await (await provider.record(objectId)).get(recordId)
        await (await provider.record(pending.write.targetObjectId)).get(pending.write.targetRecordId)
        const mapping = readProfileMapping(authority)
        const relation = catalog.relations.find((item) => item.id === pending.write.relationId)
        if (!relation) throw new CrmRecordError(404, 'CRM_RELATION_NOT_FOUND')
        const fromObject = pending.write.direction === 'from' ? objectId : pending.write.targetObjectId
        const fromId = pending.write.direction === 'from' ? recordId : pending.write.targetRecordId
        const toObject = pending.write.direction === 'from' ? pending.write.targetObjectId : objectId
        const toId = pending.write.direction === 'from' ? pending.write.targetRecordId : recordId
        if (mapping?.relations.current_turnover?.includes(relation.id) && pending.write.operation !== 'unlink') {
          await validateProfileValues({ objectId: fromObject, record: await (await provider.record(fromObject)).get(fromId),
            values: { current_turnover: { objectId: toObject, recordId: toId } }, mapping, provider })
        }
        if (mapping?.relations.observation_entity?.includes(relation.id)) throw new CrmRecordError(403,
          'CRM_OBSERVATION_IDENTITY_IMMUTABLE')
        const parent = [...mapping?.relations.legal_parent ?? [], ...mapping?.relations.physical_parent ?? []].includes(relation.id)
        if (!parent && pending.write.operation === 'link' && relation.cardinality !== 'many_to_many') {
          const sourceProvider = await provider.record(fromObject)
          const source = await sourceProvider.get(fromId); const schema = await sourceProvider.schema()
          const field = schema.fields.find((item) => item.relationId === relation.id || item.relationIds?.includes(relation.id))
          if (relation.cardinality !== 'many_to_one' || !field || field.readOnly || field.multiple
            || source.redactedKeys.includes(field.key) || source.values[field.key] != null) {
            throw new CrmRecordError(409, 'CRM_RELATION_REPLACEMENT_REQUIRED')
          }
        }
        if ([...mapping?.relations.legal_parent ?? [], ...mapping?.relations.physical_parent ?? []]
          .includes(pending.write.relationId)) {
          const existing = await parentsFor(provider, objectId, recordId, pending.write.relationId)
          if (!existing.complete || (pending.write.operation === 'replace_parent'
            ? existing.ids.length !== 1 || existing.ids[0] !== pending.write.displacedRecordId
            : pending.write.operation === 'link' ? existing.ids.length !== 0
              : existing.ids[0] !== pending.write.targetRecordId)) throw new CrmRecordError(409, 'CRM_PARENT_CHANGED')
          if (pending.write.operation !== 'unlink') {
            const verdict = await clientParentVerdict({ childId: recordId, parentId: pending.write.targetRecordId,
              parents: (id) => parentsFor(provider, objectId, id, pending.write.relationId) })
            if (verdict !== 'safe') throw new CrmRecordError(409, 'CRM_RELATION_CHECK_INCOMPLETE')
          }
        }
        const mutation = await provider.continue(pending.tool, pending.args, { requestState: pending.requestState,
          inputResponses: { confirm: { action: 'accept', content: { confirmed: true } } } })
        return finish(actor, scope, objectId, recordId, authority, catalog.schemaVersion, mutation, pending.write)
      })
    },
  }
}
