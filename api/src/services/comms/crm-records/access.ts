import type { PrismaClient, CommsCrmAuthority } from '@prisma/client'
import type { SecretResolver } from '@nessie/mcp-manage'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { ClientProfileMappingSchema } from '@nessie/schemas'
import type { EncryptionKeyRingInput } from '@nessie/runtime'
import { canConfigureTeamCrm } from '../../deepcrm-readiness.js'
import { loadVisibleCustomerAuthority } from '../customer-authority-access.js'
import { withCustomerAuthorityLock } from '@nessie/team-admin'
import { customerViewer, type DeepCrmConnection } from '../customer-provider-resolution.js'
import { resolveCrmAuthorityProvider } from './resolution.js'
import { CrmRecordError } from './provider.js'
import type { CrmAuthorityProvider } from './authority-provider.js'

/** One exact native anchor read shared by record journals and personal watches. */
export const readCrmRecordAnchor = async (provider: CrmAuthorityProvider, objectId: string, recordId: string,
  schemaVersion?: string) => {
  const records = await provider.record(objectId)
  const schema = await records.schema()
  if (schemaVersion !== undefined && schema.schemaVersion !== schemaVersion)
    throw new CrmRecordError(409, 'CRM_SCHEMA_CHANGED')
  const record = await records.get(recordId)
  if (record.id !== recordId) throw new CrmRecordError(409, 'CRM_RECORD_CHANGED')
  return { schema, record }
}

export type CrmAuthorityScope = { provider: 'deepcrm' | 'hubspot'; teamId: string }
export type CrmProfileDeps = { prisma: PrismaClient; secretResolver: SecretResolver;
  deepCrm: DeepCrmConnection; encryptionKeyRing: EncryptionKeyRingInput;
  resolveAuthorityProvider?: typeof resolveCrmAuthorityProvider }
export const readProfileMapping = (authority: CommsCrmAuthority) => {
  const parsed = ClientProfileMappingSchema.safeParse(authority.profileModel)
  return parsed.success ? parsed.data : null
}
export const createCrmAuthorityAccess = (deps: CrmProfileDeps) => {
  const authorityFor = async (actor: AuthorizedActionContext, scope: CrmAuthorityScope) => {
    const authority = await loadVisibleCustomerAuthority(deps.prisma, actor, scope.teamId)
    if (!authority || authority.provider !== scope.provider) throw new CrmRecordError(404, 'CRM_SCOPE_NOT_FOUND')
    return authority
  }
  const providerFor = (actor: AuthorizedActionContext, authority: CommsCrmAuthority) =>
    (deps.resolveAuthorityProvider ?? resolveCrmAuthorityProvider)({ authority,
      viewer: customerViewer(actor, actor.actionContext.requestId), secretResolver: deps.secretResolver,
      deepCrm: deps.deepCrm })
  const assertRevision = (authority: CommsCrmAuthority, version: string) => {
    if (authority.updatedAt.toISOString() !== version) throw new CrmRecordError(409, 'CRM_AUTHORITY_CHANGED')
  }
  return { authorityFor, providerFor, assertRevision,
    async locked<T>(actor: AuthorizedActionContext, scope: CrmAuthorityScope, version: string,
      action: (authority: CommsCrmAuthority) => Promise<T>) {
      const visible = await authorityFor(actor, scope); assertRevision(visible, version)
      return withCustomerAuthorityLock(deps.prisma, { organizationId: actor.tenant.organizationId,
        teamId: scope.teamId }, async (tx) => {
        const current = await tx.commsCrmAuthority.findUnique({ where: { id: visible.id } })
        if (!current) throw new CrmRecordError(404, 'CRM_SCOPE_NOT_FOUND')
        assertRevision(current, version)
        return action(current)
      }, { timeout: 65000 })
    },
    async catalog(actor: AuthorizedActionContext, scope: CrmAuthorityScope) {
      const authority = await authorityFor(actor, scope)
      return { ...await (await providerFor(actor, authority)).catalog(), ...scope, authorityId: authority.id,
        authorityVersion: authority.updatedAt.toISOString(), mapping: readProfileMapping(authority),
        canConfigure: canConfigureTeamCrm(actor, authority.externalTeamId) }
    },
  }
}
