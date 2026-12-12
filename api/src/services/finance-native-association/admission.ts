import { Prisma, type PrismaClient } from '@prisma/client'
import { FinanceClientResolutionSchema, type AuthorizedActionContext, type FinanceClientRef,
  type FinanceClientResolution } from '@nessie/schemas'
import type { CrmProfileDeps } from '../comms/crm-records/access.js'
import { createFinanceClientService } from '../finance-clients/service.js'
import { FinanceClientError } from '../finance-clients/errors.js'
import { financeClientNamespaceHash } from '../finance-clients/binding.js'
import { canonicalFinanceCrmEndpoint, lockFinanceClientNamespace,
  readFinanceClientNamespace } from '../finance-clients/namespace.js'
import { financeNativeHash } from '../finance-native-core/commitment.js'
import { FinanceNativeCoreError } from '../finance-native-core/errors.js'
import type { FinanceNativeTransaction } from '../finance-native-core/transaction.js'
import { refuseFinanceNativeAssociation as refuse } from './errors.js'

/** Server composition dependencies, never part of a command, DTO or persisted authority. */
export type FinanceNativeAssociationCrmDeps = Omit<CrmProfileDeps, 'prisma'>
export type FinanceNativeAssociationAdmission = { endpoint: string; resolution: FinanceClientResolution }
export const resolveFinanceNativeAssociationTarget = async (db: PrismaClient, actor: AuthorizedActionContext,
  target: FinanceClientRef, deps?: FinanceNativeAssociationCrmDeps): Promise<FinanceNativeAssociationAdmission> => {
  if (target.organizationId !== actor.tenant.organizationId || target.teamId !== actor.tenant.teamId)
    return refuse('target_not_found')
  if (!deps) return refuse('source_admission_unavailable')
  try {
    const endpoint = canonicalFinanceCrmEndpoint(deps.deepCrm.mcpUrl)
    const resolution = FinanceClientResolutionSchema.parse(await createFinanceClientService({
      ...deps, prisma: db,
    }).resolve(actor, target))
    const { client, binding } = resolution
    if (financeNativeHash(client.reference) !== financeNativeHash(target)
      || binding.organizationId !== target.organizationId || binding.teamId !== target.teamId
      || binding.authorityBindingId !== target.authorityBindingId || binding.provider !== target.provider)
      return refuse('target_changed')
    return { endpoint, resolution }
  } catch (error) {
    if (error instanceof FinanceNativeCoreError) throw error
    if (!(error instanceof FinanceClientError)) throw new FinanceNativeCoreError('transaction_failed', error)
    if (error.state === 'denied' || error.state === 'not_found') return refuse('target_not_found')
    if (error.state === 'unavailable') return refuse('target_unavailable')
    return refuse('target_changed')
  }
}

/** No network I/O. The canonical namespace and authority writers serialize against these locks. */
export const fenceFinanceNativeAssociationTarget = async (context: FinanceNativeTransaction,
  admission: FinanceNativeAssociationAdmission): Promise<void> => {
  const { tx, organizationId, teamId } = context
  const { binding, client, provenance } = admission.resolution
  if (binding.organizationId !== organizationId || binding.teamId !== teamId
    || client.reference.organizationId !== organizationId || client.reference.teamId !== teamId)
    return refuse('target_not_found')
  await lockFinanceClientNamespace(tx, true)
  const namespace = await readFinanceClientNamespace(tx, admission.endpoint).catch(error => {
    if (error instanceof FinanceClientError) return refuse('target_changed')
    throw error
  })
  if (namespace.namespaceId !== binding.namespaceId) return refuse('target_changed')
  await tx.$queryRaw(Prisma.sql`SELECT id FROM comms_crm_authorities
    WHERE id = ${binding.authorityId}::uuid AND organization_id = ${organizationId}::uuid
      AND team_id = ${teamId}::uuid FOR SHARE`)
  const authority = await tx.commsCrmAuthority.findFirst({ where: { id: binding.authorityId, organizationId, teamId } })
  await tx.$queryRaw(Prisma.sql`SELECT id FROM finance_client_bindings
    WHERE id = ${binding.authorityBindingId}::uuid AND organization_id = ${organizationId}::uuid
      AND team_id = ${teamId}::uuid FOR SHARE`)
  const current = await tx.financeClientBinding.findFirst({
    where: { id: binding.authorityBindingId, organizationId, teamId },
  })
  if (!current || current.retiredAt || current.authorityId !== binding.authorityId
    || current.endpointNamespaceId !== binding.namespaceId || !authority || authority.provider !== 'deepcrm'
    || authority.updatedAt.toISOString() !== provenance.authorityVersion
    || current.namespaceHash !== financeClientNamespaceHash(authority, binding.namespaceId))
    return refuse('target_changed')
}
