import { createHash } from 'node:crypto'
import { Prisma, type CommsCrmAuthority, type PrismaClient } from '@prisma/client'
import { withCustomerAuthorityLock } from '@nessie/team-admin'
import type { FinanceClientBinding } from '@nessie/schemas'
import { FinanceClientError } from './errors.js'
import { lockFinanceClientNamespace, readFinanceClientNamespace } from './namespace.js'

/** Exact namespace inputs only. Mapping, schema, token and cache revisions are deliberately absent. */
export const financeClientNamespaceHash = (authority: CommsCrmAuthority, namespaceId: string) =>
  createHash('sha256').update(JSON.stringify([authority.id, authority.organizationId, authority.teamId,
    authority.provider, authority.connectionRef, authority.providerAccountId,
    authority.externalOrgId, authority.externalTeamId, namespaceId])).digest('hex')
export const financeClientBindingFor = async (prisma: PrismaClient, authority: CommsCrmAuthority,
  endpoint: string, expectedId?: string): Promise<FinanceClientBinding> => withCustomerAuthorityLock(prisma,
  { organizationId: authority.organizationId, teamId: authority.teamId }, async tx => {
    await lockFinanceClientNamespace(tx, true)
    const namespace = await readFinanceClientNamespace(tx, endpoint)
    // Direct writers take the row lock too; a replacement cannot race generation creation.
    await tx.$queryRaw(Prisma.sql`SELECT id FROM comms_crm_authorities WHERE id = ${authority.id}::uuid FOR SHARE`)
    const current = await tx.commsCrmAuthority.findUnique({ where: { id: authority.id } })
    const namespaceHash = financeClientNamespaceHash(authority, namespace.namespaceId)
    if (!current || financeClientNamespaceHash(current, namespace.namespaceId) !== namespaceHash)
      throw new FinanceClientError(409, 'binding_changed', 'FINANCE_CLIENT_BINDING_CHANGED')
    const where = { organizationId: authority.organizationId, teamId: authority.teamId, retiredAt: null }
    let binding = await tx.financeClientBinding.findFirst({ where })
    if (binding && (binding.namespaceHash !== namespaceHash || binding.endpointNamespaceId !== namespace.namespaceId)) {
      await tx.financeClientBinding.update({ where: { id: binding.id }, data: { retiredAt: new Date() } })
      binding = null
    }
    // Exact cold links cannot manufacture replacement metadata or select the current generation.
    if (expectedId && (!binding || binding.id !== expectedId))
      throw new FinanceClientError(409, 'binding_changed', 'FINANCE_CLIENT_BINDING_CHANGED')
    binding ??= await tx.financeClientBinding.create({ data: { ...where, authorityId: authority.id,
      endpointNamespaceId: namespace.namespaceId, namespaceHash } })
    return { organizationId: authority.organizationId, teamId: authority.teamId, provider: 'deepcrm' as const,
      authorityBindingId: binding.id, authorityId: authority.id, namespaceId: namespace.namespaceId }
  })
