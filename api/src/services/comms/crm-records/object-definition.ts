import { z } from 'zod'
import { sealSecret, openSecret } from '@nessie/runtime'
import {
  CrmObjectDefinitionSchema,
  type AuthorizedActionContext,
  type CrmObjectDefinition,
  type CrmMutationResult,
} from '@nessie/schemas'
import { canConfigureTeamCrm } from '../../deepcrm-readiness.js'
import { createCrmAuthorityAccess, type CrmAuthorityScope, type CrmProfileDeps } from './access.js'
import { CrmRecordError, schemaFingerprint, type CrmProviderMutation } from './provider.js'

import { auditCrmStructure } from './audit.js'

const Pending = z.object({
  actorId: z.string(),
  subject: z.string(),
  organizationId: z.string(),
  teamId: z.string(),
  authorityId: z.string(),
  authorityVersion: z.string(),
  schemaVersion: z.string(),
  expires: z.number(),
  definition: CrmObjectDefinitionSchema,
  tool: z.literal('crm_object_type_define'),
  args: z.record(z.unknown()),
  requestState: z.string(),
})
const purpose = 'comms.crm.object-definition'
export const createCrmObjectDefinitionService = (deps: CrmProfileDeps) => {
  const access = createCrmAuthorityAccess(deps)
  const finish = async (
    actor: AuthorizedActionContext,
    scope: CrmAuthorityScope,
    authority: Awaited<ReturnType<typeof access.authorityFor>>,
    schemaVersion: string,
    definition: CrmObjectDefinition,
    mutation: CrmProviderMutation,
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
            definition,
            expires: Date.now() + 14 * 60_000,
            tool: mutation.tool,
            args: mutation.args,
            requestState: mutation.requestState,
          }),
          purpose,
        ),
      }
    if (mutation.state === 'done') {
      const catalog = await (await access.providerFor(actor, authority)).catalog()
      const object = catalog.objects.find(
        (item) => item.id === mutation.objectId && item.key === definition.key,
      )
      if (!object) throw new CrmRecordError(502, 'CRM_INVALID_RESPONSE')
      await deps.prisma.commsCrmAuthority.update({
        where: { id: authority.id },
        data: {
          updatedAt: new Date(Math.max(Date.now(), authority.updatedAt.getTime() + 1)),
        },
      })
      await auditCrmStructure(deps.prisma, actor, authority, 'comms.crm.object_defined', {
        objectId: object.id,
      })
      return { state: 'done', objectId: object.id }
    }
    return mutation
  }
  return {
    async define(
      actor: AuthorizedActionContext,
      scope: CrmAuthorityScope,
      input: {
        authorityVersion: string
        schemaVersion: string
        definition: CrmObjectDefinition
      },
    ) {
      return access.locked(actor, scope, input.authorityVersion, async (authority) => {
        if (!canConfigureTeamCrm(actor, authority.externalTeamId))
          throw new CrmRecordError(403, 'CRM_SCHEMA_FORBIDDEN')
        const provider = await access.providerFor(actor, authority)
        const catalog = await provider.catalog()
        if (catalog.schemaVersion !== input.schemaVersion) throw new CrmRecordError(409, 'CRM_SCHEMA_CHANGED')
        if (catalog.objects.some((object) => object.key === input.definition.key))
          throw new CrmRecordError(409, 'CRM_OBJECT_EXISTS')
        return finish(
          actor,
          scope,
          authority,
          catalog.schemaVersion,
          input.definition,
          await provider.defineObject(
            input.definition,
            schemaFingerprint({ authorityId: authority.id, actorId: actor.actor.actorId, ...input }),
          ),
        )
      })
    },
    async confirm(actor: AuthorizedActionContext, scope: CrmAuthorityScope, continuation: string) {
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
        pending.expires <= Date.now()
      )
        throw new CrmRecordError(403, 'CRM_CONFIRMATION_INVALID')
      return access.locked(actor, scope, pending.authorityVersion, async (authority) => {
        if (authority.id !== pending.authorityId || !canConfigureTeamCrm(actor, authority.externalTeamId)) {
          throw new CrmRecordError(403, 'CRM_SCHEMA_FORBIDDEN')
        }
        const provider = await access.providerFor(actor, authority)
        const catalog = await provider.catalog()
        if (catalog.schemaVersion !== pending.schemaVersion || !provider.continue) {
          throw new CrmRecordError(409, 'CRM_SCHEMA_CHANGED')
        }
        return finish(
          actor,
          scope,
          authority,
          catalog.schemaVersion,
          pending.definition,
          await provider.continue(pending.tool, pending.args, {
            requestState: pending.requestState,
            inputResponses: { confirm: { action: 'accept', content: { confirmed: true } } },
          }),
        )
      })
    },
  }
}
