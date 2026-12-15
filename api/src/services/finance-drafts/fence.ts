import { Prisma } from '@prisma/client'
import type { FinanceClientResolution } from '@nessie/schemas'
import { lockFinanceClientNamespace, readFinanceClientNamespace } from '../finance-clients/namespace.js'
import { draftFailure } from './errors.js'

/** No provider I/O under a database lock. Retirement cannot pass this exact local commit fence. */
export const fenceFinanceDraftReferences = async (tx: Prisma.TransactionClient,
  endpoint: string, resolutions: FinanceClientResolution[]) => {
  await lockFinanceClientNamespace(tx, true)
  const namespace = await readFinanceClientNamespace(tx, endpoint)
  for (const result of resolutions) {
    const { binding, provenance } = result
    if (namespace.namespaceId !== binding.namespaceId) draftFailure(409, 'FINANCE_DRAFT_BINDING_CHANGED')
    await tx.$queryRaw(Prisma.sql`SELECT id FROM comms_crm_authorities
      WHERE id = ${binding.authorityId}::uuid FOR SHARE`)
    const authority = await tx.commsCrmAuthority.findUnique({ where: { id: binding.authorityId } })
    await tx.$queryRaw(Prisma.sql`SELECT id FROM finance_client_bindings
      WHERE id = ${binding.authorityBindingId}::uuid FOR SHARE`)
    const current = await tx.financeClientBinding.findUnique({ where: { id: binding.authorityBindingId } })
    if (!current || current.retiredAt || current.authorityId !== binding.authorityId
      || current.endpointNamespaceId !== binding.namespaceId || current.organizationId !== binding.organizationId
      || current.teamId !== binding.teamId || !authority
      || authority.updatedAt.toISOString() !== provenance.authorityVersion)
      draftFailure(409, 'FINANCE_DRAFT_BINDING_CHANGED')
  }
}
